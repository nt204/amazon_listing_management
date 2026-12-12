export type RndOpportunityType =
  | "evergreen"
  | "upcoming_event"
  | "revival"
  | "cross_niche"
  | "cross_product"
  | "emerging_trend";

export type RndBucket = "exploit" | "explore" | "validate";

export type RndHorizon = "H1" | "H2" | "H3";
export type RndCardKind = "concept" | "new_product";
export type RndGateStage = "research" | "design" | "sample" | "production";

export interface RndPortfolioWeights {
  h1: number;
  h2: number;
  h3: number;
}

export type RndDecisionStatus =
  | "ready"
  | "need_research"
  | "research_approved"
  | "upcoming"
  | "watchlist"
  | "blocked"
  | "approved"
  | "rejected";

export type RndDataState = "positive" | "negative" | "unknown";

export type RndEvidenceRelevance = "direct" | "indirect";

export type RndEventType = "annual" | "one_off" | "personal" | "none";

export type RndDemandPattern = "evergreen" | "seasonal" | "hybrid" | "one_off";

export type RndEventRelevance = "direct" | "indirect" | "none" | "unknown";

export type RndEventLifecycleStatus = "active_window" | "early_prep" | "future" | "late_season" | "expired";

export interface RndTaxonomy {
  theme: string;
  niche: string;
  subNiche: string;
  recipient: string | null;
  occasion: string | null;
  eventId: string | null;
  eventType: RndEventType;
  demandPattern: RndDemandPattern;
  eventRelevance: RndEventRelevance;
  eventLifecycleStatus: RndEventLifecycleStatus | null;
  classificationConfidence: number; // 0..1
  eventEvidence: string | null;
}

export interface RndScoreComponent {
  key: string;
  label: string;
  state: RndDataState;
  score: number | null; // null when state === "unknown"
  maxScore: number;
  detail: string;
  source: string;
}

export interface RndScoreBreakdown {
  model: "evergreen" | "event" | "concept_validation";
  availableWeight: number;
  totalWeight: number;
  components: RndScoreComponent[];
}

export interface RndRefAsin {
  asin: string;
  parentAsin?: string | null;
  childCountInCluster?: number;
  title: string;
  imageUrl: string | null;
  monthlySales: number;
  bsr: number | null;
  reviews: number | null;
  price: number | null;
  productType: string | null;
  relevance: RndEvidenceRelevance;
  source: string;
  snapshotAt: string | null;
}

export interface RndMarketEvidenceBlock {
  relevance: RndEvidenceRelevance;
  productType: string | null;
  totalMonthlySales: number | null;
  clusterAsinCount: number;
  parentAsinsCount: number;
  childAsinsCount: number;
  dedupNote?: string | null;
  refAsinsTotalSales: number;
  refAsinsCount: number;
  medianPrice: number | null;
  medianSales: number | null;
  avgReviews: number | null;
  nrHits: number;
  newWinners: number;
  snapshotAt: string | null;
  source: string;
  note: string;
  refAsins: RndRefAsin[];
}

export interface RndInternalEvidenceBlock {
  relevance: RndEvidenceRelevance;
  productType: string;
  matchedSkus: number;
  orders: number;
  revenue: number;
  profit: number;
  marginPct: number | null;
  avgProfitPerUnit: number | null;
  refundRatePct: number | null;
  inventoryQty: number | null;
  inventoryKind: "sku_stock_unverified_blank" | "verified_blank_stock" | "unknown";
  snapshotAt: string | null;
  source: string;
  note: string;
}

export interface RndEvidence {
  past: {
    summary: string;
    orders: number;
    profit: number;
    marginPct: number | null;
    matchedSkus: number;
    source: string;
    relevance: RndEvidenceRelevance;
  };
  present: {
    summary: string;
    directMarket: RndMarketEvidenceBlock | null;
    sourceMarket: RndMarketEvidenceBlock | null;
    reconciliationNote: string | null;
  };
  future: {
    summary: string;
    eventName: string | null;
    eventDate: string | null;
    daysUntilEvent: number | null;
    launchDeadline: string | null;
    lifecycleStatus: RndEventLifecycleStatus | null;
    timingNote: string | null;
  };
  accounting: {
    summary: string;
    targetInternal: RndInternalEvidenceBlock | null;
    sourceInternal: RndInternalEvidenceBlock | null;
  };
  marketStage: "emerging" | "validated" | "growing" | "mature" | "declining" | "saturated" | "unknown";
  marketStageReason: string;
}

export interface RndFinancials {
  targetProductType: string;
  sourceProductType: string | null;
  targetPrice: number | null;
  variableCost: number | null;
  adsCost: number | null;
  contributionPerUnit: number | null;
  historicalProfitPerUnit: number | null;
  marginPct: number | null;
  blankInventory: number | null;
  inventoryKind: "sku_stock_unverified_blank" | "verified_blank_stock" | "unknown";
  inventoryNote: string;
  dataSource: string;
  isInheritedFromSource: boolean; // MUST ALWAYS BE false
}

export interface RndForecastScenario {
  label: "Thận trọng" | "Cơ sở" | "Tích cực";
  units90d: number;
  profit90d: number;
  assumptions: string;
}

export interface RndForecast {
  scenarios: RndForecastScenario[] | null;
  nullReason: string | null;
  breakEvenUnits: number | null;
  baselineSource: string | null;
  monthlyRampWeights: [number, number, number];
}

export type RndCheckState = "pass" | "fail" | "unknown" | "blocked" | "not_applicable";

export interface RndRiskChecks {
  directDemand: { status: RndCheckState; detail: string };
  unitEconomics: { status: RndCheckState; detail: string };
  capacity: { status: RndCheckState; detail: string };
  duplicate: { status: RndCheckState; detail: string; matchedTitle?: string | null };
  ip: { status: RndCheckState; riskLevel: "low" | "medium" | "high"; detail: string };
  timing: { status: RndCheckState; detail: string };
  checklist: Array<{
    key: string;
    label: string;
    passed: boolean;
    state: RndCheckState;
    detail: string;
  }>;
}

export interface RndBriefKeyword {
  term: string;
  status: "verified" | "unverified";
  source: string;
}

export interface RndBrief {
  winningAngle: string;
  quoteIdeas: string[];
  artStyle: string;
  palette: string;
  targetAudience: string;
  keywords: RndBriefKeyword[];
  visualPrompt: string;
  productionSpec: string;
  ipRiskNote: string;
  recommendedAction: string;
  isMockVisualOnly: true;
}

export interface RndOpportunity {
  id: string;
  teamId: string;
  opportunityType: RndOpportunityType;
  bucket: RndBucket;
  horizon: RndHorizon;
  cardKind: RndCardKind;
  decisionStatus: RndDecisionStatus;
  title: string;
  niche: string;
  productType: string;
  targetProductType: string;
  sourceProductType: string | null;
  eventName: string | null;
  eventDate: string | null;
  opportunityScore: number | null; // null if direct data insufficient
  marketOpportunityScore: number | null;
  operationalReadinessScore: number | null;
  confidenceScore: number; // 0..100
  winProbability: number | null; // null => "Not calibrated"
  expectedProfit: number | null;
  estimatedProfitPerUnit: number | null;
  taxonomy: RndTaxonomy;
  scoreBreakdown: RndScoreBreakdown;
  evidence: RndEvidence;
  financials: RndFinancials;
  forecast: RndForecast;
  riskChecks: RndRiskChecks;
  missingData: string[];
  brief: RndBrief;
  scoreVersion: string;
  fingerprint: string;
  conceptImageUrl: string | null;
  sourcingProfile: RndSourcingProfile | null;
  evidenceAudit: RndEvidenceAudit | null;
  status: "pending" | "approved" | "rejected";
  rejectReason: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type RndExperimentOutcomeStatus =
  | "approved"
  | "designing"
  | "launched"
  | "testing"
  | "win"
  | "fail"
  | "ops_issue"
  | "inconclusive";

export interface RndExperiment {
  id: string;
  teamId: string;
  opportunityId: string | null;
  title: string;
  opportunityType: RndOpportunityType;
  niche: string;
  productType: string;
  sku: string | null;
  asin: string | null;
  opportunityScoreAtApproval: number | null;
  confidenceScoreAtApproval: number | null;
  approvedByName: string | null;
  launchedAt: string | null;
  outcomeStatus: RndExperimentOutcomeStatus;
  outcomeReason: string | null;
  actualOrders: number;
  actualRevenue: number;
  actualProfit: number;
  actualMargin: number | null;
  actualRefundRate: number | null;
  checkpoints: Record<string, { orders?: number; profit?: number; margin?: number; recordedAt?: string }>;
  createdAt: string;
  updatedAt: string;
}

export interface RndResearchJob {
  id: string;
  teamId: string;
  conceptId: string | null;
  conceptTitle?: string | null;
  missionPrompt: string | null;
  queries: string[];
  missingFields: string[];
  status: "queued" | "running" | "completed" | "failed" | "exhausted";
  attempts: number;
  maxAttempts: number;
  resultRefs: {
    matchedAsins?: number;
    matchedKeywords?: number;
    note?: string;
    recomputedStatus?: RndDecisionStatus;
  } | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RndEventCalendarEntry {
  eventId: string;
  name: string;
  eventDate: string;
  eventType: RndEventType;
  daysUntil: number;
  launchDeadline: string;
  daysUntilLaunchDeadline: number;
  lifecycleStatus: RndEventLifecycleStatus;
  conceptCount: number;
  readyCount: number;
  keywords: string[];
}

export interface RndLearningStats {
  totalOpportunities: number;
  readyCount: number;
  needResearchCount: number;
  upcomingCount: number;
  watchlistCount: number;
  blockedCount: number;
  totalExperiments: number;
  completedTests: number;
  winCount: number;
  failCount: number;
  opsIssueCount: number;
  winRatePct: number | null;
  calibrationNote: string;
  byScoreBand: Array<{ band: string; total: number; wins: number; winRatePct: number | null }>;
  byType: Array<{ type: string; total: number; wins: number; winRatePct: number | null }>;
}

export interface RndParentCandidate {
  opportunityType: RndOpportunityType;
  bucket: RndBucket;
  niche: string;
  sourceProductType: string;
  targetProductType: string;
  eventName: string | null;
  eventDate: string | null;
  eventId: string | null;
  eventType: RndEventType;
  daysUntilEvent: number | null;
  marketTotalSales: number | null;
  clusterAsinCount: number;
  parentAsinsCount: number;
  childAsinsCount: number;
  dedupNote?: string | null;
  refAsinsTotalSales: number;
  marketMedianPrice: number | null;
  marketMedianSales: number | null;
  marketAvgReviews: number | null;
  nrHits: number;
  newWinners: number;
  marketSnapshotAt: string | null;
  marketSource: string;
  refAsins: RndRefAsin[];
  internalOrders: number;
  internalRevenue: number;
  internalProfit: number;
  internalMarginPct: number | null;
  internalAvgProfitPerUnit: number | null;
  internalSkus: number;
  internalInventory: number | null;
  targetInternalStats: {
    orders: number;
    revenue: number;
    profit: number;
    marginPct: number | null;
    avgProfitPerUnit: number | null;
    skus: number;
    inventory: number | null;
  } | null;
  sourceInternalStats: {
    orders: number;
    revenue: number;
    profit: number;
    marginPct: number | null;
    avgProfitPerUnit: number | null;
    skus: number;
    inventory: number | null;
  } | null;
  marketStage: RndEvidence["marketStage"];
  marketStageReason: string;
  parentScore: number;
  confidenceScore: number;
  rationale: string;
  horizon?: RndHorizon;
  cardKind?: RndCardKind;
  ppcTerm?: { term: string; orders: number; sales: number; spend: number; acosPct: number | null } | null;
}

export interface RndSimilarSkuTrend {
  sku: string;
  niche: string;
  productType: string;
  totalOrders: number;
  totalProfit: number;
  monthsActive: number;
  medianMonthlyOrders: number;
  recent3mOrders: number;
  prior3mOrders: number;
  trendPct: number | null;
  trendDirection: "growing" | "stable" | "declining" | "insufficient";
  cannibalizationRisk: "low" | "medium" | "high";
  cannibalizationNote: string;
}

export interface RndSourcingProfile {
  supplierStatus: "verified" | "unknown";
  blankCost: number | null;
  customizationTech: string;
  processingCost: number | null;
  shippingCost: number | null;
  moq: number | null;
  leadTimeDays: number | null;
  sampleCost: number | null;
  complianceRisk: string;
  notes: string;
}

export interface RndEvidenceAudit {
  similarSkus: RndSimilarSkuTrend[];
  ppcEvidenceKind: "direct" | "generic_indirect" | "none";
  ppcNote: string;
  cohortSummary: RndLaunchCohort | null;
  dataProvenance: Array<{
    metric: string;
    source: string;
    period: string;
    sampleSize: string;
    formula: string;
  }>;
}

export interface RndLaunchCohort {
  productType: string;
  skuCount: number;
  totalLaunched: number;
  zeroOrderCount: number;
  zeroOrderRatePct: number;
  breakEvenCount: number;
  breakEvenRatePct: number;
  profit500Count: number;
  profit500RatePct: number;
  p25First90dUnits: number;
  medianFirst90dUnits: number;
  p75First90dUnits: number;
  source: string;
}

export type RndToolCapabilityStatus = "available" | "unavailable";

export interface RndToolDescriptor {
  name: string;
  label: string;
  category: "market" | "keyword" | "internal" | "seasonal" | "creative" | "sourcing";
  capabilityStatus: RndToolCapabilityStatus;
  unavailableReason?: string;
  dataSource: string;
  cachePolicy: string;
}

export interface RndMissionStep {
  id: string;
  missionId: string;
  stepOrder: number;
  phase: string;
  toolName: string;
  toolStatus: "ok" | "unavailable" | "error" | "skipped";
  inputSummary: string | null;
  outputSummary: string | null;
  evidenceCount: number;
  contradictionFound: string | null;
  durationMs: number;
  error: string | null;
  createdAt: string;
}

export interface RndMission {
  id: string;
  teamId: string;
  mode: "autonomous" | "mission";
  goalPrompt: string;
  marketplace: string;
  depth: "quick" | "standard" | "deep";
  horizonDays: number;
  portfolioWeights: RndPortfolioWeights;
  allowedTools: string[];
  budgetToolCalls: number;
  toolCallsUsed: number;
  status: "planning" | "running" | "completed" | "failed";
  researchPlan: {
    objective: string;
    selectedTools: string[];
    hypotheses: string[];
  } | null;
  executiveBrief: string | null;
  stats: {
    sourcesRead: number;
    totalSources: number;
    opportunitiesDetected: number;
    conceptsValidated: number;
    readyCount: number;
    newProductCount: number;
    upcomingCount: number;
    rejectedOrBlockedCount: number;
    contradictionsResolved: number;
  } | null;
  error: string | null;
  createdByName: string | null;
  createdAt: string;
  completedAt: string | null;
  steps?: RndMissionStep[];
}

export interface RndAgentMemoryItem {
  id: string;
  teamId: string;
  memoryType: "winning_pattern" | "failed_hypothesis" | "rejected_reason" | "contradiction_lesson" | "market_knowledge";
  entityKey: string;
  summary: string;
  evidenceIds: string[];
  confidence: number;
  source: string;
  updatedAt: string;
}

export interface RndBacktestReport {
  totalHistoricalSkus: number;
  validCohortSkus: number;
  overallBreakEvenRatePct: number;
  overallWin500RatePct: number;
  byProductType: Array<{
    productType: string;
    totalSkus: number;
    zeroOrderRatePct: number;
    breakEvenRatePct: number;
    win500RatePct: number;
    median90dUnits: number;
  }>;
  modelNote: string;
}

export interface RndDiscoverySourceReport {
  source: string;
  rowsScanned: number;
  signalsDetected: number;
  rejectedCount: number;
  note: string;
}

export interface RndDiscoveryRunReport {
  id: string;
  teamId: string;
  sourcesReport: RndDiscoverySourceReport[];
  createdCount: number;
  expiredSkipped: string[];
  dedupedParentsCount: number;
  autoResearchedCount: number;
  summary: string;
  createdAt: string;
}
