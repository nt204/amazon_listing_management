import "server-only";

import { getDatabaseClient } from "@/lib/db";
import type { SkuChatScope } from "./sku-ai-chat-data";
import { loadSkuCampaignStats, type SkuTargetStat } from "./sku-campaign-stats";
import { campaignFamily } from "./sku-campaign-judge";

export interface SkuCampaign {
  campaignId: string;
  name: string;
  family: string;
  enabled: boolean;
  dailyBudget: number | null;
  impressions: number;
  clicks: number;
  orders: number;
  spend: number;
  sales: number;
  /** Ngày chỉnh bid / tắt target gần nhất qua app; null = chưa có. */
  lastChange: string | null;
  /** Tên camp không mang mã SKU này: số của camp có thể gồm cả SKU khác. */
  otherSkuInName: boolean;
}

/**
 * Mọi campaign của SKU trong báo cáo 30 ngày, kể cả camp không có đề xuất bid (Auto, SP02, đang giữ nguyên).
 * Báo cáo chỉ gắn SKU cho camp SP, nên camp SB phải nhận theo mã SKU ở tên camp.
 */
export async function loadSkuCampaigns(ctx: SkuChatScope, days: number) {
  const sql = await getDatabaseClient();
  const [snap] = await sql<Array<{ snapshot_id: string; start: string; end: string }>>`
    SELECT snapshot_id, report_start_date::text AS start, report_end_date::text AS end
    FROM ppc_active_snapshots
    WHERE team_id = ${ctx.scope.teamId} AND store_id = ${ctx.storeId} AND coverage_days = ${days}
  `;
  if (!snap) return null;
  const stats = await loadSkuCampaignStats(sql, { teamId: ctx.scope.teamId, storeName: ctx.storeName, days, sku: ctx.sku });
  const productIds = stats.campaigns.map((c) => c.campaignId);
  const [rows, changes] = await Promise.all([
    sql<Array<{ campaign_id: string; campaign_name: string; campaign_state: string | null; daily_budget: number | null; impressions: number; clicks: number; orders: number; spend: number; sales: number }>>`
      SELECT campaign_id, campaign_name, campaign_state, daily_budget::float, impressions::float, clicks::float, orders::float, spend::float, sales::float
      FROM ppc_campaign_summary
      WHERE team_id = ${ctx.scope.teamId} AND store_id = ${ctx.storeId} AND snapshot_id = ${snap.snapshot_id} AND coverage_days = ${days}
        AND (UPPER(SPLIT_PART(TRIM(campaign_name), ' ', 1)) = ${ctx.sku} OR campaign_id = ANY(${productIds}))
    `,
    sql<Array<{ campaign_id: string; target_id: string | null; last: string }>>`
      SELECT campaign_id, target_id, MAX(COALESCE(approved_at, created_at))::date::text AS last
      FROM ppc_actions
      WHERE store_id = ${ctx.storeId} AND UPPER(sku) = ${ctx.sku} AND campaign_id IS NOT NULL
        AND action_type IN ('UPDATE_BID', 'PAUSE_TARGET') AND status IN ('APPLIED', 'EXPORTED')
      GROUP BY 1, 2
    `,
  ]);
  const lastChange = new Map<string, string>();
  const targetLastChange = new Map<string, string>();
  for (const c of changes) {
    if (c.last > (lastChange.get(c.campaign_id) ?? "")) lastChange.set(c.campaign_id, c.last);
    if (c.target_id) targetLastChange.set(c.target_id, c.last);
  }
  const campaigns = new Map<string, SkuCampaign>();
  for (const r of rows) {
    if (campaigns.has(r.campaign_id)) continue;
    campaigns.set(r.campaign_id, {
      campaignId: r.campaign_id,
      name: r.campaign_name,
      family: campaignFamily(r.campaign_name),
      enabled: /enabled/i.test(r.campaign_state || "enabled"),
      dailyBudget: r.daily_budget || null,
      impressions: r.impressions, clicks: r.clicks, orders: r.orders, spend: r.spend, sales: r.sales,
      lastChange: lastChange.get(r.campaign_id) ?? null,
      otherSkuInName: !r.campaign_name.toUpperCase().includes(ctx.sku),
    });
  }

  // Target của camp SB (không nằm trong map theo SKU). Bỏ target tắt không có click cho nhẹ.
  const known = new Set(productIds);
  const extraIds = [...campaigns.values()].filter((c) => !known.has(c.campaignId) && (c.enabled || c.clicks > 0)).map((c) => c.campaignId);
  const extra = extraIds.length ? await sql<Array<{
    campaign_id: string; campaign_name: string; target_id: string; keyword: string; match_type: string | null; state: string | null;
    bid: number | null; impressions: number; clicks: number; spend: number; sales: number; orders: number;
  }>>`
    SELECT DISTINCT ON (campaign_id, target_id, target_expression, match_type)
           campaign_id, campaign_name, target_id, target_expression AS keyword, match_type, state, bid::float,
           impressions::float, clicks::float, spend::float, sales::float, orders::float
    FROM ppc_performance_facts
    WHERE store_id = ${ctx.storeId} AND campaign_id = ANY(${extraIds}) AND grain = 'TARGET' AND is_negative = false
      AND report_start_date = ${snap.start}::date AND report_end_date = ${snap.end}::date
      AND (clicks > 0 OR LOWER(state) = 'enabled')
    ORDER BY campaign_id, target_id, target_expression, match_type, snapshot_date DESC
  ` : [];
  const targets: SkuTargetStat[] = [
    ...stats.targets.filter((t) => t.clicks > 0 || t.state === "enabled"),
    ...extra.map((t) => ({
      campaignId: t.campaign_id, campaignName: t.campaign_name, targetId: t.target_id, keyword: t.keyword,
      matchType: t.match_type || "", state: (t.state || "").toLowerCase(), bid: t.bid || 0,
      impressions: t.impressions, clicks: t.clicks, spend: t.spend, sales: t.sales, orders: t.orders,
    })),
  ];
  return { start: snap.start, end: snap.end, days, campaigns: [...campaigns.values()], targets, targetLastChange };
}

export type SkuCampaignData = NonNullable<Awaited<ReturnType<typeof loadSkuCampaigns>>>;
