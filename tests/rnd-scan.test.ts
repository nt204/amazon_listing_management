import assert from "node:assert/strict";
import test from "node:test";
import type { MarketAsin, PairResult, Verdict } from "../lib/rnd/store-agent/core";
import { kindOf, UNKNOWN_KIND } from "../lib/rnd/store-agent/niche-kinds";
import { reviewNeed, splitNiches, type HistoryRow } from "../lib/rnd/store-agent/history";
import { kindRecord, nicheKey, ruleFromWins, scanStore, shortlist, type ScanItem } from "../lib/rnd/store-agent/scan";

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

test("rút gọn: chừa chỗ cho kiểu thử mới", () => {
  const make = (lane: "win" | "thu", n: number) => Array.from({ length: n }, (_, i) => ({ lane, phoi: `p${i % 5}`, kind: `k${i % 7}`, niche: `${lane}${i}`, like: { win: 4, tested: 4 } }) as ScanItem);
  const top = shortlist([...make("win", 200), ...make("thu", 200)], 100);
  assert.equal(top.length, 100);
  assert.equal(top.filter((i) => i.lane === "thu").length, 30);
  assert.equal(shortlist([...make("win", 10), ...make("thu", 200)], 100).length, 100);
});

test("mức lượt tìm tự tính từ cặp win của store; quá ít cặp thì không đoán", () => {
  const keywords = [["paris ornament", 900], ["rome ornament", 1500], ["london ornament", 2500], ["greece ornament", 4000], ["paris gifts", 1000], ["rome gifts", 3000], ["london gifts", 6000], ["greece gifts", 9000]] as const;
  assert.deepEqual(ruleFromWins(places, keywords), { item: 1500, gift: 3000 });
  assert.equal(ruleFromWins(places.slice(0, 2), keywords), null);
  assert.deepEqual(ruleFromWins(places.map((p, i) => (i ? pair(p.niche, p.phoi, "profit") : p)), keywords), { item: 1500, gift: 3000 });
});

test("lịch sử: cặp đã bỏ chỉ hiện lại khi quá 90 ngày hoặc lượt tìm tăng gấp đôi", () => {
  const at = new Date("2026-12-26");
  const row = (extra: Partial<HistoryRow>): HistoryRow => ({ phoi: "mug", niche_key: "x", status: "rejected", reason: "", first_seen_at: at, reviewed_at: new Date("2026-12-01"), reviewed_metrics: { crowd: 5, item: 800, gift: 0 }, ...extra });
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
  assert.deepEqual(scanStore({ pairs: [pair("cat", "book nook", "win")], market: [], keywords: [], rule }).unmapped, ["book nook"]);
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
