import "server-only";

import { getDatabaseClient } from "@/lib/db";
import { monthlyBasecostJoin, returnsEffectiveCte } from "@/lib/accounting/workbook-parity-sql";

export interface FbaDailyItem {
  id: string; // date string YYYY-MM-DD
  date: string;
  week: string; // e.g. "Tuần 1", "Tuần 2"
  month: string; // e.g. "THÁNG 1", "THÁNG 2"
  revenue: number;
  quantity: number;
  /** Số đơn FBA duy nhất trong ngày (không tính đơn S0…, đơn hủy). */
  orders: number;
  ads_fee: number;
  basecost: number;
  amazon_fee: number;
  thue: number;
  promotion: number;
  return_cost: number;
  profit: number;
  net_profit: number;
  balance: number;
  roi: number;
  tacos: number;
  acos: number;
  margin: number;
  margin_pre_ads: number;
  profit_per_item: number;
  revenue_ads: number;
  quantity_ads: number;
  clicks: number;
}

export interface FbaDailyStats {
  totalDays: number;
  totalRevenue: number;
  totalQuantity: number;
  totalAdsFee: number;
  totalBasecost: number;
  totalAmazonFee: number;
  totalThue: number;
  totalPromotion: number;
  totalReturnCost: number;
  totalProfit: number;
  totalNetProfit: number;
  totalBalance: number;
  totalRevenueAds: number;
  totalClicks: number;
  avgRoi: number;
  avgTacos: number;
  avgAcos: number;
  avgMargin: number;
}

export interface ListFbaDailyOptions {
  startDate?: string;
  endDate?: string;
  search?: string;
  sortField?: string;
  sortDirection?: "asc" | "desc";
  page?: number;
  limit?: number;
  channel?: "Amazon" | "Merchant" | "all";
}

const STORE_SERVICE_RATES: Record<string, number> = {
  "d0e81dc7-9e27-4706-aebd-9731a2b28d2f": 0.8572, // BOZSPACER
  "fe847fdf-3c03-42db-aece-4af255c096a8": 0.7292, // LIMIMA
};

export function getExcelWeekNum(dateStr: string): number {
  try {
    const d = new Date(dateStr + "T00:00:00Z");
    const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
    const dayOfYear = Math.floor((d.getTime() - yearStart.getTime()) / 86400000) + 1;
    const dayOfWeek = yearStart.getUTCDay(); // 0 is Sunday
    return Math.floor((dayOfYear + dayOfWeek - 1) / 7) + 1;
  } catch {
    return 1;
  }
}

export async function listFbaDaily(
  storeId: string,
  options: ListFbaDailyOptions = {}
): Promise<{ items: FbaDailyItem[]; total: number; stats: FbaDailyStats }> {
  const sql = await getDatabaseClient();

  const startDate = options.startDate?.trim() || "";
  const endDate = options.endDate?.trim() || "";
  const search = options.search?.trim() || "";
  const sortField = options.sortField || "date";
  const sortDirection = options.sortDirection || "desc";
  const page = Math.max(1, options.page || 1);
  const limit = options.limit && options.limit > 0 ? options.limit : 100;

  const hasDateFilter = Boolean(startDate && endDate);
  const storeRowsPromise = sql<{ service_rate: string | number | null }[]>`
    SELECT service_rate FROM stores WHERE id = ${storeId} LIMIT 1
  `;

  // Daily aggregation across orders (FBA), ads, and returns
  const rowsPromise = sql<Record<string, unknown>[]>`
    WITH asin_fees AS (
      SELECT 
        store_id,
        asin,
        MAX(amazon_fee) as amazon_fee,
        MAX(referral_fee_pct) as referral_fee_pct
      FROM accounting_sku_master
      WHERE asin IS NOT NULL AND asin != ''
      GROUP BY store_id, asin
    ),
    daily_orders AS (
      SELECT 
        o.date,
        COUNT(DISTINCT CASE WHEN o.amazon_order_id NOT LIKE 'S0%' THEN COALESCE(o.amazon_order_id, o.id::text) END) as order_count,
        SUM(CASE WHEN o.amazon_order_id NOT LIKE 'S0%' THEN COALESCE(o.quantity, 1) ELSE 0 END) as total_qty,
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
        ) as total_amz_fee,
        SUM(
          COALESCE(o.item_price, 0) * (
            CASE
              WHEN o.currency = 'CAD' THEN 0.738
              WHEN o.currency = 'MXN' THEN 0.056
              WHEN o.currency = 'USD' THEN 1.0
              ELSE 0
            END
          ) * (0.01 + COALESCE(sm.referral_fee_pct, af.referral_fee_pct, 0) * 0.10)
        ) as total_order_tax
      FROM accounting_orders o
      LEFT JOIN asin_fees af ON af.store_id = o.store_id AND af.asin = o.asin
      LEFT JOIN accounting_sku_master sm ON sm.store_id = o.store_id AND sm.sku = o.sku
      ${monthlyBasecostJoin(sql)}
      WHERE o.store_id = ${storeId}
        ${options.channel === 'all' ? sql`` : sql`AND o.fulfillment_channel = ${options.channel === 'Merchant' ? 'Merchant' : 'Amazon'}`}
        AND o.date < CURRENT_DATE
        AND o.currency IN ('USD', 'CAD', 'MXN')
        AND LOWER(COALESCE(o.order_status, '')) NOT IN ('cancelled', 'canceled')
        ${hasDateFilter ? sql`AND o.date >= ${startDate}::date AND o.date <= ${endDate}::date` : sql``}
      GROUP BY o.date
    ),
    daily_ads AS (
      SELECT 
        date,
        SUM(spend) as total_spend,
        SUM(sales) as total_ad_sales,
        SUM(orders) as total_ad_orders,
        SUM(clicks) as total_clicks
      FROM accounting_ads
      WHERE store_id = ${storeId}
        AND UPPER(TRIM(loai)) = 'FBA'
        AND date < CURRENT_DATE
        ${hasDateFilter ? sql`AND date >= ${startDate}::date AND date <= ${endDate}::date` : sql``}
      GROUP BY date
    ),
    ${returnsEffectiveCte(
      sql,
      storeId,
      sql`AND r.date < CURRENT_DATE ${hasDateFilter ? sql`AND r.date >= ${startDate}::date AND r.date <= ${endDate}::date` : sql``}`
    )},
    daily_returns AS (
      SELECT 
        re.date,
        COUNT(*) as return_count,
        -SUM(re.return_value) as return_total
      FROM returns_effective re
      WHERE UPPER(TRIM(COALESCE(re.loai, ''))) = 'FBA'
      GROUP BY re.date
    ),
    all_dates AS (
      SELECT date FROM daily_orders
      UNION
      SELECT date FROM daily_ads
      UNION
      SELECT date FROM daily_returns
    )
    SELECT 
      d.date,
      to_char(d.date, 'YYYY-MM-DD') as date_str,
      COALESCE(o.total_rev, 0)::numeric as revenue,
      COALESCE(o.total_qty, 0)::numeric as quantity,
      COALESCE(o.order_count, 0)::numeric as orders,
      COALESCE(a.total_spend, 0)::numeric as ads_fee,
      COALESCE(o.total_basecost, 0)::numeric as basecost,
      COALESCE(o.total_amz_fee, 0)::numeric as amazon_fee,
      COALESCE(o.total_order_tax, 0)::numeric as order_tax,
      COALESCE(o.total_promo, 0)::numeric as promotion,
      COALESCE(r.return_total, 0)::numeric as return_cost,
      COALESCE(a.total_ad_sales, 0)::numeric as revenue_ads,
      COALESCE(a.total_ad_orders, 0)::numeric as quantity_ads,
      COALESCE(a.total_clicks, 0)::numeric as clicks
    FROM all_dates d
    LEFT JOIN daily_orders o ON o.date = d.date
    LEFT JOIN daily_ads a ON a.date = d.date
    LEFT JOIN daily_returns r ON r.date = d.date
    ORDER BY d.date DESC
  `;

  const [storeRows, rows] = await Promise.all([storeRowsPromise, rowsPromise]);
  const serviceRate = storeRows[0]?.service_rate != null 
    ? Number(storeRows[0].service_rate) 
    : (STORE_SERVICE_RATES[storeId] ?? 0.8572);
  const dailyServiceCost = (20000 * serviceRate) / 184;

  // Compute metrics for each day
  const items: FbaDailyItem[] = rows.map((r) => {
    const dateStr = String(r.date_str || (r.date instanceof Date ? r.date.toISOString().slice(0, 10) : String(r.date)));
    const revenue = Number(r.revenue || 0);
    const quantity = Number(r.quantity || 0);
    const orders = Number(r.orders || 0);
    const adsFee = Number(r.ads_fee || 0);
    const basecost = Number(r.basecost || 0);
    const amazonFee = Number(r.amazon_fee || 0);
    const orderTax = Number(r.order_tax || 0);
    const promotion = Number(r.promotion || 0);
    const returnCost = Number(r.return_cost || 0);
    const revenueAds = Number(r.revenue_ads || 0);
    const quantityAds = Number(r.quantity_ads || 0);
    const clicks = Number(r.clicks || 0);

    // Khớp workbook: 1% doanh thu + 10% referral fee + 10% Ads Fee.
    const thue = orderTax + (0.10 * adsFee);

    // Profit = Revenue - Ads Fee - Basecost - Amazon Fee - Thuế - Promotion - Return
    const profit = revenue - adsFee - basecost - amazonFee - thue - promotion - returnCost;
    const netProfit = profit - dailyServiceCost;

    // Balance = Revenue - Amazon Fee - Ads Fee - Return Cost
    const balance = revenue - amazonFee - adsFee - returnCost;

    // Ratios
    const roi = basecost > 0 ? profit / basecost : 0;
    const tacos = revenue > 0 ? adsFee / revenue : 0;
    const acos = revenueAds > 0 ? adsFee / revenueAds : 0;
    const margin = revenue > 0 ? profit / revenue : 0;
    const marginPreAds = revenue > 0 ? (revenue - basecost - amazonFee) / revenue : 0;
    const profitPerItem = quantity > 0 ? profit / quantity : 0;

    const weekNum = getExcelWeekNum(dateStr);
    const dObj = new Date(dateStr + "T00:00:00Z");
    const monthStr = `THÁNG ${dObj.getUTCMonth() + 1}`;

    return {
      id: dateStr,
      date: dateStr,
      week: `T${weekNum}`,
      month: monthStr,
      revenue,
      quantity,
      orders,
      ads_fee: adsFee,
      basecost,
      amazon_fee: amazonFee,
      thue,
      promotion,
      return_cost: returnCost,
      profit,
      net_profit: netProfit,
      balance,
      roi,
      tacos,
      acos,
      margin,
      margin_pre_ads: marginPreAds,
      profit_per_item: profitPerItem,
      revenue_ads: revenueAds,
      quantity_ads: quantityAds,
      clicks,
    };
  });

  // Filter by search if provided
  let filtered = items;
  if (search) {
    const q = search.toLowerCase();
    filtered = filtered.filter(
      (item) =>
        item.date.includes(q) ||
        item.week.toLowerCase().includes(q) ||
        item.month.toLowerCase().includes(q)
    );
  }

  // Sort
  filtered.sort((a, b) => {
    let aVal: number | string = a[sortField as keyof FbaDailyItem] as number | string;
    let bVal: number | string = b[sortField as keyof FbaDailyItem] as number | string;

    if (aVal == null) aVal = "";
    if (bVal == null) bVal = "";

    if (typeof aVal === "string" && typeof bVal === "string") {
      return sortDirection === "asc"
        ? aVal.localeCompare(bVal)
        : bVal.localeCompare(aVal);
    }

    const diff = (Number(aVal) || 0) - (Number(bVal) || 0);
    return sortDirection === "asc" ? diff : -diff;
  });

  // Calculate overall stats
  let totalRevenue = 0;
  let totalQuantity = 0;
  let totalAdsFee = 0;
  let totalBasecost = 0;
  let totalAmazonFee = 0;
  let totalThue = 0;
  let totalPromotion = 0;
  let totalReturnCost = 0;
  let totalProfit = 0;
  let totalNetProfit = 0;
  let totalBalance = 0;
  let totalRevenueAds = 0;
  let totalClicks = 0;

  for (const item of filtered) {
    totalRevenue += item.revenue;
    totalQuantity += item.quantity;
    totalAdsFee += item.ads_fee;
    totalBasecost += item.basecost;
    totalAmazonFee += item.amazon_fee;
    totalThue += item.thue;
    totalPromotion += item.promotion;
    totalReturnCost += item.return_cost;
    totalProfit += item.profit;
    totalNetProfit += item.net_profit;
    totalBalance += item.balance;
    totalRevenueAds += item.revenue_ads;
    totalClicks += item.clicks;
  }

  const avgRoi = totalBasecost > 0 ? totalProfit / totalBasecost : 0;
  const avgTacos = totalRevenue > 0 ? totalAdsFee / totalRevenue : 0;
  const avgAcos = totalRevenueAds > 0 ? totalAdsFee / totalRevenueAds : 0;
  const avgMargin = totalRevenue > 0 ? totalProfit / totalRevenue : 0;

  const stats: FbaDailyStats = {
    totalDays: filtered.length,
    totalRevenue,
    totalQuantity,
    totalAdsFee,
    totalBasecost,
    totalAmazonFee,
    totalThue,
    totalPromotion,
    totalReturnCost,
    totalProfit,
    totalNetProfit,
    totalBalance,
    totalRevenueAds,
    totalClicks,
    avgRoi,
    avgTacos,
    avgAcos,
    avgMargin,
  };

  // Pagination
  const total = filtered.length;
  const startIndex = (page - 1) * limit;
  const paginatedItems = filtered.slice(startIndex, startIndex + limit);

  return {
    items: paginatedItems,
    total,
    stats,
  };
}

/** Số cùng ngày năm trước của một ngày (khối "SO SÁNH NĂM …" bên phải tab FBA của file kế toán). */
export interface FbaDailyLastYear {
  revenue: number;
  quantity: number;
  ads_fee: number;
  profit: number;
}

/** File kế toán chỉ tính cột Thuế từ năm 2026 (tab "FBA 2025" để trống Thuế) → Profit năm trước 2026 không trừ Thuế. */
const THUE_FROM_YEAR = 2026;

const shiftYear = (date: string, delta: number) => `${Number(date.slice(0, 4)) + delta}${date.slice(4)}`;
const isValidDate = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === date;
};

/**
 * Số cùng ngày dương lịch năm trước (1/1/2026 ↔ 1/1/2025), khóa theo ngày của năm hiện tại.
 * Dùng truy vấn theo ngày của cùng kênh để giữ công thức Revenue / Quantity / Ads / Profit;
 * ngày 29/2 không có cặp thì bỏ.
 */
/** Khoảng tối đa được bù đủ ngày (1 năm nhuận + dư) — "All" (không chọn ngày) thì không bù. */
const FILL_MAX_DAYS = 400;

/**
 * Bù các ngày chưa có số trong [startDate, endDate] (ngày tương lai, ngày chưa crawl) thành dòng trống `no_data`,
 * để bảng theo ngày hiện đủ cả tháng / cả năm và vẫn xem được số cùng ngày năm trước. Giữ chiều sắp xếp theo ngày.
 */
export function fillDailyGaps<T extends FbaDailyItem>(
  items: T[],
  startDate: string | undefined,
  endDate: string | undefined,
  direction: "asc" | "desc",
): (T & { no_data?: boolean })[] {
  if (!startDate || !endDate || !isValidDate(startDate) || !isValidDate(endDate) || startDate > endDate) return items;
  const days = Math.round((Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 86_400_000) + 1;
  if (days > FILL_MAX_DAYS) return items;
  const byDate = new Map(items.map((i) => [i.date, i]));
  const out: (T & { no_data?: boolean })[] = [];
  for (let t = Date.parse(`${startDate}T00:00:00Z`), i = 0; i < days; i++, t += 86_400_000) {
    const date = new Date(t).toISOString().slice(0, 10);
    const found = byDate.get(date);
    if (found) {
      out.push(found);
      continue;
    }
    out.push({
      id: date,
      date,
      week: `T${getExcelWeekNum(date)}`,
      month: `THÁNG ${Number(date.slice(5, 7))}`,
      revenue: 0, quantity: 0, orders: 0, ads_fee: 0, basecost: 0, amazon_fee: 0, thue: 0, promotion: 0,
      return_cost: 0, profit: 0, net_profit: 0, balance: 0, roi: 0, tacos: 0, acos: 0, margin: 0,
      margin_pre_ads: 0, profit_per_item: 0, revenue_ads: 0, quantity_ads: 0, clicks: 0,
      no_data: true,
    } as T & { no_data: true });
  }
  return direction === "desc" ? out.reverse() : out;
}

export async function listDailyLastYear(
  storeId: string,
  startDate: string,
  endDate: string,
  list: typeof listFbaDaily | typeof import("./fbm-financials-db").listFbmDaily = listFbaDaily,
): Promise<Map<string, FbaDailyLastYear>> {
  const out = new Map<string, FbaDailyLastYear>();
  if (!isValidDate(startDate) || !isValidDate(endDate)) return out;
  // 29/2 → 28/2 (đầu) / 1/3 (cuối) để khoảng năm trước luôn hợp lệ
  const lyStartRaw = shiftYear(startDate, -1);
  const lyEndRaw = shiftYear(endDate, -1);
  const lyStart = isValidDate(lyStartRaw) ? lyStartRaw : lyStartRaw.replace(/-02-29$/, "-02-28");
  const lyEnd = isValidDate(lyEndRaw) ? lyEndRaw : lyEndRaw.replace(/-02-29$/, "-03-01");
  const { items } = await list(storeId, {
    startDate: lyStart,
    endDate: lyEnd,
    sortField: "date",
    sortDirection: "asc",
    limit: 100_000,
  });
  for (const it of items) {
    const date = shiftYear(it.date, 1);
    if (date < startDate || date > endDate || !isValidDate(date)) continue;
    const noThue = list === listFbaDaily && Number(it.date.slice(0, 4)) < THUE_FROM_YEAR;
    out.set(date, {
      revenue: it.revenue,
      quantity: it.quantity,
      ads_fee: it.ads_fee,
      profit: noThue ? it.profit + it.thue : it.profit,
    });
  }
  return out;
}
