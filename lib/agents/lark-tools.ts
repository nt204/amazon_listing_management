import "server-only";

import { z } from "zod";
import type { AgentTool } from "@/lib/agent-core/types";
import { executeLarkAgentTool, LARK_AGENT_TOOLS_SCHEMA, SESSION_STATE_TOOLS, type ToolTurnState } from "@/lib/accounting/lark-agent-service";
import { runWithAgentReadOnlyDatabase } from "@/lib/db";
import type { PpcStoreAccessStore } from "@/lib/ppc/store-user-access";

// Tool số liệu của bot Lark (lib/accounting/lark-agent-service.ts) đóng gói cho lõi agent chung.
// Agent Điều phối và agent PPC chia nhau bộ tool này theo tên. Quyền store kiểm trong executeLarkAgentTool.

export interface LarkToolScope {
  /** Store người hỏi được xem trong lượt này. */
  allowedStores: PpcStoreAccessStore[];
  actor: { teamId: string; actorId: string };
  /** Phiên chat Lark: giữ danh sách đánh số + yêu cầu chờ xác nhận giữa các lượt. Không có = không lưu gì. */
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

/** Tool chỉ dùng cho PPC: agent PPC giữ, agent Điều phối không có. */
export const PPC_ONLY_TOOLS = [
  "listNegativeKeywords", "listNegativeCandidates", "requestNegativeKeywordAction",
  "listSaleKwCandidates", "requestLaunchSaleKwAction",
  "listBidRecommendations", "requestBidAction", "reviewBidWithAi",
  "getBidQueueStatus", "getBidOutcomes", "getTargetBidHistory",
];

/** Tool tạo yêu cầu chờ duyệt / gọi AI soát bid: giữ kết nối thường. Mọi tool còn lại chỉ được đọc. */
const NOT_READ_ONLY = new Set(["requestNegativeKeywordAction", "requestLaunchSaleKwAction", "requestBidAction", "reviewBidWithAi"]);

const anyInput = z.record(z.string(), z.unknown());

/**
 * readOnly = bản chỉ đọc (web, hoặc được agent khác hỏi): bỏ tool tạo yêu cầu, không lưu danh sách đánh số.
 * Không readOnly: tool giữ trạng thái phiên phải chạy tuần tự nên khai "propose".
 */
export function larkTools<Scope extends LarkToolScope>(names: (name: string) => boolean, options: { readOnly?: boolean } = {}): AgentTool<Scope>[] {
  return LARK_AGENT_TOOLS_SCHEMA
    .filter((spec) => names(spec.function.name) && !(options.readOnly && NOT_READ_ONLY.has(spec.function.name)))
    .map((spec) => {
      const name = spec.function.name;
      return {
        name,
        label: TOOL_LABELS[name] ?? name,
        description: spec.function.description,
        permission: !options.readOnly && SESSION_STATE_TOOLS.has(name) ? "propose" : "read",
        input: anyInput,
        parameters: spec.function.parameters as Record<string, unknown>,
        async run(input, ctx) {
          const { scope } = ctx;
          const execute = () =>
            executeLarkAgentTool(name, JSON.stringify(input ?? {}), options.readOnly ? undefined : scope.sessionId, scope.turn, scope.allowedStores, scope.actor);
          const output = JSON.parse(await (NOT_READ_ONLY.has(name) ? execute() : runWithAgentReadOnlyDatabase(execute))) as unknown;
          // Lỗi / không có quyền → ghi nhận là bước lỗi trong log (model vẫn nhận nội dung lỗi để trả lời).
          if (output && typeof output === "object" && "error" in output && Object.keys(output).length === 1) {
            throw new Error(String((output as { error: unknown }).error));
          }
          return output;
        },
      } satisfies AgentTool<Scope>;
    });
}
