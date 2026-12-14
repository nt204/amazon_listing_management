import type { Rnd2026GateReport, RndHorizon } from "./types";

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * FBA fulfillment fee schedule effective 15-1-2026 (Sheet 1.1).
 * Infers tier from product type when exact dimensions/weight are not supplied.
 */
export function lookupFbaFee2026(productType: string, sellingPrice: number): { tier: string; fee: number } {
  const pt = productType.toLowerCase();
  const isSmallLight =
    pt.includes("ornament") ||
    pt.includes("keychain") ||
    pt.includes("magnet") ||
    pt.includes("sticker") ||
    pt.includes("card") ||
    pt.includes("bookmark");
  const isHeavyBulky =
    pt.includes("blanket") ||
    pt.includes("tumbler") ||
    pt.includes("mug") ||
    pt.includes("pillow") ||
    pt.includes("lamp") ||
    pt.includes("canvas") ||
    pt.includes("utensil");

  const band: "<10" | "10-50" | ">50" = sellingPrice < 10 ? "<10" : sellingPrice <= 50 ? "10-50" : ">50";

  if (isSmallLight) {
    // Small standard 4+ to 6 oz (15-1-2026)
    const fee = band === "<10" ? 2.56 : band === "10-50" ? 3.45 : 3.71;
    return { tier: "Small Standard (4-6 oz)", fee };
  }
  if (isHeavyBulky) {
    // Large standard 12+ to 16 oz (15-1-2026)
    const fee = band === "<10" ? 3.78 : band === "10-50" ? 4.6 : 4.86;
    return { tier: "Large Standard (12-16 oz)", fee };
  }
  // Default Large standard 4+ to 8 oz (15-1-2026)
  const fee = band === "<10" ? 3.13 : band === "10-50" ? 3.95 : 4.21;
  return { tier: "Large Standard (4-8 oz)", fee };
}

export interface Evaluate2026ProcessInput {
  productType: string;
  niche: string;
  horizon: RndHorizon;
  marketPrice: number | null;
  historicalProfitPerUnit: number | null;
  historicalMarginPct: number | null;
  directSalesMonthly: number | null;
  directParentCount: number;
  avgReviews: number | null;
  topKeywordVolume: number | null;
  keywordCount: number;
  keywordsSv1000Plus: number;
  refAsinCount: number;
  winningAngle: string;
  competitiveAdvantage: string | null;
  hasCustomerReviewInsight: boolean;
  ipRiskLevel: "low" | "medium" | "high";
  outputQualityScore?: number; // 1..5
  hasDirectMarket: boolean;
  hasH10KeywordData: boolean;
  hasInternalHistory: boolean;
  ppcClicks?: number;
  ppcSpend?: number;
  hasNewEvidenceSinceLastReview?: boolean;
}

/**
 * Evaluates a concept against all 2026 R&D Workbook rules & gates (Sheets 1..9, 1.1, 1.2).
 */
export function evaluateRnd2026Process(input: Evaluate2026ProcessInput): Rnd2026GateReport {
  const blockingReasons: string[] = [];

  // --- Sheet 1.1, 1.2, 6: Economics & FBA 2026 ---
  const refPrice = input.marketPrice && input.marketPrice > 0 ? input.marketPrice : 19.99;
  const fba = lookupFbaFee2026(input.productType, refPrice);
  const shippingCost = 0.95; // Sheet 1.2 default shipping/unit benchmark
  const otherTaxCost = 1.5; // Sheet 1.2 tax/return/stock fee benchmark
  const referralFeePct = 15;
  const tacosBudgetPct = 30; // Sheet 1 & 6: TACoS dự trù 30% (20-30%)

  // Estimate basecost from historical profit/margin if available, otherwise conservative 22% of market price
  const estimatedBasecost =
    input.historicalProfitPerUnit != null && input.historicalMarginPct != null && input.historicalMarginPct > 0
      ? round2(
          Math.max(
            1.8,
            refPrice * (1 - referralFeePct / 100 - tacosBudgetPct / 100) -
              fba.fee -
              shippingCost -
              otherTaxCost -
              input.historicalProfitPerUnit
          )
        )
      : round2(Math.max(2.2, refPrice * 0.22));

  const targetPrice5x = round2(estimatedBasecost * 5);
  const totalNonAdsCost = estimatedBasecost + shippingCost + fba.fee + refPrice * (referralFeePct / 100) + otherTaxCost;
  const testingPrice = round2(totalNonAdsCost / (1 - 0.3));

  const testSellingPrice = round2(Math.min(refPrice, Math.max(refPrice * 0.95, testingPrice)));
  const testReferral = testSellingPrice * (referralFeePct / 100);
  const testAdsBudget = round2(testSellingPrice * (tacosBudgetPct / 100));
  const testNetProfit = round2(
    testSellingPrice - estimatedBasecost - shippingCost - fba.fee - testReferral - otherTaxCost - testAdsBudget
  );
  const testMarginPct = round2((testNetProfit / testSellingPrice) * 100);
  const testRoiPct = round2((testNetProfit / Math.max(0.5, estimatedBasecost + shippingCost)) * 100);

  const winSellingPrice = round2(Math.max(refPrice, targetPrice5x * 0.9));
  const winReferral = winSellingPrice * (referralFeePct / 100);
  const winAdsBudget = round2(winSellingPrice * 0.2); // 20% TACoS at Win/Scale stage
  const winNetProfit = round2(
    winSellingPrice - estimatedBasecost - shippingCost - fba.fee - winReferral - otherTaxCost - winAdsBudget
  );
  const winMarginPct = round2((winNetProfit / winSellingPrice) * 100);
  const winRoiPct = round2((winNetProfit / Math.max(0.5, estimatedBasecost + shippingCost)) * 100);

  const adsBudgetGatePass = testAdsBudget >= 5;

  // --- Market Data Guard: Never score market/niche without H10 or Direct Market ---
  const hasMarketEvidence = input.hasH10KeywordData || input.hasDirectMarket;
  if (!hasMarketEvidence) {
    blockingReasons.unshift(
      "Chưa crawl Helium 10 (Xray/Cerebro/Magnet) — chưa đủ dữ liệu thị trường để chấm điểm Phôi & Niche."
    );
  }

  // --- Sheet 1: Base Product 6-Criteria Scoring ---
  const roiScore = winRoiPct > 150 ? 5 : winRoiPct > 100 ? 4 : winRoiPct > 50 ? 3 : winRoiPct > 0 ? 2 : 1;
  const kwVol = input.topKeywordVolume ?? 0;
  const demandScore = !hasMarketEvidence
    ? 0
    : kwVol >= 10000
    ? 5
    : kwVol >= 3000
    ? 4
    : kwVol >= 1000
    ? 3
    : input.hasDirectMarket
    ? 3
    : 2;
  const prodCapabilityScore = input.hasInternalHistory ? 4.5 : 3.5;
  const outputQualityScore = input.outputQualityScore ?? (input.hasInternalHistory ? 4 : input.hasDirectMarket ? 3.5 : 3);
  const outputQualityPass = outputQualityScore >= 3;
  if (!outputQualityPass) {
    blockingReasons.push(`Quality Gate (FAIL): Output Quality (${outputQualityScore}/5) < 3/5 — không PASS phôi.`);
  }
  const combinedProdScore = round2((prodCapabilityScore * 8 + outputQualityScore * 7) / 15);
  const fbaSizeScore = fba.fee < 5 ? 5 : 4;
  const hasAdvantage = Boolean(input.competitiveAdvantage && input.competitiveAdvantage.trim().length >= 8);
  const uniquenessScore = hasAdvantage ? 4 : 2;
  const scaleScore = input.directParentCount >= 3 && (input.directSalesMonthly ?? 0) >= 500 ? 4.5 : input.hasDirectMarket ? 3.5 : 2.5;

  const baseCriteria = [
    { key: "roi", label: "Biên lợi nhuận - ROI", weightPct: 25, score: roiScore, note: `Win ROI ${winRoiPct}% · TACoS dự trù 30%` },
    { key: "demand", label: "Nhu cầu thị trường", weightPct: 25, score: demandScore, note: !hasMarketEvidence ? "Chưa crawl H10 (Chưa chấm)" : kwVol > 0 ? `Top SV ${kwVol.toLocaleString("en-US")}` : "Chưa có top SV > 10.000" },
    { key: "production", label: "Khả năng SX (8%) + Output Quality (7%)", weightPct: 15, score: combinedProdScore, note: `Output Quality: ${outputQualityScore}/5` },
    { key: "fba", label: "Kích thước (FBA 2026)", weightPct: 10, score: fbaSizeScore, note: `${fba.tier}: $${fba.fee.toFixed(2)}` },
    { key: "uniqueness", label: "Tính độc đáo / Cải tiến", weightPct: 15, score: uniquenessScore, note: hasAdvantage ? "Có lợi thế cạnh tranh" : "Chưa rõ cải tiến" },
    { key: "scale", label: "Tiềm năng Scale", weightPct: 10, score: scaleScore, note: `${input.directParentCount} Parent ASIN trực tiếp` },
  ];

  const baseWeightedScore = hasMarketEvidence
    ? round2(baseCriteria.reduce((acc, c) => acc + (c.score * c.weightPct) / 100, 0))
    : null;
  const baseDecision: "Triển khai" | "Cải tiến" | "Bỏ" | "Chưa đủ dữ liệu H10" = !hasMarketEvidence
    ? "Chưa đủ dữ liệu H10"
    : !outputQualityPass || (baseWeightedScore ?? 0) < 3.5
    ? "Bỏ"
    : (baseWeightedScore ?? 0) > 4.2
    ? "Triển khai"
    : "Cải tiến";

  // --- Sheet 2: Niche 2026 Evaluation ---
  const svScore100 = kwVol >= 10000 ? 95 : kwVol >= 3000 ? 80 : kwVol >= 1000 ? 65 : input.hasH10KeywordData ? 45 : 25;
  const compScore100 = input.avgReviews != null ? clamp(Math.round(100 - input.avgReviews / 25), 25, 95) : 50;
  const trendScore100 = input.hasDirectMarket ? 75 : 45;
  const priceScore100 = refPrice >= 19.99 ? 85 : refPrice >= 14.99 ? 70 : 50;
  const insightScore100 = hasAdvantage && input.hasCustomerReviewInsight ? 85 : hasAdvantage ? 70 : 35;

  const nicheWeightedScore = hasMarketEvidence
    ? Math.round(svScore100 * 0.3 + compScore100 * 0.15 + trendScore100 * 0.1 + priceScore100 * 0.15 + insightScore100 * 0.3)
    : null;
  if (!hasAdvantage) {
    blockingReasons.push("Niche Gate (Chưa PASS): Chưa nêu rõ lợi thế cạnh tranh so với top seller.");
  }

  // --- Sheet 3 & 7: Idea Formula & Test Scope ---
  const provenPatternCount = input.refAsinCount;
  const formulaPass = provenPatternCount >= 3 && hasAdvantage;
  const isNewBaseNewNiche = input.horizon !== "H1" && !input.hasInternalHistory;
  const maxTestSkusAllowed = isNewBaseNewNiche ? 2 : 5;
  const testScopeNote = isNewBaseNewNiche
    ? "New Base × New Niche: Giới hạn test nhỏ ≤ 2 SKU (tối đa 5 SKU) trước khi mở rộng."
    : "Tối đa 5 SKU mỗi đợt test; scale depth trước width.";

  // --- Sheet 5: Design Review Scorecard ---
  const fit5 = input.hasDirectMarket && hasAdvantage ? 4 : input.hasDirectMarket ? 3.5 : 2.5;
  const sellingPoint5 = hasAdvantage ? 4 : 2.5;
  const diff5 = hasAdvantage ? 4 : 2.5;
  const visual5 = 4;
  const layout5 = 4;
  const baseFit5 = outputQualityScore >= 3 ? 4 : 2.5;
  const marketEv5 = provenPatternCount >= 3 ? 4.5 : provenPatternCount > 0 ? 3 : 2;
  const ipRisk5 = input.ipRiskLevel === "low" ? 5 : input.ipRiskLevel === "medium" ? 3.5 : 1.5;

  const scorecardCriteria = [
    { key: "niche_fit", label: "Niche / Customer Fit (3s)", weightPct: 20, score5: fit5, hardGate: true },
    { key: "selling_point", label: "Selling Point / Message", weightPct: 20, score5: sellingPoint5, hardGate: true },
    { key: "differentiation", label: "Differentiation", weightPct: 15, score5: diff5, hardGate: false },
    { key: "visual_impact", label: "Visual Impact / Thumbnail", weightPct: 15, score5: visual5, hardGate: false },
    { key: "layout", label: "Layout & Readability", weightPct: 10, score5: layout5, hardGate: false },
    { key: "base_fit", label: "Product / Base Fit", weightPct: 10, score5: baseFit5, hardGate: false },
    { key: "market_evidence", label: "Market Evidence", weightPct: 5, score5: marketEv5, hardGate: false },
    { key: "ip_risk", label: "IP / Trademark Risk", weightPct: 5, score5: ipRisk5, hardGate: true },
  ];

  const hardGateFailed = scorecardCriteria
    .filter((c) => c.hardGate && c.score5 < 3)
    .map((c) => `${c.label} (${c.score5}/5 < 3/5)`);

  const designTotalScore = Math.round(
    scorecardCriteria.reduce((acc, c) => acc + (c.score5 / 5) * c.weightPct, 0)
  );
  const designVerdict: "PASS" | "REVISE" | "REJECT" =
    hardGateFailed.length > 0 || designTotalScore < 70 ? "REJECT" : designTotalScore >= 80 ? "PASS" : "REVISE";

  if (designVerdict === "REJECT") {
    blockingReasons.push(
      `Design Scorecard (REJECT — ${designTotalScore}/100): ${
        hardGateFailed.length > 0 ? hardGateFailed.join("; ") : "Tổng điểm < 70/100"
      }.`
    );
  }

  // --- Sheet 8 & 9: Level 1 Product Review & Re-review Rule ---
  const dataSufficiencyPass = (input.ppcClicks ?? 0) >= 20 || (input.ppcSpend ?? 0) >= 15 || input.hasInternalHistory;
  const reReviewAllowed = input.hasNewEvidenceSinceLastReview ?? true;

  // --- Overall 2026 Status (Focus: Base Product + Design Innovation + Market Evidence) ---
  let overallStatus: "PASS" | "HOLD" | "REVISE" | "REJECT" = "PASS";
  if (!outputQualityPass || ipRisk5 < 3) {
    overallStatus = "REJECT";
  } else if (!hasMarketEvidence || !hasAdvantage) {
    overallStatus = "HOLD";
  } else if (designVerdict === "REJECT") {
    overallStatus = "REJECT";
  } else if (designVerdict === "REVISE" || baseDecision === "Cải tiến") {
    overallStatus = "REVISE";
  }

  return {
    overallStatus,
    blockingReasons,
    baseProduct: {
      weightedScore: baseWeightedScore,
      decision: baseDecision,
      outputQualityScore,
      outputQualityPass,
      criteria: baseCriteria,
    },
    economics: {
      fbaSizeTier: fba.tier,
      fbaFee2026: fba.fee,
      estimatedBasecost,
      shippingCost,
      otherTaxCost,
      referralFeePct,
      targetPrice5x,
      testingPrice,
      tacosBudgetPct,
      adsBudgetPerUnit: testAdsBudget,
      adsBudgetGatePass,
      testScenario: {
        sellingPrice: testSellingPrice,
        netProfitPerUnit: testNetProfit,
        marginPct: testMarginPct,
        roiPct: testRoiPct,
      },
      winScenario: {
        sellingPrice: winSellingPrice,
        netProfitPerUnit: winNetProfit,
        marginPct: winMarginPct,
        roiPct: winRoiPct,
      },
    },
    niche: {
      keywordCount: input.keywordCount,
      keywordsWithSv1000Plus: input.keywordsSv1000Plus,
      nicheWeightedScore,
      competitiveAdvantage: input.competitiveAdvantage,
      hasCompetitiveAdvantage: hasAdvantage,
      productNicheFitNote: input.hasDirectMarket
        ? `Khớp phôi ${input.productType} với ${input.directParentCount} đối thủ trực tiếp.`
        : `Chưa đủ dữ liệu chứng minh phôi ${input.productType} khớp ngữ cảnh ${input.niche}.`,
      customerReviewSummary: input.hasCustomerReviewInsight
        ? "Đã trích xuất pain point & kỳ vọng từ review 1–3★ và 4–5★."
        : "Cần đọc thêm review 1–3★ và 4–5★ của top seller để tìm pain point.",
    },
    idea: {
      provenPatternCount,
      differentiatedAngle: input.competitiveAdvantage || input.winningAngle,
      formulaPass,
      maxTestSkusAllowed,
      testScopeNote,
    },
    designScorecard: {
      totalScore: designTotalScore,
      verdict: designVerdict,
      hardGateFailed,
      criteria: scorecardCriteria,
    },
    level1Review: {
      framework: "FACT → GAP → BOTTLENECK → CAUSE → EVIDENCE → DECISION → LESSON",
      dataSufficiencyPass,
      reReviewAllowed,
      reReviewRule: "No New Evidence → No Re-review (Chỉ đánh giá lại khi có thêm dữ liệu/bằng chứng mới).",
      scalePlaybookRule: "Scale depth trước width: Same Base × Same Niche → Design/Message mới → Adjacent Niche/Base.",
    },
  };
}
