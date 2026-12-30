import assert from "node:assert/strict";
import test from "node:test";
import type { MarketAsin, PairResult, Verdict } from "../lib/rnd/store-agent/core";
import { kindOf, UNKNOWN_KIND } from "../lib/rnd/store-agent/niche-kinds";
import { askWeak, byNiche, coverageLine, hasEvidence, hasSearchers, undecided, worthAi } from "../lib/rnd/store-agent/coverage";
import { pairId, reviewNeed, splitNiches, type HistoryRow } from "../lib/rnd/store-agent/history";
import { kindRecord, nicheKey, phoiMarket, ruleFromWins, scanStore, type ScanItem } from "../lib/rnd/store-agent/scan";

const pair = (niche: string, phoi: string, verdict: Verdict) => ({ niche, phoi, verdict }) as PairResult;
let id = 0;
const listings = (niche: string, count: number, pt = "ornament"): MarketAsin[] => Array.from({ length: count }, () => {
  id += 1;
  return { asin: `A${id}`, niche, pt, material: "acrylic", form: "flat_2d", title: `${niche} w${id}a w${id}b w${id}c w${id}d w${id}e w${id}f`, sales: 10, basis: "xray", price: 12, reviews: 0, age: 100, parent: null };
});
const rule = { item: 1000, gift: 5000 };
const places = [pair("paris", "glass ornament", "win"), pair("rome", "glass ornament", "win"), pair("london", "glass ornament", "win"), pair("greece", "glass ornament", "win")];
const names = (r: { items: ScanItem[] }) => r.items.map((i) => i.niche).sort();

test("kiểu ngách: con vật, đồ ăn đứng trước địa danh; cách xếp của store được ưu tiên", () => {
  assert.equal(kindOf("german shepherd"), "con vật");
  assert.equal(kindOf("french fries"), "đồ ăn, đồ uống");
  assert.equal(kindOf("nashville"), "địa danh");
  assert.equal(kindOf("mother in law"), "người trong nhà");
  assert.equal(kindOf("qwerty"), UNKNOWN_KIND);
  assert.equal(kindOf("nashville", { "nhạc đồng quê": ["Nashville"] }), "nhạc đồng quê");
});

test("quét: bỏ cặp đã làm, thương hiệu; kiểu hay thua của chính store bị loại, store khác thì không", () => {
  const market = [...listings("miami", 6), ...listings("paris", 6), ...listings("dolly parton", 6), ...listings("golf", 6)];
  const keywords = [["miami ornament", 1200], ["paris ornament", 9000], ["dolly parton ornament", 9000], ["golf ornament", 9000]] as const;
  const badHobby = ["tennis", "fishing", "yoga", "chess"].map((n) => pair(n, "glass ornament", "lose"));
  const goodHobby = ["tennis", "fishing", "yoga", "chess"].map((n) => pair(n, "glass ornament", "win"));
  assert.deepEqual(names(scanStore({ pairs: [...places, ...badHobby], market, keywords, rule })), ["miami"]);
  assert.deepEqual(names(scanStore({ pairs: [...places, ...goodHobby], market, keywords, rule })), ["golf", "miami"]);
});

test("quét: chữ lạ trong từ khoá không được cộng, quà từ người tặng không tính cho người tặng", () => {
  const [item] = scanStore({
    pairs: places, market: listings("dallas", 6), rule,
    keywords: [["dallas ornament", 300], ["dallas cowboys ornament", 9000], ["dallas skyline ornament", 700], ["gifts from dallas", 8000], ["dallas gift cards", 8000]],
  }).items;
  assert.equal(item.item, 300);
  assert.equal(item.gift, 0);
});

test("quét: đã đông chỉ giữ khi store win từ 3/4 ở kiểu đó", () => {
  const market = listings("miami", 40);
  const keywords = [["miami ornament", 5000]] as const;
  assert.deepEqual(names(scanStore({ pairs: places, market, keywords, rule })), ["miami"]);
  const half = [...places.slice(0, 2), pair("london", "glass ornament", "lose"), pair("greece", "glass ornament", "lose")];
  assert.deepEqual(names(scanStore({ pairs: half, market, keywords, rule })), []);
});

test("quét: khay nữ trang không gợi ý cho người nhận là nam", () => {
  const pairs = ["mom", "aunt", "grandma", "daughter"].map((n) => pair(n, "ceramic tray", "win"));
  const r = scanStore({ pairs, market: [...listings("uncle", 6, "mug"), ...listings("niece", 6, "mug")], keywords: [["uncle gifts", 9000], ["niece gifts", 9000]], rule });
  assert.deepEqual(names(r), ["niece"]);
});

test("mức lượt tìm tự tính từ cặp win của store; quá ít cặp thì không đoán", () => {
  const keywords = [["paris ornament", 900], ["rome ornament", 1500], ["london ornament", 2500], ["greece ornament", 4000], ["paris gifts", 1000], ["rome gifts", 3000], ["london gifts", 6000], ["greece gifts", 9000]] as const;
  assert.deepEqual(ruleFromWins(places, keywords), { item: 1500, gift: 3000 });
  assert.equal(ruleFromWins(places.slice(0, 2), keywords), null);
  assert.deepEqual(ruleFromWins(places.map((p, i) => (i ? pair(p.niche, p.phoi, "profit") : p)), keywords), { item: 1500, gift: 3000 });
});

test("lịch sử: cặp đã bỏ chỉ hiện lại khi quá 90 ngày hoặc lượt tìm tăng gấp đôi", () => {
  const at = new Date("2026-12-26");
  const row = (extra: Partial<HistoryRow>): HistoryRow => ({ phoi: "mug", niche_key: "x", status: "rejected", reason: "", first_seen_at: at, reviewed_at: new Date("2026-12-01"), reviewed_metrics: { crowd: 5, item: 800, gift: 0 }, by_team: false, ...extra });
  const now = { crowd: 5, item: 1000, gift: 0 };
  assert.equal(reviewNeed(undefined, now, at), "mới");
  assert.equal(reviewNeed(row({ status: "new" }), now, at), "chưa xét");
  assert.equal(reviewNeed(row({}), now, at), null);
  assert.equal(reviewNeed(row({}), { ...now, item: 1600 }, at), "số đã đổi");
  assert.equal(reviewNeed(row({ reviewed_metrics: { crowd: 5, item: 20, gift: 0 } }), { ...now, item: 60 }, at), null);
  assert.equal(reviewNeed(row({ reviewed_at: new Date("2026-09-01") }), now, at), "bỏ đã lâu");
  for (const status of ["proposed", "approved", "done"] as const) assert.equal(reviewNeed(row({ status }), { ...now, item: 9999 }, at), null);
});

test("lịch sử: tên ngách gộp cách viết, dòng ghi nhiều ngách được tách", () => {
  assert.equal(nicheKey("step mom"), nicheKey("stepmom"));
  assert.notEqual(nicheKey("step mom"), nicheKey("mom"));
  assert.deepEqual(splitNiches("city (Chicago, Boston…)"), ["city", "Chicago", "Boston"]);
});

test("kiểu ngách: nhiều năm cưới chỉ tính một ngách; phôi win chưa khai báo thì báo ra", () => {
  const years = ["10th anniversary", "20th anniversary", "50th anniversary", "wedding anniversary"].map((n) => pair(n, "stone", "win"));
  assert.deepEqual(kindRecord([...years, pair("graduation", "stone", "lose")]).get("cột mốc đời người"), { win: 1, tested: 2 });
  assert.deepEqual(scanStore({ pairs: [pair("cat", "chalkboard eraser", "win")], market: [], keywords: [], rule }).unmapped, ["chalkboard eraser"]);
});

test("quét: không cộng lượt tìm của người nhận khác cùng họ chữ", () => {
  const family = ["aunt", "mom", "niece", "cousin"].map((n) => pair(n, "11oz mug", "win"));
  const [grandma] = scanStore({
    pairs: family, market: listings("grandma", 6, "mug"), rule,
    keywords: [["great grandma gifts", 90000], ["great gifts for grandma", 600], ["grandma gifts", 6000]],
  }).items;
  assert.equal(grandma.gift, 6600);
  const [bride] = scanStore({ pairs: family, market: listings("bride", 6, "mug"), rule, keywords: [["mother in law of the bride gifts", 9000], ["bride mug", 1200], ["bride gifts", 7000]] }).items;
  assert.equal(bride.item, 1200);
  assert.equal(bride.gift, 7000);
});

test("quét: ngách nằm trong nhãn rộng của store thì coi là đã làm", () => {
  const market = [...listings("jamaica", 6), ...listings("miami", 6)];
  const keywords = [["jamaica ornament", 9000], ["miami ornament", 9000]] as const;
  const pairs = [...places, pair("traveling", "glass ornament", "win")];
  assert.deepEqual(names(scanStore({ pairs, market, keywords, rule })), ["jamaica", "miami"]);
  assert.deepEqual(names(scanStore({ pairs, market, keywords, rule, nicheText: { traveling: "italy|jamaica" } })), ["miami"]);
});

test("khép vòng: cặp máy đưa ra phải được giữ, bỏ hoặc để sau", () => {
  const item = (phoi: string, niche: string, direction: ScanItem["direction"] = "ngach_moi") => ({ phoi, niche, direction }) as ScanItem;
  const top = [
    item("glass ornament", "miami"), item("glass ornament", "boston"), item("glass ornament", "chicago"), item("glass ornament", "austin"), item("ceramic ornament", "miami"),
    item("mug", "pickle", "phoi_moi"), item("keychain", "pickle", "phoi_moi"),
  ];
  const report = {
    ideas: [{ phoi: "glass ornament", niche: "miami" }], later: [{ phoi: "glass ornament", niche: "boston" }],
    rejected: [{ phoi: "glass ornament", niche: "city (Chicago, Dallas)", reason: "đông" }, { phoi: "11oz ceramic mug", niche: "pickle", reason: "cốc nặn mới bán" }],
  } as unknown as Parameters<typeof undecided>[1];
  const row = (status: HistoryRow["status"]) => ({ phoi: "glass ornament", niche_key: nicheKey("austin"), status }) as HistoryRow;
  const history = (status: HistoryRow["status"]) => new Map([[pairId("glass ornament", nicheKey("austin")), row(status)]]);
  const left = (status: HistoryRow["status"]) => undecided(top, report, history(status)).map((i) => `${i.niche} × ${i.phoi}`);
  assert.deepEqual(left("rejected"), ["miami × ceramic ornament", "pickle × keychain"]);
  assert.deepEqual(left("new"), ["austin × glass ornament", "miami × ceramic ornament", "pickle × keychain"]);
  assert.equal(coverageLine(undecided(top, report, history("rejected")), top.length), "còn 2/7 cặp máy đưa ra chưa quyết: ngách mới cho phôi đang có 1, thêm phôi cho ngách đang win 1");
});

test("vòng lọc bằng chứng: ít người bán và có một bằng chứng", () => {
  const item = (x: Partial<ScanItem> = {}) => ({ phoi: "glass ornament", niche: "a", direction: "ngach_moi", crowd: 5, enough: true, paid: 0, like: { win: 0, tested: 0 }, ...x }) as ScanItem;
  const strong = { win: 3, tested: 4 };
  assert.equal(hasEvidence(item({ like: { win: 2, tested: 4 }, paid: 4 })), false);
  assert.equal(hasEvidence(item({ like: strong })), true);
  assert.equal(hasEvidence(item({ like: strong, enough: false })), false);
  assert.equal(hasEvidence(item({ like: { win: 2, tested: 4 } })), false);
  // Kiểu ngách chưa thử đủ 4 lần: cần đủ lượt tìm, còn thưa và đã thấy có người mua
  assert.equal(hasEvidence(item()), false);
  assert.equal(hasEvidence(item({ strong: 1 })), true);
  assert.equal(hasEvidence(item({ paid: 1 })), true);
  assert.equal(hasEvidence(item({ strong: 1, enough: false })), false);
  assert.equal(hasEvidence(item({ strong: 1, enough: false, mixed: true })), true);
  assert.equal(hasEvidence(item({ enough: false, mixed: true })), false);
  assert.equal(hasEvidence(item({ strong: 1, crowd: 30 })), false);
  assert.equal(hasEvidence(item({ paid: 5, enough: false })), true);
  assert.equal(hasEvidence(item({ paid: 388, crowd: 30 })), false);
  assert.equal(hasEvidence(item({ direction: "phoi_moi", strongHere: 1, enough: false })), true);
  assert.equal(hasEvidence(item({ direction: "phoi_moi", strongHere: 0, enough: false })), false);
  assert.equal(hasEvidence(item({ direction: "ngach_moi", strongHere: 9, enough: false })), false);
  assert.deepEqual(byNiche([item(), item({ niche: "b" }), item({ phoi: "ornament" })]).map((g) => g.length), [2, 1]);
});

test("lượt tìm: đạt mức quà thì tính khi cũng có người gọi đúng món từ 1/5 mức, mỗi loại hàng một phôi", () => {
  const pairs = ["cat", "dog", "nurse"].map((n) => ({ niche: n, phoi: "glass ornament", verdict: "win", totals: { profit: 100 } }) as PairResult)
    .concat([{ niche: "cat", phoi: "acrylic ornament", verdict: "win", totals: { profit: 50 } } as PairResult]);
  const market = listings("tequila", 6, "mug");
  const mixed = (item: number, gift: number) => scanStore({ pairs, market, keywords: [["tequila ornament", item], ["tequila gifts", gift]], rule: { item: 5000, gift: 10000 }, leads: [], store: "X" }).items
    .filter((i) => i.niche === "tequila" && i.mixed).length;
  assert.deepEqual([mixed(4900, 10200), mixed(4800, 9700), mixed(1100, 12000), mixed(900, 90000), mixed(2000, 3000), mixed(6000, 20000)], [1, 1, 1, 0, 0, 0]);
});

test("lúc lưu ý: thiếu người tìm thì chặn, trừ khi người mua đã rõ", () => {
  const none = { paid: 0, proven: false, strong: 0 };
  assert.equal(hasSearchers({ item: 0, gift: 276 }, rule, none), false);
  assert.equal(hasSearchers({ item: 200, gift: 0 }, rule, none), true);
  assert.equal(hasSearchers({ item: 0, gift: 5000 }, rule, none), true);
  assert.equal(hasSearchers({ item: 0, gift: 0 }, rule, { ...none, paid: 5 }), true);
  assert.equal(hasSearchers({ item: 0, gift: 0 }, rule, { ...none, strong: 2 }), false);
  assert.equal(hasSearchers({ item: 0, gift: 0 }, rule, { ...none, strong: 3 }), true);
});

test("chỉ đưa AI nhóm tốt: lượt tìm quà chung không đủ", () => {
  const item = (x: Partial<ScanItem> = {}) => ({ direction: "phoi_moi", like: { win: 0, tested: 0 }, item: 0, gift: 99999, paid: 0, strongHere: 9, ...x }) as ScanItem;
  assert.equal(worthAi(item(), rule), false);
  assert.equal(worthAi(item({ item: 100 }), rule), true);
  assert.equal(worthAi(item({ item: 100, gift: 0, strongHere: 1 }), rule), false);
  assert.equal(worthAi(item({ paid: 5 }), rule), true);
  assert.equal(worthAi(item({ like: { win: 3, tested: 4 } as ScanItem["like"] }), rule), true);
  for (const x of [{ direction: "them_mau" as const }, { reopened: true }, { waiting: true }]) assert.equal(worthAi(item(x), rule), true);
});

test("cặp yếu chưa tra câu ngách + món thì phải tra; tra rồi thì thôi", () => {
  const weak = [{ niche: "wife", phoi: "bowl", item: 0, gift: 9 }, { niche: "singer", phoi: "11oz ceramic mug", item: 0, gift: 9 }, { niche: "nurse", phoi: "bowl", item: 300, gift: 0 }] as ScanItem[];
  const asks = askWeak(weak, { singer: 'singer|"karaoke"' }, new Set(["wife bowl"]));
  assert.deepEqual(asks.map((u) => u.niche), ["singer"]);
  assert.ok(asks[0].ask.includes("singer mug") && asks[0].ask.includes("karaoke mug"));
});

test("phôi mang tên chất liệu vẫn tìm đúng món trên Amazon; dòng mới không giành phôi cũ", () => {
  assert.deepEqual(phoiMarket("resin")?.say, ["figurine", "statue"]);
  assert.equal(phoiMarket("resin")?.fresh, undefined);
  assert.equal(phoiMarket("book nook")?.fresh, "book nook");
  assert.equal(phoiMarket("graduation stole")?.pt[0], "graduation stole");
  assert.equal(phoiMarket("resin ornament")?.fresh, "ornament");
  assert.equal(phoiMarket("stone")?.fresh, "desk plaque");
});
