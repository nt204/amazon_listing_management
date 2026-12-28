import assert from "node:assert/strict";
import { test } from "node:test";
import { dailyVelocity, daysUntilStockout, seasonFactor } from "../lib/accounting/stockout-forecast";

const range = (from: number, to: number, units: number) => Array.from({ length: to - from + 1 }, (_, i) => [from + i, units] as [number, number]);

test("lấy tốc độ 14 ngày gần nhất, không bị số bán cũ kéo xuống", () => {
  const sales = new Map([...range(0, 13, 10), ...range(14, 200, 1)]);
  assert.equal(dailyVelocity(sales), 10);
  assert.equal(daysUntilStockout(100, sales), 10);
});

test("SKU mới bán: chia theo số ngày từ đơn đầu; 14 ngày không bán: lấy 30 ngày", () => {
  assert.equal(dailyVelocity(new Map(range(0, 3, 2))), 2);
  assert.equal(dailyVelocity(new Map([[20, 3], [80, 8]])), 0.1);
});

test("hệ số mùa theo năm trước: sau mùa cao điểm bán chậm lại", () => {
  // Năm trước: 30 ngày trước mốc bán 10/ngày, sau mốc còn 5/ngày
  const sales = new Map([...range(0, 13, 10), ...range(14, 363, 5), ...range(364, 393, 10)]);
  assert.equal(seasonFactor(sales, 0), 0.5);
  assert.equal(daysUntilStockout(100, sales), 20);
});

test("năm trước không đủ số bán thì không chỉnh mùa", () => {
  assert.equal(seasonFactor(new Map([...range(0, 13, 10), [370, 5]]), 0), 1);
});

test("không bán → null, trên 365 ngày → Infinity, hết hàng → 0 ngày", () => {
  assert.equal(daysUntilStockout(10, new Map()), null);
  assert.equal(daysUntilStockout(100000, new Map(range(0, 13, 1))), Infinity);
  assert.equal(daysUntilStockout(0, new Map(range(0, 13, 1))), 0);
});
