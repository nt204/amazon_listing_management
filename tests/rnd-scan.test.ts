import assert from "node:assert/strict";
import test from "node:test";
import type { MarketAsin, PairResult, Verdict } from "../lib/rnd/store-agent/core";
import { kindOf, UNKNOWN_KIND } from "../lib/rnd/store-agent/niche-kinds";
import { scanStore, shortlist, type ScanItem } from "../lib/rnd/store-agent/scan";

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
  assert.deepEqual(names(scanStore({ pairs: [...places, ...goodHobby], market, keywords, rule, skip: [{ niche: "Miami", phoi: "glass ornament" }] })), ["golf"]);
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
});
