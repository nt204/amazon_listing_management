import "server-only";

import { getDatabaseClient } from "@/lib/db";
import { matchPortfolioAds, type PortfolioAdRow } from "@/lib/accounting/ads-portfolio-sku";
import { EFFECTIVE_AMAZON_RECEIVED_SQL } from "@/lib/accounting/inventory-db";
import { monthlyBasecostJoin, returnsEffectiveCte } from "@/lib/accounting/workbook-parity-sql";
import {
  EVAL_LAST_OFFSET,
  addMonthsYm,
  monthsBetween,
  winWindowEnd,
  type SkuWinWindow,
} from "@/lib/accounting/sku-win-criteria";

// Tab KQKD — file "BÁO CÁO KQKD SKU TESTING": cohort SKU listing trong năm (BẢNG MÃ),
// vốn hàng từ lô đi hàng, kết quả từng tháng. Bám đúng nguồn của sheet:
// - Tab "Tháng N" = IMPORTRANGE tab SKU-monthly của file TỔNG KẾT CUỐI THÁNG → accounting_sku_monthly (kỳ đã chốt).
// - Tab "INPUT KQ Tháng hiện tại" (sheet: chỉ SKU Test) → hệ thống tính mọi trạng thái để SKU đã WIN không mất số tháng này.
// - Kỳ đã qua mà chưa chốt SKU Monthly (sheet luôn có tab Tháng N, hệ thống thì chưa): tạm tính bằng công thức
//   Lọc SKU Win cho mọi SKU, đánh dấu "live" để giao diện ghi rõ là tạm tính.
// Lifetime = cộng mọi tháng từ tháng 1 tới tháng hiện tại (sheet: J/K/M/O cộng đủ các nhóm cột tháng).

export type KqkdMonthSource = "closed" | "live";

export interface KqkdMonthCell {
  revenue: number;
  quantity: number;
  /** Chi phí ads, số âm như sheet */
  ads_fee: number;
  profit: number;
}

export interface KqkdMonthMeta {
  /** YYYY-MM */
  month: string;
  source: KqkdMonthSource;
}

export interface KqkdSku {
  id: string;
  /** Store của SKU (All gộp nhiều store) — để gom theo Store / Team */
  store_id: string;
  sku: string;
  asin: string | null;
  product_type: string | null;
  /** Ngách (cột Ngách trong Bảng mã) */
  niche: string | null;
  mockup_url: string | null;
  status: string | null;
  pic_idea: string | null;
  pic_mkt: string | null;
  design_pic: string | null;
  /** Tồn kho mới nhất hệ thống đang tính (Bảng mã: Inventory Ledger FBA + AWD); null = chưa có dữ liệu */
  ton_kho: number | null;
  ton_kho_updated_at: string | null;
  /** YYYY-MM */
  listing_month: string;
  /** YYYY-MM, null khi Bảng mã chưa ghi tháng đánh giá */
  eval_month: string | null;
  von_hang: number;
  qty_di: number;
  unit_cost: number | null;
  revenue: number;
  quantity: number;
  ads_fee: number;
  profit: number;
  months: Record<string, KqkdMonthCell>;
  /** Cộng dồn từ tháng listing tới tháng đánh giá (tối đa tháng thứ 4 = listing + 4) — chấm tiêu chí SKU WIN (lib/accounting/sku-win-criteria.ts) */
  win_window: SkuWinWindow;
}

/** Ô "Số SKU WIN KQ Thực tế" — Team điền tay theo (tháng đánh giá, phôi) */
export interface KqkdWinResult {
  eval_month: string;
  product_type: string;
  win_count: number;
  updated_by: string | null;
  updated_at: string;
}

/** SKU listing năm trước nhưng tháng đánh giá rơi vào năm đang xem — chỉ dùng cho phần "Đánh giá SKU WIN" */
export interface KqkdEvalSku {
  sku: string;
  product_type: string | null;
  status: string | null;
  pic_idea: string | null;
  pic_mkt: string | null;
  design_pic: string | null;
  /** YYYY-MM */
  listing_month: string;
  /** YYYY-MM */
  eval_month: string;
}

export interface KqkdResult {
  year: number;
  months: KqkdMonthMeta[];
  skus: KqkdSku[];
  /** Sheet "Tổng quan tháng": phần đánh giá gồm cả SKU listing cuối năm trước (vd listing 10/2025 → đánh giá 1/2026) */
  evalSkus: KqkdEvalSku[];
  winResults: KqkdWinResult[];
  generatedAt: string;
}

export async function listKqkdWinResults(storeId: string, year: number): Promise<KqkdWinResult[]> {
  const sql = await getDatabaseClient();
  const rows = await sql<{ eval_month: string; product_type: string; win_count: number; updated_by: string | null; updated_at: Date }[]>`
    SELECT eval_month, product_type, win_count, updated_by, updated_at
    FROM accounting_kqkd_win_results
    WHERE store_id = ${storeId} AND left(eval_month, 4) = ${String(year)}
    ORDER BY eval_month, product_type
  `;
  return rows.map((r) => ({ ...r, win_count: Number(r.win_count), updated_at: new Date(r.updated_at).toISOString() }));
}

/** winCount = null: xoá ô (về trạng thái chưa điền) */
export async function setKqkdWinResult(
  storeId: string,
  evalMonth: string,
  productType: string,
  winCount: number | null,
  actor: string,
) {
  const sql = await getDatabaseClient();
  if (winCount == null) {
    await sql`
      DELETE FROM accounting_kqkd_win_results
      WHERE store_id = ${storeId} AND eval_month = ${evalMonth} AND product_type = ${productType}
    `;
    return;
  }
  await sql`
    INSERT INTO accounting_kqkd_win_results (store_id, eval_month, product_type, win_count, updated_by, updated_at)
    VALUES (${storeId}, ${evalMonth}, ${productType}, ${winCount}, ${actor}, NOW())
    ON CONFLICT (store_id, eval_month, product_type)
    DO UPDATE SET win_count = EXCLUDED.win_count, updated_by = EXCLUDED.updated_by, updated_at = NOW()
  `;
  resultCache.delete(`${storeId}:${evalMonth.slice(0, 4)}`);
}

// Tháng đã qua ít đổi: giữ 3 giờ (bộ tính sẵn bên dưới làm mới mỗi 2,5 giờ nên người dùng không phải chờ)
const PAST_MONTH_TTL_MS = 3 * 60 * 60_000;
const CURRENT_MONTH_TTL_MS = 15 * 60_000;
const STALE_RESULT_EXTRA_MS = 45 * 60_000;
const CLOSED_RESULT_TTL_MS = 30 * 60_000;
// Gắn vào globalThis: tiến trình tính sẵn (instrumentation) và route API dùng chung một cache dù bundle tách riêng
type LiveEntry = { at: number; ttl: number; data: Map<string, KqkdMonthCell> };
type ResultEntry = { at: number; ttl: number; data: KqkdResult };
const globalForKqkd = globalThis as unknown as {
  __kqkdLiveCache?: Map<string, LiveEntry>;
  __kqkdResultCache?: Map<string, ResultEntry>;
  __kqkdInflight?: Map<string, Promise<KqkdResult>>;
};
const liveCache = (globalForKqkd.__kqkdLiveCache ??= new Map<string, LiveEntry>());
const resultCache = (globalForKqkd.__kqkdResultCache ??= new Map<string, ResultEntry>());
const inflightKqkd = (globalForKqkd.__kqkdInflight ??= new Map<string, Promise<KqkdResult>>());

function ym(year: number, month: number) {
  return `${year}-${String(month).padStart(2, "0")}`;
}

function monthBounds(period: string, today: string) {
  const [y, m] = period.split("-").map(Number);
  const start = `${period}-01`;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const end = `${period}-${String(lastDay).padStart(2, "0")}`;
  return { start, end: end > today ? today : end };
}

/**
 * Tính gộp toàn bộ các tháng chưa chốt sổ của 1 store trong 1 truy vấn SQL duy nhất
 * thay vì gọi listSkuWin lặp lại cho từng tháng. Công thức revenue/ads_fee/profit khớp 100% listSkuWin.
 */
async function computeLiveMonthsBatch(
  storeId: string,
  periods: string[],
  today: string,
  currentPeriod: string,
): Promise<Map<string, Map<string, KqkdMonthCell>>> {
  const result = new Map<string, Map<string, KqkdMonthCell>>();
  const missing: string[] = [];
  const now = Date.now();
  for (const p of periods) {
    const key = `${storeId}:${p}:all`;
    const hit = liveCache.get(key);
    if (hit && now - hit.at < hit.ttl) {
      result.set(p, hit.data);
    } else {
      missing.push(p);
      result.set(p, new Map());
    }
  }
  if (!missing.length) return result;

  const sorted = [...missing].sort();
  const minDate = monthBounds(sorted[0], today).start;
  const maxDate = monthBounds(sorted[sorted.length - 1], today).end;

  const sql = await getDatabaseClient();
  const [rows, masterRows, portfolioRows] = await Promise.all([
    sql<{
      period: string;
      sku: string;
      referral_fee_pct: string;
      revenue: string;
      quantity: string;
      basecost: string;
      amazon_fee: string;
      promotion: string;
      return_cost: string;
    }[]>`
      WITH asin_fees AS (
        SELECT
          store_id,
          asin,
          MAX(amazon_fee) AS amazon_fee,
          MAX(referral_fee_pct) AS referral_fee_pct
        FROM accounting_sku_master
        WHERE store_id = ${storeId} AND asin IS NOT NULL AND asin != ''
        GROUP BY store_id, asin
      ),
      sku_meta AS (
        SELECT DISTINCT ON (asm.sku)
          asm.sku,
          COALESCE(asm.referral_fee_pct, af_out.referral_fee_pct, 0)::numeric AS referral_fee_pct
        FROM accounting_sku_master asm
        LEFT JOIN asin_fees af_out ON af_out.store_id = asm.store_id AND af_out.asin = asm.asin
        WHERE asm.store_id = ${storeId} AND asm.deleted_at IS NULL
        ORDER BY asm.sku, asm.row_order NULLS LAST, asm.updated_at DESC
      ),
      orders_monthly AS (
        SELECT
          to_char(o.date, 'YYYY-MM') AS period,
          o.sku,
          SUM(COALESCE(o.quantity, 1)) AS total_qty,
          SUM(
            COALESCE(o.item_price, 0) * (
              CASE
                WHEN o.currency = 'CAD' THEN 0.738
                WHEN o.currency = 'MXN' THEN 0.056
                WHEN o.currency = 'USD' THEN 1.0
                ELSE 0
              END
            )
          ) AS total_rev,
          SUM(COALESCE(o.item_promotion_discount, 0) + COALESCE(o.ship_promotion_discount, 0)) AS total_promo,
          SUM(
            CASE
              WHEN o.amazon_order_id NOT LIKE 'S0%' THEN COALESCE(o.quantity, 1) * COALESCE(mbc.basecost_thang, sm.basecost_tb, 0)
              ELSE 0
            END
          ) AS total_basecost,
          SUM(
            CASE
              WHEN COALESCE(o.item_price, 0) = 0 THEN 0
              ELSE (COALESCE(sm.amazon_fee, af.amazon_fee, 0) * COALESCE(o.quantity, 1)) + (COALESCE(sm.referral_fee_pct, af.referral_fee_pct, 0) * COALESCE(o.item_price, 0) * (
                CASE
                  WHEN o.currency = 'CAD' THEN 0.738
                  WHEN o.currency = 'MXN' THEN 0.056
                  WHEN o.currency = 'USD' THEN 1.0
                  ELSE 0
                END
              ))
            END
          ) AS total_amz_fee
        FROM accounting_orders o
        LEFT JOIN asin_fees af ON af.store_id = o.store_id AND af.asin = o.asin
        LEFT JOIN accounting_sku_master sm ON sm.store_id = o.store_id AND sm.sku = o.sku
        ${monthlyBasecostJoin(sql)}
        WHERE o.store_id = ${storeId}
          AND o.fulfillment_channel = 'Amazon'
          AND (o.currency IN ('USD', 'CAD', 'MXN') OR o.amazon_order_id LIKE 'S0%')
          AND LOWER(COALESCE(o.order_status, '')) NOT IN ('cancelled', 'canceled')
          AND o.date >= ${minDate}::date AND o.date <= ${maxDate}::date
          AND to_char(o.date, 'YYYY-MM') = ANY(${missing}::text[])
        GROUP BY 1, 2
      ),
      ${returnsEffectiveCte(
        sql,
        storeId,
        sql`AND r.date >= ${minDate}::date AND r.date <= ${maxDate}::date AND to_char(r.date, 'YYYY-MM') = ANY(${missing}::text[])`
      )},
      returns_monthly AS (
        SELECT
          to_char(re.date, 'YYYY-MM') AS period,
          re.sku,
          -SUM(re.return_value) AS return_total
        FROM returns_effective re
        WHERE re.sku IS NOT NULL
        GROUP BY 1, 2
      ),
      active_keys AS (
        SELECT period, sku FROM orders_monthly
        UNION
        SELECT period, sku FROM returns_monthly
      )
      SELECT
        k.period,
        k.sku,
        sm.referral_fee_pct::text AS referral_fee_pct,
        COALESCE(o.total_rev, 0)::text AS revenue,
        COALESCE(o.total_qty, 0)::text AS quantity,
        COALESCE(o.total_basecost, 0)::text AS basecost,
        COALESCE(o.total_amz_fee, 0)::text AS amazon_fee,
        COALESCE(o.total_promo, 0)::text AS promotion,
        COALESCE(r.return_total, 0)::text AS return_cost
      FROM active_keys k
      JOIN sku_meta sm ON sm.sku = k.sku
      LEFT JOIN orders_monthly o ON o.period = k.period AND o.sku = k.sku
      LEFT JOIN returns_monthly r ON r.period = k.period AND r.sku = k.sku
    `,
    sql<{ sku: string; asin: string | null }[]>`
      SELECT sku, asin
      FROM accounting_sku_master
      WHERE store_id = ${storeId} AND deleted_at IS NULL
    `,
    sql<PortfolioAdRow[]>`
      SELECT
        to_char(ad.date, 'YYYY-MM') AS period,
        LOWER(ad.portfolio) AS portfolio_key,
        substring(LOWER(ad.portfolio) from '([^ ]*)$') AS tail_key,
        SUM(ad.spend)::float AS spend
      FROM accounting_ads ad
      WHERE ad.store_id = ${storeId}
        AND ad.date >= ${minDate}::date AND ad.date <= ${maxDate}::date
        AND to_char(ad.date, 'YYYY-MM') = ANY(${missing}::text[])
      GROUP BY 1, 2
    `,
  ]);

  const adsByPeriodSku = matchPortfolioAds(masterRows, portfolioRows);
  const seenKeys = new Set<string>();

  for (const r of rows) {
    const key = `${r.period}\0${r.sku}`;
    seenKeys.add(key);
    const revenue = Number(r.revenue || 0);
    const quantity = Number(r.quantity || 0);
    const adsFee = adsByPeriodSku.get(key)?.spend ?? 0;
    const basecost = Number(r.basecost || 0);
    const amazonFee = Number(r.amazon_fee || 0);
    const promotion = Number(r.promotion || 0);
    const returnCost = Number(r.return_cost || 0);
    const referralFeePct = Number(r.referral_fee_pct || 0);
    const thue = referralFeePct * 0.1 * revenue + 0.01 * revenue + 0.1 * adsFee;
    const profit = revenue - adsFee - basecost - amazonFee - thue - promotion - returnCost;
    if (!revenue && !quantity && !adsFee && !profit) continue;
    result.get(r.period)?.set(r.sku, {
      revenue,
      quantity,
      ads_fee: -adsFee,
      profit,
    });
  }

  for (const [key, ad] of adsByPeriodSku) {
    if (seenKeys.has(key) || !ad.spend) continue;
    const sep = key.indexOf("\0");
    if (sep < 0) continue;
    const period = key.slice(0, sep);
    const sku = key.slice(sep + 1);
    const adsFee = ad.spend;
    const profit = -adsFee - 0.1 * adsFee;
    if (!adsFee && !profit) continue;
    result.get(period)?.set(sku, {
      revenue: 0,
      quantity: 0,
      ads_fee: -adsFee,
      profit,
    });
  }

  const cachedAt = Date.now();
  for (const p of missing) {
    const data = result.get(p) ?? new Map<string, KqkdMonthCell>();
    liveCache.set(`${storeId}:${p}:all`, {
      at: cachedAt,
      ttl: p === currentPeriod ? CURRENT_MONTH_TTL_MS : PAST_MONTH_TTL_MS,
      data,
    });
  }
  return result;
}

async function mapLimit<T, R>(list: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(list.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (next < list.length) {
      const i = next++;
      out[i] = await fn(list[i]);
    }
  });
  await Promise.all(workers);
  return out;
}

export async function getKqkd(storeId: string, year: number, options: { refresh?: boolean } = {}): Promise<KqkdResult> {
  const cacheKey = `${storeId}:${year}`;
  if (options.refresh) {
    for (const key of Array.from(liveCache.keys())) if (key.startsWith(`${storeId}:`)) liveCache.delete(key);
    resultCache.delete(cacheKey);
  } else {
    const hit = resultCache.get(cacheKey);
    const age = hit ? Date.now() - hit.at : Infinity;
    if (hit && age < hit.ttl) return hit.data;
    if (hit && age < hit.ttl + STALE_RESULT_EXTRA_MS) {
      if (!inflightKqkd.has(cacheKey)) {
        const bg = computeKqkd(storeId, year)
          .then((res) => {
            const allClosed = res.months.length > 0 && res.months.every((m) => m.source === "closed");
            resultCache.set(cacheKey, {
              at: Date.now(),
              ttl: allClosed && year < new Date().getFullYear() ? CLOSED_RESULT_TTL_MS : CURRENT_MONTH_TTL_MS,
              data: res,
            });
            return res;
          })
          .catch(() => hit.data)
          .finally(() => {
            if (inflightKqkd.get(cacheKey) === bg) inflightKqkd.delete(cacheKey);
          });
        inflightKqkd.set(cacheKey, bg);
      }
      return hit.data;
    }
    const inflight = inflightKqkd.get(cacheKey);
    if (inflight) return inflight;
  }

  const run = computeKqkd(storeId, year).then((res) => {
    const allClosed = res.months.length > 0 && res.months.every((m) => m.source === "closed");
    resultCache.set(cacheKey, {
      at: Date.now(),
      ttl: allClosed && year < new Date().getFullYear() ? CLOSED_RESULT_TTL_MS : CURRENT_MONTH_TTL_MS,
      data: res,
    });
    return res;
  });
  inflightKqkd.set(cacheKey, run);
  try {
    return await run;
  } finally {
    if (inflightKqkd.get(cacheKey) === run) inflightKqkd.delete(cacheKey);
  }
}

async function computeKqkd(storeId: string, year: number): Promise<KqkdResult> {
  const sql = await getDatabaseClient();
  const today = new Date().toISOString().slice(0, 10);
  const currentPeriod = today.slice(0, 7);

  // Cohort: SKU Bảng mã có tháng listing thuộc năm (sheet: FILTER(BẢNG MÃ!D, YEAR(R)=năm)), mọi trạng thái.
  // thang_listing / thang_danh_gia lưu dạng 'YYYY-MM' hoặc 'YYYY-MM-DD'.
  const cohort = await sql<{
    id: string;
    sku: string;
    asin: string | null;
    product_type: string | null;
    niche: string | null;
    mockup_url: string | null;
    status: string | null;
    pic_idea: string | null;
    pic_mkt: string | null;
    design_pic: string | null;
    ton_kho: string | null;
    ton_kho_updated_at: string | null;
    listing_month: string;
    eval_month: string | null;
  }[]>`
    SELECT DISTINCT ON (sku)
      id, sku, asin, product_type, niche, mockup_url, status, pic_idea, pic_mkt, design_pic,
      ton_kho, ton_kho_updated_at::text AS ton_kho_updated_at,
      left(thang_listing, 7) AS listing_month,
      CASE WHEN thang_danh_gia ~ '^[0-9]{4}-[0-9]{2}' THEN left(thang_danh_gia, 7) END AS eval_month
    FROM accounting_sku_master
    WHERE store_id = ${storeId}
      AND deleted_at IS NULL
      AND thang_listing ~ '^[0-9]{4}-[0-9]{2}'
      AND left(thang_listing, 4) = ${String(year)}
    ORDER BY sku, row_order NULLS LAST, updated_at DESC
  `;

  // SKU listing các năm trước, tháng đánh giá thuộc năm này: không vào cohort (R&D Testing / Lifetime)
  // nhưng vẫn phải có ở phần Đánh giá SKU WIN như sheet.
  const cohortSkus = new Set(cohort.map((c) => c.sku));
  const evalRows = await sql<KqkdEvalSku[]>`
    SELECT DISTINCT ON (sku)
      sku, product_type, status, pic_idea, pic_mkt, design_pic,
      left(thang_listing, 7) AS listing_month,
      left(thang_danh_gia, 7) AS eval_month
    FROM accounting_sku_master
    WHERE store_id = ${storeId}
      AND deleted_at IS NULL
      AND thang_listing ~ '^[0-9]{4}-[0-9]{2}'
      AND left(thang_listing, 4) < ${String(year)}
      AND thang_danh_gia ~ '^[0-9]{4}-[0-9]{2}'
      AND left(thang_danh_gia, 4) = ${String(year)}
    ORDER BY sku, row_order NULLS LAST, updated_at DESC
  `;
  const evalSkus = evalRows.filter((e) => !cohortSkus.has(e.sku));

  const lastMonth = year < Number(currentPeriod.slice(0, 4)) ? 12 : year > Number(currentPeriod.slice(0, 4)) ? 0 : Number(currentPeriod.slice(5, 7));
  const periods: string[] = [];
  for (let m = 1; m <= lastMonth; m++) periods.push(ym(year, m));

  if (!cohort.length) {
    const manual = await listKqkdWinResults(storeId, year);
    return { year, months: [], skus: [], evalSkus, winResults: withAutoWin(evalSkus, manual, currentPeriod), generatedAt: new Date().toISOString() };
  }

  const skuList = cohort.map((c) => c.sku);

  const [lots, closedRows, closedMonthRows, winResults] = await Promise.all([
    sql<{ sku: string; von_hang: string; qty_di: string; lot_count: number }[]>`
      -- Số lượng đi hàng = số Amazon thực nhận (cột Amazon Received, theo từng SKU); lô chưa Closed chưa có số nhận
      -- thì tạm lấy số đi. Không dùng "Số lượng Amazon nhận" — cột đó hay ghi tổng cả shipment vào 1 dòng.
      SELECT sku, SUM(COALESCE(total_basecost, 0)) AS von_hang,
        SUM(${sql.unsafe(EFFECTIVE_AMAZON_RECEIVED_SQL)}) AS qty_di,
        -- Số lần đi hàng = số lô (tên lô; lô chưa đặt tên gom theo SUP + ngày request như lotNameOf) — tiêu chí WIN
        COUNT(DISTINCT lower(COALESCE(NULLIF(trim(ten_lo_hang), ''), 'FBA ' || COALESCE(NULLIF(trim(sup), ''), '?') || ' ' || COALESCE(NULLIF(trim(ngay_request), ''), 'chưa có ngày'))))::int AS lot_count
      FROM accounting_inbound_shipments
      WHERE store_id = ${storeId} AND deleted_at IS NULL AND sku = ANY(${skuList}::text[])
      GROUP BY sku
    `,
    sql<{ sku: string; month: number; revenue: string; quantity: number; ads_fee: string; profit: string }[]>`
      SELECT sku, month, revenue, quantity, ads_fee, profit
      FROM accounting_sku_monthly
      WHERE store_id = ${storeId} AND year = ${year} AND sku = ANY(${skuList}::text[])
    `,
    sql<{ month: number }[]>`
      SELECT DISTINCT month FROM accounting_monthly_store_summary
      WHERE store_id = ${storeId} AND year = ${year}
    `,
    listKqkdWinResults(storeId, year),
  ]);

  const closedMonths = new Set(closedMonthRows.map((r) => ym(year, Number(r.month))));

  // Tiêu chí WIN cộng dồn tối đa tới tháng thứ 4 (listing + 4): lô listing T9–T12 sang tới tháng 1–4 năm sau.
  // Các tháng đó chỉ dùng để chấm tiêu chí, không hiện thành cột / không cộng vào Lifetime của năm.
  const nextYearPeriods: string[] = [];
  if (cohort.some((c) => addMonthsYm(c.listing_month, EVAL_LAST_OFFSET) > `${year}-12`)) {
    for (let m = 1; m <= EVAL_LAST_OFFSET; m++) {
      const p = ym(year + 1, m);
      if (p <= currentPeriod) nextYearPeriods.push(p);
    }
  }
  const [nextClosedRows, nextClosedMonthRows] = nextYearPeriods.length
    ? await Promise.all([
        sql<{ sku: string; month: number; revenue: string; quantity: number; ads_fee: string; profit: string }[]>`
          SELECT sku, month, revenue, quantity, ads_fee, profit
          FROM accounting_sku_monthly
          WHERE store_id = ${storeId} AND year = ${year + 1} AND month <= ${EVAL_LAST_OFFSET} AND sku = ANY(${skuList}::text[])
        `,
        sql<{ month: number }[]>`
          SELECT DISTINCT month FROM accounting_monthly_store_summary
          WHERE store_id = ${storeId} AND year = ${year + 1} AND month <= ${EVAL_LAST_OFFSET}
        `,
      ])
    : [[], []];
  const nextClosed = new Set(nextClosedMonthRows.map((r) => ym(year + 1, Number(r.month))));
  const months: KqkdMonthMeta[] = periods.map((p) => ({
    month: p,
    source: closedMonths.has(p) && p !== currentPeriod ? "closed" : "live",
  }));

  const cells = new Map<string, Map<string, KqkdMonthCell>>();
  type MonthRow = { sku: string; month: number; revenue: string; quantity: number; ads_fee: string; profit: string };
  const closedCells: [string, readonly MonthRow[]][] = [[String(year), closedRows], [String(year + 1), nextClosedRows]];
  for (const [y, rows] of closedCells) for (const r of rows) {
    const p = ym(Number(y), Number(r.month));
    if (!(closedMonths.has(p) || nextClosed.has(p))) continue;
    if (!cells.has(p)) cells.set(p, new Map());
    cells.get(p)!.set(r.sku, {
      revenue: Number(r.revenue || 0),
      quantity: Number(r.quantity || 0),
      ads_fee: Number(r.ads_fee || 0),
      profit: Number(r.profit || 0),
    });
  }

  const livePeriods = [
    ...months.filter((m) => m.source === "live").map((m) => m.month),
    ...nextYearPeriods.filter((p) => !nextClosed.has(p) || p === currentPeriod),
  ];
  const liveData = await computeLiveMonthsBatch(storeId, livePeriods, today, currentPeriod);
  for (const [p, map] of liveData) cells.set(p, map);

  const lotBySku = new Map(lots.map((l) => [l.sku, { von: Number(l.von_hang || 0), qty: Number(l.qty_di || 0), count: Number(l.lot_count || 0) }]));

  const skus: KqkdSku[] = cohort.map((c) => {
    const lot = lotBySku.get(c.sku) || { von: 0, qty: 0, count: 0 };
    const byMonth: Record<string, KqkdMonthCell> = {};
    let revenue = 0;
    let quantity = 0;
    let adsFee = 0;
    let profit = 0;
    for (const p of periods) {
      const cell = cells.get(p)?.get(c.sku);
      if (!cell) continue;
      byMonth[p] = cell;
      revenue += cell.revenue;
      quantity += cell.quantity;
      adsFee += cell.ads_fee;
      profit += cell.profit;
    }
    // Cộng dồn tiêu chí WIN: tháng listing → tháng đánh giá (SKU đã chốt) / tháng hiện tại, tối đa tháng thứ 4
    const decided = DECIDED_STATUSES.has((c.status || "").normalize("NFC").trim().toLowerCase());
    const winTo = winWindowEnd(c.listing_month, c.eval_month, decided, currentPeriod);
    let winQty = 0;
    let winProfit = 0;
    for (let p = c.listing_month; p <= winTo; p = addMonthsYm(p, 1)) {
      const cell = cells.get(p)?.get(c.sku);
      if (!cell) continue;
      winQty += cell.quantity;
      winProfit += cell.profit;
    }
    const unitCost = lot.qty > 0 ? lot.von / lot.qty : null;
    const winBasecost = unitCost != null ? unitCost * winQty : null;
    return {
      id: c.id,
      store_id: storeId,
      sku: c.sku,
      asin: c.asin,
      product_type: c.product_type,
      niche: c.niche,
      mockup_url: c.mockup_url,
      status: c.status,
      pic_idea: c.pic_idea,
      pic_mkt: c.pic_mkt,
      design_pic: c.design_pic,
      ton_kho: c.ton_kho == null ? null : Number(c.ton_kho),
      ton_kho_updated_at: c.ton_kho_updated_at,
      listing_month: c.listing_month,
      eval_month: c.eval_month,
      von_hang: lot.von,
      qty_di: lot.qty,
      unit_cost: lot.qty > 0 ? lot.von / lot.qty : null,
      revenue,
      quantity,
      ads_fee: adsFee,
      profit,
      months: byMonth,
      win_window: {
        from: c.listing_month,
        to: winTo,
        months: monthsBetween(c.listing_month, winTo),
        quantity: winQty,
        profit: winProfit,
        basecost: winBasecost,
        roi: winBasecost ? winProfit / winBasecost : null,
        lot_count: lot.count,
      },
    };
  });

  skus.sort((a, b) =>
    a.listing_month.localeCompare(b.listing_month) ||
    (a.product_type || "").localeCompare(b.product_type || "") ||
    a.sku.localeCompare(b.sku)
  );

  return { year, months, skus, evalSkus, winResults: withAutoWin([...skus, ...evalSkus], winResults, currentPeriod), generatedAt: new Date().toISOString() };
}

// Số SKU WIN thực tế tự đếm từ BẢNG MÃ: SKU đã đến tháng đánh giá mà trạng thái "Phát triển" = WIN
// (khớp các ô Team điền tay của sheet T7/T8/T10/2026). Team chỉ cần cập nhật trạng thái trong Bảng mã;
// ô nhập tay (accounting_kqkd_win_results) nếu có thì ưu tiên — để sửa ngoại lệ.
const WIN_STATUS = "phát triển";
/** Trạng thái Bảng mã đã chốt đánh giá: Phát triển (WIN) / Hủy */
const DECIDED_STATUSES = new Set([WIN_STATUS, "hủy"]);

function withAutoWin(skus: Pick<KqkdSku, "eval_month" | "product_type" | "status">[], manual: KqkdWinResult[], currentPeriod: string): KqkdWinResult[] {
  const out = new Map<string, KqkdWinResult>();
  for (const s of skus) {
    // Chỉ tự điền tháng đánh giá đã kết thúc: tháng đang chạy team chưa đánh giá (như sheet để trống)
    if (!s.eval_month || s.eval_month >= currentPeriod) continue;
    const phoi = s.product_type || "(trống)";
    const key = `${s.eval_month}|${phoi}`;
    const cur = out.get(key) || { eval_month: s.eval_month, product_type: phoi, win_count: 0, updated_by: "auto:bang-ma", updated_at: new Date().toISOString() };
    if ((s.status || "").normalize("NFC").trim().toLowerCase() === WIN_STATUS) cur.win_count += 1;
    out.set(key, cur);
  }
  for (const m of manual) out.set(`${m.eval_month}|${m.product_type}`, m);
  return Array.from(out.values()).sort((a, b) => a.eval_month.localeCompare(b.eval_month) || a.product_type.localeCompare(b.product_type));
}

/**
 * Tổng toàn công ty: gộp KQKD của các store (mỗi store tính như getKqkd rồi nối SKU lại).
 * Tháng: hợp các tháng của mọi store ("live" nếu có store chưa chốt). Số SKU WIN cộng theo (tháng đánh giá, phôi).
 */
export async function getKqkdAll(storeIds: string[], year: number, options: { refresh?: boolean } = {}): Promise<KqkdResult> {
  const results = await mapLimit(storeIds, 4, (id) => getKqkd(id, year, options));
  const monthMap = new Map<string, KqkdMonthMeta>();
  const win = new Map<string, KqkdWinResult>();
  for (const r of results) {
    for (const m of r.months) {
      const cur = monthMap.get(m.month);
      if (!cur || m.source === "live") monthMap.set(m.month, m);
    }
    for (const w of r.winResults) {
      const key = `${w.eval_month}|${w.product_type}`;
      const cur = win.get(key);
      if (cur) cur.win_count += w.win_count;
      else win.set(key, { ...w });
    }
  }
  const skus = results.flatMap((r) => r.skus);
  skus.sort((a, b) =>
    a.listing_month.localeCompare(b.listing_month) ||
    (a.product_type || "").localeCompare(b.product_type || "") ||
    a.sku.localeCompare(b.sku)
  );
  return {
    year,
    months: Array.from(monthMap.values()).sort((a, b) => a.month.localeCompare(b.month)),
    skus,
    evalSkus: results.flatMap((r) => r.evalSkus),
    winResults: Array.from(win.values()).sort((a, b) => a.eval_month.localeCompare(b.eval_month) || a.product_type.localeCompare(b.product_type)),
    generatedAt: new Date().toISOString(),
  };
}

// Tính sẵn cache "live" của KQKD năm hiện tại cho mọi store (chạy trong tiến trình web, cache nằm trong RAM).
// Mặc định: bật khi chạy dev, TẮT trên production (khởi động / deploy giờ làm việc sẽ chạy truy vấn nặng lên DB prod).
// Bật trên production bằng KQKD_PREWARM=on, tắt hẳn bằng KQKD_PREWARM=off.
export function startKqkdPrewarm(): () => void {
  const flag = process.env.KQKD_PREWARM;
  if (flag === "off" || (flag !== "on" && process.env.NODE_ENV === "production")) return () => {};
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    const started = Date.now();
    try {
      const { listStores } = await import("@/lib/accounting/accounting-db");
      const ids = (await listStores()).map((s) => s.id);
      await getKqkdAll(ids, new Date().getFullYear());
      console.log(`[kqkd] prewarm ${ids.length} store, ${Date.now() - started}ms`);
    } catch (error) {
      console.error("[kqkd] prewarm lỗi:", error);
    } finally {
      running = false;
    }
  };
  const first = setTimeout(run, 20_000);
  const timer = setInterval(run, 150 * 60_000);
  first.unref?.();
  timer.unref?.();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
