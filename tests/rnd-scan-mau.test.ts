import assert from "node:assert/strict";
import test from "node:test";
import type { AppReport } from "../lib/rnd/store-agent/app-report";
import { takeBatch, tierOf } from "../lib/rnd/store-agent/batch";
import type { BoughtTerm } from "../lib/rnd/store-agent/bought";
import type { MarketAsin, PairResult, Verdict } from "../lib/rnd/store-agent/core";
import { undecided } from "../lib/rnd/store-agent/coverage";
import { doubtsOf } from "../lib/rnd/store-agent/doubt";
import { choicesOf, DESIGN_REASON, designClosed, pairId, type DecisionRow, type HistoryRow } from "../lib/rnd/store-agent/history";
import { asTips, mergeReports } from "../lib/rnd/store-agent/merge";
import { nicheKey } from "../lib/rnd/store-agent/scan";
import { scanDesigns } from "../lib/rnd/store-agent/scan-mau";

const pair = (niche: string, phoi: string, verdict: Verdict = "win") => ({ niche, phoi, verdict, tested: 2, winSkus: 1, totals: { profit: 100 } }) as PairResult;
let id = 0;
const listings = (title: string, count: number, sales = 80): MarketAsin[] => Array.from({ length: count }, () => {
  id += 1;
  return { asin: `M${id}`, niche: "x", pt: "suncatcher", material: "", form: "", title: `${title} v${id}a v${id}b v${id}c v${id}d v${id}e`, sales, basis: "xray", price: 12, reviews: 0, age: 100, parent: null };
});
const said = (term: string, orders: number, niche = "cat") => ({ term, phoi: "suncatcher", niches: [niche], skus: [], orders, clicks: 9, spend: 1, sales: 9 }) as BoughtTerm;
const base = { pairs: [pair("cat", "suncatcher")], market: [] as MarketAsin[], keywords: [] as Array<readonly [string, number]>, terms: [] as BoughtTerm[] };
const words = (x: Partial<Parameters<typeof scanDesigns>[0]>) => scanDesigns({ ...base, ...x }).flatMap((i) => i.leads!.map((l) => l.word));

test("thêm mẫu: phải có cả người tìm lẫn người mua, và chưa đông", () => {
  const keywords = [["tuxedo cat gifts", 9000], ["cat gifts", 90000]] as const;
  assert.deepEqual(words({ keywords }), []);
  assert.deepEqual(words({ keywords, market: listings("tuxedo cat suncatcher", 1) }), ["tuxedo"]);
  assert.deepEqual(words({ keywords, market: listings("tuxedo cat suncatcher", 1, 20) }), []);
  assert.deepEqual(words({ keywords, terms: [said("tuxedo cat suncatcher", 2)] }), ["tuxedo"]);
  assert.deepEqual(words({ keywords, market: listings("tuxedo cat suncatcher", 30) }), []);
  assert.deepEqual(words({ keywords: [["tuxedo cat gifts", 300]], market: listings("tuxedo cat suncatcher", 1) }), []);
  assert.deepEqual(words({ terms: [said("siamese cat suncatcher", 5)] }), ["siamese"]);
});

test("thêm mẫu: chỉ cặp đang win; mẫu store đã có, tính từ và cách đếm năm khác không tính là thiếu", () => {
  const keywords = [["tuxedo cat gifts", 9000], ["special gifts for cat lovers", 9000]] as const;
  const market = [...listings("tuxedo cat suncatcher", 2), ...listings("special cat suncatcher", 2)];
  assert.deepEqual(words({ keywords, market }), ["tuxedo"]);
  assert.deepEqual(words({ keywords, market, pairs: [pair("cat", "suncatcher", "lose")] }), []);
  assert.deepEqual(words({ keywords, market, titles: new Map([["cat|suncatcher", ["Tuxedo Cat Suncatcher Gifts"]]]) }), []);
  assert.deepEqual(words({ keywords, market, pairs: [pair("cat", "suncatcher"), pair("tuxedo cat", "suncatcher", "lose")] }), []);
  const years = { pairs: [pair("wedding anniversary", "suncatcher")], keywords: [["10 year wedding anniversary gifts", 900], ["10th wedding anniversary gifts", 800]] as const, market: listings("10th wedding anniversary suncatcher", 2) };
  const [i] = scanDesigns({ ...base, ...years });
  assert.deepEqual(i.leads!.map((l) => [l.word, l.volume, l.strong]), [["10th", 1700, 2]]);
  assert.equal(tierOf(i), 0);
  // Một cặp thêm mẫu tính bằng nhiều cặp thường, để một đợt không vượt sức
  assert.equal(takeBatch(Array.from({ length: 30 }, (_, n) => ({ ...i, niche: `n${n}` })), 40).length, 5);
});

const [item] = scanDesigns({ ...base, terms: [said("siamese cat suncatcher", 5)] });
const report = (ideas: Array<{ direction: string; note?: string }>) => ({ ideas: ideas.map((i) => ({ niche: "cat", phoi: "suncatcher", ...i })), rejected: [], later: [], phoi: [] }) as unknown as AppReport;
const now = new Date("2026-12-30T00:00:00Z");
const row = (x: Partial<HistoryRow>) => ({ phoi: "suncatcher", niche_key: nicheKey("cat"), status: "done", reason: null, reviewed_at: new Date("2026-12-20T00:00:00Z"), by_team: false, ...x }) as HistoryRow;

test("thêm mẫu: cặp đang bán không tự tính là đã xét; ý thêm mẫu, lý do bỏ đúng hướng hoặc team đã bấm thì tính", () => {
  const left = (r: AppReport, h?: Partial<HistoryRow>) => undecided([item], r, new Map(h ? [[pairId("suncatcher", nicheKey("cat")), row(h)]] : []), now).length;
  assert.equal(left(report([{ direction: "hien_co" }]), {}), 1);
  assert.equal(left(report([{ direction: "them_mau" }])), 0);
  assert.equal(left(report([]), { status: "rejected", reason: "Ngách đông" }), 1);
  assert.equal(left(report([]), { status: "rejected", reason: `${DESIGN_REASON}đã đủ mẫu` }), 0);
  assert.equal(left(report([]), { status: "rejected", by_team: true }), 0);
  assert.equal(designClosed(row({ status: "rejected", reason: `${DESIGN_REASON}đã đủ mẫu`, reviewed_at: new Date("2026-09-01T00:00:00Z") }), now), false);
});

test("thêm mẫu: ý mới thay dòng đang bán, quyết định cũ của team không dính vào ý mới, cặp nhiều đơn mà AI bỏ thì hỏi lại", () => {
  const { report: out, added } = mergeReports(report([{ direction: "hien_co" }]), asTips(report([{ direction: "them_mau" }]), "2026-12-30T00:00:00Z"));
  assert.deepEqual([out.ideas.map((i) => [i.direction, i.tip]), added.length], [[["them_mau", true]], 1]);
  assert.equal(mergeReports(out, asTips(report([{ direction: "them_mau" }]))).added.length, 0);
  const decided = (at: string) => choicesOf(out.ideas, [{ phoi: "suncatcher", niche_key: nicheKey("cat"), niche: "cat", status: "approved", reason: null, reviewed_by_name: "A", reviewed_at: new Date(at) } as DecisionRow]).length;
  assert.deepEqual([decided("2026-08-01T00:00:00Z"), decided("2026-12-31T00:00:00Z")], [0, 1]);
  const { doubt } = doubtsOf([item], new Map([[pairId("suncatcher", nicheKey("cat")), row({ status: "rejected", reason: `${DESIGN_REASON}x` })]]));
  assert.match(doubt[0].sign, /siamese \(5 đơn\)/);
});
