import "server-only";

import { getDatabaseClient } from "@/lib/db";
import { getCachedOrFetch } from "@/lib/redis";
import { getLatestAvailableAccountingDate } from "@/lib/accounting/accounting-db";
import { listFbmSkuFixed } from "@/lib/accounting/fbm-financials-db";
import { listSkuWin, type SkuWinItem } from "@/lib/accounting/sku-win-db";
import { daysUntilStockout, seasonFactor, STOCKOUT_HISTORY_DAYS } from "@/lib/accounting/stockout-forecast";
import { storageCost } from "@/lib/accounting/storage-fee-plan";
import { ASIN_PATTERN } from "@/lib/accounting/ads-portfolio-sku";
import type { SkuChatScope } from "./sku-ai-chat-data";
import { loadSkuChannels } from "./sku-channels";
import { getAccountingStoreForPpcStore, getSkuEconomicsList } from "./sku-architecture-service";
import { calculateBreakEvenAcos, calculateMaxBid, calculateProfitBeforeAds } from "./sku-architecture-types";
import { salesPace } from "./sku-campaign-judge";
import { getKeywordVolumes, looseKeyword, normalizeKeyword } from "./search-volume";
import {
  accountingBreakEvenAcos,
  classifyKeyword,
  funnelOf,
  groupKey,
  median,
  peerBenchmark,
  profitBridge,
  round,
  simulateScenario,
  unitEconomicsOf,
  type KeywordGroup,
  type PeriodPnl,
  type ScenarioInput,
} from "./sku-insight-calc";

/** Dữ liệu cho các tool phân tích sâu của AI cố vấn SKU. Dùng lại hàm của màn hình để số khớp với web. */

export type SkuChannel = "FBA" | "FBM";

const PEER_WINDOW_DAYS = 30;
const STORE_CACHE_SECONDS = 10 * 60;
/** Dùng khi Bảng mã chưa điền % referral (mức phổ biến của Amazon). */
const DEFAULT_REFERRAL_PCT = 0.15;

export function shiftDate(date: string, deltaDays: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + deltaDays * 86_400_000).toISOString().slice(0, 10);
}

/** Store kế toán + kênh của SKU. SKU không có trong Bảng mã nào thì coi là FBA như màn hình. */
export async function resolveAccountingContext(ctx: SkuChatScope) {
  const store = await getAccountingStoreForPpcStore(ctx.storeId);
  if (!store) return null;
  const channels = await loadSkuChannels(ctx.storeId);
  const listed = channels.get(ctx.sku);
  return { storeId: store.accountingStoreId, channel: (listed || "FBA") as SkuChannel, inMaster: Boolean(listed), channels };
}

// ---------------- Lãi theo kỳ ----------------

const listFor = (channel: SkuChannel) => (channel === "FBM" ? listFbmSkuFixed : listSkuWin);

/** Cộng các dòng của cùng SKU (FBM tách theo ASIN) thành số của một kỳ. */
export function toPnl(items: SkuWinItem[], channel: SkuChannel): PeriodPnl {
  const sum = (pick: (i: SkuWinItem) => number) => items.reduce((total, i) => total + (Number(pick(i)) || 0), 0);
  const revenue = sum((i) => i.revenue);
  const adsSpend = sum((i) => i.ads_fee);
  const amazonFee = sum((i) => i.amazon_fee);
  const tax = sum((i) => i.thue);
  return {
    revenue, adsSpend, amazonFee, tax,
    units: sum((i) => i.quantity),
    adsSales: sum((i) => i.revenue_ads),
    baseCost: sum((i) => i.basecost),
    promotion: sum((i) => i.promotion),
    returnCost: sum((i) => i.return_cost),
    returns: sum((i) => i.return_count),
    profit: sum((i) => i.profit),
    // FBA cố định 10%; FBM mỗi store một mức nên suy lại từ công thức thuế của bảng FBM.
    adsTaxRate: channel === "FBA" ? 0.1 : adsSpend > 0 ? Math.max(0, (tax - 0.1 * amazonFee - 0.01 * revenue) / adsSpend) : 0.1,
    referralPct: items.find((i) => i.referral_fee_pct > 0)?.referral_fee_pct || DEFAULT_REFERRAL_PCT,
  };
}

export async function loadSkuPeriod(accountingStoreId: string, channel: SkuChannel, sku: string, startDate: string, endDate: string) {
  const result = await listFor(channel)(accountingStoreId, { status: "all", search: sku, startDate, endDate, limit: 1000 });
  const items = result.items.filter((i) => i.sku.trim().toUpperCase() === sku);
  return items.length ? { items, pnl: toPnl(items, channel) } : null;
}

/** Số thiếu làm lãi hiện cao hơn thực tế — phải nói ra thay vì để AI khen lãi. */
export function costWarnings(pnl: PeriodPnl): string[] {
  if (pnl.units <= 0) return [];
  return [
    ...(pnl.baseCost <= 0 ? ["Kế toán chưa có giá vốn của SKU trong kỳ này, lãi đang cao hơn thực tế."] : []),
    ...(pnl.amazonFee <= 0 ? ["Kế toán chưa có phí Amazon của SKU trong kỳ này, lãi đang cao hơn thực tế."] : []),
  ];
}

export async function analyzeProfit(ctx: SkuChatScope, days: number) {
  const acc = await resolveAccountingContext(ctx);
  if (!acc) return { hasData: false, message: "Store này chưa nối với Kế toán." };
  const endDate = await getLatestAvailableAccountingDate(acc.storeId);
  const startDate = shiftDate(endDate, 1 - days);
  const prevEnd = shiftDate(startDate, -1);
  const prevStart = shiftDate(prevEnd, 1 - days);
  const [current, previous] = await Promise.all([
    loadSkuPeriod(acc.storeId, acc.channel, ctx.sku, startDate, endDate),
    loadSkuPeriod(acc.storeId, acc.channel, ctx.sku, prevStart, prevEnd),
  ]);
  if (!current) return { hasData: false, message: `SKU chưa có trong Bảng mã ${acc.channel} của Kế toán.` };
  const view = (p: PeriodPnl) => ({
    revenue: round(p.revenue), units: p.units, baseCost: round(p.baseCost), amazonFee: round(p.amazonFee), tax: round(p.tax),
    promotion: round(p.promotion), returnCost: round(p.returnCost), returns: p.returns, adsSpend: round(p.adsSpend), profit: round(p.profit),
    perUnit: unitEconomicsOf(p),
  });
  return {
    hasData: true,
    channel: acc.channel,
    period: { current: `${startDate} → ${endDate}`, previous: `${prevStart} → ${prevEnd}`, days },
    current: view(current.pnl),
    previous: previous ? view(previous.pnl) : null,
    whyProfitChanged: previous ? profitBridge(current.pnl, previous.pnl) : null,
    warnings: costWarnings(current.pnl),
    note: "Lãi chưa trừ phí lưu kho và phí dịch vụ chung của store.",
  };
}

// ---------------- Thử kịch bản ----------------

export async function runScenario(ctx: SkuChatScope, input: ScenarioInput) {
  const acc = await resolveAccountingContext(ctx);
  if (!acc) return { hasData: false, message: "Store này chưa nối với Kế toán." };
  const endDate = await getLatestAvailableAccountingDate(acc.storeId);
  const startDate = shiftDate(endDate, -29);
  const [period, economicsList] = await Promise.all([
    loadSkuPeriod(acc.storeId, acc.channel, ctx.sku, startDate, endDate),
    getSkuEconomicsList(ctx.storeId, 30),
  ]);
  const result = period ? simulateScenario(period.pnl, input) : null;
  if (!period || !result) return { hasData: false, message: "Không thử được: SKU không bán được cái nào trong 30 ngày gần nhất, hoặc mức giảm giá lớn hơn giá bán." };

  // Hòa vốn / Max Bid theo đúng công thức của màn PPC, chỉ khi SKU đủ giá + chi phí.
  const e = economicsList.find((row) => row.sku.toUpperCase() === ctx.sku);
  const usable = e && !e.missingCostFields?.length && e.sellingPrice + (input.priceChange ?? 0) > 0 && e.profitBeforeAds > 0;
  const bidLimits = usable
    ? (() => {
      const price = e.sellingPrice + (input.priceChange ?? 0);
      const fee = e.amazonFee + (price - e.sellingPrice) * period.pnl.referralPct;
      const cost = input.newBaseCost && input.newBaseCost > 0 ? input.newBaseCost : e.baseCost;
      // Cộng phần chênh vào số đang hiển thị để kịch bản "không đổi gì" trả đúng số trên màn hình.
      const profitBeforeAds = round(e.profitBeforeAds
        + calculateProfitBeforeAds(price, fee, cost, e.taxRate)
        - calculateProfitBeforeAds(e.sellingPrice, e.amazonFee, e.baseCost, e.taxRate));
      return {
        breakEvenAcosPct: { before: e.breakEvenAcos, after: calculateBreakEvenAcos(profitBeforeAds, price) },
        // Max Bid nhập tay không tự đổi theo giá.
        maxBid: { before: e.maxBid, after: e.maxBidOverride ? e.maxBid : calculateMaxBid(e.cr, profitBeforeAds) },
      };
    })()
    : null;
  return {
    hasData: true,
    basePeriod: `${startDate} → ${endDate}`,
    input,
    ...result,
    bidLimits,
    warnings: [
      ...costWarnings(period.pnl),
      ...(result.lowData ? ["SKU bán quá ít trong 30 ngày, kết quả chỉ để tham khảo."] : []),
    ],
    assumption: "Chỉ đổi đúng các số đã nhập, không đoán khách mua nhiều hay ít đi. Phần bán từ ads ước theo tỷ trọng doanh thu ads.",
  };
}

/** Vài kịch bản hay hỏi nhất, tính sẵn trên 30 ngày để AI luôn có số thật khi nói về giá và CPC. */
export async function loadStandardScenarios(ctx: SkuChatScope) {
  const acc = await resolveAccountingContext(ctx);
  if (!acc) return null;
  const endDate = await getLatestAvailableAccountingDate(acc.storeId);
  const startDate = shiftDate(endDate, -29);
  const period = await loadSkuPeriod(acc.storeId, acc.channel, ctx.sku, startDate, endDate);
  if (!period || costWarnings(period.pnl).length) return null;
  const inputs: Array<{ label: string; input: ScenarioInput }> = [
    { label: "Tăng giá $1", input: { priceChange: 1 } },
    { label: "Tăng giá $2", input: { priceChange: 2 } },
    { label: "Giảm giá $1", input: { priceChange: -1 } },
    { label: "CPC giảm 15%, đơn giữ nguyên", input: { cpcChangePct: -15 } },
  ];
  const items = inputs.flatMap(({ label, input }) => {
    const r = simulateScenario(period.pnl, input);
    return r && !r.lowData ? [{ label, profitChange30d: r.profitChange, maxUnitDropPct: r.maxUnitDropPct }] : [];
  });
  return items.length
    ? { period: `${startDate} → ${endDate}`, profit30d: round(period.pnl.profit), units30d: period.pnl.units, items, assumption: "Giả định số bán không đổi." }
    : null;
}

// ---------------- So với SKU cùng phôi / ngách ----------------

type StoreItem = {
  sku: string; productType: string; niche: string; status: string | null;
  revenue: number; units: number; adsSpend: number; profit: number;
};

async function loadStoreItems(accountingStoreId: string, channel: SkuChannel, startDate: string, endDate: string): Promise<StoreItem[]> {
  return getCachedOrFetch(`ppc:sku-insight:store:${accountingStoreId}:${channel}:${startDate}:${endDate}`, STORE_CACHE_SECONDS, async () => {
    const result = await listFor(channel)(accountingStoreId, { status: "all", startDate, endDate, limit: 100_000, includeAllTime: false });
    const bySku = new Map<string, StoreItem>();
    for (const i of result.items) {
      if (!i.quantity && !i.ads_fee && !i.revenue) continue;
      const key = i.sku.trim().toUpperCase();
      const row = bySku.get(key) ?? {
        sku: key, productType: i.product_type || "", niche: i.niche || "", status: i.status, revenue: 0, units: 0, adsSpend: 0, profit: 0,
      };
      row.revenue += i.revenue;
      row.units += i.quantity;
      row.adsSpend += i.ads_fee;
      row.profit += i.profit;
      bySku.set(key, row);
    }
    return [...bySku.values()];
  });
}

export async function comparePeers(ctx: SkuChatScope, groupBy: "productType" | "niche", limit = 5) {
  const acc = await resolveAccountingContext(ctx);
  if (!acc) return { hasData: false as const, message: "Store này chưa nối với Kế toán." };
  const endDate = await getLatestAvailableAccountingDate(acc.storeId);
  const startDate = shiftDate(endDate, 1 - PEER_WINDOW_DAYS);
  const sql = await getDatabaseClient();
  const table = sql(acc.channel === "FBM" ? "accounting_sku_master_fbm" : "accounting_sku_master");
  const [items, economicsList, master] = await Promise.all([
    loadStoreItems(acc.storeId, acc.channel, startDate, endDate),
    getSkuEconomicsList(ctx.storeId, PEER_WINDOW_DAYS),
    sql<Array<{ product_type: string | null; niche: string | null }>>`
      SELECT product_type, niche FROM ${table}
      WHERE store_id = ${acc.storeId} AND UPPER(TRIM(sku)) = ${ctx.sku} AND deleted_at IS NULL LIMIT 1
    `,
  ]);
  const own = economicsList.find((e) => e.sku.toUpperCase() === ctx.sku);
  const ownGroup = groupKey(groupBy === "niche" ? master[0]?.niche ?? own?.niche : master[0]?.product_type ?? own?.accountingProductType);
  const groupLabel = groupBy === "niche" ? "ngách" : "phôi";
  if (!ownGroup) return { hasData: false as const, message: `Bảng mã chưa điền ${groupLabel} của SKU nên không có nhóm để so.` };

  const economics = new Map(economicsList.map((e) => [e.sku.toUpperCase(), e]));
  const funnel = (sku: string) => {
    const e = economics.get(sku);
    return e ? funnelOf({
      impressions: Number(e.impressions || 0), clicks: Number(e.clicks || 0), orders: Number(e.orders || 0),
      spend: Number(e.spend || 0), price: e.sellingPrice,
    }) : null;
  };
  const inGroup = (productType: string | null | undefined, niche: string | null | undefined) =>
    groupKey(groupBy === "niche" ? niche : productType) === ownGroup;
  const ppcPeers = economicsList
    .filter((e) => e.sku.toUpperCase() !== ctx.sku && inGroup(e.accountingProductType, e.niche))
    .filter((e) => (acc.channels.get(e.sku) || "FBA") === acc.channel)
    .flatMap((e) => funnel(e.sku.toUpperCase()) ?? []);
  const group = items.filter((i) => inGroup(i.productType, i.niche));
  const selling = group.filter((i) => i.units > 0 && i.sku !== ctx.sku);
  const ownItem = group.find((i) => i.sku === ctx.sku);
  const profits = group.map((i) => i.profit).sort((a, b) => b - a);
  const mid = (pick: (i: StoreItem) => number | null) => {
    const value = median(selling.map(pick));
    return value === null ? null : round(value);
  };
  const view = (i: StoreItem) => ({
    sku: i.sku, productType: i.productType || null, niche: groupKey(i.niche) || null, status: i.status, units: i.units,
    revenue: round(i.revenue), profit: round(i.profit), price: i.units > 0 ? round(i.revenue / i.units) : null,
    tacosPct: i.revenue > 0 ? round((i.adsSpend / i.revenue) * 100, 1) : null, ppc: funnel(i.sku),
  });
  return {
    hasData: true as const,
    comparedBy: groupLabel,
    group: ownGroup,
    period: `${startDate} → ${endDate}`,
    thisSku: { ...(ownItem ? view(ownItem) : { sku: ctx.sku, units: 0 }), ppc: funnel(ctx.sku), profitRank: ownItem ? `${profits.indexOf(ownItem.profit) + 1}/${profits.length}` : null },
    /** null = chưa đủ 3 SKU có từ 30 click để so. */
    ppcBenchmark: peerBenchmark(ppcPeers),
    sellingPeers: selling.length,
    accountingMedian: selling.length >= 3 ? {
      profitPerUnit: mid((i) => i.profit / i.units),
      price: mid((i) => i.revenue / i.units),
      tacosPct: mid((i) => (i.revenue > 0 ? (i.adsSpend / i.revenue) * 100 : null)),
    } : null,
    topPeers: [...selling].sort((a, b) => b.profit - a.profit).slice(0, limit).map(view),
  };
}

// ---------------- Từ khóa ----------------

export async function findKeywordOpportunities(ctx: SkuChatScope, limit = 10) {
  const sql = await getDatabaseClient();
  const economics = (await getSkuEconomicsList(ctx.storeId, 30)).find((e) => e.sku.toUpperCase() === ctx.sku);
  const asin = (economics?.asin || "").trim().toUpperCase();
  const [termRows, rankRows] = await Promise.all([
    sql<Array<{ term: string; clicks: number; orders: number; spend: number; sales: number; latest: string }>>`
      WITH last AS (
        SELECT MAX(report_end_date) AS d FROM ppc_search_terms
        WHERE store_id = ${ctx.storeId} AND UPPER(sku) = ${ctx.sku} AND report_granularity = 'DAILY'
      )
      SELECT LOWER(TRIM(customer_search_term)) AS term, SUM(clicks)::float AS clicks, SUM(orders)::float AS orders,
             SUM(spend)::float AS spend, SUM(sales)::float AS sales, (SELECT d FROM last)::text AS latest
      FROM ppc_search_terms
      WHERE store_id = ${ctx.storeId} AND UPPER(sku) = ${ctx.sku} AND report_granularity = 'DAILY'
        AND report_end_date > (SELECT d FROM last) - 30
      GROUP BY 1
    `,
    ASIN_PATTERN.test(asin)
      ? sql<Array<{ keyword: string; organic_rank: number | null; sponsored_rank: number | null; search_volume: number | null; fetched: string }>>`
          SELECT keyword_norm AS keyword, organic_rank, sponsored_rank, search_volume, fetched_at::date::text AS fetched
          FROM ppc_asin_keyword_rankings
          WHERE marketplace = 'US' AND asin = ${asin}
          ORDER BY search_volume DESC NULLS LAST LIMIT 500
        `
      : Promise.resolve([]),
  ]);
  if (!termRows.length && !rankRows.length) {
    return { hasData: false, message: "SKU chưa có search term report và chưa tra hạng từ khóa Helium 10." };
  }
  // Màn PPC thiếu chi phí (thường là SKU FBM): lấy ACOS hòa vốn từ số kế toán để vẫn biết từ nào có lãi.
  let breakEvenAcosPct = economics?.breakEvenAcos || null;
  if (!breakEvenAcosPct) {
    const acc = await resolveAccountingContext(ctx);
    if (acc) {
      const endDate = await getLatestAvailableAccountingDate(acc.storeId);
      const period = await loadSkuPeriod(acc.storeId, acc.channel, ctx.sku, shiftDate(endDate, -29), endDate);
      breakEvenAcosPct = period ? accountingBreakEvenAcos(period.pnl) : null;
    }
  }
  // Ghép theo khóa "loose" (bỏ khác biệt dấu nháy) như các bảng PPC.
  const keyOf = (keyword: string) => looseKeyword(normalizeKeyword(keyword));
  const ranks = new Map(rankRows.map((r) => [keyOf(r.keyword), r]));
  const volumes = await getKeywordVolumes(sql, termRows.filter((t) => t.orders > 0 || t.clicks >= 5).map((t) => t.term));
  const seen = new Set<string>();
  // Search term là mã ASIN = khách xem trang sản phẩm khác, không phải từ khóa.
  const rows = termRows.filter((t) => !ASIN_PATTERN.test(t.term)).map((t) => {
    const key = keyOf(t.term);
    seen.add(key);
    const rank = ranks.get(key);
    return {
      keyword: t.term, clicks: t.clicks, orders: t.orders, spend: round(t.spend),
      acosPct: t.sales > 0 ? round((t.spend / t.sales) * 100, 1) : null,
      searchVolume: volumes.get(normalizeKeyword(t.term))?.searchVolume ?? rank?.search_volume ?? null,
      organicRank: rank?.organic_rank ?? null, sponsoredRank: rank?.sponsored_rank ?? null,
    };
  });
  // Chưa có search term report thì không biết từ nào đã có click → không gọi là "chưa khai thác".
  if (termRows.length) {
    for (const r of rankRows) {
      if (seen.has(keyOf(r.keyword))) continue;
      rows.push({
        keyword: r.keyword, clicks: 0, orders: 0, spend: 0, acosPct: null,
        searchVolume: r.search_volume, organicRank: r.organic_rank, sponsoredRank: r.sponsored_rank,
      });
    }
  }
  const groups: Record<KeywordGroup, typeof rows> = { GROW: [], TEST_LOWER_BID: [], UNTAPPED: [] };
  for (const row of rows) {
    const group = classifyKeyword(row, breakEvenAcosPct);
    if (group) groups[group].push(row);
  }
  return {
    hasData: true,
    asin: asin || null,
    searchTermsAsOf: termRows[0]?.latest ?? null,
    rankAsOf: rankRows.reduce<string | null>((max, r) => (!max || r.fetched > max ? r.fetched : max), null),
    rankedKeywords: rankRows.length,
    /** null = thiếu chi phí nên không xếp được nhóm grow. */
    breakEvenAcosPct,
    grow: groups.GROW.sort((a, b) => b.orders - a.orders).slice(0, limit),
    testLowerBid: groups.TEST_LOWER_BID.sort((a, b) => b.spend - a.spend).slice(0, limit),
    untapped: groups.UNTAPPED.sort((a, b) => (b.searchVolume ?? 0) - (a.searchVolume ?? 0)).slice(0, limit),
    note: rankRows.length
      ? "Hạng là lần tra Helium 10 gần nhất, không có lịch sử nên không biết đang lên hay xuống. Từ khóa chưa lọc theo chủ đề: bỏ từ không đúng sản phẩm."
      : "Chưa tra hạng từ khóa Helium 10 cho ASIN này, chỉ có số từ search term report.",
  };
}

// ---------------- Tồn kho + mùa vụ ----------------

const AGE_COLUMNS = [["age_0_90", 90], ["age_91_180", 180], ["age_181_270", 270], ["age_271_365", 365], ["age_366_455", 455], ["age_456_plus", 456]] as const;
const HOLD_DAYS = 90;
/** Số bán cũ hơn số tồn quá mức này thì tốc độ bán không còn đúng. */
const STALE_SALES_DAYS = 3;

export async function loadStockAndSeason(ctx: SkuChatScope) {
  const acc = await resolveAccountingContext(ctx);
  if (!acc) return null;
  const sql = await getDatabaseClient();
  const salesEnd = await getLatestAvailableAccountingDate(acc.storeId);
  const historyStart = shiftDate(salesEnd, 1 - STOCKOUT_HISTORY_DAYS);
  const [sales, stock, inbound] = await Promise.all([
    sql<Array<{ date: string; age: number; units: number }>>`
      SELECT date::text AS date, (${salesEnd}::date - date::date)::int AS age, SUM(COALESCE(quantity, 1))::float AS units
      FROM accounting_orders
      WHERE store_id = ${acc.storeId} AND UPPER(TRIM(sku)) = ${ctx.sku}
        AND fulfillment_channel = ${acc.channel === "FBM" ? "Merchant" : "Amazon"}
        AND date BETWEEN ${historyStart}::date AND ${salesEnd}::date
        AND LOWER(COALESCE(order_status, '')) NOT IN ('cancelled', 'canceled')
      GROUP BY 1, 2 ORDER BY 1
    `,
    acc.channel === "FBM" ? Promise.resolve([]) : sql<Array<Record<(typeof AGE_COLUMNS)[number][0], number | null> & {
      source: string; available: number; inbound: number; reserved: number; as_of: string; item_volume: number | null; storage_fee: number | null; aged_fee: number | null;
    }>>`
      SELECT source, SUM(available)::float AS available, SUM(inbound)::float AS inbound, SUM(reserved)::float AS reserved,
             snapshot_date::text AS as_of, MAX(item_volume)::float AS item_volume,
             SUM(estimated_storage_cost)::float AS storage_fee, SUM(estimated_ais_cost)::float AS aged_fee,
             SUM(age_0_90)::float AS age_0_90, SUM(age_91_180)::float AS age_91_180, SUM(age_181_270)::float AS age_181_270,
             SUM(age_271_365)::float AS age_271_365, SUM(age_366_455)::float AS age_366_455, SUM(age_456_plus)::float AS age_456_plus
      FROM accounting_live_inventory_daily d
      WHERE store_id = ${acc.storeId} AND UPPER(TRIM(sku)) = ${ctx.sku}
        AND snapshot_date = (
          SELECT MAX(l.snapshot_date) FROM accounting_live_inventory_daily l WHERE l.store_id = d.store_id AND l.source = d.source
        )
      GROUP BY source, snapshot_date
    `,
    acc.channel === "FBM" ? Promise.resolve([]) : sql<Array<{ pending: number; next_arrival: string | null }>>`
      SELECT COALESCE(SUM(quantity - COALESCE(amazon_received, 0)), 0)::float AS pending, -- ngay_den là cột chữ: chỉ nhận dạng YYYY-MM-DD và ngày chưa qua
             MIN(LEFT(ngay_den, 10)) FILTER (WHERE ngay_den ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' AND LEFT(ngay_den, 10) >= CURRENT_DATE::text) AS next_arrival
      FROM accounting_inbound_shipments
      WHERE store_id = ${acc.storeId} AND UPPER(TRIM(sku)) = ${ctx.sku} AND (amazon_received IS NULL OR amazon_received < quantity)
    `,
  ]);
  const byAge = new Map(sales.map((s) => [s.age, s.units]));
  const byMonth = new Map<string, number>();
  for (const s of sales) byMonth.set(s.date.slice(0, 7), (byMonth.get(s.date.slice(0, 7)) ?? 0) + s.units);
  // Ghi rõ ngày từng chặng: chặng tính từ ngày có đơn mới nhất, có thể cũ hơn hôm nay nhiều tuần.
  const season = [0, 1, 2].map((step) => ({
    from: shiftDate(salesEnd, step * 30 + 1),
    to: shiftDate(salesEnd, (step + 1) * 30),
    timesRecent30Days: round(seasonFactor(byAge, step)),
  }));
  const base = {
    channel: acc.channel,
    salesAsOf: salesEnd,
    unitsLast14Days: sales.filter((s) => s.age < 14).reduce((sum, s) => sum + s.units, 0),
    /** Tốc độ bán (cái/ngày) tính tới salesAsOf. */
    pace: salesPace(byAge),
    unitsByMonth: Object.fromEntries(byMonth),
    /** Sức bán so với 30 ngày trước salesAsOf (1 = như cũ, tối đa 4), theo cùng thời điểm năm trước; đủ 30 cái mới tính. */
    seasonForecast: season,
    seasonKnown: season.some((s) => s.timesRecent30Days !== 1),
  };
  const fba = stock.find((s) => s.source === "FBA");
  if (acc.channel === "FBM") return { ...base, stock: null, stockNote: "SKU FBM, không có tồn kho FBA." };
  if (!fba) return { ...base, stock: null, stockNote: "Báo cáo tồn FBA mới nhất không có SKU này." };

  const soldAfter = sales.filter((s) => s.date > fba.as_of).reduce((sum, s) => sum + s.units, 0);
  const awd = stock.find((s) => s.source === "AWD")?.available ?? 0;
  const onHand = Math.max(0, fba.available - soldAfter) + awd;
  const days = onHand > 0 ? daysUntilStockout(onHand, byAge) : 0;
  const volume = fba.item_volume;
  const aged = AGE_COLUMNS.map(([column, age]) => ({ age, units: fba[column] ?? 0 })).filter((b) => b.units > 0);
  const agedTotal = aged.reduce((sum, b) => sum + b.units, 0);
  const hold = volume && agedTotal > 0 && fba.available > 0
    ? aged.map((b) => storageCost({ units: (fba.available * b.units) / agedTotal, age: b.age, volume, start: fba.as_of, days: HOLD_DAYS }))
    : null;
  return {
    ...base,
    stock: {
      asOf: fba.as_of,
      fbaAvailable: fba.available,
      fbaReserved: fba.reserved,
      awdAvailable: awd,
      onHandEstimate: onHand,
      inboundPendingUnits: inbound[0]?.pending ?? 0,
      nextArrival: inbound[0]?.next_arrival ?? null,
      /** null = gần đây không bán; 365 = từ một năm trở lên. */
      daysOfCover: days === null ? null : days === Infinity ? 365 : days,
      over365Days: days === Infinity,
      stockoutDate: days !== null && days !== Infinity ? shiftDate(fba.as_of > salesEnd ? fba.as_of : salesEnd, days) : null,
      unitsOver180Days: aged.filter((b) => b.age > 180).reduce((sum, b) => sum + b.units, 0),
      storageFeeThisMonth: fba.storage_fee === null ? null : round(fba.storage_fee),
      agedFeeThisMonth: fba.aged_fee === null ? null : round(fba.aged_fee),
      /** Phí nếu giữ nguyên số tồn này thêm 90 ngày mà không bán được cái nào. */
      holdCost90DaysIfUnsold: hold ? round(hold.reduce((sum, h) => sum + h.storage + h.aged, 0)) : null,
    },
    stockNote: Date.parse(fba.as_of) - Date.parse(salesEnd) > STALE_SALES_DAYS * 86_400_000
      ? `Tồn ngày ${fba.as_of} nhưng số bán mới tới ${salesEnd}: số ngày còn bán chỉ là ước lượng thô.`
      : null,
  };
}

/** Lượt tìm theo tháng của vài từ khóa ra đơn nhiều nhất, để xem mùa vụ của nhu cầu (không chỉ số bán của mình). */
export async function loadKeywordSeason(ctx: SkuChatScope) {
  const sql = await getDatabaseClient();
  const rows = await sql<Array<{ keyword: string; month: string; volume: number }>>`
    WITH top AS (
      SELECT LOWER(TRIM(customer_search_term)) AS term
      FROM ppc_search_terms
      WHERE store_id = ${ctx.storeId} AND UPPER(sku) = ${ctx.sku} AND report_granularity = 'DAILY'
        AND report_end_date > (SELECT MAX(report_end_date) FROM ppc_search_terms
          WHERE store_id = ${ctx.storeId} AND UPPER(sku) = ${ctx.sku} AND report_granularity = 'DAILY') - 60
      GROUP BY 1 HAVING SUM(orders) > 0
      ORDER BY SUM(orders) DESC LIMIT 5
    )
    SELECT k.keyword_norm AS keyword, to_char(k.month, 'YYYY-MM') AS month, k.search_volume AS volume
    FROM keyword_volume_monthly k JOIN top ON top.term = k.keyword_norm
    WHERE k.marketplace = 'US' AND k.source = 'sellersprite' AND k.month >= CURRENT_DATE - INTERVAL '13 months'
    ORDER BY 1, 2
  `;
  const result: Record<string, Record<string, number>> = {};
  for (const r of rows) (result[r.keyword] ??= {})[r.month] = r.volume;
  return Object.keys(result).length ? result : null;
}

// ---------------- Đối thủ ----------------

const words = (value: string) => groupKey(value).split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
const stem = (word: string) => (word.length > 4 ? word.replace(/s$/, "") : word);

/** Đối thủ lấy từ lượt Nghiên cứu ngách đã quét gần nhất khớp ngách + phôi của SKU; không tự vào Amazon. */
export async function loadCompetitors(ctx: SkuChatScope, keyword = "", limit = 8) {
  const economics = (await getSkuEconomicsList(ctx.storeId, 30)).find((e) => e.sku.toUpperCase() === ctx.sku);
  const topic = [...new Set(words(keyword || economics?.niche || "").map(stem))];
  if (!topic.length) return { hasData: false, message: "Bảng mã chưa điền ngách của SKU. Cần một từ khóa tiếng Anh để tìm lượt quét phù hợp." };
  const sql = await getDatabaseClient();
  const runs = await sql<Array<{ id: string; seed_keyword: string; product_type: string | null; finished: string }>>`
    SELECT r.id, r.seed_keyword, w.product_type, r.finished_at::date::text AS finished
    FROM niche_research_runs r
    LEFT JOIN niche_watch_items w ON w.id = r.watch_item_id
    WHERE r.team_id = ${ctx.scope.teamId} AND r.status = 'completed' AND r.finished_at IS NOT NULL
      AND NOT (COALESCE(r.options, '{}'::jsonb) ? 'store')
      AND LOWER(r.seed_keyword || ' ' || COALESCE(w.niche, '')) ~ ALL(${topic.map((t) => `\\m${t}s?\\M`)}::text[])
    ORDER BY r.finished_at DESC LIMIT 40
  `;
  const productWords = words(economics?.accountingProductType || economics?.productType || "").map(stem);
  const sameProduct = (run: (typeof runs)[number]) => productWords.some((w) => `${run.seed_keyword} ${run.product_type ?? ""}`.toLowerCase().includes(w));
  const run = runs.find(sameProduct) ?? runs[0];
  if (!run) return { hasData: false, message: `Chưa có lượt Nghiên cứu ngách nào khớp "${topic.join(" ")}".` };
  const asin = (economics?.asin || "").toUpperCase();
  const rows = await sql<Array<{
    asin: string; title: string | null; brand: string | null; price: number | null; rating: number | null; reviews: number | null;
    sales: number | null; own_sales: boolean | null; days: number | null;
  }>>`
    SELECT asin, data->'metrics'->>'title' AS title, data->'metrics'->>'brand' AS brand,
           (data->'metrics'->>'price')::float AS price, (data->'metrics'->>'rating')::float AS rating,
           (data->'metrics'->>'reviews')::float AS reviews, (data->'metrics'->>'monthlySales')::float AS sales,
           (data->'metrics'->>'salesSource' = 'asin_child' OR data->'metrics'->>'salesLevel' = 'asin') AS own_sales, (data->'metrics'->>'availableDays')::float AS days
    FROM niche_research_items
    WHERE run_id = ${run.id} AND (data->>'offTopic') IS DISTINCT FROM 'true' AND jsonb_typeof(data->'metrics') = 'object'
      AND asin <> ${asin}
    ORDER BY monthly_sales DESC NULLS LAST LIMIT 30
  `;
  if (!rows.length) return { hasData: false, message: `Lượt quét "${run.seed_keyword}" không có số liệu đối thủ.` };
  const mid = (pick: (r: (typeof rows)[number]) => number | null) => median(rows.map(pick));
  return {
    hasData: true,
    scannedKeyword: run.seed_keyword,
    scannedAt: run.finished,
    sameProductType: sameProduct(run),
    ourPrice: economics?.sellingPrice || null,
    top30Median: { price: mid((r) => r.price), rating: mid((r) => r.rating), reviews: mid((r) => r.reviews) },
    competitors: rows.slice(0, limit).map((r) => ({
      asin: r.asin, title: r.title?.slice(0, 120) ?? null, brand: r.brand, price: r.price, rating: r.rating, reviews: r.reviews,
      estMonthlySales: r.sales, salesMayIncludeOtherVariations: !r.own_sales, listedDays: r.days,
    })),
    note: "Số bán là ước tính. Chưa có nội dung khen chê của khách, không suy đoán phần này.",
  };
}
