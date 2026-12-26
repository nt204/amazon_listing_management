import assert from "node:assert/strict";
import test from "node:test";
import { analyzeProducts, pairsOf, type ProductRow } from "../lib/rnd/store-agent/core";
import { openMonthCells } from "../lib/rnd/store-agent/open-month";

const money = (sku: string, q: number, profit: number) => ({ sku, q, revenue: q * 20, profit, basecost: q * 4 });

test("tháng chưa chốt: trừ phần chi phí chỉ có trong sổ của đúng SKU đó, không cộng ngược, không bịa cho SKU mới", () => {
  const cells = openMonthCells(12, [money("a", 100, 500), money("b", 10, 60), money("c", 5, 30), money("d", 0, 0)],
    [money("a", 50, 300), money("b", 10, 40)], new Map([["a", 220], ["b", 90]]));
  assert.equal(cells.get("a")?.profit, 420, "tháng trước tính trực tiếp cao hơn sổ 80");
  assert.equal(cells.get("b")?.profit, 60, "sổ cao hơn thì không cộng thêm");
  assert.equal(cells.get("c")?.profit, 30, "tháng trước chưa bán nên chưa biết chênh");
  assert.equal(cells.has("d"), false);
  assert.equal(cells.get("a")?.q, 100);
  assert.equal(cells.get("a")?.open, true);
});

test("cùng SKU bán nhiều dòng thì cộng trước rồi mới trừ một lần", () => {
  const cells = openMonthCells(12, [money("a", 10, 50), money("a", 20, 100)], [money("a", 5, 20), money("a", 5, 20)], new Map([["a", 10]]));
  assert.deepEqual([cells.get("a")?.q, cells.get("a")?.profit], [30, 120]);
});

const row = (sku: string, q: number, profit: number, lastYearQ: number, listing = "2025-01"): ProductRow =>
  ({ sku, asin: null, channel: "FBA", niche: "christian", phoi: "resin", status: null, listing, image: null, lastYearQ, months: q ? [{ month: 5, ...money(sku, q, profit) }] : [] });

test("năm trước bán được, năm nay tụt: không tính là thua của ngách; bán đều mà lỗ thì vẫn là lỗ", () => {
  const products = analyzeProducts([row("cu", 0, 0, 1487), row("lo", 200, -90, 250), row("it", 0, 0, 12), row("lai", 40, 20, 500)], 2026, 12);
  assert.deepEqual(Object.fromEntries(products.map((p) => [p.sku, p.verdict])), { cu: "past", lo: "lose", it: "no_sale", lai: "profit" });
  assert.equal(pairsOf(products, 12)[0].tested, 3);
});
