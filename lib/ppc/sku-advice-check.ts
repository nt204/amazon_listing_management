import { lessonsText, type LessonId } from "./sku-advice-lessons";
import {
  bidCapFor, MIN_CLICKS_TO_JUDGE, PAUSE_CLICKS_NO_ORDER, scaleBlockers, BUDGET_USED_PCT, targetText,
  type CampaignVerdict, type ScaleContext, type suggestNewCampaigns,
} from "./sku-campaign-judge";
import type { SkuChatGoal } from "./sku-ai-chat-skill";

/**
 * Kiểm tra đề xuất của AI trước khi người dùng làm theo. Hàm thuần, không đọc DB, không gọi AI.
 * AI khai mỗi đề xuất thành một thẻ sau ADVICE_MARK; code đối chiếu thẻ và con số trong bài với dữ liệu thật.
 */

export const ADVICE_MARK = "@@VIEC";

export const ADVICE_KINDS = ["BID_UP", "BID_DOWN", "PAUSE_TARGET", "PAUSE_CAMPAIGN", "BUDGET_UP", "BUDGET_DOWN", "NEW_CAMPAIGN", "NEGATIVE", "OTHER"] as const;
export type AdviceKind = (typeof ADVICE_KINDS)[number];

export interface AdviceCard {
  kind: AdviceKind;
  /** Mã target / camp trong dữ liệu, hoặc loại camp (SB05…) khi nói về cả nhóm. */
  ref: string;
  /** Bid hoặc ngân sách mới. */
  to: number | null;
  /** Search term, từ khóa hoặc ASIN. */
  term: string;
}

export interface AdviceIndex {
  targets: Array<{
    ref: string; keyword: string; bid: number | null; cap: number | null; action: string; newBid: number | null;
    clicks: number; orders: number; profit: number | null; recent: boolean; offSeason: boolean;
  }>;
  campaigns: Array<{ ref: string; family: string; verdict: CampaignVerdict; reason: string; newDailyBudget: number | null }>;
  families: Array<{ family: string; budgetUsedPct: number | null }>;
  wasteTerms: Array<{ term: string; action: string }>;
}

export interface AdviceFacts {
  index: AdviceIndex;
  scaleContext: ScaleContext;
  newCampaigns: ReturnType<typeof suggestNewCampaigns> | null;
  maxBid: number | null;
  goal: SkuChatGoal;
  /** Mọi chữ AI đã được đọc (dữ liệu, kết quả tra, câu hỏi): số tiền trong bài phải có ở đây. */
  sourceText: string;
  /** Tiền ads mỗi đơn ở ACOS người dùng muốn, và mức hòa vốn: hai mốc hay bị gọi nhầm. */
  goalSpendPerOrder?: number | null;
  profitBeforeAds?: number | null;
}

export interface AdviceIssue {
  lesson: LessonId;
  /** false = chỉ nhắc AI viết lại; true = còn sai sau khi viết lại thì báo cho người dùng. */
  hard: boolean;
  text: string;
}

/** Mã ngắn, ổn định theo id thật: AI chép lại ít sai hơn id 15 chữ số. */
export function shortRef(prefix: "T" | "C", id: string): string {
  let hash = 0x811c9dc5;
  for (const ch of id) hash = Math.imul(hash ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  return `${prefix}-${hash.toString(36).padStart(7, "0")}`;
}

// ---------------- Tách phần người dùng đọc và phần thẻ ----------------

/** Phần được phép hiện khi AI còn đang viết: dừng ở dấu tách, giữ lại đuôi có thể là đầu của dấu tách. */
export function visiblePart(raw: string): string {
  const at = raw.indexOf(ADVICE_MARK);
  if (at >= 0) return raw.slice(0, at);
  for (let n = Math.min(ADVICE_MARK.length - 1, raw.length); n > 0; n--) {
    if (raw.endsWith(ADVICE_MARK.slice(0, n))) return raw.slice(0, -n);
  }
  return raw;
}

export function parseAdvice(raw: string): { text: string; cards: AdviceCard[]; declared: boolean } {
  const at = raw.indexOf(ADVICE_MARK);
  // Mã target / camp chỉ để đối chiếu, lỡ lọt vào bài thì bỏ.
  const text = (at >= 0 ? raw.slice(0, at) : raw).replace(/\s*[([]?\b[TC]-[0-9a-z]{7}\b[)\]]?/g, "").replace(/```\w*\s*$/, "").trim();
  if (at < 0) return { text, cards: [], declared: false };
  const block = raw.slice(at + ADVICE_MARK.length);
  try {
    const list: unknown = JSON.parse(block.slice(block.indexOf("["), block.lastIndexOf("]") + 1));
    if (!Array.isArray(list)) return { text, cards: [], declared: false };
    const cards = list.filter((c) => c && typeof c === "object").flatMap((c: Record<string, unknown>): AdviceCard[] => {
      const to = Number(String(c.to ?? "").replace(/[$,]/g, ""));
      // AI hay gộp nhiều từ khóa vào một thẻ: tách ra kiểm từng từ, khi đó một mức bid chung không so được.
      const terms = (Array.isArray(c.term) ? c.term.map(String) : String(c.term ?? "").split(/[;,|\n]/)).map(targetText).filter(Boolean);
      return (terms.length ? terms : [""]).map((term) => ({
        kind: ADVICE_KINDS.includes(c.kind as AdviceKind) ? c.kind as AdviceKind : "OTHER",
        ref: String(c.ref ?? "").trim(),
        to: to > 0 && terms.length < 2 ? to : null,
        term,
      }));
    });
    return { text, cards, declared: true };
  } catch {
    return { text, cards: [], declared: false };
  }
}

// ---------------- Kiểm từng thẻ ----------------

const MAX_STEP = 0.2;
const CENT = 0.011;
const usd = (n: number | null) => (n === null ? "?" : `$${n.toFixed(2)}`);

/** Xả tồn thì hết mùa chính là lý do phải bán, không phải lý do dừng. */
function pushBlockers(facts: AdviceFacts): string[] {
  return scaleBlockers(facts.goal === "LIQUIDATE" ? { ...facts.scaleContext, seasonNow: null, offSeasonShare: null } : facts.scaleContext);
}

function checkCard(card: AdviceCard, facts: AdviceFacts): AdviceIssue | null {
  const bad = (lesson: LessonId, text: string): AdviceIssue => ({ lesson, hard: true, text });
  const { index } = facts;
  const push = pushBlockers(facts);

  if (card.kind === "BID_UP" || card.kind === "BID_DOWN" || card.kind === "PAUSE_TARGET") {
    const t = index.targets.find((x) => x.ref === card.ref);
    // Search term đốt tiền không phải target nên không có mã; hạ bid cho nó là đúng hướng.
    if (!t && card.kind === "BID_DOWN" && index.wasteTerms.some((x) => targetText(x.term) === card.term)) return null;
    if (!t) return bad("SOURCED_NUMBERS", `Một đề xuất về target không khớp target nào đang chạy${card.term ? ` ("${card.term}")` : ""}.`);
    const name = `Target "${t.keyword}"`;
    if (card.kind === "PAUSE_TARGET") {
      if (t.action === "TẮT") return null;
      if (t.recent) return bad("WAIT_FOR_RESULT", `${name} vừa chỉnh, chưa đủ số liệu để tắt.`);
      if ((t.profit ?? 0) < 0 && t.clicks >= PAUSE_CLICKS_NO_ORDER) return null;
      return t.clicks < PAUSE_CLICKS_NO_ORDER
        ? bad("SMALL_SAMPLE", `${name} mới có ${t.clicks} click, chưa đủ ${PAUSE_CLICKS_NO_ORDER} click để tắt.`)
        : bad("CUT_COSTS_ORDERS", `${name} không lỗ, không có căn cứ để tắt.`);
    }
    if (card.to === null || t.bid === null) return bad("SOURCED_NUMBERS", `${name}: đề xuất đổi bid nhưng thiếu bid cũ hoặc bid mới.`);
    if (t.cap !== null && card.to > t.cap + CENT) return bad("SOURCED_NUMBERS", `${name}: bid ${usd(card.to)} vượt trần ${usd(t.cap)} của loại camp này.`);
    if (card.kind === "BID_UP") {
      if (card.to <= t.bid) return bad("SOURCED_NUMBERS", `${name}: ghi là tăng nhưng ${usd(card.to)} không cao hơn bid đang chạy ${usd(t.bid)}.`);
      // Thử bid cho từ không được hiển thị: code đã xét hàng, mùa, trần và số từ được thử.
      if (t.action === "THỬ TĂNG" && t.newBid !== null) {
        return card.to > t.newBid + CENT ? bad("SOURCED_NUMBERS", `${name}: chỉ nên thử tới ${usd(t.newBid)}, không phải ${usd(card.to)}.`) : null;
      }
      if (push.length) return bad("STILL_TRUE_TODAY", `${name}: chưa nên tăng bid vì ${push.join("; ")}.`);
      if (t.offSeason) return bad("STILL_TRUE_TODAY", `${name}: là từ khóa của dịp lễ đã qua, không tăng bid.`);
      if (t.recent) return bad("WAIT_FOR_RESULT", `${name} vừa chỉnh, chờ đủ số liệu rồi mới tăng.`);
      // Đẩy rank / xả tồn được tăng cả target đang giữ, miễn đã ra đơn.
      const goalPush = (facts.goal === "LAUNCH" || facts.goal === "LIQUIDATE") && t.orders > 0 && t.clicks >= MIN_CLICKS_TO_JUDGE;
      if (t.action !== "TĂNG" && !goalPush) {
        return t.clicks < MIN_CLICKS_TO_JUDGE
          ? bad("SMALL_SAMPLE", `${name} mới có ${t.clicks} click, chưa đủ để tăng bid.`)
          : bad("STILL_TRUE_TODAY", `${name}: số liệu hiện tại không ủng hộ việc tăng bid.`);
      }
      const limit = t.newBid !== null && t.action === "TĂNG" ? t.newBid : t.bid * (1 + MAX_STEP);
      return card.to > limit + CENT ? bad("SOURCED_NUMBERS", `${name}: chỉ nên tăng tới ${usd(limit)}, không phải ${usd(card.to)}.`) : null;
    }
    if (card.to >= t.bid) return bad("SOURCED_NUMBERS", `${name}: ghi là giảm nhưng ${usd(card.to)} không thấp hơn bid đang chạy ${usd(t.bid)}.`);
    if (t.action === "GIỮ" && t.recent) return bad("WAIT_FOR_RESULT", `${name} vừa chỉnh, chờ đủ số liệu rồi mới giảm tiếp.`);
    if (t.action === "GIỮ" && t.clicks < MIN_CLICKS_TO_JUDGE) return bad("SMALL_SAMPLE", `${name} mới có ${t.clicks} click, chưa đủ để giảm bid.`);
    if (t.action === "GIẢM" && t.newBid !== null) {
      return Math.abs(card.to - t.newBid) > CENT ? bad("SOURCED_NUMBERS", `${name}: bid tính từ số liệu là ${usd(t.newBid)}, không phải ${usd(card.to)}.`) : null;
    }
    return card.to < t.bid * (1 - MAX_STEP) - CENT
      ? bad("SOURCED_NUMBERS", `${name}: giảm xuống ${usd(card.to)} là quá 20% trong một lần.`) : null;
  }

  if (card.kind === "PAUSE_CAMPAIGN") {
    const c = index.campaigns.find((x) => x.ref === card.ref);
    if (!c) return bad("SOURCED_NUMBERS", "Đề xuất tắt một camp không khớp camp nào đang chạy.");
    return c.verdict === "TẮT" ? null : bad("CUT_COSTS_ORDERS", `Chưa đủ căn cứ tắt camp ${c.family} này: ${c.reason}.`);
  }

  if (card.kind === "BUDGET_UP") {
    if (push.length) return bad("STILL_TRUE_TODAY", `Chưa nên thêm tiền quảng cáo vì ${push.join("; ")}.`);
    const c = index.campaigns.find((x) => x.ref === card.ref);
    if (c) {
      if (c.verdict !== "TĂNG NGÂN SÁCH") return bad("RIGHT_CONSTRAINT", `Tăng ngân sách camp ${c.family} chưa có căn cứ: ${c.reason}.`);
      return card.to !== null && c.newDailyBudget !== null && card.to > c.newDailyBudget + CENT
        ? bad("SOURCED_NUMBERS", `Ngân sách camp ${c.family} chỉ nên tăng tới ${usd(c.newDailyBudget)}, không phải ${usd(card.to)}.`) : null;
    }
    const f = index.families.find((x) => x.family === card.ref.toUpperCase());
    if (!f) return bad("SOURCED_NUMBERS", "Đề xuất tăng ngân sách không nói rõ camp nào.");
    return f.budgetUsedPct !== null && f.budgetUsedPct >= BUDGET_USED_PCT
      ? null : bad("RIGHT_CONSTRAINT", `Nhóm ${f.family} mới dùng ${f.budgetUsedPct ?? "?"}% ngân sách, thêm tiền không có tác dụng.`);
  }

  if (card.kind === "NEW_CAMPAIGN") {
    const plan = facts.newCampaigns;
    if (!plan) return bad("SOURCED_NUMBERS", "Chưa có báo cáo campaign nên chưa biết SKU thiếu camp nào.");
    if (push.length) return bad("STILL_TRUE_TODAY", `Chưa nên lên camp mới vì ${push.join("; ")}.`);
    // AI đôi khi ghi ngân sách ngày vào ô bid; đúng bằng ngân sách mặc định thì không so như bid.
    if (card.to === plan.dailyBudget) card = { ...card, to: null };
    const family = card.ref.toUpperCase().match(/S[PB]0\d/)?.[0] ?? "";
    if (family === "SP04") {
      if (!plan.newAuto) return bad("SOURCED_NUMBERS", "SKU đã có camp Auto đang chạy, không lên thêm.");
      return card.to !== null && card.to > plan.newAuto.startBid + CENT ? bad("SOURCED_NUMBERS", `Bid khởi điểm của camp Auto là ${usd(plan.newAuto.startBid)}, không phải ${usd(card.to)}.`) : null;
    }
    if (family === "SB05") {
      if (!plan.considerVideo) return bad("SMALL_SAMPLE", "Chưa đủ căn cứ lên camp video: đã có camp video, hoặc chưa có từ khóa nào đủ đơn và có lãi.");
      const cap = bidCapFor("SB05", facts.maxBid);
      return card.to !== null && cap !== null && card.to > cap + CENT ? bad("SOURCED_NUMBERS", `Bid camp video vượt trần ${usd(cap)}.`) : null;
    }
    const pool = family === "SP02" ? plan.asinsForSp02 : family === "SP03" ? plan.exactForSp03 : [];
    const term = pool.find((x) => targetText(x.term) === card.term);
    if (!term) return bad("SMALL_SAMPLE", `Chưa có căn cứ lên camp ${family || "mới"}${card.term ? ` cho "${card.term}"` : ""}: đã có Exact, chưa đủ đơn hoặc chưa có lãi.`);
    return card.to !== null && card.to > term.startBid + CENT
      ? bad("SOURCED_NUMBERS", `Bid khởi điểm cho "${card.term}" là ${usd(term.startBid)}, không phải ${usd(card.to)}.`) : null;
  }

  if (card.kind === "NEGATIVE") {
    const waste = index.wasteTerms.find((x) => targetText(x.term) === card.term);
    if (!waste) return bad("SMALL_SAMPLE", `Chưa đủ căn cứ phủ định "${card.term}": không nằm trong nhóm từ 15 click trở lên mà chưa có đơn.`);
    return waste.action === "GIẢM BID" ? bad("CUT_COSTS_ORDERS", `"${card.term}" sát sản phẩm: giảm bid, không phủ định.`) : null;
  }
  return null;
}

// ---------------- Kiểm con số và lời văn ----------------

const MONEY = /\$\s?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)/g;
const amountsIn = (text: string) => [...text.matchAll(MONEY)].map((m) => {
  const plain = m[1].replace(/,/g, "");
  return { shown: m[0].replace(/\s/g, ""), value: Number(plain), digits: plain.split(".")[1]?.length ?? 0 };
});

/** Số tiền trong bài không có trong dữ liệu (cho phép làm tròn hoặc bỏ phần lẻ) và cũng không phải tổng / hiệu của các số đã nêu. */
export function unsourcedAmounts(text: string, sourceText: string): string[] {
  const amounts = amountsIn(text);
  const known = (sourceText.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => Number(n.replace(/,/g, "")));
  const isKnown = (a: { value: number; digits: number }) => known.some((n) => Math.abs(n - a.value) < 10 ** -a.digits);
  const missing = amounts.filter((a) => !isKnown(a));
  if (!missing.length) return [];
  const base = [...new Set(amounts.filter(isKnown).map((a) => a.value))].slice(0, 24);
  const derived: number[] = [];
  base.forEach((a, i) => base.slice(i + 1).forEach((b, j) => {
    derived.push(a + b, Math.abs(a - b));
    for (const c of base.slice(i + j + 2)) derived.push(a + b + c);
  }));
  return [...new Set(missing.filter((a) => !derived.some((d) => Math.abs(d - a.value) <= 0.02)).map((a) => a.shown))];
}

const PUSH_KINDS: AdviceKind[] = ["BID_UP", "BUDGET_UP", "NEW_CAMPAIGN"];
const PUSH_WORDS = /(?:^|[^\p{L}])(tăng|dồn|chuyển|rót|thêm|nâng)\s[^,:→]{0,40}(ngân sách|tiền|chi phí|bid)(?!\p{L})/iu;
const NOT_ADVICE = /(không|đừng|chưa|khoan|tránh|dừng|ngừng|ngưng|hoãn|thay vì|giảm|nhờ|vì|nếu|đã|vô ích|lúc này là)/i;

/** Bảo người dùng tự mở báo cáo để xem số mà app đã có. */
const SENDS_USER_TO_REPORT = /(mở|vào|xem|tải|kiểm tra|check)[^.\n]{0,50}(báo cáo|report|ads console|seller central|campaign manager)[^.\n]{0,60}(impression|hiển thị|click|đơn|chi tiêu|spend|acos)/i;

/** Câu khuyên đẩy thêm tiền mà không khai thẻ: phần dễ lọt nhất là "Góc nhìn mới". */
function undeclaredPush(text: string, cards: AdviceCard[]): string | null {
  if (cards.some((c) => PUSH_KINDS.includes(c.kind))) return null;
  return text.split(/\n|[.;!?](?=\s)/).map((s) => s.replace(/[*#_]/g, "").trim()).find((s) => PUSH_WORDS.test(s) && !NOT_ADVICE.test(s)) ?? null;
}

export function checkAdvice(raw: string, facts: AdviceFacts): AdviceIssue[] {
  const { text, cards, declared } = parseAdvice(raw);
  const issues = cards.map((card) => checkCard(card, facts)).filter((x): x is AdviceIssue => x !== null);
  const loose = unsourcedAmounts(text, facts.sourceText);
  if (loose.length) issues.push({ lesson: "SOURCED_NUMBERS", hard: true, text: `Số tiền không tìm thấy trong dữ liệu: ${loose.join(", ")}.` });
  const target = facts.goalSpendPerOrder;
  const breakEven = facts.profitBeforeAds;
  if (target && breakEven && Math.abs(target - breakEven) > 0.05
    && [...text.matchAll(/hòa vốn[^$\n.;]{0,30}\$\s?(\d+(?:\.\d+)?)/gi)].some((m) => Math.abs(Number(m[1]) - target) < 0.05)) {
    issues.push({ lesson: "START_FROM_GOAL", hard: true, text: `${usd(target)} mỗi đơn là mức của ACOS mục tiêu, không phải hòa vốn; hòa vốn là ${usd(breakEven)}.` });
  }
  const errand = text.match(SENDS_USER_TO_REPORT);
  if (errand) issues.push({ lesson: "LOOK_IT_UP", hard: false, text: `Câu "${errand[0].slice(0, 160)}" bắt người dùng tự tìm số đã có sẵn: lấy trong dữ liệu hoặc tra bằng getCampaignTargets rồi nói luôn kết quả.` });
  const hidden = undeclaredPush(text, cards);
  if (hidden) issues.push({ lesson: "ONE_STORY", hard: false, text: `Câu "${hidden.slice(0, 160)}" là lời khuyên đẩy thêm tiền nhưng chưa khai thẻ để kiểm tra.` });
  const changes = [...text.matchAll(/→\s*\**\$\s?(\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));
  if (changes.some((to) => !cards.some((c) => c.to !== null && Math.abs(c.to - to) <= CENT))) {
    issues.push({ lesson: "ONE_STORY", hard: false, text: declared ? "Có mức đổi bid / ngân sách trong bài chưa khai thẻ." : `Thiếu phần ${ADVICE_MARK} hoặc sai JSON.` });
  }
  // Chữ Hán / Nhật / Hàn / Nga lẫn vào, hoặc tên trường kiểu startBid.
  const odd = text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Cyrillic}]+|(?<!\p{L})[a-z]{2,}(?:[A-Z][a-z]+)+(?!\p{L})/gu);
  if (odd) issues.push({ lesson: "PLAIN_WORDS", hard: false, text: `Có chữ người dùng không hiểu: ${[...new Set(odd)].slice(0, 5).join(", ")}.` });
  return [...new Map(issues.map((i) => [i.text, i])).values()];
}

/** Trả lỗi về cho AI kèm nguyên tắc bị vi phạm, để nó hiểu mà sửa chứ không chỉ xóa câu sai. */
export function rewriteRequest(issues: AdviceIssue[]): string {
  return `[Hệ thống đối chiếu câu trả lời trên với dữ liệu, người dùng chưa đọc]
Chỗ chưa đứng được:
${issues.map((i) => `- ${i.text}`).join("\n")}

Nguyên tắc liên quan:
${lessonsText([...new Set(issues.map((i) => i.lesson))])}

Nghĩ lại: nguyên tắc này có làm đổi kết luận hay các đề xuất khác không? Thay bằng việc đứng được; không có thì bỏ, đừng nêu cho đủ số lượng. Viết lại TOÀN BỘ câu trả lời cho người dùng, giữ mẫu và độ dài quy định, kèm phần ${ADVICE_MARK}. Không nhắc tới lần kiểm tra này, không xin lỗi.`;
}

/** Vẫn sai sau khi viết lại: nói thẳng cho người dùng biết chỗ nào không nên làm theo. */
export function warningNote(issues: AdviceIssue[]): string {
  const hard = issues.filter((i) => i.hard);
  return hard.length ? `\n\n**App đối chiếu số liệu, chưa nên làm theo các điểm sau:**\n${hard.map((i) => `- ${i.text}`).join("\n")}` : "";
}
