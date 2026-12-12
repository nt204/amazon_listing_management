import test, { after } from "node:test";
import assert from "node:assert/strict";
import { runRndBacktest } from "../lib/rnd/agent";
import { executeRndTool, listRegisteredTools } from "../lib/rnd/tools";
import { closeDatabaseConnection } from "../lib/db";
import {
  buildLaunchRampForecast,
  classifyEventTaxonomy,
  deduplicateByParentAsin,
  getEventCalendarEntries,
  resolveEventLifecycle,
  validateAndScoreConcept,
} from "../lib/rnd/engine";
import {
  approveRndOpportunity,
  createOnDemandMission,
  listRndExperiments,
  rejectRndOpportunity,
} from "../lib/rnd/store";

test("P0 Event Lifecycle: America 250th Anniversary is expired on 2026-12-12", () => {
  const now = new Date("2026-12-12T00:00:00Z");
  const res = classifyEventTaxonomy("America 250th Anniversary Ornament", now);
  assert.equal(res.matchedEvent?.eventId, "US_250_2026");
  assert.equal(res.taxonomy.eventType, "one_off");
  assert.equal(res.taxonomy.eventLifecycleStatus, "expired");
});

test("P0 Event Taxonomy: Anniversary / Love / Gift must NOT auto-tag Valentine's Day", () => {
  const now = new Date("2026-12-12T00:00:00Z");

  const wedding = classifyEventTaxonomy("Happy 25th Wedding Anniversary Gift", now);
  assert.equal(wedding.matchedEvent, null);
  assert.equal(wedding.taxonomy.eventType, "personal");
  assert.equal(wedding.taxonomy.demandPattern, "evergreen");
  assert.notEqual(wedding.taxonomy.occasion, "Valentine's Day");

  const love = classifyEventTaxonomy("Love You Forever Wife Tumbler", now);
  assert.equal(love.matchedEvent, null);
  assert.equal(love.taxonomy.demandPattern, "evergreen");

  const bestMom = classifyEventTaxonomy("Best Mom Ever Mug", now);
  assert.equal(bestMom.matchedEvent, null);
  assert.equal(bestMom.taxonomy.recipient, "Mom");
  assert.equal(bestMom.taxonomy.demandPattern, "evergreen");

  const explicitVal = classifyEventTaxonomy("Be My Valentine Gift for Her", now);
  assert.equal(explicitVal.matchedEvent?.name, "Valentine's Day");
  assert.equal(explicitVal.taxonomy.eventRelevance, "direct");
});

test("P0 Calendar: Easter 2027 is 2027-03-28 (106 days from 2026-12-12)", () => {
  const now = new Date("2026-12-12T00:00:00Z");
  const entries = getEventCalendarEntries([], now);
  const easter = entries.find((e) => e.eventId === "EASTER_2027");
  assert.ok(easter, "Easter 2027 entry should exist");
  assert.equal(easter.eventDate, "2027-03-28");
  assert.equal(easter.daysUntil, 106);

  const lc = resolveEventLifecycle("2027-03-28", now);
  assert.equal(lc.daysUntil, 106);
  assert.equal(lc.lifecycleStatus, "active_window");
});

test("P0 Regression (Milwaukee Blanket case): cross_product MUST NOT inherit source Ornament sales/inventory/profit", () => {
  const { taxonomy } = classifyEventTaxonomy("Milwaukee Tool Lover Woven Blanket", new Date("2026-12-12T00:00:00Z"));

  const res = validateAndScoreConcept({
    opportunityType: "cross_product",
    bucket: "validate",
    niche: "Milwaukee Tool Lover",
    title: "Milwaukee Tool Lover Woven Blanket",
    sourceProductType: "ornament",
    targetProductType: "blanket",
    taxonomy,
    eventName: null,
    eventDate: null,
    directMarket: null, // NO direct Blanket ASINs!
    sourceMarket: {
      relevance: "indirect",
      productType: "ornament",
      totalMonthlySales: 4711,
      clusterAsinCount: 8,
      parentAsinsCount: 8,
      childAsinsCount: 8,
      refAsinsTotalSales: 4627,
      refAsinsCount: 4,
      medianPrice: 14.95,
      medianSales: 500,
      avgReviews: 45,
      nrHits: 0,
      newWinners: 5,
      snapshotAt: "2026-12-12",
      source: "Niche Research",
      note: "Source Ornament cluster",
      refAsins: [],
    },
    targetInternal: {
      productType: "blanket",
      skus: 12,
      orders: 410,
      revenue: 16400,
      profit: 3739.2,
      marginPct: 22.8,
      avgProfitPerUnit: 9.12,
      refundRatePct: 1.8,
      inventoryQty: 320,
    },
    targetNicheInternal: null,
    sourceInternal: {
      productType: "ornament",
      skus: 90,
      orders: 7849,
      revenue: 128000,
      profit: 18445,
      marginPct: 14.3,
      avgProfitPerUnit: 2.35,
      refundRatePct: 2.1,
      inventoryQty: 12528,
    },
    ipRiskLevel: "high",
    ipRiskNote: "Contains Milwaukee brand name — TM risk",
  });

  // 1. Financials strictly isolated from Ornament
  assert.equal(res.financials.isInheritedFromSource, false);
  assert.equal(res.financials.targetProductType, "blanket");
  assert.equal(res.financials.contributionPerUnit, 9.12);
  assert.notEqual(res.financials.contributionPerUnit, 2.35);
  assert.equal(res.financials.blankInventory, 320);
  assert.notEqual(res.financials.blankInventory, 12528);

  // 2. Forecast MUST be null when directMarket is null
  assert.equal(res.forecast.scenarios, null);
  assert.ok(res.forecast.nullReason && res.forecast.nullReason.length > 10);

  // 3. Direct demand unknown => score component is null (not inherited 4,711)
  const directComp = res.scoreBreakdown.components.find((c) => c.key === "directDemand");
  assert.equal(directComp?.state, "unknown");
  assert.equal(directComp?.score, null);

  // 4. High IP risk blocks approval
  assert.equal(res.decisionStatus, "blocked");
  assert.equal(res.winProbability, null);
});

test("P0 NR Hits: 0 NR hits produces 0/10 New Releases score, NEVER 5/5 or 10/10", () => {
  const { taxonomy } = classifyEventTaxonomy("Pickleball Grandpa Bullet Tumbler", new Date("2026-12-12T00:00:00Z"));
  const res = validateAndScoreConcept({
    opportunityType: "evergreen",
    bucket: "exploit",
    niche: "Pickleball Grandpa",
    title: "Pickleball Grandpa Bullet Tumbler",
    sourceProductType: "bullet tumbler",
    targetProductType: "bullet tumbler",
    taxonomy,
    eventName: null,
    eventDate: null,
    directMarket: {
      relevance: "direct",
      productType: "bullet tumbler",
      totalMonthlySales: 2500,
      clusterAsinCount: 6,
      parentAsinsCount: 6,
      childAsinsCount: 6,
      refAsinsTotalSales: 2200,
      refAsinsCount: 4,
      medianPrice: 24.99,
      medianSales: 200,
      avgReviews: 65,
      nrHits: 0, // ZERO NR hits!
      newWinners: 4,
      snapshotAt: "2026-12-12",
      source: "Niche Research",
      note: "Direct cluster",
      refAsins: [],
    },
    sourceMarket: null,
    targetInternal: {
      productType: "bullet tumbler",
      skus: 25,
      orders: 1200,
      revenue: 34000,
      profit: 8664,
      marginPct: 25.5,
      avgProfitPerUnit: 7.22,
      refundRatePct: 1.5,
      inventoryQty: 500,
    },
    targetNicheInternal: null,
    sourceInternal: null,
    ipRiskLevel: "low",
    ipRiskNote: "Low IP risk",
  });

  const nrComp = res.scoreBreakdown.components.find((c) => c.key === "newReleases");
  assert.equal(nrComp?.score, 0);
  assert.equal(res.decisionStatus, "ready");
  assert.ok(res.forecast.scenarios && res.forecast.scenarios.length === 3);
});

test("P0 Launch Ramp Forecast matches 35%/70%/100% ramp weights", () => {
  const fc = buildLaunchRampForecast({
    directMarket: {
      relevance: "direct",
      productType: "bullet tumbler",
      totalMonthlySales: 2000,
      clusterAsinCount: 5,
      parentAsinsCount: 5,
      childAsinsCount: 5,
      refAsinsTotalSales: 1800,
      refAsinsCount: 4,
      medianPrice: 25,
      medianSales: 200,
      avgReviews: 50,
      nrHits: 1,
      newWinners: 3,
      snapshotAt: "2026-12-12",
      source: "Niche Research",
      note: "test",
      refAsins: [],
    },
    contributionPerUnit: 7.2,
    fixedLaunchCost: 150,
  });

  assert.ok(fc.scenarios);
  // Base scenario: 200 * 0.35 * (0.35 + 0.70 + 1.0) = 200 * 0.35 * 2.05 = 143.5 -> 144 units
  assert.equal(fc.scenarios[1].units90d, 144);
  assert.equal(fc.breakEvenUnits, 21);
});

test("Integration: mission -> need_research gate -> cleanup", async () => {
  const testTeam = "rnd_test_integration_team";
  const { concept } = await createOnDemandMission(testTeam, "Underwater Basket Weaving Ceramic Mug");
  assert.equal(concept.decisionStatus, "need_research");
  assert.equal(concept.forecast.scenarios, null);

  // Attempting to approve need_research MUST throw
  await assert.rejects(
    () => approveRndOpportunity(testTeam, concept.id, "Tester"),
    /Need Research/
  );

  // Clean up test row
  await rejectRndOpportunity(testTeam, concept.id, "Tester", "test cleanup");
  const exps = await listRndExperiments(testTeam);
  assert.equal(exps.length, 0);
});

test("P0 V3.2 Parent ASIN Dedup: 3 Frog Child ASINs sharing Parent B0FMQZ8LS2 count as 10,441 (not 31,323)", () => {
  const res = deduplicateByParentAsin([
    { asin: "B0DBLNGGMM", parentAsin: "B0FMQZ8LS2", title: "Cute Santa Frog", imageUrl: null, monthlySales: 10441, bsr: 100, reviews: 2146, price: 14.99, productType: "ornament", relevance: "direct", source: "Niche Research", snapshotAt: "2026-12-12" },
    { asin: "B0DBLN6SXP", parentAsin: "B0FMQZ8LS2", title: "Funny Frog", imageUrl: null, monthlySales: 10441, bsr: 100, reviews: 2146, price: 14.99, productType: "ornament", relevance: "direct", source: "Niche Research", snapshotAt: "2026-12-12" },
    { asin: "B0H62PRVYB", parentAsin: "B0FMQZ8LS2", title: "Frog Santa Hat", imageUrl: null, monthlySales: 10441, bsr: 100, reviews: 2146, price: 14.99, productType: "ornament", relevance: "direct", source: "Niche Research", snapshotAt: "2026-12-12" },
    { asin: "B0OTHER999", parentAsin: "B0OTHER999", title: "Frog Mushroom", imageUrl: null, monthlySales: 10002, bsr: 120, reviews: 112, price: 13.99, productType: "ornament", relevance: "direct", source: "Niche Research", snapshotAt: "2026-12-12" },
  ]);
  assert.equal(res.parentAsinsCount, 2);
  assert.equal(res.childAsinsCount, 4);
  assert.equal(res.totalSales, 20443);
  assert.ok(res.dedupNote?.includes("loại trùng 2"));
});

test("P0 V3.2 Timing Gate: Christmas 2026-12-25 on 2026-12-12 is late_season => BLOCKED and forecast = null", () => {
  const now = new Date("2026-12-12T00:00:00Z");
  const { taxonomy, matchedEvent } = classifyEventTaxonomy("Frog Christmas Ornament", now);
  assert.equal(taxonomy.eventLifecycleStatus, "late_season");

  const res = validateAndScoreConcept({
    opportunityType: "upcoming_event",
    bucket: "exploit",
    niche: "Frog Christmas",
    title: "Frog Christmas Ornament",
    sourceProductType: "ornament",
    targetProductType: "ornament",
    taxonomy,
    eventName: matchedEvent?.name ?? "Christmas",
    eventDate: matchedEvent?.eventDate ?? "2026-12-25",
    directMarket: {
      relevance: "direct",
      productType: "ornament",
      totalMonthlySales: 20443,
      clusterAsinCount: 2,
      parentAsinsCount: 2,
      childAsinsCount: 4,
      refAsinsTotalSales: 20443,
      refAsinsCount: 2,
      medianPrice: 14.5,
      medianSales: 10221,
      avgReviews: 1129,
      nrHits: 0,
      newWinners: 0,
      snapshotAt: "2026-12-12",
      source: "Niche Research",
      note: "deduped",
      refAsins: [],
    },
    sourceMarket: null,
    targetInternal: {
      productType: "ornament",
      skus: 50,
      orders: 3000,
      revenue: 45000,
      profit: 9240,
      marginPct: 20.5,
      avgProfitPerUnit: 3.08,
      refundRatePct: 2,
      inventoryQty: 5000,
    },
    targetNicheInternal: null,
    sourceInternal: null,
    ipRiskLevel: "low",
    ipRiskNote: "Low IP risk",
    now,
  });

  assert.equal(res.riskChecks.timing.status, "blocked");
  assert.equal(res.decisionStatus, "blocked");
  assert.equal(res.forecast.scenarios, null);

  // UNKNOWN capacity check must NOT have passed: true
  const capCheck = res.riskChecks.checklist.find((c) => c.key === "capacity");
  assert.equal(capCheck?.state, "unknown");
  assert.equal(capCheck?.passed, false);
});

test("P0 V4 PPC Link Integrity: generic '50th wedding anniversary gifts' is NOT direct evidence for Hunting Bullet Tumbler", () => {
  const { taxonomy } = classifyEventTaxonomy("Hunting & Outdoor Couple 50th Golden Anniversary Bullet Tumbler", new Date("2026-12-12T00:00:00Z"));
  const res = validateAndScoreConcept({
    opportunityType: "cross_niche",
    bucket: "exploit",
    niche: "Hunting Outdoor 50th Anniversary",
    title: "Hunting & Outdoor Couple 50th Golden Anniversary Bullet Tumbler",
    sourceProductType: "bullet tumbler",
    targetProductType: "bullet tumbler",
    taxonomy,
    eventName: null,
    eventDate: null,
    directMarket: null,
    sourceMarket: null,
    targetInternal: {
      productType: "bullet tumbler",
      skus: 39,
      orders: 21004,
      revenue: 500000,
      profit: 88426,
      marginPct: 17.7,
      avgProfitPerUnit: 4.21,
      refundRatePct: 2,
      inventoryQty: 17808,
    },
    targetNicheInternal: null,
    sourceInternal: null,
    ppcTerm: {
      term: "50th wedding anniversary gifts",
      sku: null,
      orders: 415,
      sales: 9204,
      spend: 3865,
      clicks: 2000,
      acosPct: 42,
    },
    ipRiskLevel: "low",
    ipRiskNote: "Low IP risk",
  });

  assert.equal(res.evidenceAudit.ppcEvidenceKind, "generic_indirect");
  assert.equal(res.riskChecks.directDemand.status, "unknown");
  assert.equal(res.decisionStatus, "need_research");
});

test("P1 V4 New Product (Horizon 3): scored independently without Accounting penalty", () => {
  const { taxonomy } = classifyEventTaxonomy("Personalized Leather Valet Tray", new Date("2026-12-12T00:00:00Z"));
  const res = validateAndScoreConcept({
    opportunityType: "emerging_trend",
    bucket: "explore",
    niche: "Personalized Leather Valet Tray",
    title: "Personalized Leather Valet Tray",
    sourceProductType: "leather valet tray",
    targetProductType: "leather valet tray",
    taxonomy,
    eventName: null,
    eventDate: null,
    directMarket: {
      relevance: "direct",
      productType: "leather valet tray",
      totalMonthlySales: 3500,
      clusterAsinCount: 6,
      parentAsinsCount: 6,
      childAsinsCount: 6,
      refAsinsTotalSales: 3100,
      refAsinsCount: 4,
      medianPrice: 28.99,
      medianSales: 420,
      avgReviews: 85,
      nrHits: 2,
      newWinners: 4,
      snapshotAt: "2026-12-12",
      source: "Niche Research",
      note: "Direct market",
      refAsins: [],
    },
    sourceMarket: null,
    targetInternal: null, // ZERO Accounting for new product!
    targetNicheInternal: null,
    sourceInternal: null,
    horizon: "H3",
    cardKind: "new_product",
    ipRiskLevel: "low",
    ipRiskNote: "Low IP risk",
  });

  assert.equal(res.horizon, "H3");
  assert.equal(res.cardKind, "new_product");
  assert.ok((res.marketOpportunityScore ?? 0) >= 75);
  assert.ok((res.operationalReadinessScore ?? 100) <= 30);
  assert.equal(res.sourcingProfile?.supplierStatus, "unknown");
});

test("Autonomous Agent: Tool Registry reports real availability & UNAVAILABLE tools never fake data", async () => {
  const tools = listRegisteredTools();
  assert.ok(tools.some((t) => t.name === "accounting_intelligence" && t.capabilityStatus === "available"));
  assert.ok(tools.some((t) => t.name === "h10_black_box" && t.capabilityStatus === "unavailable"));

  const bb = await executeRndTool("h10_black_box", "default");
  assert.equal(bb.status, "unavailable");
  assert.equal(bb.evidenceCount, 0);

  const acc = await executeRndTool("accounting_intelligence", "default");
  assert.equal(acc.status, "ok");
  assert.ok(acc.evidenceCount > 0);
});

test("Backtesting Engine: computes real historical SKU win/break-even rates including zero-order SKUs", async () => {
  const report = await runRndBacktest("default");
  assert.ok(report.totalHistoricalSkus > 0);
  assert.ok(report.byProductType.length > 0);
});

after(async () => {
  await closeDatabaseConnection();
});
