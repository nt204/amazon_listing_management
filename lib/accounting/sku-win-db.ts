import "server-only";

import { getDatabaseClient } from "@/lib/db";
import { monthlyBasecostJoin, returnsEffectiveCte } from "@/lib/accounting/workbook-parity-sql";
import { matchPortfolioAds, type PortfolioAdRow } from "@/lib/accounting/ads-portfolio-sku";
import { cellFilterLabel, filterOptionsFor } from "@/lib/accounting/column-value-filters";
import { skuStockValueJoins, skuUnitCostSql } from "@/lib/accounting/inventory-db";
import { loadStoreSkuStorageMap } from "@/lib/accounting/dashboard-storage";
import { vnToday } from "@/lib/accounting/lark-insights-calc";

export interface SkuWinItem {
  id: string;
  sku: string;
  asin: string | null;
  product_type: string | null;
  mockup: string | null;
  mockup_url: string | null;
  brand: string | null;
  status: string | null;
  niche: string | null;
  pic_mkt: string | null;
  amazon_fee_unit: number;
  referral_fee_pct: number;
  custom_price: number | null;

  // Computed Financials
  revenue: number;
  quantity: number;
  ads_fee: number;
  basecost: number;
  amazon_fee: number;
  thue: number;
  promotion: number;
  return_cost: number;
  profit: number;
  balance?: number;

  // Unit & Efficiency Metrics
  profit_per_item: number;
  basecost_per_item: number;
  tacos: number;
  acos: number;
  margin: number;
  roi: number;

  // Contextual Metrics
  revenue_ads: number;
  all_time_quantity: number;
  return_count: number;
  return_rate: number;
  shipped_qty: number;
  /** Tồn FBA hiện tại (Available now) — cột Tồn FBA của Bảng mã, cập nhật từ Inventory Ledger */
  available_now: number;
  fba_available_now?: number;
  awd_available_now?: number;
  inventory_value?: number | null;
  storage_daily_usd?: number | null;
  storage_monthly_usd?: number | null;
  storage_next_month_usd?: number | null;

  // Target Goals
  revenue_target: number | null;
  unit_target: number | null;
  spend_target: number | null;
  profit_target: number | null;

  // Comparison Period (Optional)
  compare_revenue?: number;
  compare_quantity?: number;
  compare_ads_fee?: number;
  compare_tacos?: number;
  compare_profit?: number;
  growth?: number | null;
}

export interface SkuWinStats {
  totalSkus: number;
  totalRevenue: number;
  totalQuantity: number;
  totalAvailableNow: number;
  totalFbaAvailableNow?: number;
  totalAwdAvailableNow?: number;
  totalBalance?: number;
  totalInventoryValue?: number | null;
  totalStorageDaily?: number | null;
  totalStorageMonthly?: number | null;
  totalStorageNextMonth?: number | null;
  storageDate?: string | null;
  totalAdsFee: number;
  totalBasecost: number;
  totalAmazonFee: number;
  totalThue: number;
  totalPromotion: number;
  totalReturnCost: number;
  totalProfit: number;
  totalRevenueAds: number;
  avgMargin: number;
  avgTacos: number;
  avgRoi: number;
  winCount: number;
  lossCount: number;
}

export interface ListSkuWinOptions {
  page?: number;
  limit?: number;
  search?: string;
  productType?: string;
  productTypeValues?: string[];
  includeProductTypeOptions?: boolean;
  includeSummaryColumns?: boolean;
  status?: string;
  defaultStatus?: string;
  skuType?: "all" | "win" | "loss" | "ordered";
  startDate?: string;
  endDate?: string;
  compareStartDate?: string;
  compareEndDate?: string;
  sortField?: string;
  sortDirection?: "asc" | "desc";
  /** false: bỏ qua Lượng bán tổng (all_time_quantity = 0) — quét mọi đơn của store, Dashboard không dùng. */
  includeAllTime?: boolean;
  /** "daily": Available now = tồn ngày — cột available của báo cáo FBA Inventory (MANAGE_INVENTORY_HEALTH, crawler 16h10),
   *  ảnh chụp mới nhất ≤ ngày cuối (accounting_live_inventory_daily); tab SKU tổng hợp / Win / Test dùng cái này.
   *  Mặc định = tồn tuần (sm.ton_kho_fba từ Inventory Ledger). */
  stockSource?: "weekly" | "daily";
}

export async function listSkuWin(
  storeId: string,
  options: ListSkuWinOptions = {}
) {
  const sql = await getDatabaseClient();

  const search = options.search?.trim() || "";
  const productType = options.productType?.trim() || "";
  const status = options.status?.trim() || "";
  const defaultStatus = options.defaultStatus || "Phát triển";
  const skuType = options.skuType || "all";
  const startDate = options.startDate?.trim() || "";
  const endDate = options.endDate?.trim() || "";
  const compareStartDate = options.compareStartDate?.trim() || "";
  const compareEndDate = options.compareEndDate?.trim() || "";
  const sortField = options.sortField || "profit";
  const sortDirection = options.sortDirection || "desc";
  const page = Math.max(1, options.page || 1);
  const limit = options.limit && options.limit > 0 ? options.limit : 50;
  const dailyStock = options.stockSource === "daily";
  const availableNow = dailyStock ? sql`COALESCE(sd.qty, 0)` : sql`COALESCE(asm.ton_kho_fba, 0)`;
  const fbaAvailableNow = dailyStock ? sql`COALESCE(sd.fba_qty, 0)` : sql`COALESCE(asm.ton_kho_fba, 0)`;
  const awdAvailableNow = dailyStock ? sql`COALESCE(sd.awd_qty, 0)` : sql`0`;

  // Lọc theo trạng thái Bảng mã: SKU Win mặc định 'Phát triển', SKU Test mặc định 'Test'
  const statusCondition = status
    ? (status.toLowerCase() === "all" ? sql`` : sql`AND (asm.status = ${status} OR LOWER(asm.status) = LOWER(${status}))`)
    : (defaultStatus.toLowerCase() === "all" ? sql`` : sql`AND (asm.status = ${defaultStatus} OR LOWER(asm.status) = LOWER(${defaultStatus}))`);

  // 1. Prepare filter options query and main aggregation query concurrently
  const filterOptionsPromise = sql<{ product_type: string; status: string }[]>`
    SELECT DISTINCT asm.product_type, asm.status
    FROM accounting_sku_master asm
    WHERE asm.store_id = ${storeId} AND asm.deleted_at IS NULL
      ${statusCondition}
  `;

  // 2. Build and execute unified aggregation query in PostgreSQL
  // Date conditions for orders, ads, returns, shipments
  const hasDateFilter = Boolean(startDate && endDate);
  const hasCompareFilter = Boolean(compareStartDate && compareEndDate);

  // We query all active SKUs in the store joined with their orders, ads, returns, shipments, and basecost
  const rowsPromise = sql<Record<string, unknown>[]>`
    WITH asin_fees AS (
      SELECT 
        store_id,
        asin,
        MAX(amazon_fee) as amazon_fee,
        MAX(referral_fee_pct) as referral_fee_pct
      FROM accounting_sku_master
      WHERE store_id = ${storeId} AND asin IS NOT NULL AND asin != ''
      GROUP BY store_id, asin
    ),
    orders_filtered AS (
      SELECT 
        o.sku,
        COUNT(CASE WHEN COALESCE(o.item_price, 0) > 0 THEN 1 END) as total_order_count,
        SUM(COALESCE(o.quantity, 1)) as total_qty,
        SUM(
          COALESCE(o.item_price, 0) * (
            CASE 
              WHEN o.currency = 'CAD' THEN 0.738 
              WHEN o.currency = 'MXN' THEN 0.056
              WHEN o.currency = 'USD' THEN 1.0
              ELSE 0
            END
          )
        ) as total_rev,
        -- Workbook cộng promotion nguyên tệ (không quy đổi CAD/MXN)
        SUM(COALESCE(o.item_promotion_discount, 0) + COALESCE(o.ship_promotion_discount, 0)) as total_promo,
        SUM(
          CASE 
            WHEN o.amazon_order_id NOT LIKE 'S0%' THEN COALESCE(o.quantity, 1) * COALESCE(mbc.basecost_thang, sm.basecost_tb, 0)
            ELSE 0
          END
        ) as total_basecost,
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
        ) as total_amz_fee
      FROM accounting_orders o
      LEFT JOIN asin_fees af ON af.store_id = o.store_id AND af.asin = o.asin
      LEFT JOIN accounting_sku_master sm ON sm.store_id = o.store_id AND sm.sku = o.sku
      ${monthlyBasecostJoin(sql)}
      WHERE o.store_id = ${storeId}
        AND o.fulfillment_channel = 'Amazon'
        AND (o.currency IN ('USD', 'CAD', 'MXN') OR o.amazon_order_id LIKE 'S0%')
        AND LOWER(COALESCE(o.order_status, '')) NOT IN ('cancelled', 'canceled')
        ${hasDateFilter ? sql`AND o.date >= ${startDate}::date AND o.date <= ${endDate}::date` : sql``}
      GROUP BY o.sku
    ),
    -- Lượng bán tổng = SUMIFS('Orders -FBA'!P, sku): mọi dòng FBA, không lọc trạng thái
    all_time_orders AS (
      SELECT sku, SUM(COALESCE(quantity, 1)) as all_time_qty
      FROM accounting_orders
      WHERE store_id = ${storeId}
        AND fulfillment_channel = 'Amazon'
        ${options.includeAllTime === false ? sql`AND FALSE` : sql``}
      GROUP BY sku
    ),
    ${returnsEffectiveCte(
      sql,
      storeId,
      hasDateFilter ? sql`AND r.date >= ${startDate}::date AND r.date <= ${endDate}::date` : sql``
    )},
    returns_filtered AS (
      SELECT 
        re.sku,
        COUNT(*) as return_count,
        -SUM(re.return_value) as return_total
      FROM returns_effective re
      WHERE re.sku IS NOT NULL
      GROUP BY re.sku
    ),
    inbound_filtered AS (
      SELECT 
        sku,
        SUM(COALESCE(quantity, 0)) as shipped_qty
      FROM accounting_inbound_shipments
      WHERE store_id = ${storeId}
      GROUP BY sku
    )${dailyStock ? sql`,
    stock_daily_latest AS (
      SELECT source, MAX(snapshot_date) AS d
      FROM accounting_live_inventory_daily
      WHERE store_id = ${storeId} AND source IN ('FBA', 'AWD')
        ${endDate ? sql`AND snapshot_date <= ${endDate}::date` : sql``}
      GROUP BY source
    ),
    stock_daily AS (
      SELECT UPPER(TRIM(d.sku)) AS k,
        SUM(d.available)::numeric AS qty,
        COALESCE(SUM(d.available) FILTER (WHERE d.source = 'FBA'), 0)::numeric AS fba_qty,
        COALESCE(SUM(d.available) FILTER (WHERE d.source = 'AWD'), 0)::numeric AS awd_qty
      FROM accounting_live_inventory_daily d
      JOIN stock_daily_latest l ON l.source = d.source AND l.d = d.snapshot_date
      WHERE d.store_id = ${storeId}
      GROUP BY 1
    )` : sql``}
    ${hasCompareFilter ? sql`,
    orders_compare AS (
      SELECT 
        o.sku,
        COUNT(CASE WHEN COALESCE(o.item_price, 0) > 0 THEN 1 END) as compare_order_count,
        SUM(COALESCE(o.quantity, 1)) as compare_qty,
        SUM(COALESCE(o.item_price, 0) * (CASE WHEN o.currency = 'CAD' THEN 0.738 WHEN o.currency = 'MXN' THEN 0.056 ELSE 1.0 END)) as compare_rev,
        SUM(
          CASE 
            WHEN o.amazon_order_id NOT LIKE 'S0%' THEN COALESCE(o.quantity, 1) * COALESCE(mbc.basecost_thang, sm.basecost_tb, 0)
            ELSE 0
          END
        ) as compare_basecost,
        SUM(COALESCE(o.item_promotion_discount, 0) + COALESCE(o.ship_promotion_discount, 0)) as compare_promo,
        SUM(
          CASE 
            WHEN COALESCE(o.item_price, 0) = 0 THEN 0
            ELSE (COALESCE(sm.amazon_fee, af_cmp.amazon_fee, 0) * COALESCE(o.quantity, 1)) + (COALESCE(sm.referral_fee_pct, af_cmp.referral_fee_pct, 0) * COALESCE(o.item_price, 0) * (
              CASE 
                WHEN o.currency = 'CAD' THEN 0.738 
                WHEN o.currency = 'MXN' THEN 0.056
                WHEN o.currency = 'USD' THEN 1.0
                ELSE 0
              END
            ))
          END
        ) as compare_amz_fee
      FROM accounting_orders o
      LEFT JOIN asin_fees af_cmp ON af_cmp.store_id = o.store_id AND af_cmp.asin = o.asin
      LEFT JOIN accounting_sku_master sm ON sm.store_id = o.store_id AND sm.sku = o.sku
      ${monthlyBasecostJoin(sql)}
      WHERE o.store_id = ${storeId}
        AND o.fulfillment_channel = 'Amazon'
        AND (o.currency IN ('USD', 'CAD', 'MXN') OR o.amazon_order_id LIKE 'S0%')
        AND LOWER(COALESCE(o.order_status, '')) NOT IN ('cancelled', 'canceled')
        AND o.date >= ${compareStartDate}::date 
        AND o.date <= ${compareEndDate}::date
      GROUP BY o.sku
    )
    ` : sql``}
    SELECT 
      asm.id,
      asm.sku,
      asm.asin,
      asm.product_type,
      asm.mockup,
      asm.mockup_url,
      asm.brand,
      asm.status,
      asm.niche,
      asm.pic_mkt,
      COALESCE(asm.amazon_fee, af_out.amazon_fee, 0)::numeric as amazon_fee_unit,
      COALESCE(asm.referral_fee_pct, af_out.referral_fee_pct, 0)::numeric as referral_fee_pct,
      NULLIF(asm.custom_fields->>'price', '')::numeric as custom_price,
      NULLIF(asm.custom_fields->'targets'->>'revenue', '')::numeric as revenue_target,
      NULLIF(asm.custom_fields->'targets'->>'unit', '')::numeric as unit_target,
      NULLIF(asm.custom_fields->'targets'->>'spend', '')::numeric as spend_target,
      NULLIF(asm.custom_fields->'targets'->>'profit', '')::numeric as profit_target,
      COALESCE(o.total_rev, 0)::numeric as revenue,
      COALESCE(o.total_order_count, 0)::numeric as order_count,
      COALESCE(o.total_qty, 0)::numeric as quantity,
      COALESCE(o.total_basecost, 0)::numeric as basecost,
      COALESCE(o.total_amz_fee, 0)::numeric as amazon_fee,
      COALESCE(o.total_promo, 0)::numeric as promotion,
      COALESCE(r.return_total, 0)::numeric as return_cost,
      COALESCE(r.return_count, 0)::numeric as return_count,
      COALESCE(ato.all_time_qty, 0)::numeric as all_time_quantity,
      COALESCE(inbound.shipped_qty, 0)::numeric as shipped_qty,
      ${availableNow}::numeric as available_now,
      ${fbaAvailableNow}::numeric as fba_available_now,
      ${awdAvailableNow}::numeric as awd_available_now
      ${options.includeSummaryColumns ? sql`,
      CASE
        WHEN ${availableNow} <= 0 THEN 0
        ELSE ROUND((${availableNow} * ${skuUnitCostSql(sql)})::numeric, 2)
      END AS inventory_value
      ` : sql``}
      ${hasCompareFilter ? sql`,
      COALESCE(oc.compare_rev, 0)::numeric as compare_revenue,
      COALESCE(oc.compare_order_count, 0)::numeric as compare_order_count,
      COALESCE(oc.compare_qty, 0)::numeric as compare_quantity,
      COALESCE(oc.compare_basecost, 0)::numeric as compare_basecost,
      COALESCE(oc.compare_amz_fee, 0)::numeric as compare_amazon_fee,
      COALESCE(oc.compare_promo, 0)::numeric as compare_promotion
      ` : sql``}
    FROM accounting_sku_master asm
    LEFT JOIN asin_fees af_out ON af_out.store_id = asm.store_id AND af_out.asin = asm.asin
    LEFT JOIN orders_filtered o ON o.sku = asm.sku
    LEFT JOIN all_time_orders ato ON ato.sku = asm.sku
    LEFT JOIN returns_filtered r ON r.sku = asm.sku
    LEFT JOIN inbound_filtered inbound ON inbound.sku = asm.sku
    ${dailyStock ? sql`LEFT JOIN stock_daily sd ON sd.k = UPPER(TRIM(asm.sku))` : sql``}
    ${options.includeSummaryColumns ? skuStockValueJoins(sql) : sql``}
    ${hasCompareFilter ? sql`
    LEFT JOIN orders_compare oc ON oc.sku = asm.sku
    ` : sql``}
    WHERE asm.store_id = ${storeId} AND asm.deleted_at IS NULL
    ${statusCondition}
    ${productType ? sql`AND asm.product_type = ${productType}` : sql``}
    ${search ? sql`AND (asm.sku ILIKE ${'%' + search + '%'} OR asm.asin ILIKE ${'%' + search + '%'} OR asm.product_type ILIKE ${'%' + search + '%'} OR asm.niche ILIKE ${'%' + search + '%'} OR asm.pic_mkt ILIKE ${'%' + search + '%'})` : sql``}
  `;

  const masterAdsPromise = sql<{ sku: string; asin: string | null }[]>`
    SELECT sku, asin FROM accounting_sku_master
    WHERE store_id = ${storeId} AND deleted_at IS NULL
  `;
  const portfolioAdsPromise = sql<PortfolioAdRow[]>`
    SELECT
      LOWER(portfolio) AS portfolio_key,
      substring(LOWER(portfolio) from '([^ ]*)$') AS tail_key,
      SUM(spend)::float AS spend,
      SUM(sales)::float AS sales
    FROM accounting_ads
    WHERE store_id = ${storeId}
      ${hasDateFilter ? sql`AND date >= ${startDate}::date AND date <= ${endDate}::date` : sql``}
    GROUP BY LOWER(portfolio)
  `;
  const portfolioComparePromise = hasCompareFilter
    ? sql<PortfolioAdRow[]>`
        SELECT
          LOWER(portfolio) AS portfolio_key,
          substring(LOWER(portfolio) from '([^ ]*)$') AS tail_key,
          SUM(spend)::float AS spend
        FROM accounting_ads
        WHERE store_id = ${storeId}
          AND date >= ${compareStartDate}::date AND date <= ${compareEndDate}::date
        GROUP BY LOWER(portfolio)
      `
    : Promise.resolve([] as PortfolioAdRow[]);

  const storagePromise = options.includeSummaryColumns
    ? loadStoreSkuStorageMap(storeId, endDate || vnToday()).catch(() => null)
    : Promise.resolve(null);
  const [filterOptions, rows, storageMap, masterAdsRows, portfolioAdsRows, portfolioCompareRows] = await Promise.all([
    filterOptionsPromise,
    rowsPromise,
    storagePromise,
    masterAdsPromise,
    portfolioAdsPromise,
    portfolioComparePromise,
  ]);
  const adsBySku = matchPortfolioAds(masterAdsRows, portfolioAdsRows);
  const compareAdsBySku = hasCompareFilter ? matchPortfolioAds(masterAdsRows, portfolioCompareRows) : null;

  const productTypes = Array.from(new Set(filterOptions.map((r) => r.product_type).filter(Boolean))) as string[];
  const statuses = Array.from(new Set(filterOptions.map((r) => r.status).filter(Boolean))) as string[];

  // 3. Process items in JavaScript with exact formulas
  const processedItems: SkuWinItem[] = rows.map((r) => {
    const skuStr = String(r.sku || "");
    const adMatch = adsBySku.get(skuStr);
    const revenue = Number(r.revenue || 0);
    const orderCount = Number(r.order_count || 0);
    const quantity = Number(r.quantity || 0);
    const adsFee = adMatch?.spend ?? 0;
    const basecost = Number(r.basecost || 0);
    const promotion = Number(r.promotion || 0);
    const returnCost = Number(r.return_cost || 0);
    const returnCount = Number(r.return_count || 0);
    const revenueAds = adMatch?.sales ?? 0;
    const allTimeQuantity = Number(r.all_time_quantity || 0);
    const shippedQty = Number(r.shipped_qty || 0);

    const amazonFeeUnit = Number(r.amazon_fee_unit || 0);
    const referralFeePct = Number(r.referral_fee_pct || 0);
    const customPrice = r.custom_price != null ? Number(r.custom_price) : null;

    // Amazon Fee from SQL aggregation matching workbook exactly
    const amazonFee = Number(r.amazon_fee || 0);

    // Thuế = 15% x 10% x giá (giá này lấy ở orders) + 1% revenue + 10% spend ads
    // = 1.5% * revenue + 1% * revenue + 10% * spend ads
    // = 2.5% * revenue + 0.10 * adsFee
    const thue = (referralFeePct * 0.10 * revenue) + (0.01 * revenue) + (0.10 * adsFee);

    // Profit = Revenue - Ads Fee - Basecost - Amazon Fee - Thuế - Promotion - Return
    const profit = revenue - adsFee - basecost - amazonFee - thue - promotion - returnCost;

    // Ratios & Rates
    const profitPerItem = quantity > 0 ? profit / quantity : 0;
    const basecostPerItem = quantity > 0 ? basecost / quantity : 0;
    const tacos = revenue > 0 ? adsFee / revenue : 0;
    const acos = revenueAds > 0 ? adsFee / revenueAds : 0;
    const margin = revenue > 0 ? profit / revenue : 0;
    const roi = basecost > 0 ? profit / basecost : 0;
    const returnRate = quantity > 0 ? returnCount / quantity : 0;

    // Targets
    const revenueTarget = r.revenue_target != null ? Number(r.revenue_target) : null;
    const unitTarget = r.unit_target != null ? Number(r.unit_target) : null;
    const spendTarget = r.spend_target != null ? Number(r.spend_target) : null;
    const profitTarget = r.profit_target != null ? Number(r.profit_target) : null;

    // Comparison period processing if requested
    let compareRevenue: number | undefined;
    let compareQuantity: number | undefined;
    let compareAdsFee: number | undefined;
    let compareTacos: number | undefined;
    let compareProfit: number | undefined;
    let growth: number | null | undefined;

    if (hasCompareFilter) {
      compareRevenue = Number(r.compare_revenue || 0);
      const compareOrderCount = Number(r.compare_order_count || 0);
      compareQuantity = Number(r.compare_quantity || 0);
      compareAdsFee = compareAdsBySku?.get(skuStr)?.spend ?? 0;
      const compareBasecost = Number(r.compare_basecost || 0);
      const comparePromo = Number(r.compare_promotion || 0);
      const compareAmzFee = Number(r.compare_amazon_fee || 0);
      const compareThue = (referralFeePct * 0.10 * compareRevenue) + (0.01 * compareRevenue) + (0.10 * compareAdsFee);
      compareProfit = compareRevenue - compareAdsFee - compareBasecost - compareAmzFee - compareThue - comparePromo;
      compareTacos = compareRevenue > 0 ? compareAdsFee / compareRevenue : 0;
      growth = compareProfit !== 0 ? (profit - compareProfit) / Math.abs(compareProfit) : null;
    }

    return {
      id: String(r.id || ""),
      sku: String(r.sku || ""),
      asin: r.asin ? String(r.asin) : null,
      product_type: r.product_type ? String(r.product_type) : null,
      mockup: r.mockup ? String(r.mockup) : null,
      mockup_url: r.mockup_url ? String(r.mockup_url) : null,
      brand: r.brand ? String(r.brand) : null,
      status: r.status ? String(r.status) : null,
      niche: r.niche ? String(r.niche) : null,
      pic_mkt: r.pic_mkt ? String(r.pic_mkt) : null,
      amazon_fee_unit: amazonFeeUnit,
      referral_fee_pct: referralFeePct,
      custom_price: customPrice,
      revenue,
      quantity,
      ads_fee: adsFee,
      basecost,
      amazon_fee: amazonFee,
      thue,
      promotion,
      return_cost: returnCost,
      profit,
      ...(options.includeSummaryColumns ? {
        balance: profit + basecost,
        inventory_value: r.inventory_value == null ? null : Number(r.inventory_value),
      ...(storageMap
        ? (() => {
            const st = storageMap.bySku.get(String(r.sku).trim().toUpperCase());
            return {
              storage_daily_usd: st ? st.daily : 0,
              storage_monthly_usd: st ? st.monthly : 0,
              storage_next_month_usd: st ? st.nextMonth : 0,
            };
          })()
        : {}),
      } : {}),
      profit_per_item: profitPerItem,
      basecost_per_item: basecostPerItem,
      tacos,
      acos,
      margin,
      roi,
      revenue_ads: revenueAds,
      all_time_quantity: allTimeQuantity,
      return_count: returnCount,
      return_rate: returnRate,
      shipped_qty: shippedQty,
      available_now: Number(r.available_now || 0),
      fba_available_now: Number((r as Record<string, unknown>).fba_available_now || 0),
      awd_available_now: Number((r as Record<string, unknown>).awd_available_now || 0),
      revenue_target: revenueTarget,
      unit_target: unitTarget,
      spend_target: spendTarget,
      profit_target: profitTarget,
      compare_revenue: compareRevenue,
      compare_quantity: compareQuantity,
      compare_ads_fee: compareAdsFee,
      compare_tacos: compareTacos,
      compare_profit: compareProfit,
      growth,
    };
  });

  // 4. Quick Classification Filter (win, loss, ordered, all)
  let filteredItems = processedItems;
  if (skuType === "win") {
    filteredItems = filteredItems.filter((item) => item.profit > 0);
  } else if (skuType === "loss") {
    filteredItems = filteredItems.filter((item) => item.profit <= 0 && (item.revenue > 0 || item.ads_fee > 0));
  } else if (skuType === "ordered") {
    filteredItems = filteredItems.filter((item) => item.quantity > 0);
  }

  const productTypeOptions = options.includeProductTypeOptions
    ? filterOptionsFor(filteredItems, "product_type", {}, (item) => item.product_type)
    : undefined;
  if (options.productTypeValues?.length) {
    const selected = new Set(options.productTypeValues);
    filteredItems = filteredItems.filter((item) =>
      selected.has(cellFilterLabel("product_type", item.product_type)),
    );
  }

  // 5. Calculate overall Stats for all filtered items
  let totalRevenue = 0;
  let totalQuantity = 0;
  let totalAvailableNow = 0;
  let totalFbaAvailableNow = 0;
  let totalAwdAvailableNow = 0;
  let totalBalance = 0;
  let totalInventoryValue = 0;
  let hasInventoryValue = false;
  let totalStorageDaily = 0;
  let totalStorageMonthly = 0;
  let totalStorageNextMonth = 0;
  let totalAdsFee = 0;
  let totalBasecost = 0;
  let totalAmazonFee = 0;
  let totalThue = 0;
  let totalPromotion = 0;
  let totalReturnCost = 0;
  let totalProfit = 0;
  let totalRevenueAds = 0;
  let winCount = 0;
  let lossCount = 0;

  for (const item of filteredItems) {
    totalRevenue += item.revenue;
    totalQuantity += item.quantity;
    totalAvailableNow += item.available_now;
    totalFbaAvailableNow += item.fba_available_now ?? 0;
    totalAwdAvailableNow += item.awd_available_now ?? 0;
    totalBalance += item.balance ?? 0;
    if (item.inventory_value != null) {
      totalInventoryValue += item.inventory_value;
      hasInventoryValue = true;
    }
    if (item.storage_daily_usd != null) totalStorageDaily += item.storage_daily_usd;
    if (item.storage_monthly_usd != null) totalStorageMonthly += item.storage_monthly_usd;
    if (item.storage_next_month_usd != null) totalStorageNextMonth += item.storage_next_month_usd;
    totalAdsFee += item.ads_fee;
    totalBasecost += item.basecost;
    totalAmazonFee += item.amazon_fee;
    totalThue += item.thue;
    totalPromotion += item.promotion;
    totalReturnCost += item.return_cost;
    totalProfit += item.profit;
    totalRevenueAds += item.revenue_ads;
    if (item.profit > 0) winCount++;
    else if (item.profit < 0 || item.revenue > 0 || item.ads_fee > 0) lossCount++;
  }

  const stats: SkuWinStats = {
    totalSkus: filteredItems.length,
    totalRevenue,
    totalQuantity,
    totalAvailableNow,
    totalFbaAvailableNow,
    totalAwdAvailableNow,
    ...(options.includeSummaryColumns ? {
      totalBalance,
      totalInventoryValue: hasInventoryValue || !filteredItems.length ? totalInventoryValue : null,
      totalStorageDaily: storageMap ? totalStorageDaily : null,
      totalStorageMonthly: storageMap ? totalStorageMonthly : null,
      totalStorageNextMonth: storageMap ? totalStorageNextMonth : null,
      storageDate: storageMap?.stockDate ?? null,
    } : {}),
    totalAdsFee,
    totalBasecost,
    totalAmazonFee,
    totalThue,
    totalPromotion,
    totalReturnCost,
    totalProfit,
    totalRevenueAds,
    avgMargin: totalRevenue > 0 ? totalProfit / totalRevenue : 0,
    avgTacos: totalRevenue > 0 ? totalAdsFee / totalRevenue : 0,
    avgRoi: totalBasecost > 0 ? totalProfit / totalBasecost : 0,
    winCount,
    lossCount,
  };

  // 6. Sort
  filteredItems.sort((a, b) => {
    const aVal = (a as unknown as Record<string, unknown>)[sortField] ?? "";
    const bVal = (b as unknown as Record<string, unknown>)[sortField] ?? "";

    if (typeof aVal === "number" && typeof bVal === "number") {
      return sortDirection === "desc" ? bVal - aVal : aVal - bVal;
    }
    const aStr = String(aVal).toLowerCase();
    const bStr = String(bVal).toLowerCase();
    return sortDirection === "desc"
      ? bStr.localeCompare(aStr, "vi")
      : aStr.localeCompare(bStr, "vi");
  });

  // 7. Paginate
  const total = filteredItems.length;
  const paginatedItems = filteredItems.slice((page - 1) * limit, page * limit);

  return {
    items: paginatedItems,
    total,
    stats,
    productTypes,
    productTypeOptions,
    statuses,
  };
}

export async function updateSkuWinCustomFields(
  storeId: string,
  skuId: string,
  updates: {
    price?: number | null;
    targets?: {
      revenue?: number | null;
      unit?: number | null;
      spend?: number | null;
      profit?: number | null;
    };
  }
) {
  const sql = await getDatabaseClient();

  const [existing] = await sql<{ custom_fields: Record<string, unknown> }[]>`
    SELECT custom_fields FROM accounting_sku_master
    WHERE id = ${skuId} AND store_id = ${storeId}
  `;

  if (!existing) {
    throw new Error("SKU not found in this store");
  }

  const customFields = { ...(existing.custom_fields || {}) };

  if (updates.price !== undefined) {
    if (updates.price === null || updates.price === 0) {
      delete customFields.price;
    } else {
      customFields.price = updates.price;
    }
  }

  if (updates.targets !== undefined) {
    customFields.targets = {
      ...(customFields.targets || {}),
      ...updates.targets,
    };
  }

  await sql`
    UPDATE accounting_sku_master
    SET custom_fields = ${JSON.stringify(customFields)}::jsonb, updated_at = NOW()
    WHERE id = ${skuId} AND store_id = ${storeId}
  `;

  return customFields;
}

export async function listSkuTest(
  storeId: string,
  options: ListSkuWinOptions = {}
): Promise<{ items: SkuWinItem[]; total: number; stats: SkuWinStats; productTypes: string[]; statuses: string[] }> {
  return listSkuWin(storeId, {
    ...options,
    defaultStatus: options.defaultStatus || "Test",
    // Available now = tồn ngày (FBA available, MANAGE_INVENTORY_HEALTH) như tab SKU tổng hợp / Win
    stockSource: options.stockSource ?? "daily",
  });
}

export const updateSkuTestCustomFields = updateSkuWinCustomFields;
export type SkuTestItem = SkuWinItem;
export type SkuTestStats = SkuWinStats;
export type ListSkuTestOptions = ListSkuWinOptions;
