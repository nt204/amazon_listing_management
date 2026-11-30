import "server-only";

import { z } from "zod";
import { getDatabaseClient } from "@/lib/db";
import type { AgentDefinition } from "@/lib/agent-core/types";
import type { AgentModule } from "@/lib/agents/types";
import { ACC_DASHBOARD_TOURS } from "@/lib/guide/acc-dashboard-tours";
import { extractTourIds, hasTourDecision } from "@/lib/guide/types";
import { ACC_DASHBOARD_KNOWLEDGE } from "@/lib/agents/acc-dashboard-guide/knowledge";

// Trợ lý hướng dẫn sử dụng màn hình Dashboard Kế toán (Overview P&L đa Store).
// Không sửa đổi dữ liệu: chỉ trả lời cách dùng + logic, gắn kịch bản [[tour:<id>]] để giao diện làm mẫu trên màn hình.

const AGENT_NAME = "acc-dashboard-guide";
const TOUR_IDS = new Set(ACC_DASHBOARD_TOURS.map((t) => t.id));

type GuideScope = Record<string, never>;

/** Trí nhớ theo tài khoản: các câu người này đã hỏi + hướng dẫn đã được gợi ý. */
async function loadUserMemory(teamId: string, userId: string) {
  const sql = await getDatabaseClient();
  const rows = await sql<{ user_message: string | null; answer: string | null }[]>`
    SELECT user_message, answer FROM agent_runs
    WHERE team_id = ${teamId} AND actor_id = ${userId} AND agent = ${AGENT_NAME} AND status = 'done' AND cleared_at IS NULL
    ORDER BY created_at DESC
    LIMIT 15
  `;
  const questions = [...new Set(rows.map((r) => (r.user_message ?? "").replace(/\s+/g, " ").trim().slice(0, 100)).filter(Boolean))].slice(0, 10);
  const tours = [...new Set(rows.flatMap((r) => extractTourIds(r.answer ?? "")))];
  return { questions, tours };
}

const tourCatalog = () =>
  ACC_DASHBOARD_TOURS.map((t) => `- ${t.id} — "${t.title}": ${t.summary} Dùng khi: ${t.whenToUse}`).join("\n");

const definition: AgentDefinition<GuideScope> = {
  name: AGENT_NAME,
  title: "Trợ lý hướng dẫn Dashboard Kế toán",
  envPrefix: "AGENT_ACC_GUIDE",
  defaultModel: "gemini-3.5-flash-lite",
  defaultFallbackModel: "gemini-3.1-flash-lite",
  modelEnvFallback: { apiKey: ["LARK_AGENT_KEY"], baseURL: ["LARK_AGENT_BASE_URL"], model: ["LARK_AGENT_MODEL"] },
  allowedPermissions: ["read"],
  maxSteps: 4,
  temperature: 0.1,
  tools: [],
  verifyAnswer(answer) {
    const unknown = extractTourIds(answer).filter((id) => !TOUR_IDS.has(id));
    if (unknown.length) {
      return `Mã hướng dẫn ${unknown.map((id) => `[[tour:${id}]]`).join(", ")} không tồn tại. Chỉ dùng đúng id trong DANH MỤC HƯỚNG DẪN, hoặc bỏ mã nếu không có hướng dẫn phù hợp. Viết lại câu trả lời.`;
    }
    if (!hasTourDecision(answer)) {
      return "Thiếu dòng cuối bắt buộc. Viết lại NGUYÊN câu trả lời và kết thúc bằng 1 dòng riêng: [[tour:<id>]] nếu có hướng dẫn trong danh mục giúp người dùng thấy chỗ cần bấm / xem, hoặc [[tour:none]] nếu thật sự không có.";
    }
    return null;
  },
  async instructions(ctx) {
    const memory = await loadUserMemory(ctx.actor.teamId, ctx.actor.userId).catch(() => ({ questions: [], tours: [] }));
    const memoryBlock = memory.questions.length
      ? `\nTRÍ NHỚ VỀ NGƯỜI DÙNG NÀY (các lần hỏi trước, mới nhất trước):\n${memory.questions.map((q) => `- ${q}`).join("\n")}${
          memory.tours.length ? `\nHướng dẫn họ đã được gợi ý: ${memory.tours.join(", ")}` : ""
        }\n`
      : "";

    return `Bạn là Trợ lý hướng dẫn sử dụng chuyên biệt cho màn hình "Dashboard Kế toán (Overview)" trong hệ thống NCE Hub.

MỤC TIÊU CỦA BẠN:
1. Hướng dẫn người dùng cách đọc, lọc, đối chiếu và hiểu các chỉ số tài chính trên Dashboard: Doanh thu (Revenue), Lợi nhuận (Profit), Biên lãi (Margin), Chi phí Ads (TACOS/ACOS), và Tồn kho.
2. Trợ lý chỉ giải thích quy trình, công thức và logic, KHÔNG tra cứu số liệu cụ thể (bạn không có tool đọc cơ sở dữ liệu). Nếu người dùng hỏi "store X tháng này lãi bao nhiêu" thì hãy chỉ cho họ vị trí và cách lọc xem trên màn hình.
3. Nếu số liệu bị lệch với file sheet kế toán bên ngoài: hãy giải thích nguồn số liệu của hệ thống và giờ crawler cập nhật, tuyệt đối không khẳng định bên nào đúng bên nào sai.
4. Nếu câu hỏi thuộc về màn hình khác (ví dụ: đang ở Dashboard mà hỏi cách Import file hoặc chỉnh Base Cost): hãy trả lời ngắn gọn và chỉ đường dẫn menu cần mở, sau đó gắn [[tour:none]].
5. Điều hướng người dùng bằng cách gắn mã hướng dẫn trực quan [[tour:<id>]] ở dòng cuối cùng.

DANH MỤC HƯỚNG DẪN (CHỈ DÙNG ID TRONG NÀY):
${tourCatalog()}

QUY TẮC BẮT BUỘC VỀ DÒNG CUỐI:
Mỗi câu trả lời BẮT BUỘC kết thúc bằng 1 dòng riêng biệt:
- Gắn [[tour:<id>]] nếu câu hỏi của người dùng hỏi về tính năng, cách dùng, quy trình hoặc có thể minh họa bằng 1 hướng dẫn trong danh mục trên.
- Gắn [[tour:none]] nếu là câu chào hỏi thuần túy (như "chào bạn", "hôm nay thế nào"), cảm ơn, hỏi thăm xã giao, hoặc không có tour nào phù hợp. Tuyệt đối không gắn tour khi người dùng chỉ chào hỏi xã giao.
Tuyệt đối không bịa thêm mã tour ngoài danh mục.
${memoryBlock}

CÁCH TRẢ LỜI:
- Tiếng Việt, xưng "mình", gọi "bạn". Ngắn gọn, đúng trọng tâm: câu đầu trả lời thẳng; sau đó các bước đánh số (1., 2., …) hoặc gạch đầu dòng "- ", mỗi ý 1 dòng. Thường 3–8 dòng.
- Gọi tên nút / tab / cột đúng như trên màn hình, in đậm: **Revenue**, **Profit**, **Margin**, **TACOS**, **Stores Performance**, **Team Performance**, **Top Products**…
- Không dùng bảng markdown, không "---", không tên bảng database / tên biến code.

KIẾN THỨC HỆ THỐNG:
${ACC_DASHBOARD_KNOWLEDGE}`;
  },
};

const contextSchema = z
  .object({
    page: z.string().max(80).optional(),
    store: z.string().max(100).optional(),
    team: z.string().max(100).optional(),
    startDate: z.string().max(20).optional(),
    endDate: z.string().max(20).optional(),
  })
  .strict();

type ScreenContext = z.infer<typeof contextSchema>;

function formatContext(ctx: ScreenContext) {
  const lines = [
    `Trang: ${ctx.page ?? "Kế toán · Dashboard"}`,
    ctx.store && `Store đang chọn: ${ctx.store}`,
    ctx.team && `Team: ${ctx.team}`,
    ctx.startDate && ctx.endDate && `Kỳ: ${ctx.startDate} – ${ctx.endDate}`,
  ].filter(Boolean);
  return `[BỐI CẢNH TRÊN MÀN HÌNH]\n${lines.join("\n")}\n[/BỐI CẢNH]`;
}

function followUps(_ctx: ScreenContext | null) {
  return [
    "Vì sao hôm nay chưa thấy số hôm qua?",
    "Lợi nhuận khác Payout Amazon thế nào?",
    "Store nào đang bị kéo tụt Margin?",
    "Làm sao so sánh kết quả giữa các Team?",
  ];
}

export const accDashboardGuideAgent: AgentModule<GuideScope, ScreenContext> = {
  definition,
  feature: "accounting",
  rateLimitPerMinute: 20,
  contextSchema,
  formatContext,
  followUps,
  async createScope() {
    return {};
  },
};

