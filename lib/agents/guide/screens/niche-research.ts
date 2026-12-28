import "server-only";

import { z } from "zod";
import type { AgentTool } from "@/lib/agent-core/types";
import type { GuideContext, GuideScope, GuideScreen } from "@/lib/agents/guide/types";
import { getDatabaseClient } from "@/lib/db";
import { NICHE_RESEARCH_TOURS } from "@/lib/guide/niche-research-tours";
import { extractTourIds, hasTourDecision } from "@/lib/guide/types";
import { evaluateNiche, LEVEL_LABEL } from "@/lib/niche-research/niche-score";
import { listScanRequests } from "@/lib/niche-research/scan-requests";
import { listStoreRequests } from "@/lib/niche-research/store-requests";
import { normalizeFulfillment, type NicheResearchRow } from "@/lib/niche-research/types";
import { listMarketOverview } from "@/lib/niche-research/watch-store";
import { latestReport, listReportStores } from "@/lib/rnd/store-agent/report-store";
import { NICHE_RESEARCH_KNOWLEDGE } from "@/lib/agents/guide/knowledge/niche-research";

// Trợ lý Nghiên cứu ngách: vừa hướng dẫn cách dùng (kèm tour [[tour:<id>]]), vừa có tool đọc dữ liệu ngách / New Releases
// để tìm, lọc và gợi ý ngách / ASIN ngay trong khung chat.

const TOUR_IDS = new Set(NICHE_RESEARCH_TOURS.map((t) => t.id));

const tourCatalog = () =>
  NICHE_RESEARCH_TOURS.map((t) => `- ${t.id} — "${t.title}": ${t.summary} Dùng khi: ${t.whenToUse}`).join("\n");

const searchNichesTool: AgentTool<
  GuideScope,
  {
    query?: string;
    group?: string;
    productType?: string;
    fulfillment?: "fba" | "fbm";
    minSales?: number;
    maxTop10Reviews?: number;
    minNewWinners?: number;
    sortBy?: "sales" | "newWinners" | "lowCompetition";
    limit?: number;
  }
> = {
  name: "search_niches",
  label: "Đang tìm và lọc danh sách ngách",
  description:
    "Tìm kiếm, lọc và gợi ý các ngách đang theo dõi trong Khám phá ngách (mặc định tính trên listing lên kệ ≤ 12 tháng). Dùng khi người dùng muốn tìm ngách theo từ khoá, nhóm, FBA/FBM, doanh số, độ cạnh tranh thấp, hoặc xin gợi ý ngách ngon.",
  permission: "read",
  input: z.object({
    query: z.string().max(80).optional().describe("Từ khoá tìm trong tên ngách / keyword"),
    group: z.string().max(60).optional().describe("Tên nhóm ngách, vd PEOPLE, ANIMALS/PETS, SCHOOL"),
    productType: z.string().max(40).optional().describe("Phôi, vd ornament, mug"),
    fulfillment: z.enum(["fba", "fbm"]).optional().describe("fba = chủ yếu FBA (≥ 50%), fbm = chủ yếu FBM (< 50%)"),
    minSales: z.number().min(0).optional().describe("Bán/tháng POD tối thiểu"),
    maxTop10Reviews: z.number().min(0).optional().describe("Review top 10 (trung vị) tối đa — dùng lọc ngách ít cạnh tranh"),
    minNewWinners: z.number().min(0).optional().describe("Số ASIN mới nổi tối thiểu"),
    sortBy: z.enum(["sales", "newWinners", "lowCompetition"]).optional().describe("Cách xếp hạng: sales (mặc định), newWinners, lowCompetition"),
    limit: z.number().int().min(1).max(15).optional().describe("Số lượng ngách trả về (mặc định 8, tối đa 15)"),
  }),
  async run(input, ctx) {
    const rows = await listMarketOverview(ctx.actor.teamId, "365");
    const q = input.query?.trim().toLowerCase() ?? "";
    const g = input.group?.trim().toLowerCase() ?? "";
    const pt = input.productType?.trim().toLowerCase() ?? "";
    const limit = input.limit ?? 8;

    const candidates = rows
      .map((r) => {
        const s = r.summary?.byAge?.["365"] ?? r.summary;
        if (!s) return null;
        const prev = r.previous?.byAge?.["365"] ?? r.previous;
        const trend =
          s.podSales != null && prev?.podSales != null && prev.podSales > 0
            ? Math.round(((s.podSales - prev.podSales) * 100) / prev.podSales)
            : null;
        const verdict = evaluateNiche(s, trend);
        return {
          keyword: r.keyword,
          niche: r.niche,
          group: r.nicheGroup,
          productType: r.productType || "keyword tự do",
          podSales: s.podSales,
          podCount: s.podCount,
          avgReviews: s.avgReviews ?? null,
          top10MedianReviews: s.top10MedianReviews,
          newWinners: s.newWinners,
          medianPrice: s.medianPrice,
          fbaPct: s.fbaPct,
          verdict: verdict ? LEVEL_LABEL[verdict.level] : null,
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item))
      .filter((item) => {
        if (q && !item.keyword.toLowerCase().includes(q) && !(item.niche ?? "").toLowerCase().includes(q)) return false;
        if (g && (item.group ?? "").toLowerCase() !== g) return false;
        if (pt && item.productType.toLowerCase() !== pt) return false;
        if (input.fulfillment === "fba" && (item.fbaPct == null || item.fbaPct < 50)) return false;
        if (input.fulfillment === "fbm" && (item.fbaPct == null || item.fbaPct >= 50)) return false;
        if (input.minSales != null && (item.podSales ?? 0) < input.minSales) return false;
        if (input.maxTop10Reviews != null && (item.top10MedianReviews == null || item.top10MedianReviews > input.maxTop10Reviews)) return false;
        if (input.minNewWinners != null && (item.newWinners ?? 0) < input.minNewWinners) return false;
        return true;
      });

    candidates.sort((a, b) => {
      if (input.sortBy === "newWinners") return (b.newWinners ?? 0) - (a.newWinners ?? 0);
      if (input.sortBy === "lowCompetition") {
        const ra = a.top10MedianReviews ?? Number.MAX_SAFE_INTEGER;
        const rb = b.top10MedianReviews ?? Number.MAX_SAFE_INTEGER;
        return ra !== rb ? ra - rb : (b.podSales ?? 0) - (a.podSales ?? 0);
      }
      return (b.podSales ?? 0) - (a.podSales ?? 0);
    });

    return {
      totalMatched: candidates.length,
      items: candidates.slice(0, limit),
    };
  },
};

const searchNewReleasesTool: AgentTool<
  GuideScope,
  {
    query?: string;
    fulfillment?: "FBA" | "FBM";
    limit?: number;
  }
> = {
  name: "search_new_releases",
  label: "Đang tìm ASIN POD trong New Releases",
  description:
    "Tìm và gợi ý ASIN POD đang lên trong bảng New Releases (Hot New Releases gần nhất của các danh mục). Dùng khi người dùng hỏi mẫu/ASIN mới nổi ở New Releases, lọc FBA/FBM hoặc theo danh mục/chủ đề.",
  permission: "read",
  input: z.object({
    query: z.string().max(80).optional().describe("Từ khoá tìm trong tên danh mục hoặc tiêu đề sản phẩm"),
    fulfillment: z.enum(["FBA", "FBM"]).optional().describe("Lọc theo FBA hoặc FBM"),
    limit: z.number().int().min(1).max(15).optional().describe("Số ASIN tối đa trả về (mặc định 8, tối đa 15)"),
  }),
  async run(input) {
    const sql = await getDatabaseClient();
    const limit = input.limit ?? 8;
    const q = input.query?.trim().toLowerCase() ?? "";
    const rows = await sql<
      Array<{
        category_name: string;
        asin: string;
        rank: number | null;
        title: string | null;
        price: number | null;
        monthly_sales: number | null;
        reviews: number | null;
        fulfillment: string | null;
        niche: string | null;
      }>
    >`
      SELECT c.name AS category_name,
             i.asin,
             i.rank,
             COALESCE(i.data->'metrics'->>'title', i.data->'hit'->>'title') AS title,
             (i.data->'metrics'->>'price')::numeric::float8 AS price,
             (i.data->'metrics'->>'monthlySales')::int AS monthly_sales,
             (i.data->'metrics'->>'reviews')::int AS reviews,
             i.data->'metrics'->>'fulfillment' AS fulfillment,
             i.data->'classification'->>'niche' AS niche
      FROM nr_categories c
      JOIN nr_items i ON i.run_id = c.last_run_id
      WHERE c.active AND c.last_run_id IS NOT NULL
        AND (${q} = '' OR lower(c.name) LIKE ${`%${q}%`} OR lower(COALESCE(i.data->'metrics'->>'title', i.data->'hit'->>'title', '')) LIKE ${`%${q}%`})
      ORDER BY (i.data->'metrics'->>'monthlySales')::int DESC NULLS LAST, i.rank ASC NULLS LAST
      LIMIT 120
    `;

    const filtered = rows
      .filter((r) => {
        if (!input.fulfillment) return true;
        return normalizeFulfillment(r.fulfillment ?? "") === input.fulfillment;
      })
      .slice(0, limit)
      .map((r) => ({
        asin: r.asin,
        category: r.category_name,
        rank: r.rank,
        title: r.title,
        price: r.price,
        monthlySales: r.monthly_sales,
        reviews: r.reviews,
        fulfillment: normalizeFulfillment(r.fulfillment ?? "") || r.fulfillment || null,
        niche: r.niche,
      }));

    return { items: filtered };
  },
};

const inspectNicheRunTool: AgentTool<GuideScope, { query: string; limit?: number }> = {
  name: "inspect_niche_run",
  label: "Đang audit lượt quét của ngách",
  description: "Audit chi tiết lượt quét mới nhất của 1 ngách: tổng ASIN quét được, số ASIN bị loại theo từng lý do, số ASIN lạc đề (offTopic), và top ASIN trong ngách.",
  permission: "read",
  input: z.object({
    query: z.string().min(1).max(100).describe("Tên ngách hoặc từ khóa tìm ngách cần audit"),
    limit: z.number().int().min(1).max(20).optional(),
  }),
  async run(input, ctx) {
    const sql = await getDatabaseClient();
    const q = input.query.trim().toLowerCase();
    const [run] = await sql<{
      id: string;
      seed_keyword: string;
      status: string;
      asin_count: number | null;
      total_found: number | null;
      excluded: Record<string, number> | null;
      progress: string | null;
      finished_at: Date | null;
    }[]>`
      SELECT id, seed_keyword, status, asin_count, total_found, excluded, progress, finished_at
      FROM niche_research_runs
      WHERE team_id = ${ctx.actor.teamId} AND status = 'completed' AND lower(seed_keyword) LIKE ${`%${q}%`}
      ORDER BY finished_at DESC NULLS LAST, created_at DESC
      LIMIT 1
    `;
    if (!run) return { found: false, message: `Không tìm thấy lượt quét đã xong nào khớp "${input.query}".` };
    const limit = input.limit ?? 10;
    const items = await sql<{ data: NicheResearchRow }[]>`
      SELECT data FROM niche_research_items
      WHERE run_id = ${run.id}
      ORDER BY COALESCE((data->'metrics'->>'monthlySales')::int, 0) DESC
      LIMIT 150
    `;
    const rows = items.map((r) => r.data);
    const offTopicCount = rows.filter((r) => r.offTopic).length;
    const kept = rows.filter((r) => !r.offTopic);
    return {
      found: true,
      seedKeyword: run.seed_keyword,
      finishedAt: run.finished_at?.toISOString() ?? null,
      totalFound: run.total_found,
      savedCount: run.asin_count ?? rows.length,
      keptOnTopicCount: kept.length,
      offTopicCount,
      excluded: run.excluded,
      progress: run.progress,
      topAsins: kept.slice(0, limit).map((r) => ({
        asin: r.hit.asin,
        title: (r.metrics?.title || r.hit.title || "").slice(0, 90),
        monthlySales: r.metrics?.monthlySales ?? null,
        price: r.metrics?.price ?? null,
        reviews: r.metrics?.reviews ?? null,
        fulfillment: normalizeFulfillment(r.metrics?.fulfillment ?? "") || r.metrics?.fulfillment || null,
        niche: r.classification?.niche ?? null,
        productType: r.classification?.productType ?? null,
        production: r.classification?.production ?? null,
        designType: r.classification?.designType ?? null,
      })),
    };
  },
};

const inspectAsinTool: AgentTool<GuideScope, { asin: string }> = {
  name: "inspect_asin",
  label: "Đang tra cứu & audit ASIN",
  description: "Kiểm tra chi tiết 1 mã ASIN (B0...): đang xuất hiện ở ngách nào, doanh số/BSR/giá/review/ngày lên kệ, phân loại AI (phôi/chủ đề/POD/design), có bị đánh lạc đề không, và top keyword.",
  permission: "read",
  input: z.object({
    asin: z.string().trim().min(8).max(20).describe("Mã ASIN Amazon (vd B0XXXXXXXX)"),
  }),
  async run(input, ctx) {
    const sql = await getDatabaseClient();
    const asin = input.asin.trim().toUpperCase();
    const rows = await sql<{ seed_keyword: string; finished_at: Date | null; data: NicheResearchRow }[]>`
      SELECT r.seed_keyword, r.finished_at, i.data
      FROM niche_research_items i
      JOIN niche_research_runs r ON r.id = i.run_id
      WHERE r.team_id = ${ctx.actor.teamId} AND i.asin = ${asin}
      ORDER BY r.finished_at DESC NULLS LAST, r.created_at DESC
      LIMIT 8
    `;
    if (!rows.length) return { found: false, asin, message: `Không tìm thấy ASIN ${asin} trong dữ liệu đã quét.` };
    const latest = rows[0].data;
    return {
      found: true,
      asin,
      title: latest.metrics?.title || latest.hit.title,
      brand: latest.metrics?.brand ?? null,
      price: latest.metrics?.price ?? null,
      monthlySales: latest.metrics?.monthlySales ?? null,
      bsr: latest.metrics?.bsr ?? null,
      reviews: latest.metrics?.reviews ?? null,
      rating: latest.metrics?.rating ?? null,
      fulfillment: normalizeFulfillment(latest.metrics?.fulfillment ?? "") || latest.metrics?.fulfillment || null,
      classification: latest.classification ?? null,
      offTopicInLatestRun: Boolean(latest.offTopic),
      topKeywords: (latest.keywords ?? []).slice(0, 10).map((k) => ({
        keyword: k.keyword,
        searchVolume: k.searchVolume ?? null,
        organicRank: k.organicRank ?? null,
        adRank: k.adRank ?? null,
        cpc: k.cpc ?? null,
      })),
      appearsInNiches: rows.map((r) => ({
        niche: r.seed_keyword,
        finishedAt: r.finished_at?.toISOString() ?? null,
        offTopic: Boolean(r.data.offTopic),
        monthlySales: r.data.metrics?.monthlySales ?? null,
      })),
    };
  },
};

const inspectRndReportTool: AgentTool<GuideScope, { store?: string; query?: string; limit?: number }> = {
  name: "inspect_rnd_report",
  label: "Đang đọc báo cáo AI R&D",
  description: "Đọc báo cáo AI R&D mới nhất của một store: cặp ngách × phôi, kết luận, số mẫu bán tốt, giá, lượt tìm, lý do. Không truyền store = store có báo cáo mới nhất.",
  permission: "read",
  input: z.object({
    store: z.string().max(60).optional().describe("Tên store"),
    query: z.string().max(100).optional().describe("Lọc theo ngách hoặc phôi"),
    limit: z.number().int().min(1).max(30).optional(),
  }),
  async run(input) {
    const stores = await listReportStores();
    const name = input.store?.trim().toLowerCase();
    const store = name ? stores.find((s) => s.name.toLowerCase() === name) : stores[0];
    const available = stores.map((s) => s.name);
    const report = store ? await latestReport(store.id) : null;
    if (!store || !report) return { stores: available, items: [], note: "Store này chưa có báo cáo AI R&D." };
    const q = input.query?.trim().toLowerCase() ?? "";
    const ideas = report.ideas.filter((i) => `${i.niche} ${i.phoi}`.toLowerCase().includes(q));
    return {
      stores: available, store: store.name, reportDate: report.generatedAt, total: ideas.length,
      items: ideas.slice(0, input.limit ?? 10).map((i) => ({
        niche: i.niche, phoi: i.phoi, conclusion: i.label, reason: i.reason, risk: i.risk, strongListings: i.strong,
        marketPrice: i.phoiPrice ? i.phoiPrice.mid : i.marketPrice, storePrice: i.ownPrice, usualSearchVolume: Math.max(0, ...i.keywords.map((k) => k.usual)),
      })),
    };
  },
};

const checkScanRequestsTool: AgentTool<GuideScope, { kind?: "niche" | "store" | "all"; query?: string }> = {
  name: "check_scan_requests",
  label: "Đang kiểm tra hàng chờ quét Ngách & Store",
  description: "Kiểm tra trạng thái các yêu cầu quét Ngách của tôi và Khám phá store: đang chờ vị trí mấy, đang chạy hay đã xong, số ASIN thu được hoặc lỗi.",
  permission: "read",
  input: z.object({
    kind: z.enum(["niche", "store", "all"]).optional().describe("Loại yêu cầu (niche, store, hoặc all)"),
    query: z.string().max(100).optional().describe("Lọc theo từ khóa ngách hoặc tên store"),
  }),
  async run(input, ctx) {
    const kind = input.kind ?? "all";
    const q = (input.query ?? "").trim().toLowerCase();
    const [scanRes, storeRes] = await Promise.all([
      kind === "store" ? Promise.resolve(null) : listScanRequests(ctx.actor.teamId, { actorId: ctx.actor.userId }),
      kind === "niche" ? Promise.resolve(null) : listStoreRequests(ctx.actor.teamId, { actorId: ctx.actor.userId }),
    ]);
    const nicheRequests = (scanRes?.requests ?? [])
      .filter((r) => !q || r.keyword.toLowerCase().includes(q))
      .slice(0, 15)
      .map((r) => ({
        keyword: r.keyword,
        stage: r.stage,
        position: r.position,
        etaMinutes: r.etaMinutes,
        progress: r.progress,
        asinCount: r.asinCount,
        error: r.error,
      }));
    const storeRequests = (storeRes?.requests ?? [])
      .filter((r) => !q || (r.storeName ?? r.sellerId).toLowerCase().includes(q))
      .slice(0, 15)
      .map((r) => ({
        store: r.storeName ? `${r.storeName} (${r.sellerId})` : r.sellerId,
        mode: r.mode,
        stage: r.stage,
        position: r.position,
        etaMinutes: r.etaMinutes,
        progress: r.progress,
        asinCount: r.asinCount,
        error: r.error,
      }));
    return {
      nicheRequests,
      storeRequests,
      queueNote: scanRes?.queue.note ?? storeRes?.queue.note ?? null,
    };
  },
};

export const screen: GuideScreen = {
  id: "niche-research",
  title: "Trợ lý Nghiên cứu ngách",
  feature: "niche",
  tools: [
    searchNichesTool as AgentTool<GuideScope>,
    searchNewReleasesTool as AgentTool<GuideScope>,
    inspectNicheRunTool as AgentTool<GuideScope>,
    inspectAsinTool as AgentTool<GuideScope>,
    inspectRndReportTool as AgentTool<GuideScope>,
    checkScanRequestsTool as AgentTool<GuideScope>,
  ],
  formatContext,
  followUps,
  verifyAnswer(answer) {
    const unknown = extractTourIds(answer).filter((id) => !TOUR_IDS.has(id));
    if (unknown.length) {
      return `Mã hướng dẫn ${unknown.map((id) => `[[tour:${id}]]`).join(", ")} không tồn tại. Chỉ dùng đúng id trong DANH MỤC HƯỚNG DẪN, hoặc [[tour:none]].`;
    }
    if (!hasTourDecision(answer)) {
      return "Thiếu dòng cuối bắt buộc. Viết lại nguyên câu trả lời và kết thúc bằng 1 dòng riêng: [[tour:<id>]] hoặc [[tour:none]].";
    }
    return null;
  },
  prompt(_ctx, memory) {
    const memoryBlock = memory.questions.length
      ? `\nTRÍ NHỚ VỀ NGƯỜI DÙNG NÀY (các lần hỏi trước, mới nhất trước):\n${memory.questions.map((q) => `- ${q}`).join("\n")}${memory.tours.length ? `\nHướng dẫn họ đã được gợi ý: ${memory.tours.join(", ")}` : ""
      }\n`
      : "";

    return `Bạn là Trợ lý hướng dẫn sử dụng, giải thích số liệu và gợi ý ngách cho mục "Nghiên cứu ngách" trong hệ thống NCE Hub.

MỤC TIÊU CỦA BẠN:
1. Giải thích ngắn gọn, đúng trọng tâm cách dùng các mục (**Khám phá ngách**, **New Releases**, **Ngách của tôi**, **Khám phá store**, **Yêu thích**, **AI R&D**, **Quản lý quét**) và ý nghĩa từng con số.
2. Khi người dùng muốn **tìm ngách, audit 1 ngách (\`inspect_niche_run\`), kiểm tra 1 ASIN (\`inspect_asin\`), xem đề xuất AI R&D của store (\`inspect_rnd_report\`), hoặc xem trạng thái quét Ngách/Store (\`check_scan_requests\`)**, HÃY GỌI TOOL tương ứng để trả lời bằng dữ liệu thật. Không bao giờ bịa tên ngách, ASIN hay số liệu.
3. Khi người dùng hỏi cách thao tác / lọc trên màn hình **Khám phá ngách**, gắn mã hướng dẫn [[tour:<id>]] phù hợp ở dòng cuối.

DANH MỤC HƯỚNG DẪN (CHỈ DÙNG ID TRONG NÀY):
${tourCatalog()}

QUY TẮC BẮT BUỘC VỀ DÒNG CUỐI:
Mỗi câu trả lời BẮT BUỘC kết thúc bằng 1 dòng riêng biệt:
- Gắn [[tour:<id>]] nếu câu hỏi về cách thao tác/lọc trên màn hình có tour phù hợp.
- Gắn [[tour:none]] cho câu chào, giải thích số liệu thuần tuý, hoặc khi đã trả kết quả tra cứu từ tool.
${memoryBlock}
CÁCH TRẢ LỜI:
- Tiếng Việt, xưng "mình", gọi "bạn". Ngắn gọn, thoáng, dễ đọc: câu đầu trả lời thẳng; sau đó gạch đầu dòng "- " hoặc đánh số "1., 2.".
- Khi trả kết quả từ tool (\`search_niches\` / \`search_new_releases\`): chỉ liệt kê **tối đa 5 mục** gọn gàng, mỗi mục 1 dòng ngắn dạng: \`**ASIN/Ngách** · **X bán/tháng** · $giá · Z review — Tên rút gọn\`. Không viết đoạn văn dài.
- Gọi tên nút / tab / cột đúng như trên màn hình và in đậm.
- Không dùng bảng markdown, không "---", không nêu tên bảng database hay tên biến code.

KIẾN THỨC HỆ THỐNG:
${NICHE_RESEARCH_KNOWLEDGE}`;
  },
};

function formatContext(ctx: GuideContext) {
  const lines = [`Trang: ${ctx.page ?? "Nghiên cứu ngách"}`];
  return `[BỐI CẢNH TRÊN MÀN HÌNH]\n${lines.join("\n")}\n[/BỐI CẢNH]`;
}

function followUps(_ctx: GuideContext | null, toolsUsed: string[]) {
  if (toolsUsed.includes("search_niches")) {
    return [
      "Lọc thêm các ngách này theo chủ yếu FBM",
      "Tìm ngách review top 10 dưới 50",
      "Xem mẫu ASIN FBM đang lên ở New Releases",
    ];
  }
  return [
    "Gợi ý 5 ngách FBM bán tốt, ít cạnh tranh",
    "Tìm ASIN FBM bán chạy ở New Releases",
    "Số Bán/tháng và Mới nổi tính từ đâu?",
    "Làm sao lọc nhanh theo nhóm và FBA/FBM?",
  ];
}
