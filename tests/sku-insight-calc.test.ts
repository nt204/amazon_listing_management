import assert from "node:assert/strict";
import test from "node:test";
import {
  accountingBreakEvenAcos, classifyKeyword, findBottlenecks, funnelOf, groupKey, parseScenario, peerBenchmark, profitBridge, simulateScenario, type PeriodPnl,
} from "../lib/ppc/sku-insight-calc";
import { noteProgress } from "../lib/ppc/sku-ai-chat-skill";

/** Dựng kỳ theo đúng công thức lãi của Lọc SKU. */
function pnl(o: { units: number; price: number; ads?: number; adsSales?: number; base?: number; fbaFee?: number; promo?: number; ret?: number }): PeriodPnl {
  const revenue = o.units * o.price;
  const adsSpend = o.ads ?? 0;
  const baseCost = o.units * (o.base ?? 5);
  const amazonFee = o.units * (o.fbaFee ?? 4) + 0.15 * revenue;
  const tax = 0.15 * 0.1 * revenue + 0.01 * revenue + 0.1 * adsSpend;
  const promotion = o.promo ?? 0;
  const returnCost = o.ret ?? 0;
  return {
    revenue, units: o.units, adsSpend, adsSales: o.adsSales ?? 0, baseCost, amazonFee, tax, promotion, returnCost, returns: 0,
    profit: revenue - adsSpend - baseCost - amazonFee - tax - promotion - returnCost, adsTaxRate: 0.1, referralPct: 0.15,
  };
}

test("tách lãi: tổng các khoản bằng đúng phần lãi thay đổi", () => {
  const before = pnl({ units: 100, price: 25, ads: 300, base: 5, promo: 20, ret: 40 });
  const after = pnl({ units: 130, price: 23, ads: 520, base: 6, promo: 10, ret: 90 });
  const bridge = profitBridge(after, before)!;
  const total = bridge.drivers.reduce((sum, d) => sum + d.impact, 0);
  assert.ok(Math.abs(total - bridge.profitChange) < 0.1);
  assert.equal(bridge.drivers.find((d) => d.driver === "ads")!.impact, -242); // 220$ ads + 10% thuế
  assert.equal(bridge.drivers.find((d) => d.driver === "baseCost")!.impact, -130);
});

test("tách lãi: kỳ không bán được cái nào thì không so", () => {
  assert.equal(profitBridge(pnl({ units: 0, price: 0, ads: 50 }), pnl({ units: 10, price: 20 })), null);
});

test("kịch bản: không đổi gì thì lãi giữ nguyên", () => {
  const p = pnl({ units: 100, price: 25, ads: 300, adsSales: 1000, promo: 15, ret: 30 });
  const r = simulateScenario(p, { cpcChangePct: 0 })!;
  assert.equal(r.profitChange, 0);
  assert.equal(r.breakEvenUnits, 100);
  assert.equal(r.maxUnitDropPct, 0);
});

test("kịch bản: tăng giá khớp với tính lại từ đầu, và bán đúng mức hòa thì lãi không kém", () => {
  const p = pnl({ units: 100, price: 25, ads: 300, adsSales: 1000 });
  const r = simulateScenario(p, { priceChange: 2 })!;
  assert.ok(Math.abs(r.after.profit - pnl({ units: 100, price: 27, ads: 300 }).profit) < 0.01);
  assert.ok(r.maxUnitDropPct! > 0);
  assert.ok(pnl({ units: r.breakEvenUnits!, price: 27, ads: 300 }).profit >= p.profit - 0.01);
  assert.ok(pnl({ units: r.breakEvenUnits! - 1, price: 27, ads: 300 }).profit < p.profit);
});

test("kịch bản: giảm CPC chỉ giảm tiền ads, CVR chỉ tác động phần bán từ ads", () => {
  const p = pnl({ units: 100, price: 25, ads: 300, adsSales: 1000 }); // 40% từ ads
  assert.equal(simulateScenario(p, { cpcChangePct: -15 })!.profitChange, 49.5);
  assert.equal(simulateScenario(p, { cvrChangePct: 10 })!.after.units, 104);
  assert.equal(simulateScenario(p, { clicksChangePct: -100 })!.after.units, 60);
});

test("kịch bản: giá dưới chi phí thì không có số bán nào cứu được", () => {
  const r = simulateScenario(pnl({ units: 20, price: 25 }), { priceChange: -17 })!;
  assert.equal(r.breakEvenUnits, null);
  assert.ok(r.after.profit < 0);
});

test("đầu vào kịch bản: chặn số vô nghĩa", () => {
  assert.ok("error" in parseScenario({}));
  assert.ok("error" in parseScenario({ newBaseCost: -1 }));
  assert.ok("error" in parseScenario({ cpcChangePct: -120 }));
  assert.ok("error" in parseScenario({ priceChange: 500 }));
  assert.deepEqual(parseScenario({ priceChange: -2, cpcChangePct: -10, la: 1 }), { priceChange: -2, cpcChangePct: -10 });
});

const funnel = (clicks: number, orders: number) =>
  funnelOf({ impressions: clicks * 200, clicks, orders, spend: clicks * 0.5, price: 25 });

test("nhóm so sánh: SKU ít click không tính, dưới 3 SKU thì không kết luận", () => {
  assert.equal(peerBenchmark([funnel(100, 10), funnel(100, 12), funnel(5, 5)]), null);
  assert.equal(peerBenchmark([funnel(100, 10), funnel(100, 12), funnel(100, 14), funnel(5, 5)])!.cvrPct, 12);
});

test("ACOS hòa vốn theo kế toán: thiếu giá vốn thì không tính", () => {
  const p = pnl({ units: 100, price: 25, ads: 300 });
  assert.equal(accountingBreakEvenAcos(p), 46.5); // (25 − 5 − 7.75 − 0.625) ÷ 25
  assert.equal(accountingBreakEvenAcos({ ...p, baseCost: 0 }), null);
});

test("tên nhóm: bỏ giá trị rác từng nạp lỗi", () => {
  assert.equal(groupKey("[object Object]"), "");
  assert.equal(groupKey("  Bullet  Tumbler "), "bullet tumbler");
});

test("điểm nghẽn: phân biệt lỗi riêng SKU với lỗi cả nhóm", () => {
  const base = { cvrTargetPct: 10, acosPct: 30, breakEvenAcosPct: 40, profitBeforeAdsPerUnit: 8, daysOfCover: 100 };
  const good = peerBenchmark([funnel(100, 12), funnel(100, 12), funnel(100, 12)]);
  const weak = peerBenchmark([funnel(100, 5), funnel(100, 5), funnel(100, 5)]);
  assert.match(findBottlenecks({ ...base, funnel: funnel(100, 5), benchmark: good })[0].evidence, /riêng SKU này/);
  assert.match(findBottlenecks({ ...base, funnel: funnel(100, 5), benchmark: weak })[0].evidence, /chung của nhóm/);
  assert.deepEqual(findBottlenecks({ ...base, funnel: funnel(100, 12), benchmark: good }), []);
});

test("điểm nghẽn: ít click thì không chấm chuyển đổi; hết hàng và lỗ gốc đứng trước", () => {
  const areas = findBottlenecks({
    funnel: funnel(8, 0), benchmark: null, cvrTargetPct: 10, acosPct: null, breakEvenAcosPct: 40, profitBeforeAdsPerUnit: -1, daysOfCover: 5,
  }).map((b) => b.area);
  assert.deepEqual(areas, ["STOCK", "UNIT_ECONOMICS", "TRAFFIC"]);
});

test("phân nhóm từ khóa", () => {
  const k = { searchVolume: 1000, organicRank: 25, clicks: 0, orders: 0, spend: 0, acosPct: null };
  assert.equal(classifyKeyword(k, 40), "UNTAPPED");
  assert.equal(classifyKeyword({ ...k, organicRank: null }, 40), null);
  assert.equal(classifyKeyword({ ...k, clicks: 20, orders: 3, spend: 10, acosPct: 20 }, 40), "GROW");
  assert.equal(classifyKeyword({ ...k, clicks: 20, orders: 3, spend: 10, acosPct: 50 }, 40), null);
  assert.equal(classifyKeyword({ ...k, organicRank: 4, clicks: 20, orders: 3, spend: 10, acosPct: 20 }, 40), "TEST_LOWER_BID");
});

test("so trước – sau của ghi nhớ: chỉ khi hai kỳ không chồng nhau", () => {
  const b = { asOf: "2026-12-01", days: 14, revenue: 100, units: 5, adsSpend: 20, profit: 10 };
  assert.match(noteProgress(b, { ...b, asOf: "2026-12-08", profit: 30 }), /chưa đủ 14 ngày/);
  assert.match(noteProgress(b, { ...b, asOf: "2026-12-15", profit: 30 }), /lãi \$10.*lãi \$30/);
  assert.equal(noteProgress(null, b), "");
});
