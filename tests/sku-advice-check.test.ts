import assert from "node:assert/strict";
import test from "node:test";

import {
  ADVICE_MARK, checkAdvice, parseAdvice, rewriteRequest, shortRef, unsourcedAmounts, visiblePart, warningNote, type AdviceFacts,
} from "../lib/ppc/sku-advice-check";
import { ADVICE_LESSONS } from "../lib/ppc/sku-advice-lessons";
import { buildSkuChatSystemPrompt } from "../lib/ppc/sku-ai-chat-skill";

const target = { keyword: "mug", bid: 1, cap: 1.5, action: "GIỮ", newBid: null, clicks: 40, orders: 4, profit: 10, recent: false, offSeason: false };
const base: AdviceFacts = {
  index: {
    targets: [
      { ...target, ref: "T-up", action: "TĂNG", newBid: 1.1 },
      { ...target, ref: "T-down", action: "GIẢM", newBid: 0.85, profit: -20 },
      { ...target, ref: "T-hold" },
      { ...target, ref: "T-few", clicks: 8, orders: 0, profit: -5 },
      { ...target, ref: "T-recent", profit: -9, recent: true },
      { ...target, ref: "T-xmas", action: "TĂNG", newBid: 1.1, offSeason: true },
    ],
    campaigns: [
      { ref: "C-full", family: "SP03", verdict: "TĂNG NGÂN SÁCH", reason: "Có lãi, dùng 95% ngân sách", newDailyBudget: 12 },
      { ref: "C-tight", family: "SP01", verdict: "SIẾT", reason: "Đang lỗ nhưng còn 1 target có lãi", newDailyBudget: null },
    ],
    families: [{ family: "SP03", budgetUsedPct: 95 }, { family: "SB05", budgetUsedPct: 4.5 }],
    wasteTerms: [{ term: "family mug", action: "GIẢM BID" }, { term: "glass vase", action: "XEM PHỦ ĐỊNH" }],
  },
  scaleContext: { profitBeforeAds: 8, daysOfCover: 90, seasonNow: 1, offSeasonShare: 0 },
  newCampaigns: {
    allowed: true, blockers: [], activeFamilies: ["SP03"], missingFamilies: ["SP04"], considerVideo: false, asinsForSp02: [],
    exactForSp03: [{ term: "gift mug", clicks: 20, orders: 3, acosPct: 20, startBid: 0.9 }],
    newAuto: { type: "SP04 Auto", startBid: 0.7 }, dailyBudget: 5, stopWhen: { clicksWithoutOrder: 30, maxLoss: 24 },
  },
  maxBid: 1.5, goal: "BALANCED", sourceText: "1 1.1 0.85 0.9 0.7 12 145.38",
};
const offSeason: AdviceFacts = { ...base, scaleContext: { ...base.scaleContext, offSeasonShare: 0.86 } };
const run = (card: object, facts = base, text = "ok") => checkAdvice(`${text}\n${ADVICE_MARK}\n${JSON.stringify([card])}`, facts);
const lessons = (card: object, facts = base) => run(card, facts).map((i) => i.lesson);

test("đề xuất đúng luật thì qua", () => {
  for (const card of [
    { kind: "BID_UP", ref: "T-up", to: 1.1 }, { kind: "BID_DOWN", ref: "T-down", to: 0.85 }, { kind: "BUDGET_UP", ref: "C-full", to: 12 },
    { kind: "NEW_CAMPAIGN", ref: "SP03", to: 0.9, term: "gift mug" }, { kind: "NEW_CAMPAIGN", ref: "SP04", to: 0.7 },
    { kind: "NEGATIVE", ref: "", term: "glass vase" }, { kind: "PAUSE_TARGET", ref: "T-down" }, { kind: "OTHER" },
  ]) assert.deepEqual(run(card), [], JSON.stringify(card));
});

test("có điều kiện chặn thì mọi kiểu đẩy đều bị bắt, việc siết vẫn qua", () => {
  for (const card of [
    { kind: "BID_UP", ref: "T-up", to: 1.1 }, { kind: "BUDGET_UP", ref: "SB05" }, { kind: "BUDGET_UP", ref: "C-full", to: 12 },
    { kind: "NEW_CAMPAIGN", ref: "SP03", to: 0.9, term: "gift mug" },
  ]) assert.deepEqual(lessons(card, offSeason), ["STILL_TRUE_TODAY"], JSON.stringify(card));
  assert.deepEqual(lessons({ kind: "BID_DOWN", ref: "T-down", to: 0.85 }, offSeason), []);
  // Xả tồn: hết mùa không phải lý do dừng, nhưng từ khóa của dịp đã qua vẫn không tăng.
  assert.deepEqual(lessons({ kind: "BID_UP", ref: "T-up", to: 1.1 }, { ...offSeason, goal: "LIQUIDATE" }), []);
  assert.deepEqual(lessons({ kind: "BID_UP", ref: "T-xmas", to: 1.1 }, { ...offSeason, goal: "LIQUIDATE" }), ["STILL_TRUE_TODAY"]);
});

test("thêm tiền vào chỗ chưa dùng hết ngân sách bị bắt dù không có điều kiện chặn", () => {
  assert.deepEqual(lessons({ kind: "BUDGET_UP", ref: "SB05" }), ["RIGHT_CONSTRAINT"]);
  assert.deepEqual(lessons({ kind: "BUDGET_UP", ref: "C-tight", to: 12 }), ["RIGHT_CONSTRAINT"]);
});

test("bid: tự nghĩ ra, vượt trần, mẫu nhỏ, vừa chỉnh, mã không có thật", () => {
  assert.deepEqual(lessons({ kind: "BID_DOWN", ref: "T-down", to: 0.6 }), ["SOURCED_NUMBERS"]);
  assert.deepEqual(lessons({ kind: "BID_UP", ref: "T-up", to: 1.9 }), ["SOURCED_NUMBERS"]);
  assert.deepEqual(lessons({ kind: "BID_UP", ref: "T-few", to: 1.1 }), ["SMALL_SAMPLE"]);
  assert.deepEqual(lessons({ kind: "BID_DOWN", ref: "T-recent", to: 0.9 }), ["WAIT_FOR_RESULT"]);
  assert.deepEqual(lessons({ kind: "BID_DOWN", ref: "T-khongco", to: 0.9 }), ["SOURCED_NUMBERS"]);
  assert.deepEqual(lessons({ kind: "BID_UP", ref: "T-hold", to: 1.1 }), ["STILL_TRUE_TODAY"]);
  assert.deepEqual(lessons({ kind: "BID_UP", ref: "T-hold", to: 1.1 }, { ...base, goal: "LAUNCH" }), []);
});

test("cắt bỏ: camp còn target lãi, từ sát sản phẩm, target chưa đủ click", () => {
  assert.deepEqual(lessons({ kind: "PAUSE_CAMPAIGN", ref: "C-tight" }), ["CUT_COSTS_ORDERS"]);
  assert.deepEqual(lessons({ kind: "NEGATIVE", term: "family mug" }), ["CUT_COSTS_ORDERS"]);
  assert.deepEqual(lessons({ kind: "NEGATIVE", term: "mug" }), ["SMALL_SAMPLE"]);
  assert.deepEqual(lessons({ kind: "BID_DOWN", ref: "", term: "family mug" }), []);
  assert.deepEqual(lessons({ kind: "PAUSE_TARGET", ref: "T-few" }), ["SMALL_SAMPLE"]);
  assert.deepEqual(lessons({ kind: "NEW_CAMPAIGN", ref: "SP03", to: 0.9, term: "mug" }), ["SMALL_SAMPLE"]);
});

test("một thẻ gộp nhiều từ khóa thì kiểm từng từ; ghi ngân sách vào ô bid không bị bắt oan", () => {
  assert.deepEqual(lessons({ kind: "NEW_CAMPAIGN", ref: "SP04", to: 5 }), []);
  assert.deepEqual(lessons({ kind: "NEW_CAMPAIGN", ref: "SP03", to: 0.5, term: "gift mug; gift mug" }), []);
  assert.deepEqual(run({ kind: "NEW_CAMPAIGN", ref: "SP03", to: 0.9, term: ["gift mug", "red mug"] }).map((i) => i.text.includes("red mug")), [true]);
});

test("lời khuyên đẩy tiền không khai thẻ vẫn bị nhắc, câu can ngăn thì không", () => {
  const none = (text: string) => checkAdvice(`${text}\n${ADVICE_MARK}\n[]`, base).map((i) => i.lesson);
  assert.deepEqual(none("Video bán tốt hơn, thử dồn 20% chi phí từ SP sang SB05."), ["ONE_STORY"]);
  assert.deepEqual(none("Không tăng ngân sách và không lên camp mới."), []);
  assert.deepEqual(none("Dừng mọi kế hoạch tăng bid, tăng ngân sách cho tới khi có hàng về."), []);
  assert.deepEqual(none("Mở camp với startBid thấp cho từ khóa 婚事."), ["PLAIN_WORDS"]);
  assert.deepEqual(none("SP04 Auto, ACOS và CVR đều đạt, dùng Max Bid."), []);
  assert.deepEqual(none("Tăng bid lúc này là mua click giá cao."), []);
  assert.deepEqual(none("Lãi tăng chủ yếu nhờ chi phí quảng cáo thấp hơn."), []);
  assert.deepEqual(none("Giảm bid $1 → $0.85."), ["ONE_STORY"]);
});

test("số tiền phải có nguồn; làm tròn và cộng các số đã nêu thì được", () => {
  assert.deepEqual(unsourcedAmounts("lãi $1,234.6 và $12", "1234.56 12"), []);
  assert.deepEqual(unsourcedAmounts("$39.11, $28.70, $21.04, tổng $88.85", "39.11 28.7 21.04"), []);
  assert.deepEqual(unsourcedAmounts("ads bớt $357", "357.65"), []);
  assert.deepEqual(unsourcedAmounts("bid khoảng $1.93", "1.46 1.17"), ["$1.93"]);
});

test("không gọi mức của ACOS mục tiêu là hòa vốn", () => {
  const facts = { ...base, sourceText: "8.4 14.57", goalSpendPerOrder: 8.4, profitBeforeAds: 14.57 };
  const say = (text: string) => checkAdvice(`${text}\n${ADVICE_MARK}\n[]`, facts).map((i) => i.lesson);
  assert.deepEqual(say("Mỗi đơn hòa vốn chỉ $8.40."), ["START_FROM_GOAL"]);
  assert.deepEqual(say("Mục tiêu cho phép $8.40 mỗi đơn, hòa vốn $14.57."), []);
});

test("phần thẻ không lọt ra khi đang viết, mã đối chiếu không lọt vào bài", () => {
  assert.equal(visiblePart("Xong.\n@@VI"), "Xong.\n");
  assert.equal(visiblePart(`Xong.\n${ADVICE_MARK}\n[{`), "Xong.\n");
  const ref = shortRef("T", "123:456");
  assert.match(ref, /^T-[0-9a-z]{7}$/);
  assert.equal(parseAdvice(`Giảm bid mug (${ref}) ngay.\n${ADVICE_MARK}\n[]`).text, "Giảm bid mug ngay.");
  assert.equal(parseAdvice(`x\n${ADVICE_MARK}\n[{hỏng`).declared, false);
});

test("bài học dùng chung: có trong hướng dẫn và trong lời trả lỗi; cảnh báo chỉ nêu lỗi nặng", () => {
  const prompt = buildSkuChatSystemPrompt("BALANCED", "{}");
  for (const l of Object.values(ADVICE_LESSONS)) assert.ok(prompt.includes(l.rule), l.rule);
  const issues = run({ kind: "BUDGET_UP", ref: "SB05" });
  assert.ok(rewriteRequest(issues).includes(ADVICE_LESSONS.RIGHT_CONSTRAINT.why));
  assert.ok(warningNote(issues).includes("4.5%"));
  assert.equal(warningNote([{ lesson: "ONE_STORY", hard: false, text: "x" }]), "");
});

test("từ không được hiển thị: được thử bid dù ít click và sắp hết hàng để scale, nhưng không quá mức thử", () => {
  const facts: AdviceFacts = {
    ...base, scaleContext: { ...base.scaleContext, daysOfCover: 29 },
    index: { ...base.index, targets: [{ ...target, ref: "T-try", clicks: 0, orders: 0, action: "THỬ TĂNG", newBid: 1.2 }, { ...target, ref: "T-few", clicks: 8, orders: 0 }] },
  };
  assert.deepEqual(lessons({ kind: "BID_UP", ref: "T-try", to: 1.2 }, facts), []);
  assert.deepEqual(lessons({ kind: "BID_UP", ref: "T-try", to: 1.4 }, facts), ["SOURCED_NUMBERS"]);
  assert.deepEqual(lessons({ kind: "BID_UP", ref: "T-few", to: 1.1 }, facts), ["STILL_TRUE_TODAY"]);
});

test("bắt người dùng tự mở báo cáo xem số app đã có thì phải viết lại", () => {
  const says = (text: string) => run({ kind: "OTHER" }, base, text).map((i) => i.lesson);
  assert.deepEqual(says("Mở báo cáo Amazon xem nhóm keyword Exact có impressions không."), ["LOOK_IT_UP"]);
  assert.deepEqual(says("Báo cáo mới tới 27/12. Nhóm Exact có 37 lượt hiển thị, 0 click."), []);
  assert.deepEqual(says("Kiểm tra trạng thái duyệt của video."), []);
});
