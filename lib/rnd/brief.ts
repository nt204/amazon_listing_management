import OpenAI from "openai";
import { createModelClient, resolveModelConfig } from "@/lib/agent-core/model-gateway";
import {
  classifyEventTaxonomy,
  loadSimilarSkuTrends,
  normalizeProductType,
  queryDirectMarketForConcept,
  validateAndScoreConcept,
  type InternalNicheStat,
  type InternalProductStat,
} from "./engine";
import type {
  RndBrief,
  RndLaunchCohort,
  RndMarketEvidenceBlock,
  RndOpportunity,
  RndOpportunityType,
  RndParentCandidate,
} from "./types";

interface RawDecomposedConcept {
  title: string;
  subNiche: string;
  targetProductType: string;
  opportunityType?: RndOpportunityType;
  recipient?: string | null;
  occasion?: string | null;
  winningAngle: string;
  quoteIdeas: string[];
  artStyle: string;
  palette: string;
  targetAudience: string;
  keywords: string[];
  visualPrompt: string;
  productionSpec: string;
  ipRiskLevel: "low" | "medium" | "high";
  ipRiskNote: string;
  recommendedAction: string;
}

function buildSourceMarketBlock(parent: RndParentCandidate): RndMarketEvidenceBlock | null {
  if (!parent.marketTotalSales && parent.refAsins.length === 0) return null;
  const isCross = normalizeProductType(parent.sourceProductType) !== normalizeProductType(parent.targetProductType);
  return {
    relevance: isCross ? "indirect" : "direct",
    productType: parent.sourceProductType,
    totalMonthlySales: parent.marketTotalSales,
    clusterAsinCount: parent.clusterAsinCount,
    parentAsinsCount: parent.parentAsinsCount,
    childAsinsCount: parent.childAsinsCount,
    dedupNote: parent.dedupNote ?? null,
    refAsinsTotalSales: parent.refAsinsTotalSales,
    refAsinsCount: parent.refAsins.length,
    medianPrice: parent.marketMedianPrice,
    medianSales: parent.marketMedianSales,
    avgReviews: parent.marketAvgReviews,
    nrHits: parent.nrHits,
    newWinners: parent.newWinners,
    snapshotAt: parent.marketSnapshotAt,
    source: parent.marketSource,
    note: isCross
      ? `Dữ liệu thị trường tham chiếu từ phôi gốc "${parent.sourceProductType}" (${parent.clusterAsinCount} ASIN). KHÔNG phải doanh số trực tiếp của phôi đích "${parent.targetProductType}".`
      : `Cụm ${parent.clusterAsinCount} ASIN (${parent.marketSource}); top ${parent.refAsins.length} chiếm ${parent.refAsinsTotalSales.toLocaleString("en-US")}/th trong tổng ${(parent.marketTotalSales ?? 0).toLocaleString("en-US")}/th.`,
    refAsins: parent.refAsins.map((r) => ({
      ...r,
      relevance: isCross ? "indirect" : "direct",
    })),
  };
}

function fallbackDecompose(parent: RndParentCandidate): RawDecomposedConcept[] {
  const targetPt = normalizeProductType(parent.targetProductType);
  const titlePt = targetPt.replace(/\b\w/g, (c) => c.toUpperCase());
  const low = `${parent.niche} ${parent.refAsins.map((r) => r.title).join(" ")}`.toLowerCase();
  const hasBrandRisk = /\b(milwaukee|dewalt|makita|disney|marvel|nfl|nba|harry potter|taylor swift)\b/i.test(low);

  if (parent.opportunityType === "cross_product") {
    return [
      {
        title: `${parent.niche} ${titlePt} (Cross-Product)`,
        subNiche: parent.niche,
        targetProductType: targetPt,
        opportunityType: "cross_product",
        winningAngle: `Chuyển nhu cầu đã chứng minh của "${parent.niche}" từ phôi ${parent.sourceProductType} sang phôi ${targetPt} có biên lợi nhuận cao hơn.`,
        quoteIdeas: [
          `${parent.niche} — Crafted With Pride`,
          `Est. Forever — ${parent.niche} Edition`,
        ],
        artStyle: "Minimalist Heritage Typography + Clean Line Art",
        palette: "Charcoal, Warm Cream, Vintage Gold",
        targetAudience: `Người mua quà tặng thuộc tệp ${parent.niche}`,
        keywords: [`${parent.niche} ${targetPt}`, `custom ${parent.niche} gift`, `${parent.niche} keepsake ${targetPt}`],
        visualPrompt: `Editorial POD product concept of a ${targetPt} featuring clean minimalist typography and heritage emblem for ${parent.niche}, studio lighting, neutral background.`,
        productionSpec: `Phôi ${titlePt} · Kiểm tra vùng in & độ phân giải 300 DPI · Cho phép cá nhân hóa tên/năm.`,
        ipRiskLevel: hasBrandRisk ? "high" : "low",
        ipRiskNote: hasBrandRisk
          ? "CẢNH BÁO IP: Tiêu đề/ngách chứa từ khóa thương hiệu có thể dính Trademark (cần rà soát pháp lý trước khi làm)."
          : "Rủi ro IP thấp nếu dùng câu chữ gốc; không sao chép bố cục đối thủ.",
        recommendedAction: "Chạy Research Queue kiểm tra ASIN trực tiếp trên phôi đích trước khi duyệt thiết kế.",
      },
    ];
  }

  return [
    {
      title: `${parent.niche} ${titlePt}`,
      subNiche: parent.niche,
      targetProductType: targetPt,
      opportunityType: parent.opportunityType,
      winningAngle: parent.rationale,
      quoteIdeas: [
        `${parent.niche} — Made With Love`,
        `Best ${parent.niche} Ever`,
        `Custom ${parent.niche} Keepsake`,
      ],
      artStyle: "Modern Clean Typography + Subtle Hand-drawn Accent",
      palette: "Deep Navy, Warm Ivory, Muted Gold",
      targetAudience: `Khách mua quà tặng cho ngách ${parent.niche}`,
      keywords: [`${parent.niche} ${targetPt}`, `personalized ${parent.niche} gift`],
      visualPrompt: `Studio product mockup of a ${targetPt} for "${parent.niche}" with clean modern typography and subtle accent illustration.`,
      productionSpec: `Phôi ${titlePt} · Chuẩn file in 300 DPI · Hỗ trợ tùy chọn cá nhân hóa nếu phù hợp.`,
      ipRiskLevel: hasBrandRisk ? "high" : "low",
      ipRiskNote: hasBrandRisk
        ? "CẢNH BÁO IP: Phát hiện từ khóa thương hiệu/nhân vật có bản quyền — cần kiểm tra TM trước khi làm."
        : "Rủi ro IP thấp; tránh sao chép bố cục thương hiệu lớn.",
      recommendedAction: "Thiết kế 2–3 concept độc lập, kiểm tra TM cho quote trước khi launch.",
    },
  ];
}

async function aiDecomposeParent(parent: RndParentCandidate): Promise<RawDecomposedConcept[]> {
  try {
    const cfg = resolveModelConfig("NICHE_RESEARCH", {
      model: "gemini-3.5-flash-lite",
      fallbackModel: "gemini-3.1-flash-lite",
    });
    const client = createModelClient(cfg);
    const refTitles = parent.refAsins.slice(0, 4).map((a) => `- ${a.title} (${a.monthlySales}/mo, $${a.price ?? "?"})`).join("\n");

    const prompt = `Bạn là Giám đốc R&D sản phẩm POD tại NCE GLOBAL.
Nhiệm vụ: Từ cơ hội cha dưới đây, hãy bóc tách 0 đến 2 Concept sản phẩm CỤ THỂ, KHẢ THI (1 Concept = 1 Phôi + 1 Đối tượng/Sub-niche + 1 Winning Angle).
QUY TẮC BẮT BUỘC:
- Không ép số lượng: nếu ngách vi phạm bản quyền nặng hoặc đã lỗi thời, trả mảng rỗng [].
- Nếu title tham chiếu chứa tên hãng/thương hiệu (vd: Milwaukee, DeWalt, Disney, NFL...) -> đặt ipRiskLevel = "high" và cảnh báo rõ.
- KHÔNG bịa số liệu doanh số hay tồn kho.
- Trả JSON thuần (array of objects), không markdown fences.

Cơ hội cha:
- Loại: ${parent.opportunityType}
- Ngách: ${parent.niche}
- Phôi gốc: ${parent.sourceProductType} | Phôi đích: ${parent.targetProductType}
- Sự kiện: ${parent.eventName ?? "Không (Evergreen)"} (${parent.eventDate ?? "N/A"})
- Tham chiếu thị trường:
${refTitles || "(Chưa có ASIN tham chiếu — dữ liệu nội bộ)"}

Schema mỗi phần tử JSON:
{
  "title": "Tên concept ngắn gọn bằng tiếng Anh + loại phôi",
  "subNiche": "Sub-niche cụ thể",
  "targetProductType": "${parent.targetProductType}",
  "opportunityType": "${parent.opportunityType}",
  "recipient": "Mom/Dad/Couple/Veteran/null",
  "occasion": "Anniversary/Retirement/Mother's Day/null",
  "winningAngle": "Góc tiếp cận khác biệt so với mẫu cũ/đối thủ (tiếng Việt)",
  "quoteIdeas": ["Quote 1 tiếng Anh", "Quote 2 tiếng Anh", "Quote 3 tiếng Anh"],
  "artStyle": "Phong cách thiết kế cụ thể",
  "palette": "Bảng màu đề xuất",
  "targetAudience": "Chân dung người mua (tiếng Việt)",
  "keywords": ["keyword 1", "keyword 2", "keyword 3"],
  "visualPrompt": "Mô tả chi tiết để Designer/AI vẽ concept (tiếng Anh)",
  "productionSpec": "Quy cách phôi & cá nhân hóa (tiếng Việt)",
  "ipRiskLevel": "low | medium | high",
  "ipRiskNote": "Đánh giá rủi ro TM/IP (tiếng Việt)",
  "recommendedAction": "Bước tiếp theo (tiếng Việt)"
}`;

    const res = await client.complete({
      messages: [{ role: "user", content: prompt }],
      temperature: 0.35,
    });
    const raw = (res.content ?? "").trim().replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return fallbackDecompose(parent);
    return parsed.slice(0, 2).filter((x) => x && typeof x.title === "string");
  } catch {
    return fallbackDecompose(parent);
  }
}

export async function decomposeAndValidateConcepts(params: {
  teamId: string;
  parents: RndParentCandidate[];
  productStats: Map<string, InternalProductStat>;
  nicheStats: InternalNicheStat[];
  launchCohorts?: Map<string, RndLaunchCohort>;
  existingFingerprints?: Set<string>;
}): Promise<RndOpportunity[]> {
  const results: RndOpportunity[] = [];
  const fingerprints = new Set<string>(params.existingFingerprints ?? []);
  const now = new Date();
  const nowIso = now.toISOString();

  // Process top parents in small batches so latency stays fast
  for (const parent of params.parents.slice(0, 12)) {
    const rawConcepts = await aiDecomposeParent(parent);
    const sourceMarket = buildSourceMarketBlock(parent);

    for (const c of rawConcepts) {
      const targetPt = normalizeProductType(c.targetProductType || parent.targetProductType);
      const sourcePt = normalizeProductType(parent.sourceProductType);
      const oppType: RndOpportunityType = c.opportunityType ?? parent.opportunityType;

      const { taxonomy, matchedEvent } = classifyEventTaxonomy(
        `${c.title} ${c.subNiche} ${parent.niche} ${c.occasion ?? ""}`,
        now
      );

      // P0: Never output expired one-off event concepts as active recommendations
      if (taxonomy.eventLifecycleStatus === "expired") {
        continue;
      }

      // Direct market lookup:
      // - If same product type as parent AND parent came from MarketClusters -> parent market IS direct.
      // - If cross_product / cross_niche / revival (no parent market) -> query direct market specifically for (subNiche + targetPt)!
      let directMarket: RndMarketEvidenceBlock | null = null;
      if (targetPt === sourcePt && sourceMarket && sourceMarket.relevance === "direct") {
        directMarket = sourceMarket;
      } else {
        directMarket = await queryDirectMarketForConcept(params.teamId, {
          niche: `${c.subNiche} ${parent.niche}`,
          targetProductType: targetPt,
          keywords: c.keywords,
        });
      }

      const targetInternal = params.productStats.get(targetPt) ?? null;
      const sourceInternal = params.productStats.get(sourcePt) ?? null;
      const targetNicheInternal =
        params.nicheStats.find(
          (n) =>
            n.productType === targetPt &&
            (parent.niche.toLowerCase().includes(n.niche.toLowerCase()) ||
              c.subNiche.toLowerCase().includes(n.niche.toLowerCase()))
        ) ?? null;

      const similarSkus = await loadSimilarSkuTrends(params.teamId, c.subNiche || parent.niche, targetPt);

      const validated = validateAndScoreConcept({
        opportunityType: oppType,
        bucket: parent.bucket,
        niche: c.subNiche || parent.niche,
        title: c.title,
        sourceProductType: sourcePt,
        targetProductType: targetPt,
        taxonomy,
        eventName: matchedEvent?.name ?? null,
        eventDate: matchedEvent?.eventDate ?? null,
        directMarket,
        sourceMarket,
        targetInternal,
        targetNicheInternal,
        sourceInternal,
        launchCohort: params.launchCohorts?.get(targetPt) ?? null,
        ppcTerm: parent.ppcTerm ? { ...parent.ppcTerm, sku: null, clicks: 0 } : null,
        similarSkus,
        horizon: parent.horizon,
        cardKind: parent.cardKind,
        ipRiskLevel: c.ipRiskLevel ?? "low",
        ipRiskNote: c.ipRiskNote || "Cần kiểm tra TM cho quote trước khi thương mại hóa.",
        existingFingerprints: fingerprints,
      });

      fingerprints.add(validated.fingerprint);

      const brief: RndBrief = {
        winningAngle: c.winningAngle,
        quoteIdeas: Array.isArray(c.quoteIdeas) ? c.quoteIdeas.slice(0, 4) : [],
        artStyle: c.artStyle || "Minimalist Clean Typography",
        palette: c.palette || "Neutral Studio Palette",
        targetAudience: c.targetAudience || `Khách hàng quan tâm ${parent.niche}`,
        keywords: (Array.isArray(c.keywords) ? c.keywords : [`${parent.niche} ${targetPt}`]).map((term) => ({
          term,
          status: directMarket ? "verified" : "unverified",
          source: directMarket ? "Niche Research" : "AI đề xuất (chưa kiểm chứng)",
        })),
        visualPrompt: c.visualPrompt || `Concept artwork for ${c.title}`,
        productionSpec: c.productionSpec || `Phôi ${targetPt} · 300 DPI`,
        ipRiskNote: c.ipRiskNote || "Kiểm tra TM trước khi thương mại hóa.",
        recommendedAction: c.recommendedAction,
        isMockVisualOnly: true,
      };

      results.push({
        id: crypto.randomUUID(),
        teamId: params.teamId,
        opportunityType: oppType,
        bucket: parent.bucket,
        horizon: validated.horizon,
        cardKind: validated.cardKind,
        decisionStatus: validated.decisionStatus,
        title: c.title,
        niche: c.subNiche || parent.niche,
        productType: targetPt,
        targetProductType: targetPt,
        sourceProductType: sourcePt !== targetPt ? sourcePt : null,
        eventName: matchedEvent?.name ?? null,
        eventDate: matchedEvent?.eventDate ?? null,
        opportunityScore: validated.opportunityScore,
        marketOpportunityScore: validated.marketOpportunityScore,
        operationalReadinessScore: validated.operationalReadinessScore,
        confidenceScore: validated.confidenceScore,
        winProbability: validated.winProbability,
        expectedProfit: validated.expectedProfit,
        estimatedProfitPerUnit: validated.estimatedProfitPerUnit,
        taxonomy,
        scoreBreakdown: validated.scoreBreakdown,
        evidence: validated.evidence,
        financials: validated.financials,
        forecast: validated.forecast,
        riskChecks: validated.riskChecks,
        missingData: validated.missingData,
        brief,
        scoreVersion: "v4.0",
        fingerprint: validated.fingerprint,
        conceptImageUrl: null,
        sourcingProfile: validated.sourcingProfile,
        evidenceAudit: validated.evidenceAudit,
        status: "pending",
        rejectReason: null,
        reviewedByName: null,
        reviewedAt: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }
  }

  // Sort: ready first, then upcoming, then need_research, then watchlist, then blocked; within group by score DESC
  const rankOrder: Record<string, number> = {
    ready: 0,
    upcoming: 1,
    need_research: 2,
    watchlist: 3,
    approved: 4,
    blocked: 5,
    rejected: 6,
  };
  return results.sort((a, b) => {
    const rDiff = (rankOrder[a.decisionStatus] ?? 9) - (rankOrder[b.decisionStatus] ?? 9);
    if (rDiff !== 0) return rDiff;
    return (b.opportunityScore ?? -1) - (a.opportunityScore ?? -1);
  });
}

export async function generateOnDemandMissionConcept(params: {
  teamId: string;
  missionPrompt: string;
  productStats: Map<string, InternalProductStat>;
  nicheStats: InternalNicheStat[];
}): Promise<{ concept: RndOpportunity; queries: string[] }> {
  const cleaned = params.missionPrompt.trim();
  let parsed: RawDecomposedConcept | null = null;

  try {
    const cfg = resolveModelConfig("NICHE_RESEARCH", {
      model: "gemini-3.5-flash-lite",
      fallbackModel: "gemini-3.1-flash-lite",
    });
    const client = createModelClient(cfg);
    const res = await client.complete({
      messages: [
        {
          role: "user",
          content: `Người dùng yêu cầu AI R&D nghiên cứu nhiệm vụ sau: "${cleaned}".
Hãy chuẩn hóa thành 1 Concept sản phẩm POD (JSON thuần, không markdown):
{
  "title": "Tên concept (tiếng Anh + loại phôi)",
  "subNiche": "Ngách/đối tượng chính",
  "targetProductType": "blanket | bullet tumbler | ornament | stone | mug | t-shirt | stained glass suncatcher | ... (lowercase)",
  "opportunityType": "evergreen | upcoming_event | cross_niche | cross_product | emerging_trend",
  "recipient": "Mom/Dad/Grandpa/Couple/null",
  "occasion": "Tên sự kiện nếu có hoặc null",
  "winningAngle": "Hướng thiết kế & góc bán (tiếng Việt)",
  "quoteIdeas": ["Quote 1", "Quote 2"],
  "artStyle": "Phong cách thiết kế",
  "palette": "Bảng màu",
  "targetAudience": "Đối tượng mua",
  "keywords": ["keyword 1", "keyword 2", "keyword 3"],
  "visualPrompt": "Concept mockup description",
  "productionSpec": "Quy cách sản xuất",
  "ipRiskLevel": "low | medium | high",
  "ipRiskNote": "Lưu ý IP/TM",
  "recommendedAction": "Hành động tiếp theo"
}`,
        },
      ],
      temperature: 0.3,
    });
    const raw = (res.content ?? "").trim().replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }

  const targetPt = normalizeProductType(parsed?.targetProductType || cleaned);
  const subNiche = parsed?.subNiche || cleaned;
  const keywords = parsed?.keywords?.length ? parsed.keywords : [cleaned, `${subNiche} ${targetPt}`];

  const { taxonomy, matchedEvent } = classifyEventTaxonomy(`${cleaned} ${subNiche} ${parsed?.occasion ?? ""}`, new Date());
  const directMarket = await queryDirectMarketForConcept(params.teamId, {
    niche: subNiche,
    targetProductType: targetPt,
    keywords,
  });

  const targetInternal = params.productStats.get(targetPt) ?? null;
  const targetNicheInternal =
    params.nicheStats.find(
      (n) => n.productType === targetPt && subNiche.toLowerCase().includes(n.niche.toLowerCase())
    ) ?? null;

  const validated = validateAndScoreConcept({
    opportunityType: parsed?.opportunityType ?? (matchedEvent ? "upcoming_event" : "cross_niche"),
    bucket: directMarket && targetNicheInternal ? "exploit" : directMarket ? "explore" : "validate",
    niche: subNiche,
    title: parsed?.title || cleaned,
    sourceProductType: null,
    targetProductType: targetPt,
    taxonomy,
    eventName: matchedEvent?.name ?? null,
    eventDate: matchedEvent?.eventDate ?? null,
    directMarket,
    sourceMarket: null,
    targetInternal,
    targetNicheInternal,
    sourceInternal: null,
    ipRiskLevel: parsed?.ipRiskLevel ?? "low",
    ipRiskNote: parsed?.ipRiskNote ?? "Cần kiểm tra Trademark trước khi duyệt sản xuất.",
  });

  const nowIso = new Date().toISOString();
  const concept: RndOpportunity = {
    id: crypto.randomUUID(),
    teamId: params.teamId,
    opportunityType: parsed?.opportunityType ?? (matchedEvent ? "upcoming_event" : "cross_niche"),
    bucket: directMarket && targetNicheInternal ? "exploit" : directMarket ? "explore" : "validate",
    horizon: validated.horizon,
    cardKind: validated.cardKind,
    decisionStatus: validated.decisionStatus,
    title: parsed?.title || cleaned,
    niche: subNiche,
    productType: targetPt,
    targetProductType: targetPt,
    sourceProductType: null,
    eventName: matchedEvent?.name ?? null,
    eventDate: matchedEvent?.eventDate ?? null,
    opportunityScore: validated.opportunityScore,
    marketOpportunityScore: validated.marketOpportunityScore,
    operationalReadinessScore: validated.operationalReadinessScore,
    confidenceScore: validated.confidenceScore,
    winProbability: validated.winProbability,
    expectedProfit: validated.expectedProfit,
    estimatedProfitPerUnit: validated.estimatedProfitPerUnit,
    taxonomy,
    scoreBreakdown: validated.scoreBreakdown,
    evidence: validated.evidence,
    financials: validated.financials,
    forecast: validated.forecast,
    riskChecks: validated.riskChecks,
    missingData: validated.missingData,
    brief: {
      winningAngle: parsed?.winningAngle || `Nghiên cứu theo yêu cầu: "${cleaned}"`,
      quoteIdeas: parsed?.quoteIdeas ?? [],
      artStyle: parsed?.artStyle || "Modern Clean POD",
      palette: parsed?.palette || "Studio Neutral",
      targetAudience: parsed?.targetAudience || `Khách hàng mục tiêu: ${subNiche}`,
      keywords: keywords.map((term) => ({
        term,
        status: directMarket ? "verified" : "unverified",
        source: directMarket ? "Niche Research" : "Mission query",
      })),
      visualPrompt: parsed?.visualPrompt || `Concept visual for ${cleaned}`,
      productionSpec: parsed?.productionSpec || `Phôi ${targetPt}`,
      ipRiskNote: parsed?.ipRiskNote || "Kiểm tra TM trước khi thương mại hóa.",
      recommendedAction: parsed?.recommendedAction || "Chạy Research Queue để thu thập dữ liệu Amazon trực tiếp.",
      isMockVisualOnly: true,
    },
    scoreVersion: "v4.0",
    fingerprint: validated.fingerprint,
    conceptImageUrl: null,
    sourcingProfile: validated.sourcingProfile,
    evidenceAudit: validated.evidenceAudit,
    status: "pending",
    rejectReason: null,
    reviewedByName: null,
    reviewedAt: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  return { concept, queries: keywords };
}

/**
 * On-demand Concept Visual Generator (uses the same CheapKeyAI / OpenAI image model as mockup-generator).
 * Only called when user explicitly clicks "Tạo ảnh Concept".
 */
export async function generateConceptVisualImage(params: {
  title: string;
  targetProductType: string;
  visualPrompt: string;
  artStyle: string;
  quoteIdea?: string;
}): Promise<string> {
  const cheapKey =
    process.env.CHEAPKEYAI_IMAGE_API_KEY?.trim() ||
    process.env.CHEAPKEYAI_API_KEY?.trim();
  const openaiKey = process.env.OPENAI_API_KEY?.trim();

  if (!cheapKey && !openaiKey) {
    throw new Error(
      "Chưa cấu hình CHEAPKEYAI_IMAGE_API_KEY / CHEAPKEYAI_API_KEY hoặc OPENAI_API_KEY để tạo ảnh Concept."
    );
  }

  const prompt = `Clean commercial studio product photography of a Print-on-Demand ${params.targetProductType} featuring "${params.title}". Art style: ${params.artStyle}. ${params.quoteIdea ? `Featured quote text: "${params.quoteIdea}".` : ""} Visual composition: ${params.visualPrompt}. Bright clean neutral studio background, sharp product mockup quality, no watermark.`;

  const attempts: Array<{ apiKey: string; baseURL?: string; model: string }> = [];
  if (cheapKey) {
    const baseURL =
      process.env.CHEAPKEYAI_BASE_URL?.trim().replace(/\/+$/, "") ||
      "https://cheapkeyai.shop/v1";
    const configuredUpstream = process.env.CHEAPKEYAI_UPSTREAM_MODEL?.trim();
    if (configuredUpstream) {
      attempts.push({ apiKey: cheapKey, baseURL, model: configuredUpstream });
    }
    attempts.push({ apiKey: cheapKey, baseURL, model: "gpt-image-2-c" });
    attempts.push({ apiKey: cheapKey, baseURL, model: "gpt-image-2" });
    attempts.push({ apiKey: cheapKey, baseURL, model: "gpt-image-1.5" });
  }
  if (openaiKey) {
    attempts.push({ apiKey: openaiKey, model: "gpt-image-1.5" });
  }

  let lastErr: unknown = null;
  for (const cfg of attempts) {
    try {
      const client = new OpenAI({
        apiKey: cfg.apiKey,
        ...(cfg.baseURL ? { baseURL: cfg.baseURL } : {}),
      });
      const res = await client.images.generate({
        model: cfg.model,
        prompt,
        size: "1024x1024",
        n: 1,
      });
      const first = res.data?.[0];
      if (first?.b64_json) {
        return `data:image/png;base64,${first.b64_json}`;
      }
      if (first?.url) {
        return first.url;
      }
    } catch (err) {
      lastErr = err;
    }
  }

  throw lastErr instanceof Error
    ? lastErr
    : new Error("Không thể tạo ảnh Concept Visual từ các kênh AI mockup.");
}
