// Lên camp SKU mới — dữ liệu: thông tin SKU từ BẢNG MÃ (thay Google Sheets của tool cũ)
// và kho file keyword (thay SQLite kw_files).
import crypto from "node:crypto";
import { getDatabaseClient } from "@/lib/db";
import type { NewCampSkuInfo } from "./new-camp-generator";
import { BRAND_ENTITY_PATTERN, storeKey, type StoreSbDefaults } from "./new-camp-fields";
import { accountingNameOfPpcStore } from "./store-aliases";

type SkuRow = {
  sku: string;
  product_type: string | null;
  niche: string | null;
  pic_mkt: string | null;
  brand: string | null;
  brand_entity_id: string | null;
  creative_asins_video: string | null;
  creative_asins_collection: string | null;
  video_media_ids: string | null;
  creative_headline: string | null;
  brand_logo_asset_id: string | null;
  landing_page_url: string | null;
  store_name: string | null;
  asin: string | null;
  mockup_url: string | null;
  status: string | null;
};

/**
 * Danh sách SKU theo loại hình: FBA = BẢNG MÃ (accounting_sku_master), FBM = BẢNG MÃ FBM.
 * SKU trùng (nhiều store / nhiều ASIN) lấy dòng điền đủ thông tin nhất, như tool cũ gộp các sheet.
 */
// ---------------------------------------------------------------------------
// Brand Entity ID theo store
// ---------------------------------------------------------------------------

const LOGO_PATTERN = /^amzn1\.assetlibrary\.asset1\.[a-z0-9]+(:version_v\d+)?$/i;

let brandCache: { at: number; entities: Map<string, string>; logos: Map<string, string> } | null = null;

async function getStoreBrandConfig() {
  if (brandCache && Date.now() - brandCache.at < 60_000) return brandCache;
  const sql = await getDatabaseClient();
  const rows = await sql<{ store_name: string; brand_entity_id: string | null; brand_logo_asset_id: string | null }[]>`
    SELECT store_name, brand_entity_id, brand_logo_asset_id FROM ppc_store_brand_entities
  `;
  const entities = new Map<string, string>();
  const logos = new Map<string, string>();
  for (const r of rows) {
    if (r.brand_entity_id) entities.set(storeKey(r.store_name), r.brand_entity_id);
    if (r.brand_logo_asset_id) logos.set(storeKey(r.store_name), r.brand_logo_asset_id);
  }
  brandCache = { at: Date.now(), entities, logos };
  return brandCache;
}

export async function getStoreBrandEntities(): Promise<Map<string, string>> {
  return (await getStoreBrandConfig()).entities;
}

export interface StoreBrandRow {
  store: string;
  brandEntityId: string;
  brandLogoAssetId: string;
  updatedBy: string | null;
  updatedAt: string | null;
}

/** Danh sách store trong Bảng mã + Entity / Logo đã lưu (để xem / sửa trên web). */
export async function listStoreBrandEntities(): Promise<StoreBrandRow[]> {
  const sql = await getDatabaseClient();
  const rows = await sql<{ store: string; brand_entity_id: string | null; brand_logo_asset_id: string | null; updated_by: string | null; updated_at: Date | null }[]>`
    WITH names AS (
      SELECT UPPER(BTRIM(name)) AS store FROM stores WHERE status = 'active'
      UNION SELECT store_name FROM ppc_store_brand_entities
    )
    SELECT n.store, e.brand_entity_id, e.brand_logo_asset_id, e.updated_by, e.updated_at
    FROM names n LEFT JOIN ppc_store_brand_entities e ON e.store_name = n.store
    ORDER BY n.store
  `;
  return rows.map((r) => ({
    store: r.store,
    brandEntityId: r.brand_entity_id || "",
    brandLogoAssetId: r.brand_logo_asset_id || "",
    updatedBy: r.updated_by,
    updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : null,
  }));
}

/** Lưu Entity và/hoặc Logo của store; chuỗi rỗng = xoá trường đó, undefined = giữ nguyên. */
export async function saveStoreBrand(storeName: string, patch: { brandEntityId?: string; brandLogoAssetId?: string }, userId: string): Promise<void> {
  const store = storeKey(storeName);
  if (!store) throw new Error("Thiếu tên store.");
  const entity = patch.brandEntityId?.trim().toUpperCase();
  const logo = patch.brandLogoAssetId?.trim();
  if (entity && !BRAND_ENTITY_PATTERN.test(entity)) throw new Error("Brand Entity ID phải dạng ENTITY + chữ/số.");
  if (logo && !LOGO_PATTERN.test(logo)) throw new Error("Logo Asset ID phải dạng amzn1.assetlibrary.asset1…");
  const sql = await getDatabaseClient();
  await sql`
    INSERT INTO ppc_store_brand_entities (store_name, brand_entity_id, brand_logo_asset_id, updated_by, updated_at)
    VALUES (${store}, ${entity || null}, ${logo || null}, ${userId}, NOW())
    ON CONFLICT (store_name) DO UPDATE SET
      brand_entity_id = CASE WHEN ${entity !== undefined} THEN EXCLUDED.brand_entity_id ELSE ppc_store_brand_entities.brand_entity_id END,
      brand_logo_asset_id = CASE WHEN ${logo !== undefined} THEN EXCLUDED.brand_logo_asset_id ELSE ppc_store_brand_entities.brand_logo_asset_id END,
      updated_by = EXCLUDED.updated_by,
      updated_at = NOW()
  `;
  await sql`DELETE FROM ppc_store_brand_entities WHERE store_name = ${store} AND brand_entity_id IS NULL AND brand_logo_asset_id IS NULL`;
  brandCache = null;
  ttlCache.clear();
}

/** Cache ngắn (60s) + gộp các lần gọi đồng thời: các truy vấn Bảng mã bên dưới quét cả bảng, mở panel Lên camp gọi nhiều lần. */
const ttlCache = new Map<string, { at: number; value: Promise<unknown> }>();
function cachedFor<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = ttlCache.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit.value as Promise<T>;
  const value = load();
  ttlCache.set(key, { at: Date.now(), value });
  value.catch(() => {
    if (ttlCache.get(key)?.value === value) ttlCache.delete(key);
  });
  return value;
}

/** Mỗi store dùng 1 logo: logo đã lưu theo store, chưa có thì lấy logo nhiều SKU dùng nhất (BẢNG MÃ FBA + FBM). */
function getStoreLogos(): Promise<Map<string, string>> {
  return cachedFor("storeLogos", loadStoreLogos);
}

async function loadStoreLogos(): Promise<Map<string, string>> {
  const sql = await getDatabaseClient();
  const saved = (await getStoreBrandConfig()).logos;
  const rows = await sql<{ store_name: string | null; logo: string; n: number }[]>`
    SELECT s.name AS store_name, BTRIM(m.brand_logo_asset_id) AS logo, COUNT(*)::int AS n
    FROM (
      SELECT store_id, brand_logo_asset_id FROM accounting_sku_master WHERE deleted_at IS NULL
      UNION ALL
      SELECT store_id, brand_logo_asset_id FROM accounting_sku_master_fbm WHERE deleted_at IS NULL
    ) m
    JOIN stores s ON s.id = m.store_id
    WHERE BTRIM(COALESCE(m.brand_logo_asset_id, '')) <> ''
    GROUP BY 1, 2
    ORDER BY n DESC
  `;
  const map = new Map(saved);
  for (const r of rows) {
    const key = storeKey(r.store_name);
    if (key && !map.has(key) && LOGO_PATTERN.test(r.logo)) map.set(key, r.logo);
  }
  return map;
}

/**
 * Thông số SB theo store, dùng chung FBA và FBM: Entity / Logo đã lưu theo store (chưa lưu thì lấy giá trị nhiều SKU
 * dùng nhất), Brand Name nhiều SKU dùng nhất — gom cả BẢNG MÃ FBA lẫn FBM.
 */
export function getStoreSbDefaults(storeName: string): Promise<StoreSbDefaults> {
  return cachedFor(`sbDefaults:${storeName}`, () => loadStoreSbDefaults(storeName));
}

async function loadStoreSbDefaults(storeName: string): Promise<StoreSbDefaults> {
  // Sale KW truyền tên store PPC (HSOSTORE) — Entity / Logo / Brand lưu theo tên Bảng mã (WARMSTOREY)
  const store = storeKey(storeName ? accountingNameOfPpcStore(storeName) : storeName);
  const empty = { brandEntityId: "", brandLogoAssetId: "", brand: "" };
  if (!store) return empty;
  const sql = await getDatabaseClient();
  const [entities, logos] = await Promise.all([getStoreBrandEntities(), getStoreLogos()]);
  const top = async (col: "brand" | "brand_entity_id") => {
    const rows = await sql<{ v: string }[]>`
      SELECT BTRIM(m.${sql(col)}) AS v
      FROM (
        SELECT store_id, brand, brand_entity_id FROM accounting_sku_master WHERE deleted_at IS NULL
        UNION ALL
        SELECT store_id, brand, brand_entity_id FROM accounting_sku_master_fbm WHERE deleted_at IS NULL
      ) m
      JOIN stores s ON s.id = m.store_id
      WHERE UPPER(BTRIM(s.name)) = ${store} AND BTRIM(COALESCE(m.${sql(col)}, '')) <> ''
      GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 1
    `;
    return rows[0]?.v || "";
  };
  const [brand, entityTop] = await Promise.all([top("brand"), entities.has(store) ? Promise.resolve("") : top("brand_entity_id")]);
  return {
    brandEntityId: entities.get(store) || (BRAND_ENTITY_PATTERN.test(entityTop.toUpperCase()) ? entityTop.toUpperCase() : ""),
    brandLogoAssetId: logos.get(store) || "",
    brand,
  };
}

/** Lên camp từ search term: BẢNG MÃ đang chọn trước, SKU không có thì lấy từ bảng còn lại (FBA ↔ FBM). */
export async function listLaunchSkus(primary: "FBA" | "FBM", onlySkus?: string[]): Promise<NewCampSkuInfo[]> {
  const [main, other] = await Promise.all([listNewCampSkus(primary, onlySkus), listNewCampSkus(primary === "FBA" ? "FBM" : "FBA", onlySkus)]);
  const seen = new Set(main.map((x) => x.sku.toUpperCase()));
  return [...main, ...other.filter((x) => !seen.has(x.sku.toUpperCase()))];
}

/** onlySkus: chỉ lấy các SKU này (panel Lên camp chỉ cần vài SKU, không tải cả nghìn dòng). */
export function listNewCampSkus(loaiHinh: "FBA" | "FBM", onlySkus?: string[]): Promise<NewCampSkuInfo[]> {
  if (onlySkus) return onlySkus.length ? loadNewCampSkus(loaiHinh, onlySkus) : Promise.resolve([]);
  return cachedFor(`skus:${loaiHinh}`, () => loadNewCampSkus(loaiHinh));
}

async function loadNewCampSkus(loaiHinh: "FBA" | "FBM", onlySkus?: string[]): Promise<NewCampSkuInfo[]> {
  const sql = await getDatabaseClient();
  const storeEntities = await getStoreBrandEntities();
  const table = loaiHinh === "FBM" ? sql("accounting_sku_master_fbm") : sql("accounting_sku_master");
  const storeLogoPromise = getStoreLogos(); // chạy song song với truy vấn SKU
  const rows = await sql<SkuRow[]>`
    SELECT DISTINCT ON (UPPER(BTRIM(m.sku)))
      BTRIM(m.sku) AS sku,
      BTRIM(m.product_type) AS product_type,
      BTRIM(m.niche) AS niche,
      BTRIM(m.pic_mkt) AS pic_mkt,
      BTRIM(m.brand) AS brand,
      BTRIM(m.brand_entity_id) AS brand_entity_id,
      BTRIM(m.creative_asins_video) AS creative_asins_video,
      BTRIM(m.creative_asins_collection) AS creative_asins_collection,
      BTRIM(m.video_media_ids) AS video_media_ids,
      BTRIM(m.creative_headline) AS creative_headline,
      BTRIM(m.brand_logo_asset_id) AS brand_logo_asset_id,
      BTRIM(m.landing_page_url) AS landing_page_url,
      s.name AS store_name,
      BTRIM(m.asin) AS asin,
      BTRIM(m.status) AS status,
      COALESCE(NULLIF(BTRIM(m.mockup_url), ''), NULLIF(BTRIM(m.mockup), '')) AS mockup_url
    FROM ${table} m
    LEFT JOIN stores s ON s.id = m.store_id
    WHERE m.deleted_at IS NULL AND BTRIM(COALESCE(m.sku, '')) <> ''
      ${onlySkus ? sql`AND UPPER(BTRIM(m.sku)) = ANY(${onlySkus})` : sql``}
    ORDER BY
      UPPER(BTRIM(m.sku)),
      (LOWER(BTRIM(COALESCE(m.status, ''))) IN ('off', 'hủy', 'huỷ', 'cũ')) ASC,
      (
        (NULLIF(BTRIM(m.product_type), '') IS NOT NULL)::int + (NULLIF(BTRIM(m.niche), '') IS NOT NULL)::int
        + (NULLIF(BTRIM(m.pic_mkt), '') IS NOT NULL)::int + (NULLIF(BTRIM(m.brand), '') IS NOT NULL)::int
        + (NULLIF(BTRIM(m.brand_entity_id), '') IS NOT NULL)::int + (NULLIF(BTRIM(m.creative_asins_video), '') IS NOT NULL)::int
        + (NULLIF(BTRIM(m.creative_asins_collection), '') IS NOT NULL)::int + (NULLIF(BTRIM(m.video_media_ids), '') IS NOT NULL)::int
        + (NULLIF(BTRIM(m.creative_headline), '') IS NOT NULL)::int + (NULLIF(BTRIM(m.brand_logo_asset_id), '') IS NOT NULL)::int
        + (NULLIF(BTRIM(m.landing_page_url), '') IS NOT NULL)::int
      ) DESC,
      m.updated_at DESC NULLS LAST
  `;
  const storeLogo = await storeLogoPromise;
  return rows
    .map((r) => ({
      sku: r.sku,
      productType: r.product_type || "",
      niche: r.niche || "",
      picMkt: r.pic_mkt || "",
      brand: r.brand || "",
      // Entity chuẩn của store; Creative ASIN (Video, Collection) luôn là ASIN của chính SKU (khớp 100% Bảng mã FBM, 842/845 FBA)
      brandEntityId: storeEntities.get(storeKey(r.store_name)) || r.brand_entity_id || "",
      creativeAsinsVideo: r.asin || r.creative_asins_video || "",
      creativeAsinsCollection: r.asin || r.creative_asins_collection || "",
      videoMediaIds: r.video_media_ids || "",
      creativeHeadline: r.creative_headline || "",
      brandLogoAssetId: storeLogo.get(storeKey(r.store_name)) || (LOGO_PATTERN.test(r.brand_logo_asset_id || "") ? r.brand_logo_asset_id : "") || "",
      landingPageUrl: r.landing_page_url || "",
      storeName: r.store_name || "",
      asin: r.asin || "",
      status: r.status || "",
      mockupUrl: r.mockup_url || "",
    }))
    .sort((a, b) => (a.sku < b.sku ? -1 : a.sku > b.sku ? 1 : 0));
}

export async function saveKwFile(teamId: string, userId: string, fileName: string, data: Buffer): Promise<number> {
  const sql = await getDatabaseClient();
  const rows = await sql<{ id: string }[]>`
    INSERT INTO ppc_new_camp_kw_files (team_id, file_name, file_data, created_by)
    VALUES (${teamId}, ${fileName}, ${data}, ${userId})
    RETURNING id
  `;
  return Number(rows[0].id);
}

/** Bỏ dấu tiếng Việt + chữ thường, gom ký tự không phải chữ/số thành khoảng trắng ("Trường - Veteran" → "truong veteran"). */
function foldText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Tìm file keyword trong kho: mỗi từ gõ vào phải có trong tên file (không phân biệt dấu / thứ tự / dấu "-").
 * Query rỗng → các file mới nhất. Trùng tên thì chỉ giữ bản mới nhất.
 */
export async function searchKwFiles(teamId: string, query: string, limit = 30): Promise<Array<{ id: number; name: string; createdAt: string }>> {
  const sql = await getDatabaseClient();
  // Chỉ đọc tên (không đọc file_data); kho nhỏ nên lọc trong JS để tìm được không dấu
  const rows = await sql<{ id: string; file_name: string; created_at: Date }[]>`
    SELECT id, file_name, created_at
    FROM ppc_new_camp_kw_files
    WHERE team_id = ${teamId}
    ORDER BY created_at DESC, id DESC
    LIMIT 2000
  `;
  const tokens = foldText(query).split(" ").filter(Boolean);
  const seen = new Set<string>();
  const out: Array<{ id: number; name: string; createdAt: string }> = [];
  for (const r of rows) {
    const folded = foldText(r.file_name);
    if (seen.has(folded)) continue;
    if (tokens.length && !tokens.every((t) => folded.includes(t))) continue;
    seen.add(folded);
    out.push({ id: Number(r.id), name: r.file_name, createdAt: new Date(r.created_at).toISOString() });
    if (out.length >= limit) break;
  }
  return out;
}

/** Các file trong kho cùng tên (để chặn lưu trùng một bộ keyword). */
export async function listKwFilesByName(teamId: string, fileName: string): Promise<Array<{ id: number; data: Buffer }>> {
  const sql = await getDatabaseClient();
  const rows = await sql<{ id: string; file_data: Buffer }[]>`
    SELECT id, file_data FROM ppc_new_camp_kw_files
    WHERE team_id = ${teamId} AND file_name = ${fileName}
    ORDER BY created_at DESC, id DESC
    LIMIT 20
  `;
  return rows.map((r) => ({ id: Number(r.id), data: Buffer.from(r.file_data) }));
}

export async function getKwFile(teamId: string, id: number): Promise<{ name: string; data: Buffer } | null> {
  const sql = await getDatabaseClient();
  const rows = await sql<{ file_name: string; file_data: Buffer }[]>`
    SELECT file_name, file_data FROM ppc_new_camp_kw_files WHERE team_id = ${teamId} AND id = ${id} LIMIT 1
  `;
  return rows[0] ? { name: rows[0].file_name, data: Buffer.from(rows[0].file_data) } : null;
}

// ---------------------------------------------------------------------------
// Tên campaign đã có trên Amazon (chặn lên trùng)
// ---------------------------------------------------------------------------

export interface ExistingCampaign {
  name: string;
  store: string;
  state: string;
}

const EXISTING_TTL_MS = 15 * 60 * 1000;
const existingCache = new Map<string, { at: number; index: Map<string, ExistingCampaign> }>();

export function normalizeCampaignName(name: string): string {
  return name.replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * Tên campaign hiện có của team: snapshot đang dùng (coverage dài nhất) của từng store trong ppc_campaign_summary
 * + camp đã đẩy lên qua web 30 ngày gần đây (có thể chưa kịp vào báo cáo).
 * Quét ~80k dòng (~1-2 giây) nên giữ trong bộ nhớ 15 phút.
 */
async function existingCampaignIndex(teamId: string): Promise<Map<string, ExistingCampaign>> {
  const cached = existingCache.get(teamId);
  if (cached && Date.now() - cached.at < EXISTING_TTL_MS) return cached.index;
  const sql = await getDatabaseClient();
  const index = new Map<string, ExistingCampaign>();
  await sql.begin(async (tx) => {
    await tx`SET LOCAL statement_timeout = '20s'`;
    const rows = await tx<{ campaign_name: string; store_name: string; campaign_state: string | null }[]>`
      WITH snap AS (
        SELECT DISTINCT ON (store_id) store_id, snapshot_id, coverage_days
        FROM ppc_active_snapshots
        WHERE team_id = ${teamId}
        ORDER BY store_id, coverage_days DESC
      )
      SELECT c.campaign_name, s.name AS store_name, c.campaign_state
      FROM snap
      JOIN ppc_campaign_summary c
        ON c.store_id = snap.store_id AND c.coverage_days = snap.coverage_days AND c.snapshot_id = snap.snapshot_id
      JOIN ppc_stores s ON s.id = c.store_id
    `;
    for (const r of rows) index.set(normalizeCampaignName(r.campaign_name), { name: r.campaign_name, store: r.store_name, state: (r.campaign_state || "").toLowerCase() });
    const uploaded = await tx<{ name: string; store_name: string; status: string }[]>`
      SELECT DISTINCT p->>'campaignName' AS name, s.name AS store_name, l.status
      FROM ppc_auto_upload_logs l
      JOIN ppc_stores s ON s.id = l.store_id
      CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(l.actions_payload) = 'array' THEN l.actions_payload ELSE '[]'::jsonb END) p
      WHERE l.team_id = ${teamId}
        AND l.created_at > NOW() - INTERVAL '30 days'
        AND l.status NOT IN ('FAILED')
        AND p->>'actionType' = 'CREATE_CAMPAIGN'
        AND COALESCE(p->>'campaignName', '') <> ''
    `;
    for (const r of uploaded) {
      const key = normalizeCampaignName(r.name);
      if (!index.has(key)) index.set(key, { name: r.name, store: r.store_name, state: `vừa upload (${r.status.toLowerCase()})` });
    }
  });
  existingCache.set(teamId, { at: Date.now(), index });
  return index;
}

/** Trả về các tên trong danh sách đã tồn tại (so không phân biệt hoa thường / dấu cách thừa). */
export async function findExistingCampaigns(teamId: string, names: string[]): Promise<Record<string, ExistingCampaign>> {
  if (names.length === 0) return {};
  const index = await existingCampaignIndex(teamId);
  const out: Record<string, ExistingCampaign> = {};
  for (const n of names) {
    const hit = index.get(normalizeCampaignName(n));
    if (hit) out[n] = hit;
  }
  return out;
}

/** Sau khi đẩy camp mới lên: thêm vào bộ nhớ để lần sau chặn ngay, không chờ hết 15 phút. */
export function rememberUploadedCampaigns(teamId: string, storeName: string, names: string[]) {
  const cached = existingCache.get(teamId);
  if (!cached) return;
  for (const n of names) cached.index.set(normalizeCampaignName(n), { name: n, store: storeName, state: "vừa upload" });
}

// ---------------------------------------------------------------------------
// Bộ keyword + bid đã lên camp (tab "Đã lên camp" ở bước File keyword)
// ---------------------------------------------------------------------------

export interface LaunchedKwPart {
  name: string;
  keywords: string[];
  bids: string[];
}

export interface LaunchedKwSetSummary {
  id: number;
  skus: string[];
  sourceName: string;
  niche: string;
  productType: string;
  pic: string;
  kwPlus: boolean;
  campaigns: string[];
  output: "download" | "upload";
  stores: string[];
  launchCount: number;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  partCount: number;
  /** Tên các part (đuôi tên camp) để phân biệt các bản của cùng SKU */
  partNames: string[];
  keywordCount: number;
  bidMin: number | null;
  bidMax: number | null;
}

export interface LaunchedKwSet extends LaunchedKwSetSummary {
  parts: LaunchedKwPart[];
}

/** Chữ ký nội dung bộ keyword (tên part + keyword + bid) để lên lại cùng bộ không lưu trùng. */
export function launchedKwSignature(parts: LaunchedKwPart[]): string {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(parts.map((p) => [p.name.trim(), p.keywords.map((k) => k.trim()), p.bids.map((b) => b.trim())])))
    .digest("hex");
}

export async function saveLaunchedKwSet(input: {
  teamId: string;
  userId: string;
  userName: string;
  skus: string[];
  parts: LaunchedKwPart[];
  kwPlus: boolean;
  sourceName: string;
  niche: string;
  productType: string;
  pic: string;
  campaigns: string[];
  output: "download" | "upload";
  stores: string[];
}): Promise<number> {
  const skus = [...new Set(input.skus.map((s) => s.trim().toUpperCase()).filter(Boolean))].sort();
  const sql = await getDatabaseClient();
  const rows = await sql<{ id: string }[]>`
    INSERT INTO ppc_new_camp_launched_kw_sets (
      team_id, skus, skus_key, signature, kw_parts, kw_plus, source_name, niche, product_type, pic,
      campaigns, output, stores, created_by, created_by_name
    ) VALUES (
      ${input.teamId}, ${skus}, ${skus.join("|")}, ${launchedKwSignature(input.parts)}, ${sql.json(input.parts as never)},
      ${input.kwPlus}, ${input.sourceName.slice(0, 300)}, ${input.niche.slice(0, 200)}, ${input.productType.slice(0, 200)},
      ${input.pic.slice(0, 100)}, ${sql.json(input.campaigns.slice(0, 500) as never)}, ${input.output}, ${input.stores},
      ${input.userId}, ${input.userName.slice(0, 120)}
    )
    ON CONFLICT (team_id, skus_key, signature) DO UPDATE SET
      kw_plus = EXCLUDED.kw_plus,
      source_name = CASE WHEN EXCLUDED.source_name <> '' THEN EXCLUDED.source_name ELSE ppc_new_camp_launched_kw_sets.source_name END,
      niche = EXCLUDED.niche,
      product_type = EXCLUDED.product_type,
      pic = EXCLUDED.pic,
      campaigns = EXCLUDED.campaigns,
      -- Đã upload Amazon một lần thì giữ nhãn upload
      output = CASE WHEN ppc_new_camp_launched_kw_sets.output = 'upload' THEN 'upload' ELSE EXCLUDED.output END,
      stores = (SELECT ARRAY(SELECT DISTINCT unnest(ppc_new_camp_launched_kw_sets.stores || EXCLUDED.stores))),
      launch_count = ppc_new_camp_launched_kw_sets.launch_count + 1,
      created_by = EXCLUDED.created_by,
      created_by_name = EXCLUDED.created_by_name,
      updated_at = NOW()
    RETURNING id
  `;
  return Number(rows[0].id);
}

type LaunchedRow = {
  id: string;
  skus: string[];
  kw_parts: LaunchedKwPart[];
  kw_plus: boolean;
  source_name: string;
  niche: string;
  product_type: string;
  pic: string;
  campaigns: string[];
  output: string;
  stores: string[];
  launch_count: number;
  created_by_name: string;
  created_at: Date;
  updated_at: Date;
};

function toLaunchedSet(r: LaunchedRow): LaunchedKwSet {
  const parts = Array.isArray(r.kw_parts) ? r.kw_parts : [];
  const bids = parts.flatMap((p) => p.bids.map((b) => Number.parseFloat(b))).filter((n) => Number.isFinite(n));
  return {
    id: Number(r.id),
    skus: r.skus ?? [],
    sourceName: r.source_name,
    niche: r.niche,
    productType: r.product_type,
    pic: r.pic,
    kwPlus: r.kw_plus,
    campaigns: Array.isArray(r.campaigns) ? r.campaigns : [],
    output: r.output === "upload" ? "upload" : "download",
    stores: r.stores ?? [],
    launchCount: r.launch_count,
    createdByName: r.created_by_name,
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
    partCount: parts.length,
    partNames: parts.map((p) => p.name),
    keywordCount: parts.reduce((n, p) => n + p.keywords.length, 0),
    bidMin: bids.length ? Math.min(...bids) : null,
    bidMax: bids.length ? Math.max(...bids) : null,
    parts,
  };
}

/**
 * Tìm bộ keyword đã lên camp: mỗi từ gõ vào phải có trong SKU / ngách / phôi / PIC / tên file / keyword
 * (không phân biệt dấu). Query rỗng → mới nhất trước.
 */
export async function searchLaunchedKwSets(teamId: string, query: string, limit = 40): Promise<LaunchedKwSetSummary[]> {
  const sql = await getDatabaseClient();
  const rows = await sql<LaunchedRow[]>`
    SELECT id, skus, kw_parts, kw_plus, source_name, niche, product_type, pic, campaigns, output, stores,
           launch_count, created_by_name, created_at, updated_at
    FROM ppc_new_camp_launched_kw_sets
    WHERE team_id = ${teamId}
    ORDER BY updated_at DESC, id DESC
    LIMIT 1000
  `;
  const tokens = foldText(query).split(" ").filter(Boolean);
  const out: LaunchedKwSetSummary[] = [];
  for (const r of rows) {
    if (tokens.length) {
      const hay = ` ${foldText([r.skus.join(" "), r.niche, r.product_type, r.pic, r.source_name, r.created_by_name, ...(r.kw_parts ?? []).flatMap((p) => p.keywords)].join(" "))} `;
      if (!tokens.every((t) => hay.includes(t))) continue;
    }
    const { parts: _parts, ...summary } = toLaunchedSet(r);
    void _parts;
    out.push(summary);
    if (out.length >= limit) break;
  }
  return out;
}

export async function getLaunchedKwSet(teamId: string, id: number): Promise<LaunchedKwSet | null> {
  const sql = await getDatabaseClient();
  const rows = await sql<LaunchedRow[]>`
    SELECT id, skus, kw_parts, kw_plus, source_name, niche, product_type, pic, campaigns, output, stores,
           launch_count, created_by_name, created_at, updated_at
    FROM ppc_new_camp_launched_kw_sets
    WHERE team_id = ${teamId} AND id = ${id}
    LIMIT 1
  `;
  return rows[0] ? toLaunchedSet(rows[0]) : null;
}

/** Sửa keyword / bid của một bộ đã lên camp. Trùng y hệt một bộ khác cùng nhóm SKU → báo lỗi. */
export async function updateLaunchedKwSet(teamId: string, id: number, parts: LaunchedKwPart[]): Promise<LaunchedKwSet | null> {
  const sql = await getDatabaseClient();
  const signature = launchedKwSignature(parts);
  const dup = await sql<{ id: string }[]>`
    SELECT b.id FROM ppc_new_camp_launched_kw_sets a
    JOIN ppc_new_camp_launched_kw_sets b ON b.team_id = a.team_id AND b.skus_key = a.skus_key AND b.signature = ${signature} AND b.id <> a.id
    WHERE a.team_id = ${teamId} AND a.id = ${id}
    LIMIT 1
  `;
  if (dup[0]) throw new Error(`Đã có bộ keyword y hệt cho nhóm SKU này (ID ${dup[0].id}).`);
  const rows = await sql<{ id: string }[]>`
    UPDATE ppc_new_camp_launched_kw_sets
    SET kw_parts = ${sql.json(parts as never)}, signature = ${signature}
    WHERE team_id = ${teamId} AND id = ${id}
    RETURNING id
  `;
  return rows[0] ? getLaunchedKwSet(teamId, id) : null;
}

export async function deleteLaunchedKwSet(teamId: string, id: number): Promise<boolean> {
  const sql = await getDatabaseClient();
  const rows = await sql`DELETE FROM ppc_new_camp_launched_kw_sets WHERE team_id = ${teamId} AND id = ${id} RETURNING id`;
  return rows.length > 0;
}

export interface FlAsinSet { key: string; store: string; campaign: string; asins: string[]; spend: number; sales: number; orders: number }
const flAsinCache = new Map<string, { at: number; sets: FlAsinSet[] }>();

/** ASIN của các camp FL Asin đã chạy (báo cáo dài nhất mỗi store). Quét vài trăm nghìn dòng facts → giữ 6 giờ. */
export async function listFlAsinSets(teamId: string): Promise<FlAsinSet[]> {
  const cached = flAsinCache.get(teamId);
  if (cached && Date.now() - cached.at < 6 * 3600_000) return cached.sets;
  const sql = await getDatabaseClient();
  const rows = await sql.begin(async (tx) => {
    await tx`SET LOCAL statement_timeout = '30s'`;
    return tx<{ store: string; campaign: string; asin: string; spend: string; sales: string; orders: string }[]>`
      WITH snap AS (
        SELECT DISTINCT ON (store_id) store_id, report_start_date, report_end_date
        FROM ppc_active_snapshots WHERE team_id = ${teamId}
        ORDER BY store_id, coverage_days DESC
      )
      SELECT s.name AS store, p.campaign_name AS campaign,
        upper(substring(p.target_expression from '[A-Za-z0-9]{10}')) AS asin,
        sum(p.spend) AS spend, sum(p.sales) AS sales, sum(p.orders) AS orders
      FROM snap
      JOIN ppc_stores s ON s.id = snap.store_id
      JOIN ppc_performance_facts p ON p.store_id = snap.store_id AND p.report_start_date = snap.report_start_date
        AND p.report_end_date = snap.report_end_date AND p.grain = 'TARGET'
      WHERE p.campaign_name ILIKE '%fl asin%' AND p.target_expression ILIKE 'asin%' AND NOT p.is_negative
      GROUP BY 1, 2, 3`;
  });
  const byKey = new Map<string, FlAsinSet>();
  for (const r of rows) {
    if (!r.asin) continue;
    const key = `${r.store}|${r.campaign}`;
    let set = byKey.get(key);
    if (!set) byKey.set(key, (set = { key, store: r.store, campaign: r.campaign, asins: [], spend: 0, sales: 0, orders: 0 }));
    set.asins.push(r.asin);
    set.spend += Number(r.spend) || 0;
    set.sales += Number(r.sales) || 0;
    set.orders += Number(r.orders) || 0;
  }
  const sets = [...byKey.values()].sort((a, b) => b.orders - a.orders || b.sales - a.sales);
  flAsinCache.set(teamId, { at: Date.now(), sets });
  return sets;
}
