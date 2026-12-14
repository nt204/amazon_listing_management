import { listSnapshots } from "@/lib/niche-research/snapshot-store";
import {
  decomposeAndValidateConcepts,
  generateConceptVisualImage,
  generateOnDemandMissionConcept,
} from "./brief";
import { evaluateAndRouteConceptsForStores, listStoreEvaluationsMap } from "./coordinator";
import { evaluateRnd2026Process } from "./process-2026";
import { researchSearchTermsWithH10 } from "./tools";
import {
  classifyEventTaxonomy,
  generateParentCandidates,
  getEventCalendarEntries,
  loadInternalLaunchCohorts,
  loadInternalNicheStats,
  loadInternalProductStats,
  loadSimilarSkuTrends,
  normalizeProductType,
  query,
  queryDirectMarketForConcept,
  validateAndScoreConcept,
} from "./engine";
import type {
  RndCardKind,
  RndDecisionStatus,
  RndDiscoveryRunReport,
  RndEvidenceAudit,
  RndEventCalendarEntry,
  RndExperiment,
  RndExperimentOutcomeStatus,
  RndHorizon,
  RndLearningStats,
  RndOpportunity,
  RndPortfolioWeights,
  RndResearchJob,
  RndScope,
  RndSourcingProfile,
  RndStoreProfile,
} from "./types";

interface OppRow {
  id: string;
  team_id: string;
  scope?: RndScope | null;
  store_id?: string | null;
  store_name?: string | null;
  company_horizon?: RndHorizon | null;
  store_horizon?: RndHorizon | null;
  store_fit_score?: number | null;
  concept_quality_score?: number | null;
  evidence_level?: RndOpportunity["evidenceLevel"] | null;
  opportunity_type: RndOpportunity["opportunityType"];
  horizon: RndHorizon | null;
  card_kind: RndCardKind | null;
  decision_status: RndDecisionStatus;
  title: string;
  niche: string;
  product_type: string;
  target_product_type: string | null;
  source_product_type: string | null;
  event_name: string | null;
  event_date: string | null;
  opportunity_score: number | null;
  market_opportunity_score: number | null;
  operational_readiness_score: number | null;
  confidence_score: number;
  estimated_profit_per_unit: number | null;
  taxonomy: RndOpportunity["taxonomy"] | null;
  score_breakdown: RndOpportunity["scoreBreakdown"];
  evidence: RndOpportunity["evidence"];
  financials: RndOpportunity["financials"] | null;
  forecast: RndOpportunity["forecast"] | null;
  risk_checks: RndOpportunity["riskChecks"] | null;
  missing_data: string[] | null;
  brief: RndOpportunity["brief"];
  score_version: string | null;
  fingerprint: string | null;
  concept_image_url: string | null;
  sourcing_profile: RndSourcingProfile | null;
  evidence_audit: RndEvidenceAudit | null;
  status: RndOpportunity["status"];
  reject_reason: string | null;
  reviewed_by_name: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
}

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

function mapOppRow(r: OppRow): RndOpportunity {
  const targetPt = r.target_product_type || r.product_type;
  const taxonomy = parseJson(r.taxonomy, classifyEventTaxonomy(r.title).taxonomy);
  const scoreBreakdown = parseJson(r.score_breakdown, {
    model: "concept_validation" as const,
    availableWeight: 0,
    totalWeight: 100,
    components: [],
  });
  const evidence = parseJson(r.evidence, {} as RndOpportunity["evidence"]);
  const financials = parseJson<RndOpportunity["financials"] | null>(r.financials, null);
  const forecast = parseJson<RndOpportunity["forecast"] | null>(r.forecast, null);
  const riskChecks = parseJson<RndOpportunity["riskChecks"] | null>(r.risk_checks, null);
  const missingData = parseJson<string[]>(r.missing_data, []);
  const brief = parseJson(r.brief, {} as RndOpportunity["brief"]);
  const sourcingProfile = parseJson<RndSourcingProfile | null>(r.sourcing_profile, null);
  const evidenceAudit = parseJson<RndEvidenceAudit | null>(r.evidence_audit, null);
  const bucket =
    r.opportunity_type === "cross_product" || r.opportunity_type === "cross_niche"
      ? "validate"
      : (evidence?.past?.orders ?? 0) > 0
        ? "exploit"
        : "explore";

  const horizon = (r.horizon as RndHorizon) ?? "H1";
  const directMarket = evidence?.present?.directMarket ?? null;
  const sourceMarket = evidence?.present?.sourceMarket ?? null;
  const h10Kw = (brief?.keywords ?? []).filter((k) => (k.searchVolume ?? 0) > 0);
  const topKwVol = h10Kw.length > 0 ? Math.max(...h10Kw.map((k) => k.searchVolume ?? 0)) : null;
  const kwSv1000 = h10Kw.filter((k) => (k.searchVolume ?? 0) >= 1000).length;
  const process2026 = evaluateRnd2026Process({
    productType: targetPt,
    niche: r.niche,
    horizon,
    marketPrice: financials?.targetPrice ?? directMarket?.medianPrice ?? sourceMarket?.medianPrice ?? null,
    historicalProfitPerUnit: financials?.historicalProfitPerUnit ?? (r.estimated_profit_per_unit != null ? Number(r.estimated_profit_per_unit) : null),
    historicalMarginPct: financials?.marginPct ?? null,
    directSalesMonthly: directMarket?.totalMonthlySales ?? null,
    directParentCount: directMarket?.parentAsinsCount ?? 0,
    avgReviews: directMarket?.avgReviews ?? sourceMarket?.avgReviews ?? null,
    topKeywordVolume: topKwVol,
    keywordCount: brief?.keywords?.length ?? 0,
    keywordsSv1000Plus: kwSv1000,
    refAsinCount: directMarket?.refAsins?.length ?? sourceMarket?.refAsins?.length ?? 0,
    winningAngle: brief?.winningAngle ?? r.title,
    competitiveAdvantage: brief?.designerBrief2026?.competitiveAdvantage ?? brief?.winningAngle ?? null,
    hasCustomerReviewInsight: Boolean(directMarket && directMarket.refAsins?.length > 0),
    ipRiskLevel: riskChecks?.ip?.riskLevel ?? "low",
    hasDirectMarket: Boolean(directMarket && (directMarket.totalMonthlySales ?? 0) > 0),
    hasH10KeywordData: h10Kw.length > 0,
    hasInternalHistory: Boolean((evidence?.past?.orders ?? 0) > 0),
  });

  return {
    id: r.id,
    teamId: r.team_id,
    scope: (r.scope as RndScope) ?? (r.store_id ? "store" : "company"),
    storeId: r.store_id ?? null,
    storeName: r.store_name ?? null,
    opportunityType: r.opportunity_type,
    bucket,
    horizon,
    companyHorizon: (r.company_horizon as RndHorizon) ?? (r.horizon as RndHorizon) ?? "H1",
    storeHorizon: (r.store_horizon as RndHorizon) ?? (r.horizon as RndHorizon) ?? "H1",
    cardKind: (r.card_kind as RndCardKind) ?? "concept",
    decisionStatus: r.decision_status ?? "need_research",
    title: r.title,
    niche: r.niche,
    productType: targetPt,
    targetProductType: targetPt,
    sourceProductType: r.source_product_type,
    eventName: r.event_name,
    eventDate: r.event_date ? String(r.event_date).slice(0, 10) : null,
    opportunityScore: r.opportunity_score != null ? Number(r.opportunity_score) : null,
    marketOpportunityScore: r.market_opportunity_score != null ? Number(r.market_opportunity_score) : null,
    conceptQualityScore: r.concept_quality_score != null ? Number(r.concept_quality_score) : null,
    storeFitScore: r.store_fit_score != null ? Number(r.store_fit_score) : null,
    operationalReadinessScore: r.operational_readiness_score != null ? Number(r.operational_readiness_score) : null,
    confidenceScore: Number(r.confidence_score),
    evidenceLevel: r.evidence_level ?? "L4_group_benchmark",
    winProbability: null,
    expectedProfit: forecast?.scenarios?.[1]?.profit90d ?? null,
    estimatedProfitPerUnit:
      r.estimated_profit_per_unit != null ? Number(r.estimated_profit_per_unit) : null,
    taxonomy,
    scoreBreakdown,
    evidence,
    financials: financials ?? {
      targetProductType: targetPt,
      sourceProductType: r.source_product_type,
      targetPrice: null,
      variableCost: null,
      adsCost: null,
      contributionPerUnit: r.estimated_profit_per_unit != null ? Number(r.estimated_profit_per_unit) : null,
      historicalProfitPerUnit: r.estimated_profit_per_unit != null ? Number(r.estimated_profit_per_unit) : null,
      marginPct: null,
      blankInventory: null,
      inventoryKind: "unknown",
      inventoryNote: "Chưa có dữ liệu tồn kho.",
      dataSource: "Legacy record",
      isInheritedFromSource: false,
    },
    forecast: forecast ?? {
      scenarios: null,
      nullReason: "Chưa tính dự báo V3.1.",
      breakEvenUnits: null,
      baselineSource: null,
      monthlyRampWeights: [0.35, 0.7, 1.0],
    },
    riskChecks: riskChecks ?? {
      directDemand: { status: "unknown", detail: "Chưa kiểm chứng" },
      unitEconomics: { status: "unknown", detail: "Chưa kiểm chứng" },
      capacity: { status: "unknown", detail: "Chưa kiểm chứng" },
      duplicate: { status: "pass", detail: "Chưa kiểm tra" },
      ip: { status: "pass", riskLevel: "low", detail: "Kiểm tra TM trước khi launch" },
      timing: { status: "pass", detail: "Evergreen" },
      checklist: [],
    },
    missingData,
    brief,
    scoreVersion: r.score_version ?? "v4.0",
    fingerprint: r.fingerprint ?? "",
    conceptImageUrl: r.concept_image_url ?? null,
    sourcingProfile,
    evidenceAudit,
    process2026,
    status: r.status,
    rejectReason: r.reject_reason,
    reviewedByName: r.reviewed_by_name,
    reviewedAt: r.reviewed_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

async function upsertOpportunity(c: RndOpportunity): Promise<RndOpportunity> {
  const { rows } = await query<OppRow>(
    `INSERT INTO rnd_opportunities (
       id, team_id, scope, store_id, store_name, company_horizon, store_horizon,
       store_fit_score, concept_quality_score, evidence_level,
       opportunity_type, horizon, card_kind, decision_status, title, niche, product_type,
       target_product_type, source_product_type, event_name, event_date,
       opportunity_score, market_opportunity_score, operational_readiness_score, confidence_score, estimated_profit_per_unit,
       taxonomy, score_breakdown, evidence, financials, forecast, risk_checks,
       missing_data, brief, score_version, fingerprint, concept_image_url, sourcing_profile, evidence_audit, status
     ) VALUES (
       $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34,$35,$36,$37,$38,$39,'pending'
     )
     ON CONFLICT (team_id, opportunity_type, lower(niche), lower(product_type))
     WHERE status = 'pending'
     DO UPDATE SET
       scope = EXCLUDED.scope,
       store_id = EXCLUDED.store_id,
       store_name = EXCLUDED.store_name,
       company_horizon = EXCLUDED.company_horizon,
       store_horizon = EXCLUDED.store_horizon,
       store_fit_score = EXCLUDED.store_fit_score,
       concept_quality_score = EXCLUDED.concept_quality_score,
       evidence_level = EXCLUDED.evidence_level,
       horizon = EXCLUDED.horizon,
       card_kind = EXCLUDED.card_kind,
       decision_status = EXCLUDED.decision_status,
       title = EXCLUDED.title,
       target_product_type = EXCLUDED.target_product_type,
       source_product_type = EXCLUDED.source_product_type,
       event_name = EXCLUDED.event_name,
       event_date = EXCLUDED.event_date,
       opportunity_score = EXCLUDED.opportunity_score,
       market_opportunity_score = EXCLUDED.market_opportunity_score,
       operational_readiness_score = EXCLUDED.operational_readiness_score,
       confidence_score = EXCLUDED.confidence_score,
       estimated_profit_per_unit = EXCLUDED.estimated_profit_per_unit,
       taxonomy = EXCLUDED.taxonomy,
       score_breakdown = EXCLUDED.score_breakdown,
       evidence = EXCLUDED.evidence,
       financials = EXCLUDED.financials,
       forecast = EXCLUDED.forecast,
       risk_checks = EXCLUDED.risk_checks,
       missing_data = EXCLUDED.missing_data,
       brief = EXCLUDED.brief,
       score_version = EXCLUDED.score_version,
       fingerprint = EXCLUDED.fingerprint,
       concept_image_url = COALESCE(rnd_opportunities.concept_image_url, EXCLUDED.concept_image_url),
       sourcing_profile = EXCLUDED.sourcing_profile,
       evidence_audit = EXCLUDED.evidence_audit,
       updated_at = now()
     RETURNING *`,
    [
      c.id,
      c.teamId,
      c.scope ?? "company",
      c.storeId ?? null,
      c.storeName ?? null,
      c.companyHorizon ?? c.horizon,
      c.storeHorizon ?? c.horizon,
      c.storeFitScore ?? null,
      c.conceptQualityScore ?? c.opportunityScore,
      c.evidenceLevel ?? "L4_group_benchmark",
      c.opportunityType,
      c.horizon,
      c.cardKind,
      c.decisionStatus,
      c.title,
      c.niche,
      c.targetProductType,
      c.targetProductType,
      c.sourceProductType,
      c.eventName,
      c.eventDate,
      c.opportunityScore,
      c.marketOpportunityScore,
      c.operationalReadinessScore,
      c.confidenceScore,
      c.estimatedProfitPerUnit,
      JSON.stringify(c.taxonomy),
      JSON.stringify(c.scoreBreakdown),
      JSON.stringify(c.evidence),
      JSON.stringify(c.financials),
      JSON.stringify(c.forecast),
      JSON.stringify(c.riskChecks),
      JSON.stringify(c.missingData),
      JSON.stringify(c.brief),
      c.scoreVersion,
      c.fingerprint,
      c.conceptImageUrl ?? null,
      c.sourcingProfile ? JSON.stringify(c.sourcingProfile) : null,
      c.evidenceAudit ? JSON.stringify(c.evidenceAudit) : null,
    ]
  );
  return mapOppRow(rows[0]);
}

export async function runRndAnalysis(
  teamId: string,
  portfolioWeights: RndPortfolioWeights = { h1: 60, h2: 25, h3: 15 },
  storeProfile?: RndStoreProfile | null
): Promise<{
  created: number;
  expiredSkipped: string[];
  queuedJobs: number;
  autoResearched: number;
  discoveryReport: RndDiscoveryRunReport;
  opportunities: RndOpportunity[];
}> {
  const {
    candidates,
    productStats,
    nicheStats,
    launchCohorts,
    expiredEventsDetected,
    dedupedParentsCount,
    sourcesReport,
  } = await generateParentCandidates(teamId, portfolioWeights, storeProfile);

  // Remove old pending concepts for the same scope/store so stale cards do not linger
  if (storeProfile) {
    await query(
      `DELETE FROM rnd_opportunities WHERE team_id = $1 AND status = 'pending' AND store_id = $2`,
      [teamId, storeProfile.storeId]
    );
  } else {
    await query(
      `DELETE FROM rnd_opportunities WHERE team_id = $1 AND status = 'pending' AND (store_id IS NULL OR scope = 'company')`,
      [teamId]
    );
  }

  const { rows: activeFpRows } = await query<{ fingerprint: string | null }>(
    `SELECT fingerprint FROM rnd_opportunities
     WHERE team_id = $1 AND status = 'approved' AND fingerprint IS NOT NULL
       ${storeProfile ? "AND (store_id = $2 OR store_id IS NULL)" : ""}`,
    storeProfile ? [teamId, storeProfile.storeId] : [teamId]
  );
  const existingFingerprints = new Set<string>(
    activeFpRows.map((r) => r.fingerprint).filter((fp): fp is string => Boolean(fp))
  );

  const concepts = await decomposeAndValidateConcepts({
    teamId,
    parents: candidates,
    productStats,
    nicheStats,
    launchCohorts,
    existingFingerprints,
    storeProfile,
  });

  const saved: RndOpportunity[] = [];
  const queuedJobIds: string[] = [];

  for (const c of concepts) {
    const opp = await upsertOpportunity(c);
    saved.push(opp);

    if (opp.decisionStatus === "need_research") {
      const job = await enqueueConceptVerification(
        teamId,
        opp.id,
        opp.brief.keywords.map((k) => k.term),
        opp.missingData
      );
      queuedJobIds.push(job.id);
    }
  }

  // P1 Agent Autonomy: automatically execute up to 5 queued research jobs within budget
  let autoResearched = 0;
  for (const jobId of queuedJobIds.slice(0, 5)) {
    try {
      const res = await runResearchJob(teamId, jobId);
      autoResearched += 1;
      if (res.concept) {
        const idx = saved.findIndex((s) => s.id === res.concept!.id);
        if (idx >= 0) saved[idx] = res.concept;
      }
    } catch {
      // ignore individual job failure within auto-budget
    }
  }

  // Evaluate & Route across all active stores (Group Portfolio Coordinator)
  await evaluateAndRouteConceptsForStores(teamId, saved).catch(() => { });

  const scopeLabel = storeProfile ? `Store ${storeProfile.storeName}` : "Toàn NCE GLOBAL";
  const summary = `[${scopeLabel}] Đã đọc ${sourcesReport.length} nguồn dữ liệu, loại trùng ${dedupedParentsCount} Child ASIN, loại ${expiredEventsDetected.length} cụm quá hạn launch, tạo ${saved.length} concept và tự động kiểm chứng ${autoResearched} job.`;
  const { rows: repRows } = await query<any>(
    `INSERT INTO rnd_discovery_runs (
       team_id, scope, store_id, sources_report, created_count, expired_skipped, deduped_parents_count, auto_researched_count, summary
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     RETURNING *`,
    [
      teamId,
      storeProfile ? "store" : "company",
      storeProfile?.storeId ?? null,
      JSON.stringify(sourcesReport),
      saved.length,
      JSON.stringify(expiredEventsDetected),
      dedupedParentsCount,
      autoResearched,
      summary,
    ]
  );

  const enriched = await listRndOpportunities(teamId, { storeId: storeProfile?.storeId ?? null });

  return {
    created: saved.length,
    expiredSkipped: expiredEventsDetected,
    queuedJobs: queuedJobIds.length,
    autoResearched,
    discoveryReport: mapDiscoveryReportRow(repRows[0]),
    opportunities: enriched.length ? enriched : saved,
  };
}

function mapDiscoveryReportRow(r: any): RndDiscoveryRunReport {
  return {
    id: r.id,
    teamId: r.team_id,
    scope: (r.scope as RndScope) ?? (r.store_id ? "store" : "company"),
    storeId: r.store_id ?? null,
    sourcesReport: parseJson(r.sources_report, []),
    createdCount: Number(r.created_count) || 0,
    expiredSkipped: parseJson(r.expired_skipped, []),
    dedupedParentsCount: Number(r.deduped_parents_count) || 0,
    autoResearchedCount: Number(r.auto_researched_count) || 0,
    summary: r.summary ?? "",
    createdAt: r.created_at,
  };
}

export async function getLatestDiscoveryReport(
  teamId: string,
  storeId?: string | null
): Promise<RndDiscoveryRunReport | null> {
  const { rows } = await query<any>(
    storeId
      ? `SELECT * FROM rnd_discovery_runs WHERE team_id = $1 AND store_id = $2 ORDER BY created_at DESC LIMIT 1`
      : `SELECT * FROM rnd_discovery_runs WHERE team_id = $1 AND (store_id IS NULL OR scope = 'company') ORDER BY created_at DESC LIMIT 1`,
    storeId ? [teamId, storeId] : [teamId]
  );
  return rows.length ? mapDiscoveryReportRow(rows[0]) : null;
}

export async function generateConceptImageForId(
  teamId: string,
  conceptId: string
): Promise<RndOpportunity> {
  const { rows } = await query<OppRow>(
    `SELECT * FROM rnd_opportunities WHERE id = $1 AND team_id = $2`,
    [conceptId, teamId]
  );
  if (!rows.length) throw new Error("Concept not found");
  const opp = mapOppRow(rows[0]);
  const refComp = opp.evidence.present.directMarket?.refAsins[0] ?? opp.evidence.present.sourceMarket?.refAsins[0] ?? null;
  const imageUrl = await generateConceptVisualImage({
    title: opp.title,
    targetProductType: opp.targetProductType,
    visualPrompt: opp.brief.visualPrompt,
    artStyle: opp.brief.artStyle,
    palette: opp.brief.palette,
    quoteIdeas: opp.brief.quoteIdeas,
    productionSpec: opp.brief.productionSpec,
    differentiation: opp.brief.designerBrief2026?.mustChange?.join("; ") || opp.brief.winningAngle,
    competitorTitle: refComp?.title,
  });
  const { rows: upd } = await query<OppRow>(
    `UPDATE rnd_opportunities SET concept_image_url = $1, updated_at = now()
     WHERE id = $2 AND team_id = $3
     RETURNING *`,
    [imageUrl, conceptId, teamId]
  );
  return mapOppRow(upd[0]);
}

export async function enqueueConceptVerification(
  teamId: string,
  conceptId: string,
  queries: string[],
  missingFields: string[],
  missionPrompt?: string | null
): Promise<RndResearchJob> {
  // Avoid duplicate queued jobs for the same concept
  const { rows: existing } = await query<any>(
    `SELECT * FROM rnd_research_jobs
     WHERE team_id = $1 AND concept_id = $2 AND status IN ('queued', 'running')
     LIMIT 1`,
    [teamId, conceptId]
  );
  if (existing.length > 0) {
    return mapJobRow(existing[0]);
  }

  const { rows } = await query<any>(
    `INSERT INTO rnd_research_jobs (team_id, concept_id, mission_prompt, queries, missing_fields, status, attempts, max_attempts)
     VALUES ($1, $2, $3, $4, $5, 'queued', 0, 3)
     RETURNING *`,
    [teamId, conceptId, missionPrompt ?? null, JSON.stringify(queries), JSON.stringify(missingFields)]
  );
  return mapJobRow(rows[0]);
}

export async function createOnDemandMission(
  teamId: string,
  missionPrompt: string,
  storeProfile?: RndStoreProfile | null
): Promise<{ concept: RndOpportunity; job: RndResearchJob | null }> {
  const storeId = storeProfile?.storeId ?? null;
  const [productStats, nicheStats] = await Promise.all([
    loadInternalProductStats(teamId, storeId),
    loadInternalNicheStats(teamId, storeId),
  ]);

  const { concept, queries } = await generateOnDemandMissionConcept({
    teamId,
    missionPrompt,
    productStats,
    nicheStats,
    storeProfile,
  });

  const saved = await upsertOpportunity(concept);
  await evaluateAndRouteConceptsForStores(teamId, [saved]).catch(() => { });
  let job: RndResearchJob | null = null;
  if (saved.decisionStatus === "need_research" || saved.missingData.length > 0) {
    job = await enqueueConceptVerification(teamId, saved.id, queries, saved.missingData, missionPrompt);
  }
  return { concept: saved, job };
}

export async function runResearchJob(
  teamId: string,
  jobId: string
): Promise<{ job: RndResearchJob; concept: RndOpportunity | null }> {
  const { rows: jobRows } = await query<any>(
    `SELECT * FROM rnd_research_jobs WHERE id = $1 AND team_id = $2`,
    [jobId, teamId]
  );
  if (!jobRows.length) throw new Error("Research job not found");
  const job = mapJobRow(jobRows[0]);

  if (job.attempts >= job.maxAttempts) {
    const { rows: upd } = await query<any>(
      `UPDATE rnd_research_jobs SET status = 'exhausted', error = 'Đã vượt quá giới hạn số lần thử (3/3)', updated_at = now()
       WHERE id = $1 RETURNING *`,
      [jobId]
    );
    return { job: mapJobRow(upd[0]), concept: null };
  }

  await query(
    `UPDATE rnd_research_jobs SET status = 'running', attempts = attempts + 1, updated_at = now() WHERE id = $1`,
    [jobId]
  );

  let updatedConcept: RndOpportunity | null = null;
  let matchedAsins = 0;
  let matchedKeywords = 0;

  if (job.conceptId) {
    const { rows: oppRows } = await query<OppRow>(
      `SELECT * FROM rnd_opportunities WHERE id = $1 AND team_id = $2`,
      [job.conceptId, teamId]
    );
    if (oppRows.length) {
      const opp = mapOppRow(oppRows[0]);
      const [productStats, nicheStats, launchCohorts] = await Promise.all([
        loadInternalProductStats(teamId),
        loadInternalNicheStats(teamId),
        loadInternalLaunchCohorts(teamId),
      ]);
      const targetPt = normalizeProductType(opp.targetProductType);
      const sourcePt = opp.sourceProductType ? normalizeProductType(opp.sourceProductType) : null;
      const directMarket = await queryDirectMarketForConcept(teamId, {
        niche: opp.niche,
        targetProductType: targetPt,
        keywords: job.queries.length ? job.queries : opp.brief.keywords.map((k) => k.term),
      });
      matchedAsins = directMarket?.parentAsinsCount ?? 0;

      // Also enqueue niche scan request if 0 direct ASINs found and user has scan_requests table
      if (!directMarket && job.queries[0]) {
        await query(
          `INSERT INTO niche_scan_requests (team_id, keyword, status, requested_by)
           VALUES ($1, $2, 'pending', 'ai-rnd-queue')
           ON CONFLICT DO NOTHING`,
          [teamId, `${opp.niche} ${targetPt}`.slice(0, 120)]
        ).catch(() => { });
      }

      const targetInternal = productStats.get(targetPt) ?? null;
      const sourceInternal = sourcePt ? productStats.get(sourcePt) ?? null : null;
      const targetNicheInternal =
        nicheStats.find(
          (n) => n.productType === targetPt && opp.niche.toLowerCase().includes(n.niche.toLowerCase())
        ) ?? null;

      // Enrich Search Terms via Helium 10 (Cerebro on top direct ASIN or Magnet/Search Volume cache)
      const h10Keywords = await researchSearchTermsWithH10({
        keyword: `${opp.niche} ${targetPt}`,
        asin: directMarket?.refAsins?.[0]?.asin,
        limit: 8,
      }).catch(() => ({ source: "none" as const, keywords: [] }));
      matchedKeywords = h10Keywords.keywords.length;
      const hasH10KeywordData = h10Keywords.keywords.some((k) => (k.searchVolume ?? 0) > 0);
      const h10TopVolume = h10Keywords.keywords[0]?.searchVolume ?? null;

      const revalidated = validateAndScoreConcept({
        opportunityType: opp.opportunityType,
        bucket: opp.bucket,
        niche: opp.niche,
        title: opp.title,
        sourceProductType: sourcePt,
        targetProductType: targetPt,
        taxonomy: opp.taxonomy,
        eventName: opp.eventName,
        eventDate: opp.eventDate,
        directMarket,
        sourceMarket: opp.evidence.present.sourceMarket,
        targetInternal,
        targetNicheInternal,
        sourceInternal,
        launchCohort: launchCohorts.get(targetPt) ?? null,
        ipRiskLevel: opp.riskChecks.ip.riskLevel,
        ipRiskNote: opp.riskChecks.ip.detail,
        hasH10KeywordData,
        h10TopVolume,
      });

      const enrichedBrief =
        matchedKeywords > 0
          ? {
            ...opp.brief,
            keywords: h10Keywords.keywords.map((k) => ({
              term: k.term,
              status: (k.searchVolume ?? 0) > 0 ? ("H10_DATA_AVAILABLE" as const) : ("AI_SUGGESTED" as const),
              source: h10Keywords.source === "helium10_live" ? "Helium 10 Live" : "Helium 10 Cache",
              searchVolume: k.searchVolume,
              cpc: k.cpc,
              keywordSales: k.keywordSales,
            })),
          }
          : opp.brief;

      const { rows: savedOpp } = await query<OppRow>(
        `UPDATE rnd_opportunities SET
           decision_status = $1,
           opportunity_score = $2,
           confidence_score = $3,
           estimated_profit_per_unit = $4,
           score_breakdown = $5,
           evidence = $6,
           financials = $7,
           forecast = $8,
           risk_checks = $9,
           missing_data = $10,
           brief = $11,
           updated_at = now()
         WHERE id = $12 AND team_id = $13
         RETURNING *`,
        [
          revalidated.decisionStatus,
          revalidated.opportunityScore,
          revalidated.confidenceScore,
          revalidated.estimatedProfitPerUnit,
          JSON.stringify(revalidated.scoreBreakdown),
          JSON.stringify(revalidated.evidence),
          JSON.stringify(revalidated.financials),
          JSON.stringify(revalidated.forecast),
          JSON.stringify(revalidated.riskChecks),
          JSON.stringify(revalidated.missingData),
          JSON.stringify(enrichedBrief),
          opp.id,
          teamId,
        ]
      );
      updatedConcept = mapOppRow(savedOpp[0]);
    }
  }

  const note =
    matchedAsins > 0
      ? `Tìm thấy ${matchedAsins} ASIN trực tiếp & ${matchedKeywords} từ khóa Helium 10; đã chấm lại điểm & dự báo.`
      : `Chưa tìm thấy ASIN trực tiếp trong kho dữ liệu (${matchedKeywords} từ khóa H10); đã gửi từ khóa vào hàng đợi quét Amazon (niche_scan_requests).`;

  const { rows: doneJob } = await query<any>(
    `UPDATE rnd_research_jobs SET
       status = 'completed',
       result_refs = $1,
       updated_at = now()
     WHERE id = $2
     RETURNING *`,
    [
      JSON.stringify({
        matchedAsins,
        matchedKeywords,
        note,
        recomputedStatus: updatedConcept?.decisionStatus ?? null,
      }),
      jobId,
    ]
  );

  return { job: mapJobRow(doneJob[0]), concept: updatedConcept };
}

export async function verifyConceptById(
  teamId: string,
  conceptId: string
): Promise<{ job: RndResearchJob; concept: RndOpportunity | null }> {
  const { rows: oppRows } = await query<OppRow>(
    `SELECT * FROM rnd_opportunities WHERE id = $1 AND team_id = $2`,
    [conceptId, teamId]
  );
  if (!oppRows.length) throw new Error("Concept not found");
  const opp = mapOppRow(oppRows[0]);
  const job = await enqueueConceptVerification(
    teamId,
    opp.id,
    opp.brief.keywords.map((k) => k.term),
    opp.missingData
  );
  return runResearchJob(teamId, job.id);
}

function mapJobRow(r: any): RndResearchJob {
  const queries = parseJson<string[]>(r.queries, []);
  const missingFields = parseJson<string[]>(r.missing_fields, []);
  const resultRefs = parseJson<RndResearchJob["resultRefs"]>(r.result_refs, null);
  return {
    id: r.id,
    teamId: r.team_id,
    conceptId: r.concept_id,
    conceptTitle: r.concept_title ?? null,
    missionPrompt: r.mission_prompt,
    queries: Array.isArray(queries) ? queries : [],
    missingFields: Array.isArray(missingFields) ? missingFields : [],
    status: r.status,
    attempts: Number(r.attempts) || 0,
    maxAttempts: Number(r.max_attempts) || 3,
    resultRefs,
    error: r.error ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export async function listResearchJobs(teamId: string): Promise<RndResearchJob[]> {
  const { rows } = await query<any>(
    `SELECT j.*, o.title AS concept_title
     FROM rnd_research_jobs j
     LEFT JOIN rnd_opportunities o ON o.id = j.concept_id
     WHERE j.team_id = $1
     ORDER BY j.created_at DESC
     LIMIT 60`,
    [teamId]
  );
  return rows.map(mapJobRow);
}

export async function listRndOpportunities(
  teamId: string,
  filter?: { status?: string; decisionStatus?: string; type?: string; storeId?: string | null }
): Promise<RndOpportunity[]> {
  const where = [`team_id = $1`];
  const params: unknown[] = [teamId];

  if (filter?.status && filter.status !== "all") {
    params.push(filter.status);
    where.push(`status = $${params.length}`);
  }
  if (filter?.decisionStatus && filter.decisionStatus !== "all") {
    params.push(filter.decisionStatus);
    where.push(`decision_status = $${params.length}`);
  }
  if (filter?.type && filter.type !== "all") {
    params.push(filter.type);
    where.push(`opportunity_type = $${params.length}`);
  }
  if (filter?.storeId) {
    params.push(filter.storeId);
    where.push(`(store_id = $${params.length} OR store_id IS NULL)`);
  }

  const [{ rows }, evalsMap] = await Promise.all([
    query<OppRow>(
      `SELECT * FROM rnd_opportunities
       WHERE ${where.join(" AND ")}
       ORDER BY
         CASE decision_status
           WHEN 'ready' THEN 0
           WHEN 'upcoming' THEN 1
           WHEN 'need_research' THEN 2
           WHEN 'watchlist' THEN 3
           WHEN 'approved' THEN 4
           WHEN 'blocked' THEN 5
           ELSE 6
         END,
         opportunity_score DESC NULLS LAST,
         created_at DESC
       LIMIT 120`,
      params
    ),
    listStoreEvaluationsMap(teamId),
  ]);

  const opps = rows.map((r) => {
    const opp = mapOppRow(r);
    const evals = evalsMap.get(opp.id) ?? [];
    opp.storeEvaluations = evals;
    if (filter?.storeId) {
      const storeEval = evals.find((e) => e.storeId === filter.storeId);
      if (storeEval) {
        opp.storeFitScore = storeEval.storeFitScore;
        opp.storeHorizon = storeEval.storeHorizon;
        opp.companyHorizon = storeEval.companyHorizon;
        opp.horizon = storeEval.storeHorizon;
        opp.evidenceLevel = storeEval.evidenceLevel;
        opp.operationalReadinessScore = storeEval.operationalReadinessScore;
        if (storeEval.financials) opp.financials = storeEval.financials;
        if (storeEval.forecast) opp.forecast = storeEval.forecast;
        if (storeEval.expectedProfit90d != null) opp.expectedProfit = storeEval.expectedProfit90d;
        if (storeEval.estimatedProfitPerUnit != null) opp.estimatedProfitPerUnit = storeEval.estimatedProfitPerUnit;
      }
    }
    return opp;
  });

  // Enrich refAsins with real Amazon capture screenshots from niche_asin_snapshots
  const allAsins = Array.from(
    new Set(
      opps.flatMap((o) => [
        ...(o.evidence.present.directMarket?.refAsins.map((a) => a.asin) ?? []),
        ...(o.evidence.present.sourceMarket?.refAsins.map((a) => a.asin) ?? []),
      ])
    )
  );
  if (allAsins.length > 0) {
    const snapMap = await listSnapshots(allAsins).catch(() => ({} as Record<string, Array<{ id: string }>>));
    for (const o of opps) {
      for (const block of [o.evidence.present.directMarket, o.evidence.present.sourceMarket]) {
        if (!block) continue;
        for (const ref of block.refAsins) {
          const snap = snapMap[ref.asin]?.[0];
          if (snap) {
            ref.captureUrl = `/api/niche-research/snapshots/${snap.id}`;
          }
        }
      }
    }
  }

  return opps;
}

export async function approveRndOpportunity(
  teamId: string,
  id: string,
  userName: string,
  userId?: string | null
): Promise<RndExperiment> {
  const { rows: checkRows } = await query<OppRow>(
    `SELECT * FROM rnd_opportunities WHERE id = $1 AND team_id = $2`,
    [id, teamId]
  );
  if (!checkRows.length) throw new Error("Opportunity not found");
  const opp = mapOppRow(checkRows[0]);

  if (opp.decisionStatus === "blocked") {
    throw new Error("Concept này đang bị BLOCKED (quá hạn launch / trùng / rủi ro IP cao), không thể duyệt làm mẫu.");
  }
  if (opp.decisionStatus === "need_research") {
    throw new Error("Concept đang ở trạng thái Need Research (thiếu dữ liệu trực tiếp cho phôi đích). Hãy chạy AI kiểm chứng trước khi duyệt.");
  }
  if (opp.decisionStatus === "watchlist") {
    throw new Error("Concept đang ở Watchlist (chưa đủ điểm hoặc độ tin cậy để duyệt làm mẫu).");
  }

  const { rows } = await query<OppRow>(
    `UPDATE rnd_opportunities
     SET status = 'approved', decision_status = 'approved', reviewed_by = $1, reviewed_by_name = $2, reviewed_at = now(), updated_at = now()
     WHERE id = $3 AND team_id = $4
     RETURNING *`,
    [userId ?? null, userName, id, teamId]
  );
  const updated = mapOppRow(rows[0]);

  const { rows: expRows } = await query<any>(
    `INSERT INTO rnd_experiments (
       team_id, store_id, store_name, opportunity_id, title, opportunity_type, niche, product_type,
       opportunity_score_at_approval, confidence_score_at_approval,
       approved_by, approved_by_name, outcome_status, gate_stage
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'approved','design')
     RETURNING *`,
    [
      teamId,
      updated.storeId ?? null,
      updated.storeName ?? null,
      updated.id,
      updated.title,
      updated.opportunityType,
      updated.niche,
      updated.targetProductType,
      updated.opportunityScore ?? 0,
      updated.confidenceScore,
      userId ?? null,
      userName,
    ]
  );

  return mapExpRow(expRows[0]);
}

/**
 * Separate Gate for H2/H3 New Products: approves Sourcing & Market Research
 * even when Accounting data does not yet exist.
 */
export async function approveResearchForNewProduct(
  teamId: string,
  id: string,
  userName: string,
  userId?: string | null
): Promise<RndExperiment> {
  const { rows: checkRows } = await query<OppRow>(
    `SELECT * FROM rnd_opportunities WHERE id = $1 AND team_id = $2`,
    [id, teamId]
  );
  if (!checkRows.length) throw new Error("Opportunity not found");
  const opp = mapOppRow(checkRows[0]);

  if (opp.decisionStatus === "blocked") {
    throw new Error("Cơ hội phôi mới này đang bị BLOCKED, không thể duyệt nghiên cứu.");
  }

  await query(
    `UPDATE rnd_opportunities
     SET decision_status = 'research_approved', reviewed_by = $1, reviewed_by_name = $2, reviewed_at = now(), updated_at = now()
     WHERE id = $3 AND team_id = $4`,
    [userId ?? null, userName, id, teamId]
  );

  const { rows: expRows } = await query<any>(
    `INSERT INTO rnd_experiments (
       team_id, store_id, store_name, opportunity_id, title, opportunity_type, niche, product_type,
       opportunity_score_at_approval, confidence_score_at_approval,
       approved_by, approved_by_name, outcome_status, gate_stage
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'approved','research')
     RETURNING *`,
    [
      teamId,
      opp.storeId ?? null,
      opp.storeName ?? null,
      opp.id,
      opp.title,
      opp.opportunityType,
      opp.niche,
      opp.targetProductType,
      opp.marketOpportunityScore ?? opp.opportunityScore ?? 0,
      opp.confidenceScore,
      userId ?? null,
      userName,
    ]
  );

  return mapExpRow(expRows[0]);
}

export async function rejectRndOpportunity(
  teamId: string,
  id: string,
  userName: string,
  reason: string,
  userId?: string | null
) {
  await query(
    `UPDATE rnd_opportunities
     SET status = 'rejected', decision_status = 'rejected', reject_reason = $1, reviewed_by = $2, reviewed_by_name = $3, reviewed_at = now(), updated_at = now()
     WHERE id = $4 AND team_id = $5`,
    [reason || "Không phù hợp", userId ?? null, userName, id, teamId]
  );
}

function mapExpRow(r: any): RndExperiment {
  return {
    id: r.id,
    teamId: r.team_id,
    storeId: r.store_id ?? null,
    storeName: r.store_name ?? null,
    opportunityId: r.opportunity_id,
    title: r.title,
    opportunityType: r.opportunity_type,
    niche: r.niche,
    productType: r.product_type,
    sku: r.sku,
    asin: r.asin,
    opportunityScoreAtApproval:
      r.opportunity_score_at_approval != null ? Number(r.opportunity_score_at_approval) : null,
    confidenceScoreAtApproval:
      r.confidence_score_at_approval != null ? Number(r.confidence_score_at_approval) : null,
    approvedByName: r.approved_by_name,
    launchedAt: r.launched_at,
    outcomeStatus: r.outcome_status,
    outcomeReason: r.outcome_reason,
    actualOrders: Number(r.actual_orders) || 0,
    actualRevenue: Number(r.actual_revenue) || 0,
    actualProfit: Number(r.actual_profit) || 0,
    actualMargin: r.actual_margin != null ? Number(r.actual_margin) : null,
    actualRefundRate: r.actual_refund_rate != null ? Number(r.actual_refund_rate) : null,
    checkpoints: r.checkpoints ?? {},
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export async function listRndExperiments(
  teamId: string,
  storeId?: string | null
): Promise<RndExperiment[]> {
  const { rows } = await query<any>(
    storeId
      ? `SELECT * FROM rnd_experiments WHERE team_id = $1 AND store_id = $2 ORDER BY created_at DESC LIMIT 100`
      : `SELECT * FROM rnd_experiments WHERE team_id = $1 ORDER BY created_at DESC LIMIT 100`,
    storeId ? [teamId, storeId] : [teamId]
  );
  return rows.map(mapExpRow);
}

export async function updateRndExperiment(
  teamId: string,
  id: string,
  patch: {
    sku?: string;
    asin?: string;
    outcomeStatus?: RndExperimentOutcomeStatus;
    outcomeReason?: string;
    actualOrders?: number;
    actualRevenue?: number;
    actualProfit?: number;
    actualMargin?: number | null;
    actualRefundRate?: number | null;
    launchedAt?: string | null;
    checkpoints?: Record<string, any>;
  }
): Promise<RndExperiment> {
  const { rows } = await query<any>(
    `UPDATE rnd_experiments
     SET
       sku = COALESCE($1, sku),
       asin = COALESCE($2, asin),
       outcome_status = COALESCE($3, outcome_status),
       outcome_reason = COALESCE($4, outcome_reason),
       actual_orders = COALESCE($5, actual_orders),
       actual_revenue = COALESCE($6, actual_revenue),
       actual_profit = COALESCE($7, actual_profit),
       actual_margin = COALESCE($8, actual_margin),
       actual_refund_rate = COALESCE($9, actual_refund_rate),
       launched_at = COALESCE($10, launched_at),
       checkpoints = COALESCE($11, checkpoints),
       updated_at = now()
     WHERE id = $12 AND team_id = $13
     RETURNING *`,
    [
      patch.sku ?? null,
      patch.asin ?? null,
      patch.outcomeStatus ?? null,
      patch.outcomeReason ?? null,
      patch.actualOrders ?? null,
      patch.actualRevenue ?? null,
      patch.actualProfit ?? null,
      patch.actualMargin ?? null,
      patch.actualRefundRate ?? null,
      patch.launchedAt ?? null,
      patch.checkpoints ? JSON.stringify(patch.checkpoints) : null,
      id,
      teamId,
    ]
  );
  if (!rows.length) throw new Error("Experiment not found");
  return mapExpRow(rows[0]);
}

export async function getRndLearningStats(
  teamId: string,
  storeId?: string | null
): Promise<{
  learning: RndLearningStats;
  events: RndEventCalendarEntry[];
}> {
  const [opps, exps] = await Promise.all([
    listRndOpportunities(teamId, { storeId }),
    listRndExperiments(teamId, storeId),
  ]);

  const completed = exps.filter((e) => e.outcomeStatus === "win" || e.outcomeStatus === "fail");
  const wins = completed.filter((e) => e.outcomeStatus === "win");
  const fails = completed.filter((e) => e.outcomeStatus === "fail");
  const opsIssues = exps.filter((e) => e.outcomeStatus === "ops_issue");

  const bands = [
    { label: "90–100", min: 90, max: 100 },
    { label: "80–89", min: 80, max: 89.99 },
    { label: "70–79", min: 70, max: 79.99 },
    { label: "60–69", min: 60, max: 69.99 },
  ];

  const byScoreBand = bands.map((b) => {
    const items = completed.filter(
      (e) =>
        e.opportunityScoreAtApproval != null &&
        e.opportunityScoreAtApproval >= b.min &&
        e.opportunityScoreAtApproval <= b.max
    );
    const w = items.filter((e) => e.outcomeStatus === "win").length;
    return {
      band: b.label,
      total: items.length,
      wins: w,
      winRatePct: items.length ? Math.round((w / items.length) * 100) : null,
    };
  });

  const types = Array.from(new Set(exps.map((e) => e.opportunityType)));
  const byType = types.map((t) => {
    const items = completed.filter((e) => e.opportunityType === t);
    const w = items.filter((e) => e.outcomeStatus === "win").length;
    return {
      type: t,
      total: items.length,
      wins: w,
      winRatePct: items.length ? Math.round((w / items.length) * 100) : null,
    };
  });

  const learning: RndLearningStats = {
    totalOpportunities: opps.length,
    readyCount: opps.filter((o) => o.decisionStatus === "ready").length,
    needResearchCount: opps.filter((o) => o.decisionStatus === "need_research").length,
    upcomingCount: opps.filter((o) => o.decisionStatus === "upcoming").length,
    watchlistCount: opps.filter((o) => o.decisionStatus === "watchlist").length,
    blockedCount: opps.filter((o) => o.decisionStatus === "blocked").length,
    totalExperiments: exps.length,
    completedTests: completed.length,
    winCount: wins.length,
    failCount: fails.length,
    opsIssueCount: opsIssues.length,
    winRatePct: completed.length ? Math.round((wins.length / completed.length) * 100) : null,
    calibrationNote:
      completed.length >= 20
        ? `Đã kiểm định trên ${completed.length} mẫu hoàn tất test D90.`
        : `Not calibrated — cần tối thiểu 20 mẫu hoàn tất test (hiện có ${completed.length}/20) trước khi dự báo xác suất win.`,
    byScoreBand,
    byType,
  };

  const events = getEventCalendarEntries(opps, new Date());
  return { learning, events };
}
