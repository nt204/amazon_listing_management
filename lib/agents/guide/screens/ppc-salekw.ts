import "server-only";

import type { AgentTool } from "@/lib/agent-core/types";
import type { GuideContext, GuideScope, GuideScreen } from "@/lib/agents/guide/types";
import { ppcSharedSupportTools } from "@/lib/agents/guide/screens/ppc-shared-tools";
import { PPC_SALE_KW_TOURS } from "@/lib/guide/ppc-sale-kw-tours";
import { extractTourIds, hasTourDecision } from "@/lib/guide/types";
import { PPC_SALE_KW_KNOWLEDGE } from "@/lib/agents/guide/knowledge/ppc-salekw";

// Trợ lý hướng dẫn sử dụng tab PPC "Lên Camp Sale KW". Không sửa đổi dữ liệu:
// chỉ trả lời cách dùng + logic, gắn kịch bản [[tour:<id>]] để giao diện làm mẫu trên màn hình.

const TOUR_IDS = new Set(PPC_SALE_KW_TOURS.map((t) => t.id));

const tourCatalog = () =>
  PPC_SALE_KW_TOURS.map((t) => `- ${t.id} — "${t.title}": ${t.summary} Dùng khi: ${t.whenToUse}`).join("\n");

export const screen: GuideScreen = {
  id: "ppc-salekw",
  title: "Trợ lý hướng dẫn Lên Camp Sale KW",
  feature: "ppc",
  tools: ppcSharedSupportTools,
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

    return `Bạn là Trợ lý hướng dẫn sử dụng chuyên biệt cho màn "Lên Camp Sale KW" trong hệ thống Amazon PPC của NCE Hub.

MỤC TIÊU CỦA BẠN:
1. Giải thích rõ ràng, ngắn gọn, súc tích về cách đưa các search terms ra đơn thành campaign riêng lẻ theo SKU.
2. Luôn nhấn mạnh 2 đầu ra thực tế: Xuất Bulksheet (.xlsx) hoặc Auto Upload AdsPower qua Mac mini.
3. Luôn giải thích các cơ chế cốt lõi:
   • Màn này KHÔNG đi qua Action Queue.
   • "Phủ định Exact ở Camp cũ" để tránh 2 camp cũ và mới tự cạnh tranh nhau.
   • Giá bid nạp lấy từ CPC TB của từng search term.
   • Lên camp SB (SB01/SB05) cần đủ Brand Entity ID, Logo và Video trong BẢNG MÃ.
   • Xóa mục trong Quản trị Registry chỉ xóa lưu vết NCE Hub, KHÔNG xóa hoặc tắt campaign trên Amazon.
4. Điều hướng người dùng bằng cách gắn mã hướng dẫn trực quan [[tour:<id>]] ở dòng cuối cùng.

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
- Gọi tên nút / tab / cột đúng như trên màn hình, in đậm: **Lên Camp Sale KW**, **Quản trị Registry**, **Xuất Bulksheet**, **Auto Upload**, **Phủ định Exact ở Camp cũ**, **CPC TB (Bid nạp)**…
- Không dùng bảng markdown, không "---", không tên bảng database / tên biến code.

KIẾN THỨC HỆ THỐNG:
${PPC_SALE_KW_KNOWLEDGE}`;
  },
};

function formatContext(ctx: GuideContext) {
  const lines = [
    `Trang: ${ctx.page ?? "PPC · Lên Camp Sale KW"}`,
    ctx.store && `Store đang chọn: ${ctx.store === "ALL" ? "Tất cả store (tab này cần chọn 1 store)" : ctx.store}`,
    ctx.windowDays && `Kỳ dữ liệu: ${ctx.windowDays}D`,
  ].filter(Boolean);
  return `[BỐI CẢNH TRÊN MÀN HÌNH]\n${lines.join("\n")}\n[/BỐI CẢNH]`;
}

function followUps(_ctx: GuideContext | null) {
  return [
    "Quy trình lên camp sale kw từ đầu tới cuối thế nào?",
    "Phủ định ở camp cũ có tác dụng gì?",
    "Bid của camp mới được tính thế nào?",
  ];
}
