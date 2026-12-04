// Bộ phân loại câu hỏi ở cửa vào bot Lark (GĐ1): quyết định câu nào đi sang agent mới (lib/agents/*),
// câu nào vẫn để code bot cũ (lib/accounting/lark-agent-service.ts) xử lý.
// Chỉ dùng luật chữ (không gọi model) → nhanh, rẻ, đoán được. Không chắc thì trả "legacy": bot cũ vẫn trả lời
// được mọi câu như trước, nên phân loại sai chỉ làm mất phần cải tiến chứ không làm hỏng câu trả lời.

export type LarkRoute =
  | { kind: "guide"; agent: string; reason: string }
  | { kind: "accounting"; agent: "accounting-reconciliation"; reason: string }
  | { kind: "legacy"; reason: string };

const norm = (text: string) => text.toLowerCase().normalize("NFC").replace(/\s+/g, " ").trim();

// Câu hỏi "cách dùng": hỏi thao tác trên web, không hỏi số.
const HOW_TO =
  /(làm sao|làm thế nào|làm ntn|cách (dùng|làm|tạo|chỉnh|sửa|cài|duyệt|lên|import|nhập|xem|tải|upload|đặt|bật|tắt)|hướng dẫn|ở đâu|chỗ nào|bấm (vào|nút|đâu)|nút .{1,30} (để|là gì|dùng)|thao tác (thế nào|ra sao)|dùng (thế nào|ra sao)|tour)/;

// Màn hình → agent hướng dẫn. Thứ tự quan trọng: cụm cụ thể đứng trước cụm chung.
const GUIDE_SCREENS: Array<{ agent: string; pattern: RegExp }> = [
  { agent: "ppc-salekw-guide", pattern: /(sale ?kw|camp sale|scale ?kw)/ },
  { agent: "ppc-newcamp-guide", pattern: /(camp (cho )?sku mới|sku mới|lên camp mới|new ?camp)/ },
  { agent: "ppc-negative-guide", pattern: /(negative|phủ định)/ },
  { agent: "ppc-manualbid-guide", pattern: /(bid tay|chỉnh bid tay|manual ?bid)/ },
  { agent: "ppc-autobid-guide", pattern: /(auto ?bid|đề xuất bid|auto giảm|giảm bid tự động|luật bid)/ },
  { agent: "auto-mockup-guide", pattern: /mock ?up/ },
  { agent: "listing-guide", pattern: /listing/ },
  { agent: "acc-dashboard-guide", pattern: /(dashboard|kế toán|import file|base ?cost|bảng mã|giá vốn)/ },
];

// Câu hỏi giải thích / đối soát một con số → agent kế toán (có danh mục chỉ số + kiểm dữ liệu).
const RECONCILE =
  /(tính (thế nào|ra sao|như nào|kiểu gì)|từ đâu ra|công thức|đối soát|sai ở đâu|có đúng không|(số|con số|profit|lãi|lợi nhuận|doanh thu|phí|fee).{0,40}(sai|lệch|không khớp|khác)|(lệch|khác|không khớp).{0,30}(kqkd|payout|dashboard|báo cáo tháng)|thiếu giá vốn|kiểm tra dữ liệu|dữ liệu (thiếu|lỗi|sai))/;

// Lệnh thao tác PPC / xác nhận: luôn để bot cũ (nó giữ luồng thẻ duyệt và hàng đợi thao tác).
const PPC_ACTION =
  /(^(xác nhận|duyệt|hủy|huỷ|ok)\b|(tăng|giảm|hạ|nâng|đổi|chỉnh) bid (cho|target|keyword|sku|store)|thêm negative|negative (cho|keyword|các)|lên camp (cho|sale)|chạy auto bid)/;

/** Câu ngắn kiểu nối tiếp ("còn LIMIMA thì sao", "tháng trước?"): đi theo agent của lượt trước. */
export function isShortFollowUp(text: string) {
  const t = norm(text);
  return t.length <= 80 && /^(còn|vậy|thế|thì|sao|tại sao|vì sao|tháng|tuần|hôm|ngày|so với|chi tiết|cụ thể|ok vậy|thế còn)/.test(t);
}

export function classifyLarkMessage(text: string): LarkRoute {
  const t = norm(text);
  if (!t) return { kind: "legacy", reason: "trống" };
  // "làm sao để lên camp Sale KW" là hỏi cách dùng, không phải lệnh → xét cách dùng trước lệnh thao tác.
  if (HOW_TO.test(t) && !RECONCILE.test(t)) {
    const screen = GUIDE_SCREENS.find((s) => s.pattern.test(t));
    if (screen) return { kind: "guide", agent: screen.agent, reason: "hỏi cách dùng" };
    return { kind: "legacy", reason: "hỏi cách dùng nhưng không rõ màn" };
  }
  if (PPC_ACTION.test(t)) return { kind: "legacy", reason: "lệnh thao tác PPC" };

  if (RECONCILE.test(t)) return { kind: "accounting", agent: "accounting-reconciliation", reason: "giải thích / đối soát số" };
  return { kind: "legacy", reason: "câu hỏi số liệu chung" };
}

/** Luật phân loại viết bằng lời cho màn Cài đặt → AI Agent. Sửa luật ở trên thì sửa cả bảng này. */
export const ROUTING_RULES: Array<{ when: string; examples: string; to: string }> = [
  { when: "Hỏi cách dùng + có tên màn", examples: "làm sao lên camp Sale KW · cách duyệt negative · hướng dẫn chỉnh bid tay", to: "Agent hướng dẫn của màn đó" },
  { when: "Hỏi cách dùng nhưng không rõ màn", examples: "làm sao để dùng cái này", to: "Bot cũ" },
  { when: "Lệnh thao tác PPC / xác nhận", examples: "giảm bid cho target… · thêm negative cho… · xác nhận", to: "Bot cũ (giữ thẻ duyệt)" },
  { when: "Giải thích / đối soát một con số", examples: "profit tính thế nào · vì sao lệch KQKD · phí có đúng không", to: "Agent Kế toán (accounting-reconciliation)" },
  { when: "Câu nối tiếp ngắn trong 15 phút", examples: "còn LIMIMA thì sao · tháng trước?", to: "Agent của lượt trước" },
  { when: "Mọi câu khác", examples: "doanh thu hôm qua · store nào cần chú ý · tồn kho", to: "Bot cũ" },
];
