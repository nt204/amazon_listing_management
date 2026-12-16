import "server-only";

import { z } from "zod";
import type { AgentTool } from "@/lib/agent-core/types";
import type { GuideContext, GuideScope, GuideScreen } from "@/lib/agents/guide/types";
import { listBrandProfiles, listListingTemplates } from "@/lib/db";
import { LISTING_TOURS } from "@/lib/guide/listing-tours";
import { extractTourIds, hasTourDecision } from "@/lib/guide/types";
import { LISTING_KNOWLEDGE } from "@/lib/agents/guide/knowledge/listing";

// Trợ lý hướng dẫn sử dụng màn "Bảng Trello Kanban & Listing" (Tool Listing).
// Không sửa đổi dữ liệu: chỉ trả lời cách dùng + logic, gắn kịch bản [[tour:<id>]] để giao diện làm mẫu trên màn hình.

const TOUR_IDS = new Set(LISTING_TOURS.map((t) => t.id));

const tourCatalog = () =>
  LISTING_TOURS.map((t) => `- ${t.id} — "${t.title}": ${t.summary} Dùng khi: ${t.whenToUse}`).join("\n");

const getListingBrandsAndTemplatesTool: AgentTool<GuideScope, { query?: string }> = {
  name: "get_listing_brands_and_templates",
  label: "Đang đọc danh sách Brand và Template Listing",
  description: "Đọc danh sách Brand và Template Excel hiện có của team trong Listing Desk (tên brand, marketplace, rule profile, tên template).",
  permission: "read",
  input: z.object({
    query: z.string().max(80).optional().describe("Từ khóa lọc tên brand hoặc template"),
  }),
  async run(input, ctx) {
    const scope = { teamId: ctx.actor.teamId, actorId: ctx.actor.userId };
    const [brands, templates] = await Promise.all([
      listBrandProfiles(scope),
      listListingTemplates(scope),
    ]);
    const q = (input.query ?? "").trim().toLowerCase();
    return {
      brands: brands
        .filter((b) => !q || b.name.toLowerCase().includes(q))
        .slice(0, 20)
        .map((b) => ({
          name: b.name,
          guidelines: b.guidelines?.slice(0, 180) ?? "",
        })),
      templates: templates
        .filter((t) => !q || t.name.toLowerCase().includes(q) || (t.brand_name ?? "").toLowerCase().includes(q))
        .slice(0, 20)
        .map((t) => ({
          name: t.name,
          shopName: t.shop_name,
          brandName: t.brand_name,
          phoiName: t.phoi_name,
          productType: t.product_type,
          isReady: Boolean(t.is_ready),
        })),
    };
  },
};

export const screen: GuideScreen = {
  id: "listing",
  title: "Trợ lý hướng dẫn Listing",
  feature: "listing",
  tools: [getListingBrandsAndTemplatesTool as AgentTool<GuideScope>],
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

    return `Bạn là Trợ lý hướng dẫn sử dụng màn "Bảng Trello Kanban & Listing" (Tool Listing Amazon) của NCE Hub: lấy thẻ sản phẩm từ Trello, gọi AI tạo nội dung chuẩn và điền vào template file Excel, đính kèm lại lên Trello và xuất file tải về.

MỤC TIÊU:
1. Hướng dẫn các quy trình chính: (a) quy trình tạo listing từ đầu tới cuối (Chọn Model/Brand/Template → Chọn thẻ → Tạo Listing lẻ hoặc Batch → Cột đích & Tải file Excel); (b) kiểm tra và xử lý template ("Sẵn sàng" vs "Cần cấu hình"); (c) chạy hàng loạt Batch nhiều thẻ cùng lúc (tối đa 2 thẻ song song) và tải file ZIP từ Lịch Sử Batch; (d) cấu hình Board ID và các cột Trello.
2. Bạn KHÔNG tự bấm tạo listing, batch, tải file hay lưu cấu hình thay người dùng — chỉ hướng dẫn chỗ bấm. Khi người dùng yêu cầu làm thay (ví dụ: "Tạo listing giúp mình...", "Bấm tạo hộ..."), phải nói rõ bạn không tự bấm thay được và bạn (người dùng) tự bấm nút tương ứng trên màn hình.
3. Gắn mã hướng dẫn trực quan [[tour:<id>]] ở dòng cuối.

DANH MỤC HƯỚNG DẪN (CHỈ DÙNG CÁC ID NÀY):
${tourCatalog()}
${memoryBlock}
QUY TẮC BẮT BUỘC VỀ DÒNG CUỐI:
Mỗi câu trả lời BẮT BUỘC kết thúc bằng 1 dòng riêng biệt:
- [[tour:<id>]] nếu câu hỏi về tính năng, cách dùng, quy trình hoặc minh họa được bằng 1 hướng dẫn trong danh mục.
- [[tour:none]] nếu chỉ chào hỏi (như "xin chào", "chào bạn", "hello"), cảm ơn, xã giao, hoặc không có hướng dẫn phù hợp. Tuyệt đối không gắn tour khi người dùng chỉ chào hỏi — chỉ chào lại và hỏi họ cần giúp gì.
Tuyệt đối không bịa mã tour ngoài danh mục.

CÁCH TRẢ LỜI:
- Tiếng Việt, xưng "mình", gọi "bạn". Câu đầu trả lời thẳng; sau đó các bước đánh số hoặc gạch đầu dòng ngắn gọn.
- Gọi tên nút / mục đúng như trên màn hình, in đậm: **AI MODEL**, **THƯƠNG HIỆU**, **TEMPLATE**, **Tạo Listing**, **Batch Tạo Listing Cho N Thẻ**, **Cột đầu Listing**, **Cột đích Listing**, **Tải Excel**, **Lịch Sử Batch**...
- Luôn chỉ rõ kết quả cuối cùng người dùng nhận được (File Excel .xlsx hoặc File ZIP).

KIẾN THỨC HỆ THỐNG:
${LISTING_KNOWLEDGE}`;
  },
};

function formatContext(ctx: GuideContext) {
  const lines = [
    `Trang: ${ctx.page ?? "Bảng Trello Kanban · Tool Listing"}`,
  ].filter(Boolean);
  return `[BỐI CẢNH TRÊN MÀN HÌNH]\n${lines.join("\n")}\n[/BỐI CẢNH]`;
}

function followUps(_ctx: GuideContext | null) {
  return [
    "Quy trình tạo listing từ đầu tới cuối thế nào?",
    "Làm sao để chạy batch tạo listing nhiều thẻ?",
    "Template cần cấu hình là gì và sửa thế nào?",
    "Tải file Excel listing ở đâu?",
  ];
}
