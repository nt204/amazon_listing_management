import "server-only";

import { getDatabaseClient } from "@/lib/db";
import { loadStockRows, stockThresholds } from "./lark-insight-tools";
import { disposalFees, liquidationNet } from "./removal-fees";
import { daysUntilStockout, STOCKOUT_HISTORY_DAYS } from "./stockout-forecast";
import { shiftDate, vnToday } from "./lark-insights-calc";
import { AGE_BUCKETS, AIS_BUCKETS, mapBuckets, sumKnown, type AgeUnits, type AisBuckets } from "./aged-inventory";
import { AWD_MONTHLY_RATE, daysInMonth, fbaMonthlyRate, inferCuftPerUnit, nextCalendarMonth, parseYmd } from "./dashboard-storage-math";

// Tab TỒN của Inventory — tính giống tab "TỒN" file <STORE> INVENTORY 2026, mỗi cột lấy từ dữ liệu server:
//   F Hàng tồn 1/1        = sl_ton_dau_ky kỳ <năm>-01 của Base Cost tháng (nạp từ chính tab TỒN của sheet)
//   G Trung bình giá 1/1  = basecost_dau_ky kỳ <năm>-01
//   H Tổng giá trị đầu năm= F × G
//   I SL đi hàng/năm      = SUM(Quantity) CHI TIẾT ĐI HÀNG theo SKU
//   J Tiền hàng/năm       = SUM(Total Basecost) CHI TIẾT ĐI HÀNG theo SKU
//   K Basecost TB/năm     = I ≤ 0 ? G : J / I
//   L BASECOST            = số nhập tay trên sheet (accounting_sku_master.ton_basecost)
//   M Lượng bán/năm       = SUM(hàng ra kho các tháng trong năm) — sheet LƯỢNG BÁN; app lấy sl_ra_kho của Base Cost tháng
//   N Tồn                 = F + I − M
//   O/P/Q Available / Inbound / Reserved = FBA (báo cáo FBA Inventory) + AWD (AWD inventory report) mới nhất
//         (crawler 16h10), cộng theo ASIN như sheet
//   Inventory (FBA) / AWD = TỒN MỚI NHẤT (ảnh chụp từng ngày mới nhất, mỗi kho = Available + Inbound + Reserved),
//         cộng theo ASIN; Total (Amazon) = FBA + AWD
//   S Tổng giá trị tồn    = R × K
//   T Giá trị đang đi đường = P × K
//   Phí lưu kho (FBA + AWD, KHÔNG gồm phụ phí tồn lâu) — ước tính từ tồn ngày đang xem × cu.ft × đơn giá tháng:
//     /ngày = tháng ÷ số ngày trong tháng · /unit = tháng ÷ số unit đang lưu kho (FBA + AWD) · tháng sau = theo đơn giá tháng sau
//   Phụ phí tồn kho lâu (AIS, hàng > 181 ngày) = estimated-ais-cost của báo cáo FBA Inventory — cột riêng
//     tách theo 8 khoảng tuổi hàng (ais_*); số cái theo tuổi hàng = 6 cột inv-age-* (age_*); đều theo ngày đang xem;
//     ngày nạp trước migration 273 / 274 không có số tách → để trống
//   Item volume / Storage volume = item-volume / storage-volume của báo cáo FBA Inventory
//   Tổng phí lưu kho tháng = Phí lưu kho tháng + Phụ phí tồn kho lâu

export interface InventoryTonRow extends AisBuckets, AgeUnits {
  id: string;
  brand: string | null;
  product_type: string | null;
  mockup_url: string | null;
  sku: string;
  asin: string | null;
  status: string | null;
  ton_dau_nam: number;
  gia_dau_nam: number;
  gtri_dau_nam: number;
  sl_di_hang: number;
  tien_hang: number;
  basecost_tb: number;
  basecost: number | null;
  luong_ban: number;
  ton: number;
  /** Tồn FBA mới nhất (Available + Inbound + Reserved, ảnh chụp ngày stockDate); null = chưa có số tồn */
  fba_total: number | null;
  /** Tồn AWD mới nhất (Available + Inbound + Reserved); null = store chưa có / không dùng AWD */
  awd_total: number | null;
  /** = fba_total + awd_total; null khi thiếu tồn FBA */
  total_amazon: number | null;
  gtri_ton: number | null;
  /** Ước tính phí lưu kho/ngày (FBA + AWD, không gồm phụ phí tồn lâu) theo tồn tại ngày đang xem (USD/ngày); null khi chưa có ảnh chụp */
  storage_daily_usd: number | null;
  /** Phí lưu kho tháng ÷ số unit đang lưu kho (FBA + AWD) — USD/unit/tháng; null khi không có unit trong kho */
  storage_per_unit_usd: number | null;
  /** Ước tính phí lưu kho cả tháng đang xem (FBA + AWD, = storage_daily_usd × số ngày); null khi chưa có ảnh chụp */
  storage_monthly_usd: number | null;
  /** Dự báo phí lưu kho tháng sau (FBA + AWD, theo tồn tại ngày đang xem và đơn giá tháng sau); null khi chưa có ảnh chụp */
  storage_next_month_usd: number | null;
  /** Phụ phí tồn kho lâu (Aged Inventory Surcharge) ước tính của tháng — estimated-ais-cost; null khi chưa có ảnh chụp */
  aged_surcharge_usd: number | null;
  /** Số cái đã nằm kho trên 180 ngày (dùng để sắp xếp cột Số ngày lưu kho) */
  units_over_180: number | null;
  /** Phí removal 1 cái theo cân nặng; null khi Amazon chưa có cân nặng */
  removal_fee_unit: number | null;
  /** Phí removal cho toàn bộ hàng Available; null khi Amazon chưa có cân nặng */
  removal_fee_total: number | null;
  /** Tiền còn lại khi thanh lý 1 cái (âm = lỗ) */
  liquidation_fee_unit: number | null;
  /** Tiền còn lại nếu thanh lý toàn bộ hàng Available (âm = lỗ); null khi thiếu cân nặng hoặc giá bán */
  liquidation_fee_total: number | null;
  /** cu.ft / unit */
  item_volume: number | null;
  /** Cân nặng 1 cái (lb) dùng tính removal_fee_total; null khi Amazon chưa có */
  weight_lb: number | null;
  size_tier: string | null;
  /** Giá bán trên Amazon của ngày đang xem */
  your_price: number | null;
  /** Tổng cu.ft theo báo cáo Amazon = Available × item_volume (đối chiếu 882/882 dòng ngày 26/12/2026), không gồm Reserved / Inbound */
  storage_volume: number | null;
  /** Số cái sẵn bán (Available) ở FBA, cùng phạm vi với storage_volume */
  available_units: number;
  /** Đơn giá lưu kho thường FBA (USD / cu.ft / tháng) của tháng đang xem */
  fba_storage_rate: number;
  /** = storage_monthly_usd + aged_surcharge_usd */
  storage_total_usd: number | null;
  /** Ngày dự kiến hết hàng (YYYY-MM-DD) hoặc "Đã hết" / "Sắp hết" / "Trên 1 năm" / "Không bán" / "Chưa tới kho"; null = hết hàng và 1 năm qua không bán */
  stockout_date: string | null;
}

export interface InventoryTonResult {
  year: number;
  rows: InventoryTonRow[];
  /** Ngày chốt tồn Amazon dùng cho Inventory (FBA) / AWD — ngày cuối tháng Lượng bán chốt tới (YYYY-MM-DD) */
  stockDate: string;
  /** Ngày người dùng chọn (null = mới nhất); stockDate có thể sớm hơn nếu ngày chọn chưa có ảnh chụp */
  requestedDate: string | null;
  hasFbaStock: boolean;
  hasAwdStock: boolean;
  /** Ngày ảnh chụp AWD thật sự dùng cho cột AWD (có thể cũ hơn stockDate khi crawler AWD không tải được) — YYYY-MM-DD */
  awdDate: string | null;
  /** Tháng cuối đã chốt hàng ra kho từ file thô (pipeline tháng, 4h30 ngày 2) — "YYYY-MM"; Lượng bán tính đến hết tháng này */
  salesClosedThrough: string | null;
}

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** onDate (YYYY-MM-DD): các cột tồn Amazon lấy ảnh chụp gần nhất ≤ ngày này; bỏ trống = mới nhất */
export async function queryInventoryTon(storeId: string, year: number, onDate?: string | null): Promise<InventoryTonResult> {
  const sql = await getDatabaseClient();
  const opening = `${year}-01`;
  const [closedRow] = await sql<{ p: string | null }[]>`
    SELECT MAX(period) AS p FROM accounting_monthly_base_cost
    WHERE store_id = ${storeId} AND period BETWEEN ${`${year}-01`} AND ${`${year}-12`}
      AND deleted_at IS NULL AND sl_ra_kho_source = 'ingest'
  `;
  const closed = closedRow?.p ?? null;
  // Inventory (FBA) / AWD = TỒN MỚI NHẤT: ảnh chụp từng ngày mới nhất (crawler 16h10, accounting_live_inventory_daily),
  // mỗi kho = Available + Inbound + Reserved như cột Total (AMAZON) của sheet. stockDate = ngày của ảnh FBA mới nhất.
  const dateCap = onDate && /^\d{4}-\d{2}-\d{2}$/.test(onDate) ? onDate : "9999-12-31";
  const [latestRow] = await sql<{ fba: string | null; awd: string | null; awd_ledger: string | null }[]>`
    SELECT
      (SELECT MAX(snapshot_date)::text FROM accounting_live_inventory_daily
        WHERE store_id = ${storeId} AND source = 'FBA' AND snapshot_date <= ${dateCap}::date) AS fba,
      (SELECT MAX(snapshot_date)::text FROM accounting_live_inventory_daily
        WHERE store_id = ${storeId} AND source = 'AWD' AND snapshot_date <= ${dateCap}::date) AS awd,
      (SELECT MAX(snapshot_date)::text FROM accounting_awd_inventory_ledger
        WHERE store_id = ${storeId} AND snapshot_date <= ${dateCap}::date) AS awd_ledger
  `;
  const stockDate = latestRow?.fba ?? vnToday();
  // AWD từng ngày mới có từ 19/11/2026 → ngày trước đó lấy AWD Inventory Ledger chốt tuần gần nhất (tồn trong kho AWD)
  const awdDaily = latestRow?.awd ?? null;
  const awdLedger = latestRow?.awd_ledger ?? null;
  const awdFromLedger = !!awdLedger && (!awdDaily || awdLedger > awdDaily);
  const awdDate = awdFromLedger ? awdLedger : awdDaily;
  const thresholds = stockThresholds({ velocityDays: 30 });
  const [rows, meta, stock, nowStock, liveFbaRows, detailRows] = await Promise.all([
    sql<Record<string, unknown>[]>`
      WITH op AS (
        SELECT UPPER(TRIM(sku)) AS k, SUM(sl_ton_dau_ky)::float AS f, MAX(basecost_dau_ky)::float AS g
        FROM accounting_monthly_base_cost
        WHERE store_id = ${storeId} AND period = ${opening} AND deleted_at IS NULL
        GROUP BY 1
      ),
      ib AS (
        SELECT REPLACE(UPPER(TRIM(sku)), ' ', '') AS k,
          SUM(quantity)::float AS i,
          SUM(COALESCE(total_basecost, final_basecost * quantity, base_cost_per_unit * quantity, 0))::float AS j
        FROM accounting_inbound_shipments
        WHERE store_id = ${storeId} AND deleted_at IS NULL
        GROUP BY 1
      ),
      rk AS (
        SELECT UPPER(TRIM(sku)) AS k, SUM(COALESCE(sl_ra_kho, 0))::float AS m
        FROM accounting_monthly_base_cost
        WHERE store_id = ${storeId} AND period BETWEEN ${`${year}-01`} AND ${`${year}-12`} AND deleted_at IS NULL
        GROUP BY 1
      ),
      fl AS (
        SELECT UPPER(TRIM(asin)) AS a,
          SUM(available + inbound + reserved)::float AS fba,
          SUM(available + reserved)::float AS fba_stored
        FROM accounting_live_inventory_daily
        WHERE store_id = ${storeId} AND source = 'FBA' AND snapshot_date = ${stockDate} AND COALESCE(asin, '') <> ''
        GROUP BY 1
      ),
      al AS (
        ${awdFromLedger
          ? sql`
            SELECT UPPER(TRIM(asin)) AS a,
              SUM(ton_kho_units)::float AS awd,
              SUM(ton_kho_units)::float AS awd_stored
            FROM accounting_awd_inventory_ledger
            WHERE store_id = ${storeId} AND snapshot_date = ${awdDate} AND COALESCE(asin, '') <> ''
            GROUP BY 1`
          : sql`
            SELECT UPPER(TRIM(asin)) AS a,
              SUM(available + inbound + reserved)::float AS awd,
              SUM(available + reserved)::float AS awd_stored
            FROM accounting_live_inventory_daily
            WHERE store_id = ${storeId} AND source = 'AWD' AND snapshot_date = ${awdDate} AND COALESCE(asin, '') <> ''
            GROUP BY 1`}
      ),
      -- Unit đang lưu kho theo SKU: dùng cho phí lưu kho khi nhiều SKU chung một ASIN (cộng theo ASIN thì tính phí 2 lần)
      fls AS (
        SELECT UPPER(TRIM(sku)) AS k, SUM(available + reserved)::float AS fba_stored
        FROM accounting_live_inventory_daily
        WHERE store_id = ${storeId} AND source = 'FBA' AND snapshot_date = ${stockDate}
        GROUP BY 1
      ),
      als AS (
        ${awdFromLedger
          ? sql`
            SELECT UPPER(TRIM(sku)) AS k, SUM(ton_kho_units)::float AS awd_stored
            FROM accounting_awd_inventory_ledger
            WHERE store_id = ${storeId} AND snapshot_date = ${awdDate}
            GROUP BY 1`
          : sql`
            SELECT UPPER(TRIM(sku)) AS k, SUM(available + reserved)::float AS awd_stored
            FROM accounting_live_inventory_daily
            WHERE store_id = ${storeId} AND source = 'AWD' AND snapshot_date = ${awdDate}
            GROUP BY 1`}
      )
      SELECT asm.id::text AS id, asm.brand, asm.product_type, asm.mockup_url, asm.sku, asm.asin, asm.status,
        asm.ton_basecost::float AS basecost,
        op.f, op.g, ib.i, ib.j, rk.m, fl.fba, fl.fba_stored, al.awd, al.awd_stored,
        fls.fba_stored AS fba_stored_sku, als.awd_stored AS awd_stored_sku
      FROM accounting_sku_master asm
      LEFT JOIN op ON op.k = UPPER(TRIM(asm.sku))
      LEFT JOIN ib ON ib.k = REPLACE(UPPER(TRIM(asm.sku)), ' ', '')
      LEFT JOIN rk ON rk.k = UPPER(TRIM(asm.sku))
      LEFT JOIN fl ON fl.a = UPPER(TRIM(asm.asin))
      LEFT JOIN al ON al.a = UPPER(TRIM(asm.asin))
      LEFT JOIN fls ON fls.k = UPPER(TRIM(asm.sku))
      LEFT JOIN als ON als.k = UPPER(TRIM(asm.sku))
      WHERE asm.store_id = ${storeId} AND asm.deleted_at IS NULL
      ORDER BY asm.row_order NULLS LAST, asm.created_at
    `,
    sql<{ fba: boolean; awd: boolean }[]>`
      SELECT
        ${latestRow?.fba != null} AS fba,
        ${awdDate != null} AS awd
    `,
    year === Number(vnToday().slice(0, 4)) ? loadStockRows(storeId, thresholds) : null,
    // Tồn MỚI NHẤT để dự đoán ngày hết hàng (không theo ngày đang chọn), chỉ hàng đã ở kho (Available + Reserved, không cộng Inbound) —
    // ảnh chụp từng ngày mới nhất; AWD lấy bản mới hơn giữa ảnh từng ngày và AWD Inventory Ledger
    sql<{ src: string; a: string; qty: number; d: string }[]>`
      WITH fd AS (SELECT MAX(snapshot_date) AS d FROM accounting_live_inventory_daily WHERE store_id = ${storeId} AND source = 'FBA'),
        ad AS (SELECT MAX(snapshot_date) AS d FROM accounting_live_inventory_daily WHERE store_id = ${storeId} AND source = 'AWD'),
        ld AS (SELECT MAX(snapshot_date) AS d FROM accounting_awd_inventory_ledger WHERE store_id = ${storeId})
      SELECT 'FBA' AS src, UPPER(TRIM(asin)) AS a, SUM(available + reserved)::float AS qty, MAX(snapshot_date)::text AS d
      FROM accounting_live_inventory_daily
      WHERE store_id = ${storeId} AND source = 'FBA' AND snapshot_date = (SELECT d FROM fd) AND COALESCE(asin, '') <> ''
      GROUP BY 2
      UNION ALL
      SELECT 'AWD', UPPER(TRIM(asin)), SUM(available + reserved)::float, MAX(snapshot_date)::text
      FROM accounting_live_inventory_daily
      WHERE store_id = ${storeId} AND source = 'AWD' AND snapshot_date = (SELECT d FROM ad) AND COALESCE(asin, '') <> ''
        AND ((SELECT d FROM ld) IS NULL OR (SELECT d FROM ad) >= (SELECT d FROM ld))
      GROUP BY 2
      UNION ALL
      SELECT 'AWD', UPPER(TRIM(asin)), SUM(ton_kho_units)::float, MAX(snapshot_date)::text
      FROM accounting_awd_inventory_ledger
      WHERE store_id = ${storeId} AND snapshot_date = (SELECT d FROM ld) AND COALESCE(asin, '') <> ''
        AND ((SELECT d FROM ad) IS NULL OR (SELECT d FROM ld) > (SELECT d FROM ad))
      GROUP BY 2
    `,
    sql<{
      sku: string;
      asin: string | null;
      stored_units: number;
      estimated_storage_cost: string | null;
      snapshot_date: string;
    }[]>`
      SELECT UPPER(TRIM(sku)) AS sku, UPPER(TRIM(asin)) AS asin,
             (available + reserved)::int AS stored_units,
             estimated_storage_cost::text,
             ((imported_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - 1)::text AS snapshot_date
      FROM accounting_live_inventory
      WHERE store_id = ${storeId} AND source = 'FBA'
        AND (available + reserved > 0 OR COALESCE(estimated_storage_cost, 0) > 0)
    `,
    // Thể tích + phụ phí tồn lâu từng khoảng tuổi, của đúng ngày đang xem
    sql<({ sku: string; asin: string | null; available: number; weight_lb: number | null; size_tier: string | null; your_price: number | null; item_volume: number | null; storage_volume: number | null; ais_total: number | null } & AisBuckets & AgeUnits)[]>`
      SELECT UPPER(TRIM(d.sku)) AS sku, UPPER(TRIM(d.asin)) AS asin, d.available, w.weight_lb::float AS weight_lb, w.size_tier,
             d.your_price::float AS your_price,
             item_volume::float AS item_volume, storage_volume::float AS storage_volume,
             estimated_ais_cost::float AS ais_total,
             ais_181_210::float AS ais_181_210, ais_211_240::float AS ais_211_240,
             ais_241_270::float AS ais_241_270, ais_271_300::float AS ais_271_300,
             ais_301_330::float AS ais_301_330, ais_331_365::float AS ais_331_365,
             ais_366_455::float AS ais_366_455, ais_456_plus::float AS ais_456_plus,
             age_0_90, age_91_180, age_181_270, age_271_365, age_366_455, age_456_plus
      FROM accounting_live_inventory_daily d
      LEFT JOIN accounting_product_weights w ON w.store_id = d.store_id AND w.fnsku = d.fnsku
      WHERE d.store_id = ${storeId} AND d.source = 'FBA' AND d.snapshot_date = ${stockDate}
    `,
  ]);
  const hasFbaStock = !!meta[0]?.fba;
  const hasAwdStock = !!meta[0]?.awd;
  // Ngày dự kiến hết hàng:
  //   tồn hiện tại = hàng đã ở kho FBA + AWD mới nhất (không cộng hàng đang về) − số đã bán sau ngày chụp;
  //   tốc độ bán + mùa vụ: lib/accounting/stockout-forecast.ts. Tồn và số bán đều cộng theo ASIN.
  const stockoutDates = new Map<string, string>();
  const fbaNow = new Map(nowStock.filter((r) => r.src === "FBA").map((r) => [r.a, Number(r.qty) || 0]));
  const awdNow = new Map(nowStock.filter((r) => r.src === "AWD").map((r) => [r.a, Number(r.qty) || 0]));
  const fbaNowDate = nowStock.find((r) => r.src === "FBA")?.d ?? null;
  if (stock?.salesEnd && fbaNowDate) {
    const salesEnd = stock.salesEnd;
    const historyStart = shiftDate(salesEnd, 1 - STOCKOUT_HISTORY_DAYS);
    const [dailySales, afterSnap] = await Promise.all([
      sql<{ sku: string; age: number; units: number }[]>`
        SELECT UPPER(TRIM(sku)) AS sku, (${salesEnd}::date - date::date)::int AS age, SUM(COALESCE(quantity, 1))::float AS units
        FROM accounting_orders
        WHERE store_id = ${storeId} AND fulfillment_channel = 'Amazon'
          AND date BETWEEN ${historyStart}::date AND ${salesEnd}::date
          AND LOWER(COALESCE(order_status, '')) NOT IN ('cancelled', 'canceled')
          AND COALESCE(TRIM(sku), '') <> ''
        GROUP BY 1, 2
      `,
      // Units đã bán sau ngày chụp tồn (theo ASIN, cùng khoá với tồn)
      sql<{ a: string; units: number }[]>`
        SELECT UPPER(TRIM(m.asin)) AS a, SUM(COALESCE(o.quantity, 1))::float AS units
        FROM accounting_orders o
        JOIN accounting_sku_master m ON m.store_id = o.store_id AND m.deleted_at IS NULL
          AND UPPER(TRIM(m.sku)) = UPPER(TRIM(o.sku))
        WHERE o.store_id = ${storeId} AND o.fulfillment_channel = 'Amazon'
          AND o.date > ${fbaNowDate}::date AND o.date <= ${salesEnd}::date
          AND LOWER(COALESCE(o.order_status, '')) NOT IN ('cancelled', 'canceled')
          AND COALESCE(TRIM(m.asin), '') <> ''
        GROUP BY 1
      `,
    ]);
    const asinBySku = new Map(rows.map((r) => [String(r.sku).trim().toUpperCase(), String(r.asin ?? "").trim().toUpperCase()]));
    const salesByAsin = new Map<string, Map<number, number>>();
    for (const d of dailySales) {
      const asin = asinBySku.get(d.sku);
      if (!asin) continue;
      const sales = salesByAsin.get(asin) ?? new Map<number, number>();
      sales.set(d.age, (sales.get(d.age) ?? 0) + Number(d.units));
      salesByAsin.set(asin, sales);
    }
    const soldAfterBy = new Map(afterSnap.map((a) => [a.a, Number(a.units) || 0]));
    const today = vnToday();
    const from = fbaNowDate > salesEnd ? fbaNowDate : salesEnd;
    for (const [sku, asin] of asinBySku) {
      if (!asin) continue;
      const sales = salesByAsin.get(asin) ?? new Map<number, number>();
      const onHand = Math.max(0, (fbaNow.get(asin) ?? 0) - (soldAfterBy.get(asin) ?? 0)) + (awdNow.get(asin) ?? 0);
      if (onHand <= 0) {
        if (sales.size) stockoutDates.set(sku, "Đã hết");
        continue;
      }
      const days = daysUntilStockout(onHand, sales);
      if (days == null) stockoutDates.set(sku, "Không bán");
      else if (days === Infinity) stockoutDates.set(sku, "Trên 1 năm");
      else {
        const date = shiftDate(from, days);
        // Còn hàng nhưng ngày dự kiến đã tới / đã qua → chưa hết hẳn
        stockoutDates.set(sku, date <= today ? "Sắp hết" : date);
      }
    }
  }

  // Tính đơn giá lưu kho/ngày theo SKU / ASIN / Product Type tại ngày đang xem (stockDate)
  const typeBySku = new Map<string, string>();
  const typeByAsin = new Map<string, string>();
  for (const r of rows) {
    const pt = String(r.product_type ?? "").trim().toLowerCase();
    if (!pt) continue;
    typeBySku.set(String(r.sku).trim().toUpperCase(), pt);
    const asin = String(r.asin ?? "").trim().toUpperCase();
    if (asin) typeByAsin.set(asin, pt);
  }
  const cuftBySku = new Map<string, number>();
  const cuftByAsin = new Map<string, number>();
  const typeCuft = new Map<string, { sum: number; count: number }>();
  let allCuftSum = 0;
  let allCuftCount = 0;

  for (const lf of liveFbaRows) {
    const est = lf.estimated_storage_cost != null ? Number(lf.estimated_storage_cost) : 0;
    const cuft = inferCuftPerUnit(est, lf.stored_units, lf.snapshot_date);
    if (cuft == null) continue;
    cuftBySku.set(lf.sku, cuft);
    if (lf.asin) cuftByAsin.set(lf.asin, cuft);
    allCuftSum += cuft;
    allCuftCount += 1;
    const pt = typeBySku.get(lf.sku) ?? (lf.asin ? typeByAsin.get(lf.asin) : undefined);
    if (pt) {
      const acc = typeCuft.get(pt) ?? { sum: 0, count: 0 };
      acc.sum += cuft;
      acc.count += 1;
      typeCuft.set(pt, acc);
    }
  }
  const detailBySku = new Map<string, (typeof detailRows)[number]>();
  const detailByAsin = new Map<string, (typeof detailRows)[number][]>();
  for (const d of detailRows) {
    detailBySku.set(d.sku, d);
    if (d.asin) detailByAsin.set(d.asin, [...(detailByAsin.get(d.asin) ?? []), d]);
  }
  const fallbackCuft = allCuftCount > 0 ? allCuftSum / allCuftCount : 0;
  const stockParts = parseYmd(stockDate);
  const stockMonthDays = daysInMonth(stockParts.year, stockParts.month);
  const stockFbaRate = fbaMonthlyRate(stockParts.month);
  // ASIN có nhiều SKU trong Bảng mã (15/12/2026 production: 3 ASIN / 6 SKU) — phí lưu kho của các SKU này tính theo SKU
  const asinCount = new Map<string, number>();
  for (const r of rows) {
    const a = String(r.asin ?? "").trim().toUpperCase();
    if (a) asinCount.set(a, (asinCount.get(a) ?? 0) + 1);
  }
  const nextMonthFbaRate = fbaMonthlyRate(nextCalendarMonth(stockParts.year, stockParts.month).month);

  return {
    year,
    stockDate,
    requestedDate: onDate && dateCap === onDate ? onDate : null,
    hasFbaStock,
    hasAwdStock,
    awdDate: hasAwdStock ? awdDate : null,
    salesClosedThrough: closed,
    rows: rows.map((r) => {
      const f = num(r.f);
      const g = num(r.g);
      const i = num(r.i);
      const j = num(r.j);
      const k = i <= 0 ? g : j / i;
      const m = num(r.m);
      // Store có ảnh chụp ngày đó mà SKU không có dòng = 0; không có ảnh chụp = null (chưa biết)
      const fba = hasFbaStock ? num(r.fba) : null;
      const awd = hasAwdStock ? num(r.awd) : null;
      const total = fba == null ? null : fba + (awd ?? 0);
      const skuUpper = String(r.sku).trim().toUpperCase();
      const asinUpper = String(r.asin ?? "").trim().toUpperCase();
      const pt = String(r.product_type ?? "").trim().toLowerCase();
      const cuft =
        cuftBySku.get(skuUpper) ??
        (asinUpper ? cuftByAsin.get(asinUpper) : undefined) ??
        (pt && typeCuft.get(pt)?.count ? typeCuft.get(pt)!.sum / typeCuft.get(pt)!.count : fallbackCuft);
      const sharedAsin = !!asinUpper && (asinCount.get(asinUpper) ?? 0) > 1;
      const fbaStored = hasFbaStock ? num(sharedAsin ? r.fba_stored_sku : r.fba_stored) : 0;
      const awdStored = hasAwdStock ? num(sharedAsin ? r.awd_stored_sku : r.awd_stored) : 0;
      // Phụ phí tồn lâu tách cột riêng; trước đây cộng chung vào phí lưu kho (và mất hẳn khi SKU không suy ra được cu.ft)
      const storageMonthly = hasFbaStock ? (cuft > 0 ? fbaStored * cuft * stockFbaRate + awdStored * cuft * AWD_MONTHLY_RATE : 0) : null;
      const storageNextMonth = hasFbaStock ? (cuft > 0 ? fbaStored * cuft * nextMonthFbaRate + awdStored * cuft * AWD_MONTHLY_RATE : 0) : null;
      // Chỉ dùng số có trong báo cáo của đúng ngày đang xem, cộng theo ASIN như cột Inventory (FBA); thiếu thì để trống
      const own = detailBySku.get(skuUpper);
      const sameAsin = asinUpper && !sharedAsin ? detailByAsin.get(asinUpper) ?? [] : own ? [own] : [];
      const buckets = mapBuckets(AIS_BUCKETS, (key) => sumKnown(sameAsin.map((d) => d[key])));
      const ageUnits = mapBuckets(AGE_BUCKETS, (key) => sumKnown(sameAsin.map((d) => d[key])));
      const fees = own ? disposalFees(own.weight_lb, own.size_tier) : null;
      const liquidation = own && fees ? liquidationNet(own.your_price, fees.liquidation) : null;
      const available = sameAsin.reduce((s, d) => s + d.available, 0);
      // Ngày nạp trước migration 273 chỉ có số tổng của ngày đó (estimated_ais_cost)
      const agedSurcharge = sumKnown(Object.values(buckets)) ?? sumKnown(sameAsin.map((d) => d.ais_total));
      const storedUnits = fbaStored + awdStored;
      return {
        id: String(r.id),
        brand: (r.brand as string) ?? null,
        product_type: (r.product_type as string) ?? null,
        mockup_url: (r.mockup_url as string) ?? null,
        sku: String(r.sku),
        asin: (r.asin as string) ?? null,
        status: (r.status as string) ?? null,
        ton_dau_nam: f,
        gia_dau_nam: g,
        gtri_dau_nam: f * g,
        sl_di_hang: i,
        tien_hang: j,
        basecost_tb: k,
        basecost: r.basecost == null ? null : num(r.basecost),
        luong_ban: m,
        ton: f + i - m,
        fba_total: fba,
        awd_total: awd,
        total_amazon: total,
        gtri_ton: total == null ? null : total * k,
        storage_daily_usd: storageMonthly == null ? null : storageMonthly / stockMonthDays,
        storage_per_unit_usd: storageMonthly != null && storedUnits > 0 ? storageMonthly / storedUnits : null,
        storage_monthly_usd: storageMonthly,
        storage_next_month_usd: storageNextMonth,
        aged_surcharge_usd: agedSurcharge,
        ...buckets,
        ...ageUnits,
        units_over_180: sumKnown([ageUnits.age_181_270, ageUnits.age_271_365, ageUnits.age_366_455, ageUnits.age_456_plus]),
        removal_fee_unit: fees?.removal ?? null,
        removal_fee_total: fees ? fees.removal * available : null,
        liquidation_fee_unit: liquidation,
        liquidation_fee_total: liquidation == null ? null : liquidation * available,
        item_volume: own?.item_volume ?? null,
        weight_lb: own?.weight_lb ?? null,
        size_tier: own?.size_tier ?? null,
        your_price: own?.your_price ?? null,
        storage_volume: sumKnown(sameAsin.map((d) => d.storage_volume)),
        available_units: available,
        fba_storage_rate: stockFbaRate,
        storage_total_usd: storageMonthly == null ? null : storageMonthly + (agedSurcharge ?? 0),
        stockout_date: stockoutDates.get(skuUpper) ?? ((total ?? 0) > 0 ? "Chưa tới kho" : null),
      };
    }),
  };
}
