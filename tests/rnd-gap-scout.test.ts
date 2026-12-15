import assert from "node:assert/strict";
import test from "node:test";

import { ipRiskOf } from "../lib/rnd/ip-risk";
import {
  argumentSteps,
  mergeNicheVariants,
  middleSample,
  findDeepen,
  findEmerging,
  findIdeas,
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
  // Bước 2 "Phôi hợp": chưa chủ đề nào bán tốt trên cả acrylic/wooden lẫn ceramic → Thử nghiệm, cảnh báo
  assert.equal(noSearch.confidence, "test");
  assert.deepEqual(steps.map((s) => s.status), ["warn", "warn", "ok", "warn"]);
  assert.match(steps[2].text, /chưa có mẫu "frog" nào là ornament ceramic phẳng \(kể cả listing cũ\)/);
  assert.equal(noSearch.estimate, gap.nicheMedianSales, "chưa kiểm Xray → số thô, không nhân hệ số");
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
  const ideas = findDeepen(rows, { minNicheSales: 1000, minNicheAsins: 1, provenPhoiMinSales: 500 });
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
  assert.deepEqual(argumentSteps(scored).map((s) => s.title), ["Cặp đang thắng", "Mẫu thường bán", "Còn chỗ", "Có người tìm"]);
});

test("findEmerging: mẫu ≤ 90 ngày bán nhanh chiếm phần lớn số bán của ô → Mới nổi; số ước thô không tính", () => {
  const rows: ScoutAsin[] = [
    asin("axolotl", "acrylic", 800, { ageDays: 40, salesBasis: "floor" }),
    asin("axolotl", "acrylic", 100, { ageDays: 300 }),
    // ô cũ: mẫu mới bán ít hơn mẫu cũ → không phải mới nổi
    asin("owl", "acrylic", 400, { ageDays: 30, salesBasis: "xray" }),
    asin("owl", "acrylic", 2000, { ageDays: 300 }),
    // chỉ có số ước thô → bỏ
    asin("frog", "acrylic", 900, { ageDays: 20, salesBasis: "rough" }),
  ];
  const ideas = findEmerging(rows);
  assert.deepEqual(ideas.map((g) => g.niche), ["axolotl"]);
  assert.equal(ideas[0].confidence, "test");
  assert.equal(ideas[0].emergingHits, 1);
  // số một mẫu mới = trung vị cả ô (800, 100) chứ không phải số mẫu bán vọt
  assert.equal(ideas[0].newListingSales, 450);
  // ô mới nổi không lặp lại ở Đào sâu
  const deepen = findDeepen([...rows, asin("axolotl", "acrylic", 300, { ageDays: 30, salesBasis: "xray" })], { minNicheSales: 100, minNicheAsins: 1, provenPhoiMinSales: 300 });
  assert.equal(deepen.some((g) => g.niche === "axolotl"), false);
});

test("findIdeas: xen kẽ 3 hướng, không trùng ô", () => {
  const rows: ScoutAsin[] = [];
  for (let i = 0; i < 4; i++) rows.push(asin("filler", "acrylic", 300), asin("filler", "wooden", 200), asin("filler", "ceramic", 100));
  rows.push(asin("dragonfly", "acrylic", 3000), asin("dragonfly", "wooden", 2000));
  rows.push(asin("axolotl", "glass", 800, { ageDays: 40, salesBasis: "floor" }));
  const ideas = findIdeas(rows, { minPhoiAsins: 3, minNicheSales: 1000, minNicheAsins: 1, provenPhoiMinSales: 500 });
  const kinds = new Set(ideas.map((g) => g.kind));
  assert.deepEqual([...kinds].sort(), ["deepen", "emerging", "transfer"]);
  assert.equal(new Set(ideas.map((g) => `${g.niche}|${g.phoi}`)).size, ideas.length);
});

test("scoreCandidate: thiếu Xray hoặc lượt tìm thì Có căn cứ hạ về Thử nghiệm", () => {
  const rows: ScoutAsin[] = [];
  for (let i = 0; i < 3; i++) rows.push(asin("filler", "acrylic", 300), asin("filler", "wooden", 200), asin("filler", "ceramic", 100));
  const [gap] = findDeepen([...rows, asin("frog", "acrylic", 900), asin("frog", "acrylic", 800), asin("frog", "acrylic", 700)], {
    minPhoiAsins: 3, minNicheSales: 1000, minNicheAsins: 1, provenPhoiMinSales: 500,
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

test("findGaps: phôi không tương thích (≤5% chủ đề bán tốt trên phôi gốc cũng bán trên phôi đích) bị chặn", () => {
  const rows: ScoutAsin[] = [];
  // 12 chủ đề bán tốt trên acrylic + wooden, không chủ đề nào trên glass
  for (let i = 0; i < 12; i++) rows.push(asin(`theme${i}`, "acrylic", 600), asin(`theme${i}`, "wooden", 600));
  for (let i = 0; i < 4; i++) rows.push(asin("filler", "glass", 100));
  const gaps = findGaps(rows, { minPhoiAsins: 3, minNicheSales: 1000, minNicheAsins: 1, provenPhoiMinSales: 500 });
  const glass = gaps.filter((g) => g.phoi === "ornament|glass|flat_2d");
  assert.ok(glass.length > 0);
  assert.ok(glass.every((g) => g.blocked?.startsWith("Phôi không tương thích")));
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
  const knicks = findIdeas(rows, { minPhoiAsins: 3, minNicheSales: 1000, minNicheAsins: 1, provenPhoiMinSales: 500 }).filter((g) => g.niche === "new york knick");
  assert.ok(knicks.length > 0);
  assert.ok(knicks.every((g) => g.blocked?.startsWith("Bản quyền")));
});
