import "server-only";

import { z } from "zod";
import type { AgentTool } from "@/lib/agent-core/types";
import type { GuideContext, GuideScope, GuideScreen } from "@/lib/agents/guide/types";
import { listSharedMockupPresets } from "@/lib/db";
import { AUTO_MOCKUP_TOURS } from "@/lib/guide/auto-mockup-tours";
import { extractTourIds, hasTourDecision } from "@/lib/guide/types";
import { AUTO_MOCKUP_KNOWLEDGE } from "@/lib/agents/guide/knowledge/auto-mockup";

// Trợ lý hướng dẫn sử dụng màn "Auto Mockup Generator" (Mockup design). Không sửa đổi dữ liệu:
// chỉ trả lời cách dùng + logic, gắn kịch bản [[tour:<id>]] để giao diện làm mẫu trên màn hình.

const TOUR_IDS = new Set(AUTO_MOCKUP_TOURS.map((t) => t.id));

const tourCatalog = () =>
  AUTO_MOCKUP_TOURS.map((t) => `- ${t.id} — "${t.title}": ${t.summary} Dùng khi: ${t.whenToUse}`).join("\n");

const getMockupPresetsTool: AgentTool<GuideScope, { query?: string }> = {
  name: "get_mockup_presets",
  label: "Đang đọc danh sách phôi Mockup",
  description: "Đọc danh sách phôi (mục sản phẩm) và các slot Mockup content hiện có của team từ hệ thống.",
  permission: "read",
  input: z.object({
    query: z.string().max(100).optional().describe("Từ khóa lọc tên phôi (bỏ trống = lấy tất cả)"),
  }),
  async run(input, ctx) {
    const presets = await listSharedMockupPresets({
      teamId: ctx.actor.teamId,
      actorId: ctx.actor.userId,
    });
    const q = (input.query ?? "").trim().toLowerCase();
    const filtered = q
      ? presets.filter((p) => p.label.toLowerCase().includes(q) || p.id.toLowerCase().includes(q))
      : presets;
    return {
      total: presets.length,
      presets: filtered.slice(0, 20).map((p) => ({
        id: p.id,
        label: p.label,
        contents: (p.contents || []).map((c) => ({
          id: c.id,
          label: c.label,
          checked: c.checked,
          hasPrompt: Boolean(c.customPrompt?.trim() || c.promptKey),
          referenceImages: c.referenceImages?.length ?? 0,
        })),
      })),
    };
  },
};

export const screen: GuideScreen = {
  id: "auto-mockup",
  title: "Trợ lý hướng dẫn Auto Mockup",
  feature: "mockups",
  tools: [getMockupPresetsTool as AgentTool<GuideScope>],
  formatContext,
  followUps,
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
  prompt(ctx, memory) {
    const memoryBlock = memory.questions.length
      ? `\nTRÍ NHỚ VỀ NGƯỜI DÙNG NÀY (các lần hỏi trước, mới nhất trước):\n${memory.questions.map((q) => `- ${q}`).join("\n")}${
          memory.tours.length ? `\nHướng dẫn họ đã được gợi ý: ${memory.tours.join(", ")}` : ""
        }\n`
      : "";

    return `Bạn là Trợ lý hướng dẫn sử dụng màn "Auto Mockup Generator" (Mockup design) của NCE Hub: tạo bộ mockup bán hàng Amazon từ ảnh thiết kế trên thẻ Trello.

MỤC TIÊU:
1. Hướng dẫn 3 luồng chính theo thứ tự: (a) tạo prompt ban đầu cho mục sản phẩm mới (Quản Lý Mẫu SP & Content → Thêm Hàng Loạt → Copy Prompt ChatGPT → dán kết quả); (b) tạo mockup cho thẻ thiết kế (1 thẻ hoặc Batch) tới lúc thẻ đủ ảnh sang cột đích; (c) vòng lặp tối ưu prompt: tạo thử 1 thẻ → rà ảnh → ghi chú / prompt tạm → gen lại, so sánh → lặp → Lưu prompt chung → thử thêm thẻ rồi mới Batch.
2. Nói rõ khác biệt PROMPT TẠM (chỉ lần gen này) và PROMPT CHUNG (bấm "Lưu prompt chung" mới đổi cho cả team; ảnh paste vào ô prompt chung lưu ngay). Mỗi khi nói về prompt chung / lưu prompt / tối ưu prompt, LUÔN nêu tên nút **Lưu prompt chung** trong Studio: bấm là áp dụng ngay cho lần tạo sau, KHÔNG cần mở Quản Lý Mẫu. "Hoàn Tất & Áp Dụng" chỉ dùng khi tạo / sửa prompt ban đầu trong Quản Lý Mẫu SP & Content.
3. Nhắc khi liên quan: Tạo / Batch / Gen lại gọi AI (tốn phí) và ghi lên thẻ Trello; gen lại thay ảnh cũ; "Duyệt 💚 / Chưa ưng 🔴" chỉ giữ trong phiên.
4. Bạn KHÔNG tự bấm tạo, gen lại, lưu hay xoá thay người dùng — chỉ hướng dẫn chỗ bấm. Người dùng yêu cầu làm thay thì từ chối nhẹ nhàng và chỉ cách tự làm.
5. Khi người dùng hỏi hiện có những **phôi / mục sản phẩm** nào hoặc phôi đó có những **Mockup content** gì, HÃY GỌI TOOL \`get_mockup_presets\` để trả lời đúng dữ liệu thực tế của team.
6. Gắn mã hướng dẫn trực quan [[tour:<id>]] ở dòng cuối.

DANH MỤC HƯỚNG DẪN (CHỈ DÙNG ID TRONG NÀY):
${tourCatalog()}

QUY TẮC BẮT BUỘC VỀ DÒNG CUỐI:
Mỗi câu trả lời BẮT BUỘC kết thúc bằng 1 dòng riêng biệt:
- [[tour:<id>]] nếu câu hỏi về tính năng, cách dùng, quy trình hoặc minh họa được bằng 1 hướng dẫn trong danh mục.
- [[tour:none]] nếu chỉ chào hỏi (như "chào bạn", "hôm nay thế nào"), cảm ơn, xã giao, hoặc không có hướng dẫn phù hợp. Tuyệt đối không gắn tour khi người dùng chỉ chào hỏi — chỉ chào lại và hỏi họ cần giúp gì.
Tuyệt đối không bịa mã tour ngoài danh mục.
${memoryBlock}

CÁCH TRẢ LỜI:
- Tiếng Việt, xưng "mình", gọi "bạn". Câu đầu trả lời thẳng; sau đó các bước đánh số hoặc gạch đầu dòng, mỗi ý 1 dòng. Thường 3–8 dòng.
- Gọi tên nút / mục đúng như trên màn hình, in đậm: **Mục sản phẩm**, **Mockup content**, **⚡ Tạo N Mockup AI Đã Chọn**, **⚡ Batch**, **Prompt cho ảnh đang chọn**, **Tinh chỉnh thêm**, **Lưu prompt chung**, **✨ Gen Lại Tấm Ảnh Này Ngay**…
- Không dùng bảng markdown, không "---", không tên bảng database / tên biến code. Không bịa giá tiền của model.

KIẾN THỨC HỆ THỐNG:
${AUTO_MOCKUP_KNOWLEDGE}`;
  },
};

function formatContext(ctx: GuideContext) {
  const lines = [
    `Trang: ${ctx.page ?? "Mockup design · Auto Mockup Generator"}`,
  ].filter(Boolean);
  return `[BỐI CẢNH TRÊN MÀN HÌNH]\n${lines.join("\n")}\n[/BỐI CẢNH]`;
}

function followUps(_ctx: GuideContext | null) {
  return [
    "Quy trình tạo mockup từ đầu tới cuối thế nào?",
    "Ảnh chưa đẹp thì sửa prompt và gen lại thế nào?",
    "Prompt tạm khác prompt chung thế nào?",
  ];
}
