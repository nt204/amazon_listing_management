import "server-only";

import type { AgentTool } from "@/lib/agent-core/types";
import type { GuideContext, GuideScope, GuideScreen } from "@/lib/agents/guide/types";
import { ppcSharedSupportTools } from "@/lib/agents/guide/screens/ppc-shared-tools";
import { PPC_NEGATIVE_TOURS } from "@/lib/guide/ppc-negative-tours";
import { extractTourIds, hasTourDecision } from "@/lib/guide/types";
import { PPC_NEGATIVE_KNOWLEDGE } from "@/lib/agents/guide/knowledge/ppc-negative";

// Trợ lý hướng dẫn sử dụng tab PPC "Negative Keyword" (ST Optimization). Không sửa đổi dữ liệu:
// chỉ trả lời cách dùng + logic, gắn kịch bản [[tour:<id>]] để giao diện làm mẫu trên màn hình.

const TOUR_IDS = new Set(PPC_NEGATIVE_TOURS.map((t) => t.id));

const tourCatalog = () =>
  PPC_NEGATIVE_TOURS.map((t) => `- ${t.id} — "${t.title}": ${t.summary} Dùng khi: ${t.whenToUse}`).join("\n");

export const screen: GuideScreen = {
  id: "ppc-negative",
  title: "Trợ lý hướng dẫn Phủ Định Keyword (Negative KW)",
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

    return `Bạn là Trợ lý hướng dẫn sử dụng chuyên biệt cho màn "Negative Keyword" (ST Optimization) trong hệ thống Amazon PPC của NCE Hub.

MỤC TIÊU CỦA BẠN:
1. Giải thích rõ ràng, ngắn gọn, súc tích về cách sử dụng 3 tab con: Đề Xuất Phủ Định ST, Negative List, và Negative Hub.
2. Luôn nhấn mạnh 2 đầu ra thực tế: Xuất Bulksheet (.xlsx) hoặc Auto Upload AdsPower qua Mac mini.
3. Luôn cảnh báo an toàn:
   • Màn này KHÔNG đi qua Action Queue.
   • Phủ định chỉ áp dụng trong Source Campaign (Negative Exact) nên rất an toàn.
   • Phủ định đã lên Amazon thì KHÔNG có nút gỡ tự động trên NCE Hub. Nút "Xoá lô" trong Negative Hub CHỈ xoá lưu vết, KHÔNG gỡ trên Amazon.
   • Khi xuất file ở Negative List, phải bấm "Đã upload" thì lô mới chuyển sang Negative Hub.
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
- Gọi tên nút / tab / cột đúng như trên màn hình, in đậm: **Đề Xuất Phủ Định ST**, **Negative List**, **Negative Hub**, **Xuất Bulksheet**, **Auto Upload AdsPower**, **Đã upload**…
- Không dùng bảng markdown, không "---", không tên bảng database / tên biến code.

KIẾN THỨC HỆ THỐNG:
${PPC_NEGATIVE_KNOWLEDGE}`;
  },
};

function formatContext(ctx: GuideContext) {
  const lines = [
    `Trang: ${ctx.page ?? "PPC · Negative Keyword"}`,
    ctx.store && `Store đang chọn: ${ctx.store === "ALL" ? "Tất cả store (tab này cần chọn 1 store)" : ctx.store}`,
    ctx.windowDays && `Kỳ dữ liệu: ${ctx.windowDays}D`,
  ].filter(Boolean);
  return `[BỐI CẢNH TRÊN MÀN HÌNH]\n${lines.join("\n")}\n[/BỐI CẢNH]`;
}

function followUps(_ctx: GuideContext | null) {
  return [
    "Quy trình phủ định search term từ đầu đến cuối thế nào?",
    "Phủ định có ảnh hưởng đến các campaign khác không?",
    "Xuất file xong có cần làm gì tiếp không?",
  ];
}
