import "server-only";

import { getDatabaseClient, type DataScope } from "@/lib/db";
import { getCachedOrFetch } from "@/lib/redis";
import { getLatestAvailableAccountingDate } from "@/lib/accounting/accounting-db";
import { listTargetRowsForRecommendations } from "./repository";
import { groupedRecommendationsRedisKey } from "./recommendation-cache";
import {
  getGroupedRecommendations,
  getSkuEconomicsList,
} from "./sku-architecture-service";
import { SKU_CHAT_CVR_TARGET_PCT } from "./sku-ai-chat-skill";
import type { PpcRecommendation } from "./types";
import { asinSkuMapSql, portfolioContainsSkuSql, portfolioTailSql } from "@/lib/accounting/ads-portfolio-sku";
import {
  comparePeers,
  costWarnings,
  loadSkuPeriod,
  loadStandardScenarios,
  loadStockAndSeason,
  resolveAccountingContext,
  shiftDate,
} from "./sku-insight-data";
import { loadSkuCampaigns, type SkuCampaignData } from "./sku-campaign-data";
import {
  bidCapFor, campaignFamily, isOffSeason, judgeCampaign, isNewCampaign, pickVisibilityTests, visibilityBlockers, type CampaignVerdict, judgeTarget, offSeasonShare, seasonAt, suggestNewCampaigns, targetText, wasteTermAction, WAIT_DAYS_AFTER_CHANGE, type ScaleContext,
} from "./sku-campaign-judge";
import { shortRef, type AdviceIndex } from "./sku-advice-check";
import { accountingBreakEvenAcos, findBottlenecks, funnelOf, profitBridge, round, unitEconomicsOf, type PeriodPnl } from "./sku-insight-calc";

/**
 * Nguồn dữ liệu riêng của AI chat theo SKU. Chỉ dùng thư viện lõi của web
 * (Lọc SKU, SKU Economics, đề xuất Auto Bid) để số khớp với màn hình.
 */

const SNAPSHOT_TTL_SECONDS = 10 * 60;
const RECOMMENDATION_CACHE_TTL_SECONDS = 10 * 60;
const RECOMMENDATION_WINDOW_DAYS = 30;
const ACCOUNTING_PERIOD_DAYS = 14;

export interface SkuChatScope {
  scope: DataScope;
  storeId: string;
  storeName: string;
  sku: string;
}

export function pct(numerator: number, denominator: number): number | null {
  return denominator > 0 ? round((numerator / denominator) * 100, 1) : null;
}

function ratio(numerator: number, denominator: number, digits = 2): number | null {
  return denominator > 0 ? round(numerator / denominator, digits) : null;
}

function changePct(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return round(((current - previous) / Math.abs(previous)) * 100, 1);
}

/** Match type đọc từ tên campaign theo quy ước đặt tên của team. */
function campaignMatch(name: string): string {
  return name.match(/\b(Exact|Phrase|Broad|Auto)\b/i)?.[1]?.toUpperCase() || "KHÁC";
}

/** Số click tối thiểu để chấm CVR: số click cần để ra 1 đơn ở CVR mục tiêu (10% → 10 click). */
export const MIN_CLICKS_FOR_CVR = Math.round(100 / SKU_CHAT_CVR_TARGET_PCT);
/** Ngưỡng độ tin cậy: dưới 15 click là mẫu nhỏ; từ 30 click (3 lần số click cho 1 đơn) mới đủ chắc. */
const MEDIUM_CONFIDENCE_CLICKS = 15;
const HIGH_CONFIDENCE_CLICKS = 30;
const HIGH_CONFIDENCE_ORDERS = 3;
/** Search term "đốt tiền" để xem phủ định: từ 15 click, 0 đơn (không cắt mẫu quá nhỏ). */
export const MIN_CLICKS_FOR_NEGATIVE = MEDIUM_CONFIDENCE_CLICKS;

/** Tiêu chí chấm của SKU đang mở (Block A). */
export interface SkuRules {
  breakEvenAcosPct: number | null;
  maxBid: number | null;
  profitBeforeAds: number | null;
}

/**
 * Chấm theo tiêu chí của team, tách riêng "đạt" và "độ tin cậy" để AI không đánh đồng
 * "đạt" với "nên tăng bid":
 * - CVR ≥ 10% là đạt (chỉ chấm khi ≥ 10 click).
 * - ACOS < hòa vốn là đạt; có spend mà 0 sales thì ACOS không xác định (noSales), không chấm.
 * - contribution = đơn × lãi trước ads − spend (lãi sau ads ước tính).
 * - confidence: LOW (< 15 click), HIGH (≥ 30 click và ≥ 3 đơn hoặc 0 đơn), còn lại MEDIUM.
 */
export function judgeMetrics(
  m: { clicks: number; orders: number; spend: number; sales: number },
  rules: Pick<SkuRules, "breakEvenAcosPct" | "profitBeforeAds">,
) {
  const cvrPct = pct(m.orders, m.clicks);
  const noSales = m.spend > 0 && m.sales <= 0;
  const acosPct = noSales ? null : pct(m.spend, m.sales);
  const confidence = m.clicks < MEDIUM_CONFIDENCE_CLICKS
    ? "LOW"
    : m.clicks >= HIGH_CONFIDENCE_CLICKS && (m.orders >= HIGH_CONFIDENCE_ORDERS || m.orders === 0) ? "HIGH" : "MEDIUM";
  return {
    cvrPct,
    cvrOk: m.clicks >= MIN_CLICKS_FOR_CVR ? (cvrPct ?? 0) >= SKU_CHAT_CVR_TARGET_PCT : null,
    acosPct,
    acosOk: rules.breakEvenAcosPct && acosPct !== null ? acosPct < rules.breakEvenAcosPct : null,
    noSales: noSales || undefined,
    contribution: rules.profitBeforeAds != null ? round(m.orders * rules.profitBeforeAds - m.spend) : null,
    confidence,
  };
}

export async function resolveSkuChatScope(scope: DataScope, storeId: string, sku: string): Promise<SkuChatScope> {
  const sql = await getDatabaseClient();
  const rows = await sql<Array<{ id: string; name: string }>>`
    SELECT id, name FROM ppc_stores WHERE id::text = ${storeId} LIMIT 1
  `;
  if (!rows[0]) throw new Error("Không tìm thấy store của SKU.");
  return { scope, storeId: rows[0].id, storeName: rows[0].name, sku: sku.trim().toUpperCase() };
}

// ---------------- Kế toán ----------------

function periodMetrics(p: PeriodPnl) {
  return {
    revenue: round(p.revenue),
    units: p.units,
    adsSpend: round(p.adsSpend),
    adsSales: round(p.adsSales),
    profit: round(p.profit),
    profitPerUnit: p.units > 0 ? round(p.profit / p.units) : 0,
    marginPct: pct(p.profit, p.revenue) ?? 0,
    tacosPct: pct(p.adsSpend, p.revenue) ?? 0,
    acosPct: pct(p.adsSpend, p.adsSales),
    returns: p.returns,
    returnRatePct: pct(p.returns, p.units) ?? 0,
    perUnit: unitEconomicsOf(p),
  };
}

async function loadAccounting(ctx: SkuChatScope) {
  const acc = await resolveAccountingContext(ctx);
  if (!acc) return null;
  const { storeId, channel } = acc;
  const fbm = channel === "FBM";
  // Ngày dữ liệu mới nhất của chính store này (đã có cả orders và ads).
  const endDate = await getLatestAvailableAccountingDate(storeId);
  const startDate = shiftDate(endDate, -(ACCOUNTING_PERIOD_DAYS - 1));
  const prevEnd = shiftDate(startDate, -1);
  const prevStart = shiftDate(prevEnd, -(ACCOUNTING_PERIOD_DAYS - 1));

  const trendStart = shiftDate(endDate, -27);
  const sql = await getDatabaseClient();
  const [current, previous, weekly] = await Promise.all([
    loadSkuPeriod(storeId, channel, ctx.sku, startDate, endDate),
    loadSkuPeriod(storeId, channel, ctx.sku, prevStart, prevEnd),
    // Cùng điều kiện với Lọc SKU / FBM cố định: đơn không hủy của đúng kênh, ads theo portfolio của SKU.
    sql<Array<{ week: number; units: string; revenue: string; ads_spend: string; ads_sales: string }>>`
      WITH orders AS (
        SELECT ((${endDate}::date - date) / 7) AS week,
               SUM(COALESCE(quantity, 1)) AS units,
               SUM((COALESCE(item_price, 0) + ${fbm ? sql`COALESCE(shipping_price, 0)` : sql`0`}) * CASE currency WHEN 'CAD' THEN 0.738 WHEN 'MXN' THEN 0.056 WHEN 'USD' THEN 1.0 ELSE 0 END) AS revenue
        FROM accounting_orders
        WHERE store_id = ${storeId} AND UPPER(sku) = ${ctx.sku}
          AND fulfillment_channel = ${fbm ? "Merchant" : "Amazon"}
          AND (currency IN ('USD', 'CAD', 'MXN') OR amazon_order_id LIKE 'S0%')
          AND LOWER(COALESCE(order_status, '')) NOT IN ('cancelled', 'canceled')
          AND date BETWEEN ${trendStart}::date AND ${endDate}::date
        GROUP BY 1
      ),
      ads AS (
        SELECT ((${endDate}::date - date) / 7) AS week, SUM(spend) AS ads_spend, SUM(sales) AS ads_sales
        FROM accounting_ads
        WHERE store_id = ${storeId}
          AND (${fbm ? sql`${portfolioTailSql(sql)} = ${ctx.sku}` : portfolioContainsSkuSql(sql, "portfolio", ctx.sku)}
            OR ${portfolioTailSql(sql)} IN (
              SELECT x.asin_key FROM (${asinSkuMapSql(sql, fbm ? "fbm" : "fba", [storeId])}) x WHERE x.sku_key = UPPER(TRIM(${ctx.sku}))
            ))
          AND date BETWEEN ${trendStart}::date AND ${endDate}::date
        GROUP BY 1
      )
      SELECT w.week,
             COALESCE(o.units, 0)::text AS units, COALESCE(o.revenue, 0)::text AS revenue,
             COALESCE(a.ads_spend, 0)::text AS ads_spend, COALESCE(a.ads_sales, 0)::text AS ads_sales
      FROM generate_series(0, 3) AS w(week)
      LEFT JOIN orders o ON o.week = w.week
      LEFT JOIN ads a ON a.week = w.week
      ORDER BY w.week DESC
    `,
  ]);

  const weekLabels = ["3 tuần trước", "2 tuần trước", "Tuần trước", "7 ngày gần nhất"];
  const now = current ? periodMetrics(current.pnl) : null;
  const before = previous ? periodMetrics(previous.pnl) : null;
  // FBM một SKU có thể nhiều dòng (theo ASIN): chỉ tiêu lấy ở dòng có điền.
  const target = current?.items.find((i) => i.revenue_target || i.unit_target || i.spend_target || i.profit_target);
  return {
    channel,
    dataAsOf: endDate,
    period: { current: `${startDate} → ${endDate}`, previous: `${prevStart} → ${prevEnd}`, days: ACCOUNTING_PERIOD_DAYS },
    current: now,
    previous: before,
    /** Số cái bán thêm (+) / bớt (−) so với kỳ trước. */
    unitsChange: now && before ? now.units - before.units : null,
    changePct: now && before
      ? {
        revenue: changePct(now.revenue, before.revenue),
        units: changePct(now.units, before.units),
        adsSpend: changePct(now.adsSpend, before.adsSpend),
        profit: changePct(now.profit, before.profit),
      }
      : null,
    /** Lãi tăng / giảm vì khoản nào; tổng các dòng = profitChange. */
    whyProfitChanged: current && previous ? profitBridge(current.pnl, previous.pnl) : null,
    warnings: current ? costWarnings(current.pnl) : [],
    breakEvenAcosPct: current ? accountingBreakEvenAcos(current.pnl) : null,
    allTimeUnits: current ? current.items.reduce((sum, i) => sum + i.all_time_quantity, 0) : null,
    // Chỉ tiêu do team đặt trong Lọc SKU (nếu có).
    targets: target
      ? { revenue: target.revenue_target, units: target.unit_target, adsSpend: target.spend_target, profit: target.profit_target }
      : null,
    weeklyTrend: weekly.map((w, idx) => {
      const adsSpend = Number(w.ads_spend);
      const adsSales = Number(w.ads_sales);
      return {
        week: weekLabels[idx] || `Tuần ${idx + 1}`,
        units: Number(w.units),
        revenue: round(Number(w.revenue)),
        adsSpend: round(adsSpend),
        acosPct: pct(adsSpend, adsSales),
      };
    }),
  };
}

// ---------------- Đề xuất Auto Bid (cùng nguồn Block C) ----------------

/** Cùng key Redis với API /api/ppc/recommendations/grouped nên số khớp Block C và không tính lại. */
export async function loadSkuRecommendations(ctx: SkuChatScope): Promise<PpcRecommendation[]> {
  const result = await getCachedOrFetch(
    groupedRecommendationsRedisKey(ctx.scope.teamId, ctx.storeName, RECOMMENDATION_WINDOW_DAYS, false),
    RECOMMENDATION_CACHE_TTL_SECONDS,
    async () => {
      const targetRows = await listTargetRowsForRecommendations(
        ctx.scope,
        { storeName: ctx.storeName, days: RECOMMENDATION_WINDOW_DAYS, includePaused: false },
        { unbounded: true },
      );
      return getGroupedRecommendations(ctx.storeId, targetRows, RECOMMENDATION_WINDOW_DAYS);
    },
  );
  return (result?.allRecommendations || []).filter((r) => (r.sku || "").toUpperCase() === ctx.sku);
}

const vietnamToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" });
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

const BID_RULE_TYPES = ["BID_INCREASE", "BID_DECREASE", "PAUSE_TARGET"] as const;
type BidRuleType = (typeof BID_RULE_TYPES)[number];

/** Bảng target đầy đủ (kể cả target không có đề xuất bid), kèm việc nên làm do code chấm. */
export function buildTargetViews(data: SkuCampaignData, recs: PpcRecommendation[], rules: SkuRules, context: ScaleContext) {
  const campaigns = new Map(data.campaigns.map((c) => [c.campaignId, c]));
  const today = vietnamToday();
  const recByTarget = new Map(recs.filter((r) => r.keywordId).map((r) => [r.keywordId!, r]));
  const verdicts = new Map(data.campaigns.map((c) => [c.campaignId, judgeCampaign(campaignInput(c, data.end, 0), context, data.days).verdict]));
  const views = data.targets.map((t) => {
    const campaign = campaigns.get(t.campaignId);
    const rec = recByTarget.get(t.targetId);
    const changed = data.targetLastChange.get(t.targetId);
    const cap = bidCapFor(t.campaignName, rules.maxBid);
    const active = t.state === "enabled" && Boolean(campaign?.enabled);
    const metrics = { clicks: t.clicks, orders: t.orders, spend: round(t.spend), sales: round(t.sales) };
    return {
      impressions: t.impressions,
      ref: shortRef("T", `${t.campaignId}:${t.targetId}`),
      campaignId: t.campaignId,
      campaign: t.campaignName,
      family: campaignFamily(t.campaignName),
      keyword: targetText(t.keyword),
      matchType: t.matchType,
      active,
      ...metrics,
      ...judgeMetrics(metrics, rules),
      bid: t.bid || null,
      bidCap: cap,
      lastChange: changed ?? null,
      ...(active ? judgeTarget({
        bid: t.bid, clicks: t.clicks, orders: t.orders, spend: t.spend, cap,
        daysSinceChange: changed ? daysBetween(changed, data.end) : null,
        rule: rec && BID_RULE_TYPES.includes(rec.recType as BidRuleType)
          ? { type: rec.recType as BidRuleType, newBid: rec.recommendedBid ?? null } : null,
        offSeason: isOffSeason(targetText(t.keyword), today),
      }, context) : { action: "ĐANG TẮT" as const, reason: "Target hoặc camp đang tạm dừng" }),
    };
  }).sort((x, y) => y.spend - x.spend || y.impressions - x.impressions);
  const tests = pickVisibilityTests(visibilityInput(views, verdicts, data.end, today), context);
  return views.map((t) => (tests.has(t.ref) ? {
    ...t, action: "THỬ TĂNG" as const, newBid: tests.get(t.ref)!,
    reason: `${data.days} ngày chỉ ${t.impressions} lượt hiển thị: thử bid cao hơn để có click, đọc lại sau ${WAIT_DAYS_AFTER_CHANGE} ngày`,
  } : t));
}

type VisibilityTarget = { active: boolean; ref: string; campaignId: string; keyword: string; impressions: number; clicks: number; orders: number; bid: number | null; bidCap: number | null; lastChange: string | null };

function visibilityInput(targets: VisibilityTarget[], verdicts: Map<string, CampaignVerdict>, reportEnd: string, today: string) {
  return targets.filter((t) => t.active && t.bid).map((t) => ({
    ref: t.ref, keyword: t.keyword, campaignVerdict: verdicts.get(t.campaignId) ?? null,
    impressions: t.impressions, clicks: t.clicks, orders: t.orders, bid: t.bid!, cap: t.bidCap,
    daysSinceChange: t.lastChange ? daysBetween(t.lastChange, reportEnd) : null, offSeason: isOffSeason(t.keyword, today),
  }));
}

/** Đầu vào chấm camp; dùng chung để bảng target và bảng camp không lệch kết luận. */
function campaignInput(c: SkuCampaignData["campaigns"][number], reportEnd: string, profitableTargets: number) {
  return {
    enabled: c.enabled, impressions: c.impressions, isNew: isNewCampaign(c.name, reportEnd),
    clicks: c.clicks, orders: c.orders, spend: c.spend, dailyBudget: c.dailyBudget,
    daysSinceChange: c.lastChange ? daysBetween(c.lastChange, reportEnd) : null, profitableTargets,
  };
}

export type TargetView = ReturnType<typeof buildTargetViews>[number];

/** Dạng gọn gửi cho AI: bỏ trường nội bộ và trường trùng với profitAfterAds. */
export function targetForAi(t: TargetView) {
  const view: Record<string, unknown> = { ...t };
  delete view.campaignId;
  if (t.active) {
    delete view.active;
    delete view.contribution;
  }
  return view;
}

/** Hiệu quả và kết luận từng campaign 30 ngày: mọi camp của SKU, không chỉ camp có đề xuất bid. */
function buildCampaignBreakdown(data: SkuCampaignData, targets: TargetView[], rules: SkuRules, context: ScaleContext) {
  const profitable = new Map<string, number>();
  for (const t of targets) {
    if (t.active && t.orders > 0 && (t.contribution ?? 0) > 0) profitable.set(t.campaignId, (profitable.get(t.campaignId) ?? 0) + 1);
  }
  const campaigns = data.campaigns.map((c) => {
    const metrics = { impressions: c.impressions, clicks: c.clicks, orders: c.orders, spend: round(c.spend), sales: round(c.sales) };
    const judged = judgeMetrics(metrics, rules);
    return {
      campaignId: c.campaignId,
      ref: shortRef("C", c.campaignId),
      campaign: c.name,
      family: c.family,
      match: campaignMatch(c.name),
      enabled: c.enabled,
      ...metrics,
      cvrPct: judged.cvrPct,
      acosPct: judged.acosPct,
      confidence: judged.confidence,
      cpc: ratio(c.spend, c.clicks),
      dailyBudget: c.dailyBudget,
      spendPerDay: round(c.spend / data.days),
      lastChange: c.lastChange,
      sharedWithOtherSku: c.otherSkuInName || undefined,
      ...judgeCampaign(campaignInput(c, data.end, profitable.get(c.campaignId) ?? 0), context, data.days),
    };
  }).sort((x, y) => y.spend - x.spend || y.impressions - x.impressions);
  const active = campaigns.filter((c) => c.enabled);
  const sum = (list: Array<Pick<(typeof campaigns)[number], "spend" | "sales" | "orders" | "clicks" | "impressions">>, key: "spend" | "sales" | "orders" | "clicks" | "impressions") => round(list.reduce((total, c) => total + c[key], 0));
  const verdicts: Record<string, number> = {};
  for (const c of active) verdicts[c.verdict] = (verdicts[c.verdict] ?? 0) + 1;
  const byFamily = [...new Set(campaigns.map((c) => c.family))].map((family) => {
    const list = campaigns.filter((c) => c.family === family);
    const metrics = { impressions: sum(list, "impressions"), clicks: sum(list, "clicks"), orders: sum(list, "orders"), spend: sum(list, "spend"), sales: sum(list, "sales") };
    return {
      family, active: list.filter((c) => c.enabled).length, paused: list.filter((c) => !c.enabled).length,
      budgetUsedPct: pct(sum(list.filter((c) => c.enabled), "spend") / data.days, list.reduce((total, c) => total + (c.enabled ? c.dailyBudget ?? 0 : 0), 0)),
      ...metrics, spendSharePct: pct(metrics.spend, sum(campaigns, "spend")), ...judgeMetrics(metrics, rules),
    };
  }).sort((x, y) => y.spend - x.spend);
  // 12 camp tiêu nhiều nhất + các camp cần tắt / siết / tăng ngân sách, tối đa 20.
  const needsWork = (c: (typeof campaigns)[number]) => ["TẮT", "SIẾT", "TĂNG NGÂN SÁCH"].includes(c.verdict);
  const shown = active.filter((c, index) => index < 12 || needsWork(c)).slice(0, 20).map((c) => ({ ...c, campaignId: undefined }));
  const verdictOf = new Map<string, CampaignVerdict>(campaigns.map((c) => [c.campaignId, c.verdict]));
  const testing = targets.filter((t) => t.action === "THỬ TĂNG").length;
  /** Mọi camp đang chạy, để code đối chiếu đề xuất của AI; không gửi cho AI. */
  const index: Pick<AdviceIndex, "campaigns" | "families"> = {
    campaigns: active.map((c) => ({ ref: c.ref, family: c.family, verdict: c.verdict, reason: c.reason, newDailyBudget: c.newDailyBudget ?? null })),
    families: byFamily.map((f) => ({ family: f.family, budgetUsedPct: f.budgetUsedPct })),
  };
  return { index, breakdown: {
    source: `Mọi camp SP / SB của SKU trong báo cáo ${data.start} → ${data.end}. Tổng có thể lệch ppc30d vì ppc30d lấy từ SKU Economics.`,
    reportEnd: data.end,
    totals: {
      active: active.length, paused: campaigns.length - active.length,
      spend: sum(campaigns, "spend"), sales: sum(campaigns, "sales"), orders: sum(campaigns, "orders"), clicks: sum(campaigns, "clicks"), impressions: sum(campaigns, "impressions"),
      verdicts,
      /** Camp thiếu hiển thị: số từ nên thử tăng bid; không có từ nào thì vì sao. */
      visibility: verdicts["THIẾU HIỂN THỊ"]
        ? { campaigns: verdicts["THIẾU HIỂN THỊ"], testTargets: testing, blockedBy: testing ? [] : visibilityBlockers(visibilityInput(targets, verdictOf, data.end, vietnamToday()), context) }
        : undefined,
      bidCaps: rules.maxBid ? { SP: rules.maxBid, SB: bidCapFor("SB01", rules.maxBid) } : null,
      activeTargetsAboveCap: rules.maxBid ? targets.filter((t) => t.active && t.bid && t.bidCap && t.bid > t.bidCap).length : null,
    },
    byFamily,
    activeCampaigns: shown,
    otherActive: { count: active.length - shown.length, spend: round(sum(active, "spend") - sum(shown, "spend")) },
  } };
}

// ---------------- Search term ----------------

/**
 * Search term report có thể trễ vài tuần so với hôm nay, nên cửa sổ ngày neo theo
 * ngày report mới nhất của SKU thay vì CURRENT_DATE.
 */
export async function latestSearchTermDate(ctx: SkuChatScope): Promise<string | null> {
  const sql = await getDatabaseClient();
  const rows = await sql<Array<{ latest: string | null }>>`
    SELECT MAX(report_end_date)::text AS latest
    FROM ppc_search_terms
    WHERE store_id = ${ctx.storeId} AND UPPER(sku) = ${ctx.sku} AND report_granularity = 'DAILY'
  `;
  return rows[0]?.latest ?? null;
}

async function loadSearchTermSummary(ctx: SkuChatScope, minClicks: number) {
  const latest = await latestSearchTermDate(ctx);
  if (!latest) return null;
  const sql = await getDatabaseClient();
  const rows = await sql<Array<{ terms: number; waste_terms: number; waste_spend: string; sale_terms: number; total_spend: string }>>`
    WITH terms AS (
      SELECT LOWER(TRIM(customer_search_term)) AS term,
             SUM(clicks) AS clicks, SUM(orders) AS orders, SUM(spend) AS spend
      FROM ppc_search_terms
      WHERE store_id = ${ctx.storeId} AND UPPER(sku) = ${ctx.sku}
        AND report_granularity = 'DAILY'
        AND report_end_date > ${latest}::date - 30
      GROUP BY 1
    )
    SELECT COUNT(*)::int AS terms,
           COUNT(*) FILTER (WHERE orders = 0 AND clicks >= ${minClicks})::int AS waste_terms,
           COALESCE(SUM(spend) FILTER (WHERE orders = 0 AND clicks >= ${minClicks}), 0)::text AS waste_spend,
           COUNT(*) FILTER (WHERE orders >= 2)::int AS sale_terms,
           COALESCE(SUM(spend), 0)::text AS total_spend
    FROM terms
  `;
  const row = rows[0];
  const staleDays = Math.round((Date.now() - new Date(`${latest}T00:00:00Z`).getTime()) / 86_400_000);
  return {
    dataAsOf: latest,
    staleDays,
    windowDays: 30,
    terms: row?.terms ?? 0,
    totalSpend: round(Number(row?.total_spend || 0)),
    wasteRule: `0 đơn và clicks ≥ ${minClicks}`,
    wasteTerms: row?.waste_terms ?? 0,
    wasteSpend: round(Number(row?.waste_spend || 0)),
    saleTermsAtLeast2Orders: row?.sale_terms ?? 0,
  };
}

export type SearchTermFilter = "waste" | "converting" | "top_spend";

export async function querySearchTerms(
  ctx: SkuChatScope,
  options: { filter: SearchTermFilter; days: number; campaignContains?: string; minClicks: number; limit: number },
  rules: SkuRules,
) {
  const latest = await latestSearchTermDate(ctx);
  if (!latest) return { hasData: false, message: "SKU này chưa có search term report." };
  const sql = await getDatabaseClient();
  const { filter, days, minClicks, limit } = options;
  const campaign = options.campaignContains?.trim() || "";

  const rows = await sql<Array<{
    term: string; clicks: string; orders: string; spend: string; sales: string; campaigns: string; match_types: string;
  }>>`
    SELECT LOWER(TRIM(customer_search_term)) AS term,
           SUM(clicks)::text AS clicks, SUM(orders)::text AS orders,
           SUM(spend)::text AS spend, SUM(sales)::text AS sales,
           STRING_AGG(DISTINCT campaign_name, ' | ') AS campaigns,
           STRING_AGG(DISTINCT match_type, ',') AS match_types
    FROM ppc_search_terms
    WHERE store_id = ${ctx.storeId} AND UPPER(sku) = ${ctx.sku}
      AND report_granularity = 'DAILY'
      AND report_end_date > ${latest}::date - ${days}::int
      ${campaign ? sql`AND campaign_name ILIKE ${"%" + campaign + "%"}` : sql``}
    GROUP BY 1
    HAVING ${filter === "waste"
      ? sql`SUM(orders) = 0 AND SUM(clicks) >= ${minClicks}`
      : filter === "converting" ? sql`SUM(orders) > 0` : sql`SUM(spend) > 0`}
    ORDER BY ${filter === "converting" ? sql`SUM(orders) DESC, SUM(spend) ASC` : sql`SUM(spend) DESC`}
    LIMIT ${limit}
  `;
  const sold = filter === "waste" && rows.length ? (await sql<Array<{ term: string }>>`
    SELECT LOWER(TRIM(customer_search_term)) AS term
    FROM ppc_search_terms
    WHERE store_id = ${ctx.storeId} AND UPPER(sku) = ${ctx.sku} AND report_granularity = 'DAILY'
      AND report_end_date > ${latest}::date - 30
    GROUP BY 1 HAVING SUM(orders) > 0
  `).map((r) => r.term) : [];
  return {
    dataAsOf: latest,
    windowDays: days,
    filter,
    minClicks: filter === "waste" ? minClicks : undefined,
    count: rows.length,
    terms: rows.map((r) => {
      const spend = Number(r.spend);
      const sales = Number(r.sales);
      const clicks = Number(r.clicks);
      const orders = Number(r.orders);
      return {
        term: r.term,
        ...(filter === "waste" ? { action: wasteTermAction(r.term, sold) } : {}),
        clicks,
        orders,
        spend: round(spend),
        sales: round(sales),
        ...judgeMetrics({ clicks, orders, spend, sales }, rules),
        matchTypes: r.match_types,
        campaigns: r.campaigns.length > 240 ? `${r.campaigns.slice(0, 240)}…` : r.campaigns,
      };
    }),
  };
}

/** Target của mọi camp cho tool, cùng cách chấm với snapshot. */
export async function loadTargetViews(ctx: SkuChatScope, rules: SkuRules, context: ScaleContext) {
  const [data, recs] = await Promise.all([loadSkuCampaigns(ctx, RECOMMENDATION_WINDOW_DAYS), loadSkuRecommendations(ctx)]);
  return data ? { reportEnd: data.end, targets: buildTargetViews(data, recs, rules, context) } : null;
}

// ---------------- Lịch sử chỉnh bid ----------------

const OUTCOME_TEXT: Record<string, string> = {
  POSITIVE: "Tốt",
  NEUTRAL: "Trung tính",
  NEGATIVE: "Xấu",
  INCONCLUSIVE: "Không kết luận được",
  INTERRUPTED: "Bị chỉnh đè",
};

export async function loadBidHistory(ctx: SkuChatScope, options: { keyword?: string; limit?: number } = {}) {
  const sql = await getDatabaseClient();
  const keyword = options.keyword?.trim() || "";
  const rows = await sql<Array<{
    target_keyword: string; campaign_name: string; action_type: string;
    old_value: string | null; final_value: string | null; status: string; acted_on: string; outcome_label: string | null;
  }>>`
    SELECT a.target_keyword, a.campaign_name, a.action_type, a.old_value::text, a.final_value::text, a.status,
           COALESCE(a.approved_at, a.created_at)::date::text AS acted_on,
           (SELECT o.outcome_label FROM ppc_action_outcomes o
             WHERE o.action_id = a.id AND o.outcome_label IS NOT NULL
             ORDER BY (o.outcome_label IN ('POSITIVE', 'NEUTRAL', 'NEGATIVE')) DESC, o.window_days DESC
             LIMIT 1) AS outcome_label
    FROM ppc_actions a
    WHERE a.store_id = ${ctx.storeId} AND UPPER(a.sku) = ${ctx.sku}
      AND a.action_type IN ('UPDATE_BID', 'PAUSE_TARGET')
      AND a.status NOT IN ('SUPERSEDED')
      ${keyword ? sql`AND LOWER(TRIM(a.target_keyword)) = LOWER(TRIM(${keyword}))` : sql``}
    ORDER BY COALESCE(a.approved_at, a.created_at) DESC
    LIMIT ${Math.min(20, Math.max(1, options.limit || 10))}
  `;
  return rows.map((row) => ({
    actedOn: row.acted_on,
    keyword: row.target_keyword,
    campaign: row.campaign_name,
    action: row.action_type === "PAUSE_TARGET" ? "Tạm dừng" : "Chỉnh bid",
    oldBid: row.old_value !== null ? round(Number(row.old_value)) : null,
    newBid: row.action_type === "PAUSE_TARGET" || row.final_value === null ? null : round(Number(row.final_value)),
    status: row.status,
    result: row.outcome_label
      ? OUTCOME_TEXT[row.outcome_label] || row.outcome_label
      : row.status === "APPLIED" || row.status === "EXPORTED" ? "Đang theo dõi" : null,
  }));
}

async function loadBidOutcomeSummary(ctx: SkuChatScope) {
  const sql = await getDatabaseClient();
  const rows = await sql<Array<{ direction: string; label: string; total: number }>>`
    SELECT CASE
             WHEN a.action_type = 'PAUSE_TARGET' THEN 'PAUSE'
             WHEN a.final_value::numeric > a.old_value::numeric THEN 'INCREASE'
             ELSE 'DECREASE'
           END AS direction,
           COALESCE((SELECT o.outcome_label FROM ppc_action_outcomes o
                      WHERE o.action_id = a.id AND o.outcome_label IS NOT NULL
                      ORDER BY o.window_days DESC LIMIT 1), 'PENDING') AS label,
           COUNT(*)::int AS total
    FROM ppc_actions a
    WHERE a.store_id = ${ctx.storeId} AND UPPER(a.sku) = ${ctx.sku}
      AND a.action_type IN ('UPDATE_BID', 'PAUSE_TARGET')
      AND a.status IN ('APPLIED', 'EXPORTED')
      AND COALESCE(a.approved_at, a.created_at) >= NOW() - INTERVAL '90 days'
    GROUP BY 1, 2
  `;
  const summary: Record<string, Record<string, number>> = {};
  for (const row of rows) {
    summary[row.direction] ||= {};
    summary[row.direction][row.label] = row.total;
  }
  return summary;
}

// ---------------- Snapshot ----------------

/** Có nguồn lỗi: snapshot vẫn dùng được cho câu hỏi này nhưng KHÔNG được lưu cache (ném ra ngoài getCachedOrFetch). */
class PartialSnapshotError extends Error {
  constructor(readonly snapshot: SkuSnapshot) {
    super("Snapshot thiếu nguồn dữ liệu.");
  }
}

/** Snapshot đầy đủ của SKU cho AI: số đã tính sẵn để AI không phải tự tính. Cache 10 phút khi đủ mọi nguồn. */
export async function buildSkuSnapshot(ctx: SkuChatScope): Promise<SkuSnapshot> {
  try {
    return await getCachedOrFetch(
      `ppc:sku-ai-chat:snapshot:v14:${ctx.scope.teamId}:${ctx.storeId}:${ctx.sku}`,
      SNAPSHOT_TTL_SECONDS,
      async () => {
        const snapshot = await loadSkuSnapshot(ctx);
        if (snapshot.failedSources.length) throw new PartialSnapshotError(snapshot);
        return snapshot;
      },
    );
  } catch (error) {
    if (error instanceof PartialSnapshotError) return error.snapshot;
    throw error;
  }
}

async function loadSkuSnapshot(ctx: SkuChatScope) {
  const failedSources: string[] = [];
  const load = <T, F>(label: string, promise: Promise<T>, fallback: F): Promise<T | F> => promise.catch((error) => {
    console.error(`[SKU AI Chat] Không tải được ${label} (${ctx.storeName} ${ctx.sku}):`, error);
    failedSources.push(label);
    return fallback;
  });
  const [accounting, economicsList, recs, stock, peers, scenarios, bidOutcomes, recentBidHistory, campaignData] = await Promise.all([
    load("số kế toán", loadAccounting(ctx), null),
    load("PPC 30 ngày và Max Bid", getSkuEconomicsList(ctx.storeId, RECOMMENDATION_WINDOW_DAYS), []),
    load("đề xuất bid", loadSkuRecommendations(ctx), []),
    load("tồn kho", loadStockAndSeason(ctx), null),
    load("SKU cùng phôi", comparePeers(ctx, "productType", 3), null),
    load("kịch bản giá / CPC", loadStandardScenarios(ctx), null),
    load("kết quả chỉnh bid", loadBidOutcomeSummary(ctx), {}),
    load("lịch sử chỉnh bid", loadBidHistory(ctx, { limit: 8 }), []),
    load("campaign", loadSkuCampaigns(ctx, RECOMMENDATION_WINDOW_DAYS), null),
  ]);
  const economics = economicsList.find((e) => e.sku.toUpperCase() === ctx.sku);
  const cr = Number(economics?.cr || 0);
  const breakEven = economics?.breakEvenAcos ?? null;
  const maxBid = economics?.maxBid ?? null;
  // Lãi trước ads thật theo kế toán (đủ giá vốn + phí). SKU Economics ghi 0 khi thiếu chi phí, không phải hòa vốn 0%.
  const accountingUnitProfit = accounting?.current && accounting.warnings.length === 0
    ? accounting.current.perUnit?.profitBeforeAds ?? null
    : null;
  const rules: SkuRules = {
    breakEvenAcosPct: breakEven || (accounting?.breakEvenAcosPct ?? null),
    maxBid: maxBid || null,
    profitBeforeAds: economics?.profitBeforeAds || accountingUnitProfit,
  };
  // Nạp sẵn thứ AI hầu như luôn cần để câu nhận xét tổng quan không phải gọi tool (mỗi vòng tool ~10s).
  const [searchTerms, wasteTerms, convertingTerms, saleTerms] = await Promise.all([
    load("search term", loadSearchTermSummary(ctx, MIN_CLICKS_FOR_NEGATIVE), null),
    load("search term đốt tiền", querySearchTerms(ctx, { filter: "waste", days: 30, minClicks: MIN_CLICKS_FOR_NEGATIVE, limit: 200 }, rules), null),
    load("search term ra đơn", querySearchTerms(ctx, { filter: "converting", days: 30, minClicks: MIN_CLICKS_FOR_CVR, limit: 8 }, rules), null),
    load("search term ra đơn", querySearchTerms(ctx, { filter: "converting", days: 30, minClicks: MIN_CLICKS_FOR_CVR, limit: 100 }, rules), null),
  ]);
  const today = vietnamToday();
  const soldTerms = saleTerms && "terms" in saleTerms && saleTerms.terms ? saleTerms.terms : [];
  const scaleContext: ScaleContext = {
    profitBeforeAds: rules.profitBeforeAds,
    daysOfCover: stock?.stock ? stock.stock.daysOfCover : null,
    unitsOnHand: stock?.stock ? stock.stock.onHandEstimate + stock.stock.inboundPendingUnits : null,
    seasonNow: stock ? seasonAt(today, stock.seasonForecast, stock.seasonKnown) : null,
    offSeasonShare: offSeasonShare(soldTerms, today),
  };
  const targets = campaignData ? buildTargetViews(campaignData, recs, rules, scaleContext) : [];
  const campaignView = campaignData ? buildCampaignBreakdown(campaignData, targets, rules, scaleContext) : null;
  const wasted = wasteTerms && "terms" in wasteTerms && wasteTerms.terms ? wasteTerms.terms : [];
  const activeTargets = targets.filter((t) => t.active);
  // Đã có Exact ở camp SP đang chạy thì không gợi ý lên camp trùng.
  const spTargets = activeTargets.filter((t) => t.family.startsWith("SP"));
  const ppcCpc = economics ? ratio(Number(economics.spend || 0), Number(economics.clicks || 0)) : null;
  const newCampaigns = campaignData ? suggestNewCampaigns({
    activeFamilies: [...new Set(campaignData.campaigns.filter((c) => c.enabled).map((c) => c.family))].sort(),
    exactKeywords: new Set(spTargets.filter((t) => /exact/i.test(t.matchType)).map((t) => t.keyword)),
    targetedAsins: new Set(spTargets.flatMap((t) => t.keyword.toUpperCase().match(/B0[A-Z0-9]{8}/g) ?? [])),
    terms: soldTerms,
    today,
    averageCpc: ppcCpc,
    breakEvenAcosPct: rules.breakEvenAcosPct,
    maxBid: rules.maxBid,
    context: scaleContext,
  }) : null;

  // PPC 30 ngày = Block B (SKU Economics).
  const ppc = economics && (economics.spend || economics.sales || economics.clicks)
    ? {
      spend: round(Number(economics.spend || 0)),
      sales: round(Number(economics.sales || 0)),
      orders: Number(economics.orders || 0),
      clicks: Number(economics.clicks || 0),
      impressions: Number(economics.impressions || 0),
      acosPct: Number(economics.sales || 0) > 0 ? round(Number(economics.acos || 0), 1) : null,
    }
    : null;
  const current = accounting?.current ?? null;
  const spendPerOrder = ppc && ppc.orders > 0 ? round(ppc.spend / ppc.orders) : null;
  const unitsPerDay = current ? current.units / ACCOUNTING_PERIOD_DAYS : 0;
  const daysOfCover = stock?.stock ? stock.stock.daysOfCover : null;
  const bottlenecks = findBottlenecks({
    funnel: economics ? funnelOf({
      impressions: Number(economics.impressions || 0), clicks: Number(economics.clicks || 0), orders: Number(economics.orders || 0),
      spend: Number(economics.spend || 0), price: economics.sellingPrice,
    }) : null,
    benchmark: peers?.hasData ? peers.ppcBenchmark : null,
    cvrTargetPct: SKU_CHAT_CVR_TARGET_PCT,
    acosPct: ppc?.acosPct ?? null,
    breakEvenAcosPct: rules.breakEvenAcosPct,
    profitBeforeAdsPerUnit: accountingUnitProfit ?? (economics?.profitBeforeAds || null),
    daysOfCover,
  });
  const derived = {
    acosBeRatio: ppc?.acosPct != null && rules.breakEvenAcosPct ? ratio(ppc.acosPct, rules.breakEvenAcosPct) : null,
    spendPerOrder,
    profitPerOrderAfterAds: spendPerOrder !== null && rules.profitBeforeAds !== null ? round(rules.profitBeforeAds - spendPerOrder) : null,
    actualClicksPerOrder: ppc && ppc.orders > 0 ? round(ppc.clicks / ppc.orders, 1) : null,
    // Chấm tổng SKU theo 3 tiêu chí của team.
    verdict: ppc
      ? {
        ...judgeMetrics(ppc, rules),
        cvrTargetPct: SKU_CHAT_CVR_TARGET_PCT,
        breakEvenAcosPct: rules.breakEvenAcosPct,
        maxBid: rules.maxBid,
      }
      : null,
    adsSalesShare: current ? ratio(current.adsSales, current.revenue) : null,
    unitsPerDay: round(unitsPerDay),
    daysOfCover,
  };

  const dataNotes: string[] = [...(accounting?.warnings ?? [])];
  if (failedSources.length) {
    dataNotes.push(`LỖI TẢI: ${failedSources.join(", ")}. Các phần này trống do lỗi, KHÔNG phải bằng 0; không kết luận gì về chúng.`);
  }
  if (economics && !economics.profitBeforeAds) {
    dataNotes.push(`Màn PPC thiếu giá bán / giá vốn / phí của SKU nên chưa có Max Bid, không đề xuất tăng bid.${accounting?.breakEvenAcosPct ? ` ACOS hòa vốn suy từ kế toán khoảng ${accounting.breakEvenAcosPct}%.` : ""}`);
  }
  if (accounting) {
    const staleDays = Math.floor((Date.now() - Date.parse(accounting.dataAsOf)) / 86_400_000);
    if (staleDays > 3) dataNotes.push(`Số kế toán mới tới ngày ${accounting.dataAsOf} (trễ ${staleDays} ngày).`);
  }
  if (accounting && !accounting.current && !failedSources.includes("số kế toán")) dataNotes.push("Không có số kế toán của SKU trong 14 ngày gần nhất.");
  if (current && current.units === 0 && current.adsSales > 0) {
    dataNotes.push("Kế toán ghi 0 units nhưng ads vẫn có sales: có thể đơn hàng chưa import kịp.");
  }
  if (searchTerms && searchTerms.staleDays > 3) {
    dataNotes.push(`Search term report mới nhất ngày ${searchTerms.dataAsOf} (trễ ${searchTerms.staleDays} ngày); số search term là của 30 ngày tính tới ngày đó.`);
  }
  if (campaignData) {
    const staleDays = daysBetween(campaignData.end, today);
    if (staleDays > 3) dataNotes.push(`Báo cáo campaign mới tới ngày ${campaignData.end} (trễ ${staleDays} ngày): trạng thái và bid có thể đã đổi, kiểm tra lại trước khi làm.`);
  } else if (!failedSources.includes("campaign")) {
    dataNotes.push("Store chưa có báo cáo campaign 30 ngày: không kết luận gì về camp đang chạy hay camp còn thiếu.");
  }
  if (!searchTerms && !failedSources.includes("search term")) dataNotes.push("Chưa có search term report cho SKU này.");

  return {
    generatedAt: new Date().toISOString(),
    store: ctx.storeName,
    sku: ctx.sku,
    asin: economics?.asin ?? null,
    productType: economics?.productType ?? null,
    status: economics?.skuStatus ?? null,
    niche: economics?.niche ?? null,
    pic: economics?.picMkt ?? null,
    unitEconomics: economics
      ? {
        price: economics.sellingPrice,
        baseCost: economics.baseCost,
        amazonFee: economics.amazonFee,
        taxRate: economics.taxRate,
        profitBeforeAds: economics.profitBeforeAds,
        breakEvenAcosPct: economics.breakEvenAcos,
        crPct: round(cr * 100, 1),
        crSource: economics.crSource,
        maxBid: economics.maxBid,
        // Max Bid = CR × lãi trước ads; nhập tay thì là MANUAL. CR giả định thì Max Bid chỉ là ước lượng.
        maxBidBasis: economics.maxBidOverride != null
          ? "MANUAL"
          : economics.crSource === "ASSUMED" ? "ASSUMED_CR" : "ACTUAL_CR",
      }
      : null,
    channel: accounting?.channel ?? null,
    /** Mốc chấm target / search term; null = chưa đủ chi phí để chấm. */
    judgeBy: rules,
    /** Chỗ nghẽn code tìm ra, theo thứ tự nên xử lý. */
    bottlenecks,
    accounting,
    ppc30d: ppc,
    derived,
    campaigns: campaignView?.breakdown ?? null,
    /** 14 target đang bật tiêu nhiều nhất và các target nên thử tăng bid vì không được hiển thị, kèm việc nên làm và bid mới do code tính. */
    topTargets: activeTargets.filter((t, index) => index < 14 || t.action === "THỬ TĂNG").map(targetForAi),
    /** Camp nên lên thêm; allowed = false thì chưa được lên, xem blockers. */
    newCampaigns,
    /** Điều kiện để được đẩy thêm; seasonNow = sức bán theo mùa lúc này so với 30 ngày trước ngày có số bán. */
    scaleContext,
    searchTerms: searchTerms
      ? {
        ...searchTerms,
        topWaste: wasted.slice(0, 8),
        topConverting: convertingTerms && "terms" in convertingTerms ? convertingTerms.terms : [],
      }
      : null,
    bidOutcomes90d: bidOutcomes,
    recentBidHistory,
    stockAndSeason: stock,
    peers,
    /** Lãi 30 ngày thay đổi bao nhiêu nếu đổi giá / CPC. */
    scenarios,
    failedSources: [...new Set(failedSources)],
    dataNotes,
    adviceIndex: {
      targets: activeTargets.map((t) => ({
        ref: t.ref, keyword: t.keyword, bid: t.bid, cap: t.bidCap, action: t.action, newBid: "newBid" in t ? t.newBid ?? null : null,
        clicks: t.clicks, orders: t.orders, profit: t.contribution, offSeason: isOffSeason(t.keyword, today),
        recent: t.lastChange !== null && campaignData !== null && daysBetween(t.lastChange, campaignData.end) < WAIT_DAYS_AFTER_CHANGE,
      })),
      campaigns: campaignView?.index.campaigns ?? [],
      families: campaignView?.index.families ?? [],
      wasteTerms: wasted.map((t) => ({ term: t.term, action: t.action ?? "" })),
    } satisfies AdviceIndex,
  };
}

/** Bỏ phần chỉ dành cho code kiểm tra trước khi gửi cho AI. */
export function snapshotForAi(snapshot: SkuSnapshot): string {
  return JSON.stringify({ ...snapshot, adviceIndex: undefined });
}

export type SkuSnapshot = Awaited<ReturnType<typeof loadSkuSnapshot>>;
