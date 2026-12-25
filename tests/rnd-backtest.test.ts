import assert from "node:assert/strict";
import test from "node:test";
import {
  checkEvidence, diffRange, formulaScore, historyBefore, outcomeAt, parsePredictions, prevMonth, rankAccuracy, SPLITS, topThird,
  type CaseItem, type Scored,
} from "../lib/rnd/store-agent/backtest";

const item = (id: string, listing: string, sales: Record<string, [number, number, number]>, niche = "cat", phoi = "mug"): CaseItem => ({
  id, sku: id, niche, phoi, listing, image: null,
  sales: Object.fromEntries(Object.entries(sales).map(([m, [q, profit, basecost]]) => [m, { q, profit, basecost }])),
});
const s = (cohort: string, win: boolean, score: number, niche = `${cohort}${score}${win}`): Scored => ({ cohort, niche, phoi: "mug", win, score });

test("đề chỉ thấy kết quả trước tháng lên kệ, không lộ tương lai", () => {
  assert.equal(prevMonth("2026-01"), "2025-12");
  assert.equal(prevMonth("2026-06"), "2026-05");
  const items = [item("H1", "2026-01", { "2026-03": [10, 20, -30], "2026-07": [100, 500, -100] }), item("H2", "2026-06", { "2026-07": [90, 400, -90] })];
  const before = historyBefore(items, "2026-06");
  assert.deepEqual(before.map((h) => [h.id, h.outcome, h.q]), [["H1", "co_lai", 10]]);
  assert.equal(outcomeAt(items[0], "2026-11").outcome, "win");
  assert.equal(outcomeAt(items[1], "2026-06").outcome, "moi");
  // Kết quả dùng để học phải có trước khi đợt thi đầu tiên lên kệ; ba phần không chung đợt nào
  assert.ok(SPLITS.hoc.asOf < SPLITS.thi.cohorts[0]);
  const all = Object.values(SPLITS).flatMap((x) => x.cohorts);
  assert.equal(new Set(all).size, all.length);
});

test("xếp hạng chỉ so trong cùng đợt; đoán bằng nhau = 50%", () => {
  assert.equal(rankAccuracy([s("a", true, 9), s("a", false, 1), s("b", true, 0.5), s("b", false, 0.1)]), 1);
  assert.equal(rankAccuracy([s("a", true, 5), s("a", false, 5)]), 0.5);
  assert.equal(rankAccuracy([s("a", true, 5), s("b", false, 9)]), null);
  assert.deepEqual(topThird([s("a", true, 9), s("a", false, 2), s("a", false, 1)]), { rate: 1, base: 1 / 3, picked: 1 });
  assert.equal(topThird([s("a", true, 1, "x"), s("a", false, 1, "y"), s("a", false, 1, "z")]).rate, 1 / 3);
  const good = Array.from({ length: 20 }, (_, i) => s("a", i % 2 === 0, i % 2 === 0 ? 2 : 1, `n${i}`));
  const flat = good.map((r) => ({ ...r, score: 1 }));
  assert.deepEqual(diffRange(good, flat, 200), [0.5, 0.5]);
});

test("công thức đối chứng theo tỷ lệ win cũ của phôi và ngách", () => {
  const h = historyBefore([
    item("A", "2025-10", { "2025-12": [50, 200, 100] }), item("B", "2025-10", { "2025-12": [2, -50, 10] }, "golf", "card"),
  ], "2026-06");
  assert.ok(formulaScore(h, { niche: "cat", phoi: "mug" }) > formulaScore(h, { niche: "golf", phoi: "card" }));
});

test("minh chứng bịa hoặc ghi sai kết quả bị bắt; thiếu mẫu thì từ chối", () => {
  const h = historyBefore([item("H1", "2025-10", { "2025-12": [50, 200, 100] })], "2026-06");
  const [p] = parsePredictions('```json\n[{"id":"M1","p":70,"minh_chung":[{"id":"H1","ket_qua":"win"},{"id":"H1","ket_qua":"lo"},{"id":"H9","ket_qua":"win"}]}]\n```', ["M1"]);
  assert.deepEqual([checkEvidence(p, h).valid, checkEvidence(p, h).errors.length], [1, 2]);
  assert.throws(() => parsePredictions('[{"id":"M1","p":70}]', ["M1", "M2"]), /M2/);
  assert.throws(() => parsePredictions('[{"id":"M1","p":170}]', ["M1"]), /p không hợp lệ/);
});
