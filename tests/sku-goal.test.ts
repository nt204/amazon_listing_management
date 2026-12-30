import assert from "node:assert/strict";
import test from "node:test";

import { calculate, evaluate, parseGoal, planGoal, type GoalFacts } from "../lib/ppc/sku-goal";

const facts: GoalFacts = {
  windowDays: 30, ppc: { spend: 600, sales: 1000, orders: 40, clicks: 800 }, profitBeforeAds: 12, unitsPerDayAll: 2, stockUnits: 150,
  scaleContext: { profitBeforeAds: 12, daysOfCover: 75, seasonNow: 1, offSeasonShare: 0 },
  families: [
    { family: "SB05", clicks: 90, orders: 9, acosPct: 34, spendSharePct: 20, budgetUsedPct: 3 },
    { family: "SP02", clicks: 3, orders: 1, acosPct: 10, spendSharePct: 1, budgetUsedPct: 1 },
  ],
};
const plan = (goal: object, f = facts) => {
  const p = planGoal(goal, f);
  assert.ok(p.hasData);
  return p;
};

test("tính ngược từ ACOS và số cái", () => {
  const p = plan({ acosPct: 30, units: 200 });
  // Đơn $25, 30% = $7.50; hiện $15 mỗi đơn, CPC $0.75, CVR 5%.
  assert.equal(p.perOrder.adSpendAtTarget, 7.5);
  assert.equal(p.perOrder.breakEvenAdSpend, 12);
  assert.equal(p.waysToReachAcos?.cpcNeeded, 0.38);
  assert.equal(p.waysToReachAcos?.cvrNeededPct, 10);
  assert.equal(p.waysToReachAcos?.bidRounds, 4);
  assert.equal(p.volume?.totalAdSpend, 1500);
  assert.equal(p.volume?.profitAfterAds, 900);
  assert.equal(p.volume?.daysAtAdsPace, 150);
  assert.equal(p.volume?.stockShortage, 50);
  assert.deepEqual(p.familiesNearTarget.map((f) => f.family), ["SB05"]);
});

test("có thời hạn thì ra nhịp mỗi ngày và báo hai mục tiêu kéo ngược nhau", () => {
  const p = plan({ acosPct: 30, units: 200, days: 30 });
  assert.ok(p.volume && "timesCurrentPace" in p.volume);
  assert.equal(p.volume.timesCurrentPace, 5);
  assert.ok(p.reality.some((r) => r.includes("kéo ngược")));
  assert.ok(!plan({ acosPct: 30, units: 200 }).reality.some((r) => r.includes("kéo ngược")));
});

test("đã đạt ACOS, mục tiêu trên hòa vốn, FBM, quá ít đơn", () => {
  assert.equal(plan({ acosPct: 61 }).waysToReachAcos, null);
  assert.ok(plan({ acosPct: 55 }).reality.some((r) => r.includes("vẫn lỗ")));
  assert.equal(plan({ units: 200 }, { ...facts, stockUnits: null }).volume?.stockShortage, null);
  assert.equal(planGoal({ acosPct: 30 }, { ...facts, ppc: { spend: 5, sales: 50, orders: 2, clicks: 9 } }).hasData, false);
  assert.ok("error" in parseGoal({ days: 30 }));
  assert.ok("error" in parseGoal({ acosPct: -1 }));
  assert.deepEqual(parseGoal({ acosPct: "30", units: 200 }), { acosPct: 30, units: 200 });
});

test("máy tính", () => {
  assert.equal(evaluate("(14.57 - 8.4) * 200")?.toFixed(2), "1234.00");
  assert.equal(evaluate("$1,119.60 * 30%")?.toFixed(2), "335.88");
  assert.equal(evaluate("-2 + 10 / 4 - 1"), -0.5);
  for (const bad of ["1/0", "2 +", "(1+2", "process.exit()", "2**3", ""]) assert.equal(evaluate(bad), null, bad);
});

test("máy tính không nhận số ngoài dữ liệu, nhưng dùng lại được kết quả bước trước", () => {
  const r = calculate({ items: [
    { label: "mỗi đơn", expression: "673.85/40" }, { label: "200 đơn", expression: "16.85*200" }, { label: "bịa", expression: "3.33*2" },
  ] }, "spend 673.85, orders 40, mục tiêu 200");
  assert.ok("results" in r && r.results);
  assert.deepEqual(r.results.map((x) => ("value" in x ? x.value : "lỗi")), [16.85, 3370, "lỗi"]);
});
