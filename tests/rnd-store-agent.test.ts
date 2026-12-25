import assert from "node:assert/strict";
import test from "node:test";
import {
  analyzeProducts, decide, filterMarket, launchBy, marketGate, marketStat, matcher, oneProductEach, ownGate, pairsOf, searchGate,
  seasonOf, snapshotSales, trackRecord, usualVolume, type MarketAsin, type ProductRow,
} from "../lib/rnd/store-agent/core";
import { appReport, ideaSections } from "../lib/rnd/store-agent/app-report";
import type { ScoredIdea } from "../lib/rnd/store-agent/report";
import { ipRiskOf } from "../lib/rnd/ip-risk";

const row = (sku: string, extra: Partial<ProductRow> & { cells?: Array<[number, number, number, number]> } = {}): ProductRow => ({
  sku, asin: null, channel: "FBA", niche: "marine", phoi: "bullet tumbler", status: null, listing: "2026-01", image: null,
  months: (extra.cells ?? []).map(([month, q, profit, basecost]) => ({ month, q, profit, basecost, revenue: q * 20 })), ...extra,
});
const m = (asin: string, sales: number, extra: Partial<MarketAsin> = {}): MarketAsin => ({
  asin, niche: "hunting", pt: "tumbler", material: "metal", form: "flat_2d", title: `Hunting gifts ${asin}`, sales, basis: "xray",
  price: 20, reviews: 5, age: 100, parent: null, ...extra,
});

test("sản phẩm: win theo tiêu chí team, win nhưng đang yếu, mới, lỗ, không bán", () => {
  const r = analyzeProducts([
    row("WIN", { cells: [[5, 40, 200, 100], [10, 20, 60, 50]] }),
    row("WEAK", { cells: [[3, 100, 500, 200], [10, 5, -20, 10]] }),
    row("NEW", { listing: "2026-10", cells: [[11, 3, 5, 10]] }),
    row("LOSE", { cells: [[5, 50, -30, 100]] }),
    row("NONE"),
    // Bán nhiều, lãi > $50 nhưng ROI ≤ 50% → chưa win
    row("LOWROI", { cells: [[10, 500, 300, 5000]] }),
  ], 2026, 11);
  assert.deepEqual(Object.fromEntries(r.map((p) => [p.sku, p.verdict])), {
    WIN: "win", WEAK: "win_weak", NEW: "new", LOSE: "lose", NONE: "no_sale", LOWROI: "profit",
  });
});

test("gộp phôi × ngách: đếm SKU đã test và SKU win, SKU mới không tính vào đã test", () => {
  const [pair] = pairsOf(analyzeProducts([
    row("A", { cells: [[10, 60, 300, 100]] }), row("B", { cells: [[10, 5, -10, 20]] }), row("C", { listing: "2026-11" }),
  ], 2026, 11), 11);
  assert.equal(pair.verdict, "win");
  assert.deepEqual([pair.tested, pair.winSkus, pair.totals.q], [2, 1, 65]);
});

test("số bán riêng ASIN: số con giữ nguyên, số nhóm chia biến thể", () => {
  assert.deepEqual(snapshotSales({ source: "scan", sales: 300, salesSource: "asin_child", variations: 10 }), { sales: 300, basis: "xray" });
  assert.deepEqual(snapshotSales({ source: "scan", sales: 300, salesSource: "sellersprite", variations: 10 }), { sales: 30, basis: "rough" });
  assert.deepEqual(snapshotSales({ source: "scan", sales: 300, salesSource: "sellersprite", variations: 1 }), { sales: 300, basis: "asin" });
  assert.equal(snapshotSales({ source: "scan", sales: null, salesSource: null, variations: 1 }), null);
});

test("thị trường: biến thể cùng listing tính một lần; lọc theo chữ không phân biệt số nhiều", () => {
  const dup = [m("A1", 80, { reviews: 368 }), m("A2", 90, { reviews: 368 }), m("B", 10)];
  dup[1].title = dup[0].title;
  assert.deepEqual(oneProductEach(dup).map((a) => a.asin), ["A2", "B"]);
  const s = marketStat(dup);
  assert.deepEqual([s.listings, s.strong, s.strongFresh], [2, 1, 1]);
  assert.equal(filterMarket([m("X", 1, { title: "Gun Lovers Cup" })], { text: "gun lover|ammo" }).length, 1);
  assert.equal(matcher("gun lover")("lover only"), false);
  assert.deepEqual(filterMarket([m("X", 1), m("Y", 1)], { text: "hunting", exclude: ["X"] }).map((a) => a.asin), ["Y"]);
});

test("mùa vụ: đỉnh so với tháng thường, hạn lên kệ trước đỉnh 3 tháng", () => {
  const months = Array.from({ length: 12 }, (_, i) => ({ month: `2026-${String(i + 1).padStart(2, "0")}`, volume: i === 5 ? 9000 : 700 }));
  const s = seasonOf(months)!;
  assert.deepEqual([s.peakMonth, s.seasonal, s.usual], [6, true, 700]);
  assert.deepEqual(launchBy(s, new Date("2026-12-24")), { by: "3/2027", late: false });
  assert.equal(launchBy(s, new Date("2026-05-01"))!.late, true);
  assert.equal(seasonOf(months.slice(0, 5)), null);
  assert.equal(launchBy({ ...s, seasonal: false }, new Date("2026-12-24")), null);
});

test("chấm: một cổng fail → chưa đủ căn cứ; cả ba pass → nên làm", () => {
  const [win] = pairsOf(analyzeProducts([row("A", { cells: [[10, 60, 300, 100]] })], 2026, 11), 11);
  const kw = (volume: number | null) => [{ keyword: "k", volume, trend: null, competing: null, fetchedAt: null, months: [] }];
  const market = marketStat(["1", "2", "3", "4", "5"].map((a) => m(a, 60)));
  assert.equal(decide([ownGate([win]), marketGate(market), searchGate(kw(5000))]), "Nên làm");
  assert.equal(decide([ownGate([win]), marketGate(market), searchGate(kw(400))]), "Test nhỏ");
  assert.equal(decide([ownGate([win]), marketGate(market), searchGate(kw(null))]), "Chưa đủ căn cứ");
  assert.equal(ownGate([]).state, "fail");
  assert.equal(ownGate([win], { win: 0, tested: 6 }).state, "weak");
  assert.equal(ownGate([win], undefined, { win: 0, tested: 0 }).state, "weak");
  assert.match(ownGate([win], undefined, { win: 0, tested: 3 }).note, /thử 3 cặp/);
  assert.equal(ownGate([win], undefined, { win: 1, tested: 3 }).state, "pass");
  assert.equal(marketGate(market, false).state, "weak");
  assert.deepEqual(trackRecord([win], "phoi", "Bullet Tumbler"), { win: 1, tested: 1 });
});

test("H10 lấy tháng 12 bị phồng: chấm theo tháng thường", () => {
  const months = Array.from({ length: 12 }, (_, i) => ({ month: `2026-${String(i + 1).padStart(2, "0")}`, volume: i === 11 ? 9000 : 400 }));
  const k = { keyword: "k", volume: 8000, trend: 300, competing: null, fetchedAt: null, months };
  assert.equal(usualVolume(k), 400);
  assert.equal(usualVolume({ ...k, months: [] }), 2000);
  assert.equal(usualVolume({ ...k, volume: 300 }), 300);
  assert.equal(searchGate([k]).state, "weak");
  assert.equal(searchGate([{ ...k, months: [] }]).state, "pass");
  assert.match(searchGate([{ ...k, volume: 200 }]).note, /đỉnh tháng 12/);
});

test("ipRiskOf: chặn đội thể thao / thương hiệu, không chặn chủ đề thường", () => {
  for (const name of ["milwaukee baseball", "new york knicks", "Disney princess"]) assert.match(ipRiskOf(name) ?? "", /^Bản quyền/);
  for (const name of ["bald eagle", "baseball mom", "lavender"]) assert.equal(ipRiskOf(name), null);
});

test("appReport: giữ đủ mẫu đã đếm, bỏ mẫu yếu, chia đúng ba phần", () => {
  const products = analyzeProducts([row("WIN", { cells: [[5, 40, 200, 100], [10, 20, 60, 50]] })], 2026, 11);
  const pairs = pairsOf(products, 11);
  const stat = marketStat([...Array.from({ length: 12 }, (_, i) => m(`S${i}`, 60 + i, { title: `Marine &amp; gift ${i}` })), m("WEAK", 5, { price: -1 })], 300);
  const pass = { state: "pass" as const, note: "" };
  const idea = (direction: ScoredIdea["direction"], niche: string): ScoredIdea => ({
    direction, niche, phoi: "bullet tumbler", basedOn: [], market: {}, keywords: [], reason: "", plan: [], risk: "", base: pairs,
    record: { phoi: { win: 1, tested: 1 }, niche: { win: 1, tested: 1 } }, stat, keywordInfo: [], gates: { own: pass, market: pass, search: pass },
    decision: "Nên làm", season: null, seasonKeyword: null, launch: null,
  });
  const r = appReport({
    store: "X", year: 2026, lastMonth: 11, generatedAt: "", phoi: [], rejected: [], notes: "",
    ideas: [idea("phoi_moi", "a"), idea("ngach_moi", "b"), idea("hien_co", "marine")],
  }, products, pairs, new Map([["S11", "https://x/i.jpg"]]), "2026-12-16");
  assert.equal(r.products.win, 1);
  assert.equal(r.wins.length, 1);
  assert.equal(r.ideas[0].samples.length, 12);
  assert.equal(r.ideas[0].strong, 12);
  assert.deepEqual([r.ideas[0].samples[0].title, r.ideas[0].samples[0].image], ["Marine & gift 11", "https://x/i.jpg"]);
  assert.equal(r.ideas[0].ownPrice, 20);
  assert.deepEqual(ideaSections(r.ideas).map((s) => s.ideas[0].niche), ["marine", "b", "a"]);
});
