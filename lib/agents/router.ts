// Bộ phân loại câu hỏi ở cửa vào bot Lark (GĐ1): quyết định câu nào đi sang agent mới (lib/agents/*),
// câu nào vẫn để code bot cũ (lib/accounting/lark-agent-service.ts) xử lý.
// Chỉ dùng luật chữ (không gọi model) → nhanh, rẻ, đoán được. Không chắc thì trả "legacy": bot cũ vẫn trả lời
// được mọi câu như trước, nên phân loại sai chỉ làm mất phần cải tiến chứ không làm hỏng câu trả lời.

import type { GuideScreenId } from "@/lib/agents/guide/types";

export type LarkRoute =
  /** Agent Hướng dẫn; screen null = chưa rõ màn (agent hỏi lại người dùng đang ở màn nào). */
  | { kind: "guide"; agent: "guide"; screen: GuideScreenId | null; reason: string }
  | { kind: "accounting"; agent: "accounting-reconciliation"; reason: string }
  /** Agent Vận hành: ra lệnh / xem trạng thái crawler. Chỉ admin; người khác rơi về bot cũ. */
  | { kind: "ops"; agent: "ops-runner"; reason: string }
  /** Agent PPC: xem / phân tích quảng cáo và tạo yêu cầu chờ xác nhận. */
  | { kind: "ppc"; agent: "ppc"; reason: string }
  | { kind: "legacy"; reason: string };

const norm = (text: string) => text.toLowerCase().normalize("NFC").replace(/\s+/g, " ").trim();

// Câu hỏi "cách dùng": hỏi thao tác trên web, không hỏi số.
const HOW_TO =
  /(làm sao|làm thế nào|làm ntn|cách (dùng|làm|tạo|chỉnh|sửa|cài|duyệt|lên|import|nhập|xem|tải|upload|đặt|bật|tắt)|hướng dẫn|ở đâu|chỗ nào|bấm (vào|nút|đâu)|nút .{1,30} (để|là gì|dùng)|thao tác (thế nào|ra sao)|dùng (thế nào|ra sao)|tour)/;

// Đoán màn từ câu hỏi → gói kiến thức của agent Hướng dẫn. Thứ tự quan trọng: cụm cụ thể đứng trước cụm chung.
const GUIDE_SCREENS: Array<{ screen: GuideScreenId; pattern: RegExp }> = [
  { screen: "ppc-salekw", pattern: /(sale ?kw|camp sale|scale ?kw)/ },
  { screen: "ppc-newcamp", pattern: /(camp (cho )?sku mới|sku mới|lên camp mới|new ?camp)/ },
  { screen: "ppc-negative", pattern: /(negative|phủ định)/ },
  { screen: "ppc-manualbid", pattern: /(bid tay|chỉnh bid tay|manual ?bid)/ },
  { screen: "ppc-autobid", pattern: /(auto ?bid|đề xuất bid|auto giảm|giảm bid tự động|luật bid)/ },
  { screen: "auto-mockup", pattern: /mock ?up/ },
  { screen: "listing", pattern: /listing/ },
  { screen: "acc-dashboard", pattern: /(dashboard|kế toán|import file|base ?cost|bảng mã|giá vốn)/ },
  { screen: "niche-research", pattern: /(nghiên cứu ngách|khám phá ngách|new releases|ngách của tôi|quản lý quét|asin pod|mới nổi)/ },
];

// Câu hỏi giải thích / đối soát một con số → agent kế toán (có danh mục chỉ số + kiểm dữ liệu).
// Câu vừa hỏi vì sao / đúng sai vừa cần mảng khác (PPC, nhập hàng, nên làm gì) → agent điều phối, nó tự hỏi agent Kế toán.
const CROSS_DOMAIN = /(\bbid\b|keyword|từ khóa|từ khoá|search term|campaign|\bcamp\b|\bppc\b|nhập hàng|(nên|cần|phải) (làm|xử lý|ưu tiên)( gì| thế nào)?)/;
const RECONCILE =
  /(tính (thế nào|ra sao|như nào|kiểu gì)|từ đâu ra|công thức|đối soát|sai ở đâu|có đúng không|(số|con số|profit|lãi|lợi nhuận|doanh thu|phí|fee).{0,40}(sai|lệch|không khớp|khác)|(lệch|khác|không khớp).{0,30}(kqkd|payout|dashboard|báo cáo tháng)|thiếu giá vốn|kiểm tra dữ liệu|dữ liệu (thiếu|lỗi|sai))/;

// Lệnh vận hành crawler: "tải kế toán BOZSPACER hôm qua", "chạy bù tồn kho AWD", "crawl kế toán xong chưa", "hủy lệnh crawl".
// Phải có động từ ra lệnh đứng trước (câu hỏi số liệu kiểu "tồn kho LIMIMA bao nhiêu" KHÔNG khớp).
const OPS_COMMAND =
  /((tải|tải lại|tải bù|crawl|cào|chạy|chạy lại|chạy bù)\s+(file |báo cáo |dữ liệu |bù )?(kế toán|tồn kho|tồn awd|tồn fba|awd|fba|inventory|ledger)|chạy bù|crawl (xong|chưa|sao|lỗi)|(trạng thái|tình hình|tiến độ) (crawl|crawler|mac mini)|(hủy|huỷ|dừng) (lệnh|crawl|crawler)|mac mini (đang|online|offline|có))/;

// "xác nhận" / "hủy" khi không còn yêu cầu chờ nào (có yêu cầu chờ thì code xử lý trước khi tới đây).
const CONFIRM_WORD = /^(xác nhận|hủy|huỷ|ok)(?=\s|$|[.!])/;

// Lệnh thao tác PPC, gồm cả chọn theo số thứ tự của danh sách vừa hiện ("duyệt số 1, 3", "số 2 đặt bid 0.65").
const PPC_ACTION =
  /(^duyệt(?=\s|$)|(^|\s)số \d+.{0,12}(đặt )?bid|ai (review|soát|xem)( lại)? số|(tăng|giảm|hạ|nâng|đổi|chỉnh) bid (cho|target|keyword|sku|store)|thêm negative|negative (cho|keyword|các)|lên camp (cho|sale)|lên camp (từ )?số|phủ định (từ )?số|chạy auto bid)/;

// Câu xem / phân tích quảng cáo. "target" một mình có thể là mục tiêu KPI nên không tính.
const PPC_TOPIC =
  /(\bbid\b|negative|phủ định|search ?term|keyword|từ khóa|từ khoá|(sale|scale) ?kw|\bcamp(aign)?s?\b|\bppc\b|auto upload|target nào|tạm dừng target)/;
// Có mảng khác trong cùng câu → agent Điều phối, nó tự hỏi agent PPC.
const OTHER_TOPIC =
  /(profit|lợi nhuận|(^|\s)(lãi|lỗ)(?=\s|$)|doanh thu|revenue|tồn kho|hết hàng|nhập hàng|\bkpi\b|hoàn hàng|refund|margin|kế toán|kqkd)/;

/** Câu ngắn kiểu nối tiếp ("còn LIMIMA thì sao", "tháng trước?"): đi theo agent của lượt trước. */
export function isShortFollowUp(text: string) {
  const t = norm(text);
  return t.length <= 80 && /^(còn|vậy|thế|thì|sao|tại sao|vì sao|tháng|tuần|hôm|ngày|so với|chi tiết|cụ thể|ok vậy|thế còn|xem thêm|thêm \d|số \d)/.test(t);
}

export function classifyLarkMessage(text: string): LarkRoute {
  const t = norm(text);
  if (!t) return { kind: "legacy", reason: "trống" };
  // "làm sao để lên camp Sale KW" là hỏi cách dùng, không phải lệnh → xét cách dùng trước lệnh thao tác.
  if (HOW_TO.test(t) && !RECONCILE.test(t)) {
    const screen = GUIDE_SCREENS.find((s) => s.pattern.test(t))?.screen ?? null;
    return { kind: "guide", agent: "guide", screen, reason: screen ? "hỏi cách dùng" : "hỏi cách dùng, chưa rõ màn" };
  }
  if (OPS_COMMAND.test(t)) return { kind: "ops", agent: "ops-runner", reason: "lệnh vận hành crawler" };
  if (CONFIRM_WORD.test(t)) return { kind: "legacy", reason: "xác nhận / hủy" };
  if (PPC_ACTION.test(t) && !OTHER_TOPIC.test(t)) return { kind: "ppc", agent: "ppc", reason: "lệnh thao tác PPC" };

  if (RECONCILE.test(t) && CROSS_DOMAIN.test(t)) return { kind: "legacy", reason: "câu nhiều mảng" };
  if (RECONCILE.test(t)) return { kind: "accounting", agent: "accounting-reconciliation", reason: "giải thích / đối soát số" };
  if (PPC_TOPIC.test(t)) {
    return OTHER_TOPIC.test(t) ? { kind: "legacy", reason: "câu nhiều mảng" } : { kind: "ppc", agent: "ppc", reason: "câu hỏi quảng cáo" };
  }
  return { kind: "legacy", reason: "câu hỏi số liệu chung" };
}

/** Luật phân loại viết bằng lời cho màn Cài đặt → AI Agent. Sửa luật ở trên thì sửa cả bảng này. */
export const ROUTING_RULES: Array<{ when: string; examples: string; to: string }> = [
  { when: "Hỏi cách dùng + có tên màn", examples: "làm sao lên camp Sale KW · cách duyệt negative · hướng dẫn chỉnh bid tay", to: "Agent Hướng dẫn" },
  { when: "Hỏi cách dùng nhưng không rõ màn", examples: "làm sao để dùng cái này", to: "Agent Hướng dẫn, hỏi lại đang ở màn nào" },
  { when: "Lệnh vận hành crawler (chỉ admin)", examples: "tải kế toán BOZSPACER hôm qua · chạy bù tồn kho AWD · hủy lệnh crawl", to: "Agent Vận hành, bấm nút xác nhận mới chạy" },
  { when: "Hỏi về bid, phủ định, search term, camp", examples: "đề xuất bid LIMIMA · keyword nào nên phủ định", to: "Agent PPC" },
  { when: "Lệnh thao tác PPC", examples: "duyệt số 1, 3 · phủ định số 2 · lên camp số 1", to: "Agent PPC, xác nhận mới chạy" },
  { when: "Giải thích / đối soát một con số", examples: "profit tính thế nào · vì sao lệch KQKD · phí có đúng không", to: "Agent Kế toán" },
  { when: "Vừa giải thích số vừa cần PPC / việc nên làm", examples: "vì sao profit LIMIMA lệch và nên chỉnh bid thế nào", to: "Agent Điều phối, tự hỏi thêm Agent Kế toán, Agent PPC" },
  { when: "Câu nối tiếp ngắn trong 15 phút", examples: "còn LIMIMA thì sao · tháng trước?", to: "Agent của lượt trước" },
  { when: "Mọi câu khác", examples: "doanh thu hôm qua · store nào cần chú ý · tồn kho", to: "Agent Điều phối" },
];
