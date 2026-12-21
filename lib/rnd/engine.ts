import { getDatabaseClient } from "@/lib/db";
import { evaluateRnd2026Process } from "./process-2026";
import type {
  Rnd2026GateReport,
  RndBucket,
  RndCardKind,
  RndCheckState,
  RndConceptStoreEvaluation,
  RndDecisionStatus,
  RndDiscoverySourceReport,
  RndEvidenceAudit,
  RndEventCalendarEntry,
  RndEventLifecycleStatus,
  RndEventType,
  RndEvidence,
  RndEvidenceLevel,
  RndFinancials,
  RndForecast,
  RndHorizon,
  RndInternalEvidenceBlock,
  RndLaunchCohort,
  RndMarketEvidenceBlock,
  RndOpportunity,
  RndOpportunityType,
  RndParentCandidate,
  RndPortfolioWeights,
  RndRefAsin,
  RndRiskChecks,
  RndScoreBreakdown,
  RndScoreComponent,
  RndSimilarSkuTrend,
  RndSourcingProfile,
  RndStoreFitComponent,
  RndStoreProfile,
  RndTaxonomy,
} from "./types";

export async function query<T = Record<string, any>>(
  text: string,
  params: unknown[] = []
): Promise<{ rows: T[] }> {
  const sql = await getDatabaseClient();
  const rows = (await sql.unsafe(text, params as any[])) as unknown as T[];
  return { rows };
}

export interface EventDef {
  eventId: string;
  name: string;
  eventDate: string; // YYYY-MM-DD
  eventType: RndEventType;
  keywords: string[];
}

export const ANNUAL_EVENTS: EventDef[] = [
  { eventId: "VALENTINE_2027", name: "Valentine's Day", eventDate: "2027-02-14", eventType: "annual", keywords: ["valentine", "galentine", "feb 14", "be my valentine"] },
  { eventId: "ST_PATRICK_2027", name: "St. Patrick's Day", eventDate: "2027-03-17", eventType: "annual", keywords: ["st patrick", "irish", "shamrock", "clover"] },
  { eventId: "EASTER_2027", name: "Easter", eventDate: "2027-03-28", eventType: "annual", keywords: ["easter", "bunny", "resurrection"] },
  { eventId: "MOTHERS_DAY_2027", name: "Mother's Day", eventDate: "2027-05-09", eventType: "annual", keywords: ["mother's day", "mothers day", "happy mother"] },
  { eventId: "MEMORIAL_DAY_2027", name: "Memorial Day", eventDate: "2027-05-31", eventType: "annual", keywords: ["memorial day"] },
  { eventId: "FATHERS_DAY_2027", name: "Father's Day", eventDate: "2027-06-20", eventType: "annual", keywords: ["father's day", "fathers day", "happy father"] },
  { eventId: "INDEPENDENCE_DAY_2027", name: "4th of July", eventDate: "2027-07-04", eventType: "annual", keywords: ["4th of july", "fourth of july", "independence day"] },
  { eventId: "HALLOWEEN_2027", name: "Halloween", eventDate: "2027-10-31", eventType: "annual", keywords: ["halloween", "spooky", "witch", "pumpkin"] },
  { eventId: "VETERANS_DAY_2027", name: "Veterans Day", eventDate: "2027-11-11", eventType: "annual", keywords: ["veterans day", "veteran day"] },
  { eventId: "THANKSGIVING_2027", name: "Thanksgiving", eventDate: "2027-11-25", eventType: "annual", keywords: ["thanksgiving", "turkey", "grateful"] },
  { eventId: "CHRISTMAS_2026", name: "Christmas", eventDate: "2026-12-25", eventType: "annual", keywords: ["christmas", "xmas", "santa", "ornament"] },
];

export const ONE_OFF_EVENTS: EventDef[] = [
  {
    eventId: "US_250_2026",
    name: "America 250th Anniversary",
    eventDate: "2026-07-04",
    eventType: "one_off",
    keywords: ["america 250", "250th anniversary", "semiquincentennial", "1776-2026", "1776 2026"],
  },
];

export const ALL_EVENTS: EventDef[] = [...ONE_OFF_EVENTS, ...ANNUAL_EVENTS];

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v));
}

function median(nums: number[]): number | null {
  if (!nums.length) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function percentile(nums: number[], p: number): number {
  if (!nums.length) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[idx];
}

export function normalizeProductType(raw: string | null | undefined): string {
  const s = (raw ?? "").trim().toLowerCase();
  if (!s) return "other";
  if (s.includes("bullet") || (s.includes("tumbler") && s.includes("bullet"))) return "bullet tumbler";
  if (s.includes("tumbler")) return "tumbler";
  if (s.includes("glass ornament")) return "glass ornament";
  if (s.includes("ceramic ornament")) return "ceramic ornament";
  if (s.includes("wooden ornament") || s.includes("wood ornament")) return "wooden ornament";
  if (s.includes("ornament")) return "ornament";
  if (s.includes("stained glass") || s.includes("suncatcher")) return "stained glass suncatcher";
  if (s.includes("stone") || s.includes("slate") || s.includes("rock")) return "stone";
  if (s.includes("blanket")) return "blanket";
  if (s.includes("mug")) return "mug";
  if (s.includes("shirt") || s.includes("tee") || s.includes("apparel")) return "t-shirt";
  if (s.includes("hoodie")) return "hoodie";
  if (s.includes("pillow")) return "pillow";
  if (s.includes("flag")) return "garden flag";
  if (s.includes("plaque") || s.includes("acrylic")) return "acrylic plaque";
  if (s.includes("candle")) return "candle";
  return s;
}

export function buildConceptFingerprint(parts: {
  targetProductType: string;
  niche: string;
  subNiche?: string | null;
  recipient?: string | null;
  occasion?: string | null;
  eventId?: string | null;
}): string {
  const norm = (v: string | null | undefined) =>
    (v ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "");
  return [
    norm(normalizeProductType(parts.targetProductType)),
    norm(parts.niche),
    norm(parts.subNiche),
    norm(parts.recipient),
    norm(parts.eventId || parts.occasion),
  ]
    .filter(Boolean)
    .join("::");
}

export function resolveEventLifecycle(
  eventDateStr: string | null,
  now: Date = new Date()
): {
  daysUntil: number | null;
  launchDeadline: string | null;
  daysUntilLaunchDeadline: number | null;
  lifecycleStatus: RndEventLifecycleStatus | null;
  fbaEligible: boolean;
  fbmEligible: boolean;
} {
  if (!eventDateStr) {
    return {
      daysUntil: null,
      launchDeadline: null,
      daysUntilLaunchDeadline: null,
      lifecycleStatus: null,
      fbaEligible: true,
      fbmEligible: true,
    };
  }
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const parsed = new Date(`${eventDateStr}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) {
    return {
      daysUntil: null,
      launchDeadline: null,
      daysUntilLaunchDeadline: null,
      lifecycleStatus: null,
      fbaEligible: true,
      fbmEligible: true,
    };
  }
  const daysUntil = Math.round((parsed.getTime() - todayUtc) / 86400000);
  // FBA launch deadline = 35 days before event peak; FBM fast-POD = 14 days before peak
  const deadlineMs = parsed.getTime() - 35 * 86400000;
  const launchDeadline = new Date(deadlineMs).toISOString().slice(0, 10);
  const daysUntilLaunchDeadline = Math.round((deadlineMs - todayUtc) / 86400000);
  const fbaEligible = daysUntil >= 35;
  const fbmEligible = daysUntil >= 14;

  let lifecycleStatus: RndEventLifecycleStatus;
  if (daysUntil < 0) lifecycleStatus = "expired";
  else if (daysUntilLaunchDeadline < 0) lifecycleStatus = "late_season";
  else if (daysUntil <= 120) lifecycleStatus = "active_window";
  else if (daysUntil <= 180) lifecycleStatus = "early_prep";
  else lifecycleStatus = "future";

  return { daysUntil, launchDeadline, daysUntilLaunchDeadline, lifecycleStatus, fbaEligible, fbmEligible };
}

export function isPersonalizedConceptText(text: string): boolean {
  return /\b(personaliz\w*|custom\w*|monogram\w*|add\s+name|your\s+name)\b|cá nhân hóa|khắc tên|tên riêng/i.test(text);
}

export function inferFulfillmentChannel(
  productType: string,
  daysUntil: number | null,
  conceptText = ""
): { channel: "FBA & FBM" | "FBM Only" | "FBA Only" | "Next Season"; note: string } {
  const pt = productType.toLowerCase();
  const isPersonalized = isPersonalizedConceptText(`${productType} ${conceptText}`);
  const isFbaPreferred =
    !isPersonalized &&
    (pt.includes("stone") ||
      pt.includes("lamp") ||
      pt.includes("glass") ||
      pt.includes("crystal") ||
      pt.includes("utensil") ||
      pt.includes("set") ||
      pt.includes("block"));

  if (daysUntil !== null && daysUntil < 14) {
    return {
      channel: "Next Season",
      note: `Còn ${daysUntil} ngày (< 14 ngày) · Quá sát lễ, lưu làm dữ liệu chuẩn bị cho mùa sau.`,
    };
  }

  if (isPersonalized) {
    const timePart = daysUntil !== null ? `Còn ${daysUntil} ngày · ` : "Evergreen · ";
    return {
      channel: "FBM Only",
      note: `${timePart}Sản phẩm Custom/Personalized nên bắt buộc chạy FBM (FBA chỉ nhận hàng làm sẵn không custom).`,
    };
  }

  if (daysUntil === null) {
    return isFbaPreferred
      ? { channel: "FBA Only", note: "Evergreen · Không Custom, phôi đặc thù/nặng ưu tiên đi kho FBA." }
      : { channel: "FBA & FBM", note: "Evergreen · Không Custom, có thể đi kho FBA hoặc chạy FBM." };
  }
  if (daysUntil >= 35) {
    return isFbaPreferred
      ? { channel: "FBA Only", note: `Còn ${daysUntil} ngày (≥ 35 ngày) · Không Custom, kịp chuẩn bị kho FBA.` }
      : { channel: "FBA & FBM", note: `Còn ${daysUntil} ngày (≥ 35 ngày) · Không Custom, kịp đi kho FBA lẫn FBM.` };
  }
  return isFbaPreferred
    ? { channel: "Next Season", note: `Còn ${daysUntil} ngày (< 35 ngày FBA) · Phôi đặc thù nên lưu làm cho mùa sau.` }
    : { channel: "FBM Only", note: `Còn ${daysUntil} ngày (14–34 ngày) · Không kịp FBA nhưng vẫn kịp chạy FBM in nhanh.` };
}

export function classifyEventTaxonomy(
  text: string,
  now: Date = new Date()
): {
  taxonomy: RndTaxonomy;
  matchedEvent: EventDef | null;
} {
  const low = text.toLowerCase();

  for (const ev of ONE_OFF_EVENTS) {
    if (ev.keywords.some((kw) => low.includes(kw))) {
      const lc = resolveEventLifecycle(ev.eventDate, now);
      return {
        matchedEvent: ev,
        taxonomy: {
          theme: "Patriotism & Historical Milestone",
          niche: text,
          subNiche: ev.name,
          recipient: extractRecipient(low),
          occasion: ev.name,
          eventId: ev.eventId,
          eventType: "one_off",
          demandPattern: "one_off",
          eventRelevance: "direct",
          eventLifecycleStatus: lc.lifecycleStatus,
          classificationConfidence: 0.96,
          eventEvidence: `Khớp từ khóa sự kiện một lần "${ev.name}" (${ev.eventDate}) — trạng thái: ${lc.lifecycleStatus}`,
        },
      };
    }
  }

  if (/\b(\d+(?:st|nd|rd|th)?\s+)?(wedding\s+)?anniversary\b/i.test(low)) {
    return {
      matchedEvent: null,
      taxonomy: {
        theme: "Relationship & Milestone",
        niche: text,
        subNiche: "Wedding / Couple Anniversary",
        recipient: extractRecipient(low) ?? "Couple / Spouse",
        occasion: "Personal Anniversary",
        eventId: null,
        eventType: "personal",
        demandPattern: "evergreen",
        eventRelevance: "none",
        eventLifecycleStatus: null,
        classificationConfidence: 0.92,
        eventEvidence: "Kỷ niệm cá nhân (Personal Anniversary) phát sinh quanh năm, không gắn với một ngày lễ cố định.",
      },
    };
  }

  if (/\b(retirement|retire|retired)\b/i.test(low)) {
    return {
      matchedEvent: null,
      taxonomy: {
        theme: "Career Milestone",
        niche: text,
        subNiche: "Retirement",
        recipient: extractRecipient(low),
        occasion: "Retirement",
        eventId: null,
        eventType: "personal",
        demandPattern: "evergreen",
        eventRelevance: "none",
        eventLifecycleStatus: null,
        classificationConfidence: 0.9,
        eventEvidence: "Dịp nghỉ hưu cá nhân bán quanh năm (Evergreen).",
      },
    };
  }

  for (const ev of ANNUAL_EVENTS) {
    if (ev.keywords.some((kw) => low.includes(kw))) {
      let effectiveDate = ev.eventDate;
      const lcInitial = resolveEventLifecycle(effectiveDate, now);
      if (lcInitial.daysUntil !== null && lcInitial.daysUntil < -15) {
        const year = Number(effectiveDate.slice(0, 4)) + 1;
        effectiveDate = `${year}${effectiveDate.slice(4)}`;
      }
      const lc = resolveEventLifecycle(effectiveDate, now);
      return {
        matchedEvent: { ...ev, eventDate: effectiveDate },
        taxonomy: {
          theme: "Seasonal / Holiday",
          niche: text,
          subNiche: ev.name,
          recipient: extractRecipient(low),
          occasion: ev.name,
          eventId: ev.eventId,
          eventType: "annual",
          demandPattern: "seasonal",
          eventRelevance: "direct",
          eventLifecycleStatus: lc.lifecycleStatus,
          classificationConfidence: 0.9,
          eventEvidence: `Khớp từ khóa sự kiện thường niên ${ev.name} (${effectiveDate}) — ${lc.lifecycleStatus === "late_season" ? `đã quá hạn launch ${Math.abs(lc.daysUntilLaunchDeadline ?? 0)} ngày` : `hạn launch ${lc.launchDeadline}`}.`,
        },
      };
    }
  }

  const recipient = extractRecipient(low);
  return {
    matchedEvent: null,
    taxonomy: {
      theme: recipient ? "Family & Gifting" : "Evergreen Niche",
      niche: text,
      subNiche: text,
      recipient,
      occasion: /\bbirthday\b/i.test(low) ? "Birthday" : null,
      eventId: null,
      eventType: /\bbirthday\b/i.test(low) ? "personal" : "none",
      demandPattern: "evergreen",
      eventRelevance: recipient === "Mom" || recipient === "Dad" ? "indirect" : "none",
      eventLifecycleStatus: null,
      classificationConfidence: 0.85,
      eventEvidence: recipient
        ? `Quà tặng theo đối tượng (${recipient}) bán quanh năm.`
        : "Nhu cầu ổn định quanh năm (Evergreen).",
    },
  };
}

function extractRecipient(low: string): string | null {
  if (/\bgrandpa\b|\bpapa\b|\bgrandfather\b/.test(low)) return "Grandpa";
  if (/\bgrandma\b|\bnana\b|\bgrandmother\b/.test(low)) return "Grandma";
  if (/\bmom\b|\bmother\b|\bmama\b/.test(low)) return "Mom";
  if (/\bdad\b|\bfather\b/.test(low)) return "Dad";
  if (/\bwife\b/.test(low)) return "Wife";
  if (/\bhusband\b/.test(low)) return "Husband";
  if (/\bveteran\b|\barmy\b|\bmarine\b|\bnavy\b/.test(low)) return "Veteran / Military";
  if (/\bfirefighter\b|\bpolice\b|\bnurse\b|\bteacher\b/.test(low)) return "Profession";
  return null;
}

export interface InternalProductStat {
  productType: string;
  skus: number;
  orders: number;
  revenue: number;
  profit: number;
  marginPct: number | null;
  avgProfitPerUnit: number | null;
  refundRatePct: number | null;
  inventoryQty: number;
}

export interface InternalNicheStat {
  niche: string;
  productType: string;
  skus: number;
  orders: number;
  revenue: number;
  profit: number;
  marginPct: number | null;
  avgProfitPerUnit: number | null;
  refundRatePct: number | null;
  inventoryQty: number;
}

export interface PpcProvenTerm {
  term: string;
  sku: string | null;
  orders: number;
  sales: number;
  spend: number;
  clicks: number;
  acosPct: number | null;
}

export interface MarketCluster {
  niche: string;
  productType: string;
  totalSales: number;
  clusterAsinCount: number;
  parentAsinsCount: number;
  childAsinsCount: number;
  dedupNote: string | null;
  refAsinsTotalSales: number;
  medianPrice: number | null;
  medianSales: number | null;
  avgReviews: number | null;
  nrHits: number;
  newWinners: number;
  snapshotAt: string | null;
  source: string;
  refAsins: RndRefAsin[];
}

export async function loadInternalProductStats(
  teamId: string,
  storeId?: string | null
): Promise<Map<string, InternalProductStat>> {
  void teamId;
  const storeParams = storeId ? [storeId] : [];
  const storeWhereMaster = storeId ? "AND m.store_id = $1" : "";
  const storeWhereMonthly = storeId ? "WHERE store_id = $1" : "";
  const { rows } = await query<{
    product_type: string;
    skus: string;
    orders: string;
    revenue: string;
    profit: string;
    return_amount: string;
    inventory_qty: string;
  }>(
    `WITH sku_agg AS (
       SELECT
         LOWER(COALESCE(NULLIF(TRIM(m.product_type), ''), 'other')) AS product_type,
         COUNT(DISTINCT m.sku)::int AS skus,
         COALESCE(SUM(m.ton_kho), 0)::bigint AS inventory_qty
       FROM accounting_sku_master m
       WHERE m.deleted_at IS NULL ${storeWhereMaster}
       GROUP BY 1
     ),
     sales_agg AS (
       SELECT
         LOWER(COALESCE(NULLIF(TRIM(COALESCE(f.product_type, m.product_type)), ''), 'other')) AS product_type,
         COALESCE(SUM(f.quantity), 0)::bigint AS orders,
         COALESCE(SUM(f.revenue), 0)::numeric AS revenue,
         COALESCE(SUM(f.profit), 0)::numeric AS profit,
         COALESCE(SUM(f.return_amount), 0)::numeric AS return_amount
       FROM (
         SELECT store_id, sku, product_type, quantity, revenue, profit, return_amount
         FROM accounting_sku_monthly ${storeWhereMonthly}
         UNION ALL
         SELECT store_id, sku, product_type, quantity, revenue, profit, return_amount
         FROM accounting_fbm_sku_monthly ${storeWhereMonthly}
       ) f
       LEFT JOIN accounting_sku_master m ON m.store_id = f.store_id AND m.sku = f.sku AND m.deleted_at IS NULL
       GROUP BY 1
     )
     SELECT
       COALESCE(s.product_type, sa.product_type) AS product_type,
       COALESCE(sa.skus, 0) AS skus,
       COALESCE(s.orders, 0) AS orders,
       COALESCE(s.revenue, 0) AS revenue,
       COALESCE(s.profit, 0) AS profit,
       COALESCE(s.return_amount, 0) AS return_amount,
       COALESCE(sa.inventory_qty, 0) AS inventory_qty
     FROM sales_agg s
     FULL OUTER JOIN sku_agg sa ON sa.product_type = s.product_type
     WHERE COALESCE(s.orders, 0) > 0 OR COALESCE(sa.skus, 0) > 0`,
    storeParams
  );

  const map = new Map<string, InternalProductStat>();
  for (const r of rows) {
    const pt = normalizeProductType(r.product_type);
    const orders = Number(r.orders) || 0;
    const revenue = Number(r.revenue) || 0;
    const profit = Number(r.profit) || 0;
    const returnAmt = Math.abs(Number(r.return_amount) || 0);
    const existing = map.get(pt);
    const mergedOrders = (existing?.orders ?? 0) + orders;
    const mergedRevenue = (existing?.revenue ?? 0) + revenue;
    const mergedProfit = (existing?.profit ?? 0) + profit;
    const mergedSkus = (existing?.skus ?? 0) + (Number(r.skus) || 0);
    const mergedInv = (existing?.inventoryQty ?? 0) + (Number(r.inventory_qty) || 0);
    map.set(pt, {
      productType: pt,
      skus: mergedSkus,
      orders: mergedOrders,
      revenue: mergedRevenue,
      profit: mergedProfit,
      marginPct: mergedRevenue > 0 ? Number(((mergedProfit / mergedRevenue) * 100).toFixed(1)) : null,
      avgProfitPerUnit: mergedOrders > 0 ? Number((mergedProfit / mergedOrders).toFixed(2)) : null,
      refundRatePct: mergedRevenue > 0 ? Number(((returnAmt / mergedRevenue) * 100).toFixed(1)) : null,
      inventoryQty: mergedInv,
    });
  }
  return map;
}

export async function loadInternalNicheStats(
  teamId: string,
  storeId?: string | null
): Promise<InternalNicheStat[]> {
  void teamId;
  const storeParams = storeId ? [storeId] : [];
  const storeWhereMaster = storeId ? "AND m.store_id = $1" : "";
  const storeWhereMonthly = storeId ? "WHERE store_id = $1" : "";
  const { rows } = await query<{
    niche: string;
    product_type: string;
    skus: string;
    orders: string;
    revenue: string;
    profit: string;
    return_amount: string;
    inventory_qty: string;
  }>(
    `SELECT
       TRIM(m.niche) AS niche,
       LOWER(COALESCE(NULLIF(TRIM(m.product_type), ''), 'other')) AS product_type,
       COUNT(DISTINCT m.sku)::int AS skus,
       COALESCE(SUM(f.quantity), 0)::bigint AS orders,
       COALESCE(SUM(f.revenue), 0)::numeric AS revenue,
       COALESCE(SUM(f.profit), 0)::numeric AS profit,
       COALESCE(SUM(f.return_amount), 0)::numeric AS return_amount,
       COALESCE(MAX(m.ton_kho), 0)::bigint AS inventory_qty
     FROM accounting_sku_master m
     JOIN (
       SELECT store_id, sku, quantity, revenue, profit, return_amount
       FROM accounting_sku_monthly ${storeWhereMonthly}
       UNION ALL
       SELECT store_id, sku, quantity, revenue, profit, return_amount
       FROM accounting_fbm_sku_monthly ${storeWhereMonthly}
     ) f ON f.store_id = m.store_id AND f.sku = m.sku
     WHERE m.deleted_at IS NULL
       ${storeWhereMaster}
       AND NULLIF(TRIM(m.niche), '') IS NOT NULL
     GROUP BY 1, 2
     HAVING SUM(f.quantity) >= ${storeId ? 3 : 10}
     ORDER BY SUM(f.profit) DESC
     LIMIT 80`,
    storeParams
  );

  return rows.map((r) => {
    const orders = Number(r.orders) || 0;
    const revenue = Number(r.revenue) || 0;
    const profit = Number(r.profit) || 0;
    const returnAmt = Math.abs(Number(r.return_amount) || 0);
    return {
      niche: r.niche.trim(),
      productType: normalizeProductType(r.product_type),
      skus: Number(r.skus) || 0,
      orders,
      revenue,
      profit,
      marginPct: revenue > 0 ? Number(((profit / revenue) * 100).toFixed(1)) : null,
      avgProfitPerUnit: orders > 0 ? Number((profit / orders).toFixed(2)) : null,
      refundRatePct: revenue > 0 ? Number(((returnAmt / revenue) * 100).toFixed(1)) : null,
      inventoryQty: Number(r.inventory_qty) || 0,
    };
  });
}

/**
 * Historical Launch Cohort of NCE SKUs (includes zero-order / failed SKUs to avoid survivorship bias).
 */
export async function loadInternalLaunchCohorts(
  teamId: string,
  storeId?: string | null
): Promise<Map<string, RndLaunchCohort>> {
  void teamId;
  const storeParams = storeId ? [storeId] : [];
  const storeWhereMonthly = storeId ? "WHERE store_id = $1" : "";
  const { rows } = await query<{
    product_type: string;
    sku: string;
    units_90d: string;
    profit_90d: string;
  }>(
    `WITH sku_months AS (
       SELECT
         LOWER(COALESCE(NULLIF(TRIM(COALESCE(f.product_type, m.product_type)), ''), 'other')) AS product_type,
         f.sku,
         (f.year * 12 + f.month) AS ym,
         SUM(f.quantity)::int AS qty,
         SUM(f.profit)::numeric AS profit
       FROM (
         SELECT store_id, sku, product_type, year, month, quantity, profit FROM accounting_sku_monthly ${storeWhereMonthly}
         UNION ALL
         SELECT store_id, sku, product_type, year, month, quantity, profit FROM accounting_fbm_sku_monthly ${storeWhereMonthly}
       ) f
       LEFT JOIN accounting_sku_master m ON m.store_id = f.store_id AND m.sku = f.sku AND m.deleted_at IS NULL
       GROUP BY 1, 2, 3
     ),
     first_month AS (
       SELECT product_type, sku, MIN(ym) AS start_ym
       FROM sku_months
       GROUP BY 1, 2
     ),
     master_all AS (
       SELECT DISTINCT
         LOWER(COALESCE(NULLIF(TRIM(product_type), ''), 'other')) AS product_type,
         sku
       FROM accounting_sku_master
       WHERE deleted_at IS NULL ${storeId ? "AND store_id = $1" : ""}
     )
     SELECT
       ma.product_type,
       ma.sku,
       COALESCE(SUM(sm.qty), 0)::int AS units_90d,
       COALESCE(SUM(sm.profit), 0)::numeric AS profit_90d
     FROM master_all ma
     LEFT JOIN first_month fm ON fm.product_type = ma.product_type AND fm.sku = ma.sku
     LEFT JOIN sku_months sm ON sm.product_type = ma.product_type AND sm.sku = ma.sku
       AND sm.ym BETWEEN fm.start_ym AND fm.start_ym + 2
     GROUP BY 1, 2`,
    storeParams
  );

  const byPt = new Map<string, Array<{ units: number; profit: number }>>();
  for (const r of rows) {
    const pt = normalizeProductType(r.product_type);
    const arr = byPt.get(pt) ?? [];
    arr.push({ units: Number(r.units_90d) || 0, profit: Number(r.profit_90d) || 0 });
    byPt.set(pt, arr);
  }

  const cohorts = new Map<string, RndLaunchCohort>();
  for (const [pt, arr] of byPt.entries()) {
    if (arr.length < 3) continue;
    const totalLaunched = arr.length;
    const zeroOrderCount = arr.filter((x) => x.units === 0).length;
    const breakEvenCount = arr.filter((x) => x.profit >= 150).length;
    const profit500Count = arr.filter((x) => x.profit >= 500).length;
    const unitsArr = arr.map((x) => x.units);

    cohorts.set(pt, {
      productType: pt,
      skuCount: arr.filter((x) => x.units > 0).length,
      totalLaunched,
      zeroOrderCount,
      zeroOrderRatePct: Math.round((zeroOrderCount / totalLaunched) * 100),
      breakEvenCount,
      breakEvenRatePct: Math.round((breakEvenCount / totalLaunched) * 100),
      profit500Count,
      profit500RatePct: Math.round((profit500Count / totalLaunched) * 100),
      p25First90dUnits: Math.round(percentile(unitsArr, 0.25)),
      medianFirst90dUnits: Math.round(median(unitsArr) ?? 0),
      p75First90dUnits: Math.round(percentile(unitsArr, 0.75)),
      source: `Cohort ${totalLaunched} SKU phôi ${pt} (gồm cả ${zeroOrderCount} SKU 0 đơn)`,
    });
  }
  return cohorts;
}

export async function loadSimilarSkuTrends(
  teamId: string,
  niche: string,
  targetProductType: string,
  storeId?: string | null
): Promise<RndSimilarSkuTrend[]> {
  void teamId;
  const pt = normalizeProductType(targetProductType);
  const tokens = niche
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !["gift", "gifts", "for", "and", "the", "with"].includes(t))
    .slice(0, 3);
  if (!tokens.length) return [];

  const ptLike = `%${pt.split(" ")[0]}%`;
  const offset = storeId ? 2 : 1;
  const nicheConds = tokens.map((_, i) => `LOWER(COALESCE(m.niche, '')) LIKE $${i + offset + 1}`);
  const nicheParams = tokens.map((t) => `%${t}%`);
  const params = storeId ? [ptLike, storeId, ...nicheParams] : [ptLike, ...nicheParams];

  const { rows } = await query<{
    sku: string;
    title: string | null;
    image_url: string | null;
    asin: string | null;
    store_name: string | null;
    launched_at: string | null;
    niche: string;
    product_type: string;
    ym: number;
    qty: string;
    profit: string;
  }>(
    `SELECT
       m.sku,
       MAX(NULLIF(TRIM(m.ten_san_pham), '')) AS title,
       MAX(NULLIF(TRIM(m.hinh_anh), '')) AS image_url,
       MAX(NULLIF(TRIM(m.asin), '')) AS asin,
       MAX(s.name) AS store_name,
       MIN(m.created_at)::text AS launched_at,
       COALESCE(m.niche, '') AS niche,
       COALESCE(m.product_type, '') AS product_type,
       (f.year * 12 + f.month)::int AS ym,
       SUM(f.quantity)::int AS qty,
       SUM(f.profit)::numeric AS profit
     FROM accounting_sku_master m
     LEFT JOIN stores s ON s.id = m.store_id
     JOIN (
       SELECT store_id, sku, year, month, quantity, profit FROM accounting_sku_monthly
       UNION ALL
       SELECT store_id, sku, year, month, quantity, profit FROM accounting_fbm_sku_monthly
     ) f ON f.store_id = m.store_id AND f.sku = m.sku
     WHERE m.deleted_at IS NULL
       AND LOWER(COALESCE(m.product_type, '')) LIKE $1
       ${storeId ? "AND m.store_id = $2" : ""}
       AND (${nicheConds.join(" OR ")})
     GROUP BY m.sku, COALESCE(m.niche, ''), COALESCE(m.product_type, ''), (f.year * 12 + f.month)
     ORDER BY ym DESC
     LIMIT 300`,
    params
  ).catch(() => ({ rows: [] }));

  const bySku = new Map<
    string,
    {
      title: string | null;
      imageUrl: string | null;
      asin: string | null;
      storeName: string | null;
      launchedAt: string | null;
      niche: string;
      pt: string;
      months: Array<{ ym: number; qty: number; profit: number }>;
    }
  >();
  let maxYm = 0;
  for (const r of rows) {
    if (r.ym > maxYm) maxYm = r.ym;
    const item = bySku.get(r.sku) ?? {
      title: r.title,
      imageUrl: r.image_url,
      asin: r.asin,
      storeName: r.store_name,
      launchedAt: r.launched_at,
      niche: r.niche,
      pt: normalizeProductType(r.product_type),
      months: [],
    };
    item.months.push({ ym: r.ym, qty: Number(r.qty) || 0, profit: Number(r.profit) || 0 });
    bySku.set(r.sku, item);
  }

  const out: RndSimilarSkuTrend[] = [];
  for (const [sku, info] of bySku.entries()) {
    const totalOrders = info.months.reduce((s, m) => s + m.qty, 0);
    const totalProfit = info.months.reduce((s, m) => s + m.profit, 0);
    const observedMonths = info.months.length;
    const monthsWithSales = info.months.filter((m) => m.qty > 0).length;
    const minYm = info.months.reduce((mn, m) => Math.min(mn, m.ym), maxYm);
    const listingAgeMonths = Math.max(1, maxYm - minYm + 1);
    const activeMonths = observedMonths;
    const med = Math.round(median(info.months.filter((m) => m.qty > 0).map((m) => m.qty)) ?? 0);
    const recent3m = info.months.filter((m) => m.ym >= maxYm - 2).reduce((s, m) => s + m.qty, 0);
    const prior3m = info.months.filter((m) => m.ym >= maxYm - 5 && m.ym < maxYm - 2).reduce((s, m) => s + m.qty, 0);
    const trendPct = prior3m > 0 ? Math.round(((recent3m - prior3m) / prior3m) * 100) : null;
    const trendDirection: RndSimilarSkuTrend["trendDirection"] =
      prior3m === 0 && recent3m > 0
        ? "new_sales"
        : monthsWithSales <= 2 && listingAgeMonths >= 6
          ? "sparse"
          : trendPct == null
            ? "insufficient"
            : trendPct >= 15
              ? "growing"
              : trendPct <= -15
                ? "declining"
                : "stable";

    const cannibalizationRisk: RndSimilarSkuTrend["cannibalizationRisk"] =
      trendDirection === "growing" || recent3m >= 150 ? "high" : trendDirection === "stable" && recent3m >= 50 ? "medium" : "low";
    const cannibalizationNote =
      cannibalizationRisk === "high"
        ? `SKU đang bán mạnh (${recent3m} đơn/3 tháng gần nhất) — concept mới phải nhắm sub-niche/đối tượng khác để tránh tự ăn thịt doanh số.`
        : trendDirection === "declining"
          ? `SKU đang giảm tốc (${trendPct}% so với 3 tháng trước) — phù hợp làm mới thế hệ 2.`
          : trendDirection === "new_sales"
            ? `Mới phát sinh đơn (${recent3m} đơn trong 90 ngày gần nhất; kỳ trước 0 đơn).`
            : "Rủi ro trùng lặp nội bộ thấp.";

    out.push({
      sku,
      title: info.title,
      imageUrl: info.imageUrl,
      asin: info.asin,
      storeName: info.storeName,
      launchedAt: info.launchedAt,
      niche: info.niche,
      productType: info.pt,
      totalOrders,
      totalProfit: Math.round(totalProfit),
      listingAgeMonths,
      activeMonths,
      monthsWithSales,
      observedMonths,
      monthsActive: monthsWithSales,
      medianMonthlyOrders: med,
      recent3mOrders: recent3m,
      prior3mOrders: prior3m,
      trendPct,
      trendDirection,
      cannibalizationRisk,
      cannibalizationNote,
    });
  }
  return out.sort((a, b) => b.totalOrders - a.totalOrders).slice(0, 5);
}

export function classifyPpcEvidence(
  ppcTerm: PpcProvenTerm | null | undefined,
  niche: string,
  targetProductType: string
): { kind: "direct" | "generic_indirect" | "none"; note: string } {
  if (!ppcTerm) {
    return { kind: "none", note: "Chưa có dữ liệu PPC Search Terms liên quan." };
  }
  const termLow = ppcTerm.term.toLowerCase();
  const ptWord = normalizeProductType(targetProductType).split(" ")[0];
  const nicheWords = niche
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4 && !["gift", "gifts", "anniversary", "wedding", "custom", "personalized"].includes(w));

  const hasPt = ptWord.length >= 3 && termLow.includes(ptWord);
  const hasNicheSpecific = nicheWords.some((w) => termLow.includes(w));

  if (hasPt && hasNicheSpecific) {
    return {
      kind: "direct",
      note: `PPC Search Term "${ppcTerm.term}" khớp trực tiếp cả chủ đề (${nicheWords[0]}) và phôi ${targetProductType}: ${ppcTerm.orders} đơn, ACOS ${ppcTerm.acosPct ?? "—"}%.`,
    };
  }
  return {
    kind: "generic_indirect",
    note: `Cảnh báo bằng chứng gián tiếp: Search term "${ppcTerm.term}" (${ppcTerm.orders} đơn, ACOS ${ppcTerm.acosPct ?? "—"}%) là từ khóa chung, chưa chứng minh riêng cho ngách "${niche}" trên phôi ${targetProductType}.`,
  };
}

export async function loadPpcProvenTerms(
  teamId: string,
  ppcStoreId?: string | null
): Promise<PpcProvenTerm[]> {
  const params: unknown[] = ppcStoreId ? [teamId, ppcStoreId] : [teamId];
  const { rows } = await query<{
    customer_search_term: string;
    sku: string | null;
    orders: string;
    sales: string;
    spend: string;
    clicks: string;
  }>(
    `SELECT
       TRIM(customer_search_term) AS customer_search_term,
       MAX(sku) AS sku,
       SUM(orders)::int AS orders,
       SUM(sales)::numeric AS sales,
       SUM(spend)::numeric AS spend,
       SUM(clicks)::int AS clicks
     FROM ppc_sale_kw_summary
     WHERE team_id = $1
       ${ppcStoreId ? "AND store_id = $2" : ""}
       AND orders >= 2
       AND sales > 0
       AND LENGTH(TRIM(customer_search_term)) >= 6
       AND customer_search_term !~ '^B0[A-Z0-9]{8}$'
     GROUP BY 1
     ORDER BY SUM(orders) DESC, SUM(sales) DESC
     LIMIT 35`,
    params
  ).catch(() => ({ rows: [] }));

  return rows.map((r) => {
    const sales = Number(r.sales) || 0;
    const spend = Number(r.spend) || 0;
    return {
      term: r.customer_search_term,
      sku: r.sku,
      orders: Number(r.orders) || 0,
      sales,
      spend,
      clicks: Number(r.clicks) || 0,
      acosPct: sales > 0 ? Number(((spend / sales) * 100).toFixed(1)) : null,
    };
  });
}

export async function findMatchingPpcTermForConcept(
  teamId: string,
  niche: string,
  targetProductType: string,
  ppcStoreId?: string | null
): Promise<PpcProvenTerm | null> {
  const tokens = `${niche} ${targetProductType}`
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 4 && !["gift", "gifts", "custom", "personalized", "with", "from"].includes(t))
    .slice(0, 3);
  if (!tokens.length) return null;

  const offset = ppcStoreId ? 2 : 1;
  const conds = tokens.map((_, i) => `LOWER(customer_search_term) LIKE $${i + offset + 1}`);
  const params: unknown[] = ppcStoreId
    ? [teamId, ppcStoreId, ...tokens.map((t) => `%${t}%`)]
    : [teamId, ...tokens.map((t) => `%${t}%`)];

  const { rows } = await query<{
    customer_search_term: string;
    sku: string | null;
    orders: string;
    sales: string;
    spend: string;
    clicks: string;
  }>(
    `SELECT
       TRIM(customer_search_term) AS customer_search_term,
       MAX(sku) AS sku,
       SUM(orders)::int AS orders,
       SUM(sales)::numeric AS sales,
       SUM(spend)::numeric AS spend,
       SUM(clicks)::int AS clicks
     FROM ppc_sale_kw_summary
     WHERE team_id = $1
       ${ppcStoreId ? "AND store_id = $2" : ""}
       AND orders >= 1
       AND sales > 0
       AND (${conds.join(" OR ")})
     GROUP BY 1
     ORDER BY SUM(orders) DESC, SUM(sales) DESC
     LIMIT 1`,
    params
  ).catch(() => ({ rows: [] }));

  if (!rows.length) return null;
  const r = rows[0];
  const sales = Number(r.sales) || 0;
  const spend = Number(r.spend) || 0;
  return {
    term: r.customer_search_term,
    sku: r.sku,
    orders: Number(r.orders) || 0,
    sales,
    spend,
    clicks: Number(r.clicks) || 0,
    acosPct: sales > 0 ? Number(((spend / sales) * 100).toFixed(1)) : null,
  };
}

/**
 * Deduplicate raw Child ASIN rows by parentAsin so variations sharing the same
 * parent-level sales/reviews are NEVER summed multiple times (P0 fix).
 */
export function deduplicateByParentAsin(
  items: RndRefAsin[]
): {
  deduped: RndRefAsin[];
  totalSales: number;
  parentAsinsCount: number;
  childAsinsCount: number;
  dedupNote: string | null;
} {
  const byParent = new Map<string, { best: RndRefAsin; children: number }>();
  for (const item of items) {
    const parentKey = item.parentAsin?.trim() || item.asin;
    const cur = byParent.get(parentKey);
    if (!cur) {
      byParent.set(parentKey, { best: { ...item, childCountInCluster: 1 }, children: 1 });
    } else {
      cur.children += 1;
      if (item.monthlySales > cur.best.monthlySales) {
        cur.best = { ...item, childCountInCluster: cur.children };
      } else {
        cur.best.childCountInCluster = cur.children;
      }
    }
  }

  const deduped = Array.from(byParent.values())
    .map((x) => x.best)
    .sort((a, b) => b.monthlySales - a.monthlySales);

  const totalSales = deduped.reduce((s, a) => s + a.monthlySales, 0);
  const childAsinsCount = items.length;
  const parentAsinsCount = deduped.length;
  const dupCount = childAsinsCount - parentAsinsCount;
  const dedupNote =
    dupCount > 0
      ? `Đã loại trùng ${dupCount} biến thể Child ASIN dùng chung Parent ASIN (chỉ tính 1 lần/Parent từ ${childAsinsCount} dòng -> ${parentAsinsCount} Parent độc lập).`
      : null;

  return { deduped, totalSales, parentAsinsCount, childAsinsCount, dedupNote };
}

export async function loadMarketClusters(teamId: string): Promise<{
  clusters: MarketCluster[];
  rawNicheRowsCount: number;
  rawNrRowsCount: number;
  dedupedRemovedCount: number;
}> {
  const { rows: nicheRows } = await query<{
    niche: string;
    product_type: string;
    asin: string;
    parent_asin: string | null;
    title: string;
    image_url: string | null;
    monthly_sales: number | null;
    bsr: number | null;
    review_count: number | null;
    price: number | null;
    created_at: string;
  }>(
    `SELECT
       COALESCE(NULLIF(TRIM(i.niche), ''), NULLIF(TRIM(i.data->'classification'->>'niche'), ''), NULLIF(TRIM(x.seed_keyword), ''), 'General POD') AS niche,
       LOWER(COALESCE(NULLIF(TRIM(i.data->'classification'->>'productType'), ''), 'other')) AS product_type,
       i.asin,
       NULLIF(TRIM(i.data->'metrics'->>'parentAsin'), '') AS parent_asin,
       COALESCE(NULLIF(i.data->'metrics'->>'title', ''), NULLIF(i.data->'hit'->>'title', ''), i.asin) AS title,
       COALESCE(NULLIF(i.data->'metrics'->>'image', ''), NULLIF(i.data->'hit'->>'image', '')) AS image_url,
       i.monthly_sales,
       NULLIF(i.data->'metrics'->>'bsr', '')::int AS bsr,
       NULLIF(i.data->'metrics'->>'reviews', '')::int AS review_count,
       NULLIF(i.data->'metrics'->>'price', '')::numeric AS price,
       x.created_at::text AS created_at
     FROM (
       SELECT DISTINCT ON (i.asin) i.run_id, i.asin, r.seed_keyword, r.created_at
       FROM niche_research_items i
       JOIN niche_research_runs r ON r.id = i.run_id
       WHERE r.team_id = $1
         AND COALESCE(i.monthly_sales, 0) >= 30
       ORDER BY i.asin, i.monthly_sales DESC NULLS LAST, r.created_at DESC
     ) x
     JOIN niche_research_items i ON i.run_id = x.run_id AND i.asin = x.asin`,
    [teamId]
  );

  const { rows: nrRows } = await query<{
    asin: string;
    parent_asin: string | null;
    title: string;
    image_url: string | null;
    monthly_sales: number | null;
    bsr: number | null;
    review_count: number | null;
    price: number | null;
    niche_tag: string | null;
    product_type: string | null;
    snapshot_date: string;
  }>(
    `SELECT
       i.asin,
       NULLIF(TRIM(i.data->'metrics'->>'parentAsin'), '') AS parent_asin,
       COALESCE(NULLIF(i.data->'metrics'->>'title', ''), NULLIF(i.data->'hit'->>'title', ''), i.asin) AS title,
       COALESCE(NULLIF(i.data->'metrics'->>'image', ''), NULLIF(i.data->'hit'->>'image', '')) AS image_url,
       NULLIF(i.data->'metrics'->>'monthlySales', '')::int AS monthly_sales,
       NULLIF(i.data->'metrics'->>'bsr', '')::int AS bsr,
       NULLIF(i.data->'metrics'->>'reviews', '')::int AS review_count,
       NULLIF(i.data->'metrics'->>'price', '')::numeric AS price,
       NULLIF(TRIM(i.data->'classification'->>'niche'), '') AS niche_tag,
       LOWER(COALESCE(NULLIF(TRIM(i.data->'classification'->>'productType'), ''), 'other')) AS product_type,
       x.started_at::date::text AS snapshot_date
     FROM (
       SELECT DISTINCT ON (i.asin) i.run_id, i.asin, r.started_at
       FROM nr_items i
       JOIN nr_runs r ON r.id = i.run_id
       WHERE r.started_at >= (now() - INTERVAL '14 days')
       ORDER BY i.asin, r.started_at DESC
     ) x
     JOIN nr_items i ON i.run_id = x.run_id AND i.asin = x.asin`,
    []
  );

  const grouped = new Map<
    string,
    {
      niche: string;
      productType: string;
      rawAsins: Map<string, RndRefAsin>;
      nrHits: number;
      latestSnapshot: string | null;
      sources: Set<string>;
    }
  >();

  const pushItem = (niche: string, productTypeRaw: string, asinData: RndRefAsin, isNr: boolean) => {
    const pt = normalizeProductType(productTypeRaw);
    const key = `${niche.toLowerCase()}::${pt}`;
    let g = grouped.get(key);
    if (!g) {
      g = {
        niche,
        productType: pt,
        rawAsins: new Map(),
        nrHits: 0,
        latestSnapshot: asinData.snapshotAt,
        sources: new Set(),
      };
      grouped.set(key, g);
    }
    g.sources.add(asinData.source);
    if (isNr) g.nrHits += 1;
    if (asinData.snapshotAt && (!g.latestSnapshot || asinData.snapshotAt > g.latestSnapshot)) {
      g.latestSnapshot = asinData.snapshotAt;
    }
    const prev = g.rawAsins.get(asinData.asin);
    if (!prev || asinData.monthlySales > prev.monthlySales) {
      g.rawAsins.set(asinData.asin, asinData);
    }
  };

  for (const r of nicheRows) {
    pushItem(
      r.niche,
      r.product_type,
      {
        asin: r.asin,
        parentAsin: r.parent_asin,
        title: r.title,
        imageUrl: r.image_url,
        monthlySales: Number(r.monthly_sales) || 0,
        bsr: r.bsr ? Number(r.bsr) : null,
        reviews: r.review_count != null ? Number(r.review_count) : null,
        price: r.price != null ? Number(r.price) : null,
        productType: normalizeProductType(r.product_type),
        relevance: "direct",
        source: "Niche Research",
        snapshotAt: r.created_at,
      },
      false
    );
  }

  for (const r of nrRows) {
    const niche = r.niche_tag?.trim() || "Hot New Releases";
    pushItem(
      niche,
      r.product_type || "other",
      {
        asin: r.asin,
        parentAsin: r.parent_asin,
        title: r.title,
        imageUrl: r.image_url,
        monthlySales: Number(r.monthly_sales) || 0,
        bsr: r.bsr ? Number(r.bsr) : null,
        reviews: r.review_count != null ? Number(r.review_count) : null,
        price: r.price != null ? Number(r.price) : null,
        productType: normalizeProductType(r.product_type),
        relevance: "direct",
        source: "New Releases",
        snapshotAt: r.snapshot_date,
      },
      true
    );
  }

  const clusters: MarketCluster[] = [];
  let dedupedRemovedCount = 0;

  for (const g of grouped.values()) {
    const rawList = Array.from(g.rawAsins.values());
    const { deduped, totalSales, parentAsinsCount, childAsinsCount, dedupNote } = deduplicateByParentAsin(rawList);
    dedupedRemovedCount += Math.max(0, childAsinsCount - parentAsinsCount);

    const refAsins = deduped.slice(0, 10);
    const refAsinsTotalSales = refAsins.reduce((s, a) => s + a.monthlySales, 0);
    const prices = deduped.map((a) => a.price).filter((p): p is number => p !== null && p > 0);
    const salesArr = deduped.map((a) => a.monthlySales).filter((s) => s > 0);
    const revArr = deduped.map((a) => a.reviews).filter((rv): rv is number => rv !== null);
    const newWinners = deduped.filter((a) => a.monthlySales >= 50 && (a.reviews ?? 999) < 100).length;

    clusters.push({
      niche: g.niche,
      productType: g.productType,
      totalSales,
      clusterAsinCount: parentAsinsCount,
      parentAsinsCount,
      childAsinsCount,
      dedupNote,
      refAsinsTotalSales,
      medianPrice: median(prices),
      medianSales: median(salesArr),
      avgReviews: revArr.length ? Math.round(revArr.reduce((s, v) => s + v, 0) / revArr.length) : null,
      nrHits: g.nrHits,
      newWinners,
      snapshotAt: g.latestSnapshot,
      source: Array.from(g.sources).join(" + "),
      refAsins,
    });
  }

  return {
    clusters: clusters.sort((a, b) => b.totalSales - a.totalSales),
    rawNicheRowsCount: nicheRows.length,
    rawNrRowsCount: nrRows.length,
    dedupedRemovedCount,
  };
}

function detectOccasionTag(text: string): string | null {
  if (/\b(christmas|xmas|santa|nativity|tree ornament|holiday ornament)\b/i.test(text)) return "christmas";
  if (/\b(halloween|spooky|witchy|trick or treat)\b/i.test(text)) return "halloween";
  if (/\b(thanksgiving|turkey|grateful|harvest|friendsgiving)\b/i.test(text)) return "thanksgiving";
  if (/\b(valentine|galentine)\b/i.test(text)) return "valentine";
  if (/\b(easter|bunny)\b/i.test(text)) return "easter";
  if (/\b(st\.?\s*patrick|shamrock|leprechaun)\b/i.test(text)) return "st_patrick";
  return null;
}

export function classifyAsinAgainstConcept(
  ref: RndRefAsin,
  concept: { targetProductType: string; occasion?: string | null; title?: string }
): RndRefAsin {
  const titleLow = ref.title.toLowerCase();
  const conceptLow = `${concept.title ?? ""} ${concept.occasion ?? ""}`.toLowerCase();

  // Detect multipack (e.g., 8-pack, 6 pack, set of 12)
  const packMatch = titleLow.match(/\b(\d+)\s*[-\s]?(pack|pcs|pieces|set)\b|\bset\s+of\s+(\d+)\b/i);
  const packSize = packMatch ? Number(packMatch[1] || packMatch[3]) : 1;

  // Detect occasion mismatch uniformly across all seasonal events (Halloween vs Christmas, Thanksgiving vs Christmas, etc.)
  const asinOccasion = detectOccasionTag(titleLow);
  const conceptOccasion = detectOccasionTag(conceptLow);
  const occasionMismatch = Boolean(conceptOccasion && asinOccasion && conceptOccasion !== asinOccasion);

  // Detect material mismatch (Wooden vs Ceramic/Glass/Acrylic)
  const targetLow = concept.targetProductType.toLowerCase();
  const materialMismatch =
    (targetLow.includes("wood") && /\b(ceramic|porcelain|stained glass|acrylic|metal)\b/i.test(titleLow)) ||
    (targetLow.includes("ceramic") && /\b(wooden|wood|acrylic|stained glass)\b/i.test(titleLow)) ||
    (targetLow.includes("glass") && /\b(wooden|wood|ceramic|acrylic)\b/i.test(titleLow));

  const reasons: string[] = [];
  let matchKind: RndRefAsin["matchKind"] = "direct";
  if (occasionMismatch) {
    matchKind = "indirect_occasion";
    reasons.push("Khác sự kiện");
  }
  if (materialMismatch) {
    if (matchKind === "direct") matchKind = "indirect_material";
    reasons.push("Khác vật liệu");
  }
  if (packSize > 1) {
    if (matchKind === "direct") matchKind = "multipack";
    reasons.push(`${packSize}-Pack (cần chuẩn hóa giá/đơn vị)`);
  }

  return {
    ...ref,
    relevance: occasionMismatch ? "indirect" : ref.relevance,
    matchKind,
    packSize: packSize > 1 ? packSize : null,
    matchNote: reasons.length ? reasons.join(" · ") : "Khớp phôi & ngữ cảnh",
  };
}

export function splitDirectAndIndirectMarket(
  market: RndMarketEvidenceBlock | null,
  concept: { targetProductType: string; occasion?: string | null; title?: string }
): { directMarket: RndMarketEvidenceBlock | null; referenceMarket: RndMarketEvidenceBlock | null } {
  if (!market) return { directMarket: null, referenceMarket: null };
  const classified = market.refAsins.map((r) => classifyAsinAgainstConcept(r, concept));
  const directRefs = classified.filter((r) => r.matchKind === "direct" || r.matchKind === "multipack");
  const indirectRefs = classified.filter((r) => r.matchKind !== "direct");

  // If NONE of the ASINs match the concept's occasion (e.g., all are Christmas for a Thanksgiving concept),
  // do NOT treat the cluster's sales as directMarket!
  if (directRefs.length === 0) {
    return {
      directMarket: null,
      referenceMarket: {
        ...market,
        relevance: "indirect",
        refAsins: classified,
        note: `Thị trường tham chiếu gián tiếp (${classified.length} ASIN) — khác sự kiện/vật liệu so với concept, KHÔNG tính làm nhu cầu trực tiếp.`,
      },
    };
  }

  // If all refs are direct, keep directMarket (still annotate any multipack/material notes)
  return {
    directMarket: {
      ...market,
      refAsins: directRefs,
    },
    referenceMarket:
      indirectRefs.length > 0
        ? {
          ...market,
          relevance: "indirect",
          refAsins: indirectRefs,
          note: `${indirectRefs.length} ASIN tham chiếu gián tiếp (khác sự kiện hoặc vật liệu).`,
        }
        : null,
  };
}

/**
 * MW02: Classify each ASIN's physical base, theme, art style & explicit occasion BEFORE clustering.
 */
export function classifyAsinAttributes(a: RndRefAsin): {
  productFamily: string;
  baseProduct: string;
  theme: string;
  artStyle: string;
  explicitOccasion: string | null;
} {
  const low = a.title.toLowerCase();
  const productFamily = normalizeProductType(a.productType);
  const baseProduct = low.includes("stained glass") || low.includes("suncatcher")
    ? "Stained-Glass Acrylic Ornament / Suncatcher"
    : low.includes("acrylic")
      ? "Acrylic Ornament"
      : low.includes("ceramic")
        ? "Ceramic Ornament"
        : low.includes("wooden") || low.includes("wood")
          ? "Wooden Ornament"
          : low.includes("crystal") || low.includes("glass")
            ? "Glass Ornament"
            : productFamily;

  const explicitOccasion = low.includes("christmas") || low.includes("xmas")
    ? "Christmas"
    : low.includes("halloween")
      ? "Halloween"
      : low.includes("valentine")
        ? "Valentine's Day"
        : low.includes("patrick")
          ? "St. Patrick's Day"
          : low.includes("easter")
            ? "Easter"
            : low.includes("memorial") || low.includes("sympathy")
              ? "Memorial"
              : null;

  const theme = low.includes("memorial")
    ? "Pet Memorial"
    : low.includes("book") && low.includes("cat")
      ? "Black Cat & Book Lover"
      : low.includes("highland cow")
        ? "Highland Cow"
        : low.includes("first christmas married") || low.includes("newlywed")
          ? "First Christmas Married"
          : low.includes("cat")
            ? "Cat Lovers"
            : a.productType || productFamily;

  const artStyle = low.includes("stained glass")
    ? "Stained Glass / Faux-Tiffany"
    : low.includes("gothic") || low.includes("witchy")
      ? "Gothic / Dark Academia"
      : low.includes("watercolor")
        ? "Watercolor"
        : low.includes("2 side") || low.includes("double-sided")
          ? "2-Side Printed Illustration"
          : "Standard Illustration";

  return { productFamily, baseProduct, theme, artStyle, explicitOccasion };
}

/**
 * MW04, MW05, MW07, MW08: Compute separated Base Market Sales, Direct Niche Sales, Art Wave Sales,
 * plus strict Occasion & Growth verification flags.
 */
export function classifyKeywordTier(
  term: string,
  baseProduct: string,
  theme: string
): "base" | "niche" | "art" {
  const low = term.toLowerCase();
  const baseWords = ["acrylic", "stained glass", "ceramic", "wooden", "wood", "crystal", "glass", "suncatcher", "tumbler", "stone", "mug", "blanket"];
  const themeWords = theme.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 3);
  const artWords = ["stained glass", "gothic", "crescent", "moon", "bookshelf", "book stack", "watercolor", "floral", "angel", "vintage", "tiffany"];

  const hasBase = baseWords.some((w) => low.includes(w)) || baseProduct.toLowerCase().split(/[^a-z0-9]+/).some((w) => w.length >= 4 && low.includes(w));
  const hasTheme = themeWords.some((w) => low.includes(w));
  const hasArt = artWords.some((w) => low.includes(w));

  if ((hasBase && hasTheme) || (hasArt && hasTheme)) return "art";
  if (hasBase && !hasTheme) return "base";
  return "niche";
}

export function computeMarketWaveMetrics(params: {
  allParentAsins: RndRefAsin[];
  directAsins: RndRefAsin[];
  relatedAsins: RndRefAsin[];
  productFamily: string;
  baseProduct: string;
  theme: string;
  artStyle: string;
  nrHits: number;
  hasDirectH10Sv?: boolean;
  waveStream?: "high_demand" | "emerging" | "base_wave" | "art_wave";
}): NonNullable<RndMarketEvidenceBlock["marketWaveMetrics"]> {
  // Strict Base Wave matching by material/form — NEVER fall back to broad productFamily
  const bpLow = params.baseProduct.toLowerCase();
  const targetMatKey = bpLow.includes("acrylic") || bpLow.includes("stained glass") || bpLow.includes("suncatcher")
    ? "acrylic"
    : bpLow.includes("ceramic")
      ? "ceramic"
      : bpLow.includes("wood") || bpLow.includes("mdf")
        ? "wood"
        : bpLow.includes("crystal") || bpLow.includes("glass")
          ? "glass"
          : bpLow.includes("stone")
            ? "stone"
            : bpLow.includes("tumbler")
              ? "tumbler"
              : normalizeProductType(params.productFamily);

  const baseAsins = params.allParentAsins.filter((a) => {
    const cls = classifyAsinAttributes(a);
    const cb = cls.baseProduct.toLowerCase();
    const titleLow = a.title.toLowerCase();
    if (targetMatKey === "acrylic") return cb.includes("acrylic") || cb.includes("suncatcher") || titleLow.includes("stained glass");
    if (targetMatKey === "ceramic") return cb.includes("ceramic");
    if (targetMatKey === "wood") return cb.includes("wood");
    if (targetMatKey === "glass") return cb.includes("glass") && !cb.includes("stained glass");
    return cb.includes(targetMatKey) || cls.productFamily === targetMatKey;
  });
  const baseMarketSales = baseAsins.length > 0 ? baseAsins.reduce((s, a) => s + a.monthlySales, 0) : null;

  // Strict Niche Wave matching by theme tokens
  const themeTokens = params.theme.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 3 && !["gift", "gifts", "decor", "for", "and", "the"].includes(t));
  const nicheAsins = params.allParentAsins.filter((a) => {
    const low = a.title.toLowerCase();
    return themeTokens.length > 0 ? themeTokens.some((t) => low.includes(t)) : true;
  });
  const relatedClusterSales = nicheAsins.length > 0 ? nicheAsins.reduce((s, a) => s + a.monthlySales, 0) : null;

  // Direct Intersection: Base Wave ∩ Niche Wave (consistent with directAsins)
  const directIntersectionAsins = params.directAsins.filter((a) => baseAsins.some((b) => b.asin === a.asin));
  const effectiveDirectAsins = directIntersectionAsins.length > 0 ? directIntersectionAsins : [];
  const directNicheSales = effectiveDirectAsins.length > 0
    ? effectiveDirectAsins.reduce((s, a) => s + a.monthlySales, 0)
    : null;

  const artTokens = params.artStyle.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 4 && !["style", "flat", "illustration", "design"].includes(t));
  const artAsins = params.allParentAsins.filter((a) => {
    const low = a.title.toLowerCase();
    return artTokens.some((t) => low.includes(t));
  });
  const artWaveSales = artAsins.length > 0 ? artAsins.reduce((s, a) => s + a.monthlySales, 0) : null;

  // MW07: Only verify occasion if explicitly present in direct/related ASIN titles
  const occasionCounts = new Map<string, number>();
  for (const a of [...effectiveDirectAsins, ...nicheAsins]) {
    const occ = classifyAsinAttributes(a).explicitOccasion;
    if (occ) occasionCounts.set(occ, (occasionCounts.get(occ) ?? 0) + 1);
  }
  const topOcc = Array.from(occasionCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

  // MW08: Low review + high sales is NOT proof of fast growth unless NR rank history exists
  const growthVerified = params.nrHits > 0;
  const growthNote = growthVerified
    ? `Có ${params.nrHits} mẫu trong Hot New Releases (có tín hiệu tăng trưởng thực).`
    : "Chưa đủ dữ liệu lịch sử BSR/NR để kết luận tốc độ tăng trưởng (review thấp + sales cao chỉ là tín hiệu đáng chú ý).";

  // Wave ID & L1..L4 Maturity Level
  const rawId = `${targetMatKey}_${params.theme}`.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 28);
  const waveId = `MW-${rawId}`;
  let maturityLevel: "L1" | "L2" | "L3" | "L4" = "L1";
  let maturityLabel = "L1 · Signal (Mới có tín hiệu)";
  if (effectiveDirectAsins.length >= 2 && params.hasDirectH10Sv) {
    if (growthVerified || topOcc) {
      maturityLevel = "L4";
      maturityLabel = "L4 · R&D Ready (Đủ bằng chứng thị trường đề xuất Phôi + Art)";
    } else {
      maturityLevel = "L3";
      maturityLabel = "L3 · Validated Wave (Đủ đối thủ trực tiếp & H10)";
    }
  } else if (baseAsins.length >= 1 && nicheAsins.length >= 1) {
    maturityLevel = "L2";
    maturityLabel = "L2 · Candidate Wave (Sóng tiềm năng — Cần kiểm chứng thêm)";
  }

  const waveStream = params.waveStream ?? (growthVerified ? "emerging" : "high_demand");
  const marketOppKind: "Art Opportunity" | "Base Opportunity" | "Base + Art Opportunity" =
    waveStream === "art_wave" || ((baseMarketSales ?? 0) >= 5000 && artAsins.length >= 2)
      ? "Art Opportunity"
      : waveStream === "base_wave" || waveStream === "emerging"
        ? "Base Opportunity"
        : "Base + Art Opportunity";

  return {
    waveId,
    waveStream,
    marketOppKind,
    maturityLevel,
    maturityLabel,
    baseMarketSales,
    directNicheSales,
    artWaveSales,
    relatedClusterSales,
    baseWave: { asins: baseAsins.map((a) => a.asin), sales: baseMarketSales },
    nicheWave: { asins: nicheAsins.map((a) => a.asin), sales: relatedClusterSales },
    artWave: { asins: artAsins.map((a) => a.asin), sales: artWaveSales },
    growthVerified,
    growthNote,
    occasionVerified: topOcc,
    levels: {
      productFamily: params.productFamily,
      baseProduct: params.baseProduct,
      theme: params.theme,
      art: params.artStyle,
      occasion: topOcc ?? "Chưa xác minh",
    },
  };
}

/**
 * MW06: Filter H10 keywords strictly for relevance to the proposed concept's theme & base.
 */
export function filterRelevantH10Keywords<T extends { term: string; searchVolume: number | null }>(
  keywords: T[],
  concept: { title: string; subNiche: string; targetProductType: string }
): T[] {
  const stop = new Set([
    "the", "and", "for", "with", "gift", "gifts", "decor", "ornament", "ornaments",
    "christmas", "xmas", "personalized", "custom", "2026", "2027", "keepsake", "style",
    "printed", "side", "tree", "funny", "cute", "unique", "holiday",
  ]);
  const coreTokens = `${concept.title} ${concept.subNiche}`
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !stop.has(t));

  if (coreTokens.length === 0) return keywords;

  const isMemorial = `${concept.title} ${concept.subNiche}`.toLowerCase().includes("memorial");
  return keywords.filter((k) => {
    const low = k.term.toLowerCase();
    if (!isMemorial && (low.includes("memorial") || low.includes("sympathy") || low.includes("passing") || low.includes("bereavement") || low.includes("wind chimes"))) {
      return false;
    }
    return coreTokens.some((t) => low.includes(t));
  });
}

export async function queryDirectMarketForConcept(
  teamId: string,
  params: { niche: string; targetProductType: string; keywords?: string[] }
): Promise<RndMarketEvidenceBlock | null> {
  const normPt = normalizeProductType(params.targetProductType);
  const stopWords = new Set([
    "gift", "gifts", "for", "the", "and", "with", "custom", "personalized", "style",
    "hanging", "decor", "ornament", "ornaments", "acrylic", "wood", "wooden",
    "ceramic", "glass", "stained", "suncatcher", "window", "puzzle", "jigsaw",
    "christmas", "xmas", "holiday", "funny", "keepsake", "home", "wall", "table",
  ]);
  const nicheTokens = params.niche
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !stopWords.has(t));
  const extraTokens = (params.keywords ?? [])
    .join(" ")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !stopWords.has(t));
  const tokens = Array.from(new Set(nicheTokens.length > 0 ? nicheTokens : extraTokens)).slice(0, 4);

  if (!tokens.length) return null;

  const ptPattern = `%${normPt.split(" ")[0]}%`;
  const kwConditions = tokens.map(
    (_, idx) =>
      `(LOWER(COALESCE(i.data->'metrics'->>'title', i.data->'hit'->>'title', '')) LIKE $${idx + 3} OR LOWER(COALESCE(i.niche, '')) LIKE $${idx + 3} OR LOWER(COALESCE(r.seed_keyword, '')) LIKE $${idx + 3})`
  );
  const kwParams = tokens.map((t) => `%${t}%`);

  const { rows } = await query<{
    asin: string;
    parent_asin: string | null;
    title: string;
    image_url: string | null;
    monthly_sales: number | null;
    bsr: number | null;
    review_count: number | null;
    price: number | null;
    product_type: string | null;
    created_at: string;
  }>(
    `SELECT
       i.asin,
       NULLIF(TRIM(i.data->'metrics'->>'parentAsin'), '') AS parent_asin,
       COALESCE(NULLIF(i.data->'metrics'->>'title', ''), NULLIF(i.data->'hit'->>'title', ''), i.asin) AS title,
       COALESCE(NULLIF(i.data->'metrics'->>'image', ''), NULLIF(i.data->'hit'->>'image', '')) AS image_url,
       i.monthly_sales,
       NULLIF(i.data->'metrics'->>'bsr', '')::int AS bsr,
       NULLIF(i.data->'metrics'->>'reviews', '')::int AS review_count,
       NULLIF(i.data->'metrics'->>'price', '')::numeric AS price,
       LOWER(COALESCE(NULLIF(TRIM(i.data->'classification'->>'productType'), ''), 'other')) AS product_type,
       r.created_at::text AS created_at
     FROM niche_research_items i
     JOIN niche_research_runs r ON r.id = i.run_id
     WHERE r.team_id = $1
       AND (
         LOWER(COALESCE(i.data->'classification'->>'productType', '')) LIKE $2
         OR LOWER(COALESCE(i.data->'metrics'->>'title', i.data->'hit'->>'title', '')) LIKE $2
       )
       AND (${kwConditions.join(" OR ")})
     ORDER BY i.monthly_sales DESC NULLS LAST`,
    [teamId, ptPattern, ...kwParams]
  );

  const minHits = tokens.length >= 2 ? 2 : 1;
  const matchedRows = rows.filter((r) => {
    const low = r.title.toLowerCase();
    const hits = tokens.filter((t) => low.includes(t)).length;
    return hits >= minHits;
  });

  if (!matchedRows.length) return null;

  const rawItems: RndRefAsin[] = matchedRows.map((r) => ({
    asin: r.asin,
    parentAsin: r.parent_asin,
    title: r.title,
    imageUrl: r.image_url,
    monthlySales: Number(r.monthly_sales) || 0,
    bsr: r.bsr ? Number(r.bsr) : null,
    reviews: r.review_count != null ? Number(r.review_count) : null,
    price: r.price != null ? Number(r.price) : null,
    productType: normalizeProductType(r.product_type),
    relevance: "direct" as const,
    source: "Niche Research (Direct)",
    snapshotAt: r.created_at,
  }));

  const { deduped, totalSales, parentAsinsCount, childAsinsCount, dedupNote } = deduplicateByParentAsin(rawItems);
  const refAsins = deduped.slice(0, 4);
  const salesArr = deduped.map((a) => a.monthlySales).filter((s) => s > 0);
  const priceArr = deduped.map((a) => a.price).filter((p): p is number => p !== null && p > 0);
  const revArr = deduped.map((a) => a.reviews).filter((rv): rv is number => rv !== null);
  const refAsinsTotalSales = refAsins.reduce((s, a) => s + a.monthlySales, 0);
  const newWinners = deduped.filter((a) => a.monthlySales >= 50 && (a.reviews ?? 999) < 100).length;

  return {
    relevance: "direct",
    productType: normPt,
    totalMonthlySales: totalSales,
    clusterAsinCount: parentAsinsCount,
    parentAsinsCount,
    childAsinsCount,
    dedupNote,
    refAsinsTotalSales,
    refAsinsCount: refAsins.length,
    medianPrice: median(priceArr),
    medianSales: median(salesArr),
    avgReviews: revArr.length ? Math.round(revArr.reduce((s, v) => s + v, 0) / revArr.length) : null,
    nrHits: 0,
    newWinners,
    snapshotAt: deduped[0]?.snapshotAt ?? null,
    source: "Niche Research",
    note: dedupNote
      ? `${parentAsinsCount} Parent ASIN độc lập (${childAsinsCount} dòng) khớp từ khóa ${tokens.join(", ")}.`
      : `Dữ liệu thị trường trực tiếp cho phôi ${normPt} (${parentAsinsCount} Parent ASIN).`,
    refAsins,
  };
}

function classifyMarketStage(m: MarketCluster | null): {
  stage: RndEvidence["marketStage"];
  reason: string;
} {
  if (!m) return { stage: "unknown", reason: "Chưa có snapshot thị trường cho cụm này." };
  if (m.newWinners >= 3 && (m.avgReviews ?? 999) < 150) {
    return {
      stage: "growing",
      reason: `Có ${m.newWinners} Parent ASIN mới (<100 review) đạt >=50 sales/tháng, review TB ${m.avgReviews ?? "—"}.`,
    };
  }
  if (m.newWinners >= 1 && m.newWinners < 3) {
    return {
      stage: "emerging",
      reason: `Mới xuất hiện ${m.newWinners} Parent ASIN tăng trưởng sớm (<100 review).`,
    };
  }
  if (m.totalSales >= 1000 && (m.avgReviews ?? 0) >= 300) {
    return {
      stage: "mature",
      reason: `Tổng sales ${m.totalSales.toLocaleString("en-US")}/th nhưng review TB cao (${m.avgReviews}), cần góc thiết kế khác biệt.`,
    };
  }
  return { stage: "validated", reason: `Cụm có ${m.parentAsinsCount} Parent ASIN bán ${m.totalSales.toLocaleString("en-US")}/tháng.` };
}

function scoreNormalized(components: RndScoreComponent[]): {
  score: number | null;
  availableWeight: number;
  totalWeight: number;
} {
  let totalWeight = 0;
  let availableWeight = 0;
  let weightedSum = 0;

  for (const c of components) {
    totalWeight += c.maxScore;
    if (c.state !== "unknown" && c.score !== null) {
      availableWeight += c.maxScore;
      weightedSum += c.score;
    }
  }
  if (availableWeight < 30) {
    return { score: null, availableWeight, totalWeight };
  }
  return {
    score: Math.round((weightedSum / availableWeight) * 100),
    availableWeight,
    totalWeight,
  };
}

export function buildLaunchRampForecast(params: {
  directMarket: RndMarketEvidenceBlock | null;
  contributionPerUnit: number | null;
  launchCohort?: RndLaunchCohort | null;
  lifecycleStatus?: RndEventLifecycleStatus | null;
  demandPattern?: RndTaxonomy["demandPattern"];
  daysUntilEvent?: number | null;
  fixedLaunchCost?: number;
}): RndForecast {
  const weights: [number, number, number] = [0.35, 0.7, 1.0];
  const fixedCost = params.fixedLaunchCost ?? 150;
  const cpu = params.contributionPerUnit;
  const breakEvenUnits = cpu && cpu > 0 ? Math.ceil(fixedCost / cpu) : null;

  // P0.3: Never project upward Launch Ramp after an event has passed or missed launch deadline
  if (params.lifecycleStatus === "expired" || params.lifecycleStatus === "late_season") {
    return {
      scenarios: null,
      nullReason: "Sự kiện đã qua hoặc đã quá hạn launch — không áp dụng dự báo tăng trưởng sau peak.",
      breakEvenUnits,
      baselineSource: null,
      monthlyRampWeights: weights,
    };
  }

  if (params.demandPattern === "seasonal" && params.daysUntilEvent != null && params.daysUntilEvent < 45) {
    return {
      scenarios: null,
      nullReason: `Chỉ còn ${params.daysUntilEvent} ngày tới ngày lễ — nhu cầu sẽ giảm mạnh sau peak, không dùng ramp 90 ngày.`,
      breakEvenUnits,
      baselineSource: null,
      monthlyRampWeights: weights,
    };
  }

  if (!cpu || cpu <= 0) {
    return {
      scenarios: null,
      nullReason: "Chưa có lãi đóng góp/đơn (Accounting) dương cho phôi đích để tính dự báo lợi nhuận.",
      breakEvenUnits: null,
      baselineSource: null,
      monthlyRampWeights: weights,
    };
  }

  // P0.4: Prefer NCE's own Historical Launch Cohort (>= 3 launched SKUs on this productType)
  if (params.launchCohort && params.launchCohort.skuCount >= 3) {
    const c = params.launchCohort;
    return {
      scenarios: [
        {
          label: "Thận trọng",
          units90d: c.p25First90dUnits,
          profit90d: Math.round(c.p25First90dUnits * cpu - fixedCost),
          assumptions: `P25 doanh số 90 ngày đầu của ${c.skuCount} SKU mới cùng phôi ${c.productType} tại NCE − $${fixedCost} chi phí launch`,
        },
        {
          label: "Cơ sở",
          units90d: c.medianFirst90dUnits,
          profit90d: Math.round(c.medianFirst90dUnits * cpu - fixedCost),
          assumptions: `Trung vị 90 ngày đầu của ${c.skuCount} SKU mới cùng phôi ${c.productType} tại NCE − $${fixedCost} chi phí launch`,
        },
        {
          label: "Tích cực",
          units90d: c.p75First90dUnits,
          profit90d: Math.round(c.p75First90dUnits * cpu - fixedCost),
          assumptions: `P75 doanh số 90 ngày đầu của ${c.skuCount} SKU mới cùng phôi ${c.productType} tại NCE − $${fixedCost} chi phí launch`,
        },
      ],
      nullReason: null,
      breakEvenUnits,
      baselineSource: c.source,
      monthlyRampWeights: weights,
    };
  }

  // Fallback only when directMarket exists AND competitor avgReviews is reasonable (< 500)
  // If competitor cluster has 2,000+ reviews and NCE has no cohort, refuse to fabricate an optimistic forecast!
  if (!params.directMarket || !params.directMarket.medianSales || params.directMarket.medianSales <= 0) {
    return {
      scenarios: null,
      nullReason: "Chưa có dữ liệu doanh số thị trường trực tiếp cho đúng phôi đích hoặc cohort launch NCE.",
      breakEvenUnits,
      baselineSource: null,
      monthlyRampWeights: weights,
    };
  }

  if ((params.directMarket.avgReviews ?? 0) >= 500) {
    return {
      scenarios: null,
      nullReason: `Chưa đủ dữ liệu dự báo tin cậy: đối thủ có review TB ${params.directMarket.avgReviews} trong khi NCE chưa có cohort launch đủ mẫu cho phôi này.`,
      breakEvenUnits,
      baselineSource: null,
      monthlyRampWeights: weights,
    };
  }

  const rampSum = weights[0] + weights[1] + weights[2];
  const baseMed = params.directMarket.medianSales;
  const makeScenario = (label: "Thận trọng" | "Cơ sở" | "Tích cực", captureRatio: number, desc: string) => {
    const units90d = Math.max(1, Math.round(baseMed * captureRatio * rampSum));
    const profit90d = Math.round(units90d * cpu - fixedCost);
    return {
      label,
      units90d,
      profit90d,
      assumptions: `${desc} trên median ${Math.round(baseMed)}/th × Launch Ramp (35%/70%/100%) − $${fixedCost} chi phí launch`,
    };
  };

  return {
    scenarios: [
      makeScenario("Thận trọng", 0.2, "20% median đối thủ"),
      makeScenario("Cơ sở", 0.35, "35% median đối thủ"),
      makeScenario("Tích cực", 0.65, "65% median đối thủ"),
    ],
    nullReason: null,
    breakEvenUnits,
    baselineSource: `${params.directMarket.source} (${params.directMarket.refAsinsCount} Parent ASIN trực tiếp)`,
    monthlyRampWeights: weights,
  };
}

export function validateAndScoreConcept(input: {
  opportunityType: RndOpportunityType;
  bucket: RndBucket;
  niche: string;
  title: string;
  sourceProductType: string | null;
  targetProductType: string;
  taxonomy: RndTaxonomy;
  eventName: string | null;
  eventDate: string | null;
  directMarket: RndMarketEvidenceBlock | null;
  sourceMarket: RndMarketEvidenceBlock | null;
  targetInternal: InternalProductStat | null;
  targetNicheInternal: InternalNicheStat | null;
  sourceInternal: InternalProductStat | null;
  launchCohort?: RndLaunchCohort | null;
  ppcTerm?: PpcProvenTerm | null;
  similarSkus?: RndSimilarSkuTrend[];
  horizon?: RndHorizon;
  cardKind?: RndCardKind;
  ipRiskLevel: "low" | "medium" | "high";
  ipRiskNote: string;
  hasH10KeywordData?: boolean;
  h10TopVolume?: number | null;
  keywordCount?: number;
  keywordsSv1000Plus?: number;
  winningAngle?: string;
  outputQualityScore?: number;
  existingFingerprints?: Set<string>;
  now?: Date;
}): {
  opportunityScore: number | null;
  marketOpportunityScore: number | null;
  operationalReadinessScore: number | null;
  horizon: RndHorizon;
  cardKind: RndCardKind;
  confidenceScore: number;
  winProbability: null;
  expectedProfit: number | null;
  estimatedProfitPerUnit: number | null;
  decisionStatus: RndDecisionStatus;
  scoreBreakdown: RndScoreBreakdown;
  evidence: RndEvidence;
  financials: RndFinancials;
  forecast: RndForecast;
  riskChecks: RndRiskChecks;
  sourcingProfile: RndSourcingProfile | null;
  evidenceAudit: RndEvidenceAudit;
  process2026: Rnd2026GateReport;
  missingData: string[];
  fingerprint: string;
} {
  const now = input.now ?? new Date();
  const targetPt = normalizeProductType(input.targetProductType);
  const sourcePt = input.sourceProductType ? normalizeProductType(input.sourceProductType) : null;
  const fingerprint = buildConceptFingerprint({
    targetProductType: targetPt,
    niche: input.niche,
    subNiche: input.taxonomy.subNiche,
    recipient: input.taxonomy.recipient,
    occasion: input.taxonomy.occasion,
    eventId: input.taxonomy.eventId,
  });

  const missingData: string[] = [];
  const lifecycle = resolveEventLifecycle(input.eventDate, now);
  const ppcEval = classifyPpcEvidence(input.ppcTerm, input.niche, targetPt);
  const horizon: RndHorizon =
    input.horizon ??
    (input.targetInternal && input.targetInternal.skus >= 5 && input.targetInternal.orders >= 50
      ? "H1"
      : input.targetInternal && input.targetInternal.skus > 0
        ? "H2"
        : "H3");
  const cardKind: RndCardKind = input.cardKind ?? (horizon === "H1" ? "concept" : "new_product");

  // 1. Financials (STRICTLY from targetInternal)
  const targetProfitUnit = input.targetInternal?.avgProfitPerUnit ?? null;
  const targetMargin = input.targetInternal?.marginPct ?? null;
  const targetPrice =
    input.directMarket?.medianPrice ??
    (input.targetInternal && input.targetInternal.orders > 0
      ? Number((input.targetInternal.revenue / input.targetInternal.orders).toFixed(2))
      : null);

  if (!input.targetInternal || input.targetInternal.orders === 0) {
    missingData.push(`Chưa có dữ liệu Accounting thực tế cho phôi đích "${targetPt}"`);
  }

  const financials: RndFinancials = {
    targetProductType: targetPt,
    sourceProductType: sourcePt && sourcePt !== targetPt ? sourcePt : null,
    targetPrice,
    variableCost: null,
    adsCost: null,
    contributionPerUnit: targetProfitUnit,
    historicalProfitPerUnit: targetProfitUnit,
    marginPct: targetMargin,
    blankInventory: input.targetInternal ? input.targetInternal.inventoryQty : null,
    inventoryKind: input.targetInternal ? "sku_stock_unverified_blank" : "unknown",
    inventoryNote: input.targetInternal
      ? `Tồn kho SKU nhóm ${targetPt}: ${input.targetInternal.inventoryQty.toLocaleString("en-US")} (tổng tồn SKU trong Accounting, KHÔNG phải tồn phôi trắng đã xác nhận).`
      : `Chưa có dữ liệu tồn kho cho phôi ${targetPt} trong Accounting.`,
    dataSource: input.targetInternal
      ? `Accounting (${input.targetInternal.skus} SKU nhóm ${targetPt}, ${input.targetInternal.orders.toLocaleString("en-US")} đơn lịch sử)`
      : "Chưa có dữ liệu Accounting cho phôi đích",
    isInheritedFromSource: false,
  };

  if (!input.directMarket && ppcEval.kind !== "direct") {
    missingData.push(`Chưa có ASIN thị trường trực tiếp hoặc PPC search term gắn đúng phôi "${targetPt}" cho "${input.niche}"`);
  }

  // 2. Score Components
  const components: RndScoreComponent[] = [];

  if (input.directMarket && (input.directMarket.totalMonthlySales ?? 0) > 0) {
    const sales = input.directMarket.totalMonthlySales ?? 0;
    const nw = input.directMarket.newWinners;
    const pts = clamp(Math.round((Math.log10(sales + 10) / 4) * 18 + Math.min(7, nw * 2.5)), 6, 25);
    components.push({
      key: "directDemand",
      label: "Nhu cầu thị trường trực tiếp (đã dedup Parent)",
      state: "positive",
      score: pts,
      maxScore: 25,
      detail: `${sales.toLocaleString("en-US")} sales/th (${input.directMarket.parentAsinsCount} Parent ASIN ${targetPt}), ${nw} mẫu mới <100 review.`,
      source: input.directMarket.source,
    });
  } else if (ppcEval.kind === "direct" && input.ppcTerm && input.ppcTerm.orders >= 2) {
    const pts = clamp(Math.round(12 + Math.min(10, input.ppcTerm.orders * 1.5)), 12, 22);
    components.push({
      key: "directDemand",
      label: "Nhu cầu đã chứng minh qua PPC Search Terms (Trực tiếp)",
      state: "positive",
      score: pts,
      maxScore: 25,
      detail: ppcEval.note,
      source: "ppc_sale_kw_summary",
    });
  } else {
    components.push({
      key: "directDemand",
      label: "Nhu cầu thị trường trực tiếp (đúng phôi đích)",
      state: "unknown",
      score: null,
      maxScore: 25,
      detail:
        ppcEval.kind === "generic_indirect"
          ? ppcEval.note
          : input.sourceMarket
            ? `Chưa có ASIN ${targetPt} trực tiếp; mới có tham khảo gián tiếp từ phôi ${sourcePt ?? "gốc"}.`
            : "Chưa có dữ liệu thị trường trực tiếp cho concept này.",
      source: ppcEval.kind === "generic_indirect" ? "PPC Search Terms (Gián tiếp)" : "Chưa có dữ liệu — Cần research",
    });
  }

  if (targetProfitUnit !== null && targetMargin !== null) {
    const isPositive = targetProfitUnit > 0;
    const pts = isPositive ? clamp(Math.round((targetProfitUnit / 10) * 12 + (targetMargin / 35) * 8), 4, 20) : 0;
    components.push({
      key: "unitEconomics",
      label: `Lãi lịch sử phôi (${targetPt})`,
      state: isPositive ? "positive" : "negative",
      score: pts,
      maxScore: 20,
      detail: `Lãi lịch sử $${targetProfitUnit.toFixed(2)}/đơn · Biên ${targetMargin}% (${input.targetInternal?.orders.toLocaleString("en-US") ?? 0} đơn).`,
      source: "Accounting SKU Monthly",
    });
  } else {
    components.push({
      key: "unitEconomics",
      label: `Lãi lịch sử phôi (${targetPt})`,
      state: "unknown",
      score: null,
      maxScore: 20,
      detail: `Chưa có dữ liệu lãi/đơn cho phôi ${targetPt}.`,
      source: "Thiếu dữ liệu Accounting",
    });
  }

  if (input.targetNicheInternal && input.targetNicheInternal.orders > 0) {
    const isGood = input.targetNicheInternal.profit > 0;
    const pts = isGood
      ? clamp(Math.round((Math.log10(input.targetNicheInternal.orders + 1) / 3.2) * 10 + ((input.targetNicheInternal.marginPct ?? 0) / 35) * 5), 4, 15)
      : 2;
    components.push({
      key: "internalHistory",
      label: "Lịch sử nội bộ cùng ngách + phôi",
      state: isGood ? "positive" : "negative",
      score: pts,
      maxScore: 15,
      detail: `Nội bộ đã bán ${input.targetNicheInternal.orders.toLocaleString("en-US")} đơn (${input.targetNicheInternal.skus} SKU), lãi $${Math.round(input.targetNicheInternal.profit).toLocaleString("en-US")}.`,
      source: "Accounting Master + Monthly",
    });
  } else {
    components.push({
      key: "internalHistory",
      label: "Lịch sử nội bộ cùng ngách + phôi",
      state: "unknown",
      score: null,
      maxScore: 15,
      detail: `NCE chưa từng bán ngách "${input.niche}" trên phôi ${targetPt} (không trừ điểm oan, giảm độ tin cậy).`,
      source: "Chưa có lịch sử nội bộ",
    });
  }

  const nrHits = input.directMarket?.nrHits ?? 0;
  if (input.directMarket) {
    const nrPts = nrHits > 0 ? clamp(Math.round(nrHits * 2.5), 2, 10) : 0;
    components.push({
      key: "newReleases",
      label: "Tín hiệu Hot New Releases",
      state: nrHits > 0 ? "positive" : "negative",
      score: nrPts,
      maxScore: 10,
      detail: nrHits > 0 ? `${nrHits} ASIN xuất hiện trong Hot New Releases 14 ngày qua.` : "0 mẫu trong New Releases gần đây.",
      source: "nr_items (14 ngày)",
    });
  } else {
    components.push({
      key: "newReleases",
      label: "Tín hiệu Hot New Releases",
      state: "unknown",
      score: null,
      maxScore: 10,
      detail: "Chưa kiểm tra New Releases cho phôi đích.",
      source: "Chưa có dữ liệu",
    });
  }

  if (input.directMarket && input.directMarket.avgReviews !== null) {
    const rev = input.directMarket.avgReviews;
    const pts = rev < 80 ? 15 : rev < 200 ? 11 : rev < 500 ? 7 : 3;
    components.push({
      key: "competition",
      label: "Mức độ cạnh tranh",
      state: rev < 300 ? "positive" : "negative",
      score: pts,
      maxScore: 15,
      detail: `Review trung bình đối thủ trực tiếp: ${rev.toLocaleString("en-US")}.`,
      source: input.directMarket.source,
    });
  } else {
    components.push({
      key: "competition",
      label: "Mức độ cạnh tranh",
      state: "unknown",
      score: null,
      maxScore: 15,
      detail: "Chưa có số liệu review đối thủ cho phôi đích.",
      source: "Chưa có dữ liệu",
    });
  }

  // C6: Event Timing Gate (P0.2 fix)
  if (lifecycle.lifecycleStatus === "expired" || lifecycle.lifecycleStatus === "late_season") {
    const daysLate = Math.abs(lifecycle.daysUntilLaunchDeadline ?? lifecycle.daysUntil ?? 0);
    components.push({
      key: "timing",
      label: "Thời điểm launch & Vòng đời",
      state: "negative",
      score: 0,
      maxScore: 10,
      detail:
        lifecycle.lifecycleStatus === "expired"
          ? `Sự kiện ${input.eventName} (${input.eventDate}) đã qua (${Math.abs(lifecycle.daysUntil ?? 0)} ngày trước).`
          : `Đã quá hạn launch ${daysLate} ngày (hạn chót ${lifecycle.launchDeadline} cho ${input.eventName} ${input.eventDate}).`,
      source: "Event Calendar",
    });
  } else if (lifecycle.lifecycleStatus === "active_window") {
    components.push({
      key: "timing",
      label: "Thời điểm launch & Vòng đời",
      state: "positive",
      score: 10,
      maxScore: 10,
      detail: `Còn ${lifecycle.daysUntil} ngày tới ${input.eventName} · còn ${lifecycle.daysUntilLaunchDeadline} ngày tới hạn chót launch (${lifecycle.launchDeadline}).`,
      source: "Event Calendar",
    });
  } else if (lifecycle.lifecycleStatus === "early_prep" || lifecycle.lifecycleStatus === "future") {
    components.push({
      key: "timing",
      label: "Thời điểm launch & Vòng đời",
      state: "positive",
      score: 7,
      maxScore: 10,
      detail: `Còn ${lifecycle.daysUntil} ngày tới ${input.eventName} — giai đoạn chuẩn bị sớm.`,
      source: "Event Calendar",
    });
  } else {
    components.push({
      key: "timing",
      label: "Thời điểm launch & Vòng đời",
      state: "positive",
      score: 8,
      maxScore: 10,
      detail: "Nhu cầu Evergreen quanh năm, có thể launch ngay.",
      source: "Taxonomy Engine",
    });
  }

  if (input.targetInternal && input.targetInternal.skus > 0) {
    components.push({
      key: "capacity",
      label: "Năng lực sản xuất phôi",
      state: "positive",
      score: 5,
      maxScore: 5,
      detail: `Phôi ${targetPt} đang có ${input.targetInternal.skus} SKU vận hành (lưu ý: tồn kho SKU chưa xác nhận là tồn phôi trắng).`,
      source: "Accounting SKU Master",
    });
  } else {
    components.push({
      key: "capacity",
      label: "Năng lực sản xuất phôi",
      state: "unknown",
      score: null,
      maxScore: 5,
      detail: `Chưa xác nhận năng lực sản xuất phôi ${targetPt}.`,
      source: "Accounting SKU Master",
    });
  }

  const { score: opportunityScore, availableWeight, totalWeight } = scoreNormalized(components);
  const directBonus = input.directMarket ? 20 : ppcEval.kind === "direct" ? 15 : 0;
  const internalBonus = input.targetNicheInternal ? 15 : input.targetInternal ? 8 : 0;
  const confidenceScore = clamp(
    Math.round((availableWeight / totalWeight) * 65 + directBonus + internalBonus),
    15,
    98
  );

  // New Product Opportunity Score (H2/H3) — does NOT penalize missing Accounting!
  const marketOpportunityScore: number | null =
    cardKind === "new_product"
      ? input.directMarket
        ? clamp(
          Math.round(
            Math.log10((input.directMarket.totalMonthlySales ?? 0) + 10) * 16 +
            Math.min(18, input.directMarket.newWinners * 4.5) +
            (input.directMarket.nrHits > 0 ? 12 : 4) +
            ((input.directMarket.medianPrice ?? 20) >= 22 ? 12 : 6)
          ),
          40,
          96
        )
        : 55
      : opportunityScore;

  const operationalReadinessScore: number | null =
    cardKind === "new_product"
      ? input.targetInternal && input.targetInternal.skus > 0
        ? 45
        : 20
      : input.targetInternal && input.targetInternal.skus > 0
        ? 85
        : 25;

  const sourcingProfile: RndSourcingProfile | null =
    cardKind === "new_product"
      ? {
        supplierStatus: "unknown",
        blankCost: null,
        customizationTech: `Cần xác minh công nghệ gia công cho phôi "${targetPt}" (laser / UV / thêu / in nhiệt)`,
        processingCost: null,
        shippingCost: null,
        moq: null,
        leadTimeDays: null,
        sampleCost: null,
        complianceRisk: "Cần kiểm tra tiêu chuẩn an toàn & đóng gói trước khi nhập mẫu",
        notes: "Chưa có báo giá nhà cung cấp. Dùng New Product Financial Simulator để ước tính trước khi duyệt nghiên cứu.",
      }
      : null;

  const contradictions: string[] = [];
  if (!input.directMarket && input.sourceMarket) {
    contradictions.push(
      `Thị trường tham chiếu (${(input.sourceMarket.totalMonthlySales ?? 0).toLocaleString("en-US")} sales/th) là bằng chứng gián tiếp (${input.sourceMarket.note}), KHÔNG phải nhu cầu trực tiếp của "${input.title}".`
    );
  }
  if (!input.hasH10KeywordData) {
    contradictions.push("Chưa có dữ liệu Search Volume từ Helium 10 Cerebro/Magnet cho bộ từ khóa của concept.");
  }
  if (ppcEval.kind === "generic_indirect") {
    contradictions.push(ppcEval.note);
  }
  const highCannibal = (input.similarSkus ?? []).find((s) => s.cannibalizationRisk === "high");
  if (highCannibal) {
    contradictions.push(`SKU ${highCannibal.sku} đang bán mạnh (${highCannibal.recent3mOrders} đơn/3 tháng) — cần định vị khác biệt.`);
  }
  if ((input.directMarket?.refAsins ?? input.sourceMarket?.refAsins ?? []).some((r) => (r.packSize ?? 1) > 1)) {
    contradictions.push("Cụm đối thủ có sản phẩm Multi-pack — giá hiển thị cần chuẩn hóa theo đơn vị đơn lẻ.");
  }

  const hasDirectMarket = Boolean(input.directMarket && (input.directMarket.totalMonthlySales ?? 0) > 0);
  const hasAnyMarket = hasDirectMarket || Boolean(input.sourceMarket && (input.sourceMarket.totalMonthlySales ?? 0) > 0);
  const hasStoreAdvantage = Boolean(input.targetNicheInternal && input.targetNicheInternal.orders > 0);
  const timingOk = lifecycle.lifecycleStatus !== "expired" && lifecycle.lifecycleStatus !== "late_season";

  const verdictHeadline =
    hasDirectMarket && targetProfitUnit != null && targetProfitUnit > 0 && input.hasH10KeywordData
      ? "Đủ bằng chứng trực tiếp để cân nhắc triển khai"
      : hasAnyMarket
        ? "Chưa đủ bằng chứng trực tiếp"
        : "Thiếu dữ liệu thị trường & từ khóa";

  const verdictSummary = hasDirectMarket
    ? `Có ${input.directMarket!.parentAsinsCount} Parent ASIN trực tiếp (${(input.directMarket!.totalMonthlySales ?? 0).toLocaleString("en-US")} sales/th) khớp phôi ${targetPt}${input.hasH10KeywordData ? ` và từ khóa H10 (${input.h10TopVolume?.toLocaleString("en-US") ?? "?"}/th)` : ", nhưng chưa có Search Volume H10 đầy đủ"}.`
    : input.sourceMarket
      ? `Phát hiện tín hiệu lớn từ thị trường tham chiếu (${(input.sourceMarket.totalMonthlySales ?? 0).toLocaleString("en-US")} sales/th), nhưng phần lớn đến từ cụm khác sự kiện/vật liệu/phôi. Chưa có dữ liệu đủ mạnh chứng minh nhu cầu trực tiếp cho "${input.title}".`
      : `Chưa có dữ liệu đối thủ trực tiếp và từ khóa Helium 10 cho "${input.title}".`;

  const verdict: RndEvidenceAudit["verdict"] = {
    headline: verdictHeadline,
    summary: verdictSummary,
    signals: [
      {
        label: "Nhu cầu ngách gốc",
        status: hasAnyMarket ? "pass" : "missing",
        value: hasDirectMarket
          ? `${(input.directMarket!.totalMonthlySales ?? 0).toLocaleString("en-US")} sales/th`
          : input.sourceMarket
            ? `Có tín hiệu (${(input.sourceMarket.totalMonthlySales ?? 0).toLocaleString("en-US")}/th gián tiếp)`
            : "Chưa có dữ liệu",
      },
      {
        label: "Nhu cầu đúng concept",
        status: hasDirectMarket ? "pass" : "missing",
        value: hasDirectMarket ? `${input.directMarket!.parentAsinsCount} ASIN khớp` : "Chưa chứng minh",
      },
      {
        label: "Keyword H10",
        status: input.hasH10KeywordData ? "pass" : "missing",
        value: input.hasH10KeywordData ? `Có (${input.h10TopVolume?.toLocaleString("en-US") ?? "—"} vol)` : "Chưa có Search Volume",
      },
      {
        label: "Lợi thế Store",
        status: hasStoreAdvantage ? "pass" : input.targetInternal ? "partial" : "missing",
        value: hasStoreAdvantage
          ? `${input.targetNicheInternal!.orders} đơn cùng ngách`
          : input.targetInternal
            ? `Có ${input.targetInternal.skus} SKU cùng phôi`
            : "Chưa có dữ liệu",
      },
      {
        label: "Phù hợp mùa vụ",
        status: !timingOk ? "warn" : input.eventName ? "partial" : "pass",
        value: !timingOk ? "Quá hạn launch" : input.eventName ? `Còn ${lifecycle.daysUntil ?? "?"} ngày` : "Evergreen",
      },
    ],
  };

  const synthesisChain: RndEvidenceAudit["synthesisChain"] = [
    {
      step: "1. Market Signal",
      status: hasAnyMarket ? "proven" : "unproven",
      summary: hasDirectMarket
        ? `${input.directMarket!.parentAsinsCount} Parent ASIN trực tiếp đạt ${(input.directMarket!.totalMonthlySales ?? 0).toLocaleString("en-US")} sales/th.`
        : input.sourceMarket
          ? `${input.sourceMarket.parentAsinsCount} Parent ASIN tham chiếu đạt ${(input.sourceMarket.totalMonthlySales ?? 0).toLocaleString("en-US")} sales/th (gián tiếp).`
          : "Chưa có cụm ASIN thị trường cho ngách này.",
      evidenceRef: input.directMarket?.source ?? input.sourceMarket?.source ?? "N/A",
    },
    {
      step: "2. Customer Demand",
      status: input.hasH10KeywordData ? "proven" : ppcEval.kind === "direct" ? "partial" : "unproven",
      summary: input.hasH10KeywordData
        ? `Helium 10 ghi nhận nhu cầu tìm kiếm thực (${input.h10TopVolume?.toLocaleString("en-US") ?? "—"}/th).`
        : "Chưa có dữ liệu H10 Cerebro/Magnet để tách nhu cầu tìm kiếm theo sự kiện và phôi.",
      evidenceRef: input.hasH10KeywordData ? "Helium 10" : "Cần Cerebro/Magnet",
    },
    {
      step: "3. Product Opportunity",
      status: hasDirectMarket ? "proven" : "partial",
      summary: `Định hình concept "${input.title}" trên phôi ${targetPt}.`,
      evidenceRef: "Concept Decomposer",
    },
    {
      step: "4. Direct Validation",
      status: hasDirectMarket ? "proven" : "contradicted",
      summary: hasDirectMarket
        ? `Đã xác thực ${input.directMarket!.parentAsinsCount} đối thủ trực tiếp khớp phôi & ngữ cảnh.`
        : "Chưa tìm được đối thủ trực tiếp khớp đồng thời sự kiện, vật liệu và phôi đích.",
      evidenceRef: hasDirectMarket ? "Direct Market" : "Thiếu Direct ASIN",
    },
    {
      step: "5. Store Advantage",
      status: hasStoreAdvantage ? "proven" : input.targetInternal ? "partial" : "unproven",
      summary: hasStoreAdvantage
        ? `Nội bộ đã bán ${input.targetNicheInternal!.orders} đơn ($${Math.round(input.targetNicheInternal!.profit)} lãi).`
        : (input.similarSkus ?? []).length > 0
          ? `Có ${(input.similarSkus ?? []).length} SKU tham chiếu, nhưng chưa xác minh độ khớp khách hàng & ngách.`
          : `Chưa có lịch sử bán ngách "${input.niche}" trên phôi ${targetPt}.`,
      evidenceRef: "Store Accounting",
    },
    {
      step: "6. Financial Viability",
      status: targetProfitUnit != null && targetProfitUnit > 0 ? "proven" : "unproven",
      summary:
        targetProfitUnit != null
          ? `Lãi đóng góp lịch sử $${targetProfitUnit.toFixed(2)}/đơn (biên ${targetMargin ?? "—"}%).`
          : `Chưa có dữ liệu lãi/đơn cho phôi ${targetPt}.`,
      evidenceRef: "Accounting Unit Economics",
    },
    {
      step: "7. Business Decision",
      status: hasDirectMarket && targetProfitUnit != null && targetProfitUnit > 0 ? "proven" : "partial",
      summary:
        hasDirectMarket && targetProfitUnit != null && targetProfitUnit > 0
          ? "Đủ cơ sở đưa vào đánh giá duyệt làm mẫu."
          : "Chưa đủ cơ sở đề xuất làm mẫu — cần hoàn thiện các mắt xích còn thiếu.",
      evidenceRef: "Validation Gate",
    },
  ];

  const altTypes = ["wooden ornament", "stained glass suncatcher", "acrylic plaque", "ceramic ornament"].filter(
    (pt) => normalizeProductType(pt) !== targetPt
  );
  const alternativeProducts: RndEvidenceAudit["alternativeProducts"] = [
    {
      productType: targetPt,
      angle: input.eventName ? `${input.eventName} · Seasonal` : "Core Concept",
      demandSignal: hasDirectMarket
        ? `${(input.directMarket!.totalMonthlySales ?? 0).toLocaleString("en-US")}/th (trực tiếp)`
        : "Chưa rõ (mới có gián tiếp)",
      searchVolume: input.h10TopVolume ?? null,
      medianPrice: input.directMarket?.medianPrice ?? null,
      competitionNote: input.directMarket?.avgReviews != null ? `${input.directMarket.avgReviews} rv TB` : "Chưa rõ",
      storeFitNote: input.targetInternal ? `${input.targetInternal.skus} SKU đang bán` : "Phôi mới",
      isCurrentChoice: true,
    },
    ...altTypes.slice(0, 2).map((altPt) => ({
      productType: altPt,
      angle: altPt.includes("suncatcher") ? "Farmhouse · Evergreen hypothesis" : "Alternative Material / Form",
      demandSignal: "Cần nghiên cứu so sánh",
      searchVolume: null,
      medianPrice: null,
      competitionNote: "Chưa đối chiếu",
      storeFitNote: "Chưa đối chiếu",
      isCurrentChoice: false,
    })),
  ];

  const missingItems: string[] = [...missingData];
  if (!input.hasH10KeywordData) missingItems.push("Search Volume & độ cạnh tranh từ khóa trên Helium 10 Cerebro/Magnet.");
  if (!hasDirectMarket) missingItems.push(`Đối thủ trực tiếp khớp đúng sự kiện/vật liệu cho "${input.title}".`);

  const nextActions: string[] = [];
  if (!input.hasH10KeywordData) nextActions.push("Chạy Helium 10 Cerebro/Magnet cho các nhóm từ khóa gốc, mùa vụ, cá nhân hóa và phôi đích.");
  if (!hasDirectMarket) nextActions.push("Chạy Targeted Xray theo từ khóa mục tiêu để xác nhận doanh số thực trên Amazon.");
  if (alternativeProducts.length > 1) nextActions.push(`So sánh nhu cầu giữa ${targetPt} và ${altTypes[0]} trước khi chốt thiết kế.`);

  const evidenceAudit: RndEvidenceAudit = {
    similarSkus: input.similarSkus ?? [],
    ppcEvidenceKind: ppcEval.kind,
    ppcNote: ppcEval.note,
    cohortSummary: input.launchCohort ?? null,
    verdict,
    synthesisChain,
    contradictions,
    alternativeProducts,
    researchConclusion: {
      summary: verdictSummary,
      missingItems: Array.from(new Set(missingItems)),
      nextActions,
    },
    dataProvenance: [
      {
        metric: "Thị trường trực tiếp (Dedup Parent)",
        source: input.directMarket?.source ?? "Chưa có dữ liệu",
        period: input.directMarket?.snapshotAt?.slice(0, 10) ?? "N/A",
        sampleSize: input.directMarket
          ? `${input.directMarket.parentAsinsCount} Parent (${input.directMarket.childAsinsCount} dòng)`
          : "0 ASIN",
        formula: "SUM(MAX(monthly_sales) theo từng parentAsin)",
      },
      {
        metric: "Cohort Launch NCE (90 ngày đầu)",
        source: input.launchCohort ? "accounting_sku_master + monthly (gồm SKU 0 đơn)" : "Chưa đủ mẫu (>=3 SKU)",
        period: "Toàn bộ lịch sử launch",
        sampleSize: input.launchCohort ? `${input.launchCohort.totalLaunched} SKU (${input.launchCohort.zeroOrderCount} SKU 0 đơn)` : "0 SKU",
        formula: "P25 / Median / P75 tổng đơn 3 tháng đầu tiên của mỗi SKU",
      },
      {
        metric: "PPC Search Terms",
        source: input.ppcTerm ? "ppc_sale_kw_summary" : "Chưa có",
        period: "Tích lũy cửa sổ báo cáo",
        sampleSize: input.ppcTerm ? `${input.ppcTerm.orders} đơn · $${Math.round(input.ppcTerm.sales)}` : "0 đơn",
        formula: ppcEval.kind === "direct" ? "Khớp cả ngách + phôi đích" : "Từ khóa chung (không tính direct)",
      },
    ],
  };

  // 3. Forecast (Cohort-first, Seasonal Peak aware)
  const forecast = buildLaunchRampForecast({
    directMarket: input.directMarket,
    contributionPerUnit: targetProfitUnit,
    launchCohort: input.launchCohort ?? null,
    lifecycleStatus: lifecycle.lifecycleStatus,
    demandPattern: input.taxonomy.demandPattern,
    daysUntilEvent: lifecycle.daysUntil,
  });

  // 4. Risk Checks & Strict Gate (PASS / FAIL / UNKNOWN / BLOCKED / NOT_APPLICABLE)
  const isDuplicate = Boolean(input.existingFingerprints?.has(fingerprint));

  const directDemandCheck: { status: RndCheckState; detail: string } = input.directMarket
    ? {
      status: "pass",
      detail: `Đã xác thực ${input.directMarket.parentAsinsCount} Parent ASIN phôi ${targetPt} (${(input.directMarket.totalMonthlySales ?? 0).toLocaleString("en-US")} sales/th, đã loại trùng biến thể).`,
    }
    : ppcEval.kind === "direct" && input.ppcTerm
      ? {
        status: "pass",
        detail: ppcEval.note,
      }
      : {
        status: "unknown",
        detail:
          ppcEval.kind === "generic_indirect"
            ? ppcEval.note
            : `Chưa có dữ liệu nhu cầu trực tiếp cho phôi ${targetPt}.`,
      };

  const unitEconomicsCheck: { status: RndCheckState; detail: string } =
    targetProfitUnit !== null && targetProfitUnit > 0
      ? { status: "pass", detail: `Lãi lịch sử phôi ${targetPt} đạt $${targetProfitUnit.toFixed(2)}/đơn (biên ${targetMargin ?? "—"}%).` }
      : targetProfitUnit !== null
        ? { status: "fail", detail: `Phôi ${targetPt} đang có lãi/đơn âm ($${targetProfitUnit.toFixed(2)}).` }
        : { status: "unknown", detail: `Chưa có dữ liệu lãi/đơn cho phôi ${targetPt}.` };

  const capacityCheck: { status: RndCheckState; detail: string } =
    input.targetInternal && input.targetInternal.skus > 0
      ? { status: "unknown", detail: `Có ${input.targetInternal.skus} SKU nhóm ${targetPt} trong hệ thống — cần xác nhận tồn phôi trắng trước khi sản xuất.` }
      : { status: "unknown", detail: `Chưa có SKU phôi ${targetPt} trong Accounting.` };

  const duplicateCheck: { status: RndCheckState; detail: string; matchedTitle?: string | null } = isDuplicate
    ? { status: "blocked", detail: `Trùng fingerprint concept (${fingerprint}).`, matchedTitle: input.title }
    : { status: "pass", detail: "Không trùng với các concept đang hoạt động." };

  const ipCheck: { status: RndCheckState; riskLevel: "low" | "medium" | "high"; detail: string } = {
    status: input.ipRiskLevel === "high" ? "blocked" : input.ipRiskLevel === "medium" ? "unknown" : "pass",
    riskLevel: input.ipRiskLevel,
    detail: input.ipRiskNote,
  };

  // P0.2: Timing gate MUST FAIL/BLOCK when past launch deadline!
  const timingCheck: { status: RndCheckState; detail: string } =
    lifecycle.lifecycleStatus === "expired"
      ? {
        status: "blocked",
        detail: `FAIL: Sự kiện ${input.eventName} (${input.eventDate}) đã qua — không thể duyệt.`,
      }
      : lifecycle.lifecycleStatus === "late_season"
        ? {
          status: "blocked",
          detail: `FAIL: Đã quá hạn launch ${Math.abs(lifecycle.daysUntilLaunchDeadline ?? 0)} ngày (hạn ${lifecycle.launchDeadline} cho ${input.eventName} ${input.eventDate}) — chuyển lưu trữ cho mùa sau.`,
        }
        : lifecycle.lifecycleStatus === "future"
          ? {
            status: "pass",
            detail: `Còn ${lifecycle.daysUntil} ngày tới ${input.eventName} (giai đoạn theo dõi sớm).`,
          }
          : {
            status: "pass",
            detail: input.eventName
              ? `Hợp lệ: còn ${lifecycle.daysUntil} ngày tới ${input.eventName} (hạn launch ${lifecycle.launchDeadline}).`
              : "Phù hợp triển khai Evergreen.",
          };

  let decisionStatus: RndDecisionStatus;
  if (
    timingCheck.status === "blocked" ||
    duplicateCheck.status === "blocked" ||
    ipCheck.status === "blocked" ||
    unitEconomicsCheck.status === "fail"
  ) {
    decisionStatus = "blocked";
  } else if (directDemandCheck.status !== "pass" || unitEconomicsCheck.status !== "pass") {
    decisionStatus = "need_research";
  } else if (lifecycle.lifecycleStatus === "early_prep" || lifecycle.lifecycleStatus === "future") {
    decisionStatus = "upcoming";
  } else if (opportunityScore !== null && opportunityScore >= 65 && confidenceScore >= 55) {
    decisionStatus = "ready";
  } else {
    decisionStatus = "watchlist";
  }

  // P0.8: UNKNOWN is NEVER passed: true!
  const checklist = [
    { key: "directDemand", label: "Nhu cầu thị trường trực tiếp (đã dedup Parent)", passed: directDemandCheck.status === "pass", state: directDemandCheck.status, detail: directDemandCheck.detail },
    { key: "unitEconomics", label: "Lãi lịch sử phôi đích dương", passed: unitEconomicsCheck.status === "pass", state: unitEconomicsCheck.status, detail: unitEconomicsCheck.detail },
    { key: "capacity", label: "Xác nhận phôi trắng & năng lực sản xuất", passed: capacityCheck.status === "pass", state: capacityCheck.status, detail: capacityCheck.detail },
    { key: "duplicate", label: "Không trùng concept / SKU cũ", passed: duplicateCheck.status === "pass", state: duplicateCheck.status, detail: duplicateCheck.detail },
    { key: "ip", label: "Rủi ro IP / Trademark", passed: ipCheck.status === "pass", state: ipCheck.status, detail: ipCheck.detail },
    { key: "timing", label: "Thời điểm & Deadline Launch hợp lệ", passed: timingCheck.status === "pass", state: timingCheck.status, detail: timingCheck.detail },
    {
      key: "forecast",
      label: "Baseline dự báo 90 ngày (Cohort NCE / Direct)",
      passed: forecast.scenarios !== null,
      state: (forecast.scenarios ? "pass" : "unknown") as RndCheckState,
      detail: forecast.scenarios ? `${forecast.baselineSource} — Cơ sở ${forecast.scenarios[1].units90d} đơn` : (forecast.nullReason ?? "Chưa đủ dữ liệu dự báo"),
    },
  ];

  const targetInternalBlock: RndInternalEvidenceBlock | null = input.targetInternal
    ? {
      relevance: "direct",
      productType: targetPt,
      matchedSkus: input.targetInternal.skus,
      orders: input.targetInternal.orders,
      revenue: input.targetInternal.revenue,
      profit: input.targetInternal.profit,
      marginPct: input.targetInternal.marginPct,
      avgProfitPerUnit: input.targetInternal.avgProfitPerUnit,
      refundRatePct: input.targetInternal.refundRatePct,
      inventoryQty: input.targetInternal.inventoryQty,
      inventoryKind: "sku_stock_unverified_blank",
      snapshotAt: now.toISOString().slice(0, 10),
      source: "Accounting SKU Monthly",
      note: financials.inventoryNote,
    }
    : null;

  const sourceInternalBlock: RndInternalEvidenceBlock | null =
    input.sourceInternal && sourcePt && sourcePt !== targetPt
      ? {
        relevance: "indirect",
        productType: sourcePt,
        matchedSkus: input.sourceInternal.skus,
        orders: input.sourceInternal.orders,
        revenue: input.sourceInternal.revenue,
        profit: input.sourceInternal.profit,
        marginPct: input.sourceInternal.marginPct,
        avgProfitPerUnit: input.sourceInternal.avgProfitPerUnit,
        refundRatePct: input.sourceInternal.refundRatePct,
        inventoryQty: input.sourceInternal.inventoryQty,
        inventoryKind: "sku_stock_unverified_blank",
        snapshotAt: now.toISOString().slice(0, 10),
        source: "Accounting SKU Monthly (Phôi gốc — chỉ tham khảo)",
        note: `Số liệu của phôi gốc ${sourcePt}, KHÔNG dùng để chấm điểm hay dự báo cho phôi đích ${targetPt}.`,
      }
      : null;

  const reconciliationNote = input.directMarket
    ? [
      input.directMarket.dedupNote,
      input.directMarket.clusterAsinCount > input.directMarket.refAsinsCount
        ? `Top ${input.directMarket.refAsinsCount} Parent ASIN chiếm ${input.directMarket.refAsinsTotalSales.toLocaleString("en-US")}/th trong tổng ${(input.directMarket.totalMonthlySales ?? 0).toLocaleString("en-US")}/th của ${input.directMarket.parentAsinsCount} Parent ASIN.`
        : null,
    ]
      .filter(Boolean)
      .join(" ") || null
    : input.sourceMarket && sourcePt && sourcePt !== targetPt
      ? `Lưu ý: số liệu bên dưới thuộc phôi gốc "${sourcePt}" (${input.sourceMarket.parentAsinsCount} Parent ASIN), chỉ mang tính tham khảo gián tiếp.`
      : null;

  const stageInfo = classifyMarketStage(
    input.directMarket
      ? {
        niche: input.niche,
        productType: targetPt,
        totalSales: input.directMarket.totalMonthlySales ?? 0,
        clusterAsinCount: input.directMarket.clusterAsinCount,
        parentAsinsCount: input.directMarket.parentAsinsCount,
        childAsinsCount: input.directMarket.childAsinsCount,
        dedupNote: input.directMarket.dedupNote ?? null,
        refAsinsTotalSales: input.directMarket.refAsinsTotalSales,
        medianPrice: input.directMarket.medianPrice,
        medianSales: input.directMarket.medianSales,
        avgReviews: input.directMarket.avgReviews,
        nrHits: input.directMarket.nrHits,
        newWinners: input.directMarket.newWinners,
        snapshotAt: input.directMarket.snapshotAt,
        source: input.directMarket.source,
        refAsins: input.directMarket.refAsins,
      }
      : null
  );

  const evidence: RndEvidence = {
    past: {
      summary: input.targetNicheInternal
        ? `Nội bộ bán ${input.targetNicheInternal.orders.toLocaleString("en-US")} đơn (${input.targetNicheInternal.skus} SKU) ngách ${input.niche} trên phôi ${targetPt}, lãi $${Math.round(input.targetNicheInternal.profit).toLocaleString("en-US")}.`
        : `Chưa có dữ liệu bán hàng nội bộ cho ngách ${input.niche} trên phôi ${targetPt}.`,
      orders: input.targetNicheInternal?.orders ?? 0,
      profit: input.targetNicheInternal?.profit ?? 0,
      marginPct: input.targetNicheInternal?.marginPct ?? null,
      matchedSkus: input.targetNicheInternal?.skus ?? 0,
      source: input.targetNicheInternal ? "Accounting" : "Chưa có dữ liệu",
      relevance: input.targetNicheInternal ? "direct" : "indirect",
    },
    present: {
      summary: input.directMarket
        ? `${input.directMarket.parentAsinsCount} Parent ASIN trực tiếp (${targetPt}), tổng ${(input.directMarket.totalMonthlySales ?? 0).toLocaleString("en-US")} sales/th.`
        : input.ppcTerm
          ? `PPC Search Term "${input.ppcTerm.term}" ra ${input.ppcTerm.orders} đơn ($${Math.round(input.ppcTerm.sales)} sales).`
          : `Chưa có dữ liệu thị trường trực tiếp cho phôi ${targetPt} ở ngách này.`,
      directMarket: input.directMarket,
      sourceMarket: input.sourceMarket && sourcePt !== targetPt ? input.sourceMarket : null,
      reconciliationNote,
    },
    future: {
      summary: timingCheck.detail,
      eventName: input.eventName,
      eventDate: input.eventDate,
      daysUntilEvent: lifecycle.daysUntil,
      launchDeadline: lifecycle.launchDeadline,
      lifecycleStatus: lifecycle.lifecycleStatus,
      timingNote:
        lifecycle.lifecycleStatus === "late_season" || lifecycle.lifecycleStatus === "expired"
          ? "Đã quá hạn launch mùa này — không khuyến nghị sản xuất gấp."
          : null,
    },
    accounting: {
      summary: financials.dataSource,
      targetInternal: targetInternalBlock,
      sourceInternal: sourceInternalBlock,
    },
    marketStage: stageInfo.stage,
    marketStageReason: stageInfo.reason,
  };

  const process2026 = evaluateRnd2026Process({
    productType: targetPt,
    niche: input.niche,
    horizon,
    marketPrice: input.directMarket?.medianPrice ?? input.sourceMarket?.medianPrice ?? null,
    historicalProfitPerUnit: targetProfitUnit,
    historicalMarginPct: targetMargin,
    directSalesMonthly: input.directMarket?.totalMonthlySales ?? null,
    directParentCount: input.directMarket?.parentAsinsCount ?? 0,
    avgReviews: input.directMarket?.avgReviews ?? input.sourceMarket?.avgReviews ?? null,
    topKeywordVolume: input.h10TopVolume ?? null,
    keywordCount: input.keywordCount ?? (input.hasH10KeywordData ? 6 : 3),
    keywordsSv1000Plus: input.keywordsSv1000Plus ?? ((input.h10TopVolume ?? 0) >= 1000 ? 1 : 0),
    refAsinCount: input.directMarket?.refAsins.length ?? input.sourceMarket?.refAsins.length ?? 0,
    winningAngle: input.winningAngle ?? input.title,
    competitiveAdvantage: input.winningAngle ?? null,
    hasCustomerReviewInsight: Boolean(input.directMarket && input.directMarket.refAsins.length > 0),
    ipRiskLevel: input.ipRiskLevel,
    outputQualityScore: input.outputQualityScore,
    hasDirectMarket,
    hasH10KeywordData: Boolean(input.hasH10KeywordData),
    hasInternalHistory: Boolean(input.targetInternal && input.targetInternal.orders > 0),
    ppcClicks: input.ppcTerm?.clicks ?? 0,
    ppcSpend: input.ppcTerm ? input.ppcTerm.orders * 8 : 0,
  });

  return {
    opportunityScore,
    marketOpportunityScore,
    operationalReadinessScore,
    horizon,
    cardKind,
    confidenceScore,
    winProbability: null,
    expectedProfit: forecast.scenarios ? forecast.scenarios[1].profit90d : null,
    estimatedProfitPerUnit: targetProfitUnit,
    decisionStatus,
    scoreBreakdown: {
      model: "concept_validation",
      availableWeight,
      totalWeight,
      components,
    },
    evidence,
    financials,
    forecast,
    riskChecks: {
      directDemand: directDemandCheck,
      unitEconomics: unitEconomicsCheck,
      capacity: capacityCheck,
      duplicate: duplicateCheck,
      ip: ipCheck,
      timing: timingCheck,
      checklist,
    },
    sourcingProfile,
    evidenceAudit,
    process2026,
    missingData,
    fingerprint,
  };
}

export async function generateParentCandidates(
  teamId: string,
  portfolioWeights: RndPortfolioWeights = { h1: 60, h2: 25, h3: 15 },
  storeProfile?: RndStoreProfile | null
): Promise<{
  candidates: RndParentCandidate[];
  productStats: Map<string, InternalProductStat>;
  nicheStats: InternalNicheStat[];
  launchCohorts: Map<string, RndLaunchCohort>;
  marketClusters: MarketCluster[];
  expiredEventsDetected: string[];
  dedupedParentsCount: number;
  sourcesReport: RndDiscoverySourceReport[];
}> {
  const storeId = storeProfile?.storeId ?? null;
  const ppcStoreId = storeProfile?.ppcStoreId ?? null;
  const [productStats, nicheStats, launchCohorts, marketResult, ppcTerms] = await Promise.all([
    loadInternalProductStats(teamId, storeId),
    loadInternalNicheStats(teamId, storeId),
    loadInternalLaunchCohorts(teamId, storeId),
    loadMarketClusters(teamId),
    loadPpcProvenTerms(teamId, ppcStoreId),
  ]);

  const { clusters: marketClusters, rawNicheRowsCount, rawNrRowsCount, dedupedRemovedCount } = marketResult;

  const candidates: RndParentCandidate[] = [];
  const expiredEventsDetected: string[] = [];
  const seenKeys = new Set<string>();
  const ptCounter = new Map<string, number>();
  const nicheCounter = new Map<string, number>();
  const now = new Date();

  const excludedPts = new Set(
    (storeProfile?.strategicDna.excludedProductTypes ?? []).map((p) => normalizeProductType(p))
  );
  const canAddCandidate = (niche: string, targetPt: string) => {
    if (excludedPts.has(normalizeProductType(targetPt))) return false;
    const ptCount = ptCounter.get(targetPt) ?? 0;
    const nCount = nicheCounter.get(niche.toLowerCase()) ?? 0;
    return ptCount < 3 && nCount < 2;
  };
  const trackCandidate = (c: RndParentCandidate) => {
    candidates.push(c);
    ptCounter.set(c.targetProductType, (ptCounter.get(c.targetProductType) ?? 0) + 1);
    nicheCounter.set(c.niche.toLowerCase(), (nicheCounter.get(c.niche.toLowerCase()) ?? 0) + 1);
  };

  // V1 Market-Driven R&D: Skip internal Accounting Revival & PPC — pure external Market Waves
  const revivalSignals = 0;
  const revivalRejected = 0;
  const ppcSignals = 0;

  // 4 Parallel Market Wave Streams across 100% of marketClusters (High Demand, Emerging, Base Wave, Art Wave)
  const validMarketClusters = marketClusters.filter((m) => {
    const nLow = m.niche.trim().toLowerCase();
    const pLow = m.productType.trim().toLowerCase();
    if (!nLow || nLow === "general pod" || nLow === "other" || pLow === "other") return false;
    return true;
  });

  const streamPickers: Array<{
    stream: "high_demand" | "emerging" | "base_wave" | "art_wave";
    limit: number;
    list: MarketCluster[];
  }> = [
    {
      stream: "high_demand",
      limit: 4,
      list: validMarketClusters
        .filter((m) => m.parentAsinsCount >= 3 && m.totalSales >= 1000)
        .sort((a, b) => b.totalSales - a.totalSales),
    },
    {
      stream: "emerging",
      limit: 4,
      list: validMarketClusters
        .filter((m) => m.nrHits >= 1 || (m.newWinners >= 1 && (m.avgReviews ?? 999) < 350))
        .sort((a, b) => (b.totalSales / Math.max(1, b.parentAsinsCount)) - (a.totalSales / Math.max(1, a.parentAsinsCount))),
    },
    {
      stream: "base_wave",
      limit: 3,
      list: validMarketClusters
        .filter((m) => m.totalSales / Math.max(1, m.parentAsinsCount) >= 400)
        .sort((a, b) => (b.totalSales / Math.max(1, b.parentAsinsCount)) - (a.totalSales / Math.max(1, a.parentAsinsCount))),
    },
    {
      stream: "art_wave",
      limit: 3,
      list: validMarketClusters
        .filter((m) => {
          const t = m.refAsins.map((r) => r.title.toLowerCase()).join(" ");
          return ["stained glass", "watercolor", "gothic", "farmhouse", "floral", "engraved", "3d"].some((k) => t.includes(k));
        })
        .sort((a, b) => b.totalSales - a.totalSales),
    },
  ];

  let marketSignals = 0;
  let marketRejected = 0;
  for (const sp of streamPickers) {
    let streamCount = 0;
    for (const m of sp.list) {
      if (streamCount >= sp.limit) break;
      const { taxonomy, matchedEvent } = classifyEventTaxonomy(`${m.niche} ${m.refAsins.map((r) => r.title).join(" ")}`, now);
      if (taxonomy.eventLifecycleStatus === "expired") {
        expiredEventsDetected.push(`${matchedEvent?.name ?? m.niche} (${matchedEvent?.eventDate ?? "expired"})`);
        marketRejected += 1;
        continue;
      }
      if (taxonomy.eventLifecycleStatus === "late_season" && m.totalSales < 3000) {
        marketRejected += 1;
        continue;
      }

      const pt = m.productType;
      if (!canAddCandidate(m.niche, pt)) continue;

      const oppType: RndOpportunityType =
        matchedEvent && taxonomy.eventRelevance === "direct"
          ? "upcoming_event"
          : sp.stream === "emerging"
            ? "emerging_trend"
            : "evergreen";

      const key = `${oppType}::${m.niche.toLowerCase()}::${pt}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      marketSignals += 1;
      streamCount += 1;

      const stage = classifyMarketStage(m);
      const lifecycle = matchedEvent ? resolveEventLifecycle(matchedEvent.eventDate, now) : null;
      const streamTag =
        sp.stream === "high_demand"
          ? "High Demand Wave"
          : sp.stream === "emerging"
            ? "Emerging Wave"
            : sp.stream === "base_wave"
              ? "Base Wave"
              : "Art Wave";

      trackCandidate({
        opportunityType: oppType,
        bucket: sp.stream === "emerging" ? "explore" : "exploit",
        niche: m.niche,
        sourceProductType: pt,
        targetProductType: pt,
        eventName: matchedEvent?.name ?? null,
        eventDate: matchedEvent?.eventDate ?? null,
        eventId: matchedEvent?.eventId ?? null,
        eventType: taxonomy.eventType,
        daysUntilEvent: lifecycle?.daysUntil ?? null,
        marketTotalSales: m.totalSales,
        clusterAsinCount: m.clusterAsinCount,
        parentAsinsCount: m.parentAsinsCount,
        childAsinsCount: m.childAsinsCount,
        dedupNote: m.dedupNote,
        refAsinsTotalSales: m.refAsinsTotalSales,
        marketMedianPrice: m.medianPrice,
        marketMedianSales: m.medianSales,
        marketAvgReviews: m.avgReviews,
        nrHits: m.nrHits,
        newWinners: m.newWinners,
        marketSnapshotAt: m.snapshotAt,
        marketSource: `${m.source} (${streamTag})`,
        refAsins: m.refAsins,
        internalOrders: 0,
        internalRevenue: 0,
        internalProfit: 0,
        internalMarginPct: null,
        internalAvgProfitPerUnit: null,
        internalSkus: 0,
        internalInventory: null,
        targetInternalStats: null,
        sourceInternalStats: null,
        marketStage: stage.stage,
        marketStageReason: stage.reason,
        parentScore: clamp(Math.round(Math.log10(m.totalSales + 10) * 20 + m.newWinners * 5), 45, 95),
        confidenceScore: 72,
        rationale: `[${streamTag}] Cụm ${m.niche} (${pt}) đạt ${m.totalSales.toLocaleString("en-US")}/th trên ${m.parentAsinsCount} Parent ASIN độc lập.`,
      });
    }
  }

  // Skip Source 5 (Calendar-only without Market Wave) & keep 4-Stream Market Waves above
  const eventSignals = 0;

  // Source 6: New Product & Adjacent Horizon Discovery (H2/H3 — NOT limited by accounting_sku_master!)
  const h2h3TargetCount = Math.max(
    3,
    Math.round(((portfolioWeights.h2 + portfolioWeights.h3) / Math.max(1, portfolioWeights.h1 + portfolioWeights.h2 + portfolioWeights.h3)) * 15)
  );
  let newProductSignals = 0;
  for (const m of marketClusters) {
    if (newProductSignals >= h2h3TargetCount) break;
    const rawPt = m.productType;
    const effectivePt = rawPt === "other" ? "unknown_product_type" : rawPt;
    const pStat = productStats.get(rawPt) ?? null;

    // Only pick product types NOT well-established in NCE Accounting (skus < 5 or zero Accounting)
    if (pStat && pStat.skus >= 5 && pStat.orders >= 50) continue;

    const { taxonomy, matchedEvent } = classifyEventTaxonomy(`${m.niche} ${m.refAsins.map((r) => r.title).join(" ")}`, now);
    if (taxonomy.eventLifecycleStatus === "expired" || taxonomy.eventLifecycleStatus === "late_season") continue;

    const npKey = `new_product::${m.niche.toLowerCase()}::${effectivePt}`;
    if (seenKeys.has(npKey)) continue;
    seenKeys.add(npKey);
    newProductSignals += 1;

    const horizon: RndHorizon = !pStat || pStat.skus === 0 ? "H3" : "H2";
    const stage = classifyMarketStage(m);
    const lifecycle = matchedEvent ? resolveEventLifecycle(matchedEvent.eventDate, now) : null;

    candidates.push({
      opportunityType: "emerging_trend",
      bucket: "explore",
      horizon,
      cardKind: "new_product",
      niche: m.niche,
      sourceProductType: effectivePt,
      targetProductType: effectivePt,
      eventName: matchedEvent?.name ?? null,
      eventDate: matchedEvent?.eventDate ?? null,
      eventId: matchedEvent?.eventId ?? null,
      eventType: taxonomy.eventType,
      daysUntilEvent: lifecycle?.daysUntil ?? null,
      marketTotalSales: m.totalSales,
      clusterAsinCount: m.clusterAsinCount,
      parentAsinsCount: m.parentAsinsCount,
      childAsinsCount: m.childAsinsCount,
      dedupNote: m.dedupNote,
      refAsinsTotalSales: m.refAsinsTotalSales,
      marketMedianPrice: m.medianPrice,
      marketMedianSales: m.medianSales,
      marketAvgReviews: m.avgReviews,
      nrHits: m.nrHits,
      newWinners: m.newWinners,
      marketSnapshotAt: m.snapshotAt,
      marketSource: m.source,
      refAsins: m.refAsins,
      internalOrders: pStat?.orders ?? 0,
      internalRevenue: pStat?.revenue ?? 0,
      internalProfit: pStat?.profit ?? 0,
      internalMarginPct: pStat?.marginPct ?? null,
      internalAvgProfitPerUnit: pStat?.avgProfitPerUnit ?? null,
      internalSkus: pStat?.skus ?? 0,
      internalInventory: pStat?.inventoryQty ?? null,
      targetInternalStats: pStat
        ? {
          orders: pStat.orders,
          revenue: pStat.revenue,
          profit: pStat.profit,
          marginPct: pStat.marginPct,
          avgProfitPerUnit: pStat.avgProfitPerUnit,
          skus: pStat.skus,
          inventory: pStat.inventoryQty,
        }
        : null,
      sourceInternalStats: null,
      marketStage: stage.stage,
      marketStageReason: stage.reason,
      parentScore: clamp(Math.round(Math.log10(m.totalSales + 10) * 18 + m.newWinners * 6), 50, 95),
      confidenceScore: 65,
      rationale: `${horizon === "H3" ? "Phôi mới hoàn toàn ngoài danh mục NCE" : "Phôi mở rộng (Adjacent)"}: "${effectivePt}" trong ngách "${m.niche}" (${m.totalSales.toLocaleString("en-US")}/th trên ${m.parentAsinsCount} Parent ASIN). Cần nghiên cứu nguồn hàng & giá nhập.`,
    });
  }

  const sourcesReport: RndDiscoverySourceReport[] = [
    {
      source: "Accounting & Orders (Historical + Cohorts)",
      rowsScanned: nicheStats.length + productStats.size,
      signalsDetected: revivalSignals,
      rejectedCount: revivalRejected,
      note: `Đã tính Historical Launch Cohorts (gồm cả SKU 0 đơn) cho ${launchCohorts.size} phôi.`,
    },
    {
      source: "Helium 10 Xray + Niche Research + New Releases (Parent ASIN Dedup)",
      rowsScanned: rawNicheRowsCount + rawNrRowsCount,
      signalsDetected: marketSignals,
      rejectedCount: marketRejected,
      note: `Nguồn bắt sóng chính (thay PPC Search Terms). Đã loại trùng ${dedupedRemovedCount} Child ASIN và ${marketRejected} cụm quá hạn.`,
    },
    {
      source: "Event Calendar (2026–2027)",
      rowsScanned: ALL_EVENTS.length,
      signalsDetected: eventSignals,
      rejectedCount: expiredEventsDetected.length,
      note: "Chỉ chọn sự kiện còn đủ thời gian trước hạn launch (-35 ngày).",
    },
    {
      source: "New Product Discovery (Horizon 2 & 3 ngoài danh mục NCE)",
      rowsScanned: marketClusters.length,
      signalsDetected: newProductSignals,
      rejectedCount: 0,
      note: `Phát hiện ${newProductSignals} cơ hội phôi mở rộng / phôi mới (kể cả unknown_product_type) không bị giới hạn bởi Accounting.`,
    },
  ];

  return {
    candidates: candidates.slice(0, 16),
    productStats,
    nicheStats,
    launchCohorts,
    marketClusters,
    expiredEventsDetected,
    dedupedParentsCount: dedupedRemovedCount,
    sourcesReport,
  };
}

export function getEventCalendarEntries(
  opportunities: Array<{ eventName: string | null; decisionStatus: RndDecisionStatus }>,
  now: Date = new Date()
): RndEventCalendarEntry[] {
  const entries: RndEventCalendarEntry[] = [];
  for (const ev of ALL_EVENTS) {
    let effDate = ev.eventDate;
    if (ev.eventType === "annual") {
      const init = resolveEventLifecycle(effDate, now);
      if (init.daysUntil !== null && init.daysUntil < -15) {
        effDate = `${Number(effDate.slice(0, 4)) + 1}${effDate.slice(4)}`;
      }
    }
    const lc = resolveEventLifecycle(effDate, now);
    const matching = opportunities.filter(
      (o) => o.eventName && o.eventName.toLowerCase() === ev.name.toLowerCase()
    );
    entries.push({
      eventId: ev.eventId,
      name: ev.name,
      eventDate: effDate,
      eventType: ev.eventType,
      daysUntil: lc.daysUntil ?? 0,
      launchDeadline: lc.launchDeadline ?? effDate,
      daysUntilLaunchDeadline: lc.daysUntilLaunchDeadline ?? 0,
      lifecycleStatus: lc.lifecycleStatus ?? "future",
      conceptCount: matching.length,
      readyCount: matching.filter((m) => m.decisionStatus === "ready" || m.decisionStatus === "approved").length,
      keywords: ev.keywords,
    });
  }
  return entries.sort((a, b) => a.daysUntil - b.daysUntil);
}

/**
 * Multi-Store Evaluation Engine:
 * Evaluates a Concept against a specific Store's DNA (Observed + Strategic),
 * 5-level Evidence Hierarchy (L1 Exact Store -> L5 External), and Dual Horizon (company vs store).
 */
export function computeStoreFitEvaluation(params: {
  opportunity: RndOpportunity;
  storeProfile: RndStoreProfile;
  storeProductStats: Map<string, InternalProductStat>;
  groupProductStats: Map<string, InternalProductStat>;
  storeNicheStats: InternalNicheStat[];
  storeLaunchCohorts: Map<string, RndLaunchCohort>;
  groupLaunchCohorts: Map<string, RndLaunchCohort>;
  storeSimilarSkus: RndSimilarSkuTrend[];
}): Omit<RndConceptStoreEvaluation, "id" | "routingRank" | "routingStatus" | "routingNote"> {
  const { opportunity, storeProfile } = params;
  const targetPt = normalizeProductType(opportunity.targetProductType);
  const obs = storeProfile.observedDna;
  const strat = storeProfile.strategicDna;

  const storePtStat = params.storeProductStats.get(targetPt) ?? null;
  const groupPtStat = params.groupProductStats.get(targetPt) ?? null;
  const storeNicheMatch =
    params.storeNicheStats.find(
      (n) =>
        n.productType === targetPt &&
        (opportunity.niche.toLowerCase().includes(n.niche.toLowerCase()) ||
          n.niche.toLowerCase().includes(opportunity.niche.toLowerCase()))
    ) ?? null;

  // Dual Horizon: Company Horizon vs Store Horizon
  const companyHorizon: RndHorizon =
    opportunity.companyHorizon ??
    (groupPtStat && groupPtStat.skus >= 5 && groupPtStat.orders >= 50
      ? "H1"
      : groupPtStat && groupPtStat.skus > 0
        ? "H2"
        : "H3");
  const storeHorizon: RndHorizon =
    storePtStat && storePtStat.skus >= 3 && storePtStat.orders >= 30
      ? "H1"
      : storePtStat && storePtStat.skus > 0
        ? "H2"
        : "H3";

  // 5-Level Evidence Hierarchy
  const ppcMatch = obs.winningKeywords.find((k) => {
    const t = k.term.toLowerCase();
    return t.includes(targetPt.split(" ")[0]) || opportunity.niche.toLowerCase().split(" ").some((w) => w.length >= 4 && t.includes(w));
  });
  const evidenceLevel: RndEvidenceLevel =
    storeNicheMatch && storeNicheMatch.orders >= 10
      ? "L1_exact_store"
      : storePtStat && storePtStat.orders >= 10
        ? "L2_store_cohort"
        : groupPtStat && groupPtStat.orders >= 50
          ? "L4_group_benchmark"
          : "L5_external";

  // Store-specific Financials (prefer Store L1/L2 -> fallback Group L4 with note)
  const effectivePtStat = storePtStat && storePtStat.orders >= 5 ? storePtStat : groupPtStat;
  const isGroupBenchmark = !(storePtStat && storePtStat.orders >= 5) && Boolean(groupPtStat);
  const unitProfit = effectivePtStat?.avgProfitPerUnit ?? opportunity.estimatedProfitPerUnit ?? null;
  const marginPct = effectivePtStat?.marginPct ?? opportunity.financials.marginPct ?? null;
  const targetPrice = opportunity.evidence.present.directMarket?.medianPrice ?? opportunity.financials.targetPrice ?? obs.asp ?? null;

  const financials: RndFinancials = {
    ...opportunity.financials,
    contributionPerUnit: unitProfit,
    historicalProfitPerUnit: unitProfit,
    marginPct,
    targetPrice,
    blankInventory: storePtStat?.inventoryQty ?? null,
    dataSource:
      storePtStat && storePtStat.orders >= 5
        ? `${storeProfile.storeName} Accounting (${storePtStat.skus} SKU, ${storePtStat.orders} đơn)`
        : isGroupBenchmark
          ? `Group Benchmark NCE (Store ${storeProfile.storeName} chưa bán phôi ${targetPt})`
          : `Chưa có dữ liệu nội bộ cho ${targetPt}`,
  };

  // Store-specific Forecast
  const storeCohort = params.storeLaunchCohorts.get(targetPt) ?? null;
  const groupCohort = params.groupLaunchCohorts.get(targetPt) ?? null;
  const forecast = buildLaunchRampForecast({
    directMarket: opportunity.evidence.present.directMarket,
    contributionPerUnit: unitProfit,
    launchCohort: storeCohort ?? groupCohort,
    lifecycleStatus: opportunity.taxonomy.eventLifecycleStatus,
    demandPattern: opportunity.taxonomy.demandPattern,
    daysUntilEvent: opportunity.evidence.future.daysUntilEvent,
  });
  const expectedProfit90d = forecast.scenarios?.[1]?.profit90d ?? null;

  // 8-Component Store-Fit Scoring Engine (100 pts total)
  const fitBreakdown: RndStoreFitComponent[] = [];

  // 1. Phù hợp tệp khách hàng & định vị (20%)
  let posScore = 10;
  if (strat.positioning === "Premium" && (targetPrice ?? 0) >= 24) posScore = 19;
  else if (strat.positioning === "Mass Market" && (targetPrice ?? 99) <= 23) posScore = 18;
  else if (strat.positioning === "Personalized" || strat.positioning === "Gift") posScore = 17;
  else if (strat.positioning === "Niche Specialist") posScore = 16;
  fitBreakdown.push({
    key: "positioning",
    label: "Phù hợp tệp khách hàng & định vị",
    weight: 20,
    score: posScore,
    detail: `Định vị ${strat.positioning}${targetPrice ? ` · Giá thị trường ~$${targetPrice}` : ""}`,
  });

  // 2. Lợi nhuận kỳ vọng tại Store (20%)
  const profitScore =
    expectedProfit90d != null
      ? clamp(Math.round((expectedProfit90d / 1200) * 16 + ((marginPct ?? 0) / 30) * 4), 2, 20)
      : unitProfit != null && unitProfit > 0
        ? clamp(Math.round((unitProfit / 8) * 14), 4, 16)
        : 6;
  fitBreakdown.push({
    key: "expected_profit",
    label: "Lợi nhuận kỳ vọng tại Store",
    weight: 20,
    score: profitScore,
    detail:
      expectedProfit90d != null
        ? `Dự báo lãi 90 ngày: $${expectedProfit90d.toLocaleString("en-US")} (${isGroupBenchmark ? "theo Group Benchmark" : "theo Store"})`
        : "Chưa đủ dữ liệu dự báo lợi nhuận 90 ngày",
  });

  // 3. Lịch sử thành công ngách tương đồng (15%)
  const nicheScore = storeNicheMatch
    ? clamp(Math.round(8 + Math.min(7, storeNicheMatch.orders / 15)), 8, 15)
    : storePtStat && storePtStat.orders >= 20
      ? 10
      : 4;
  fitBreakdown.push({
    key: "niche_history",
    label: "Lịch sử thành công ngách tương đồng",
    weight: 15,
    score: nicheScore,
    detail: storeNicheMatch
      ? `Store đã bán ${storeNicheMatch.orders} đơn ngách này ($${Math.round(storeNicheMatch.profit)} lãi)`
      : `Store chưa có lịch sử trực tiếp ở ngách "${opportunity.niche}"`,
  });

  // 4. PPC & khả năng tiếp cận keyword (15%)
  const ppcScore = ppcMatch ? clamp(10 + Math.min(5, ppcMatch.orders), 10, 15) : obs.winningKeywords.length > 0 ? 8 : 5;
  fitBreakdown.push({
    key: "ppc_access",
    label: "PPC & khả năng tiếp cận keyword",
    weight: 15,
    score: ppcScore,
    detail: ppcMatch
      ? `Store đã có PPC win "${ppcMatch.term}" (${ppcMatch.orders} đơn)`
      : "Chưa có keyword PPC trùng trực tiếp tại Store",
  });

  // 5. Khả năng cạnh tranh (10%)
  const avgRev = opportunity.evidence.present.directMarket?.avgReviews ?? null;
  const maxRev = strat.maxCompetitorReviews ?? (obs.lifecycleStage === "new" ? 150 : 600);
  const compScore =
    avgRev == null ? 5 : avgRev <= maxRev ? 10 : avgRev <= maxRev * 2 ? 6 : 2;
  fitBreakdown.push({
    key: "competition",
    label: "Khả năng cạnh tranh",
    weight: 10,
    score: compScore,
    detail:
      avgRev != null
        ? `Review TB đối thủ: ${avgRev} (ngưỡng Store: ${maxRev})`
        : "Chưa có số liệu review đối thủ trực tiếp",
  });

  // 6. Phù hợp danh mục chiến lược (10%)
  const isExcluded = strat.excludedProductTypes.some((p) => normalizeProductType(p) === targetPt);
  const isTargeted = strat.targetProductTypes.some((p) => normalizeProductType(p) === targetPt);
  const isTargetNiche = strat.targetNiches.some((n) => opportunity.niche.toLowerCase().includes(n.toLowerCase()));
  const stratScore = isExcluded ? 0 : isTargeted && isTargetNiche ? 10 : isTargeted || isTargetNiche ? 8 : 5;
  fitBreakdown.push({
    key: "strategic_fit",
    label: "Phù hợp danh mục chiến lược",
    weight: 10,
    score: stratScore,
    detail: isExcluded
      ? `Phôi ${targetPt} nằm trong danh sách hạn chế của Store`
      : isTargeted
        ? `Khớp phôi mục tiêu (${targetPt}) trong Strategic DNA`
        : `Mở rộng ngoài danh mục trọng tâm hiện tại`,
  });

  // 7. Năng lực vận hành & nguồn lực (5%)
  const opsScore = storeHorizon === "H1" ? 5 : storeHorizon === "H2" ? 4 : strat.allowNewProducts ? 3 : 1;
  fitBreakdown.push({
    key: "operational",
    label: "Năng lực vận hành & nguồn lực",
    weight: 5,
    score: opsScore,
    detail: `Store Horizon: ${storeHorizon} (Company: ${companyHorizon})`,
  });

  // 8. Khả năng mở rộng không tự cạnh tranh (5%)
  const highCannibal = params.storeSimilarSkus.find((s) => s.cannibalizationRisk === "high");
  const medCannibal = params.storeSimilarSkus.find((s) => s.cannibalizationRisk === "medium");
  const cannibalizationRisk: "low" | "medium" | "high" = highCannibal ? "high" : medCannibal ? "medium" : "low";
  const cannibalizationNote = highCannibal
    ? `Trùng tệp SKU ${highCannibal.sku} đang tăng trưởng tại ${storeProfile.storeName}`
    : medCannibal
      ? `Có SKU ${medCannibal.sku} đang bán ổn định cùng ngách tại Store`
      : "Không trùng SKU đang tăng trưởng tại Store";
  const nonCannibalScore = highCannibal ? 1 : medCannibal ? 3 : 5;
  fitBreakdown.push({
    key: "non_cannibal",
    label: "Khả năng mở rộng không tự cạnh tranh",
    weight: 5,
    score: nonCannibalScore,
    detail: cannibalizationNote,
  });

  const storeFitScore = clamp(
    fitBreakdown.reduce((s, c) => s + c.score, 0),
    0,
    100
  );

  const evidenceConfidenceScore = clamp(
    Math.round(
      opportunity.confidenceScore * 0.65 +
      (evidenceLevel === "L1_exact_store"
        ? 35
        : evidenceLevel === "L2_store_cohort"
          ? 25
          : evidenceLevel === "L4_group_benchmark"
            ? 15
            : 5)
    ),
    15,
    98
  );

  const operationalReadinessScore =
    storeHorizon === "H1" ? 88 : storeHorizon === "H2" ? 58 : 24;

  return {
    teamId: storeProfile.teamId,
    opportunityId: opportunity.id,
    storeId: storeProfile.storeId,
    storeName: storeProfile.storeName,
    marketOpportunityScore: opportunity.marketOpportunityScore ?? opportunity.opportunityScore,
    conceptQualityScore: opportunity.opportunityScore ?? 68,
    storeFitScore,
    evidenceConfidenceScore,
    operationalReadinessScore,
    companyHorizon,
    storeHorizon,
    evidenceLevel,
    expectedProfit90d,
    estimatedProfitPerUnit: unitProfit,
    financials,
    forecast,
    fitBreakdown,
    cannibalizationRisk,
    cannibalizationNote,
  } as Omit<RndConceptStoreEvaluation, "id" | "routingRank" | "routingStatus" | "routingNote">;
}
