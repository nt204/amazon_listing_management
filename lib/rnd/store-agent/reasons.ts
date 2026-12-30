// Soát lý do bỏ trước khi ghi: chặn câu nói điều chưa kiểm. Ngày 29/12/2026 một câu chung cho cả phôi bình nước đã che mất một ý dùng được. Tính thuần: không DB, không AI.
import { tokens } from "./core";
import { nicheKey, phoiMarket } from "./scan";

export interface Reject { phoi: string; niche: string; reason: string }
export interface ReasonFacts {
  /** Cặp đã xem giá và tiêu đề mẫu bán chạy (lệnh xem-cap). */
  seen: (r: Reject) => boolean;
  /** Các câu đã mở trang 1 Amazon còn mới. */
  pages: string[];
  /** Phôi đã có giá xưởng hoặc lô nhập, nên nói được lãi hay lỗ. */
  hasCost: (phoi: string) => boolean;
  /** Ngách đang giữ một ý khác trong báo cáo: được dùng chung câu "đã giữ ở phôi khác". */
  kept: (niche: string) => boolean;
  /** Chiều thêm phôi: bao nhiêu mẫu của món này đang bán chạy cho ngách. */
  strong?: (r: Reject) => number;
  /** Team đã mở lại cặp này sau khi AI bỏ. */
  reopened?: (r: Reject) => boolean;
  /** Cách khách gọi ngách, khi khác tên trong Bảng mã. */
  text?: (niche: string) => string | undefined;
}
export const SAME_REASON_MAX = 5;
/** Từ chừng này mẫu bán chạy thì giá và tiêu đề chưa đủ để bỏ: 29/12/2026 EKASPEEK bỏ 86 cặp như vậy mà chưa mở trang 1. */
export const MUST_OPEN = 3;

const bare = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const OPENED = /(đã mở|đã xem|mở) (trang 1|trang đầu|ảnh)|(trang 1|trang đầu)[^.,;]* (kín|đông|đầy|toàn)/i;
const NOT_OPENED = /chưa mở (trang 1|trang đầu)/i;
const PROFIT = /\b(lãi|lỗ|hoà vốn|hòa vốn)(?![\p{L}])/iu;

/** Đã mở trang 1 nào nhắc tới ngách này chưa. */
export function openedFor(r: Reject, facts: Pick<ReasonFacts, "pages" | "text">): boolean {
  const names = [r.niche, ...(facts.text?.(r.niche)?.split("|") ?? [])].map((n) => tokens(n)).filter((n) => n.length);
  const say = (phoiMarket(r.phoi)?.say ?? [r.phoi]).flatMap((s) => tokens(s));
  return facts.pages.some((p) => { const words = new Set(tokens(p)); return names.some((n) => n.every((w) => words.has(w))) && say.some((w) => words.has(w)); });
}

/** Câu báo lỗi; rỗng là ghi được. */
export function reasonIssues(rows: Reject[], facts: ReasonFacts): string[] {
  const out: string[] = [];
  const name = (r: Reject) => `${r.niche} × ${r.phoi}`;
  const say = (list: Reject[], text: string) => { if (list.length) out.push(`${text}: ${list.slice(0, 8).map(name).join("; ")}${list.length > 8 ? ` và ${list.length - 8} cặp nữa` : ""}`); };
  say(rows.filter((r) => !facts.seen(r)), "Chưa xem giá và mẫu bán chạy, chạy xem-cap cho các cặp này trước");
  say(rows.filter((r) => OPENED.test(r.reason) && !NOT_OPENED.test(r.reason) && !openedFor(r, facts)), "Lý do nói về trang 1 hoặc ảnh mà chưa mở trang 1 cho ngách và món này");
  say(rows.filter((r) => (facts.strong?.(r) ?? 0) >= MUST_OPEN && !openedFor(r, facts)), `Món này có từ ${MUST_OPEN} mẫu bán chạy cho ngách, phải mở trang 1 (trang1 --kw="<ngách> <món>") rồi mới được bỏ`);
  say(rows.filter((r) => facts.reopened?.(r) && !openedFor(r, facts)), "Team đã mở lại cặp này, phải mở trang 1 rồi mới được bỏ lần nữa");
  say(rows.filter((r) => PROFIT.test(r.reason) && !facts.hasCost(r.phoi)), "Lý do nói lãi, lỗ mà phôi chưa có giá xưởng");
  for (const list of Object.values(Object.groupBy(rows.filter((r) => !facts.kept(r.niche)), (r) => bare(r.reason)))) {
    const niches = new Set(list!.map((r) => nicheKey(r.niche)));
    if (niches.size > SAME_REASON_MAX) say(list!, `Một câu dùng cho ${niches.size} ngách (tối đa ${SAME_REASON_MAX}), viết lại theo mẫu bán chạy của từng cặp: "${list![0].reason.slice(0, 80)}"`);
  }
  return out;
}
