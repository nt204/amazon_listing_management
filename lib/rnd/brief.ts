import OpenAI from "openai";
import { createModelClient, resolveModelConfig } from "@/lib/agent-core/model-gateway";
import {
  classifyEventTaxonomy,
  classifyKeywordTier,
  computeMarketWaveMetrics,
  filterRelevantH10Keywords,
  findMatchingPpcTermForConcept,
  inferFulfillmentChannel,
  loadSimilarSkuTrends,
  normalizeProductType,
  queryDirectMarketForConcept,
  resolveEventLifecycle,
  splitDirectAndIndirectMarket,
  validateAndScoreConcept,
  type InternalNicheStat,
  type InternalProductStat,
} from "./engine";
import { researchSearchTermsWithH10 } from "./tools";
import type {
  RndBrief,
  RndLaunchCohort,
  RndMarketEvidenceBlock,
  RndOpportunity,
  RndOpportunityType,
  RndParentCandidate,
  RndStoreProfile,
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
  whyThisBase?: string;
  competitiveAdvantage?: string;
  mustKeep?: string[];
  mustChange?: string[];
  avoid?: string[];
  successCue3s?: string;
  marketAssessment?: {
    demand: string;
    growth: string;
    purchasingPower: string;
    competition: string;
    designTrend: string;
    seasonality: string;
  };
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

function buildStoreDnaPromptBlock(storeProfile?: RndStoreProfile | null): string {
  if (!storeProfile) return "";
  const obs = storeProfile.observedDna;
  const strat = storeProfile.strategicDna;
  const topPts = obs.topProductTypes.slice(0, 3).map((p) => `${p.productType} (${p.strengthScore}/100)`).join(", ");
  return `\nNGỮ CẢNH STORE ĐÍCH (BẮT BUỘC BÁM SÁT):
- Store: ${storeProfile.storeName} (${storeProfile.marketplace}) · Giai đoạn: ${obs.lifecycleStage} · ASP: $${obs.asp ?? "N/A"} · Biên lãi: ${obs.marginPct ?? "N/A"}%
- Định vị chiến lược: ${strat.positioning} · Mục tiêu: ${strat.primaryGoal}
- Thế mạnh phôi hiện tại: ${topPts || "Chưa có"}
- Phôi mục tiêu ưu tiên: ${strat.targetProductTypes.join(", ") || "Linh hoạt"} · Hạn chế: ${strat.excludedProductTypes.join(", ") || "Không"}
- Định hướng quản lý: ${strat.notes || "Phát triển theo định vị " + strat.positioning}
Hãy thiết kế Concept (phôi, tầm giá, góc thắng, phong cách) phù hợp riêng cho Store ${storeProfile.storeName}, KHÔNG làm concept chung chung.\n`;
}

type H10KeywordSeed = {
  term: string;
  searchVolume: number | null;
  searchVolumeTrend?: number | null;
  cpc: number | null;
  keywordSales: number | null;
  competingProducts?: number | null;
  iqScore?: number | null;
};

function summarizeBaseMaterialBreakdown(refAsins: RndParentCandidate["refAsins"]): string {
  if (!refAsins || refAsins.length === 0) return "(Chưa có ASIN để thống kê chất liệu phôi)";
  const byMat = new Map<string, { sales: number; count: number; minReviews: number | null }>();
  for (const a of refAsins) {
    const t = a.title.toLowerCase();
    const mat = t.includes("acrylic") || t.includes("stained glass")
      ? "Acrylic / Stained Glass"
      : t.includes("ceramic")
        ? "Ceramic"
        : t.includes("wood") || t.includes("wooden") || t.includes("mdf")
          ? "Wooden"
          : t.includes("glass")
            ? "Glass"
            : t.includes("bullet tumbler") || t.includes("tumbler")
              ? "Stainless Tumbler"
              : t.includes("stone") || t.includes("pebble")
                ? "Stone"
                : t.includes("blanket")
                  ? "Woven Blanket"
                  : t.includes("crochet")
                    ? "Crochet"
                    : a.productType || "Other";
    const cur = byMat.get(mat) ?? { sales: 0, count: 0, minReviews: null };
    cur.sales += a.monthlySales;
    cur.count += 1;
    if (a.reviews != null) {
      cur.minReviews = cur.minReviews == null ? a.reviews : Math.min(cur.minReviews, a.reviews);
    }
    byMat.set(mat, cur);
  }
  return Array.from(byMat.entries())
    .sort((a, b) => b[1].sales - a[1].sales)
    .map(([mat, s]) => `- ${mat}: ${s.sales.toLocaleString("en-US")} sales/th (${s.count} ASIN${s.minReviews != null ? `, min ${s.minReviews} rv` : ""})`)
    .join("\n");
}

async function aiDecomposeParent(
  parent: RndParentCandidate,
  storeProfile?: RndStoreProfile | null,
  h10Keywords?: H10KeywordSeed[]
): Promise<RawDecomposedConcept[]> {
  try {
    const cfg = resolveModelConfig("NICHE_RESEARCH", {
      model: "gemini-3.5-flash-lite",
      fallbackModel: "gemini-3.1-flash-lite",
    });
    const client = createModelClient(cfg);
    const refTitles = parent.refAsins.slice(0, 8).map((a) => `- ${a.asin}: ${a.title} (${a.monthlySales}/mo, $${a.price ?? "?"}, ${a.reviews ?? "?"} rv)`).join("\n");
    const materialBlock = summarizeBaseMaterialBreakdown(parent.refAsins);
    const h10Block =
      h10Keywords && h10Keywords.length > 0
        ? h10Keywords
          .slice(0, 15)
          .map((k) => {
            const parts = [k.searchVolume != null ? `${k.searchVolume.toLocaleString("en-US")} SV/th` : "N/A"];
            if (k.searchVolumeTrend != null) parts.push(`Trend 30d: ${k.searchVolumeTrend > 0 ? "+" : ""}${k.searchVolumeTrend}%`);
            if (k.competingProducts != null) parts.push(`Cạnh tranh: ${k.competingProducts.toLocaleString("en-US")} SP`);
            if (k.iqScore != null) parts.push(`IQ: ${k.iqScore.toLocaleString("en-US")}`);
            if (k.cpc != null) parts.push(`CPC $${k.cpc}`);
            return `- "${k.term}": ${parts.join(" · ")}`;
          })
          .join("\n")
        : "(Chưa có bảng Search Volume từ H10 — chỉ bám sát tiêu đề đối thủ thực tế)";
    const storeBlock = buildStoreDnaPromptBlock(storeProfile);

    const prompt = `Bạn là Chuyên gia Phân tích Sóng Thị trường R&D (Search-Volume-First) tại NCE GLOBAL.
LUỒNG SUY LUẬN BẮT BUỘC: Data Ngách / New Releases (đa ASIN) → Bảng Search Volume Helium 10 (đa ASIN Cerebro + Magnet) → Chốt PHÔI CỤ THỂ bằng số liệu Phôi → Chốt ART & QUOTE (nếu có).
NGUYÊN TẮC CỐT LÕI — KHÔNG TỰ BỊA Ý TƯỞNG:
- CHỐT PHÔI BẰNG DỮ LIỆU PHÔI (Bảng doanh số từng chất liệu bên dưới + Bảng Search Volume H10). TUYỆT ĐỐI KHÔNG chọn phôi theo cảm tính Design (vd: không được tự suy "ảnh chân dung nên chọn gốm" nếu dữ liệu phôi cho thấy chất liệu khác bán mạnh hơn hoặc có SV cao hơn).
- PHẢI DỰA VÀO BẢNG SEARCH VOLUME HELIUM 10 BÊN DƯỚI ĐỂ CHỌN PHÔI VÀ ART đang có cầu tìm kiếm thật (ưu tiên từ khóa có Search Volume cao; nếu H10 gợi ra phôi khác có SV cao hơn hẳn phôi gốc thì ưu tiên chọn phôi đó).
- KHÔNG tự chế/lai ghép sang sự kiện hay vật liệu không có trong dữ liệu H10 và đối thủ (ví dụ: đối thủ đang bán Christmas thì phân tích đúng sóng Christmas, KHÔNG tự đổi thành Thanksgiving).
- MW07 (Không tự suy diễn Occasion): Thấy Mèo đen + Gothic KHÔNG tự suy thành Halloween; thấy Ornament KHÔNG tự suy thành Christmas trừ khi tiêu đề đối thủ và H10 chứng minh rõ dịp đó. Nếu chưa rõ dịp -> để occasion = null ("Chưa xác minh").
- MW08 (Không tự kết luận tăng trưởng): Review thấp + sales cao chỉ là "tín hiệu đáng chú ý", KHÔNG kết luận "nhu cầu mới đang tăng trưởng mạnh" nếu thiếu lịch sử BSR/NR.
- Bám sát 100% số liệu thị trường, tiêu đề đối thủ thực tế và bảng Search Volume H10 dưới đây.
- QUY TẮC KÊNH FBA vs FBM: FBA là hàng sản xuất sẵn KHÔNG có Custom/Personalized; chỉ được đề xuất Personalized / Custom (nhập tên, ảnh, năm...) khi định hướng làm theo kênh FBM. Nếu phôi/đối thủ bán FBA sẵn, KHÔNG tự ý thêm Personalized/Custom.
- Nếu ngách vi phạm bản quyền nặng hoặc đã quá hạn mùa vụ, trả mảng rỗng [].
- Nếu title tham chiếu chứa tên hãng/thương hiệu (vd: Milwaukee, DeWalt, Disney, NFL, Dr Pepper...) -> đặt ipRiskLevel = "high" và cảnh báo rõ.
- KHÔNG bịa số liệu doanh số hay tồn kho.
- Trả JSON thuần (array of objects, tối đa 1-2 dòng sản phẩm bám sát dữ liệu), không markdown fences.
${storeBlock}
Thống kê doanh số theo Chất liệu / Phôi trong cụm (từ ${parent.refAsins.length} Parent ASIN):
${materialBlock}

Bảng Search Volume Helium 10 (Multi-ASIN Cerebro từ top 3 ASIN + Magnet):
${h10Block}

Dữ liệu Sóng Thị trường thực tế (Niche Research / New Releases):
- Nguồn phát hiện: ${parent.marketSource} (${parent.opportunityType})
- Ngách / Chủ đề: ${parent.niche}
- Phôi gốc tham chiếu: ${parent.sourceProductType} | Phôi gợi ý ban đầu: ${parent.targetProductType}
- Tổng sales/tháng cụm: ${parent.marketTotalSales ?? "Chưa có"} (${parent.parentAsinsCount} Parent ASIN) · Giá trung vị: $${parent.marketMedianPrice ?? "?"} · Review TB: ${parent.marketAvgReviews ?? "?"} · Mẫu mới (<100 rv): ${parent.newWinners} · Hot New Releases: ${parent.nrHits}
- Sự kiện: ${parent.eventName ?? "Evergreen / Quanh năm"} (${parent.eventDate ?? "N/A"})
- Top đối thủ đang bán thực tế trên Amazon:
${refTitles || "(Chưa có ASIN tham chiếu — dữ liệu nội bộ)"}

Schema mỗi phần tử JSON:
{
  "title": "Tên dòng sản phẩm bám sát đúng sóng đối thủ đang bán (tiếng Anh + loại phôi)",
  "subNiche": "Ngách thực tế của cụm đối thủ",
  "targetProductType": "Tên phôi vật lý cụ thể (chất liệu + kiểu dáng/kích thước, vd: '2-Layer Wooden Ornament', '3-inch Ceramic Ornament', 'Stained Glass Acrylic Suncatcher', '20oz Bullet Tumbler', 'Heart Keepsake Stone' — KHÔNG ghi chung chung là 'ornament' hay 'stone')",
  "opportunityType": "${parent.opportunityType}",
  "recipient": "Mom/Dad/Couple/Family/null",
  "occasion": "Christmas/Halloween/Evergreen/null (KHÔNG tự bịa dịp khác)",
  "winningAngle": "Khe hở cạnh tranh & hướng thiết kế rút ra từ các đối thủ thực tế (tiếng Việt)",
  "quoteIdeas": ["Quote/chủ đề thực tế 1", "Quote/chủ đề thực tế 2"],
  "artStyle": "Phong cách thiết kế đang thắng ở cụm đối thủ",
  "palette": "Bảng màu chủ đạo của cụm",
  "targetAudience": "Chân dung người mua thực tế (tiếng Việt)",
  "keywords": ["keyword sát đối thủ 1", "keyword 2", "keyword 3"],
  "visualPrompt": "Mô tả concept bám sát xu hướng thiết kế đang thắng (tiếng Anh)",
  "productionSpec": "Quy cách phôi & lưu ý đóng gói/vận chuyển (tiếng Việt)",
  "ipRiskLevel": "low | medium | high",
  "ipRiskNote": "Đánh giá rủi ro TM/IP (tiếng Việt)",
  "recommendedAction": "Bước tiếp theo (tiếng Việt)",
  "whyThisBase": "Chứng minh cụ thể vì sao chọn PHÔI này dựa vào bảng Search Volume H10 và đối thủ (so với các phôi khác) (tiếng Việt)",
  "competitiveAdvantage": "Lợi thế cạnh tranh rõ ràng so với top seller (tiếng Việt)",
  "mustKeep": ["Yếu tố proven phải giữ từ 3-5 mẫu đối thủ 1", "Yếu tố 2"],
  "mustChange": ["Điểm phải làm khác biệt so với đối thủ 1", "Điểm khác biệt 2"],
  "avoid": ["Yếu tố tuyệt đối tránh copy hoặc vi phạm IP"],
  "successCue3s": "Điểm nhận diện ngay trong 3 giây đầu khi lướt search page",
  "marketAssessment": {
    "demand": "Nhu cầu thị trường: tóm tắt sales/tháng, số Parent ASIN và tín hiệu keyword thực tế",
    "growth": "Xu hướng tăng trưởng: tín hiệu New Releases / mẫu mới đang lên",
    "purchasingPower": "Sức mua & Dải giá: lượt mua/tháng của top ASIN và dải giá",
    "competition": "Mức độ cạnh tranh: review TB và cơ hội cho mẫu mới ít review",
    "designTrend": "Xu hướng thiết kế: các biểu tượng/style đang bán chạy trong top đối thủ",
    "seasonality": "Tính mùa vụ & Mở rộng: thời điểm cao điểm và khả năng kéo dài vòng đời"
  }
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

function filterRefAsinsForConcept(
  refAsins: RndParentCandidate["refAsins"],
  title: string,
  subNiche: string
): RndParentCandidate["refAsins"] {
  if (!refAsins || refAsins.length === 0) return [];
  const stop = new Set(["the", "and", "for", "with", "gift", "gifts", "decor", "ornament", "ornaments", "christmas", "personalized", "custom", "2026", "2027", "keepsake", "style", "printed", "side"]);
  const tokens = `${title} ${subNiche}`
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !stop.has(t));
  if (tokens.length === 0) return refAsins;

  const isMemorialConcept = `${title} ${subNiche}`.toLowerCase().includes("memorial");
  const conceptOccasionMatch = `${title} ${subNiche}`.toLowerCase().match(/\b(christmas|xmas|halloween|thanksgiving|valentine|easter)\b/);
  const conceptOcc = conceptOccasionMatch?.[1] === "xmas" ? "christmas" : conceptOccasionMatch?.[1] ?? null;

  const scored = refAsins
    .map((a) => {
      const low = a.title.toLowerCase();
      if (!isMemorialConcept && (low.includes("memorial") || low.includes("passing") || low.includes("sympathy"))) {
        return { a, hits: 0 };
      }
      if (conceptOcc) {
        const asinOccMatch = low.match(/\b(christmas|xmas|santa|tree ornament|halloween|thanksgiving|valentine|easter)\b/);
        const asinOcc = asinOccMatch?.[1] === "xmas" || asinOccMatch?.[1] === "santa" || asinOccMatch?.[1] === "tree ornament"
          ? "christmas"
          : asinOccMatch?.[1] ?? null;
        if (asinOcc && asinOcc !== conceptOcc) {
          return { a, hits: 0 };
        }
      }
      const hits = tokens.filter((t) => low.includes(t)).length;
      return { a, hits };
    })
    .filter((x) => x.hits >= 1)
    .sort((x, y) => y.hits - x.hits || y.a.monthlySales - x.a.monthlySales);

  return scored.length > 0 ? scored.map((x) => x.a) : refAsins;
}

export async function decomposeAndValidateConcepts(params: {
  teamId: string;
  parents: RndParentCandidate[];
  productStats: Map<string, InternalProductStat>;
  nicheStats: InternalNicheStat[];
  launchCohorts?: Map<string, RndLaunchCohort>;
  existingFingerprints?: Set<string>;
  storeProfile?: RndStoreProfile | null;
}): Promise<RndOpportunity[]> {
  const results: RndOpportunity[] = [];
  const fingerprints = new Set<string>(params.existingFingerprints ?? []);
  const now = new Date();
  const nowIso = now.toISOString();

  // Process top parents: 1x Multi-ASIN H10 Cerebro (top 3 ASINs) FIRST -> AI selects Phôi + Art
  for (const parent of params.parents.slice(0, 12)) {
    const parentTopAsins = parent.refAsins.slice(0, 3).map((a) => a.asin);
    const parentH10Res = await researchSearchTermsWithH10({
      keyword: `${parent.niche} ${parent.targetProductType}`.trim(),
      asins: parentTopAsins,
      limit: 25,
    }).catch(() => ({ source: "none" as const, keywords: [] }));

    const rawConcepts = await aiDecomposeParent(parent, params.storeProfile, parentH10Res.keywords);
    const sourceMarket = buildSourceMarketBlock(parent);

    for (const c of rawConcepts) {
      const targetPt = normalizeProductType(c.targetProductType || parent.targetProductType);
      const sourcePt = normalizeProductType(parent.sourceProductType);
      const oppType: RndOpportunityType = c.opportunityType ?? parent.opportunityType;

      const { taxonomy, matchedEvent } = classifyEventTaxonomy(
        `${c.title} ${c.occasion ?? ""}`,
        now
      );

      // P0: Never output expired one-off event concepts as active recommendations
      if (taxonomy.eventLifecycleStatus === "expired") {
        continue;
      }

      // Full-DB direct market lookup + merge with filtered parent ASINs (never miss matching ASINs in other clusters!)
      const dbDirect = await queryDirectMarketForConcept(params.teamId, {
        niche: `${c.subNiche} ${parent.niche}`,
        targetProductType: c.targetProductType || targetPt,
        keywords: c.keywords,
      });

      const mergedMap = new Map<string, RndParentCandidate["refAsins"][number]>();
      if (sourceMarket?.refAsins) {
        for (const a of filterRefAsinsForConcept(sourceMarket.refAsins, c.title, c.subNiche)) {
          mergedMap.set(a.asin, a);
        }
      }
      if (dbDirect?.refAsins) {
        for (const a of dbDirect.refAsins) {
          const prev = mergedMap.get(a.asin);
          if (!prev || a.monthlySales > prev.monthlySales) mergedMap.set(a.asin, a);
        }
      }
      const combinedRefs = filterRefAsinsForConcept(
        Array.from(mergedMap.values()).sort((a, b) => b.monthlySales - a.monthlySales),
        c.title,
        `${c.subNiche} ${parent.niche}`
      );
      const combinedSales = combinedRefs.reduce((s, a) => s + a.monthlySales, 0);

      const rawMarket: RndMarketEvidenceBlock | null =
        combinedRefs.length > 0
          ? {
            ...(dbDirect ?? sourceMarket!),
            refAsins: combinedRefs,
            refAsinsCount: combinedRefs.length,
            refAsinsTotalSales: combinedSales,
            parentAsinsCount: combinedRefs.length,
            totalMonthlySales: combinedSales,
            note: `Tìm thấy ${combinedRefs.length} Parent ASIN khớp chủ đề "${c.subNiche}" trên toàn kho (${combinedSales.toLocaleString("en-US")} sales/th).`,
          }
          : null;
      const splitMarket = splitDirectAndIndirectMarket(rawMarket, {
        targetProductType: targetPt,
        occasion: matchedEvent?.name ?? c.occasion ?? null,
        title: c.title,
      });
      const directMarket = splitMarket.directMarket;
      const indirectReferenceMarket = splitMarket.referenceMarket ?? sourceMarket;

      const targetInternal = params.productStats.get(targetPt) ?? null;
      const sourceInternal = params.productStats.get(sourcePt) ?? null;
      const targetNicheInternal =
        params.nicheStats.find(
          (n) =>
            n.productType === targetPt &&
            (parent.niche.toLowerCase().includes(n.niche.toLowerCase()) ||
              c.subNiche.toLowerCase().includes(n.niche.toLowerCase()))
        ) ?? null;

      const similarSkus = await loadSimilarSkuTrends(
        params.teamId,
        c.subNiche || parent.niche,
        targetPt,
        params.storeProfile?.storeId ?? null
      );

      const matchedPpcTerm = parent.ppcTerm
        ? { ...parent.ppcTerm, sku: null, clicks: 0 }
        : await findMatchingPpcTermForConcept(
          params.teamId,
          c.subNiche || parent.niche,
          targetPt,
          params.storeProfile?.ppcStoreId ?? null
        );

      // Reuse Cerebro keywords from top ASINs of the cluster; only query Cerebro again if parent had 0 results and concept has new direct ASINs
      const conceptAsins = (directMarket?.refAsins ?? rawMarket?.refAsins ?? []).slice(0, 3).map((a) => a.asin);
      const baseQueryKw = (c.targetProductType || targetPt).replace(/[^a-zA-Z0-9\s]/g, " ").trim().split(/\s+/).slice(-2).join(" ");
      let conceptH10Res = parentH10Res;
      if (conceptH10Res.keywords.length === 0 && conceptAsins.some((a) => !parentTopAsins.includes(a))) {
        conceptH10Res = await researchSearchTermsWithH10({
          keyword: `${c.subNiche || parent.niche} ${targetPt}`.trim(),
          asins: conceptAsins,
          limit: 20,
        }).catch(() => ({ source: "none" as const, keywords: [] }));
      }

      // MW06: Strict H10 relevance filter — keep Base keywords matching baseQueryKw + relevant Niche/Art keywords
      const relevantH10Kws = conceptH10Res.keywords
        .filter((k) => {
          const low = k.term.toLowerCase();
          const tier = classifyKeywordTier(k.term, c.targetProductType || targetPt, c.subNiche || parent.niche);
          if (tier === "base") {
            return baseQueryKw.toLowerCase().split(/\s+/).some((w) => w.length >= 4 && low.includes(w));
          }
          return filterRelevantH10Keywords([k], {
            title: c.title,
            subNiche: c.subNiche || parent.niche,
            targetProductType: c.targetProductType || targetPt,
          }).length > 0;
        })
        .sort((a, b) => (b.searchVolume ?? 0) - (a.searchVolume ?? 0))
        .slice(0, 12);

      const h10Res = {
        source: conceptH10Res.source,
        keywords: relevantH10Kws,
      };

      const hasH10KeywordData = h10Res.keywords.some((k) => (k.searchVolume ?? 0) > 0);
      const h10TopVolume = h10Res.keywords[0]?.searchVolume ?? null;
      const keywordsSv1000Plus = h10Res.keywords.filter((k) => (k.searchVolume ?? 0) >= 1000).length;

      const detectedStream: "high_demand" | "emerging" | "base_wave" | "art_wave" =
        parent.marketSource.includes("Emerging Wave")
          ? "emerging"
          : parent.marketSource.includes("Base Wave")
            ? "base_wave"
            : parent.marketSource.includes("Art Wave")
              ? "art_wave"
              : "high_demand";

      // MW04, MW05, MW12: Separated Base/Direct/Art Sales with unified source ASINs
      const mwMetrics = computeMarketWaveMetrics({
        allParentAsins: parent.refAsins,
        directAsins: directMarket?.refAsins ?? [],
        relatedAsins: rawMarket?.refAsins ?? indirectReferenceMarket?.refAsins ?? [],
        productFamily: targetPt,
        baseProduct: c.targetProductType || targetPt,
        theme: c.subNiche || parent.niche,
        artStyle: c.artStyle || "Standard",
        nrHits: parent.nrHits,
        hasDirectH10Sv: hasH10KeywordData,
        waveStream: detectedStream,
      });
      const finalDirectMarket = directMarket
        ? { ...directMarket, marketWaveMetrics: mwMetrics, totalMonthlySales: mwMetrics.directNicheSales }
        : null;
      const finalIndirectMarket = indirectReferenceMarket
        ? { ...indirectReferenceMarket, marketWaveMetrics: mwMetrics }
        : null;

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
        directMarket: finalDirectMarket,
        sourceMarket: finalIndirectMarket,
        targetInternal,
        targetNicheInternal,
        sourceInternal,
        launchCohort: params.launchCohorts?.get(targetPt) ?? null,
        ppcTerm: matchedPpcTerm,
        similarSkus,
        horizon: parent.horizon,
        cardKind: parent.cardKind,
        ipRiskLevel: c.ipRiskLevel ?? "low",
        ipRiskNote: c.ipRiskNote || "Cần kiểm tra TM cho quote trước khi thương mại hóa.",
        hasH10KeywordData,
        h10TopVolume,
        keywordCount: h10Res.keywords.length > 0 ? h10Res.keywords.length : (c.keywords?.length ?? 3),
        keywordsSv1000Plus,
        winningAngle: c.competitiveAdvantage || c.winningAngle,
        existingFingerprints: fingerprints,
      });

      fingerprints.add(validated.fingerprint);

      const lc = matchedEvent ? resolveEventLifecycle(matchedEvent.eventDate, now) : null;
      const ff = inferFulfillmentChannel(
        c.targetProductType || targetPt,
        lc?.daysUntil ?? null,
        `${c.title} ${c.winningAngle ?? ""} ${c.productionSpec ?? ""}`
      );

      const brief: RndBrief = {
        winningAngle: c.winningAngle,
        whyThisBase:
          c.whyThisBase ||
          (h10TopVolume != null
            ? `Từ khóa H10 đạt ${h10TopVolume.toLocaleString("en-US")} SV/tháng kết hợp tín hiệu đối thủ trên phôi ${c.targetProductType || targetPt}.`
            : `Chọn phôi ${c.targetProductType || targetPt} bám theo nhóm đối thủ đang bán (${parent.marketSource}).`),
        fulfillmentChannel: ff.channel,
        fulfillmentNote: ff.note,
        quoteIdeas: Array.isArray(c.quoteIdeas) ? c.quoteIdeas.slice(0, 4) : [],
        artStyle: c.artStyle || "Minimalist Clean Typography",
        palette: c.palette || "Neutral Studio Palette",
        targetAudience: c.targetAudience || `Khách hàng quan tâm ${parent.niche}`,
        keywords:
          h10Res.keywords.length > 0
            ? h10Res.keywords.map((k) => ({
              term: k.term,
              status: (k.searchVolume ?? 0) > 0 ? ("H10_DATA_AVAILABLE" as const) : ("AI_SUGGESTED" as const),
              source: h10Res.source === "helium10_live" ? "Helium 10 Live" : "Helium 10 Cache",
              tier: classifyKeywordTier(k.term, c.targetProductType || targetPt, c.subNiche || parent.niche),
              searchVolume: k.searchVolume,
              searchVolumeTrend: k.searchVolumeTrend ?? null,
              cpc: k.cpc,
              keywordSales: k.keywordSales,
              competingProducts: k.competingProducts ?? null,
              iqScore: k.iqScore ?? null,
            }))
            : (Array.isArray(c.keywords) ? c.keywords : [`${parent.niche} ${targetPt}`]).map((term) => ({
              term,
              status: "AI_SUGGESTED" as const,
              source: "Gợi ý AI (chưa có H10)",
              tier: classifyKeywordTier(term, c.targetProductType || targetPt, c.subNiche || parent.niche),
            })),
        visualPrompt: c.visualPrompt || `Concept artwork for ${c.title}`,
        productionSpec: c.productionSpec || `Phôi ${targetPt} · 300 DPI`,
        ipRiskNote: c.ipRiskNote || "Kiểm tra TM trước khi thương mại hóa.",
        recommendedAction: c.recommendedAction,
        isMockVisualOnly: true,
        marketAssessment: c.marketAssessment ?? {
          demand: directMarket
            ? `${(directMarket.totalMonthlySales ?? 0).toLocaleString("en-US")} sales/th trên ${directMarket.parentAsinsCount} Parent ASIN.`
            : "Chưa đủ dữ liệu nhu cầu trực tiếp trên phôi đích.",
          growth:
            (directMarket?.nrHits ?? 0) > 0 || (directMarket?.newWinners ?? 0) > 0
              ? `Có ${directMarket?.newWinners ?? 0} mẫu mới (<100 review) đạt >=50 đơn/th và ${directMarket?.nrHits ?? 0} mẫu trong Hot New Releases.`
              : "Chưa ghi nhận tín hiệu bứt phá mới trong 14 ngày qua.",
          purchasingPower: directMarket?.medianPrice
            ? `Giá trung vị $${directMarket.medianPrice} · Trung vị ${directMarket.medianSales ?? "—"} đơn/Parent.`
            : "Chưa có dải giá đối thủ trực tiếp.",
          competition:
            directMarket?.avgReviews != null
              ? `Review trung bình đối thủ: ${directMarket.avgReviews}.`
              : "Chưa có số liệu review đối thủ trực tiếp.",
          designTrend: c.artStyle || "Thiết kế bám sát cụm đối thủ đang bán.",
          seasonality: matchedEvent
            ? `Gắn mùa vụ ${matchedEvent.name} (${matchedEvent.eventDate}).`
            : "Nhu cầu Evergreen quanh năm.",
        },
        originReasoning: {
          signalSource: `${parent.marketSource || "Dữ liệu nội bộ"}: Cụm "${parent.niche}" (${parent.sourceProductType}) — ${parent.rationale}`,
          whyThisIdea: c.winningAngle,
          whyThisStore: params.storeProfile
            ? `Khớp Store ${params.storeProfile.storeName} (${params.storeProfile.strategicDna.positioning}, ASP $${params.storeProfile.observedDna.asp ?? "—"}).`
            : targetInternal
              ? `Phôi ${targetPt} đang có ${targetInternal.skus} SKU nội bộ, lãi trung bình $${targetInternal.avgProfitPerUnit?.toFixed(2) ?? "—"}/đơn.`
              : `Phôi mới tiềm năng (${validated.horizon}) — cần kiểm chứng nguồn cung & báo giá.`,
        },
        designerBrief2026: {
          marketEvidence: directMarket
            ? `${directMarket.parentAsinsCount} Parent ASIN trực tiếp · ${(directMarket.totalMonthlySales ?? 0).toLocaleString("en-US")} sales/th · Giá trung vị $${directMarket.medianPrice ?? "?"}`
            : indirectReferenceMarket
              ? `Tham chiếu gián tiếp: ${(indirectReferenceMarket.totalMonthlySales ?? 0).toLocaleString("en-US")} sales/th (${indirectReferenceMarket.parentAsinsCount} Parent ASIN)`
              : "Chưa có ASIN tham chiếu trực tiếp — cần chụp ảnh đối thủ trước khi design.",
          designDna: `${c.artStyle || "Clean Typography"} · Palette: ${c.palette || "Neutral"}`,
          competitiveAdvantage: c.competitiveAdvantage || c.winningAngle,
          mustKeep: Array.isArray(c.mustKeep) && c.mustKeep.length > 0
            ? c.mustKeep
            : ["Bố cục focal point rõ trên thumbnail", "Tỷ lệ chữ & icon phù hợp phôi " + targetPt],
          mustChange: Array.isArray(c.mustChange) && c.mustChange.length > 0
            ? c.mustChange
            : ["Tạo điểm nhấn khác biệt về thông điệp/góc nhìn so với top đối thủ"],
          avoid: Array.isArray(c.avoid) && c.avoid.length > 0
            ? c.avoid
            : ["Không sao chép nguyên layout/quote/tên thương hiệu của đối thủ"],
          successCue3s: c.successCue3s || `Nhìn vào 3 giây nhận ra ngay chủ đề ${c.subNiche || parent.niche} và lý do tặng quà.`,
        },
      };

      results.push({
        id: crypto.randomUUID(),
        teamId: params.teamId,
        scope: params.storeProfile ? "store" : "company",
        storeId: params.storeProfile?.storeId ?? null,
        storeName: params.storeProfile?.storeName ?? null,
        opportunityType: oppType,
        bucket: parent.bucket,
        horizon: validated.horizon,
        companyHorizon: validated.horizon,
        storeHorizon: validated.horizon,
        cardKind: validated.cardKind,
        decisionStatus: validated.decisionStatus,
        title: c.title,
        niche: c.subNiche || parent.niche,
        productType: targetPt,
        targetProductType: (c.targetProductType || "").trim() || targetPt,
        sourceProductType: sourcePt !== targetPt ? sourcePt : null,
        eventName: matchedEvent?.name ?? null,
        eventDate: matchedEvent?.eventDate ?? null,
        opportunityScore: validated.opportunityScore,
        marketOpportunityScore: validated.marketOpportunityScore,
        conceptQualityScore: validated.opportunityScore,
        storeFitScore: null,
        operationalReadinessScore: validated.operationalReadinessScore,
        confidenceScore: validated.confidenceScore,
        evidenceLevel: params.storeProfile ? "L2_store_cohort" : "L4_group_benchmark",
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
        process2026: validated.process2026,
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
  storeProfile?: RndStoreProfile | null;
}): Promise<{ concept: RndOpportunity; queries: string[] }> {
  const cleaned = params.missionPrompt.trim();
  let parsed: RawDecomposedConcept | null = null;
  const storeBlock = buildStoreDnaPromptBlock(params.storeProfile);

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
${storeBlock}Hãy chuẩn hóa thành 1 Concept sản phẩm POD (JSON thuần, không markdown):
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
    scope: params.storeProfile ? "store" : "company",
    storeId: params.storeProfile?.storeId ?? null,
    storeName: params.storeProfile?.storeName ?? null,
    opportunityType: parsed?.opportunityType ?? (matchedEvent ? "upcoming_event" : "cross_niche"),
    bucket: directMarket && targetNicheInternal ? "exploit" : directMarket ? "explore" : "validate",
    horizon: validated.horizon,
    companyHorizon: validated.horizon,
    storeHorizon: validated.horizon,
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
    conceptQualityScore: validated.opportunityScore,
    storeFitScore: null,
    operationalReadinessScore: validated.operationalReadinessScore,
    confidenceScore: validated.confidenceScore,
    evidenceLevel: params.storeProfile ? "L2_store_cohort" : "L4_group_benchmark",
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
        status: "AI_SUGGESTED" as const,
        source: "Mission query (chưa có H10)",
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
  palette?: string;
  quoteIdea?: string;
  quoteIdeas?: string[];
  productionSpec?: string;
  differentiation?: string;
  competitorTitle?: string;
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

  const quotes = (params.quoteIdeas && params.quoteIdeas.length > 0
    ? params.quoteIdeas
    : params.quoteIdea
      ? [params.quoteIdea]
      : []
  ).filter(Boolean);

  const quoteInstruction =
    quotes.length > 1
      ? `Featured text quotes (if multi-piece set, put a DIFFERENT quote on each piece, never repeat the same phrase): ${quotes.map((q, i) => `(${i + 1}) "${q}"`).join(", ")}.`
      : quotes.length === 1
        ? `Featured quote text: "${quotes[0]}".`
        : "";

  const prompt = [
    `Clean commercial Amazon studio product photography of a Print-on-Demand ${params.targetProductType} for concept "${params.title}".`,
    params.productionSpec ? `Physical form & construction: ${params.productionSpec}.` : "",
    `Art style: ${params.artStyle}.`,
    params.palette ? `Color palette: ${params.palette}.` : "",
    quoteInstruction,
    params.differentiation ? `Key visual differentiation & new design angle: ${params.differentiation}.` : "",
    params.competitorTitle ? `Upgrade and differentiate visually from typical competitor ("${params.competitorTitle}") while keeping clear Amazon main-image readability.` : "",
    `Visual composition: ${params.visualPrompt}.`,
    `Bright clean neutral studio background, sharp commercial product mockup quality, centered focal point, crisp typography, no watermark.`,
  ]
    .filter(Boolean)
    .join(" ");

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
