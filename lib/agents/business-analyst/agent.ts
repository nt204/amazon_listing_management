import "server-only";

import type { AgentDefinition, AgentTool } from "@/lib/agent-core/types";
import type { AgentModule } from "@/lib/agents/types";
import type { AccountingRunScope } from "@/lib/agents/accounting-reconciliation/tools";
import { buildLarkAgentSystemPrompt } from "@/lib/accounting/lark-agent-service";
import { setLastBidRecommendations, setLastListedCandidates, setLastSaleKwCandidates } from "@/lib/accounting/lark-conversation-memory";
import { larkTools, PPC_ONLY_TOOLS, type LarkToolScope } from "@/lib/agents/lark-tools";
import { ppcAgent, type PpcAgentScope } from "@/lib/agents/ppc/agent";
import { delegateTool, MAX_DELEGATIONS, type DelegatingScope } from "@/lib/agents/delegate";
import { accountingReconciliationAgent } from "@/lib/agents/accounting-reconciliation/agent";
import { limitAccountingScope } from "@/lib/agents/accounting-reconciliation/store-limit";
import { listActorLarkStores } from "@/lib/ppc/store-user-access";

// Agent Điều phối và phân tích kinh doanh: doanh thu, KPI, tồn kho, nhập hàng bằng tool của mình (lib/agents/lark-tools.ts);
// phần "vì sao" / đối soát giao cho agent Kế toán (ask_accounting), phần quảng cáo giao cho agent PPC (ask_ppc).
// Agent này không ra lệnh PPC: lệnh PPC trên Lark đi thẳng agent PPC (lib/accounting/lark-agent-router.ts).
// Phân quyền: chỉ đọc store được tích "Hỏi đáp" (kiểm trong từng tool).

export interface BusinessAnalystScope extends DelegatingScope, LarkToolScope {
  /** Agent admin đã tắt trên Lark: không được giao việc cho agent đó. */
  disabledAgents?: string[];
}

const PPC_ONLY = new Set(PPC_ONLY_TOOLS);
const tools = larkTools<BusinessAnalystScope>((name) => !PPC_ONLY.has(name));

const askAccounting = delegateTool<BusinessAnalystScope, AccountingRunScope>({
  name: "ask_accounting",
  label: "Hỏi agent Kế toán",
  description:
    "Giao 1 câu hỏi cho agent Kế toán: vì sao Revenue / Profit / chi phí tăng giảm (khoản nào, store / SKU nào gây ra), số tính từ đâu, có thiếu hay sai dữ liệu không, phí thật, đối chiếu KQKD, cả kênh FBA lẫn FBM. " +
    "Chậm và tốn hơn tool thường: KHÔNG dùng để lấy một con số đơn lẻ mà tool khác đã có.",
  agentModule: accountingReconciliationAgent as AgentModule<AccountingRunScope, unknown>,
  narrowScope: (child, parent) => limitAccountingScope(child, parent.allowedStores.map((store) => store.name)),
});

/** Agent điều phối giao việc được khi: chưa tắt bằng env, admin chưa tắt agent đó, người hỏi có quyền kế toán và có store. */
function canAskAccounting(scope: BusinessAnalystScope) {
  return (
    delegationOn() &&
    !scope.disabledAgents?.includes(accountingReconciliationAgent.definition.name) &&
    (scope.requester.allowedFeatures ?? []).includes("accounting") &&
    scope.allowedStores.length > 0
  );
}

const askPpcBase = delegateTool<BusinessAnalystScope, PpcAgentScope>({
  name: "ask_ppc",
  label: "Hỏi agent PPC",
  description:
    "Giao 1 câu hỏi cho agent PPC: việc PPC nên làm trước, đề xuất tăng / giảm bid, target nên tạm dừng, keyword nên phủ định, keyword lên camp Sale KW, kết quả sau khi chỉnh bid. Chỉ xem, không ra lệnh được.",
  agentModule: ppcAgent as AgentModule<PpcAgentScope, unknown>,
  // Phạm vi thật là store được tích "Hỏi đáp" bên dưới, giống khi hỏi thẳng agent PPC trên Lark.
  requireFeature: false,
  withPeriod: false,
  narrowScope: (_child, parent) => ({
    allowedStores: parent.allowedStores,
    actor: parent.actor,
    turn: { skuInsightCalls: 0 },
    mode: "read",
    canSeeProfit: true,
  }),
});

const askPpc: typeof askPpcBase = {
  ...askPpcBase,
  async run(input, ctx) {
    // Câu trả lời gộp không có số thứ tự để duyệt: xóa danh sách cũ để "duyệt số 1" sau đó không trỏ nhầm.
    const { sessionId } = ctx.scope;
    if (sessionId) {
      await Promise.all([setLastBidRecommendations(sessionId, []), setLastListedCandidates(sessionId, []), setLastSaleKwCandidates(sessionId, [])]);
    }
    return askPpcBase.run(input, ctx);
  },
};

const delegationOn = () => (process.env.AGENT_BUSINESS_DELEGATION || "on").trim().toLowerCase() !== "off";

function canAskPpc(scope: BusinessAnalystScope) {
  return delegationOn() && !scope.disabledAgents?.includes(ppcAgent.definition.name) && scope.allowedStores.length > 0;
}

const PPC_PROMPT = `

QUẢNG CÁO (PPC):
- Phần bid, phủ định, search term, camp Sale KW, nên làm gì với ads: gọi ask_ppc, ghi rõ tên store. Câu có thêm mảng khác thì gọi ask_ppc CÙNG LÚC với các tool kia.
- Chép đúng số agent PPC đưa, kèm kỳ dữ liệu của nó. Trình bày bằng gạch đầu dòng, KHÔNG đánh số, KHÔNG mời nhắn "duyệt số 1".
- Bạn không ra lệnh PPC được. Người dùng muốn làm thì mời nhắn riêng một câu, vd "đề xuất bid LIMIMA", để nhận danh sách đánh số rồi duyệt.`;

const NO_PPC_PROMPT = `

QUẢNG CÁO (PPC): hiện không xem được đề xuất bid, phủ định, Sale KW ở đây. Được hỏi thì nói rõ phần này đang tắt và mời xem trên web, không tự đoán.`;

const DELEGATION_PROMPT = `

GIAO VIỆC CHO AGENT KẾ TOÁN (tool ask_accounting):
- Dùng khi câu hỏi cần NGUYÊN NHÂN hoặc ĐỐI SOÁT: "vì sao profit giảm", "khoản nào làm lãi tụt", "số này có sai / thiếu dữ liệu không", "vì sao khác KQKD".
- Câu có "vì sao", "tại sao", "do đâu" về Revenue, Profit, chi phí: LUÔN gọi, kể cả khi đã có bảng so sánh hai kỳ (bảng chỉ cho biết khoản nào đổi, không cho biết SKU nào gây ra, dữ liệu có thiếu không).
- KHÔNG dùng khi chỉ hỏi con số, so sánh hai kỳ, KPI, tồn kho, xếp hạng store, hoặc khi người dùng bảo kiểm tra lại một con số: dùng tool sẵn có.
- Câu hỏi có nhiều mảng: tự lấy phần tồn kho, KPI bằng tool sẵn có, chỉ giao phần kế toán. Gọi các tool này CÙNG LÚC trong một bước.
- Câu giao phải đọc riêng vẫn hiểu: ghi đủ chỉ số, tên store, kênh. Kỳ xem và kỳ so sánh điền vào các trường ngày, đúng bằng kỳ bạn dùng cho tool của mình. Người dùng không nói so với kỳ nào thì so với cùng số ngày của tháng trước, không lấy năm ngoái. Số liệu các tool của bạn là kênh FBA, nên ghi "kênh FBA" trừ khi người dùng hỏi FBM hoặc toàn bộ.
- Tối đa ${MAX_DELEGATIONS} lần giao việc mỗi lượt, tính chung mọi agent. Chưa rõ store thì hỏi lại người dùng trước, không giao.
- Chép đúng số agent Kế toán đưa. Nếu số của nó khác số tool của bạn cho cùng chỉ số, cùng kỳ: nêu cả hai kèm phạm vi (kênh, ngày), không tự chọn hay lấy trung bình.
- Câu trả lời cuối là MỘT câu trả lời ngắn, có kết luận trước rồi mới tới nguyên nhân và việc cần làm. Không kể lại quá trình hỏi agent nào.
- Tool báo lỗi hoặc quá giờ: trả lời phần đã có và nói rõ phần nào chưa kiểm được.`;

const definition: AgentDefinition<BusinessAnalystScope> = {
  name: "business-analyst",
  title: "Agent Điều phối",
  envPrefix: "AGENT_BUSINESS",
  defaultModel: "gemini-3.5-flash-lite",
  // Model chính hay bị nhà cung cấp treo: lần gọi lại dùng model này (giống agent Hướng dẫn).
  defaultFallbackModel: "gemini-3.1-flash-lite",
  modelEnvFallback: { apiKey: ["LARK_AGENT_KEY"], baseURL: ["LARK_AGENT_BASE_URL"], model: ["LARK_AGENT_MODEL"] },
  allowedPermissions: ["read", "propose"],
  // 5 vòng gọi tool + 1 vòng trả lời: chừa chỗ cho lần làm lại khi câu trả lời có số không khớp.
  maxSteps: 6,
  temperature: 0.2,
  // Kết quả tool cũ (danh sách ứng viên, đề xuất bid) có thể dài; bot cũ không cắt.
  maxToolResultChars: 60_000,
  tools: [...tools, askAccounting as AgentTool<BusinessAnalystScope>, askPpc as AgentTool<BusinessAnalystScope>],
  toolsFor: ({ scope }) => definition.tools.filter((tool) =>
    tool.name === askAccounting.name ? canAskAccounting(scope) : tool.name === askPpc.name ? canAskPpc(scope) : true),
  // Giống agent Kế toán: mặc định chặn. AGENT_BUSINESS_GROUNDING=log chỉ ghi lại, off = tắt. Admin đổi ở Cài đặt → AI Agent.
  grounding() {
    const mode = (process.env.AGENT_BUSINESS_GROUNDING || "enforce").trim().toLowerCase();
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
${canAskPpc(ctx.scope) ? PPC_PROMPT : NO_PPC_PROMPT}${canAskAccounting(ctx.scope) ? DELEGATION_PROMPT : ""}`,
};

export const businessAnalystAgent: AgentModule<BusinessAnalystScope> = {
  definition,
  summary: "Số liệu chung, câu nhiều mảng",
  // Quyền thật là store được tích "Hỏi đáp" (kiểm trong từng tool), không theo quyền tính năng.
  feature: "accounting",
  accessNote: "Người được tích “Hỏi đáp” store ở Phân quyền, chỉ thấy store đó",
  channels: ["lark"],
  rateLimitPerMinute: 12,
  dailyTokens: { perUser: 2_000_000, total: 10_000_000 },
  async createScope(actor) {
    return {
      allowedStores: await listActorLarkStores(actor.teamId, actor.userId),
      actor: { teamId: actor.teamId, actorId: actor.userId },
      turn: { skuInsightCalls: 0 },
      requester: actor,
      delegation: { count: 0 },
    };
  },
};
