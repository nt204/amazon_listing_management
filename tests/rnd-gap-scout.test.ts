import assert from "node:assert/strict";
import test from "node:test";

import {
  argumentSteps,
  pickComboKeyword,
  scoutSales,
  dedupeVariations,
  findGaps,
  gapKeywords,
  momentumOf,
  nextPeakStart,
  nicheKey,
  phoiLabel,
  scoreCandidate,
  seasonalityOf,
  type Evidence,
  type ScoutAsin,
} from "../lib/rnd/gap-scout";

let seq = 0;
const asin = (niche: string, material: string, sales: number, extra: Partial<ScoutAsin> = {}): ScoutAsin => ({
  asin: `B0TEST${String(++seq).padStart(4, "0")}`,
  parentAsin: null,
  title: `${niche} ${material} ornament`,
  image: "",
  niche: nicheKey(niche),
  nicheLabel: niche,
  productType: "ornament",
  material,
  form: "flat_2d",
  designType: "art",
  sales,
  childLevel: false,
  reviews: 10,
  price: 9.99,
  ageDays: 100,
  ...extra,
});

test("nicheKey: gộp số nhiều + alias, giữ từ tận cùng 's' thật", () => {
  assert.equal(nicheKey("Cats Ornaments"), "cat");
  assert.equal(nicheKey("book lovers"), "book lover");
  assert.equal(nicheKey("usa 250th anniversary"), "america 250th anniversary");
  assert.equal(nicheKey("glass"), "glass");
  assert.equal(nicheKey("bus"), "bus");
});

test("phoiLabel: tiếng Việt cho chất liệu / dạng", () => {
  assert.equal(phoiLabel("ornament|wooden|layered_2d"), "ornament gỗ nhiều lớp");
  assert.equal(phoiLabel("sign|metal|unknown"), "sign kim loại");
});

test("dedupeVariations: biến thể cùng cha giữ một, số riêng ASIN giữ hết", () => {
  const rows = [
    asin("cat", "acrylic", 500, { parentAsin: "P1" }),
    asin("cat", "acrylic", 500, { parentAsin: "P1" }),
    asin("cat", "acrylic", 40, { parentAsin: "P2", childLevel: true }),
    asin("cat", "acrylic", 30, { parentAsin: "P2", childLevel: true }),
  ];
  assert.equal(dedupeVariations(rows).length, 3);
});

test("findGaps: ngách bán tốt trên ≥2 phôi, phôi đích còn trống → cặp trống; ngách 1 phôi bị loại", () => {
  const rows: ScoutAsin[] = [];
  // Phôi mạnh: acrylic, wooden, ceramic (mỗi phôi ≥ 3 ASIN để vượt minPhoiAsins = 3 trong test)
  for (let i = 0; i < 4; i++) rows.push(asin("filler", "acrylic", 300), asin("filler", "wooden", 200), asin("filler", "ceramic", 100));
  // dragonfly bán tốt trên acrylic + wooden, chưa có ceramic → gap ceramic
  rows.push(asin("dragonfly", "acrylic", 3000), asin("dragonfly", "wooden", 2000));
  // owl chỉ bán trên acrylic → không đủ 2 phôi
  rows.push(asin("owl", "acrylic", 9000));
  const gaps = findGaps(rows, { minPhoiAsins: 3, minNicheSales: 1000, minNicheAsins: 1, provenPhoiMinSales: 500, minProvenPhoi: 2 });
  const dragonfly = gaps.filter((g) => g.niche === "dragonfly");
  assert.deepEqual(dragonfly.map((g) => g.phoi), ["ornament|ceramic|flat_2d"]);
  assert.equal(dragonfly[0].cellAsins, 0);
  assert.ok(dragonfly[0].expectedSales > 0);
  assert.equal(gaps.some((g) => g.niche === "owl"), false);
});

test("findGaps: ngách ít mẫu bị loại (minNicheAsins), cặp xếp theo tiềm năng một mẫu mới", () => {
  const rows: ScoutAsin[] = [];
  for (let i = 0; i < 4; i++) rows.push(asin("filler", "acrylic", 300), asin("filler", "wooden", 200), asin("filler", "ceramic", 100));
  rows.push(asin("dragonfly", "acrylic", 3000), asin("dragonfly", "wooden", 2000));
  // owl: nhiều mẫu, mỗi mẫu bán ít; bee: ít mẫu nhưng mỗi mẫu bán nhiều
  for (let i = 0; i < 6; i++) rows.push(asin("owl", "acrylic", 200), asin("owl", "wooden", 200));
  for (let i = 0; i < 3; i++) rows.push(asin("bee", "acrylic", 1000), asin("bee", "wooden", 1000));
  const base = { minPhoiAsins: 3, minNicheSales: 1000, provenPhoiMinSales: 500, minProvenPhoi: 2 };
  const strict = findGaps(rows, { ...base, minNicheAsins: 5 });
  assert.equal(strict.some((g) => g.niche === "dragonfly"), false, "ngách 2 mẫu bị loại");
  const loose = findGaps(rows, { ...base, minNicheAsins: 1 });
  const order = [...new Set(loose.map((g) => g.niche))].filter((n) => n !== "filler");
  // trung vị mỗi mẫu: dragonfly 2.500 > bee 1.000 > owl 200 (owl tổng bán nhiều hơn bee nhưng mỗi mẫu bán ít)
  assert.deepEqual(order, ["dragonfly", "bee", "owl"]);
});

test("findGaps: chỉ listing ≤ 1 năm làm căn cứ; listing cũ vẫn chiếm chỗ trống", () => {
  const rows: ScoutAsin[] = [];
  for (let i = 0; i < 4; i++) rows.push(asin("filler", "acrylic", 300), asin("filler", "wooden", 200), asin("filler", "ceramic", 100));
  // dragonfly: chỉ bán tốt trên wooden ở listing cũ → listing mới chỉ 1 phôi → không đủ căn cứ
  rows.push(asin("dragonfly", "acrylic", 3000), asin("dragonfly", "wooden", 2000, { ageDays: 900 }));
  // moth: bán tốt trên acrylic + wooden (mới), ceramic có 1 mẫu cũ bán chạy → ceramic không còn trống
  rows.push(asin("moth", "acrylic", 3000), asin("moth", "wooden", 2000), asin("moth", "ceramic", 800, { ageDays: 1200 }));
  const gaps = findGaps(rows, { minPhoiAsins: 3, minNicheSales: 1000, minNicheAsins: 1, provenPhoiMinSales: 500 });
  assert.equal(gaps.some((g) => g.niche === "dragonfly"), false);
  assert.equal(gaps.some((g) => g.niche === "moth"), false);
});

test("seasonalityOf + nextPeakStart", () => {
  const months = ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"];
  const xmas = seasonalityOf(months.map((m, i) => ({ month: m, volume: i === 11 ? 12000 : 500 })));
  assert.equal(xmas?.peakMonth, 12);
  assert.equal(xmas?.seasonal, true);
  const flat = seasonalityOf(months.map((m) => ({ month: m, volume: 1000 })));
  assert.equal(flat?.seasonal, false);
  assert.equal(seasonalityOf(months.slice(0, 4).map((m) => ({ month: m, volume: 1 }))), null);
  assert.equal(nextPeakStart(12, new Date("2026-12-15T00:00:00Z")).toISOString().slice(0, 10), "2027-12-01");
  assert.equal(nextPeakStart(5, new Date("2026-12-15T00:00:00Z")).toISOString().slice(0, 10), "2027-05-01");
  assert.equal(nextPeakStart(10, new Date("2026-06-15T00:00:00Z")).toISOString().slice(0, 10), "2026-10-01");
});

test("momentumOf: 14 ngày gần nhất so với 14 ngày trước, cần ≥ 21 ngày", () => {
  const h: Record<string, number> = {};
  for (let d = 1; d <= 28; d++) h[`2026-11-${String(d).padStart(2, "0")}`] = d <= 14 ? 1 : 2;
  assert.equal(momentumOf([h]), 100);
  assert.equal(momentumOf([{ "2026-11-01": 1 }]), null);
});

test("scoreCandidate: nhãn mùa vụ, đà theo mùa không tính điểm, keyword ít người tìm", () => {
  const rows: ScoutAsin[] = [];
  for (let i = 0; i < 3; i++) rows.push(asin("filler", "acrylic", 300), asin("filler", "wooden", 200), asin("filler", "ceramic", 100));
  rows.push(asin("frog", "acrylic", 3000), asin("frog", "wooden", 2000));
  const [gap] = findGaps(rows, { minPhoiAsins: 3, minNicheSales: 1000, minNicheAsins: 1, provenPhoiMinSales: 500 }).filter((g) => g.niche === "frog");
  const base: Evidence = { nicheKeyword: null, comboKeyword: null, season: null, xray: null };
  const now = new Date("2027-07-01T00:00:00Z");

  const evergreen = scoreCandidate(gap, { ...base, season: { peakMonth: 3, peakToMean: 1.3, seasonal: false, months: 12 } }, { now });
  assert.equal(evergreen.label, "Làm ngay");

  const prep = scoreCandidate(gap, { ...base, season: { peakMonth: 10, peakToMean: 4, seasonal: true, months: 12 } }, { now });
  assert.equal(prep.label, "Chuẩn bị mùa");
  assert.match(prep.timing, /lên mẫu trước 27\/08\/2027/);

  const far = scoreCandidate(gap, { ...base, season: { peakMonth: 12, peakToMean: 7, seasonal: true, months: 12 } }, { now: new Date("2027-01-10T00:00:00Z") });
  assert.equal(far.label, "Để dành mùa sau");

  const xray = { checked: 5, verifyRatio: 1, xraySales: 5000, momentum: 100 };
  const seasonalUp = scoreCandidate(gap, { ...base, xray, season: { peakMonth: 12, peakToMean: 7, seasonal: true, months: 12 } }, { now });
  const flatUp = scoreCandidate(gap, { ...base, xray, season: { peakMonth: 3, peakToMean: 1.2, seasonal: false, months: 12 } }, { now });
  assert.ok(flatUp.score > seasonalUp.score, "đà chỉ cộng điểm cho ngách quanh năm");

  const noSearch = scoreCandidate(gap, { ...base, nicheKeyword: { keyword: "frog ornament", searchVolume: 50, competingProducts: 10, source: "h10" } }, { now });
  assert.equal(noSearch.label, "Theo dõi");
  assert.ok(noSearch.score < evergreen.score);
  assert.match(noSearch.why, /"frog ornament" 50 lượt tìm/);
  const steps = argumentSteps(noSearch);
  assert.deepEqual(steps.map((s) => s.status), ["warn", "ok", "ok", "warn"]);
  assert.match(steps[2].text, /chưa có mẫu "frog" nào là ornament ceramic phẳng \(kể cả listing cũ\)/);
  assert.equal(noSearch.estimate, gap.nicheMedianSales);
  assert.equal(noSearch.capacity, gap.expectedSales);

  // Keyword cặp ghép đã có nhiều sản phẩm trên Amazon → "Còn trống?" thành cảnh báo
  const crowded = argumentSteps({
    ...evergreen,
    evidence: { ...evergreen.evidence, comboKeyword: { keyword: "frog ceramic ornament", searchVolume: 400, competingProducts: 5000, source: "h10" } },
  });
  assert.equal(crowded[2].status, "warn");
  assert.match(crowded[2].text, /đã có 5,000 sản phẩm/);
});

test("pickComboKeyword: đủ từ ngách + loại sản phẩm + chất liệu, lấy lượt tìm cao nhất", () => {
  const k = (keyword: string, searchVolume: number) => ({ keyword, searchVolume, competingProducts: 100, source: "h10" });
  const found = [
    k("custom photo ornament", 9000),
    k("custom photo wooden ornaments", 300),
    k("wood custom photo ornament", 500),
    k("custom photo glass ornament", 800),
    k("photo wood ornament", 2000),
  ];
  assert.equal(pickComboKeyword(found, { nicheLabel: "Custom Photo", productType: "ornament", material: "wooden" })?.keyword, "wood custom photo ornament");
  assert.equal(pickComboKeyword(found, { nicheLabel: "Custom Photo", productType: "ornament", material: "acrylic" }), null);
});

test("gapKeywords: keyword ngách + keyword ngách-chất liệu", () => {
  assert.deepEqual(gapKeywords({ nicheLabel: "Dragonfly", productType: "ornament", material: "wooden" }), {
    niche: "dragonfly ornament",
    combo: "dragonfly wood ornament",
  });
});

test("scoutSales: Xray số con > SellerSprite 1 biến thể > nhãn bought > số nhóm ÷ biến thể", () => {
  const base = { monthlySales: 2800, salesSource: null, salesLevel: null, variations: 4, boughtText: "200+ bought in past month", childSales: null };
  assert.deepEqual(scoutSales({ ...base, childSales: 190 }), { sales: 190, basis: "xray" });
  assert.deepEqual(scoutSales({ ...base, salesSource: "asin_child", monthlySales: 210 }), { sales: 210, basis: "xray" });
  assert.deepEqual(scoutSales({ ...base, variations: 1 }), { sales: 2800, basis: "asin" });
  assert.deepEqual(scoutSales(base), { sales: 200, basis: "floor" });
  assert.deepEqual(scoutSales({ ...base, boughtText: "" }), { sales: 700, basis: "rough" });
  assert.deepEqual(scoutSales({ ...base, monthlySales: null, boughtText: "1K+ bought in past month" }), { sales: 1000, basis: "floor" });
  assert.equal(scoutSales({ ...base, monthlySales: null, boughtText: "" }), null);
});
