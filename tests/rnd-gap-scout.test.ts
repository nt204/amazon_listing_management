import assert from "node:assert/strict";
import test from "node:test";

import { resolveScoutConfig } from "../lib/rnd/gap-config";
import { ipRiskOf } from "../lib/rnd/ip-risk";
import {
  argumentSteps,
  mergeNicheVariants,
  middleSample,
  wilsonUpper,
  xrayCorrected,
  findDeepen,
  findEmerging,
  findIdeas,
  pickComboKeyword,
  pickForVerify,
  storedEvidence,
  boughtUpper,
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

  const verified: Evidence = {
    ...base,
    nicheKeyword: { keyword: "frog ornament", searchVolume: 2000, competingProducts: 100, source: "h10" },
    xray: { checked: 5, verifyRatio: 1, xraySales: 500, momentum: null },
  };
  const evergreen = scoreCandidate(gap, { ...verified, season: { peakMonth: 3, peakToMean: 1.3, seasonal: false, months: 12 } }, { now });
  assert.equal(evergreen.label, "Làm ngay");
  assert.deepEqual(evergreen.unverified, []);

  // Thiếu Xray: không được "Làm ngay", không nhân hệ số, ghi rõ chưa kiểm
  const raw = scoreCandidate(gap, { ...verified, xray: null, season: { peakMonth: 3, peakToMean: 1.3, seasonal: false, months: 12 } }, { now });
  assert.equal(raw.label, "Theo dõi");
  assert.match(raw.timing, /Chưa kiểm Xray/);
  assert.equal(raw.verifyApplied, undefined);
  assert.deepEqual(raw.unverified, ["Xray"]);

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
  // Chưa chủ đề nào bán tốt trên cả phôi gốc lẫn ceramic → Thử nghiệm: bước "Design bán được" cảnh báo
  assert.equal(noSearch.confidence, "test");
  assert.deepEqual(steps.map((s) => s.title), ["Niche bán được", "Phôi bán được", "Design bán được", "Ý tưởng có tiềm năng"]);
  assert.equal(steps[2].status, "warn");
  assert.match(steps[2].text, /Trên ornament ceramic phẳng mới có 0 mẫu/);
  assert.match(steps[3].text, /"frog ornament" 50 lượt tìm/);
  assert.equal(steps[3].status, "warn");
  assert.equal(noSearch.estimate, gap.nicheMedianSales, "chưa kiểm Xray → số thô, không nhân hệ số");
  assert.equal(noSearch.capacity, gap.expectedSales);

  // Keyword cặp ghép đã có nhiều sản phẩm trên Amazon → "Còn trống?" thành cảnh báo
  const crowded = argumentSteps({
    ...evergreen,
    evidence: { ...evergreen.evidence, comboKeyword: { keyword: "frog ceramic ornament", searchVolume: 400, competingProducts: 5000, source: "h10" } },
  });
  assert.equal(crowded[3].status, "warn");
  assert.match(crowded[3].text, /đã có 5,000 sản phẩm/);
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

test("findGaps: tỷ lệ chuyển phôi — phôi đích hay bán cùng phôi gốc → Có căn cứ, không thì Thử nghiệm", () => {
  const rows: ScoutAsin[] = [];
  // 4 chủ đề bán tốt trên cả acrylic lẫn wooden → acrylic → wooden chuyển tốt; ceramic chỉ có hàng lặt vặt
  for (const n of ["a1", "a2", "a3", "a4"]) rows.push(asin(n, "acrylic", 600), asin(n, "wooden", 600));
  for (let i = 0; i < 4; i++) rows.push(asin("filler", "ceramic", 50));
  // fox: bán tốt trên acrylic + glass, chưa có wooden / ceramic
  rows.push(asin("fox", "acrylic", 2000), asin("fox", "glass", 2000), asin("glassfill", "glass", 600), asin("glassfill", "acrylic", 600));
  const gaps = findGaps(rows, { minPhoiAsins: 2, minNicheSales: 1000, minNicheAsins: 1, provenPhoiMinSales: 500, maxPerNiche: 5 }).filter((g) => g.niche === "fox");
  const wooden = gaps.find((g) => g.material === "wooden")!;
  const ceramic = gaps.find((g) => g.material === "ceramic")!;
  assert.equal(wooden.kind, "transfer");
  assert.equal(wooden.confidence, "proven");
  // acrylic có 6 chủ đề bán tốt (a1–a4, glassfill, fox); trừ fox còn 5, trong đó 4 cũng bán tốt trên wooden
  assert.deepEqual(wooden.transfer && { from: wooden.transfer.fromLabel, both: wooden.transfer.both, base: wooden.transfer.base, rate: wooden.transfer.rate }, { from: "ornament acrylic phẳng", both: 4, base: 5, rate: 0.8 });
  assert.equal(ceramic.confidence, "test");
  assert.equal(ceramic.transfer?.both, 0);
});

test("findDeepen: ô đang thắng (≥3 mẫu bán tốt) → Đào sâu, số một mẫu = trung vị trên ô", () => {
  const rows: ScoutAsin[] = [];
  for (let i = 0; i < 4; i++) rows.push(asin("nurse", "acrylic", [100, 200, 300, 900][i]));
  rows.push(asin("nurse", "wooden", 400), asin("tiny", "acrylic", 50), asin("tiny", "acrylic", 50), asin("tiny", "acrylic", 50));
  const ideas = findDeepen(rows, { minNicheSales: 1000, minNicheAsins: 1, minCellSales: 500 });
  assert.equal(ideas.length, 1);
  const [d] = ideas;
  assert.equal(d.kind, "deepen");
  assert.equal(d.confidence, "proven");
  assert.equal(d.phoi, "ornament|acrylic|flat_2d");
  assert.equal(d.cellAsins, 4);
  assert.equal(d.newListingSales, 250);
  assert.equal(d.nicheTop[0].sales, 900);
  // Đào sâu không chia cho số mẫu trên ô (trung vị đã phản ánh cạnh tranh)
  const scored = scoreCandidate(d, { nicheKeyword: null, comboKeyword: null, season: null, xray: null });
  assert.equal(scored.score, 250);
  const steps = argumentSteps(scored);
  assert.deepEqual(steps.map((s) => s.title), ["Niche bán được", "Phôi bán được", "Design bán được", "Ý tưởng có tiềm năng"]);
  assert.match(steps[2].text, /Trên ornament acrylic phẳng: 4\/4 mẫu "nurse" bán ≥50 đơn\/tháng/);
});

test("findEmerging: mẫu mới bán nhanh → Mới nổi; tỷ lệ trong ô chỉ xét khi cấu hình; số ước thô không tính", () => {
  const rows: ScoutAsin[] = [
    asin("axolotl", "acrylic", 800, { ageDays: 40, salesBasis: "floor" }),
    asin("axolotl", "acrylic", 100, { ageDays: 300 }),
    // ô cũ: mẫu mới bán ít hơn mẫu cũ → không phải mới nổi
    asin("owl", "acrylic", 400, { ageDays: 30, salesBasis: "xray" }),
    asin("owl", "acrylic", 2000, { ageDays: 300 }),
    // chỉ có số ước thô → bỏ
    asin("frog", "acrylic", 900, { ageDays: 20, salesBasis: "rough" }),
  ];
  // Mặc định không bắt buộc mẫu mới chiếm phần lớn số bán → owl (400, 30 ngày) vẫn là Mới nổi
  assert.deepEqual(findEmerging(rows).map((g) => g.niche).sort(), ["axolotl", "owl"]);
  const ideas = findEmerging(rows, { minShare: 0.5 });
  assert.deepEqual(ideas.map((g) => g.niche), ["axolotl"]);
  assert.equal(ideas[0].confidence, "test");
  assert.equal(ideas[0].emergingHits, 1);
  // số một mẫu mới = trung vị cả ô (800, 100) chứ không phải số mẫu bán vọt
  assert.equal(ideas[0].newListingSales, 450);
  // Một ô chỉ thuộc một hướng: ô đủ điều kiện Đào sâu thì không lặp ở Mới nổi
  const both = findIdeas([...rows, asin("axolotl", "acrylic", 300, { ageDays: 30, salesBasis: "xray" })], {
    deepen: { minNicheSales: 100, minNicheAsins: 1, minCellSales: 300 },
  }).filter((g) => g.niche === "axolotl");
  assert.deepEqual(both.map((g) => g.kind), ["deepen"]);
});

test("findIdeas: xen kẽ 3 hướng, không trùng ô", () => {
  const rows: ScoutAsin[] = [];
  for (let i = 0; i < 4; i++) rows.push(asin("filler", "acrylic", 300), asin("filler", "wooden", 200), asin("filler", "ceramic", 100));
  rows.push(asin("dragonfly", "acrylic", 3000), asin("dragonfly", "wooden", 2000));
  rows.push(asin("axolotl", "glass", 800, { ageDays: 40, salesBasis: "floor" }));
  const ideas = findIdeas(rows, {
    transfer: { minPhoiAsins: 3, minNicheSales: 1000, minNicheAsins: 1, provenPhoiMinSales: 500 },
    deepen: { minNicheSales: 1000, minNicheAsins: 1, minCellSales: 500 },
  });
  const kinds = new Set(ideas.map((g) => g.kind));
  assert.deepEqual([...kinds].sort(), ["deepen", "emerging", "transfer"]);
  assert.equal(new Set(ideas.map((g) => `${g.niche}|${g.phoi}`)).size, ideas.length);
});

test("scoreCandidate: thiếu Xray hoặc lượt tìm thì Có căn cứ hạ về Thử nghiệm", () => {
  const rows: ScoutAsin[] = [];
  for (let i = 0; i < 3; i++) rows.push(asin("filler", "acrylic", 300), asin("filler", "wooden", 200), asin("filler", "ceramic", 100));
  const [gap] = findDeepen([...rows, asin("frog", "acrylic", 900), asin("frog", "acrylic", 800), asin("frog", "acrylic", 700)], {
    minNicheSales: 1000, minNicheAsins: 1, minCellSales: 500,
  }).filter((g) => g.niche === "frog");
  assert.equal(gap.confidence, "proven");
  const season = { peakMonth: 3, peakToMean: 1.2, seasonal: false, months: 12 };
  const noXray = scoreCandidate(gap, { nicheKeyword: { keyword: "frog ornament", searchVolume: 900, competingProducts: 1, source: "h10" }, comboKeyword: null, season, xray: null });
  assert.equal(noXray.confidence, "test");
  const full = scoreCandidate(gap, {
    nicheKeyword: { keyword: "frog ornament", searchVolume: 900, competingProducts: 1, source: "h10" }, comboKeyword: null, season,
    xray: { checked: 3, verifyRatio: 0.5, xraySales: 400, momentum: null },
  });
  assert.equal(full.confidence, "proven");
  assert.equal(full.estimate, Math.round((gap.newListingSales ?? 0) * 0.5), "số dự kiến = mức giữa × hệ số đã áp dụng");
});

test("mergeNicheVariants: gingerbread man / family gộp vào gingerbread; dog mom không gộp vào dog", () => {
  const rows = [asin("gingerbread", "wooden", 100), asin("gingerbread man", "wooden", 100), asin("gingerbread family", "ceramic", 100), asin("dog", "wooden", 100), asin("dog mom", "wooden", 100), asin("best man", "wooden", 100)];
  const merged = mergeNicheVariants(rows).map((a) => a.niche);
  assert.deepEqual(merged, ["gingerbread", "gingerbread", "gingerbread", "dog", "dog mom", "best man"]);
});

test("findGaps: ô đã có mẫu dưới tên chủ đề gần (gingerbread family ceramic) thì không còn trống", () => {
  const rows: ScoutAsin[] = [];
  for (let i = 0; i < 4; i++) rows.push(asin("filler", "acrylic", 300), asin("filler", "wooden", 200), asin("filler", "ceramic", 100));
  rows.push(asin("gingerbread", "acrylic", 3000), asin("gingerbread man", "wooden", 2000));
  const opts = { minPhoiAsins: 3, minNicheSales: 1000, minNicheAsins: 1, provenPhoiMinSales: 500, maxCellAsins: 0 };
  assert.deepEqual(findGaps(rows, opts).filter((g) => g.niche === "gingerbread").map((g) => g.phoi), ["ornament|ceramic|flat_2d"]);
  // Mẫu ceramic nằm ở tên khác ("steampunk gingerbread") → ô đã có người làm
  const taken = findGaps([...rows, asin("steampunk gingerbread", "ceramic", 50)], opts).filter((g) => g.niche === "gingerbread");
  assert.equal(taken.length, 0);
});

test("findGaps: chỉ chặn phôi không tương thích khi đủ thống kê (cận trên Wilson)", () => {
  const build = (themes: number) => {
    const rows: ScoutAsin[] = [];
    for (let i = 0; i < themes; i++) rows.push(asin(`theme${i}`, "acrylic", 600), asin(`theme${i}`, "wooden", 600));
    for (let i = 0; i < 4; i++) rows.push(asin("filler", "glass", 100));
    return findGaps(rows, { minPhoiAsins: 3, minNicheSales: 1000, minNicheAsins: 1, provenPhoiMinSales: 500 })
      .filter((g) => g.phoi === "ornament|glass|flat_2d");
  };
  // 12 chủ đề, 0 trên glass: chưa đủ dữ liệu → vẫn là ý tưởng (Thử nghiệm), không chặn
  const few = build(12);
  assert.ok(few.length > 0 && few.every((g) => !g.blocked && g.confidence === "test"));
  // 40 chủ đề, 0 trên glass: cận trên < 10% → chặn
  const many = build(40);
  assert.ok(many.length > 0 && many.every((g) => g.blocked?.startsWith("Phôi không tương thích")));
});

test("wilsonUpper: ít mẫu thì cận trên cao (chưa kết luận)", () => {
  assert.ok(wilsonUpper(0, 11) > 0.2);
  assert.ok(wilsonUpper(7, 185) < 0.1);
  assert.ok(wilsonUpper(2, 55) > 0.1);
});

test("xrayCorrected: mẫu đã tra dùng số Xray, mẫu chưa tra nhân tỷ lệ của cùng nguồn số bán", () => {
  const base = [
    { asin: "A", sales: 100, basis: "floor" as const },
    { asin: "B", sales: 100, basis: "floor" as const },
    { asin: "C", sales: 1000, basis: "rough" as const },
    { asin: "D", sales: 800, basis: "rough" as const },
    { asin: "E", sales: 50, basis: "asin" as const },
  ];
  const pairs = [
    { asin: "A", scout: 100, xray: 300, basis: "floor" as const },
    { asin: "C", scout: 1000, xray: 100, basis: "rough" as const },
  ];
  const r = xrayCorrected(base, pairs);
  assert.deepEqual(r.ratioByBasis, { floor: 3, rough: 0.1 });
  // A=300 (Xray), B=100×3, C=100 (Xray), D=800×0.1, E=50 (nguồn chưa có đối chiếu → giữ) → [300,300,100,80,50]
  assert.equal(r.median, 100);
  assert.equal(r.coverage, 0.8);
});

test("scoreCandidate: số dự kiến = trung vị sau đối chiếu Xray; lượt tìm thấp chỉ giảm điểm, không hạ nhãn", () => {
  const rows: ScoutAsin[] = [];
  for (const s of [100, 200, 300, 400]) rows.push(asin("moth", "acrylic", s, { salesBasis: "floor" }));
  const [gap] = findDeepen(rows, { minNicheSales: 500, minNicheAsins: 1, minCellSales: 500 });
  assert.equal(gap.newListingSales, 250);
  const ev: Evidence = {
    nicheKeyword: { keyword: "moth ornament", searchVolume: 50, competingProducts: 10, source: "h10" },
    comboKeyword: null,
    season: { peakMonth: 3, peakToMean: 1.2, seasonal: false, months: 12 },
    xray: { checked: 2, verifyRatio: 2, xraySales: 1000, momentum: null, pairs: gap.xraySample!.slice(0, 2).map((a) => ({ asin: a.asin, scout: a.sales, xray: a.sales * 2, basis: a.salesBasis })) },
  };
  const s = scoreCandidate(gap, ev);
  assert.equal(s.estimate, 500);
  assert.equal(s.verifyApplied, 2);
  assert.equal(s.label, "Làm ngay", "lượt tìm 50 < 300 không còn hạ nhãn");
  assert.equal(s.score, Math.round(500 * 0.8), "Đào sâu (Cân bằng): lượt tìm thấp × 0,8");
  // Chỉ 1 mẫu Xray < minChecked (2) → chưa đối chiếu
  const one = scoreCandidate(gap, { ...ev, xray: { ...ev.xray!, checked: 1, pairs: ev.xray!.pairs!.slice(0, 1) } });
  assert.equal(one.verifyApplied, undefined);
  assert.equal(one.estimate, 250);
});

test("findDeepen: mặc định tính cả listing cũ; cấu hình maxAgeDays thì giới hạn", () => {
  const rows = [400, 500, 600].map((s) => asin("owl", "wooden", s, { ageDays: 900 }));
  assert.equal(findDeepen(rows, { minNicheSales: 500, minNicheAsins: 1 }).length, 1);
  assert.equal(findDeepen(rows, { minNicheSales: 500, minNicheAsins: 1, maxAgeDays: 365 }).length, 0);
});

test("resolveScoutConfig: 3 bộ dựng sẵn + ghi đè từng ngưỡng", () => {
  const wide = resolveScoutConfig("wide");
  const strict = resolveScoutConfig("strict");
  assert.ok(wide.transfer.minNicheSales < resolveScoutConfig().transfer.minNicheSales);
  assert.ok(strict.transfer.minNicheSales > resolveScoutConfig().transfer.minNicheSales);
  const custom = resolveScoutConfig("balanced", { deepen: { minCellAsins: 7 }, score: { emerging: { lowSearchFactor: 1 } } });
  assert.equal(custom.deepen.minCellAsins, 7);
  assert.equal(custom.deepen.minCellSales, resolveScoutConfig().deepen.minCellSales);
  assert.equal(custom.score.emerging.lowSearchFactor, 1);
  assert.equal(custom.score.emerging.minSearchVolume, resolveScoutConfig().score.emerging.minSearchVolume);
});

test("middleSample: lấy mẫu quanh mức giữa, không lấy mẫu bán vọt", () => {
  const items = [5000, 10, 20, 30, 40, 50, 60, 4000].map((s) => asin("x", "acrylic", s));
  assert.deepEqual(middleSample(items, 3).map((a) => a.sales), [40, 50, 60]);
  assert.equal(middleSample(items.slice(0, 2), 5).length, 2);
});

test("ipRiskOf + findIdeas: chặn đội thể thao / thương hiệu, không chặn chủ đề thường", () => {
  assert.match(ipRiskOf("milwaukee baseball") ?? "", /^Bản quyền/);
  assert.match(ipRiskOf("new york knicks") ?? "", /^Bản quyền/);
  assert.match(ipRiskOf("Disney princess") ?? "", /^Bản quyền/);
  assert.equal(ipRiskOf("bald eagle"), null);
  assert.equal(ipRiskOf("baseball mom"), null);
  assert.equal(ipRiskOf("lavender"), null);
  const rows: ScoutAsin[] = [];
  for (let i = 0; i < 3; i++) rows.push(asin("filler", "acrylic", 300), asin("filler", "wooden", 200));
  rows.push(asin("new york knicks", "acrylic", 900), asin("new york knicks", "acrylic", 800), asin("new york knicks", "acrylic", 700));
  const knicks = findIdeas(rows, { deepen: { minNicheSales: 1000, minNicheAsins: 1, minCellSales: 500 } }).filter((g) => g.niche === "new york knick");
  assert.ok(knicks.length > 0);
  assert.ok(knicks.every((g) => g.blocked?.startsWith("Bản quyền")));
});

test("pickForVerify: chia đều 3 luồng, mỗi chủ đề tối đa 2 cặp", () => {
  const g = (kind: "transfer" | "deepen" | "emerging", niche: string, i: number) =>
    ({ kind, niche, phoi: `p${i}` }) as unknown as Parameters<typeof pickForVerify>[0][number];
  const gaps = [
    ...Array.from({ length: 10 }, (_, i) => g("transfer", "dog", i)),
    ...Array.from({ length: 10 }, (_, i) => g("transfer", `t${i}`, i)),
    ...Array.from({ length: 10 }, (_, i) => g("deepen", `d${i}`, i)),
    g("emerging", "e0", 0),
  ];
  const out = pickForVerify(gaps, 9, 2);
  assert.equal(out.length, 9);
  assert.equal(out.filter((x) => x.niche === "dog").length, 2);
  assert.equal(out.filter((x) => x.kind === "emerging").length, 1);
  assert.equal(out.filter((x) => x.kind === "deepen").length, 4);
  assert.equal(out.filter((x) => x.kind === "transfer").length, 4);
  assert.equal(out[0].kind, "transfer");
  assert.equal(out[1].kind, "deepen");
});

test("storedEvidence: Xray trước, nhãn bought (≤7 ngày) kẹp số vào khoảng nhãn, bought cũ bỏ qua", () => {
  const now = Date.UTC(2026, 11, 15);
  const day = 86_400_000;
  const a = (asin: string, sales: number, extra: Record<string, unknown> = {}) =>
    ({ asin, sales, salesBasis: "rough", ...extra }) as unknown as Parameters<typeof storedEvidence>[0][number];
  const items = [
    a("A1", 900),
    a("A2", 9000, { boughtFloor: 500, seenAt: now - 2 * day }),
    a("A3", 40, { boughtFloor: 100, seenAt: now - 3 * day }),
    a("A4", 300, { boughtFloor: 200, seenAt: now - 20 * day }),
  ];
  const ev = storedEvidence(items, new Map([["A1", { sales: 450 }]]), { now, freshDays: 7, maxPairs: 10 })!;
  assert.equal(ev.checked, 3);
  assert.equal(ev.bought, 2);
  assert.equal(ev.pairs![0].source, "xray");
  const byAsin = new Map(ev.pairs!.map((p) => [p.asin, p.xray]));
  assert.equal(byAsin.get("A2"), 599);
  assert.equal(byAsin.get("A3"), 100);
  assert.equal(byAsin.has("A4"), false);
  assert.equal(boughtUpper(50), 100);
  assert.equal(boughtUpper(1000), 2000);
  assert.equal(storedEvidence([a("B", 10)], new Map(), { now, freshDays: 7, maxPairs: 10 }), null);
});

test("findDeepen: cần ≥2 mẫu bán ≥50 đơn/tháng trên phôi (một mẫu gánh cả ô thì không tính)", () => {
  const one = [asin("owl", "acrylic", 900), asin("owl", "acrylic", 20), asin("owl", "acrylic", 10)];
  assert.equal(findDeepen(one, { minNicheSales: 500, minNicheAsins: 1, minCellSales: 500 }).length, 0);
  const two = [asin("owl", "acrylic", 900), asin("owl", "acrylic", 60), asin("owl", "acrylic", 10)];
  assert.equal(findDeepen(two, { minNicheSales: 500, minNicheAsins: 1, minCellSales: 500 }).length, 1);
});

test("art có căn cứ: nguồn mẫu = mẫu trên phôi đích trước, rồi cùng ngách trên phôi khác; chỉ mẫu có ảnh", async () => {
  const { artSources } = await import("../lib/rnd/gap-art");
  const img = (n: number) => ({ image: `https://m.media-amazon.com/images/I/x${n}._AC_UL320_.jpg` });
  const rows = [
    asin("grandma", "wooden", 1366, img(1)),
    asin("grandma", "wooden", 1000, img(2)),
    asin("grandma", "wooden", 649, img(3)),
    asin("grandma", "wooden", 300),
    asin("grandma", "ceramic", 2000, { ...img(4), productType: "mug" }),
  ];
  const [gap] = findDeepen(rows, { minNicheSales: 500, minNicheAsins: 1, minCellSales: 500, minCellAsins: 3, minStrongAsins: 2 });
  assert.ok(gap);
  const sources = artSources(gap);
  assert.deepEqual(sources.map((s) => [s.id, s.sales, s.onTarget]), [["M1", 1366, true], ["M2", 1000, true], ["M3", 649, true], ["M4", 2000, false]]);
  assert.equal(sources[3].phoiLabel, "mug ceramic phẳng");
});

test("art có căn cứ: dựng biến thể từ bảng liệt kê theo mã; bỏ mã bịa, bỏ chép 1 mẫu, bỏ trộn nghĩa chủ đề", async () => {
  const { buildVariants, parseInventory, phraseLikePattern, artSearchPhrase } = await import("../lib/rnd/gap-art");
  const src = (id: string) => ({ id, asin: `A${id}`, title: "", image: "x", sales: 100, phoiLabel: "", onTarget: true });
  const sources = [src("M1"), src("M2"), src("M3"), src("M4")];
  const inv = parseInventory(
    {
      M1: { theme: "deer hunting", product_text: ["DEER FEAR ME"], card_text: [], art: "Đầu hươu", layout: "Tròn", personalization: "không", style: "Chữ đậm" },
      M2: { theme: "hunting", product_text: [], card_text: ["Spirit of the hunt"], art: "Camera bẫy", layout: "Chữ nhật", personalization: "Năm 2026", style: "" },
      M3: { theme: "squishy hunting", matches_niche: false, product_text: ["THE YEAR OF", "SQUISHY HUNTING", "2026"], art: "Đồ chơi squishy", layout: "Tròn" },
    },
    sources,
  );
  const ctx = { nicheLabel: "hunting", productType: "ornament" };
  const variants = buildVariants(
    [
      { headline: "Hươu + camera", use: ["M1.product_text.0", "M2.art", "M2.personalization", "M1.layout"], search_phrase: "deer fear me ornament" },
      { headline: "Trộn nghĩa", use: ["M3.product_text.0", "M1.art"] },
      { headline: "Chép M1", use: ["M1.art", "M1.layout", "M1.style", "M2.art"] },
      { headline: "Mã bịa", use: ["M9.art", "M1.quote", "M1.personalization", "M2.layout"] },
      { headline: "Thiệp", use: ["M2.card_text.0", "M1.art"] }, // trên sản phẩm chỉ còn 1 mẫu
      { headline: "Cùng hình + bố cục", use: ["M1.art", "M1.layout", "M2.personalization", "M2.style"] },
      { headline: "Thiệp + ghép", use: ["M2.card_text.0", "M1.art", "M2.layout"], search_phrase: "hunting christmas ornament" },
    ],
    sources,
    inv,
    ctx,
  );
  assert.deepEqual(variants.map((v) => v.headline), ["Hươu + camera", "Thiệp + ghép"]);
  assert.deepEqual(inv.get("M3")?.productText, ["THE YEAR OF SQUISHY HUNTING"]); // dòng cắt dở nối dòng sau; năm không phải câu chữ
  assert.equal(variants[0].quote, "DEER FEAR ME");
  assert.deepEqual(variants[0].parts.map((p) => [p.what, p.asin]), [["câu chữ", "AM1"], ["hình minh hoạ", "AM2"], ["cá nhân hoá", "AM2"], ["bố cục", "AM1"]]);
  assert.equal(variants[0].searchPhrase, "deer fear me");
  assert.equal(variants[1].quote, "");
  assert.equal(variants[1].searchPhrase, ""); // chỉ còn tên ngách → không đo
  assert.equal(artSearchPhrase("Grandma's Kitchen cutting board", "grandma", "cutting board"), "grandma's kitchen");
  assert.equal(phraseLikePattern("Grandma's Kitchen"), "%grandma%kitchen%");
  assert.equal(phraseLikePattern("mom"), null);
});

test("art có căn cứ: câu chơi chữ không tách khỏi hình của nó; câu chỉ có chữ chung chung không phải câu chữ", async () => {
  const { buildVariants, parseInventory } = await import("../lib/rnd/gap-art");
  const src = (id: string) => ({ id, asin: `A${id}`, title: "", image: "x", sales: 100, phoiLabel: "", onTarget: true });
  const sources = [src("M1"), src("M2"), src("M3")];
  const inv = parseInventory(
    [
      { id: "M1", text_art_linked: true, product_text: ["F-CAW-F"], art: "Con quạ", layout: "Tròn" },
      { id: "M2", product_text: ["Merry Christmas 2026", "The Johnson Family", "LET'S GROW OLD TOGETHER", "Family of Three"], art: "Ông già Noel ôm vợ", layout: "Chữ trên, hình dưới" },
      { id: "M3", art: "Quả sồi", layout: "Dải băng dưới", style: "Chữ đỏ viền đen" },
    ],
    sources,
  );
  assert.deepEqual(inv.get("M2")?.productText, ["LET'S GROW OLD TOGETHER", "Family of Three"]);
  const variants = buildVariants(
    [
      { headline: "Tách chữ chơi chữ", use: ["M1.product_text.0", "M2.art", "M3.layout"] },
      { headline: "Lấy hình chơi chữ", use: ["M1.art", "M2.product_text.0", "M3.layout"] },
      { headline: "Giữ khối chơi chữ", use: ["M1.product_text.0", "M1.art", "M2.layout", "M3.style"] },
    ],
    sources,
    inv,
    { nicheLabel: "funny", productType: "ornament" },
  );
  assert.deepEqual(variants.map((v) => v.headline), ["Giữ khối chơi chữ"]);
});

test("art có căn cứ: câu cắt dở, cụm tìm chung chung, chất liệu phôi khác, 1 mẫu góp quá 2 phần, trùng câu chữ", async () => {
  const { buildVariants, parseInventory, artSearchPhrase, foreignMaterial } = await import("../lib/rnd/gap-art");
  const src = (id: string) => ({ id, asin: `A${id}`, title: "", image: "x", sales: 100, phoiLabel: "", onTarget: true });
  const sources = [src("M1"), src("M2"), src("M3")];
  const inv = parseInventory(
    [
      { id: "M1", product_text: ["OUR FIRST CHRISTMAS AS", "MR & MRS", "LOVE YOU TO"], art: "Hai chú tuần lộc", layout: "Tròn", style: "Chữ vàng", personalization: "Tên hai vợ chồng" },
      { id: "M2", product_text: ["JUST MARRIED"], art: "Bông tuyết cắt laser trên gỗ mộc", layout: "Chữ nhật", style: "Chữ đỏ" },
      { id: "M3", product_text: ["MR & MRS"], art: "Nhẫn cưới", layout: "Trái tim", style: "Chữ trắng" },
    ],
    sources,
  );
  assert.deepEqual(inv.get("M1")?.productText, ["OUR FIRST CHRISTMAS AS MR & MRS"]); // "LOVE YOU TO" cắt dở cuối → bỏ
  const ctx = { nicheLabel: "first christmas married", productType: "table runner", phoiLabel: "table runner vải phẳng" };
  const rejected: string[] = [];
  const variants = buildVariants(
    [
      { headline: "M1 góp 3 phần", use: ["M1.product_text.0", "M1.layout", "M1.style", "M3.art", "M3.personalization", "M2.style"] },
      { headline: "Bông tuyết gỗ", use: ["M2.art", "M3.layout", "M3.product_text.0"] },
      { headline: "Tuần lộc + nhẫn", use: ["M1.art", "M3.layout", "M3.product_text.0"], search_phrase: "our first" },
      { headline: "Trùng câu", use: ["M3.art", "M1.layout", "M3.product_text.0"] },
      { headline: "Câu khác", use: ["M1.product_text.0", "M3.art", "M1.layout"] },
    ],
    sources,
    inv,
    ctx,
    rejected,
  );
  assert.deepEqual(variants.map((v) => v.headline), ["Tuần lộc + nhẫn", "Câu khác"]);
  assert.equal(variants[0].searchPhrase, ""); // "our first" chỉ còn từ chung + tên ngách
  assert.equal(rejected.length, 3);
  assert.match(rejected[1], /gỗ/);
  assert.equal(artSearchPhrase("our first dance ornament", "wedding", "ornament"), "first dance");
  assert.equal(foreignMaterial("Khắc chữ trên bảng", "sign gỗ phẳng"), "");
  assert.equal(foreignMaterial("Ông già đeo kính", "mug ceramic phẳng"), "");
  assert.equal(foreignMaterial("Hình cắt hoa tuyết có khoét lỗ treo", "table runner vải phẳng"), "Hình cắt");
  assert.equal(foreignMaterial("Hình cắt hoa tuyết có khoét lỗ treo", "ornament acrylic phẳng"), "");
});
