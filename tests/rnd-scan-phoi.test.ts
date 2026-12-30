import assert from "node:assert/strict";
import test from "node:test";
import type { AppIdea, AppReport } from "../lib/rnd/store-agent/app-report";
import type { MarketAsin, PairResult, Verdict } from "../lib/rnd/store-agent/core";
import { reviewReport } from "../lib/rnd/store-agent/review";
import { phoiMarket, scanStore, type ScanItem } from "../lib/rnd/store-agent/scan";
import { hasEvidence } from "../lib/rnd/store-agent/coverage";
import { phoiSource, samePhoi } from "../lib/rnd/store-agent/phoi-source";
import { mergeScans, scanPhoi } from "../lib/rnd/store-agent/scan-phoi";

const pair = (niche: string, phoi: string, verdict: Verdict, profit = 100) => ({ niche, phoi, verdict, totals: { profit } }) as PairResult;
let id = 0;
const listings = (niche: string, count: number, pt: string, sales = 10): MarketAsin[] => Array.from({ length: count }, () => {
  id += 1;
  return { asin: `P${id}`, niche, pt, material: "", form: "", title: `${niche} v${id}a v${id}b v${id}c v${id}d v${id}e v${id}f`, sales, basis: "xray", price: 12, reviews: 0, age: 100, parent: null };
});
const rule = { item: 1000, gift: 5000 };
const show = (items: ScanItem[]) => items.map((i) => `${i.niche} × ${i.phoi}`).sort();
const base = { keywords: [] as Array<readonly [string, number]>, market: [] as MarketAsin[], rule };

test("thêm phôi: ngách đang win được xét với món store chưa làm; ngách chưa win thì không", () => {
  const r = scanPhoi({ ...base, pairs: [pair("firefighter", "bullet tumbler", "win"), pair("golf", "bullet tumbler", "lose")], keywords: [["firefighter whiskey glass", 1500], ["golf whiskey glass", 9000]] });
  assert.deepEqual(show(r.items), ["firefighter × whiskey glass"]);
  const [i] = r.items;
  assert.deepEqual([i.direction, i.winsOn, i.item, i.enough, i.strong], ["phoi_moi", ["bullet tumbler"], 1500, true, null]);
});

test("thêm phôi: chưa có câu tìm nhưng ngách đang mua món đó thì vẫn đưa ra; số bán chia đều không tính", () => {
  const pairs = [pair("veteran", "bullet tumbler", "win")];
  assert.deepEqual(show(scanPhoi({ ...base, pairs, market: listings("veteran", 2, "blanket", 80) }).items), ["veteran × blanket"]);
  assert.deepEqual(show(scanPhoi({ ...base, pairs, market: listings("veteran", 1, "blanket", 80) }).items), ["veteran × blanket"]);
  assert.deepEqual(show(scanPhoi({ ...base, pairs, market: listings("veteran", 2, "blanket", 40) }).items), []);
  assert.deepEqual(show(scanPhoi({ ...base, pairs, market: listings("veteran", 2, "blanket", 80).map((a) => ({ ...a, basis: "rough" as const })) }).items), []);
});

test("thêm phôi: phôi đang win là ghép, cặp đã làm bỏ, phôi thử nhiều mà chưa từng win bỏ", () => {
  const pairs = [
    pair("nurse", "11oz mug", "win"), pair("teacher", "bullet tumbler", "win"),
    ...["cat", "dog", "golf", "tennis"].map((n) => pair(n, "acrylic suncatcher", "lose")),
  ];
  const keywords = [["nurse tumbler", 2000], ["nurse mug", 2000], ["teacher mug", 2000], ["nurse suncatcher", 9000]] as const;
  const r = scanPhoi({ ...base, pairs, keywords });
  assert.deepEqual(show(r.items), ["nurse × bullet tumbler", "teacher × 11oz mug"]);
  assert.ok(r.items.every((i) => i.direction === "ghep_win"));
  assert.equal(r.steps.neverWon, 2);
});

test("thêm phôi: đã đông thì bỏ, trừ khi khách đã gõ rồi mua", () => {
  const pairs = [pair("nurse", "11oz mug", "win"), pair("teacher", "bullet tumbler", "lose")];
  const market = listings("nurse", 40, "tumbler");
  const keywords = [["nurse tumbler", 5000]] as const;
  assert.deepEqual(show(scanPhoi({ ...base, pairs, market, keywords }).items), []);
  const r = scanPhoi({ ...base, pairs, market, keywords, paid: (n, p) => (n === "nurse" && p === "bullet tumbler" ? 6 : 0) });
  assert.deepEqual(r.items.map((i) => [i.niche, i.lane, i.paid, i.crowd]), [["nurse", "mua", 6, 40]]);
});

test("thêm phôi: nhiều năm cưới là một ngách, tên lấy theo cặp lãi nhất; khay nữ trang không cho bố", () => {
  const pairs = [pair("20th anniversary", "stone", "win", 50), pair("50th anniversary", "stone", "win", 900), pair("dad", "11oz mug", "win")];
  const r = scanPhoi({ ...base, pairs, keywords: [["50th anniversary wine glass", 2000], ["dad jewelry tray", 9000]] });
  assert.equal(r.steps.niches, 2);
  assert.deepEqual(show(r.items), ["50th anniversary × wine glass"]);
});

test("thêm phôi: dùng cách khách gọi ngách; món chưa khai báo thì báo ra", () => {
  const r = scanPhoi({ ...base, pairs: [pair("slp teacher", "11oz mug", "win")], nicheText: { "slp teacher": "slp|speech therapist" }, keywords: [["slp keychain", 700], ["speech therapist keychain", 600]], market: listings("slp", 3, "air freshener", 90) });
  assert.deepEqual(r.items.map((i) => [i.phoi, i.item]), [["keychain", 1300]]);
  assert.deepEqual(r.unlisted, [{ pt: "air freshener", niches: ["slp teacher"] }]);
});

test("bảng phôi: dòng mới không cướp phôi cũ", () => {
  const pt = (phoi: string) => phoiMarket(phoi)?.pt[0];
  assert.deepEqual(["car coaster", "coaster", "wallet card", "glass ornament", "20oz tumbler", "34oz bullet tumbler"].map(pt), ["car coaster", "coaster", "card", "ornament", "tumbler", "tumbler"]);
});

test("ngách mới: cặp khách đã mua không bị bỏ vì đông, ít người tìm hay kiểu hay thua; ít đơn thì vẫn bỏ", () => {
  const pairs = [...["paris", "rome", "london"].map((n) => pair(n, "glass ornament", "win")), ...["tennis", "fishing", "yoga", "chess"].map((n) => pair(n, "glass ornament", "lose"))];
  const market = [...listings("golf", 40, "ornament"), ...listings("nurse", 40, "ornament")];
  const run = (orders: number) => scanStore({ ...base, pairs, market, paid: (n) => (n === "golf" ? orders : 0) }).items;
  assert.deepEqual(run(5).map((i) => [i.niche, i.lane, i.paid]), [["golf", "mua", 5]]);
  assert.deepEqual(run(4), []);
});

test("ngách mới: chữ khách gõ rồi mua thành ngách để xét, kể cả khi thị trường chưa có tên này; đã làm hoặc thương hiệu thì không", () => {
  const pairs = ["paris", "rome", "london"].map((n) => pair(n, "glass ornament", "win"));
  const leads = [["tromso", 8], ["paris", 20], ["dolly parton", 20], ["bergen", 2]].map(([word, orders]) => ({ phoi: "glass ornament", word: String(word), orders: Number(orders) }));
  const r = scanStore({ ...base, pairs, leads: [...leads, { phoi: "11oz mug", word: "oslo", orders: 9 }] });
  assert.deepEqual(r.items.map((i) => [i.niche, i.paid, i.strong, i.direction]), [["tromso", 8, null, "ngach_moi"]]);
});

test("tên hãng, tên store không phải ngách: bỏ ở cả hai chiều quét và báo ra; tên giống mà khác nghĩa thì giữ", () => {
  const pairs = ["paris", "rome", "london"].map((n) => pair(n, "bullet tumbler", "win"));
  const leads = ["yeti", "stanley deer", "limima", "tromso"].map((word) => ({ phoi: "bullet tumbler", word, orders: 20 }));
  const market = [...listings("tesla", 6, "tumbler"), ...listings("nikola tesla", 6, "tumbler"), ...listings("golf", 6, "tumbler")];
  const keywords = [["tesla tumbler", 9000], ["nikola tesla tumbler", 9000], ["golf tumbler", 9000]] as const;
  const r = scanStore({ ...base, pairs, market, keywords, leads, store: "LIMIMA" });
  assert.deepEqual(r.items.map((i) => i.niche).sort(), ["golf", "nikola tesla", "tromso"]);
  assert.deepEqual(r.makers, ["limima", "stanley deer", "tesla", "yeti"]);
  const won = [pair("yeti", "bullet tumbler", "win"), pair("firefighter", "bullet tumbler", "win")];
  assert.deepEqual(show(scanPhoi({ ...base, pairs: won, keywords: [["yeti whiskey glass", 9000], ["firefighter whiskey glass", 1500]] }).items), ["firefighter × whiskey glass"]);
});

test("gộp hai chiều: cặp trùng giữ bên thêm phôi", () => {
  const a = { phoi: "11oz mug", niche: "step mom", direction: "ghep_win" } as ScanItem;
  const merged = mergeScans([a], [{ phoi: "11oz mug", niche: "stepmom", direction: "ngach_moi" } as ScanItem, { phoi: "11oz mug", niche: "aunt", direction: "ngach_moi" } as ScanItem]);
  assert.deepEqual(merged.map((i) => [i.niche, i.direction]), [["step mom", "ghep_win"], ["aunt", "ngach_moi"]]);
});

test("soát mục để sau: phải ghi còn thiếu gì, không nằm hai nơi; lý do chưa quyết được không để ở loại", () => {
  const report = (o: Partial<AppReport>) => ({ store: "X", year: 2026, lastMonth: 11, marketDate: "2026-12-25", notes: "Số bán dừng ở tháng 11.", generatedAt: "2026-12-26T00:00:00Z", ideas: [], rejected: [], ...o }) as unknown as AppReport;
  const problems = (o: Partial<AppReport>) => reviewReport(report(o)).map((i) => i.problem).join("\n");
  const later = { niche: "firefighter", phoi: "whiskey glass", reason: "Lính cứu hoả đang mua ly của store.", missing: "Xưởng làm ly và giá vốn." };
  assert.equal(problems({ later: [later] }), "");
  assert.match(problems({ later: [{ ...later, missing: " " }] }), /missing/);
  assert.match(problems({ later: [later], rejected: [{ niche: "firefighter", phoi: "whiskey glass", reason: "Đã đông." }] }), /để sau vừa nằm trong danh sách loại/);
  assert.match(problems({ later: [later], ideas: [{ niche: "firefighter", phoi: "whiskey glass", label: "Test nhỏ", reason: "", risk: "", plan: [] } as unknown as AppIdea] }), /đang giữ vừa nằm trong mục để sau/);
  assert.match(problems({ rejected: [{ niche: "golf", phoi: "whiskey glass", reason: "Chưa có nguồn ly." }] }), /chuyển sang "later"/);
  assert.equal(problems({ rejected: [{ niche: "golf", phoi: "whiskey glass", reason: "Trang 1 đã kín." }] }), "");
});

test("thêm phôi: đủ người tìm quà mà kho chưa có câu gọi đúng món là chưa biết, không phải ít người tìm; đã tra rồi thì thôi", () => {
  const pairs = [pair("nurse", "11oz mug", "win"), pair("teacher", "whiskey glass", "win")];
  const keywords = [["nurse gifts", 9000], ["teacher mug", 1500]] as const;
  const run = (asked?: string[]) => scanPhoi({ ...base, pairs, keywords, asked: new Set(asked) });
  const r = run();
  assert.deepEqual(r.unknown.map((u) => [u.niche, u.phoi, u.gift, u.ask[0]]), [["nurse", "whiskey glass", 9000, "nurse whiskey glass"]]);
  assert.equal(r.steps.unknown, 1);
  assert.deepEqual(run(r.unknown[0].ask).unknown, []);
});

test("thêm phôi: đã đông mà ngách và phôi đều đang win thì đưa ra để thử một mẫu, món chưa win thì không", () => {
  const pairs = [pair("nurse", "11oz mug", "win"), pair("teacher", "bullet tumbler", "win")];
  const market = [...listings("nurse", 40, "tumbler", 80), ...listings("nurse", 40, "blanket", 80)];
  const { items } = scanPhoi({ ...base, pairs, market });
  assert.deepEqual(show(items), ["nurse × bullet tumbler"]);
  assert.equal(hasEvidence(items[0]), true);
  assert.equal(hasEvidence({ ...items[0], direction: "phoi_moi" }), false);
  assert.equal(hasEvidence({ ...items[0], strongHere: 0, enough: false }), false);
});

test("thêm phôi: món chưa khai báo mà từ hai ngách đang win có mua thì quét luôn; tên gom nhiều món và tên thuộc họ đã khai báo thì không", () => {
  const pairs = [pair("nurse", "11oz mug", "win"), pair("teacher", "11oz mug", "win"), pair("golf", "11oz mug", "win"), pair("teacher", "sticker", "done" as Verdict)];
  const market = ["sticker", "gift basket", "coffee mug"].flatMap((pt) => [...listings("nurse", 2, pt, 80), ...listings("teacher", 2, pt, 80), ...(pt === "sticker" ? listings("golf", 1, pt, 80) : [])]);
  const r = scanPhoi({ ...base, pairs, market });
  assert.deepEqual([r.auto, r.unlisted], [["sticker"], []]);
  assert.deepEqual(r.items.filter((i) => i.phoi === "sticker").map((i) => [i.niche, i.direction, i.strongHere]), [["nurse", "phoi_moi", 2]]);
  assert.ok(r.items.filter((i) => i.phoi === "sticker").every((i) => hasEvidence(i)));
  assert.ok(!r.items.some((i) => ["gift basket", "coffee mug"].includes(i.phoi)));
});

test("mang món bán được sang ngách cùng kiểu: cần hai ngách nguồn còn ít người bán, ngách đích chưa ai bán mạnh", () => {
  const pairs = ["cat", "dog", "horse", "nurse"].map((n) => pair(n, "bullet tumbler", "win"));
  const two = [...listings("cat", 2, "sticker", 80), ...listings("dog", 2, "sticker", 80)];
  const wanted = [["horse gift", 6000]] as const;
  const carried = (market: MarketAsin[], keywords: ReadonlyArray<readonly [string, number]> = wanted) => scanPhoi({ ...base, pairs, market, keywords }).items.filter((i) => i.soldAt);
  const [horse, ...rest] = carried(two);
  assert.deepEqual([horse.niche, horse.phoi, horse.direction, [...horse.soldAt!].sort(), rest.length], ["horse", "sticker", "phoi_moi", ["cat", "dog"], 0]);
  assert.ok(hasEvidence(horse));
  assert.deepEqual(carried(two, []), []);
  assert.deepEqual(carried(two, [["horse gift", 4000]]), []);
  assert.equal(carried(two, [["horse sticker", 300]]).length, 1);
  assert.deepEqual(carried(two.slice(0, 2)), []);
  assert.deepEqual(carried([...two, ...listings("dog", 40, "sticker")]), []);
  assert.deepEqual(carried([...two, ...listings("horse", 40, "sticker")]), []);
});

test("phôi có sẵn chưa: store đã làm, store khác đang làm, công ty chưa làm", () => {
  const owners = [{ store: "A", phoi: "11oz ceramic mug" }, { store: "A", phoi: "candle holder" }, { store: "B", phoi: "ceramic ornament" }, { store: "C", phoi: "ceramic ornament" }, { store: "B", phoi: "sticker" }];
  assert.deepEqual(phoiSource("mug", "A", owners), { level: 1 });
  assert.deepEqual(phoiSource("ceramic ornament", "A", owners), { level: 2, stores: ["B", "C"] });
  assert.deepEqual(phoiSource("sticker", "A", owners), { level: 2, stores: ["B"] });
  assert.deepEqual(phoiSource("candle", "A", owners), { level: 3 });
  assert.equal(samePhoi("glass ornament", "ceramic ornament"), false);
});
