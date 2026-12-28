import assert from "node:assert/strict";
import { test } from "node:test";

import { verdictOf, type ProductResult } from "../lib/rnd/store-agent/core";
import { stockGuess } from "../lib/rnd/store-agent/review";
import { shortMonth, stockAlerts, stockNote, stockNow, stockState, withPace, type StockDay } from "../lib/rnd/store-agent/stock";

const day = (d: string, on: number, held = 0, inbound = 0): StockDay => ({ d, on, held, inbound });
/** Bán đều mỗi ngày trong tháng 11 và 12 tới ngày `to`. */
const orders = (perDay: number, to: string) =>
  Object.fromEntries(
    Array.from({ length: 56 }, (_, i) => new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(0, 10))
      .filter((d) => d <= to)
      .map((d) => [d, perDay]),
  );

/** `calm` cái mỗi tháng từ tháng 3 tới tháng 10, rồi `perDay` cái mỗi ngày trong tháng 11, 12. */
const year = (calm: number, perDay: number, to = "2026-12-26") => ({ ...Object.fromEntries([3, 4, 5, 6, 7, 8, 9, 10].map((m) => [`2026-${String(m).padStart(2, "0")}-10`, calm])), ...orders(perDay, to) });
const item = (sku: string, o: Record<string, unknown> = {}) =>
  ({ sku, niche: sku, phoi: "mug", channel: "FBA", listing: "2026-01", status: null, totals: { profit: 500, perItem: 5 }, ...o }) as unknown as ProductResult;

test("hết hàng: tính nhịp bán của 30 ngày trước khi hết, không phải 30 ngày cuối", () => {
  const s = withPace(stockNow("ARMY", [day("2026-12-26", 0), day("2026-12-10", 200), day("2026-12-20", 1, 2), day("2026-12-19", 30)], orders(20, "2026-12-19"))!, "2026-01");
  assert.deepEqual([s.emptySince, s.sold30, s.daysLeft, stockState(s)], ["2026-12-20", 600, 0, "Hết từ 20/12"]);
});

test("bán được ngay bằng 0 mà Amazon còn giữ hàng thì chưa hết", () => {
  assert.equal(stockNow("NAVYVET", [day("2026-12-26", 0, 40)], orders(2, "2026-12-26"))!.emptySince, null);
});

test("số ngày còn đủ bán: sau Noel tính theo tháng thường, trước Noel tính theo 30 ngày gần nhất", () => {
  const hunting = (d: string) => withPace(stockNow("HUNT", [day("2026-01-01", 900), day(d, 600)], year(90, 60, d))!, "2026-01");
  assert.equal(hunting("2026-12-26").daysLeft, 200);
  // 14 ngày nữa mới tới 24/12, mỗi ngày 60 cái
  assert.equal(hunting("2026-12-10").daysLeft, 10);
  // lên kệ tháng 9 thì chưa biết tháng thường
  assert.equal(withPace(stockNow("NEW", [day("2026-09-01", 50), day("2026-12-26", 50)], orders(5, "2026-12-26"))!, "2026-09").daysLeft, null);
});

test("có đợt hết rồi nhập lại thì đang còn hàng; chưa từng có tồn thì không nói gì", () => {
  assert.equal(stockNow("A", [day("2026-12-01", 0), day("2026-12-26", 90)], orders(1, "2026-12-26"))!.emptySince, null);
  assert.equal(stockNow("A", [], {}), null);
});

test("dòng kho trên thẻ cộng cả cặp, bỏ mẫu bán lác đác", () => {
  const empty = withPace(stockNow("A", [day("2026-01-01", 9), day("2026-12-25", 0), day("2026-12-26", 0)], year(20, 10, "2026-12-24"))!, "2026-01");
  const left = withPace(stockNow("B", [day("2026-01-01", 9), day("2026-12-26", 20, 0, 50)], year(30, 10))!, "2026-01");
  assert.match(stockNote([empty]), /^Kho 26\/12: đã hết hàng từ 25\/12; không có hàng đang về\. Bán 300 cái trong 30 ngày trước khi hết/);
  assert.match(stockNote([left]), /còn 20 cái, đủ bán chừng 20 ngày; 50 cái đang về/);
  assert.match(stockNote([empty, left]), /còn 20 cái, 1\/2 mẫu đã hết hàng, 1\/2 mẫu còn dưới 45 ngày bán; 50 cái đang về/);
  assert.equal(stockNote([withPace(stockNow("C", [day("2026-12-26", 0)], {})!, null)]), "");
});

test("mẫu bán cả năm thì nhập ngay, mẫu Noel hết sớm thì để mùa sau; mẫu lỗ, FBM, dịp một lần không vào danh sách", () => {
  const gone = (sku: string, calm: number, perDay: number, to = "2026-12-04") => withPace(stockNow(sku, [day("2026-01-01", 50), day(to, 9), day("2026-12-05", to < "2026-12-05" ? 0 : 60), day("2026-12-26", to < "2026-12-05" ? 0 : 60)], year(calm, perDay, to))!, "2026-01");
  const stock = new Map([gone("NOEL", 1, 20), gone("NAM", 40, 5), gone("LO", 40, 5), gone("FBM", 40, 5), gone("250", 40, 5), gone("DU", 20, 9, "2026-12-26")].map((x) => [x.sku, x]));
  const products = [item("NOEL"), item("NAM"), item("LO", { totals: { profit: -5, perItem: -1 } }), item("FBM", { channel: "FBM" }), item("250"), item("DU")];
  assert.deepEqual(stockAlerts(products, stock, new Set(["250"])).map((x) => [x.sku, x.kind, x.usual]), [["NAM", "now", 40], ["NOEL", "next", 1]]);
});

test("đã có hàng đang về đủ bán thì không giục nhập", () => {
  const s = withPace(stockNow("SIL", [day("2026-01-01", 9), day("2026-12-26", 0, 0, 33)], year(12, 4))!, "2026-01");
  assert.deepEqual(stockAlerts([item("SIL")], new Map([["SIL", s]])), []);
});

test("tháng hết hàng không kéo tháng thường xuống", () => {
  // khay bạn thân: bán 30 cái mỗi tháng rồi hết hàng từ 29/4
  const s = withPace(stockNow("TRAY", [day("2026-01-01", 80), day("2026-04-15", 14), day("2026-04-30", 0), day("2026-12-26", 0)], { "2026-03-10": 30, "2026-04-10": 30 })!, "2025-08");
  assert.deepEqual([s.emptySince, shortMonth(s, "2026-04"), shortMonth(s, "2026-06"), s.sold30, s.usual], ["2026-04-30", false, true, 30, 30]);
  assert.equal(stockAlerts([item("TRAY", { status: "Hủy" })], new Map([["TRAY", s]]))[0].kind, "now");
});

test("trước lần nhập đầu là chưa có hàng, không phải hết hàng; các đợt hết đã qua được ghi lại", () => {
  const s = stockNow("Y3", [day("2026-08-14", 0), day("2026-09-04", 12), day("2026-11-04", 7), day("2026-11-09", 0), day("2026-12-19", 0), day("2026-12-23", 24)], { "2026-11-08": 3 })!;
  assert.deepEqual([s.emptySince, s.firstIn, s.gaps], [null, "2026-09-04", [["2026-11-09", "2026-12-23"]]]);
  const never = withPace(stockNow("CAT", [day("2026-10-19", 0), day("2026-12-26", 0, 0, 299)], {})!, "2026-10");
  assert.deepEqual([never.neverSince, never.emptySince, stockState(never)], ["2026-10-19", null, "Chưa có hàng lần nào"]);
});

test("số tồn bắt đầu có khi mẫu đã hết: đơn cũ cho biết từng có hàng", () => {
  const s = stockNow("OLD", [day("2026-11-18", 0), day("2026-12-26", 0)], { "2026-10-01": 20 })!;
  assert.deepEqual([s.neverSince, s.emptySince, s.sold30], [null, "2026-10-02", 20]);
});

test("đầu năm nửa tháng mới chụp tồn một lần: ngày hết lấy theo đơn cuối", () => {
  assert.equal(stockNow("A", [day("2026-04-14", 20), day("2026-04-29", 0), day("2026-12-26", 0)], { "2026-04-20": 20 })!.emptySince, "2026-04-21");
});

test("chưa từng có hàng thì là mới, không phải không ai mua", () => {
  const none = { q: 0, revenue: 0, profit: 0, cost: 0, recentQ: 0, recentProfit: 0 } as unknown as Parameters<typeof verdictOf>[0];
  assert.equal(verdictOf(none, 200, 0, false), "new");
  assert.equal(verdictOf(none, 200, 0, true), "no_sale");
  assert.equal(verdictOf(none, 200, 0), "no_sale");
});

test("câu đoán về kho bị bắt, câu đã tra thì không", () => {
  const guesses = [
    "Nhiều khả năng do hết hàng", "Chưa kiểm kho nên chưa chắc", "Tool không có số tồn kho",
    "Kiểm kho, nếu hết hàng thì nhập lại", "Cần biết đã nhập kho chưa", "Rome ngừng hẳn, nhiều khả năng vì hết hàng",
  ];
  const facts = [
    "Hết hàng từ 14/12, không có hàng đang về", "Nhập lại ngay, đủ bán chừng một ngày", "Mẫu này khó bán",
    "Có thể thêm hai mẫu trước tháng 5", "Hai mẫu thiệp chưa nhập kho lần nào",
  ];
  for (const t of guesses) assert.ok(stockGuess(t), t);
  for (const t of facts) assert.equal(stockGuess(t), null, t);
});
