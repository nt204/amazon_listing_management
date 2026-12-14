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
export type RndScope = "company" | "store";
export type RndEvidenceLevel =
  | "L1_exact_store"
  | "L2_store_cohort"
  | "L3_similar_stores"
  | "L4_group_benchmark"
  | "L5_external";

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
  captureUrl?: string | null;
  monthlySales: number;
  bsr: number | null;
  reviews: number | null;
  price: number | null;
  productType: string | null;
  relevance: RndEvidenceRelevance;
  matchKind?: "direct" | "indirect_occasion" | "indirect_material" | "multipack" | "reference";
  matchNote?: string | null;
  packSize?: number | null;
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
  marketWaveMetrics?: {
    waveId?: string;
    waveStream?: "high_demand" | "emerging" | "base_wave" | "art_wave";
    marketOppKind?: "Art Opportunity" | "Base Opportunity" | "Base + Art Opportunity";
    maturityLevel?: "L1" | "L2" | "L3" | "L4";
    maturityLabel?: string;
    baseMarketSales: number | null;
    directNicheSales: number | null;
    artWaveSales: number | null;
    relatedClusterSales: number | null;
    baseWave?: { asins: string[]; sales: number | null };
    nicheWave?: { asins: string[]; sales: number | null };
    artWave?: { asins: string[]; sales: number | null };
    growthVerified: boolean;
    growthNote: string;
    occasionVerified: string | null;
    levels: {
      productFamily: string;
      baseProduct: string;
      theme: string;
      art: string;
      occasion: string;
    };
  };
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

export type RndKeywordStatus =
  | "AI_SUGGESTED"
  | "MARKET_FOUND"
  | "H10_DATA_AVAILABLE"
  | "COMPETITOR_RANKED"
  | "PPC_CONVERTED"
  | "CONCEPT_VALIDATED";

export interface RndBriefKeyword {
  term: string;
  status: RndKeywordStatus;
  source: string;
  group?: "root" | "seasonal" | "personalization" | "target_product";
  tier?: "base" | "niche" | "art";
  searchVolume?: number | null;
  searchVolumeTrend?: number | null;
  cpc?: number | null;
  keywordSales?: number | null;
  competingProducts?: number | null;
  iqScore?: number | null;
  rank?: number | null;
  snapshotAt?: string | null;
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
  marketAssessment?: {
    demand: string;
    growth: string;
    purchasingPower: string;
    competition: string;
    designTrend: string;
    seasonality: string;
  };
  originReasoning?: {
    signalSource: string;
    whyThisIdea: string;
    whyThisStore: string;
  };
  whyThisBase?: string;
  fulfillmentChannel?: "FBA & FBM" | "FBM Only" | "FBA Only" | "Next Season";
  fulfillmentNote?: string;
  designerBrief2026?: {
    marketEvidence: string;
    designDna: string;
    competitiveAdvantage: string;
    mustKeep: string[];
    mustChange: string[];
    avoid: string[];
    successCue3s: string;
  };
}

export interface Rnd2026GateReport {
  overallStatus: "PASS" | "HOLD" | "REVISE" | "REJECT";
  blockingReasons: string[];
  baseProduct: {
    weightedScore: number | null; // null if market/H10 data missing
    decision: "Triển khai" | "Cải tiến" | "Bỏ" | "Chưa đủ dữ liệu H10";
    outputQualityScore: number; // 1..5 (<3 => FAIL)
    outputQualityPass: boolean;
    criteria: Array<{
      key: string;
      label: string;
      weightPct: number;
      score: number; // 1..5
      note: string;
    }>;
  };
  economics: {
    fbaSizeTier: string;
    fbaFee2026: number;
    estimatedBasecost: number;
    shippingCost: number;
    otherTaxCost: number;
    referralFeePct: number;
    targetPrice5x: number;
    testingPrice: number;
    tacosBudgetPct: number; // 30%
    adsBudgetPerUnit: number;
    adsBudgetGatePass: boolean; // <$5 => HOLD
    testScenario: {
      sellingPrice: number;
      netProfitPerUnit: number;
      marginPct: number;
      roiPct: number;
    };
    winScenario: {
      sellingPrice: number;
      netProfitPerUnit: number;
      marginPct: number;
      roiPct: number;
    };
  };
  niche: {
    keywordCount: number;
    keywordsWithSv1000Plus: number;
    nicheWeightedScore: number | null; // null if H10/market data missing
    competitiveAdvantage: string | null;
    hasCompetitiveAdvantage: boolean;
    productNicheFitNote: string;
    customerReviewSummary: string;
  };
  idea: {
    provenPatternCount: number;
    differentiatedAngle: string;
    formulaPass: boolean;
    maxTestSkusAllowed: number; // <= 5, 1-2 if New Base x New Niche
    testScopeNote: string;
  };
  designScorecard: {
    totalScore: number; // 0..100
    verdict: "PASS" | "REVISE" | "REJECT";
    hardGateFailed: string[];
    criteria: Array<{
      key: string;
      label: string;
      weightPct: number;
      score5: number; // 1..5
      hardGate: boolean;
    }>;
  };
  level1Review: {
    framework: string; // "FACT → GAP → BOTTLENECK → CAUSE → EVIDENCE → DECISION → LESSON"
    dataSufficiencyPass: boolean;
    reReviewAllowed: boolean;
    reReviewRule: string;
    scalePlaybookRule: string;
  };
}

export interface RndOpportunity {
  id: string;
  teamId: string;
  scope: RndScope;
  storeId: string | null;
  storeName: string | null;
  opportunityType: RndOpportunityType;
  bucket: RndBucket;
  horizon: RndHorizon;
  companyHorizon: RndHorizon;
  storeHorizon: RndHorizon;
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
  conceptQualityScore: number | null;
  storeFitScore: number | null;
  operationalReadinessScore: number | null;
  confidenceScore: number; // 0..100
  evidenceLevel: RndEvidenceLevel;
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
  process2026?: Rnd2026GateReport | null;
  status: "pending" | "approved" | "rejected";
  rejectReason: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
  storeEvaluations?: RndConceptStoreEvaluation[];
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
  storeId: string | null;
  storeName: string | null;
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
  storeEvaluations?: RndConceptStoreEvaluation[];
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
  storeEvaluations?: RndConceptStoreEvaluation[];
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
  title?: string | null;
  imageUrl?: string | null;
  asin?: string | null;
  storeName?: string | null;
  launchedAt?: string | null;
  niche: string;
  productType: string;
  totalOrders: number;
  totalProfit: number;
  listingAgeMonths: number;
  activeMonths: number;
  monthsWithSales: number;
  observedMonths: number;
  monthsActive: number;
  medianMonthlyOrders: number;
  recent3mOrders: number;
  prior3mOrders: number;
  trendPct: number | null;
  trendDirection: "growing" | "stable" | "declining" | "new_sales" | "sparse" | "insufficient";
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

export interface RndEvidenceSynthesisLink {
  step: string;
  status: "proven" | "partial" | "unproven" | "contradicted";
  summary: string;
  evidenceRef: string;
}

export interface RndAlternativeProductOption {
  productType: string;
  angle: string;
  demandSignal: string;
  searchVolume: number | null;
  medianPrice: number | null;
  competitionNote: string;
  storeFitNote: string;
  isCurrentChoice: boolean;
}

export interface RndEvidenceAudit {
  similarSkus: RndSimilarSkuTrend[];
  ppcEvidenceKind: "direct" | "generic_indirect" | "none";
  ppcNote: string;
  cohortSummary: RndLaunchCohort | null;
  verdict?: {
    headline: string;
    summary: string;
    signals: Array<{
      label: string;
      status: "pass" | "partial" | "missing" | "warn";
      value: string;
    }>;
  };
  synthesisChain?: RndEvidenceSynthesisLink[];
  contradictions?: string[];
  alternativeProducts?: RndAlternativeProductOption[];
  researchConclusion?: {
    summary: string;
    missingItems: string[];
    nextActions: string[];
  };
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
  scope: RndScope;
  storeId: string | null;
  storeName: string | null;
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
  storeId: string | null;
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
  scope: RndScope;
  storeId: string | null;
  sourcesReport: RndDiscoverySourceReport[];
  createdCount: number;
  expiredSkipped: string[];
  dedupedParentsCount: number;
  autoResearchedCount: number;
  summary: string;
  createdAt: string;
}

export type StoreLifecycleStage = "new" | "growing" | "established" | "declining";

export interface RndStoreObservedDna {
  revenueRecent: number;
  profitRecent: number;
  ordersRecent: number;
  marginPct: number | null;
  asp: number | null;
  refundRatePct: number | null;
  acosPct: number | null;
  activeSkus: number;
  launchWinRatePct: number | null;
  lifecycleStage: StoreLifecycleStage;
  fulfillmentMix: { fbaPct: number; fbmPct: number };
  topProductTypes: Array<{
    productType: string;
    orders: number;
    profit: number;
    marginPct: number | null;
    skus: number;
    strengthScore: number; // 0..100
  }>;
  topNiches: Array<{
    niche: string;
    productType: string;
    orders: number;
    profit: number;
  }>;
  winningKeywords: Array<{
    term: string;
    orders: number;
    sales: number;
    acosPct: number | null;
  }>;
  aiInsights: string[];
  computedAt: string;
}

export interface RndStoreStrategicDna {
  positioning: "Premium" | "Mass Market" | "Personalized" | "Gift" | "Home Decor" | "Niche Specialist";
  primaryGoal: "profit" | "volume" | "expansion" | "brand_building";
  targetProductTypes: string[];
  excludedProductTypes: string[];
  targetNiches: string[];
  maxCompetitorReviews: number | null;
  minTargetMarginPct: number | null;
  monthlyTestBudget: number | null;
  allowNewProducts: boolean;
  notes: string;
}

export interface RndStoreProfile {
  id: string;
  teamId: string;
  storeId: string;
  ppcStoreId: string | null;
  storeName: string;
  marketplace: string;
  observedDna: RndStoreObservedDna;
  strategicDna: RndStoreStrategicDna;
  observedUpdatedAt: string | null;
  updatedAt: string;
}

export interface RndStoreFitComponent {
  key: string;
  label: string;
  weight: number; // e.g., 20, 15, 10, 5
  score: number; // 0..weight
  detail: string;
}

export interface RndConceptStoreEvaluation {
  id: string;
  opportunityId: string;
  storeId: string;
  storeName: string;
  marketOpportunityScore: number | null;
  conceptQualityScore: number | null;
  storeFitScore: number;
  evidenceConfidenceScore: number;
  operationalReadinessScore: number | null;
  companyHorizon: RndHorizon;
  storeHorizon: RndHorizon;
  evidenceLevel: RndEvidenceLevel;
  expectedProfit90d: number | null;
  estimatedProfitPerUnit: number | null;
  financials: RndFinancials | null;
  forecast: RndForecast | null;
  fitBreakdown: RndStoreFitComponent[];
  routingRank: number;
  routingStatus: "recommended" | "alternative" | "not_recommended" | "assigned";
  routingNote: string | null;
  cannibalizationRisk: "low" | "medium" | "high";
  cannibalizationNote: string | null;
}

export interface RndPortfolioConflict {
  id: string;
  opportunityId: string | null;
  primaryStoreId: string | null;
  primaryStoreName: string | null;
  conflictingStoreId: string | null;
  conflictingStoreName: string | null;
  conflictType: "keyword_overlap" | "niche_overlap" | "product_similarity" | "portfolio_concentration";
  severity: "low" | "medium" | "high";
  overlapDetail: string;
  resolutionNote: string | null;
  status: "open" | "resolved" | "ignored";
  createdAt: string;
}
