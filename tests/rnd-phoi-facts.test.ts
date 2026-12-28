import assert from "node:assert/strict";
import test from "node:test";
import type { MarketAsin, PairResult } from "../lib/rnd/store-agent/core";
import { feeFor, phoiCost, phoiMarketFacts, quoteOf, readSupRows, type FeeRow, type PhoiLot } from "../lib/rnd/store-agent/phoi-cost";
import { addSold, factLines, feeText, leadOf, nextMonth, orderBy, orderText, perUnit, PL_ROWS, planned, planNote, planWhy, plPlan, wordsText, type PlanInput, type Sold } from "../lib/rnd/store-agent/phoi-facts";

const near = (a: number | null, b: number, e = 0.011) => assert.ok(a != null && Math.abs(a - b) <= e, `${a} khác ${b}`);
const sums = (c: { price: number; base: number; amazon: number; ads: number; other: number; profit: number }) => near(c.price - c.base - c.amazon - c.ads - c.other, c.profit, 0.005);

test("P/L dự tính khớp ví dụ Acrylic Fridge Magnet trong SOP (Test 115%, Win 189%)", () => {
  const t = planned(9.99, 0.9, 2.71, 0.3);
  const w = planned(9.99, 0.86, 2.71, 0.25);
  near(t.profit, 1.0353, 0.02); near(t.roi, 1.15, 0.02);
  near(w.profit, 1.6248, 0.02); near(w.roi, 1.889, 0.02);
  sums(t); sums(w);
});

const sold = (q: number, o: Partial<Sold> = {}): Sold => ({ q, revenue: 16.65 * q, amazon: -6.59 * q, base: -1.56 * q, ads: -1.79 * q, profit: 5.77 * q, to: 11, ...o });
test("số thật: chia cho mỗi cái, phí ghi số âm vẫn đúng, phần còn lại là thuế và phí khác", () => {
  const u = perUnit(sold(1000));
  assert.deepEqual([u.price, u.amazon, u.base, u.ads, u.profit], [16.65, 6.59, 1.56, 1.79, 5.77]);
  near(u.other, 0.94); near(u.roi, 3.7, 0.01); sums(u);
  assert.deepEqual([addSold([]), addSold([sold(10), sold(30, { to: 9 })])?.q, addSold([sold(10, { to: 9 }), sold(30)])?.to], [null, 40, 11]);
});

const ask = (o: Partial<PlanInput> = {}): PlanInput => ({ year: 2026, pair: null, phoi: null, running: false, ownPrice: null, marketPrice: null, fba: 3.91, quote: null, ...o });
test("cặp đang bán: chỉ in số thật của cặp", () => {
  const p = plPlan(ask({ running: true, pair: sold(500), phoi: sold(9000) }));
  assert.deepEqual(p.cases.map((c) => c.label), ["Thật, cặp này T1–T11/2026"]);
  assert.equal(planNote(p), null);
});
test("phôi store đã bán: khi win là số thật, khi test giữ chi phí thật và nâng quảng cáo lên 30%", () => {
  const p = plPlan(ask({ phoi: sold(9000), ownPrice: 20, marketPrice: 19.29, fba: null }));
  assert.deepEqual(p.cases.map((c) => [c.kind, c.label]), [["real", "Thật, cả phôi T1–T11/2026"], ["test", "Dự tính khi test"]]);
  const [real, t] = p.cases;
  assert.deepEqual([t.price, t.base, t.amazon, t.ads], [real.price, real.base, real.amazon, 4.99]);
  near(t.other, real.other + 0.32); sums(t); assert.ok(t.profit < real.profit);
  assert.equal(planNote(p), null);
  assert.equal(plPlan(ask({ phoi: sold(9000), pair: sold(120) })).cases[0].label, "Thật, cặp này T1–T11/2026");
});
test("tháng chưa chốt sổ: nút Cách tính nói rõ là chưa tính", () => {
  const intro = (openMonth: number | null) => planWhy(plPlan(ask({ running: true, pair: sold(500), openMonth })))!.intro;
  assert.match(intro(12), /T1–T11\/2026, T12 chưa chốt sổ nên chưa tính\./);
  assert.doesNotMatch(intro(11) + intro(null), /chưa chốt/);
});
test("quảng cáo thật đã cao hơn 30% thì cột test không được đẹp hơn số thật", () => {
  const p = plPlan(ask({ phoi: sold(300, { ads: -13.09 * 300, revenue: 26.66 * 300, base: -4.12 * 300, amazon: -9.59 * 300, profit: -3.73 * 300 }) }));
  near(p.cases[1].profit, p.cases[0].profit);
});
test("bán chưa đủ 100 cái: hai cột theo công thức SOP, giá thấp hơn trong hai giá, có giá đặt nhiều thì dùng cho win", () => {
  const p = plPlan(ask({ phoi: sold(99), ownPrice: 27.02, marketPrice: 16, quote: { price: 1.75, bulk: 1.4, from: "giá Ella báo trong file" } }));
  assert.deepEqual(p.cases.map((c) => [c.kind, c.price, c.base, c.ads]), [["test", 16, 1.75, 4.8], ["win", 16, 1.4, 4]]);
  assert.deepEqual([planNote(p), p.from], [null, { price: "Giá giữa của mẫu trên Amazon", base: "giá Ella báo trong file" }]);
});
test("thiếu số thì ghi thiếu, không đoán", () => {
  const p = plPlan(ask({ fba: null, marketPrice: 33.84 }));
  assert.deepEqual([p.cases, p.missing], [[], ["giá vốn", "phí FBA"]]);
  assert.equal(planNote(p), "Chưa tính được P/L dự tính, còn thiếu: giá vốn, phí FBA.");
  assert.deepEqual(plPlan(ask()).missing, ["giá bán", "giá vốn"]);
});
test("bảng P/L: số âm, ROI âm, phần trăm quảng cáo", () => {
  const c = planned(10, 5, 4, 0.3);
  const show = Object.fromEntries(PL_ROWS.map((r) => [r.name, r.show(c)]));
  assert.equal(show["Quảng cáo"], "$3.00 (30%)");
  assert.match(show["Lãi mỗi cái"], /^−\$4\.\d\d$/); assert.match(show.ROI, /^−\d+%$/);
  assert.equal(PL_ROWS.at(-1)!.show({ ...c, roi: null }), "–");
});

const fees: FeeRow[] = [
  { store: "A", phoi: "glass ornament", fee: 3.91, lb: 0.22 }, { store: "A", phoi: "glass ornament", fee: 4.64, lb: null }, { store: "A", phoi: "glass ornament", fee: 2.91, lb: 0.2 },
  { store: "B", phoi: "aryclic ornament", fee: 3.73, lb: 0.02 }, { store: "B", phoi: "bullet tumbler", fee: 4.2, lb: 0.64 }, { store: "C", phoi: "blanket", fee: 6.1, lb: 1.4 }, { store: "C", phoi: "blanket hoodie", fee: 6.67, lb: 1.6 },
  { store: "C", phoi: "ceramic tray", fee: 4.11, lb: 0.29 },
];
test("phí FBA: của store trước, chưa bán thì mượn store khác và ghi tên store", () => {
  assert.deepEqual(feeFor(fees, "A", "glass ornament"), { fba: 3.91, lo: 2.91, hi: 4.64, skus: 3, lb: 0.2, from: null });
  assert.deepEqual(feeFor(fees, "A", "acrylic ornament")?.from, ["B"]);
  assert.equal(feeFor(fees, "A", "blanket")?.fba, 6.1);
  assert.equal(feeFor(fees, "A", "jewelry tray")?.fba, 4.11);
  assert.equal(feeFor(fees, "A", "34oz bullet tumbler"), null);
  assert.equal(feeText(feeFor(fees, "A", "glass ornament")), "$3.91/cái (dưới $5), tuỳ mẫu $2.91–$4.64; nặng 0.2 lb (91 g). Theo 3 SKU của store.");
  const wide = feeFor([0.3, 0.3, 1.08].map((lb) => ({ store: "A", phoi: "30oz tumbler", fee: 4.95, lb })), "A", "30oz tumbler");
  assert.equal(feeText(wide), "$4.95/cái (dưới $5); Amazon cân các SKU từ 0.3 tới 1.08 lb. Theo 3 SKU của store.");
  assert.equal(feeText(feeFor(fees, "A", "blanket")), "$6.10/cái (từ $5 trở lên); nặng 1.4 lb (635 g). Theo 1 SKU ở C, vì store chưa bán phôi này.");
  assert.match(feeText(null), /chưa store nào bán/);
});

test("hạn đặt hàng: đủ 5 lô của phôi thì lấy riêng, thiếu thì lấy cả store", () => {
  const lots = [...[40, 50, 53, 60, 77].map((days) => ({ phoi: "glass ornament", days })), { phoi: "mug", days: 20 }];
  assert.deepEqual(leadOf(lots, "glass ornament"), { mid: 53, slow: 77, lots: 5, scope: "phoi" });
  assert.deepEqual(leadOf(lots, "mug"), { mid: 50, slow: 77, lots: 6, scope: "store" });
  assert.equal(leadOf(lots.slice(0, 3), "glass ornament"), null);
  const lead = leadOf(lots, "glass ornament")!;
  assert.deepEqual(orderBy("10/2027", lead, new Date("2026-12-28")), { launch: "10/2027", safe: "2027-07-16", last: "2027-08-09", late: null });
  const missed = orderBy("2/2027", lead, new Date("2026-12-28"));
  assert.deepEqual([missed?.late, missed?.arrive], ["last", "2027-02-19"]);
  assert.match(orderText(lead, missed), /phải đặt từ 10\/12\/2026, nay đã trễ: đặt ngay thì khoảng 19\/02\/2027 mới vào kho/);
  assert.match(orderText({ ...lead, slow: 53 }, orderBy("10/2027", { ...lead, slow: 53 }, new Date("2026-12-28"))), /thì đặt trễ nhất 09\/08\/2027\./);
  assert.equal(orderBy("3/2027", lead, new Date("2026-12-28"))?.late, "safe");
  assert.equal(orderBy(null, lead, new Date()), null);
  assert.equal(orderText(lead, orderBy("10/2027", lead, new Date("2026-12-28"))), "muốn có hàng đầu tháng 10/2027 thì đặt trước 16/07/2027, trễ nhất 09/08/2027. Phôi này mất khoảng 53 ngày từ lúc đặt tới lúc vào kho, lô chậm 77 ngày (5 lô trong một năm).");
  assert.match(orderText(null, null), /chưa đủ lô/);
  assert.deepEqual([nextMonth(8, new Date(2026, 11, 28)), nextMonth(12, new Date(2026, 11, 28))], ["8/2027", "12/2026"]);
});

const asin = (n: number, title: string, o: Partial<MarketAsin> = {}): MarketAsin => ({ asin: `B${n}`, title, niche: "nurse", pt: "tumbler", material: "metal", sales: 60, basis: "exact", price: 20, reviews: n, age: 100, ...o }) as MarketAsin;
test("3 từ khoá của phôi: bỏ hãng, bỏ món khác, gộp số ít số nhiều; đếm ngách và cách làm khác đi", () => {
  const market = Array.from({ length: 12 }, (_, i) => asin(i, `Coffee Tumbler for Nurse gift ${i} insulated ${i < 3 ? "personalized" : ""} ${i === 5 ? "set of 2" : ""}`, { niche: ["nurse", "teacher", "fishing"][i % 3], sales: i < 9 ? 60 + i : 10 }));
  const kw: Array<readonly [string, number, null, null, string]> = [["yeti tumbler", 487585, null, null, "2026-12-24"], ["tumbler", 210554, null, null, "2026-12-24"], ["tumblers", 100, null, null, "2026-12-24"], ["tumbler lid", 90000, null, null, "2026-12-24"],
    ["titanium tumbler", 80000, null, null, "2026-12-24"], ["coffee tumbler", 21000, null, null, "2026-12-24"], ["insulated tumblers", 5000, null, null, "2026-12-24"], ["nurse tumbler", 4000, null, null, "2026-12-24"], ["bullet tumbler", 900, null, null, "2026-12-20"]];
  const pairs = [{ niche: "nurse", phoi: "bullet tumbler", verdict: "win" }, { niche: "dad", phoi: "bullet tumbler", verdict: "lose" }, { niche: "x", phoi: "mug", verdict: "win" }] as unknown as PairResult[];
  const f = phoiMarketFacts(market, kw)("bullet tumbler", pairs)!;
  assert.deepEqual(f.words.top.map((k) => k.keyword), ["tumbler", "insulated tumblers", "nurse tumbler"]);
  assert.deepEqual(f.words.exact, { keyword: "bullet tumbler", volume: 900, date: "2026-12-20" });
  assert.match(wordsText(f.words), /1\/3 từ đạt 10,000, chỉ để tham khảo\)\. Gọi đúng tên phôi: “bullet tumbler” 900\./);
  assert.deepEqual([f.scale.niches, f.scale.strong, f.scale.personal, f.scale.sets, f.scale.tried, f.scale.won], [3, 9, 3, 1, 2, 1]);
  assert.equal(phoiMarketFacts(market, kw)("món lạ", pairs), null);
  const exact = (phoi: string, more: string) => phoiMarketFacts(market, [...kw, [more, 700, null, null, "2026-12-24"]])(phoi, [])!.words.exact?.keyword;
  assert.deepEqual([exact("14oz tumbler", "x"), exact("14oz tumbler", "14 oz tumbler"), exact("34oz bullet tumbler", "x"), exact("bullet tumbler", "bullet tumbler blanks")], [undefined, "14 oz tumbler", "bullet tumbler", "bullet tumbler"]);
  assert.match(wordsText(phoiMarketFacts(market, kw)("34oz bullet tumbler", [])!.words), /Gọi đúng tên phôi \(không kèm cỡ\): “bullet tumbler” 900/);
  const lines = factLines({ plan: { cases: [], missing: [] }, fee: null, lead: null, order: null, ...f, options: { personal: "a", pack: "b", bundle: "c" } });
  assert.deepEqual(lines.map((l) => l.name), ["Phí FBA, cân nặng", "Hạn đặt hàng", "3 từ khoá lớn nhất", "Mở rộng ngách", "Làm khác đi", "Cá nhân hoá", "Đóng gói", "Gộp bộ"]);
});

test("giá vốn để tính P/L: lô gần nhất trước, chưa nhập thì giá sup; bậc giá chỉ đọc khi có ghi số lượng", () => {
  const head = ["Mã SP", "Mã Sup", "Tên sản phẩm / phôi", "Giá vốn/unit ($)", "MOQ", "Giá theo bậc SL"];
  const rows = readSupRows([head, ["", "Ella", "Whiskey Glass", "2.5", "50", "50c: $2.50 · \n500c: $1.90"], ["", "Ella", "Stone", "4.82", "40", "4.82"]]);
  assert.deepEqual(rows.map((r) => r.tiers), [[{ qty: 50, price: 2.5 }, { qty: 500, price: 1.9 }], undefined]);
  assert.deepEqual(quoteOf(phoiCost(rows, "whiskey glass", [])), { price: 2.5, bulk: 1.9, from: "giá Ella báo trong file" });
  assert.deepEqual(quoteOf(phoiCost(rows, "whiskey glass", [{ sup: "BFF", qty: 50, price: 2, landed: 2.4, date: "2026-11-01" } as PhoiLot])), { price: 2.4, bulk: null, from: "lô gần nhất ở BFF" });
  assert.equal(quoteOf(phoiCost(rows, "wine glass", [])), null);
});

test("nút Cách tính: mỗi dòng của bảng có một lời giải cho từng cột, phép tính khớp số đang in", () => {
  const both = plPlan(ask({ phoi: sold(9000) }));
  const w = planWhy(both)!;
  assert.deepEqual(w.rows.map((r) => [r.name, r.how.length]), PL_ROWS.map((r) => [r.name, 2]));
  assert.match(w.intro, /Báo Cáo Tháng trong Accounting, T1–T11\/2026\. Cặp này chưa bán đủ 100 cái/);
  assert.deepEqual(w.rows[3].how, ["Tiền quảng cáo ÷ số cái bán = $1.79", "30% × $16.65 = $4.99"]);
  assert.equal(w.rows[4].how[1], "$0.94 + thuế 10% trên $3.20 quảng cáo tăng thêm = $1.26");
  assert.deepEqual(w.rows.slice(5).map((r) => r.how[0]), ["$16.65 − $1.56 − $6.59 − $1.79 − $0.94 = $5.77", "Lãi $5.77 ÷ giá vốn $1.56 = 370%"]);
  // Quảng cáo thật đã trên 30%, và khoản khác âm (được Amazon trả lại)
  const high = planWhy(plPlan(ask({ pair: sold(500, { ads: -6 * 500, profit: 3 * 500 }) })))!;
  assert.match(high.intro, /Cộng mọi SKU đúng ngách và phôi này/);
  assert.equal(high.rows[3].how[1], "Như cột thật, vì đã từ 30% giá bán");
  assert.equal(high.rows[5].how[0], "$16.65 − $1.56 − $6.59 − $6.00 + $0.50 = $3.00");
  // Phôi mới: theo SOP, có số team điền
  const sop = planWhy(plPlan(ask({ ownPrice: 25, marketPrice: 20, quote: { price: 5.3, bulk: 4.8, from: "số team điền" } })))!;
  assert.match(sop.intro, /chưa có số thật, các cột dưới là dự tính/);
  assert.deepEqual(sop.rows.slice(0, 4).map((r) => r.how), [["Giá giữa của mẫu trên Amazon: $20.00", "Giá giữa của mẫu trên Amazon: $20.00"], ["Số team điền: $5.30", "Giá khi đặt nhiều: $4.80"], ["FBA $3.91 + hoa hồng 15% giá bán = $6.91", "FBA $3.91 + hoa hồng 15% giá bán = $6.91"], ["30% × $20.00 = $6.00", "25% × $20.00 = $5.00"]]);
  assert.equal(planWhy(plPlan(ask({ running: true }))), null);
  assert.doesNotMatch(JSON.stringify([w, high, sop]), /SOP/);
});
