import {
  computeStoreFitEvaluation,
  loadInternalLaunchCohorts,
  loadInternalNicheStats,
  loadInternalProductStats,
  loadSimilarSkuTrends,
  query,
  type InternalNicheStat,
  type InternalProductStat,
} from "./engine";
import { listStoreProfiles } from "./store-dna";
import type {
  RndConceptStoreEvaluation,
  RndLaunchCohort,
  RndOpportunity,
  RndPortfolioConflict,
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

export async function evaluateAndRouteConceptsForStores(
  teamId: string,
  opportunities: RndOpportunity[]
): Promise<{
  evaluationsCount: number;
  conflictsDetected: number;
}> {
  if (!opportunities.length) return { evaluationsCount: 0, conflictsDetected: 0 };

  const storeProfiles = await listStoreProfiles(teamId, true);
  if (!storeProfiles.length) return { evaluationsCount: 0, conflictsDetected: 0 };

  const [groupProductStats, groupLaunchCohorts] = await Promise.all([
    loadInternalProductStats(teamId, null),
    loadInternalLaunchCohorts(teamId, null),
  ]);

  const storeCache = new Map<
    string,
    {
      productStats: Map<string, InternalProductStat>;
      nicheStats: InternalNicheStat[];
      launchCohorts: Map<string, RndLaunchCohort>;
    }
  >();

  await Promise.all(
    storeProfiles.map(async (sp) => {
      const [productStats, nicheStats, launchCohorts] = await Promise.all([
        loadInternalProductStats(teamId, sp.storeId),
        loadInternalNicheStats(teamId, sp.storeId),
        loadInternalLaunchCohorts(teamId, sp.storeId),
      ]);
      storeCache.set(sp.storeId, { productStats, nicheStats, launchCohorts });
    })
  );

  let evaluationsCount = 0;
  let conflictsDetected = 0;

  // Clear old open conflicts for regenerated pending opportunities
  const oppIds = opportunities.map((o) => o.id);
  await query(
    `DELETE FROM rnd_portfolio_conflicts WHERE team_id = $1 AND opportunity_id = ANY($2::uuid[])`,
    [teamId, oppIds]
  ).catch(() => {});

  for (const opp of opportunities) {
    const evals: Array<
      Omit<RndConceptStoreEvaluation, "id" | "routingRank" | "routingStatus" | "routingNote">
    > = [];

    for (const sp of storeProfiles) {
      // If opportunity is strictly store-scoped, still evaluate all stores for comparison,
      // but prioritize the target store if scores tie.
      const sc = storeCache.get(sp.storeId)!;
      const storeSimilarSkus = await loadSimilarSkuTrends(
        teamId,
        opp.niche,
        opp.targetProductType,
        sp.storeId
      );
      const ev = computeStoreFitEvaluation({
        opportunity: opp,
        storeProfile: sp,
        storeProductStats: sc.productStats,
        groupProductStats,
        storeNicheStats: sc.nicheStats,
        storeLaunchCohorts: sc.launchCohorts,
        groupLaunchCohorts,
        storeSimilarSkus,
      });
      evals.push(ev);
    }

    // Sort stores by Store-Fit DESC, then Expected Profit 90d DESC
    evals.sort((a, b) => {
      if (opp.storeId) {
        if (a.storeId === opp.storeId && b.storeId !== opp.storeId) return -1;
        if (b.storeId === opp.storeId && a.storeId !== opp.storeId) return 1;
      }
      const fitDiff = b.storeFitScore - a.storeFitScore;
      if (fitDiff !== 0) return fitDiff;
      return (b.expectedProfit90d ?? -9999) - (a.expectedProfit90d ?? -9999);
    });

    const primary = evals[0];
    const secondary = evals[1];

    for (let i = 0; i < evals.length; i++) {
      const e = evals[i];
      const rank = i + 1;
      const routingStatus: RndConceptStoreEvaluation["routingStatus"] =
        rank === 1 && e.storeFitScore >= 60
          ? "recommended"
          : e.storeFitScore >= 55
          ? "alternative"
          : "not_recommended";

      const routingNote =
        rank === 1 && e.storeFitScore >= 60
          ? `Ưu tiên phân bổ cho ${e.storeName} (${e.storeFitScore}/100) · ${e.evidenceLevel}`
          : routingStatus === "alternative"
          ? `Phương án 2 (${e.storeFitScore}/100) — cần góc tiếp cận/sub-niche khác biệt để tránh trùng ${primary.storeName}`
          : `Chưa tối ưu cho ${e.storeName} (${e.storeFitScore}/100)`;

      await query(
        `INSERT INTO rnd_concept_store_evaluations (
           team_id, opportunity_id, store_id, store_name,
           market_opportunity_score, concept_quality_score, store_fit_score,
           evidence_confidence_score, operational_readiness_score,
           company_horizon, store_horizon, evidence_level,
           expected_profit_90d, estimated_profit_per_unit,
           financials, forecast, fit_breakdown,
           routing_rank, routing_status, routing_note,
           cannibalization_risk, cannibalization_note, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,now())
         ON CONFLICT (opportunity_id, store_id)
         DO UPDATE SET
           market_opportunity_score = EXCLUDED.market_opportunity_score,
           concept_quality_score = EXCLUDED.concept_quality_score,
           store_fit_score = EXCLUDED.store_fit_score,
           evidence_confidence_score = EXCLUDED.evidence_confidence_score,
           operational_readiness_score = EXCLUDED.operational_readiness_score,
           company_horizon = EXCLUDED.company_horizon,
           store_horizon = EXCLUDED.store_horizon,
           evidence_level = EXCLUDED.evidence_level,
           expected_profit_90d = EXCLUDED.expected_profit_90d,
           estimated_profit_per_unit = EXCLUDED.estimated_profit_per_unit,
           financials = EXCLUDED.financials,
           forecast = EXCLUDED.forecast,
           fit_breakdown = EXCLUDED.fit_breakdown,
           routing_rank = EXCLUDED.routing_rank,
           routing_status = EXCLUDED.routing_status,
           routing_note = EXCLUDED.routing_note,
           cannibalization_risk = EXCLUDED.cannibalization_risk,
           cannibalization_note = EXCLUDED.cannibalization_note,
           updated_at = now()`,
        [
          teamId,
          opp.id,
          e.storeId,
          e.storeName,
          e.marketOpportunityScore,
          e.conceptQualityScore,
          e.storeFitScore,
          e.evidenceConfidenceScore,
          e.operationalReadinessScore,
          e.companyHorizon,
          e.storeHorizon,
          e.evidenceLevel,
          e.expectedProfit90d,
          e.estimatedProfitPerUnit,
          JSON.stringify(e.financials),
          JSON.stringify(e.forecast),
          JSON.stringify(e.fitBreakdown),
          rank,
          routingStatus,
          routingNote,
          e.cannibalizationRisk,
          e.cannibalizationNote,
        ]
      );
      evaluationsCount += 1;
    }

    // Upsert top recommended store assignment
    if (primary && primary.storeFitScore >= 60) {
      await query(
        `INSERT INTO rnd_opportunity_assignments (
           team_id, opportunity_id, store_id, store_name, assignment_status, rationale, updated_at
         ) VALUES ($1,$2,$3,$4,'recommended',$5,now())
         ON CONFLICT (opportunity_id, store_id)
         DO UPDATE SET rationale = EXCLUDED.rationale, updated_at = now()`,
        [
          teamId,
          opp.id,
          primary.storeId,
          primary.storeName,
          `Store-Fit ${primary.storeFitScore}/100 · Dự báo 90d: $${primary.expectedProfit90d ?? 0}`,
        ]
      );
    }

    // Update opp's top-level store_fit_score / store_horizon if scoped to a store
    const targetEval = opp.storeId ? evals.find((e) => e.storeId === opp.storeId) ?? primary : primary;
    if (targetEval) {
      await query(
        `UPDATE rnd_opportunities SET
           store_fit_score = $1,
           company_horizon = $2,
           store_horizon = $3,
           evidence_level = $4,
           concept_quality_score = $5
         WHERE id = $6`,
        [
          targetEval.storeFitScore,
          targetEval.companyHorizon,
          targetEval.storeHorizon,
          targetEval.evidenceLevel,
          targetEval.conceptQualityScore,
          opp.id,
        ]
      );
    }

    // Detect cross-store overlap / cannibalization conflict
    if (primary && secondary && primary.storeFitScore >= 65 && secondary.storeFitScore >= 65) {
      conflictsDetected += 1;
      await query(
        `INSERT INTO rnd_portfolio_conflicts (
           team_id, opportunity_id, primary_store_id, primary_store_name,
           conflicting_store_id, conflicting_store_name,
           conflict_type, severity, overlap_detail, resolution_note, status
         ) VALUES ($1,$2,$3,$4,$5,$6,'niche_overlap','medium',$7,$8,'open')`,
        [
          teamId,
          opp.id,
          primary.storeId,
          primary.storeName,
          secondary.storeId,
          secondary.storeName,
          `Cả ${primary.storeName} (${primary.storeFitScore}/100) và ${secondary.storeName} (${secondary.storeFitScore}/100) đều phù hợp concept "${opp.title}".`,
          `Ưu tiên giao concept gốc cho ${primary.storeName}; ${secondary.storeName} nên biến tấu sub-niche hoặc phôi khác.`,
        ]
      );
    }
  }

  return { evaluationsCount, conflictsDetected };
}

export async function assignOpportunityToStore(
  teamId: string,
  opportunityId: string,
  storeId: string,
  assignedByName: string,
  strategyAngle?: string
): Promise<void> {
  const { rows: storeRows } = await query<{ id: string; name: string; marketplace: string }>(
    `SELECT id, name, marketplace FROM stores WHERE id = $1`,
    [storeId]
  );
  if (!storeRows.length) throw new Error("Store không tồn tại");
  const st = storeRows[0];

  await query(
    `UPDATE rnd_opportunity_assignments SET assignment_status = 'alternative', updated_at = now()
     WHERE team_id = $1 AND opportunity_id = $2 AND store_id <> $3 AND assignment_status = 'assigned'`,
    [teamId, opportunityId, storeId]
  );

  await query(
    `INSERT INTO rnd_opportunity_assignments (
       team_id, opportunity_id, store_id, store_name, marketplace, assignment_status, strategy_angle, assigned_by_name, updated_at
     ) VALUES ($1,$2,$3,$4,$5,'assigned',$6,$7,now())
     ON CONFLICT (opportunity_id, store_id)
     DO UPDATE SET
       assignment_status = 'assigned',
       strategy_angle = COALESCE(EXCLUDED.strategy_angle, rnd_opportunity_assignments.strategy_angle),
       assigned_by_name = EXCLUDED.assigned_by_name,
       updated_at = now()`,
    [teamId, opportunityId, st.id, st.name, st.marketplace, strategyAngle ?? null, assignedByName]
  );

  await query(
    `UPDATE rnd_concept_store_evaluations
     SET routing_status = CASE WHEN store_id = $3 THEN 'assigned' ELSE routing_status END,
         updated_at = now()
     WHERE team_id = $1 AND opportunity_id = $2`,
    [teamId, opportunityId, storeId]
  );

  await query(
    `UPDATE rnd_portfolio_conflicts SET status = 'resolved', resolution_note = $3
     WHERE team_id = $1 AND opportunity_id = $2 AND status = 'open'`,
    [teamId, opportunityId, `Đã phân bổ chính thức cho ${st.name} bởi ${assignedByName}`]
  );
}

export async function listStoreEvaluationsMap(
  teamId: string
): Promise<Map<string, RndConceptStoreEvaluation[]>> {
  const { rows } = await query<any>(
    `SELECT * FROM rnd_concept_store_evaluations
     WHERE team_id = $1
     ORDER BY routing_rank ASC, store_fit_score DESC`,
    [teamId]
  );
  const map = new Map<string, RndConceptStoreEvaluation[]>();
  for (const r of rows) {
    const item: RndConceptStoreEvaluation = {
      id: r.id,
      opportunityId: r.opportunity_id,
      storeId: r.store_id,
      storeName: r.store_name,
      marketOpportunityScore: r.market_opportunity_score != null ? Number(r.market_opportunity_score) : null,
      conceptQualityScore: r.concept_quality_score != null ? Number(r.concept_quality_score) : null,
      storeFitScore: Number(r.store_fit_score) || 0,
      evidenceConfidenceScore: Number(r.evidence_confidence_score) || 0,
      operationalReadinessScore: r.operational_readiness_score != null ? Number(r.operational_readiness_score) : null,
      companyHorizon: r.company_horizon ?? "H1",
      storeHorizon: r.store_horizon ?? "H1",
      evidenceLevel: r.evidence_level ?? "L5_external",
      expectedProfit90d: r.expected_profit_90d != null ? Number(r.expected_profit_90d) : null,
      estimatedProfitPerUnit: r.estimated_profit_per_unit != null ? Number(r.estimated_profit_per_unit) : null,
      financials: parseJson(r.financials, null),
      forecast: parseJson(r.forecast, null),
      fitBreakdown: parseJson(r.fit_breakdown, []),
      routingRank: Number(r.routing_rank) || 1,
      routingStatus: r.routing_status ?? "candidate",
      routingNote: r.routing_note ?? null,
      cannibalizationRisk: r.cannibalization_risk ?? "low",
      cannibalizationNote: r.cannibalization_note ?? null,
    };
    const arr = map.get(item.opportunityId) ?? [];
    arr.push(item);
    map.set(item.opportunityId, arr);
  }
  return map;
}

export async function listPortfolioConflicts(teamId: string): Promise<RndPortfolioConflict[]> {
  const { rows } = await query<any>(
    `SELECT * FROM rnd_portfolio_conflicts
     WHERE team_id = $1
     ORDER BY created_at DESC
     LIMIT 40`,
    [teamId]
  );
  return rows.map((r) => ({
    id: r.id,
    opportunityId: r.opportunity_id ?? null,
    primaryStoreId: r.primary_store_id ?? null,
    primaryStoreName: r.primary_store_name ?? null,
    conflictingStoreId: r.conflicting_store_id ?? null,
    conflictingStoreName: r.conflicting_store_name ?? null,
    conflictType: r.conflict_type,
    severity: r.severity,
    overlapDetail: r.overlap_detail,
    resolutionNote: r.resolution_note ?? null,
    status: r.status,
    createdAt: r.created_at,
  }));
}
