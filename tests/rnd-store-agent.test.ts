import assert from "node:assert/strict";
import test from "node:test";
import { asksForGift, demandWords as wordsOf, hasBuyers, iqOf, pageBuyers } from "../lib/rnd/store-agent/core";
import {
  analyzeProducts, closeSearchGate, crowdCount, crowdGate, decideIdea, demandGate, demandGroup, demandTerms, demandWords, filterMarket, isClose, launchBy, likeGate, keywordKey, marketGate, marketStat, matcher, materialOf, oneProductEach, overclaim,
  ownGate, pageOneOf, refPicks, seenOnPages, withBought, pairsOf, phoiPrice, proven, sameDesigns, sameKeywords, sameKind, samePriceClass, searchGate, seasonKeywordOf, seasonOf, snapshotSales, soldText, targetCrowdGate, targetGate, thinSlots, trackRecord, usualVolume,
  type KeywordInfo, type LikeRecord, type MarketAsin, type PageHit, type PageOne, type ProductRow, type TargetStat,
} from "../lib/rnd/store-agent/core";
import { monthlyVolume } from "../lib/helium10-volume-history";
import { appReport, chartKeywords, ideaSections, type AppReport } from "../lib/rnd/store-agent/app-report";
import type { ScoredIdea } from "../lib/rnd/store-agent/report";
import { ipRiskOf } from "../lib/rnd/ip-risk";
import { parseCustomersSay } from "../lib/niche-research/amazon-reviews";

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
  assert.deepEqual(snapshotSales({ source: "scan", sales: 300, salesSource: "sellersprite", variations: 10 }), { sales: 30, basis: "rough", group: { sales: 300, variations: 10 } });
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
  const year = (volume: number) => Array.from({ length: 12 }, (_, i) => ({ month: `2026-${String(i + 1).padStart(2, "0")}`, volume }));
  const kw = (volume: number | null) => [{ keyword: "k", volume, trend: null, competing: null, fetchedAt: null, months: volume ? year(volume) : [] }];
  const market = marketStat(["1", "2", "3", "4", "5"].map((a) => m(a, 60)));
  assert.equal(decideIdea({ own: ownGate([win]), market: marketGate(market), search: searchGate(kw(5000)) }, false), "Nên làm");
  assert.equal(decideIdea({ own: ownGate([win]), market: marketGate(market), search: searchGate(kw(400)) }, false), "Test nhỏ");
  assert.equal(decideIdea({ own: ownGate([win]), market: marketGate(market), search: searchGate(kw(null)) }, false), "Chưa đủ căn cứ");
  assert.equal(ownGate([]).state, "fail");
  assert.equal(ownGate([win], { win: 0, tested: 6 }).state, "weak");
  assert.equal(ownGate([win], undefined, { win: 0, tested: 0 }).state, "weak");
  assert.match(ownGate([win], undefined, { win: 0, tested: 3 }).note, /thử 3 cặp/);
  assert.equal(ownGate([win], undefined, { win: 1, tested: 3 }).state, "pass");
  assert.equal(marketGate(market, false).state, "weak");
  // Đồ gỗ, nhựa bán được không làm phôi kính đạt; không có gì cả thì vẫn là chưa đủ căn cứ
  assert.equal(marketGate(marketStat([]), true, 15).state, "weak");
  assert.equal(marketGate(marketStat([]), true, 0).state, "fail");
  assert.equal(marketGate(market, true, 15).state, "pass");
  assert.deepEqual([materialOf("glass ornament"), materialOf("scented candle")], ["glass", null]);
  assert.deepEqual(trackRecord([win], "phoi", "Bullet Tumbler"), { win: 1, tested: 1 });
});

test("H10 lấy tháng 12 bị phồng: chấm theo tháng thường", () => {
  const months = Array.from({ length: 12 }, (_, i) => ({ month: `2026-${String(i + 1).padStart(2, "0")}`, volume: i === 11 ? 9000 : 400 }));
  const k = { keyword: "k", volume: 8000, trend: 300, competing: null, fetchedAt: null, months };
  assert.equal(usualVolume(k), 400);
  // Chưa đủ 12 tháng thì là chưa biết, không ước từ phần tăng 30 ngày
  assert.equal(usualVolume({ ...k, months: [] }), 0);
  assert.equal(usualVolume({ ...k, volume: 300 }), 300);
  assert.equal(searchGate([k]).state, "weak");
  assert.deepEqual(searchGate([{ ...k, months: [] }]), { state: "weak", note: "Lúc tra 8,000 lượt, chưa đủ 12 tháng để biết tháng thường" });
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
    ideas: [idea("phoi_moi", "a"), idea("ghep_win", "c"), idea("ngach_moi", "b"), idea("hien_co", "marine")],
  }, products, pairs, new Map([["S11", "https://x/i.jpg"]]), "2026-12-16");
  assert.equal(r.products.win, 1);
  assert.equal(r.wins.length, 1);
  assert.equal(r.ideas[0].samples.length, 12);
  assert.equal(r.ideas[0].strong, 12);
  assert.deepEqual([r.ideas[0].samples[0].title, r.ideas[0].samples[0].image], ["Marine & gift 11", "https://x/i.jpg"]);
  assert.equal(r.ideas[0].ownPrice, 20);
  assert.deepEqual(ideaSections(r.ideas).map((s) => s.ideas.map((i) => i.niche)), [["marine"], ["b"], ["a", "c"]]);
});

const word = (keyword: string, volume: number, trend: number | null = 0): KeywordInfo => ({ keyword, volume, trend, competing: null, fetchedAt: null, months: [] });

test("thị trường: biến thể chỉ khác con số tính một lần, hàng khác nhau trùng số review thì không gộp", () => {
  const variants = [
    m("Y50", 300, { reviews: 719, pt: "ornament", title: "50th Wedding Anniversary Ornament Gifts for Couple" }),
    m("Y60", 200, { reviews: 719, pt: "ornament", title: "Gifts for Couple 60th Wedding Anniversary Ornament" }),
    m("CAT", 90, { reviews: 719, pt: "ornament", title: "Black Cat Christmas Tree Decoration" }),
    m("MUG", 80, { reviews: 719, pt: "mug", title: "50th Wedding Anniversary Ornament Gifts for Couple" }),
  ];
  assert.deepEqual(oneProductEach(variants).map((a) => a.asin), ["Y50", "CAT", "MUG"]);
  // Cùng parent luôn là một listing
  assert.equal(oneProductEach([m("A", 5, { parent: "P" }), m("B", 9, { parent: "P" })]).length, 1);
});

test("mức lượt tìm của store: cộng cả nhóm từ khoá, đạt một nhóm là đủ", () => {
  // Đúng người nhận, bỏ thẻ quà nhà hàng, bỏ từ có trong "not"
  assert.deepEqual(demandWords(["godmother gifts", "goddaughter gifts from godmother", "godmother jewelry dish", "aunt gifts"], { pt: "jewelry dish", text: "godmother" }),
    { item: ["godmother jewelry dish"], gift: ["godmother gifts"] });
  assert.deepEqual(demandWords(["texas roadhouse gift cards", "texas gifts", "boston terrier gifts"], { pt: "mug", text: "texas|boston", not: "terrier" }), { item: [], gift: ["texas gifts"] });
  assert.deepEqual(demandWords(["great grandma gifts", "great gifts for grandma", "gifts for great-grandma"], { pt: "suncatcher", text: '"great grandma"' }), { item: [], gift: ["great grandma gifts", "gifts for great-grandma"] });
  assert.deepEqual(demandWords(["cowboy gifts for men", "cowboys gifts for men"], { pt: "sign", text: "cowboy", not: '"cowboys gifts"|dallas' }), { item: [], gift: ["cowboy gifts for men"] });
  const words = (volumes: number[]) => volumes.map((volume, i) => ({ keyword: `k${i}`, volume, date: "2026-12-24", products: null }));
  const terms = demandTerms({ pt: "jewelry dish", text: "boston | cape cod", not: "terrier" });
  assert.deepEqual([terms.niche, terms.item, terms.not], [["boston", "cape cod"], ["dish", "tray", "holder"], ["terrier"]]);
  const d = (item: number[], gift: number[]) => ({ item: demandGroup(words(item), 5000), gift: demandGroup(words(gift), 10000), from: null, to: null, terms, other: [] });
  // Liệt kê đủ từ đã cộng, nhiều lượt trước, và cộng lại phải khớp tổng
  const sum = demandGroup(words([2500, 3000]), 5000);
  assert.deepEqual([sum.words, sum.total, sum.state, sum.list.map((w) => w.volume)], [2, 5500, "pass", [3000, 2500]]);
  // Chỉ ghi cách gọi có từ khoá thật; chưa có từ nào thì ghi mọi cách đã thử
  const knee = [{ keyword: "knee surgery ornament", volume: 1033, date: null, products: null }];
  assert.deepEqual([demandGroup(knee, 5000, ["knee surgery", "new knee"]).called, demandGroup([], 5000, ["knee surgery", "new knee"]).called], [["knee surgery"], ["knee surgery", "new knee"]]);
  assert.deepEqual([demandGroup(words([600]), 5000), demandGroup([], 5000)].map((g) => g.state), ["fail", "unknown"]);
  const weak = { state: "weak", note: "" } as const;
  assert.equal(demandGate(d([100], [6000, 6000]), weak).state, "pass");
  assert.equal(demandGate(d([5000], []), weak).state, "pass");
  // Từng từ khoá sát có lớn mà cả nhóm chưa tới mức thì vẫn là yếu; không ai tìm thì vẫn rớt
  assert.equal(demandGate(d([900], []), { state: "pass", note: "" }).state, "weak");
  assert.equal(demandGate(d([], []), { state: "fail", note: "" }).state, "fail");
  assert.equal(demandGate(d([100, 200], []), weak).note, "Chưa tới mức store cần. Gọi đúng món: 2 từ khoá, 300 lượt/tháng lúc tra (cần 5,000). Tìm quà: kho chưa có từ khoá nào (cần 10,000)");
});

test("từ khoá sát: phải đúng ngách và gọi tên phôi; từ khoá rộng không đủ để đạt", () => {
  const tray = { pt: "jewelry dish|trinket tray", text: "sister" };
  assert.equal(isClose("sister trinket dish", tray), true);
  assert.equal(isClose("sister birthday gifts", tray), false);
  assert.equal(isClose("mom jewelry dish", tray), false);
  assert.equal(isClose("son in law cup", { pt: "tumbler", niche: "son in law" }), true);
  const flat = (volume: number) => Array.from({ length: 12 }, (_, i) => ({ month: `2026-${String(i + 1).padStart(2, "0")}`, volume: i === 11 ? 6000 : volume }));
  const known = (keyword: string, volume: number, usual = volume) => ({ ...word(keyword, volume), months: flat(usual) });
  assert.equal(closeSearchGate([known("a", 600)], []).state, "pass");
  assert.match(closeSearchGate([known("a", 100)], [known("b", 30000)]).note, /“a” còn nhỏ, 100 lượt vào tháng thường\. Có người tìm quà cho ngách: “b”/);
  // Từ khoá gọi đúng món chưa đủ 12 tháng: chỉ nói số lúc tra, không nói tháng thường
  assert.equal(closeSearchGate([word("a", 545)], [known("b", 30000)]).note, "Từ khoá “a” lúc tra có 545 lượt, chưa đủ 12 tháng để biết tháng thường. Có người tìm quà cho ngách: “b” 30,000 lượt vào tháng thường");
  assert.equal(closeSearchGate([], [word("b", 100)]).state, "fail");
  // Chưa có lịch sử, chưa có xu hướng thì số tháng 12 không được coi là tháng thường
  assert.equal(closeSearchGate([word("a", 900, null)], []).state, "weak");
  // Có từ khoá đủ 12 tháng thì chấm theo nó, không theo biến thể mới chỉ ước tính
  assert.equal(closeSearchGate([{ ...word("a", 5000), months: flat(0) }, word("b", 700)], []).state, "weak");
  // Tháng 12 phồng lên: chấm theo tháng thường, ghi rõ là theo mùa
  const hot = closeSearchGate([known("a", 5000, 200)], []);
  assert.equal(hot.state, "weak");
  assert.match(hot.note, /theo mùa/);
});

test("từ khoá trùng nghĩa chỉ tính một lần, biến thể khác nghĩa thì giữ", () => {
  assert.deepEqual(sameKeywords(["mother of the bride gifts", "mother of the bride gift", "mother of bride gifts"]).length, 2);
  for (const [a, b] of [["5th anniversary card", "5 year anniversary card"], ["italy ornament", "italian christmas ornaments 2026"], ["daughter in law mug", "daughter in law coffee mug"], ["first christmas as grandparents ornament", "grandparents first christmas ornament 2026"]]) {
    assert.equal(keywordKey(a), keywordKey(b));
  }
  assert.deepEqual(sameKeywords(["sister jewelry dish", "sister trinket dish", "5 year anniversary ornament", "50th anniversary ornament", "new home ornament", "first christmas in new home ornament"]), []);
});

test("ngách cùng kiểu: đếm cả ngách thua, bỏ ngách đang xét và ngách chưa có kết quả; cần ≥ 4 và ≥ 3/4 win", () => {
  const win = { cells: [[10, 60, 300, 100]] as Array<[number, number, number, number]> };
  const lose = { cells: [[10, 5, -10, 20]] as Array<[number, number, number, number]> };
  const products = analyzeProducts([
    row("1", { niche: "rome", ...win }), row("2", { niche: "paris", ...win }), row("3", { niche: "seattle", ...win }), row("4", { niche: "kyoto", ...lose }),
    row("5", { niche: "london", listing: "2026-11" }), row("6", { niche: "taco", ...lose }), row("7", { niche: "rome", phoi: "mug", ...lose }), row("8", { niche: "italy", ...win }),
  ], 2026, 11);
  const like = sameKind(pairsOf(products, 11), "địa danh", ["rome", "paris", "seattle", "kyoto", "london", "italy"], "italy", "bullet tumbler");
  assert.deepEqual([like.win, like.tested, like.members.map((x) => x.name)], [3, 4, ["rome", "paris", "seattle", "kyoto"]]);
  assert.equal(proven(like), true);
  assert.equal(likeGate(like, "ngách").state, "pass");
  assert.equal(proven({ ...like, win: 3, tested: 5 }), false);
  assert.equal(likeGate({ ...like, win: 3, tested: 5 }, "ngách").state, "weak");
  assert.equal(likeGate({ ...like, win: 3, tested: 3 }, "ngách").state, "weak");
  assert.equal(sameDesigns(products, "năm lẻ", ["1", "6"]).tested, 2);
});

test("kết luận: ý mới chấm theo đông hay ít người bán, có người bán chạy không cứu được; cặp đang bán chấm theo thị trường", () => {
  const g = (own: string, market: string, search: string, crowd?: string) => ({
    own: { state: own, note: "" }, market: { state: market, note: "" }, search: { state: search, note: "" }, ...(crowd ? { crowd: { state: crowd, note: "" } } : {}),
  }) as Parameters<typeof decideIdea>[0];
  assert.equal(decideIdea(g("pass", "pass", "weak"), true), "Nên làm");
  assert.equal(decideIdea(g("pass", "pass", "weak"), false), "Test nhỏ");
  assert.equal(decideIdea(g("pass", "weak", "pass"), true), "Test nhỏ");
  // Chưa ai bán chạy nhưng còn ít người bán: vẫn nên làm. Có người bán chạy mà đã đông: không làm hoặc chỉ thử một mẫu
  assert.equal(decideIdea(g("pass", "fail", "weak", "pass"), true), "Nên làm");
  assert.equal(decideIdea(g("pass", "pass", "pass", "weak"), true), "Test nhỏ");
  assert.equal(decideIdea(g("pass", "pass", "pass", "fail"), true), "Chưa đủ căn cứ");
  assert.equal(decideIdea(g("pass", "pass", "fail"), true), "Chưa đủ căn cứ");
  const t = (usual: number, close = true) => ({ name: "Năm 5", keyword: "k", usual, strong: 0, listings: 0, close });
  assert.deepEqual([[t(600), t(700)], [t(600), t(10)], [t(10)]].map((x) => targetGate(x).state), ["pass", "weak", "fail"]);
  // Có người tìm quà đúng năm nhưng không gọi tên phôi thì chưa phải từ khoá sát
  assert.equal(targetGate([t(600, false), t(700, false)]).state, "weak");
});

test("mẫu trùng nguyên tiêu đề hoặc rẻ hơn nửa giá store không làm đẹp phép đếm", () => {
  const title = "Something Blue Gift for Bride and Mother Handkerchief";
  assert.deepEqual(oneProductEach([m("A", 90, { title, reviews: 3 }), m("B", 100, { title, reviews: 8 }), m("C", 60, { title, pt: "mug" })]).map((a) => a.asin), ["B", "C"]);
  // Tiêu đề quá ngắn thì hai người bán khác nhau vẫn có thể trùng
  assert.equal(oneProductEach([m("A", 90, { title: "Retirement Ornament" }), m("B", 80, { title: "Retirement Ornament" })]).length, 2);
  const priced = [m("CHEAP", 164, { price: 6.99 }), m("SAME", 80, { price: 12 }), m("UNKNOWN", 70, { price: -1 })];
  assert.deepEqual(samePriceClass(priced, 16).map((a) => a.asin), ["SAME", "UNKNOWN"]);
  assert.equal(samePriceClass(priced, null).length, 3);
  assert.equal(marketStat(priced.slice(1)).medianStrongPrice, 12);
  const pairs = pairsOf(analyzeProducts([row("1", { cells: [[10, 30, 90, 100]] }), row("2", { niche: "navy", cells: [[10, 10, 30, 40]] })], 2026, 11), 11);
  assert.equal(phoiPrice(pairs, "Bullet Tumbler"), 20);
  assert.equal(phoiPrice(pairs, "candle"), null);
});

test("mùa lấy theo từ khoá gọi đúng món, không theo từ khoá quà chung", () => {
  const months = (peak: number, high: number, low: number) => Array.from({ length: 12 }, (_, i) => ({ month: `2026-${String(i + 1).padStart(2, "0")}`, volume: i + 1 === peak ? high : low }));
  const k = (keyword: string, volume: number, history: KeywordInfo["months"]): KeywordInfo => ({ keyword, volume, trend: null, competing: null, fetchedAt: null, months: history });
  const gift = k("retirement gifts for women", 90000, months(5, 119000, 52000));
  const item = k("retirement ornament", 5445, months(12, 5935, 0));
  assert.equal(seasonKeywordOf([k("retired ornament", 700, []), item], [gift])?.keyword, "retirement ornament");
  assert.equal(seasonKeywordOf([k("retired ornament", 700, [])], [gift])?.keyword, "retirement gifts for women");
  assert.equal(seasonKeywordOf([], []), undefined);
});

const like = (win: number, tested: number): LikeRecord => ({ name: "người trong nhà", win, tested, medianProfit: null, members: [] });
const page = (onNiche: number): PageOne => ({ keyword: "niece jewelry dish", date: "2026-12-25", total: 48, onNiche });

test("đông hay ít: dưới 30 mẫu và trang 1 chưa kín thì đậu; đông thì chỉ thử khi store từng thắng ở chỗ đông như vậy", () => {
  assert.equal(crowdGate(29, page(35), null).state, "pass");
  assert.equal(crowdGate(30, page(10), null).state, "fail");
  // Dữ liệu quét đếm ít nhưng trang 1 Amazon đã kín ngách này
  assert.equal(crowdGate(5, page(36), null).state, "fail");
  assert.match(crowdGate(5, page(36), null).note, /chỉ có 5 mẫu nhưng trang 1 Amazon/);
  assert.equal(crowdGate(120, page(40), like(5, 6)).state, "weak");
  assert.equal(crowdGate(120, page(40), like(3, 3)).state, "fail");
  assert.equal(crowdGate(120, page(40), like(2, 8)).state, "fail");
  // Ngách và phôi đều đang win ở store: đông vẫn được thử một mẫu, nhưng không bao giờ thành "đậu"
  assert.equal(crowdGate(120, page(40), null, true).state, "weak");
  assert.match(crowdGate(5, page(36), like(2, 8), true).note, /chỉ thử một mẫu/);
  assert.equal(crowdGate(29, page(35), null, true).state, "pass");
  // Chưa mở trang 1 thì chưa được coi là ít người bán
  assert.equal(crowdGate(3, null, null).state, "weak");
});

test("thêm mẫu cho cặp đang win: đậu khi ít nhất nửa số mẫu đề xuất còn ít người bán", () => {
  const t = (name: string, crowd: number): TargetStat => ({ name, keyword: "k", usual: 0, strong: 0, listings: 0, close: true, crowd });
  assert.equal(targetCrowdGate([t("Năm 12", 4), t("Năm 5", 80)], null).state, "pass");
  assert.equal(targetCrowdGate([t("Năm 12", 4), t("Năm 5", 80), t("Năm 1", 200)], null).state, "weak");
  assert.equal(targetCrowdGate([t("Năm 5", 80)], like(5, 6)).state, "pass");
});

test("trang 1 Amazon: bỏ ô quảng cáo, bỏ trùng, bỏ tiêu đề dính chữ loại trừ", () => {
  const hit = (asin: string, title: string, sponsored = false): PageHit => ({ asin, title, sponsored, priceText: "$9.99", image: "", position: 1 });
  const seen = pageOneOf("first christmas without mom ornament", "2026-12-25", [
    hit("A", "First Christmas Without Mom Ornament"), hit("A", "First Christmas Without Mom Ornament"), hit("B", "First Christmas Without Mom", true),
    hit("C", "First Christmas Without My Appendix Ornament"), hit("D", "Memorial Ornament"),
  ], { text: "first christmas without|memorial", not: "appendix|gallbladder", exclude: ["D"] });
  assert.deepEqual([seen.onNiche, seen.total], [1, 3]);
});

test("trang 1 Amazon: chỉ đếm ô đúng món; tiêu đề không gọi tên món nào thì vẫn tính", () => {
  const hits: PageHit[] = ["Sheriff Desk Plaque Gift", "Funny Sheriff Coffee Mug", "Sheriff Gifts for Men", "Police Officer Plaque", "Sheriff Tumbler 20oz"]
    .map((title, i) => ({ asin: `A${i}`, title, sponsored: false, priceText: "$9.99", image: "", position: i }));
  assert.equal(pageOneOf("sheriff plaque", "2026-12-29", hits, { text: "sheriff", pt: "plaque|desk plaque" }).onNiche, 2);
  assert.equal(pageOneOf("sheriff plaque", "2026-12-29", hits, { text: "sheriff" }).onNiche, 4);
  assert.equal(pageOneOf("nurse suncatcher", "2026-12-29", [{ ...hits[0], title: "Nurse Sun Catcher for Window, Card Included" }], { text: "nurse", pt: "suncatcher" }).onNiche, 1);
});

test("đếm người bán: tính mọi chất liệu, bỏ mẫu dính chữ loại trừ", () => {
  const all = [m("A", 90, { material: "glass" }), m("B", 0, { material: "wood" }), m("C", 60, { title: "Hunting knife holder tumbler" })];
  assert.equal(crowdCount(all, { pt: "tumbler", material: "glass", text: "hunting" }), 3);
  assert.equal(crowdCount(all, { pt: "tumbler", material: "glass", text: "hunting", not: "knife" }), 2);
});

test("tìm khe: chỉ giữ câu gọi đúng tên món, có người tìm, còn dưới 30 mẫu; hàng in tên riêng thì bỏ", () => {
  const dish = (asin: string, who: string) => m(asin, 60, { pt: "jewelry dish", niche: who, title: `${who} jewelry dish ${asin}` });
  const all = [...Array.from({ length: 30 }, (_, i) => dish(`S${i}`, "sister")), dish("N1", "niece")];
  const found = thinSlots(all, [["sister jewelry dish", 9000], ["niece jewelry dish", 700], ["jewelry dish for niece", 400], ["niece dish towels", 5000], ["personalized niece jewelry dish", 800], ["aunt jewelry dish", 50]], "jewelry dish", 300);
  assert.deepEqual(found.map((s) => [s.keyword, s.volume, s.listings]), [["niece jewelry dish", 700, 1]]);
});

test("Customers say: tách tóm tắt, từng ý khen chê và câu trích", () => {
  const got = parseCustomersSay(`Customers say Customers like the gift value. AI Generated from the text of customer reviews
    12 customers mention "Quality" 4 positive 8 negative Customers complain. "Cheap plastic, not glass" Read more " Arrived scratched " Read more 1,204 customers mention "Gift value" 1,200 positive 4 negative Customers like it.`);
  assert.equal(got.summary, "Customers like the gift value.");
  assert.deepEqual(got.aspects.map((a) => [a.name, a.total, a.positive, a.negative]), [["Quality", 12, 4, 8], ["Gift value", 1204, 1200, 4]]);
  assert.deepEqual(got.aspects[0].quotes, ["Cheap plastic, not glass", "Arrived scratched"]);
});

test("số chia đều từ cả nhóm biến thể: in số cả nhóm, không đếm là mẫu bán tốt", () => {
  const rough = m("A", 90, { basis: "rough", group: { sales: 540, variations: 6 } });
  assert.equal(soldText(rough), "Cả nhóm 540 cái/tháng (6 biến thể)");
  assert.equal(soldText(m("B", 1234)), "1,234 cái/tháng");
  assert.equal(soldText(m("C", 50, { basis: "floor" })), "≥ 50 cái/tháng");
  const stat = marketStat([rough, m("B", 60, { price: 12 })]);
  assert.deepEqual([stat.listings, stat.strong, stat.medianStrongPrice, stat.medianPrice], [2, 1, 12, 16]);
});

test("câu nói quá về mẫu của người khác thì bị chặn, câu có chừng mực thì không", () => {
  assert.equal(overclaim("Mẫu nào cũng có đàn guitar"), "Mẫu nào cũng");
  assert.equal(overclaim("Chữ trắng. Toàn trò đùa."), "Toàn");
  assert.equal(overclaim("Gần như không ai vẽ chất liệu của năm đó"), "không ai");
  for (const ok of ["Phần lớn có đàn guitar", "Trong các mẫu đã xem chưa thấy khay ra trường", "Hoàn toàn bằng kính, đóng gói an toàn"]) assert.equal(overclaim(ok), null);
});

const hit = (asin: string, title: string, bought: number | null, priceText = "$14.95"): PageHit => ({ asin, title, priceText, image: "", sponsored: false, position: 1, bought });

test("nhãn bought của Amazon: thay số cả nhóm và số quét thấp hơn, không kéo số quét cao hơn xuống", () => {
  const seen = seenOnPages([hit("A", "x", 50), hit("A", "x", 300, "$9.90"), hit("B", "x", 50), hit("C", "x", null), hit("D", "x", 50)]);
  assert.deepEqual(seen.get("A"), { bought: 300, price: 14.95 });
  const [a, b, c, d] = withBought([
    m("A", 26, { basis: "rough", group: { sales: 591, variations: 23 } }), m("B", 86, { basis: "asin" }), m("C", 12, { basis: "asin" }), m("D", 25, { basis: "asin" }),
  ], seen);
  assert.deepEqual([a.sales, a.basis, a.group], [300, "floor", undefined]);
  assert.deepEqual([b.sales, c.sales, d.sales], [86, 12, 50]);
});

test("mẫu tham khảo: khác phôi thì phải đúng ngách, ngách sát bên thì phải cùng loại món; chỉ mẫu có người mua; bỏ quà ngược chiều và hàng không in được", () => {
  const orn = (asin: string, sales: number, title: string, extra: Partial<MarketAsin> = {}) => m(asin, sales, { pt: "ornament", material: "ceramic", basis: "asin", title, reviews: null, ...extra });
  const r = refPicks([
    orn("KNEE", 60, "New Knee Same Me Ornament"), orn("LEG", 900, "Broken Leg Gingerbread Ornament"), orn("WEAK", 20, "New Knee Snowman Ornament"),
    orn("GROUP", 80, "New Knee Skeleton Dance Ornament", { basis: "rough", group: { sales: 591, variations: 23 } }),
    orn("SHOWN", 70, "Knee Brace Crystal Keepsake", { material: "glass" }),
    ...["one", "two", "three"].map((w, i) => orn(`MUG${i}`, 100 - i, `New knee ${w} coffee cup design number ${w}`, { pt: "mug" })),
  ], [
    hit("PAGE", "Knee Replacement Candle for Recovery", 200), hit("NOLABEL", "New Knee Blanket", null), hit("CHILI", "New Knee Chili Seasoning", 900),
    hit("OLD", "Old World Christmas New Knee Ornament", 400), hit("STOCK", "New Knee Tumbler Import", 400), hit("FAR", "Broken Leg Keychain", 700), hit("BASKET", "New Knee Gift Set", 700),
  ], new Map([["STOCK", { pt: "tumbler", material: "metal", pod: false }], ["BASKET", { pt: "gift set", material: "other", pod: true }]]),
  { text: "new knee|knee replacement|knee brace", near: "broken leg", core: "new knee|knee replacement" }, "ornament", new Set(["SHOWN"]));
  assert.deepEqual(r.same.map((a) => a.asin), ["KNEE", "LEG"]);
  assert.deepEqual(r.other.map((a) => a.asin), ["PAGE", "MUG0", "MUG1"]);
  const niece = refPicks([], [hit("TO", "Niece Gifts from Aunt - Ring Dish", 100), hit("BACK", "Aunt Gifts from Niece, Jewelry Dish", 500)], new Map(), { text: "niece" }, "ring dish|jewelry dish", new Set());
  assert.deepEqual(niece.same.map((a) => [a.asin, a.pt, a.price]), [["TO", "ring dish", 14.95]]);
});

test("câu chấm thị trường ghi rõ chất liệu đã đếm, không để hiểu là cả Amazon", () => {
  assert.equal(marketGate(marketStat([]), true, 0, "glass").note, "Chưa có mẫu kính nào đo được bán từ 50 cái/tháng");
  assert.match(marketGate(marketStat([]), true, 0).note, /^Chưa có mẫu nào đo được/);
});

test("IQ tính đúng như Helium 10 ghi", () => {
  assert.equal(iqOf(86633, 20000), 4332);
  assert.equal(iqOf(505, 0), 0);
  assert.equal(iqOf(null, 1000), null);
  assert.equal(iqOf(900, null), null);
});

test("Lịch sử Helium 10: mỗi tháng lấy điểm cuối", () => {
  const at = (day: string, exact: number | null) => ({ timestamp: Date.parse(day) / 1000, exact });
  const history = monthlyVolume([at("2026-12-19", 1442), at("2026-11-07", 288), at("2026-12-05", 917), at("2026-11-28", 840), at("2026-12-26", null)]);
  assert.deepEqual(history, [{ month: "2026-11", volume: 840 }, { month: "2026-12", volume: 1442 }]);
});

test("Chụp biểu đồ: mỗi ý tối đa 3 từ chính, chỉ lấy từ 500 lượt trở lên", () => {
  const idea = (...words: Array<[string, number | null]>) => ({ keywords: words.map(([keyword, volume]) => ({ keyword, volume })) });
  const report = { ideas: [
    idea(["a", 600], ["b", 9000], ["c", 499], ["d", 700], ["e", 800]),
    idea(["f", 120], ["g", 300], ["h", null]),
    idea(["b", 9000]),
    idea(),
  ] } as unknown as Pick<AppReport, "ideas">;
  assert.deepEqual(chartKeywords(report), ["b", "e", "d"]);
});

test("tìm quà: trang trí xe, trang trí tiệc không phải người đi tìm quà", () => {
  for (const k of ["golf cart christmas decorations", "golf cart decor", "80th birthday decorations", "nurse party decor"]) assert.equal(asksForGift(k), false, k);
  for (const k of ["golf cart gifts", "fox decor", "cat themed decor", "chicago souvenirs", "birthday gift for nurse"]) assert.equal(asksForGift(k), true, k);
  assert.deepEqual(wordsOf(["golf cart decorations kit", "golf cart gifts", "golf cart tumbler"], { text: "golf cart", pt: "tumbler" }), { item: ["golf cart tumbler"], gift: ["golf cart gifts"] });
});

test("người mua: cần ít nhất một bằng chứng; ô trang 1 chỉ tính khi đúng ngách, đúng món", () => {
  const none = { strong: 0, page: 0, paid: 0, paidEnough: 5, proven: false, soldAt: [] };
  assert.equal(hasBuyers(none), false);
  assert.equal(hasBuyers({ ...none, paid: 4 }), false);
  for (const one of [{ strong: 1 }, { page: 1 }, { paid: 5 }, { proven: true }, { soldAt: ["golf"] }]) assert.equal(hasBuyers({ ...none, ...one }), true);
  const hit = (asin: string, title: string, bought: number | null) => ({ asin, title, bought, priceText: "", image: "", sponsored: false, position: 1 });
  const hits = [hit("A", "Golf Cart Tumbler", 40), hit("B", "Insulated Tumbler", 900), hit("C", "Golf Cart Shirt", 300)];
  assert.equal(pageBuyers("golf cart tumbler", hits, { text: "golf cart", pt: "tumbler" }), 0);
  assert.equal(pageBuyers("golf cart tumbler", [...hits, hit("D", "Funny Golf Cart Tumbler", 50)], { text: "golf cart", pt: "tumbler" }), 1);
});
