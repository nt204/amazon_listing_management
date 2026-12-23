import "server-only";

import { z } from "zod";
import type { AgentDefinition, AgentTool } from "@/lib/agent-core/types";
import type { AgentModule } from "@/lib/agents/types";
import { larkTools, PPC_ONLY_TOOLS, type LarkToolScope } from "@/lib/agents/lark-tools";
import { getLatestAvailableAccountingDate } from "@/lib/accounting/lark-agent-tools";
import { runWithAgentReadOnlyDatabase } from "@/lib/db";
import { getPpcPriorities } from "@/lib/ppc/agent-priorities";
import { AGENT_MAX_SALE_KW_BID, AGENT_MAX_SALE_KW_BUDGET } from "@/lib/ppc/bid-limit";
import { listPpcStores } from "@/lib/ppc/repository";

// Agent PPC: đề xuất bid, phủ định, Sale KW, kết quả sau khi chỉnh, việc nên làm trước.
//   - Lark (mode "lark"): đủ tool, tạo được yêu cầu chờ; người hỏi bấm Xác nhận trên thẻ mới chạy.
//   - Web và khi agent Điều phối hỏi (mode "read"): chỉ đọc, không có tool tạo yêu cầu, không lưu số thứ tự.
// Quyền thao tác (checkPpcActionAccess), trần bid 20% và trần Sale KW nằm trong tool, không dựa vào lời dặn.

export interface PpcAgentScope extends LarkToolScope {
  mode: "lark" | "read";
  /** Được xem doanh thu / lãi của SKU (tool đọc bảng kế toán). */
  canSeeProfit: boolean;
}

/** Tool PPC dùng thêm số kế toán của SKU. */
const PROFIT_TOOLS = new Set(["getSkuInsight", "getSkuWatchlist", "getSkuProfit"]);
const PPC_TOOLS = new Set([...PPC_ONLY_TOOLS, ...PROFIT_TOOLS, "getAllStores"]);

const priorities: AgentTool<PpcAgentScope, { storeQuery: string }> = {
  name: "getPpcPriorities",
  label: "Xếp việc PPC nên làm trước",
  description:
    "Việc PPC nên làm của MỘT store, xếp theo số tiền liên quan: tạm dừng target, giảm bid, tăng bid, lên camp Sale KW, phủ định. Dùng cho câu chung: 'nên làm gì với PPC', 'ưu tiên gì', 'PPC store này thế nào'.",
  permission: "read",
  input: z.object({ storeQuery: z.string().trim().min(1).describe("Tên store") }),
  async run(input, ctx) {
    const wanted = input.storeQuery.toLowerCase();
    const store = ctx.scope.allowedStores.find((item) => item.id === input.storeQuery || item.name.toLowerCase() === wanted);
    if (!store) throw new Error(`Không có store "${input.storeQuery}" trong các store được xem: ${ctx.scope.allowedStores.map((item) => item.name).join(", ")}.`);
    return runWithAgentReadOnlyDatabase(() => getPpcPriorities(store));
  },
};

const isPpcTool = (name: string) => PPC_TOOLS.has(name);
const larkSet = [...larkTools<PpcAgentScope>(isPpcTool), priorities as AgentTool<PpcAgentScope>];
const readSet = [...larkTools<PpcAgentScope>(isPpcTool, { readOnly: true }), priorities as AgentTool<PpcAgentScope>];

const LARK_ACTION_PROMPT = `
RA LỆNH (chỉ TẠO yêu cầu chờ, chưa chạy gì):
- "duyệt số 1, 2", "duyệt tất cả", "số 3 đặt bid 0.65", "duyệt số 2 dùng bid AI" → requestBidAction. Bid mỗi lần đổi tối đa 20%.
- "phủ định số 1, 2" hoặc nêu tên keyword → requestNegativeKeywordAction.
- "lên camp số 1, 2" → requestLaunchSaleKwAction. Tối đa $${AGENT_MAX_SALE_KW_BUDGET}/ngày mỗi camp, bid tối đa $${AGENT_MAX_SALE_KW_BID}; muốn cao hơn thì lên camp trên web.
- Số thứ tự thuộc danh sách vừa hiện gần nhất. Tin nhắn chỉ có "số 2", không có động từ: KHÔNG gọi tool nào, hỏi lại một câu "Bạn muốn duyệt, xem lịch sử hay AI review số 2?".
- "AI review số 2" → reviewBidWithAi, mỗi lần 1 số. Không tự viết kết quả review nếu chưa gọi tool trong lượt này.
- Sau khi tool tạo yêu cầu: ghi store, từng dòng thay đổi, số tiền, các dòng bị bỏ qua hoặc bị hạ về mức tối đa. Nhắc bấm nút Xác nhận hoặc nhắn "Xác nhận", "Hủy" để bỏ. Nút do hệ thống gắn, không tự vẽ nút.
- TUYỆT ĐỐI KHÔNG nói đã đổi bid / đã phủ định / đã lên camp. Tool báo lỗi hoặc không đủ quyền: nói đúng lý do đó.
- Hết danh sách đánh số có hiệu lực (15 phút) thì mời xem lại danh sách.`;

const READ_ONLY_PROMPT = `
CHỈ XEM: ở đây không tạo được yêu cầu đổi bid, phủ định hay lên camp. Người dùng yêu cầu làm thì nói rõ là chưa làm gì, và chỉ chỗ làm trên web: màn PPC, tab Đề xuất & Auto Bid (bid, tạm dừng), Negative Keyword (phủ định), Lên Camp Sale KW. Không bảo nhắn "duyệt số 1", không bảo bấm Xác nhận.`;

const definition: AgentDefinition<PpcAgentScope> = {
  name: "ppc",
  title: "Agent PPC",
  envPrefix: "AGENT_PPC",
  defaultModel: "gemini-3.5-flash-lite",
  defaultFallbackModel: "gemini-3.1-flash-lite",
  modelEnvFallback: { apiKey: ["LARK_AGENT_KEY"], baseURL: ["LARK_AGENT_BASE_URL"], model: ["LARK_AGENT_MODEL"] },
  allowedPermissions: ["read", "propose"],
  maxSteps: 6,
  temperature: 0.2,
  maxToolResultChars: 60_000,
  tools: larkSet,
  toolsFor: ({ scope }) => (scope.mode === "lark" ? larkSet : readSet).filter((tool) => scope.canSeeProfit || !PROFIT_TOOLS.has(tool.name)),
  grounding() {
    const mode = (process.env.AGENT_PPC_GROUNDING || "enforce").trim().toLowerCase();
    return mode === "enforce" || mode === "log" ? mode : null;
  },
  verifyAnswer(answer, toolsUsed) {
    if (toolsUsed.length || !/\$\s?-?\d|-?\d[\d.,]*\s?%/.test(answer)) return null;
    return "Câu trả lời có số liệu nhưng lượt này chưa gọi tool nào. Số phải lấy từ tool trong CHÍNH lượt này. Hãy gọi tool phù hợp rồi trả lời lại.";
  },
  async instructions({ scope }) {
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" });
    return `Bạn là Agent PPC của NCE Hub, giúp team chạy quảng cáo Amazon: đề xuất bid, phủ định keyword, lên camp Sale KW, xem kết quả sau khi chỉnh. Tự xưng "mình", gọi người dùng là "bạn". Không nhắc tên model, tên tool, tên bảng hay tên trường dữ liệu.
Hôm nay ${today}. Dữ liệu kế toán theo SKU mới nhất: ${await getLatestAvailableAccountingDate()}.
Store được xem: ${scope.allowedStores.map((store) => store.name).join(", ") || "chưa có store nào"}.

STORE: câu hỏi hoặc các lượt gần đây đã nêu store thì dùng store đó. Chưa rõ thì hỏi lại đúng một câu, không tự chọn, không gộp mọi store. Store ngoài danh sách: nói không có trong phạm vi được xem. Gõ gần đúng tên thì tự khớp.

CHỌN TOOL:
- "nên làm gì với PPC", "ưu tiên gì", "PPC LIMIMA thế nào" → getPpcPriorities.
- "đề xuất bid", "cần tăng / giảm bid", "target nào nên tạm dừng" → listBidRecommendations (lọc type khi người dùng nói rõ).
- "keyword nào nên phủ định", "search term đốt tiền" → listNegativeCandidates. "đã phủ định những gì" → listNegativeKeywords.
- "keyword nào ra đơn", "lên được camp Sale KW" → listSaleKwCandidates.
- "upload xong chưa", "hàng đợi bid" → getBidQueueStatus.
- "chỉnh bid có hiệu quả không" → getBidOutcomes. Target / camp / SKU tốt hoặc xấu nhất sau khi chỉnh → groupBy TARGET / CAMPAIGN / SKU, rank BEST / WORST.
- "keyword X đã chỉnh bid mấy lần" → getTargetBidHistory.${scope.canSeeProfit ? `
- "SKU X thế nào" (một SKU) → getSkuInsight. "SKU nào lỗ, tiềm năng, đang giảm" (nhiều SKU) → getSkuWatchlist một lần. Lãi lỗ SKU theo khoảng ngày → getSkuProfit.` : `
- Doanh thu, lãi của SKU: tài khoản này chưa có quyền xem, nói rõ như vậy.`}
- Không có đề xuất phù hợp: nói rõ, rồi gợi ý một bước xem tiếp cụ thể.
${scope.mode === "lark" ? LARK_ACTION_PROMPT : READ_ONLY_PROMPT}

CÁCH TRẢ LỜI:
- Trả lời trước, giải thích sau. Ngắn, đúng câu được hỏi.
- Mọi con số lấy từ tool trong lượt này, giữ nguyên, kèm kỳ dữ liệu tool nêu (đề xuất bid và Sale KW: 30 ngày). Không tự cộng, trừ, ước lượng số tiền tiết kiệm.
- Danh sách: đánh số đúng STT của tool, mỗi mục 2 đến 3 dòng, theo "instructions" của tool. Không dùng bảng ngang, không dùng dấu backtick, không in nghiêng (không bọc câu trong dấu *).
- Tool không có dữ liệu thì nói không có dữ liệu. Không khẳng định nguyên nhân khi tool chỉ cho thấy số.
- Giữ nguyên tên Search Term, SKU, Campaign, ACOS, Clicks, Orders. Số viết một kiểu: $1,234.56 và 9,681 (phẩy ngăn hàng nghìn, chấm trước số lẻ).`;
  },
};

const contextSchema = z.object({ page: z.string().max(120).optional(), store: z.string().max(120).optional() });
export type PpcAgentContext = z.infer<typeof contextSchema>;
const viewedStore = (context: PpcAgentContext) => (context.store && context.store !== "ALL" ? context.store : null);

export const ppcAgent: AgentModule<PpcAgentScope, PpcAgentContext> = {
  definition,
  summary: "Bid, phủ định, Sale KW, kết quả sau khi chỉnh",
  feature: "ppc",
  accessNote: "Web: người có quyền PPC, chỉ xem. Lark: store được tích “Hỏi đáp”; ra lệnh cần quyền sửa, quyền PPC và phụ trách store",
  rateLimitPerMinute: 12,
  dailyTokens: { perUser: 2_000_000, total: 10_000_000 },
  contextSchema,
  formatContext: (context) => (viewedStore(context) ? `[Màn hình đang mở store ${viewedStore(context)}. Câu hỏi không nêu store thì hiểu là store này.]` : ""),
  describeContext: (context) => viewedStore(context),
  /** Mặc định chỉ xem, cùng các store màn PPC đang cho người có quyền PPC xem. Bot Lark tự dựng phạm vi riêng (lark-agent-router). */
  async createScope(actor) {
    const stores = await listPpcStores({ teamId: actor.teamId, actorId: actor.userId });
    return {
      allowedStores: stores.map(({ id, name }) => ({ id, name })),
      actor: { teamId: actor.teamId, actorId: actor.userId },
      turn: { skuInsightCalls: 0 },
      mode: "read",
      canSeeProfit: (actor.allowedFeatures ?? []).includes("accounting"),
    };
  },
};
