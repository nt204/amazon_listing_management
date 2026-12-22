import "server-only";

import { getDatabaseClient } from "@/lib/db";
import { listStores } from "@/lib/accounting/accounting-db";

export type SyncConflictMode = "fill_empty" | "update_non_empty";

export interface ExternalSkuSyncItem {
  /** Khoá ngoài từ nguồn (vd id / trello_id trong ns_products) — chỉ để truy vết log trả về */
  external_id?: string | number | null;
  trello_id?: string | null;
  /** Có thể truyền store_id (UUID), store_name, hoặc để trống nếu map theo brand / default_store */
  store_id?: string | null;
  store_name?: string | null;
  sku: string;
  brand?: string | null;
  asin?: string | null;
  fnsku?: string | null;
  product_type?: string | null;
  niche?: string | null;
  event?: string | null;
  /** Chấp nhận cả tên cột gốc của ns_products (trang_thai, loai_fba_fbm, referal_pct, fba_date) */
  status?: string | null;
  trang_thai?: string | null;
  tinh_trang?: string | null;
  loai?: string | null;
  loai_fba_fbm?: string | null;
  pic_idea?: string | null;
  pic_mkt?: string | null;
  design_pic?: string | null;
  mockup?: string | null;
  mockup_url?: string | null;
  amazon_fee?: number | string | null;
  referral_fee_pct?: number | string | null;
  referal_pct?: number | string | null;
  basecost_tb?: number | string | null;
  basecost?: number | string | null;
  thang_listing?: string | null;
  fba_date?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface SyncSkuMasterOptions {
  mode?: SyncConflictMode;
  defaultStoreId?: string;
  defaultStoreName?: string;
  brandStoreMap?: Record<string, string>;
  source?: string;
  dryRun?: boolean;
}

export interface SyncSkuMasterSummary {
  dry_run: boolean;
  mode: SyncConflictMode;
  received: number;
  deduped: number;
  inserted: number;
  updated: number;
  unchanged: number;
  skipped: { sku: string; reason: string }[];
  inserted_skus: { sku: string; store: string }[];
  updated_skus: { sku: string; store: string }[];
}

/** SKU mới tạo từ nguồn ngoài: Loại FBA, % referral 15% (chỉ điền khi nguồn không gửi). */
const NEW_SKU_DEFAULTS = { loai: "FBA", referral_fee_pct: 0.15, status: "Test" } as const;

/** Trạng thái tiếng Anh của nceglobal.store → trạng thái trên Bảng mã. */
const STATUS_MAP: Record<string, string> = {
  test: "Test",
  active: "Phát triển",
  "phát triển": "Phát triển",
  discontinued: "Hủy",
  paused: "Hủy",
  "hủy": "Hủy",
};

/** Trạng thái lạ trả về null để không ghi giá trị ngoài danh sách vào Bảng mã. */
export function mapExternalStatus(v: string | null | undefined): string | null {
  return STATUS_MAP[normalizeLookupKey(v)] ?? null;
}

function cleanText(v: string | null | undefined): string | null {
  if (v == null) return null;
  const t = String(v).trim();
  if (!t || t === "[object Object]") return null;
  return t;
}

function cleanPositiveNumber(v: number | string | null | undefined): number | null {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/,/g, "").trim());
  if (!Number.isFinite(n) || n <= 0) return null;
  return n;
}

function cleanReferralPct(v: number | string | null | undefined): number | null {
  const n = cleanPositiveNumber(v);
  if (n == null) return null;
  // Cột DB là NUMERIC(6,4) lưu dạng 0.15; nếu nguồn gửi 15 (tức 15%) thì quy đổi về 0.15
  const normalized = n > 1 ? n / 100 : n;
  return Number(normalized.toFixed(4));
}

function extractYearMonth(v: string | null | undefined): string | null {
  const t = cleanText(v);
  if (!t) return null;
  // YYYY-MM hoặc YYYY-MM-DD...
  const iso = t.match(/^(\d{4})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}`;
  // DD/MM/YYYY hoặc DD-MM-YYYY
  const dmy = t.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, "0")}`;
  return null;
}

function normalizeLookupKey(v: string | null | undefined): string {
  return (v || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function itemPriorityScore(item: ExternalSkuSyncItem): number {
  const st = normalizeLookupKey(item.status ?? item.trang_thai);
  if (st === "active" || st === "phát triển") return 3;
  if (st === "test") return 2;
  if (st === "paused") return 1;
  return 0;
}

function pickPreferredItem(a: ExternalSkuSyncItem, b: ExternalSkuSyncItem): ExternalSkuSyncItem {
  const pa = itemPriorityScore(a);
  const pb = itemPriorityScore(b);
  if (pa !== pb) return pb > pa ? b : a;
  const ua = cleanText(a.updated_at) || cleanText(a.created_at) || "";
  const ub = cleanText(b.updated_at) || cleanText(b.created_at) || "";
  return ub >= ua ? b : a;
}

/**
 * Đồng bộ SKU từ nguồn ngoài (vd h10-dashboard / ns_products) vào bảng accounting_sku_master.
 * - Tuyệt đối không xoá SKU cũ, không hồi sinh dòng đã bị xoá tay (deleted_at IS NOT NULL).
 * - Không bao giờ ghi đè giá trị rỗng/null lên dữ liệu đang có.
 */
export async function syncExternalSkuMaster(
  items: ExternalSkuSyncItem[],
  options: SyncSkuMasterOptions = {},
): Promise<SyncSkuMasterSummary> {
  const mode: SyncConflictMode = options.mode === "update_non_empty" ? "update_non_empty" : "fill_empty";
  const dryRun = Boolean(options.dryRun);
  const actor = cleanText(options.source) || "api:h10-sync";

  const stores = await listStores();
  const storeById = new Map(stores.map((s) => [s.id.toLowerCase(), s.id]));
  const storeByName = new Map(stores.map((s) => [normalizeLookupKey(s.name), s.id]));

  const brandMap = new Map<string, string>();
  if (options.brandStoreMap) {
    for (const [brand, target] of Object.entries(options.brandStoreMap)) {
      const resolved = storeById.get(target.toLowerCase()) || storeByName.get(normalizeLookupKey(target));
      if (resolved) brandMap.set(normalizeLookupKey(brand), resolved);
    }
  }

  const defaultStoreId =
    (options.defaultStoreId && storeById.get(options.defaultStoreId.toLowerCase())) ||
    (options.defaultStoreName && storeByName.get(normalizeLookupKey(options.defaultStoreName))) ||
    null;

  const resolveStoreId = (item: ExternalSkuSyncItem): string | null => {
    if (item.store_id) {
      const hit = storeById.get(item.store_id.trim().toLowerCase());
      if (hit) return hit;
    }
    if (item.store_name) {
      const hit = storeByName.get(normalizeLookupKey(item.store_name));
      if (hit) return hit;
    }
    if (item.brand) {
      const bKey = normalizeLookupKey(item.brand);
      const mapped = brandMap.get(bKey) || storeByName.get(bKey);
      if (mapped) return mapped;
    }
    return defaultStoreId;
  };

  const skipped: { sku: string; reason: string }[] = [];
  const dedupedMap = new Map<string, { storeId: string; item: ExternalSkuSyncItem }>();

  for (const raw of items) {
    const sku = cleanText(raw.sku);
    if (!sku) {
      skipped.push({ sku: "", reason: "Thiếu mã SKU" });
      continue;
    }
    const storeId = resolveStoreId(raw);
    if (!storeId) {
      skipped.push({ sku, reason: "Không xác định được store_id (thiếu store_id/brand khớp store)" });
      continue;
    }
    const key = `${storeId}::${sku.toLowerCase()}`;
    const existing = dedupedMap.get(key);
    if (existing) {
      dedupedMap.set(key, { storeId, item: pickPreferredItem(existing.item, raw) });
    } else {
      dedupedMap.set(key, { storeId, item: raw });
    }
  }

  const prepared = Array.from(dedupedMap.values());
  if (!prepared.length) {
    return {
      dry_run: dryRun,
      mode,
      received: items.length,
      deduped: 0,
      inserted: 0,
      updated: 0,
      unchanged: 0,
      skipped,
      inserted_skus: [],
      updated_skus: [],
    };
  }

  const sql = await getDatabaseClient();
  let inserted = 0;
  let updated = 0;
  let unchanged = 0;
  const insertedSkus: { sku: string; store: string }[] = [];
  const updatedSkus: { sku: string; store: string }[] = [];
  const storeNameById = new Map(stores.map((s) => [s.id, s.name]));

  // Nhóm theo storeId để kiểm tra tồn tại nhanh trong 1 query mỗi store
  const byStore = new Map<string, { storeId: string; item: ExternalSkuSyncItem }[]>();
  for (const entry of prepared) {
    const list = byStore.get(entry.storeId) || [];
    list.push(entry);
    byStore.set(entry.storeId, list);
  }

  for (const [storeId, entries] of byStore) {
    const skuList = entries.map((e) => cleanText(e.item.sku)!);
    // Tìm ở mọi store, không phân biệt hoa thường: SKU đã thuộc store khác thì không tạo trùng
    const existingRows = await sql<{ store_id: string; sku: string; deleted_at: string | null }[]>`
      SELECT store_id::text, sku, deleted_at::text
      FROM accounting_sku_master
      WHERE LOWER(TRIM(sku)) = ANY(${skuList.map((v) => v.toLowerCase())}::text[])
    `;
    const existingMap = new Map(
      existingRows.filter((r) => r.store_id === storeId).map((r) => [r.sku.trim().toLowerCase(), r]),
    );
    const otherStoreMap = new Map(
      existingRows
        .filter((r) => r.store_id !== storeId && !r.deleted_at)
        .map((r) => [r.sku.trim().toLowerCase(), r.store_id]),
    );
    const storeName = storeNameById.get(storeId) ?? "";

    for (const { item } of entries) {
      const rawSku = cleanText(item.sku)!;
      const hit = existingMap.get(rawSku.toLowerCase());
      const sku = hit?.sku ?? rawSku;
      if (hit?.deleted_at) {
        skipped.push({ sku, reason: "SKU đã bị xoá trên Bảng mã (bỏ qua để không hồi sinh ngoài ý muốn)" });
        continue;
      }
      const otherStoreId = otherStoreMap.get(rawSku.toLowerCase());
      if (!hit && otherStoreId) {
        skipped.push({
          sku,
          reason: `SKU đã có ở store ${storeNameById.get(otherStoreId) ?? otherStoreId} (nguồn ghi ${storeName})`,
        });
        continue;
      }

      const brand = cleanText(item.brand) ?? (hit ? null : storeName || null);
      const productType = cleanText(item.product_type);
      const mockup = cleanText(item.mockup);
      const mockupUrl = cleanText(item.mockup_url);
      const asin = cleanText(item.asin);
      const fnsku = cleanText(item.fnsku);
      const amazonFee = cleanPositiveNumber(item.amazon_fee);
      const referralFeePct = cleanReferralPct(item.referral_fee_pct ?? item.referal_pct);
      const picMkt = cleanText(item.pic_mkt);
      const loai = cleanText(item.loai ?? item.loai_fba_fbm);
      const niche = cleanText(item.niche);
      const picIdea = cleanText(item.pic_idea);
      const status = mapExternalStatus(item.status ?? item.trang_thai);
      const event = cleanText(item.event);
      const tinhTrang = cleanText(item.tinh_trang);
      const designPic = cleanText(item.design_pic);
      const thangListing = extractYearMonth(item.thang_listing ?? item.fba_date ?? item.created_at);
      const basecostTb = cleanPositiveNumber(item.basecost_tb ?? item.basecost);

      if (dryRun) {
        if (hit) {
          updated += 1;
          updatedSkus.push({ sku, store: storeName });
        } else {
          inserted += 1;
          insertedSkus.push({ sku, store: storeName });
        }
        continue;
      }

      if (!hit) {
        const created = await sql<{ id: string }[]>`
          INSERT INTO accounting_sku_master (
            store_id, sku, brand, product_type, mockup, mockup_url,
            asin, fnsku, amazon_fee, referral_fee_pct, pic_mkt,
            loai, niche, pic_idea, status, event, tinh_trang,
            design_pic, thang_listing, basecost_tb,
            source, last_changed_by, updated_at
          ) VALUES (
            ${storeId}, ${sku}, ${brand}, ${productType}, ${mockup ?? mockupUrl}, ${mockupUrl},
            ${asin}, ${fnsku}, ${amazonFee}, ${referralFeePct ?? NEW_SKU_DEFAULTS.referral_fee_pct}, ${picMkt},
            ${loai ?? NEW_SKU_DEFAULTS.loai}, ${niche}, ${picIdea}, ${status ?? NEW_SKU_DEFAULTS.status}, ${event}, ${tinhTrang},
            ${designPic}, ${thangListing}, ${basecostTb},
            'h10-sync', ${actor}, NOW()
          )
          ON CONFLICT (store_id, sku) DO NOTHING
          RETURNING id
        `;
        if (created.length > 0) {
          inserted += 1;
          insertedSkus.push({ sku, store: storeName });
        } else unchanged += 1;
        continue;
      }

      // Đã tồn tại và chưa bị xoá: cập nhật an toàn theo mode
      const res =
        mode === "fill_empty"
          ? await sql<{ id: string }[]>`
              UPDATE accounting_sku_master AS t SET
                brand = COALESCE(NULLIF(TRIM(t.brand), ''), ${brand}),
                product_type = COALESCE(NULLIF(TRIM(t.product_type), ''), ${productType}),
                mockup = COALESCE(NULLIF(TRIM(t.mockup), ''), ${mockup}),
                mockup_url = COALESCE(NULLIF(TRIM(t.mockup_url), ''), ${mockupUrl}),
                asin = COALESCE(NULLIF(TRIM(t.asin), ''), ${asin}),
                fnsku = COALESCE(NULLIF(TRIM(t.fnsku), ''), ${fnsku}),
                amazon_fee = COALESCE(t.amazon_fee, ${amazonFee}),
                referral_fee_pct = COALESCE(t.referral_fee_pct, ${referralFeePct}),
                pic_mkt = COALESCE(NULLIF(TRIM(t.pic_mkt), ''), ${picMkt}),
                loai = COALESCE(NULLIF(TRIM(t.loai), ''), ${loai}),
                niche = COALESCE(NULLIF(TRIM(t.niche), ''), ${niche}),
                pic_idea = COALESCE(NULLIF(TRIM(t.pic_idea), ''), ${picIdea}),
                status = COALESCE(NULLIF(TRIM(t.status), ''), ${status}),
                event = COALESCE(NULLIF(TRIM(t.event), ''), ${event}),
                tinh_trang = COALESCE(NULLIF(TRIM(t.tinh_trang), ''), ${tinhTrang}),
                design_pic = COALESCE(NULLIF(TRIM(t.design_pic), ''), ${designPic}),
                thang_listing = COALESCE(NULLIF(TRIM(t.thang_listing), ''), ${thangListing}),
                basecost_tb = COALESCE(t.basecost_tb, ${basecostTb}),
                last_changed_by = ${actor},
                updated_at = NOW()
              WHERE t.store_id = ${storeId} AND t.sku = ${sku} AND t.deleted_at IS NULL
                AND (
                  (NULLIF(TRIM(t.brand), '') IS NULL AND ${brand}::text IS NOT NULL)
                  OR (NULLIF(TRIM(t.product_type), '') IS NULL AND ${productType}::text IS NOT NULL)
                  OR (NULLIF(TRIM(t.mockup), '') IS NULL AND ${mockup}::text IS NOT NULL)
                  OR (NULLIF(TRIM(t.mockup_url), '') IS NULL AND ${mockupUrl}::text IS NOT NULL)
                  OR (NULLIF(TRIM(t.asin), '') IS NULL AND ${asin}::text IS NOT NULL)
                  OR (NULLIF(TRIM(t.fnsku), '') IS NULL AND ${fnsku}::text IS NOT NULL)
                  OR (t.amazon_fee IS NULL AND ${amazonFee}::numeric IS NOT NULL)
                  OR (t.referral_fee_pct IS NULL AND ${referralFeePct}::numeric IS NOT NULL)
                  OR (NULLIF(TRIM(t.pic_mkt), '') IS NULL AND ${picMkt}::text IS NOT NULL)
                  OR (NULLIF(TRIM(t.loai), '') IS NULL AND ${loai}::text IS NOT NULL)
                  OR (NULLIF(TRIM(t.niche), '') IS NULL AND ${niche}::text IS NOT NULL)
                  OR (NULLIF(TRIM(t.pic_idea), '') IS NULL AND ${picIdea}::text IS NOT NULL)
                  OR (NULLIF(TRIM(t.status), '') IS NULL AND ${status}::text IS NOT NULL)
                  OR (NULLIF(TRIM(t.event), '') IS NULL AND ${event}::text IS NOT NULL)
                  OR (NULLIF(TRIM(t.tinh_trang), '') IS NULL AND ${tinhTrang}::text IS NOT NULL)
                  OR (NULLIF(TRIM(t.design_pic), '') IS NULL AND ${designPic}::text IS NOT NULL)
                  OR (NULLIF(TRIM(t.thang_listing), '') IS NULL AND ${thangListing}::text IS NOT NULL)
                  OR (t.basecost_tb IS NULL AND ${basecostTb}::numeric IS NOT NULL)
                )
              RETURNING t.id
            `
          : await sql<{ id: string }[]>`
              UPDATE accounting_sku_master AS t SET
                brand = COALESCE(${brand}, t.brand),
                product_type = COALESCE(${productType}, t.product_type),
                mockup = COALESCE(${mockup}, t.mockup),
                mockup_url = COALESCE(${mockupUrl}, t.mockup_url),
                asin = COALESCE(${asin}, t.asin),
                fnsku = COALESCE(${fnsku}, t.fnsku),
                amazon_fee = COALESCE(${amazonFee}, t.amazon_fee),
                referral_fee_pct = COALESCE(${referralFeePct}, t.referral_fee_pct),
                pic_mkt = COALESCE(${picMkt}, t.pic_mkt),
                loai = COALESCE(${loai}, t.loai),
                niche = COALESCE(${niche}, t.niche),
                pic_idea = COALESCE(${picIdea}, t.pic_idea),
                status = COALESCE(${status}, t.status),
                event = COALESCE(${event}, t.event),
                tinh_trang = COALESCE(${tinhTrang}, t.tinh_trang),
                design_pic = COALESCE(${designPic}, t.design_pic),
                thang_listing = COALESCE(${thangListing}, t.thang_listing),
                basecost_tb = COALESCE(${basecostTb}, t.basecost_tb),
                last_changed_by = ${actor},
                updated_at = NOW()
              WHERE t.store_id = ${storeId} AND t.sku = ${sku} AND t.deleted_at IS NULL
                AND (
                  (${brand}::text IS NOT NULL AND t.brand IS DISTINCT FROM ${brand})
                  OR (${productType}::text IS NOT NULL AND t.product_type IS DISTINCT FROM ${productType})
                  OR (${mockup}::text IS NOT NULL AND t.mockup IS DISTINCT FROM ${mockup})
                  OR (${mockupUrl}::text IS NOT NULL AND t.mockup_url IS DISTINCT FROM ${mockupUrl})
                  OR (${asin}::text IS NOT NULL AND t.asin IS DISTINCT FROM ${asin})
                  OR (${fnsku}::text IS NOT NULL AND t.fnsku IS DISTINCT FROM ${fnsku})
                  OR (${amazonFee}::numeric IS NOT NULL AND t.amazon_fee IS DISTINCT FROM ${amazonFee})
                  OR (${referralFeePct}::numeric IS NOT NULL AND t.referral_fee_pct IS DISTINCT FROM ${referralFeePct})
                  OR (${picMkt}::text IS NOT NULL AND t.pic_mkt IS DISTINCT FROM ${picMkt})
                  OR (${loai}::text IS NOT NULL AND t.loai IS DISTINCT FROM ${loai})
                  OR (${niche}::text IS NOT NULL AND t.niche IS DISTINCT FROM ${niche})
                  OR (${picIdea}::text IS NOT NULL AND t.pic_idea IS DISTINCT FROM ${picIdea})
                  OR (${status}::text IS NOT NULL AND t.status IS DISTINCT FROM ${status})
                  OR (${event}::text IS NOT NULL AND t.event IS DISTINCT FROM ${event})
                  OR (${tinhTrang}::text IS NOT NULL AND t.tinh_trang IS DISTINCT FROM ${tinhTrang})
                  OR (${designPic}::text IS NOT NULL AND t.design_pic IS DISTINCT FROM ${designPic})
                  OR (${thangListing}::text IS NOT NULL AND t.thang_listing IS DISTINCT FROM ${thangListing})
                  OR (${basecostTb}::numeric IS NOT NULL AND t.basecost_tb IS DISTINCT FROM ${basecostTb})
                )
              RETURNING t.id
            `;

      if (res.length > 0) {
        updated += 1;
        updatedSkus.push({ sku, store: storeName });
      } else unchanged += 1;
    }
  }

  return {
    dry_run: dryRun,
    mode,
    received: items.length,
    deduped: prepared.length,
    inserted,
    updated,
    unchanged,
    skipped,
    inserted_skus: insertedSkus,
    updated_skus: updatedSkus,
  };
}

