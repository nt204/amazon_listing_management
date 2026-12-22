import "server-only";

import { z } from "zod";
import type { AgentDefinition, AgentTool } from "@/lib/agent-core/types";
import type { AgentModule } from "@/lib/agents/types";
import {
  buildLarkAgentSystemPrompt,
  executeLarkAgentTool,
  LARK_AGENT_TOOLS_SCHEMA,
  SESSION_STATE_TOOLS,
  type ToolTurnState,
} from "@/lib/accounting/lark-agent-service";
import { runWithAgentReadOnlyDatabase } from "@/lib/db";
import { listActorLarkStores, type PpcStoreAccessStore } from "@/lib/ppc/store-user-access";

// Agent Phân tích kinh doanh (bản 1): chạy 26 tool + lời dặn của bot Lark cũ trên lõi agent chung.
// Được: log từng lượt (agent_runs), xem trên Cài đặt → AI Agent, đổi model bằng AGENT_BUSINESS_*, bật / tắt từng người.
// Phân quyền giữ nguyên bot cũ: executeLarkAgentTool chỉ cho đọc / thao tác store được tích "Hỏi đáp".
// Thao tác PPC (bid / negative / Sale KW) chỉ TẠO yêu cầu chờ; người hỏi bấm Xác nhận trên thẻ Lark mới chạy.

export interface BusinessAnalystScope {
  /** Store được tích "Hỏi đáp" (ppc_store_user_access.can_ask_lark). */
  allowedStores: PpcStoreAccessStore[];
  actor: { teamId: string; actorId: string };
  /** Phiên chat Lark: giữ danh sách ứng viên + yêu cầu chờ xác nhận giữa các lượt. */
  sessionId?: string;
  turn: ToolTurnState;
}

const TOOL_LABELS: Record<string, string> = {
  getBusinessReview: "Rà soát kinh doanh",
  getAllStores: "Xem danh sách store",
  getDailyMetricsSummary: "Tra doanh thu / lãi theo ngày",
  getOrderBreakdown: "Tách đơn hàng",
  getReturnBreakdown: "Tách hoàn hàng",
  comparePerformancePeriods: "So sánh hai kỳ",
  getInboundShipments: "Xem hàng đang về",
  listNegativeKeywords: "Xem keyword đã phủ định",
  listNegativeCandidates: "Tìm keyword nên phủ định",
  requestNegativeKeywordAction: "Tạo yêu cầu phủ định (chờ xác nhận)",
  listSaleKwCandidates: "Tìm keyword lên camp Sale KW",
  requestLaunchSaleKwAction: "Tạo yêu cầu lên camp Sale KW (chờ xác nhận)",
  listBidRecommendations: "Xem đề xuất bid",
  requestBidAction: "Tạo yêu cầu đổi bid (chờ xác nhận)",
  reviewBidWithAi: "AI soát đề xuất bid",
  getBidQueueStatus: "Xem hàng đợi bid",
  getBidOutcomes: "Xem kết quả đổi bid",
  getSkuInsight: "Phân tích SKU",
  getSkuWatchlist: "SKU cần theo dõi",
  getTargetBidHistory: "Lịch sử bid target",
  getKpiProgress: "Tiến độ KPI",
  getInventoryStatus: "Xem tồn kho",
  getOverstockRanking: "Xếp hạng tồn dư",
  getSkuProfit: "Lãi từng SKU",
  getRestockPlan: "Gợi ý nhập hàng",
  getListingJobsStatus: "Trạng thái việc listing / mockup",
};

/** Tool tạo yêu cầu chờ duyệt / gọi AI soát bid: giữ kết nối thường. Mọi tool còn lại chỉ được đọc. */
const NOT_READ_ONLY = new Set(["requestNegativeKeywordAction", "requestLaunchSaleKwAction", "requestBidAction", "reviewBidWithAi"]);

const anyInput = z.record(z.string(), z.unknown());

const tools: AgentTool<BusinessAnalystScope>[] = LARK_AGENT_TOOLS_SCHEMA.map((spec) => {
  const name = spec.function.name;
  return {
    name,
    label: TOOL_LABELS[name] ?? name,
    description: spec.function.description,
    // Tool giữ trạng thái phiên (danh sách ứng viên → yêu cầu chờ) phải chạy tuần tự: khai "propose".
    permission: SESSION_STATE_TOOLS.has(name) ? "propose" : "read",
    input: anyInput,
    parameters: spec.function.parameters as Record<string, unknown>,
    async run(input, ctx) {
      const execute = () =>
        executeLarkAgentTool(
          name,
          JSON.stringify(input ?? {}),
          ctx.scope.sessionId,
          ctx.scope.turn,
          ctx.scope.allowedStores,
          ctx.scope.actor,
        );
      const raw = await (NOT_READ_ONLY.has(name) ? execute() : runWithAgentReadOnlyDatabase(execute));
      const output = JSON.parse(raw) as unknown;
      // Lỗi / không có quyền → ghi nhận là bước lỗi trong log (model vẫn nhận nội dung lỗi để trả lời).
      if (output && typeof output === "object" && "error" in output && Object.keys(output).length === 1) {
        throw new Error(String((output as { error: unknown }).error));
      }
      return output;
    },
  } satisfies AgentTool<BusinessAnalystScope>;
});

const definition: AgentDefinition<BusinessAnalystScope> = {
  name: "business-analyst",
  title: "Agent Phân tích kinh doanh",
  envPrefix: "AGENT_BUSINESS",
  defaultModel: "gemini-3.5-flash-lite",
  modelEnvFallback: { apiKey: ["LARK_AGENT_KEY"], baseURL: ["LARK_AGENT_BASE_URL"], model: ["LARK_AGENT_MODEL"] },
  allowedPermissions: ["read", "propose"],
  // 5 vòng gọi tool + 1 vòng trả lời: chừa chỗ cho lần làm lại khi câu trả lời có số không khớp.
  maxSteps: 6,
  temperature: 0.2,
  // Kết quả tool cũ (danh sách ứng viên, đề xuất bid) có thể dài; bot cũ không cắt.
  maxToolResultChars: 60_000,
  tools,
  // Mặc định chỉ ghi lại số không khớp để đo báo nhầm; đặt AGENT_BUSINESS_GROUNDING=enforce để chặn thật (off = tắt).
  grounding() {
    const mode = (process.env.AGENT_BUSINESS_GROUNDING || "log").trim().toLowerCase();
    return mode === "enforce" || mode === "log" ? mode : null;
  },
  // Có số tiền / % mà lượt này chưa gọi tool nào → lấy từ lịch sử hoặc bịa: luôn bắt tra lại.
  verifyAnswer(answer, toolsUsed) {
    if (toolsUsed.length || !/\$\s?-?\d|-?\d[\d.,]*\s?%/.test(answer)) return null;
    return "Câu trả lời có số liệu nhưng lượt này chưa gọi tool nào. Số phải lấy từ tool trong CHÍNH lượt này, không lấy từ lịch sử hay ví dụ trong lời dặn. Hãy gọi tool phù hợp rồi trả lời lại.";
  },
  instructions: async (ctx) =>
    `${await buildLarkAgentSystemPrompt(ctx.scope.allowedStores)}

LƯU Ý BỔ SUNG:
- Trả lời bằng ngôn ngữ kinh doanh/kế toán tự nhiên, xưng hô nhất quán ("mình" - "bạn" hoặc "em" - "anh/chị", không đổi giữa chừng); tuyệt đối không nhắc tên bảng database, tên cột SQL hay tên trường kỹ thuật trong JSON.
- Nếu người dùng hỏi ngắn gọn, viết tắt hoặc gõ gần đúng tên store (vd "t12", "ln", "malfirt"): tự đối chiếu với danh sách store được phép; nếu không khớp store nào thì báo rõ không tìm thấy store đó trong phạm vi được xem, không tự đoán bừa.
- Nếu yêu cầu chỉnh bid/phủ định trả về 0 đề xuất phù hợp: không dừng ở câu "không có", hãy kiểm tra thêm chỉ số/watchlist liên quan hoặc gợi ý bước kiểm tra tiếp theo cụ thể.`,
};

export const businessAnalystAgent: AgentModule<BusinessAnalystScope> = {
  definition,
  // Quyền thật là store được tích "Hỏi đáp" (kiểm trong từng tool), không theo quyền tính năng.
  feature: "accounting",
  accessNote: "Store được tích “Hỏi đáp” trong bảng Phân quyền Store (giống bot cũ), không xét quyền tính năng.",
  channels: ["lark"],
  rateLimitPerMinute: 12,
  dailyTokens: { perUser: 2_000_000, total: 10_000_000 },
  async createScope(actor) {
    return {
      allowedStores: await listActorLarkStores(actor.teamId, actor.userId),
      actor: { teamId: actor.teamId, actorId: actor.userId },
      turn: { skuInsightCalls: 0 },
    };
  },
};
