import test from "node:test";
import assert from "node:assert/strict";
import { normalizeKeywordList, normalizeKeywordText } from "../lib/ppc/keyword-text";
import { buildLaunchPlan } from "../lib/ppc/campaign-launch";

test("keyword text: dấu gạch phân cách thành khoảng trắng, giữ từ ghép", () => {
  const cases: Array<[string, string]> = [
    ["thank you friendship gifts for besties - personalized jewelry dish", "thank you friendship gifts for besties personalized jewelry dish"],
    ["gifts – jewelry dish", "gifts jewelry dish"],
    ["gifts — jewelry dish", "gifts jewelry dish"],
    ["  gifts    for    mom ", "gifts for mom"],
    ["-gift idea", "gift idea"],
    ["gift- idea", "gift idea"],
    ["a -- b", "a b"],
    ["t-shirt for men", "t-shirt for men"],
    ["3-pack mugs", "3-pack mugs"],
    ["mother‐daughter gift", "mother-daughter gift"],
    ["dad+gift+idea", "dad+gift+idea"],
  ];
  for (const [input, expected] of cases) assert.equal(normalizeKeywordText(input), expected, input);
});

test("keyword text: bỏ dòng trùng sau chuẩn hoá, giữ bid dòng đầu", () => {
  const rows = normalizeKeywordList(
    [{ kw: "gifts - jewelry dish", bid: 1 }, { kw: "Gifts jewelry  dish", bid: 2 }, { kw: " ", bid: 3 }, { kw: "ring dish", bid: 4 }],
    (r) => r.kw,
    (r, kw) => ({ ...r, kw }),
  );
  assert.deepEqual(rows, [{ kw: "gifts jewelry dish", bid: 1 }, { kw: "ring dish", bid: 4 }]);
});

test("lên camp từ search term: keyword trong bulk đã chuẩn hoá", () => {
  const plan = buildLaunchPlan(
    [{ term: "gifts for besties - jewelry dish", sku: "JT1", bid: 1.16 }, { term: "gifts for besties jewelry dish", sku: "JT1", bid: 0.5 }],
    { runType: "SP03", matchTypes: ["exact"], dailyBudget: 5, biddingStrategy: "Dynamic bids - down only", userName: "Duc", dateStr: "20261204", suffix: "" },
  );
  assert.deepEqual(plan.campaigns[0].adGroups[0].keywords.map((k) => [k.text, k.bid]), [["gifts for besties jewelry dish", 1.16]]);
});
