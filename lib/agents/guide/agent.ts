import "server-only";

import { getDatabaseClient } from "@/lib/db";
import type { AgentContext, AgentDefinition, AgentTool } from "@/lib/agent-core/types";
import type { AgentModule } from "@/lib/agents/types";
import { GUIDE_SCREENS } from "@/lib/agents/guide/screens";
import { GUIDE_SHARED_TOOLS } from "@/lib/agents/guide/shared-tools";
import {
  guideContextSchema,
  type GuideContext,
  type GuideMemory,
  type GuideScope,
  type GuideScreenId,
} from "@/lib/agents/guide/types";
import { extractTourIds, hasTourDecision } from "@/lib/guide/types";

// Agent Hướng dẫn: MỘT agent trả lời "cách dùng" mọi màn của NCE Hub. Không đọc / đổi dữ liệu kinh doanh.
// Mỗi lượt chỉ nạp gói kiến thức của màn người hỏi đang đứng (screens/<id>.ts) → prompt ngắn, model rẻ vẫn chính xác.
// Không rõ màn (câu chung trên Lark) → hỏi lại người dùng đang ở màn nào.
// Model: dùng lại key Gemini của bot Lark (LARK_AGENT_KEY / LARK_AGENT_MODEL), đổi riêng bằng AGENT_PPC_GUIDE_*.

export const GUIDE_AGENT_NAME = "guide";

async function loadUserMemory(teamId: string, userId: string, screen: GuideScreenId): Promise<GuideMemory> {
  const sql = await getDatabaseClient();
  const rows = await sql<{ user_message: string | null; answer: string | null }[]>`
    SELECT user_message, answer FROM agent_runs
    WHERE team_id = ${teamId} AND actor_id = ${userId} AND agent = ${GUIDE_AGENT_NAME}
      AND context->>'screen' = ${screen} AND status = 'done' AND cleared_at IS NULL
    ORDER BY created_at DESC
    LIMIT 15
  `;
  const questions = [...new Set(rows.map((r) => (r.user_message ?? "").replace(/\s+/g, " ").trim().slice(0, 100)).filter(Boolean))].slice(0, 10);
  const tours = [...new Set(rows.flatMap((r) => extractTourIds(r.answer ?? "")))];
  return { questions, tours };
}

function generalPrompt(ctx: AgentContext<GuideScope>) {
  const screens = Object.values(GUIDE_SCREENS)
    .map((s) => `- ${s.title.replace(/^Trợ lý hướng dẫn\s*/, "")}`)
    .join("\n");
  return `Bạn là Trợ lý hướng dẫn sử dụng NCE Hub (công cụ quản lý bán hàng Amazon). Người hỏi: ${ctx.actor.displayName}.
Người dùng hỏi nhưng chưa rõ đang ở màn nào. Các màn có hướng dẫn chi tiết:
${screens}

CÁCH TRẢ LỜI
- Tiếng Việt, xưng "mình", gọi "bạn", 2–6 dòng.
- Nếu câu hỏi có từ khóa rõ ràng về một tính năng (vd: negative, bid, mockup, listing, kế toán, bảng mã, tồn kho, ngách...), hãy gọi search_help_docs để tìm hướng dẫn và trả lời luôn (kèm navigate_to_screen nếu cần mở màn đó), không cần bắt họ hỏi lại.
- Nếu người dùng hỏi tại sao không thấy nút / store / số liệu chưa cập nhật, hãy gọi diagnose_my_access_and_state để kiểm tra quyền và job chạy nền thực tế.
- Chỉ hỏi lại ngắn gọn họ đang ở màn nào khi tìm không ra hoặc câu hỏi quá mơ hồ.
- KHÔNG bịa tên nút, menu, con số kinh doanh.
- Kết thúc bằng 1 dòng riêng: [[tour:none]]`;
}

const screenOf = (ctx: AgentContext<GuideScope>) => (ctx.scope.screen ? GUIDE_SCREENS[ctx.scope.screen] : null);

// Tool của mọi màn gộp lại + bộ tool chẩn đoán / tìm tài liệu / điều hướng dùng chung.
const tools = [
  ...new Map(
    [...GUIDE_SHARED_TOOLS, ...Object.values(GUIDE_SCREENS).flatMap((s) => s.tools ?? [])].map((t) => [t.name, t]),
  ).values(),
];

const definition: AgentDefinition<GuideScope> = {
  name: GUIDE_AGENT_NAME,
  title: "Agent Hướng dẫn",
  envPrefix: "AGENT_PPC_GUIDE",
  defaultModel: "gemini-3.5-flash-lite",
  defaultFallbackModel: "gemini-3.1-flash-lite",
  modelEnvFallback: { apiKey: ["LARK_AGENT_KEY"], baseURL: ["LARK_AGENT_BASE_URL"], model: ["LARK_AGENT_MODEL"] },
  allowedPermissions: ["read"],
  maxSteps: 6,
  temperature: 0.1,
  tools: tools as AgentTool<GuideScope>[],
  verifyAnswer(answer, toolsUsed, ctx) {
    const screen = screenOf(ctx);
    if (screen) return screen.verifyAnswer(answer, toolsUsed);
    if (extractTourIds(answer).length) return "Chưa rõ màn nên không gắn mã hướng dẫn. Viết lại câu trả lời và kết thúc bằng 1 dòng riêng: [[tour:none]]";
    if (!hasTourDecision(answer)) return "Thiếu dòng cuối bắt buộc. Viết lại NGUYÊN câu trả lời và kết thúc bằng 1 dòng riêng: [[tour:none]]";
    return null;
  },
  async instructions(ctx) {
    const screen = screenOf(ctx);
    if (!screen) return generalPrompt(ctx);
    const memory = await loadUserMemory(ctx.actor.teamId, ctx.actor.userId, screen.id).catch(() => ({ questions: [], tours: [] }));
    return `${screen.prompt(ctx, memory)}

TOOL HỖ TRỢ CHẨN ĐOÁN & ĐIỀU HƯỚNG:
- Nếu người dùng hỏi tại sao không thấy nút/tab/store hoặc vì sao dữ liệu chưa cập nhật/job chạy mãi chưa xong: gọi diagnose_my_access_and_state để kiểm tra quyền thực tế và trạng thái job gần đây.
- Nếu câu hỏi liên quan tới màn hình khác: gọi search_help_docs hoặc navigate_to_screen để đưa link mở thẳng màn đó.

NGƯỜI ĐANG HỎI: ${ctx.actor.displayName} (Vai trò: ${ctx.actor.role}).
LƯU Ý NGÔN NGỮ: Giải thích bằng ngôn ngữ người dùng dễ hiểu; tuyệt đối không nhắc tên bảng database, tên cột SQL hay tên biến kỹ thuật.`;
  },
};

export const guideAgent: AgentModule<GuideScope, GuideContext> = {
  definition,
  featureFor: (ctx) => (ctx?.screen ? GUIDE_SCREENS[ctx.screen].feature : null),
  accessNote: "Theo màn: PPC cần quyền PPC, Mockup cần Mockup, Listing cần Listing, Nghiên cứu ngách cần quyền Nghiên cứu ngách, Dashboard kế toán cần Kế toán.",
  historyKey: "screen",
  rateLimitPerMinute: 20,
  contextSchema: guideContextSchema,
  formatContext: (ctx) => (ctx.screen ? GUIDE_SCREENS[ctx.screen].formatContext(ctx) : ""),
  // Không đặt describeContext: tên cuộc chat trong Lịch sử giữ nguyên câu hỏi đầu tiên.
  followUps: (ctx, toolsUsed) => (ctx?.screen ? GUIDE_SCREENS[ctx.screen].followUps(ctx, toolsUsed) : []),
  async createScope(actor, context) {
    return {
      screen: context?.screen ?? null,
      role: actor.role,
      allowedFeatures: actor.allowedFeatures ?? null,
    };
  },
};
