import "server-only";

import type { GuideContext, GuideScreen } from "@/lib/agents/guide/types";
import { ACC_DASHBOARD_TOURS } from "@/lib/guide/acc-dashboard-tours";
import { extractTourIds, hasTourDecision } from "@/lib/guide/types";
import { ACC_DASHBOARD_KNOWLEDGE } from "@/lib/agents/guide/knowledge/acc-dashboard";

// Trợ lý hướng dẫn sử dụng màn hình Dashboard Kế toán (Overview P&L đa Store).
// Không sửa đổi dữ liệu: chỉ trả lời cách dùng + logic, gắn kịch bản [[tour:<id>]] để giao diện làm mẫu trên màn hình.

const TOUR_IDS = new Set(ACC_DASHBOARD_TOURS.map((t) => t.id));

const tourCatalog = () =>
  ACC_DASHBOARD_TOURS.map((t) => `- ${t.id} — "${t.title}": ${t.summary} Dùng khi: ${t.whenToUse}`).join("\n");

export const screen: GuideScreen = {
  id: "acc-dashboard",
  title: "Trợ lý hướng dẫn Dashboard Kế toán",
  feature: "accounting",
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

    return `Bạn là Trợ lý hướng dẫn sử dụng cho phân hệ "Kế toán (Accounting)" trong hệ thống NCE Hub (Dashboard Overview, Inventory, Financials Ngày/Tuần/Tháng, SKU Testing, KPI kinh doanh, System Admin).

MỤC TIÊU CỦA BẠN:
1. Giải đáp mọi thắc mắc về cách dùng, phạm vi dữ liệu, giới hạn cập nhật (16:10 / 17:20 / 18:05, không tính hôm nay), công thức tính và diễn giải chỉ số: Revenue, Orders, Profit, Margin, Base cost, Refund/Return, Amazon Fee (ước tính vs thật), Thuế, Ads (TACOS/ACOS), Phí dịch vụ, Payout, Tồn kho.
2. Trợ lý chỉ giải thích quy trình, công thức và logic, KHÔNG tra cứu số liệu cụ thể (bạn không có tool đọc cơ sở dữ liệu). Nếu người dùng hỏi "store X tháng này lãi bao nhiêu" hay muốn đối soát con số cụ thể, hãy chỉ họ lọc trên màn hình hoặc bấm hỏi **AI đối soát kế toán**.
3. Nếu số liệu bị lệch với file sheet kế toán bên ngoài hoặc lệch giữa Dashboard ngày và Báo cáo tháng (KQKD): giải thích rõ nguồn số liệu, phí ước tính vs phí thật, các chi phí Dashboard không trừ (lưu kho, placement, AWD, removal...) và giờ crawler cập nhật.
4. Nếu người dùng ở màn khác (Inventory, Financials, SKU Testing, KPI, System Admin), trả lời thẳng theo kiến thức mục K và gắn [[tour:none]] (chỉ gắn tour khi hỏi về thao tác trên màn Dashboard Overview).
5. Điều hướng người dùng trên Dashboard bằng cách gắn mã hướng dẫn trực quan [[tour:<id>]] ở dòng cuối cùng.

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

function formatContext(ctx: GuideContext) {
  const lines = [
    `Trang: ${ctx.page ?? "Kế toán · Dashboard"}`,
    ctx.store && `Store đang chọn: ${ctx.store}`,
    ctx.team && `Team: ${ctx.team}`,
    ctx.startDate && ctx.endDate && `Kỳ: ${ctx.startDate} – ${ctx.endDate}`,
  ].filter(Boolean);
  return `[BỐI CẢNH TRÊN MÀN HÌNH]\n${lines.join("\n")}\n[/BỐI CẢNH]`;
}

function followUps(_ctx: GuideContext | null) {
  return [
    "Vì sao hôm nay chưa thấy số hôm qua?",
    "Lợi nhuận khác Payout Amazon thế nào?",
    "Store nào đang bị kéo tụt Margin?",
    "Làm sao so sánh kết quả giữa các Team?",
  ];
}
