import { normalizeProductType, query } from "./engine";
import type {
  RndStoreObservedDna,
  RndStoreProfile,
  RndStoreStrategicDna,
  StoreLifecycleStage,
} from "./types";

function parseJson<T>(v: unknown, fallback: T): T {
  if (v == null) return fallback;
  if (typeof v === "string") {
    try {
      return JSON.parse(v) as T;
    } catch {
      return fallback;
    }
  }
  return v as T;
}

export function defaultStrategicDna(observed?: Partial<RndStoreObservedDna>): RndStoreStrategicDna {
  const asp = observed?.asp ?? 0;
  const stage = observed?.lifecycleStage ?? "growing";
  const positioning: RndStoreStrategicDna["positioning"] =
    asp >= 26 ? "Premium" : stage === "new" ? "Niche Specialist" : "Personalized";

  return {
    positioning,
    primaryGoal: stage === "new" ? "expansion" : asp >= 26 ? "profit" : "volume",
    targetProductTypes: (observed?.topProductTypes ?? []).slice(0, 3).map((p) => p.productType),
    excludedProductTypes: [],
    targetNiches: (observed?.topNiches ?? []).slice(0, 3).map((n) => n.niche),
    maxCompetitorReviews: stage === "new" ? 150 : null,
    minTargetMarginPct: asp >= 26 ? 20 : 15,
    monthlyTestBudget: stage === "new" ? 450 : 1200,
    allowNewProducts: true,
    notes: "",
  };
}

export interface StoreDirectoryEntry {
  storeId: string;
  ppcStoreId: string | null;
  storeName: string;
  marketplace: string;
}

export async function listActiveStores(teamId: string): Promise<StoreDirectoryEntry[]> {
  const { rows } = await query<{
    store_id: string;
    ppc_store_id: string | null;
    store_name: string;
    marketplace: string;
  }>(
    `SELECT
       s.id AS store_id,
       p.id AS ppc_store_id,
       s.name AS store_name,
       s.marketplace
     FROM stores s
     LEFT JOIN ppc_stores p
       ON p.team_id = $1 AND LOWER(TRIM(p.name)) = LOWER(TRIM(s.name))
     WHERE s.status = 'active'
     ORDER BY s.name ASC`,
    [teamId]
  );
  return rows.map((r) => ({
    storeId: r.store_id,
    ppcStoreId: r.ppc_store_id,
    storeName: r.store_name,
    marketplace: r.marketplace,
  }));
}

export async function computeStoreObservedDna(
  teamId: string,
  store: StoreDirectoryEntry
): Promise<RndStoreObservedDna> {
  // 1. Accounting SKU & Monthly stats (FBA + FBM) for this specific store
  const [aggRes, ptRes, nicheRes, expRes, ppcRes] = await Promise.all([
    query<{
      orders_all: string;
      revenue_all: string;
      profit_all: string;
      return_all: string;
      fba_orders: string;
      fbm_orders: string;
      active_skus: string;
    }>(
      `WITH fba AS (
         SELECT
           COALESCE(SUM(quantity), 0) AS orders,
           COALESCE(SUM(revenue), 0) AS revenue,
           COALESCE(SUM(profit), 0) AS profit,
           COALESCE(SUM(return_amount), 0) AS return_amount
         FROM accounting_sku_monthly
         WHERE store_id = $1
       ),
       fbm AS (
         SELECT
           COALESCE(SUM(quantity), 0) AS orders,
           COALESCE(SUM(revenue), 0) AS revenue,
           COALESCE(SUM(profit), 0) AS profit,
           COALESCE(SUM(return_amount), 0) AS return_amount
         FROM accounting_fbm_sku_monthly
         WHERE store_id = $1
       ),
       skus AS (
         SELECT COUNT(DISTINCT sku) AS cnt
         FROM accounting_sku_master
         WHERE store_id = $1 AND deleted_at IS NULL
       )
       SELECT
         (fba.orders + fbm.orders)::text AS orders_all,
         (fba.revenue + fbm.revenue)::text AS revenue_all,
         (fba.profit + fbm.profit)::text AS profit_all,
         (fba.return_amount + fbm.return_amount)::text AS return_all,
         fba.orders::text AS fba_orders,
         fbm.orders::text AS fbm_orders,
         skus.cnt::text AS active_skus
       FROM fba, fbm, skus`,
      [store.storeId]
    ),
    query<{
      product_type: string;
      orders: string;
      revenue: string;
      profit: string;
      skus: string;
    }>(
      `WITH sku_cnt AS (
         SELECT LOWER(COALESCE(NULLIF(TRIM(product_type), ''), 'other')) AS pt, COUNT(DISTINCT sku) AS skus
         FROM accounting_sku_master
         WHERE store_id = $1 AND deleted_at IS NULL
         GROUP BY 1
       ),
       sales AS (
         SELECT
           LOWER(COALESCE(NULLIF(TRIM(COALESCE(f.product_type, m.product_type)), ''), 'other')) AS pt,
           COALESCE(SUM(f.quantity), 0) AS orders,
           COALESCE(SUM(f.revenue), 0) AS revenue,
           COALESCE(SUM(f.profit), 0) AS profit
         FROM (
           SELECT store_id, sku, product_type, quantity, revenue, profit FROM accounting_sku_monthly WHERE store_id = $1
           UNION ALL
           SELECT store_id, sku, product_type, quantity, revenue, profit FROM accounting_fbm_sku_monthly WHERE store_id = $1
         ) f
         LEFT JOIN accounting_sku_master m ON m.store_id = f.store_id AND m.sku = f.sku AND m.deleted_at IS NULL
         GROUP BY 1
       )
       SELECT
         COALESCE(s.pt, sc.pt) AS product_type,
         COALESCE(s.orders, 0)::text AS orders,
         COALESCE(s.revenue, 0)::text AS revenue,
         COALESCE(s.profit, 0)::text AS profit,
         COALESCE(sc.skus, 0)::text AS skus
       FROM sales s
       FULL OUTER JOIN sku_cnt sc ON sc.pt = s.pt
       WHERE COALESCE(s.orders, 0) > 0 OR COALESCE(sc.skus, 0) > 0
       ORDER BY COALESCE(s.profit, 0) DESC, COALESCE(s.orders, 0) DESC
       LIMIT 8`,
      [store.storeId]
    ),
    query<{
      niche: string;
      product_type: string;
      orders: string;
      profit: string;
    }>(
      `SELECT
         LOWER(TRIM(m.niche)) AS niche,
         LOWER(COALESCE(NULLIF(TRIM(m.product_type), ''), 'other')) AS product_type,
         COALESCE(SUM(f.quantity), 0)::text AS orders,
         COALESCE(SUM(f.profit), 0)::text AS profit
       FROM accounting_sku_master m
       JOIN (
         SELECT store_id, sku, quantity, profit FROM accounting_sku_monthly WHERE store_id = $1
         UNION ALL
         SELECT store_id, sku, quantity, profit FROM accounting_fbm_sku_monthly WHERE store_id = $1
       ) f ON f.store_id = m.store_id AND f.sku = m.sku
       WHERE m.store_id = $1
         AND m.deleted_at IS NULL
         AND m.niche IS NOT NULL AND TRIM(m.niche) <> ''
       GROUP BY 1, 2
       HAVING SUM(f.quantity) >= 5
       ORDER BY SUM(f.profit) DESC, SUM(f.quantity) DESC
       LIMIT 8`,
      [store.storeId]
    ),
    query<{ total_tests: string; wins: string }>(
      `SELECT
         COUNT(*) FILTER (WHERE outcome_status IN ('win','fail'))::text AS total_tests,
         COUNT(*) FILTER (WHERE outcome_status = 'win')::text AS wins
       FROM rnd_experiments
       WHERE team_id = $1 AND store_id = $2`,
      [teamId, store.storeId]
    ),
    store.ppcStoreId
      ? query<{
          customer_search_term: string;
          orders: string;
          sales: string;
          spend: string;
        }>(
          `SELECT
             customer_search_term,
             SUM(orders)::text AS orders,
             SUM(sales)::text AS sales,
             SUM(spend)::text AS spend
           FROM ppc_sale_kw_summary
           WHERE store_id = $1 AND days_window >= 30
           GROUP BY customer_search_term
           HAVING SUM(orders) >= 2
           ORDER BY SUM(orders) DESC, SUM(sales) DESC
           LIMIT 10`,
          [store.ppcStoreId]
        )
      : Promise.resolve({ rows: [] as Array<{ customer_search_term: string; orders: string; sales: string; spend: string }> }),
  ]);

  const a = aggRes.rows[0] ?? {
    orders_all: "0",
    revenue_all: "0",
    profit_all: "0",
    return_all: "0",
    fba_orders: "0",
    fbm_orders: "0",
    active_skus: "0",
  };
  const ordersRecent = Number(a.orders_all) || 0;
  const revenueRecent = Number(a.revenue_all) || 0;
  const profitRecent = Number(a.profit_all) || 0;
  const returnAll = Number(a.return_all) || 0;
  const fbaOrders = Number(a.fba_orders) || 0;
  const fbmOrders = Number(a.fbm_orders) || 0;
  const activeSkus = Number(a.active_skus) || 0;

  const marginPct = revenueRecent > 0 ? Number(((profitRecent / revenueRecent) * 100).toFixed(1)) : null;
  const asp = ordersRecent > 0 ? Number((revenueRecent / ordersRecent).toFixed(2)) : null;
  const refundRatePct = revenueRecent > 0 ? Number(((Math.abs(returnAll) / revenueRecent) * 100).toFixed(1)) : null;
  const totalFulfill = fbaOrders + fbmOrders;
  const fbaPct = totalFulfill > 0 ? Math.round((fbaOrders / totalFulfill) * 100) : 50;
  const fbmPct = totalFulfill > 0 ? 100 - fbaPct : 50;

  const totalTests = Number(expRes.rows[0]?.total_tests) || 0;
  const wins = Number(expRes.rows[0]?.wins) || 0;
  const launchWinRatePct = totalTests > 0 ? Math.round((wins / totalTests) * 100) : null;

  const winningKeywords = ppcRes.rows.map((r) => {
    const orders = Number(r.orders) || 0;
    const sales = Number(r.sales) || 0;
    const spend = Number(r.spend) || 0;
    return {
      term: r.customer_search_term,
      orders,
      sales: Math.round(sales),
      acosPct: sales > 0 ? Number(((spend / sales) * 100).toFixed(1)) : null,
    };
  });

  const totalPpcSales = winningKeywords.reduce((s, k) => s + k.sales, 0);
  const totalPpcSpend = ppcRes.rows.reduce((s, r) => s + (Number(r.spend) || 0), 0);
  const acosPct = totalPpcSales > 0 ? Number(((totalPpcSpend / totalPpcSales) * 100).toFixed(1)) : null;

  const topProductTypes = ptRes.rows.map((r) => {
    const pt = normalizeProductType(r.product_type);
    const orders = Number(r.orders) || 0;
    const revenue = Number(r.revenue) || 0;
    const profit = Number(r.profit) || 0;
    const skus = Number(r.skus) || 0;
    const ptMargin = revenue > 0 ? Number(((profit / revenue) * 100).toFixed(1)) : null;
    const volScore = Math.min(45, Math.round(Math.log10(orders + 1) * 15));
    const marginScore = ptMargin != null && ptMargin > 0 ? Math.min(35, Math.round((ptMargin / 30) * 35)) : 0;
    const depthScore = Math.min(20, skus * 2);
    return {
      productType: pt,
      orders,
      profit: Math.round(profit),
      marginPct: ptMargin,
      skus,
      strengthScore: Math.max(5, Math.min(99, volScore + marginScore + depthScore)),
    };
  });

  const topNiches = nicheRes.rows.map((r) => ({
    niche: r.niche,
    productType: normalizeProductType(r.product_type),
    orders: Number(r.orders) || 0,
    profit: Math.round(Number(r.profit) || 0),
  }));

  const lifecycleStage: StoreLifecycleStage =
    ordersRecent < 100 || activeSkus < 15
      ? "new"
      : marginPct != null && marginPct < 5
      ? "declining"
      : ordersRecent >= 1500
      ? "established"
      : "growing";

  const aiInsights: string[] = [];
  if (topProductTypes[0]) {
    aiInsights.push(
      `Thế mạnh chủ lực: "${topProductTypes[0].productType}" (${topProductTypes[0].strengthScore}/100, ${topProductTypes[0].orders.toLocaleString("en-US")} đơn, biên ${topProductTypes[0].marginPct ?? "—"}%).`
    );
  }
  if (topNiches[0]) {
    aiInsights.push(
      `Ngách chuyển đổi tốt: "${topNiches[0].niche}" trên phôi ${topNiches[0].productType} ($${topNiches[0].profit.toLocaleString("en-US")} lãi).`
    );
  }
  if (lifecycleStage === "new") {
    aiInsights.push("Store đang ở giai đoạn mới/tăng trưởng sớm — ưu tiên ngách long-tail, tránh cạnh tranh trực diện review cao.");
  } else if (asp != null && asp >= 26) {
    aiInsights.push(`ASP đạt $${asp} — phù hợp chiến lược quà tặng cá nhân hóa / biên lãi cao.`);
  }
  if (winningKeywords.length > 0) {
    aiInsights.push(`PPC đã có ${winningKeywords.length} search term ra đơn làm đòn bẩy mở rộng.`);
  } else if (!store.ppcStoreId) {
    aiInsights.push("Chưa ánh xạ PPC Store — cần đối chiếu dữ liệu Ads nếu muốn tối ưu từ khóa riêng.");
  }

  return {
    revenueRecent: Math.round(revenueRecent),
    profitRecent: Math.round(profitRecent),
    ordersRecent,
    marginPct,
    asp,
    refundRatePct,
    acosPct,
    activeSkus,
    launchWinRatePct,
    lifecycleStage,
    fulfillmentMix: { fbaPct, fbmPct },
    topProductTypes,
    topNiches,
    winningKeywords,
    aiInsights,
    computedAt: new Date().toISOString(),
  };
}

function mapProfileRow(r: any): RndStoreProfile {
  const observedDna = parseJson<RndStoreObservedDna>(r.observed_dna, {
    revenueRecent: 0,
    profitRecent: 0,
    ordersRecent: 0,
    marginPct: null,
    asp: null,
    refundRatePct: null,
    acosPct: null,
    activeSkus: 0,
    launchWinRatePct: null,
    lifecycleStage: "new",
    fulfillmentMix: { fbaPct: 50, fbmPct: 50 },
    topProductTypes: [],
    topNiches: [],
    winningKeywords: [],
    aiInsights: [],
    computedAt: new Date().toISOString(),
  });
  const strategicDna = parseJson<RndStoreStrategicDna>(r.strategic_dna, defaultStrategicDna(observedDna));
  return {
    id: r.id,
    teamId: r.team_id,
    storeId: r.store_id,
    ppcStoreId: r.ppc_store_id ?? null,
    storeName: r.store_name,
    marketplace: r.marketplace,
    observedDna,
    strategicDna,
    observedUpdatedAt: r.observed_updated_at ?? null,
    updatedAt: r.updated_at,
  };
}

export async function refreshStoreDna(teamId: string, storeId: string): Promise<RndStoreProfile> {
  const stores = await listActiveStores(teamId);
  const store = stores.find((s) => s.storeId === storeId);
  if (!store) throw new Error("Store không tồn tại hoặc không hoạt động");

  const observed = await computeStoreObservedDna(teamId, store);

  const { rows: existing } = await query<{ strategic_dna: unknown }>(
    `SELECT strategic_dna FROM rnd_store_profiles WHERE team_id = $1 AND store_id = $2`,
    [teamId, storeId]
  );
  const existingStrategic = existing.length ? parseJson<Partial<RndStoreStrategicDna>>(existing[0].strategic_dna, {}) : {};
  const strategic: RndStoreStrategicDna = {
    ...defaultStrategicDna(observed),
    ...existingStrategic,
  };

  const { rows } = await query<any>(
    `INSERT INTO rnd_store_profiles (
       team_id, store_id, ppc_store_id, store_name, marketplace, observed_dna, strategic_dna, observed_updated_at, updated_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,now(),now())
     ON CONFLICT (team_id, store_id)
     DO UPDATE SET
       ppc_store_id = EXCLUDED.ppc_store_id,
       store_name = EXCLUDED.store_name,
       marketplace = EXCLUDED.marketplace,
       observed_dna = EXCLUDED.observed_dna,
       strategic_dna = COALESCE(rnd_store_profiles.strategic_dna, EXCLUDED.strategic_dna),
       observed_updated_at = now(),
       updated_at = now()
     RETURNING *`,
    [
      teamId,
      store.storeId,
      store.ppcStoreId,
      store.storeName,
      store.marketplace,
      JSON.stringify(observed),
      JSON.stringify(strategic),
    ]
  );

  // Save daily snapshot
  await query(
    `INSERT INTO rnd_store_profile_snapshots (team_id, store_id, observed_dna, strategic_dna, snapshot_date)
     VALUES ($1,$2,$3,$4,CURRENT_DATE)
     ON CONFLICT (team_id, store_id, snapshot_date)
     DO UPDATE SET observed_dna = EXCLUDED.observed_dna, strategic_dna = EXCLUDED.strategic_dna`,
    [teamId, store.storeId, JSON.stringify(observed), JSON.stringify(strategic)]
  );

  return mapProfileRow(rows[0]);
}

export async function listStoreProfiles(teamId: string, refreshStale = true): Promise<RndStoreProfile[]> {
  const activeStores = await listActiveStores(teamId);
  const { rows } = await query<any>(
    `SELECT * FROM rnd_store_profiles WHERE team_id = $1 ORDER BY store_name ASC`,
    [teamId]
  );
  const byStoreId = new Map<string, any>(rows.map((r) => [r.store_id, r]));
  const profiles: RndStoreProfile[] = [];

  for (const s of activeStores) {
    const existing = byStoreId.get(s.storeId);
    const isStale =
      !existing ||
      !existing.observed_updated_at ||
      Date.now() - new Date(existing.observed_updated_at).getTime() > 6 * 3600 * 1000;

    if (refreshStale && isStale) {
      profiles.push(await refreshStoreDna(teamId, s.storeId));
    } else if (existing) {
      profiles.push(mapProfileRow(existing));
    }
  }

  return profiles;
}

export async function updateStoreStrategicDna(
  teamId: string,
  storeId: string,
  patch: Partial<RndStoreStrategicDna>
): Promise<RndStoreProfile> {
  const existingList = await listStoreProfiles(teamId, false);
  let current = existingList.find((p) => p.storeId === storeId);
  if (!current) {
    current = await refreshStoreDna(teamId, storeId);
  }
  const merged: RndStoreStrategicDna = {
    ...current.strategicDna,
    ...patch,
  };
  const { rows } = await query<any>(
    `UPDATE rnd_store_profiles
     SET strategic_dna = $1, updated_at = now()
     WHERE team_id = $2 AND store_id = $3
     RETURNING *`,
    [JSON.stringify(merged), teamId, storeId]
  );
  return mapProfileRow(rows[0]);
}
