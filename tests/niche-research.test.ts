import assert from "node:assert/strict";
import test from "node:test";
import { classifyAsins } from "@/lib/niche-research/classify";
import { amazonThumbnail, parseVisionVerdicts, refineWithImages } from "@/lib/niche-research/classify-vision";
import { applyFilters, DEFAULT_FILTERS, describeExcluded, excludeReason } from "@/lib/niche-research/filters";
import { mergeHits } from "@/lib/niche-research/pipeline";
import { lookupAsinMetrics, lookupKeywordRanks, setSellerSpriteTokenSource } from "@/lib/niche-research/sellersprite-batch";
import { setSellerSpriteCacheStore } from "@/lib/niche-research/sellersprite-cache";
import { setSellerSpritePacer } from "@/lib/niche-research/sellersprite-pace";

// Test giả phản hồi SellerSprite: không đọc/ghi bộ nhớ SellerSprite trong DB (kết quả test trước không lẫn sang test sau)
setSellerSpriteCacheStore({ get: async () => ({}), save: async () => {} });
setSellerSpritePacer(async () => 0);
import { getSellerSpriteExtensionToken, refreshSellerSpriteExtensionToken } from "@/lib/sellersprite";
import {
  detectBusinessModel,
  extractAsin,
  normalizeFulfillment,
  normalizeNiche,
  parseBoughtPastMonth,
  pickTopKeywords,
  type SearchHit,
} from "@/lib/niche-research/types";

function useTestSellerSpriteToken(t: test.TestContext) {
  const token = async () => "test-token";
  setSellerSpriteTokenSource({ get: token, refresh: token });
  t.after(() => setSellerSpriteTokenSource({ get: getSellerSpriteExtensionToken, refresh: refreshSellerSpriteExtensionToken }));
}

test("quota in ASIN metrics preserves previous batches for the niche scanner", async (t) => {
  useTestSellerSpriteToken(t);
  const asins = Array.from({ length: 41 }, (_, index) => "B" + String(index).padStart(9, "0"));
  const fetch = t.mock.method(globalThis, "fetch", async (input: URL) => {
    const batch = input.searchParams.get("asins")?.split(",") ?? [];
    if (batch.includes(asins[0])) return Response.json({ code: "OK", data: { items: [{ asin: asins[0], units: 25 }] } });
    return Response.json({ code: "ERR_ROBOT_CHECK", message: "Too many requests" });
  });
  let reason = "";
  const metrics = await lookupAsinMetrics(asins, undefined, (message) => { reason = message; });
  assert.equal(metrics.get(asins[0])?.monthlySales, 25);
  assert.match(reason, /ERR_ROBOT_CHECK/);
  assert.equal(fetch.mock.callCount(), 2);
  await assert.rejects(() => lookupAsinMetrics(asins.slice(20)), { kind: "quota" });
});

test("SellerSprite lỗi mạng ở một lô (sau khi thử lại) → báo lỗi cả lượt, không trả số liệu thiếu", async (t) => {
  useTestSellerSpriteToken(t);
  const asins = Array.from({ length: 60 }, (_, index) => "B" + String(index).padStart(9, "0"));
  t.mock.method(globalThis, "fetch", async (input: URL) => {
    const batch = input.searchParams.get("asins")?.split(",") ?? [];
    if (batch.includes(asins[20])) throw new TypeError("fetch failed");
    return Response.json({ code: "OK", data: { items: batch.map((asin) => ({ asin, units: 5 })) } });
  });
  const { NETWORK_ERROR_RE } = await import("@/lib/niche-research/watch");
  const { isSellerSpriteBlockError } = await import("@/lib/niche-research/sellersprite-block");
  const error = await lookupAsinMetrics(asins).then(() => null, (e: Error) => e);
  assert.ok(error);
  assert.match(error.message, /lô 2\/3/);
  assert.equal(NETWORK_ERROR_RE.test(error.message), true);
  assert.equal(isSellerSpriteBlockError(error.message), false);
});

test("runNicheResearch: có kết quả search giữ lại thì không crawl Amazon; SellerSprite chặn thì lỗi kèm kết quả search", async (t) => {
  useTestSellerSpriteToken(t);
  t.mock.method(globalThis, "fetch", async () => Response.json({ code: "ERR_ROBOT_CHECK", message: "Too many requests" }));
  const { runNicheResearch } = await import("@/lib/niche-research/pipeline");
  const hits: SearchHit[] = [
    { asin: "B000000001", title: "Dog ornament", image: "", priceText: "$9.99", boughtText: "", sponsored: false, sort: "relevance", page: 1, position: 1 },
  ];
  const logs: string[] = [];
  const error = await runNicheResearch({ seedKeyword: "dog ornament", resumeHits: hits, keywordTop: 0, skipH10: true, onProgress: (m) => logs.push(m) })
    .then(() => null, (e: Error & { searchHits?: SearchHit[] }) => e);
  assert.ok(error);
  assert.match(error.message, /SellerSprite đang chặn/);
  assert.deepEqual(error.searchHits, hits);
  assert.match(logs[0], /không crawl lại Amazon/);
});

test("runNicheResearch: lượt xong trả kèm danh sách gốc, kể cả ASIN bị bộ lọc bỏ hết", async (t) => {
  useTestSellerSpriteToken(t);
  t.mock.method(globalThis, "fetch", async () => Response.json({ code: "OK", data: { items: [] } }));
  const { runNicheResearch } = await import("@/lib/niche-research/pipeline");
  const { DEFAULT_FILTERS } = await import("@/lib/niche-research/filters");
  const hits: SearchHit[] = [
    { asin: "B000000001", title: "Dog ornament", image: "", priceText: "$9.99", boughtText: "", sponsored: false, sort: "relevance", page: 1, position: 1, ratingCount: 0 },
  ];
  const result = await runNicheResearch({
    seedKeyword: "dog ornament", resumeHits: hits, keywordTop: 0, skipH10: true, skipRelevance: true,
    filters: { ...DEFAULT_FILTERS, minReviewsNoBought: 5 },
  });
  assert.equal(result.rows.length, 0);
  assert.deepEqual(result.searchHits, hits);
});

test("sanitizeResumeHits: chỉ giữ dòng đúng dạng ASIN, cắt chuỗi dài", async () => {
  const { sanitizeResumeHits } = await import("@/lib/niche-research/watch-store");
  const out = sanitizeResumeHits([
    { asin: "B000000001", title: "x".repeat(1000), page: 2, position: 3, sponsored: true, sort: "newest" },
    { asin: "bad" },
    null,
    "B000000002",
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].title.length, 400);
  assert.equal(out[0].page, 2);
  assert.equal(sanitizeResumeHits("nope").length, 0);
});

test("keyword quota stops ranking further ASINs and keeps the ranks already returned", async (t) => {
  useTestSellerSpriteToken(t);
  const fetch = t.mock.method(globalThis, "fetch", async (input: string) => {
    const asin = new URL(input).searchParams.get("asin");
    if (asin === "B000000001") {
      return Response.json({ code: "OK", data: { items: [{ keyword: "test phrase", searches: 100 }] } });
    }
    return new Response("Too Many Requests", { status: 429 });
  });
  const logs: string[] = [];
  const ranks = await lookupKeywordRanks(["B000000001", "B000000002", "B000000003"], (line) => logs.push(line));
  assert.equal(ranks.get("B000000001")?.[0]?.keyword, "test phrase");
  assert.equal(ranks.has("B000000003"), false);
  assert.equal(fetch.mock.callCount(), 2);
  assert.match(logs.join("\n"), /bỏ qua phần rank còn lại/);
});

test("extractAsin reads ASIN from the long search links the team pastes", () => {
  assert.equal(
    extractAsin(
      "http://amazon.com/Weight-Lifting-Ornament-2026-Weightlifting/dp/B0H6WSHQC9/ref=sr_1_1?crid=VPH3&keywords=weight+lifting",
    ),
    "B0H6WSHQC9",
  );
  assert.equal(
    extractAsin("https://www.amazon.com/Christmas-Citizen-Ornament/dp/B0HHLWJZFT/ref=zg_bsnr_g_12659354011_d_sccl_23/146?psc=1"),
    "B0HHLWJZFT",
  );
  assert.equal(extractAsin("b0h6wshqc9"), "B0H6WSHQC9");
  assert.equal(extractAsin("https://www.etsy.com/listing/4575192076/personalized-pilates"), null);
});

test("normalizeNiche merges spelling variants but keeps meaningful words", () => {
  assert.equal(normalizeNiche("Weight Lifting Ornaments"), "weight lifting");
  assert.equal(normalizeNiche("First Christmas New Citizen 2026"), "first christmas new citizen");
  assert.equal(normalizeNiche("ornament"), "generic");
});

test("parseBoughtPastMonth reads Amazon's rounded badge", () => {
  assert.equal(parseBoughtPastMonth("1K+ bought in past month"), 1000);
  assert.equal(parseBoughtPastMonth("50+ bought in past month"), 50);
  assert.equal(parseBoughtPastMonth(""), null);
});

test("pickTopKeywords keeps good organic ranks, biggest search volume first", () => {
  const top = pickTopKeywords([
    { asin: "A", keyword: "gym ornament", organicRank: 19, searchVolume: 300, cpc: 0.5 },
    { asin: "A", keyword: "weight lifting ornament", organicRank: 1, searchVolume: 900, cpc: 0.7 },
    { asin: "A", keyword: "ornaments for men", organicRank: 60, searchVolume: 5000, cpc: 0.9 },
  ]);
  assert.deepEqual(top.map((k) => k.keyword), ["weight lifting ornament", "gym ornament"]);
});

test("mergeHits keeps one row per ASIN and records every place it was seen", () => {
  const base: Omit<SearchHit, "sort" | "page" | "position" | "sponsored"> = {
    asin: "B0H6WSHQC9",
    title: "Weight Lifting Ornament",
    image: "",
    priceText: "$15.99",
    boughtText: "",
  };
  const merged = mergeHits([
    { ...base, sort: "relevance", page: 1, position: 3, sponsored: true },
    { ...base, sort: "newest", page: 2, position: 10, sponsored: false, boughtText: "100+ bought in past month" },
  ]);
  const row = merged.get("B0H6WSHQC9")!;
  assert.equal(merged.size, 1);
  assert.deepEqual(row.seenAt, ["relevance p1#3 (ad)", "newest p2#10"]);
  assert.equal(row.hit.sponsored, false);
  assert.equal(row.hit.boughtText, "100+ bought in past month");
});

test("classifyAsins reuses known niches and rejects unknown enum values", async () => {
  const prompts: string[] = [];
  const client = {
    async complete(request: { messages: Array<{ role: string; content: unknown }> }) {
      prompts.push(String(request.messages[1].content));
      return {
        content:
          '```json\n[{"asin":"B0H6WSHQC9","niche":"Weight Lifting","niche_group":"sport","material":"Acrylic","form":"flat_2d","personalized":false,"production":"pod","design_type":"quote"},' +
          '{"asin":"B0HDZ388FY","niche":"raccoon ornament","niche_group":"animal","material":"plastic","form":"3d","personalized":true},' +
          '{"asin":"NOTINBATCH","niche":"x"}]\n```',
        toolCalls: [],
        model: "fake",
        promptTokens: 0,
        completionTokens: 0,
      };
    },
  };
  const result = await classifyAsins(
    [
      { asin: "B0H6WSHQC9", title: "Weight Lifting Ornament 2026" },
      { asin: "B0HDZ388FY", title: "Raccoon Christmas Ornament 2026" },
    ],
    { client },
  );
  assert.equal(result.size, 2);
  assert.deepEqual(result.get("B0H6WSHQC9"), {
    asin: "B0H6WSHQC9",
    niche: "weight lifting",
    nicheGroup: "sport",
    material: "acrylic",
    form: "flat_2d",
    personalized: false,
    production: "pod",
    designType: "quote",
  });
  assert.equal(result.get("B0HDZ388FY")?.niche, "raccoon");
  assert.equal(result.get("B0HDZ388FY")?.material, "unknown");
  assert.match(prompts[0], /KNOWN NICHES: \(none yet\)/);
});

test("detectBusinessModel: big brands are never POD, otherwise trust the production type", () => {
  assert.equal(detectBusinessModel("Hallmark Keepsake", "pod"), "Hãng/xưởng");
  assert.equal(detectBusinessModel("Old World Christmas", "unknown"), "Hãng/xưởng");
  assert.equal(detectBusinessModel("TEEBIM", "pod"), "POD");
  assert.equal(detectBusinessModel("Mayvoro", "manufactured"), "Hãng/xưởng");
  assert.equal(detectBusinessModel("Mayvoro", undefined), "?");
  // Có in tên khách → POD (kể cả tượng resin / thuỷ tinh đúc sẵn); brand lớn thì không
  assert.equal(detectBusinessModel("Shop", "manufactured", true), "POD");
  assert.equal(detectBusinessModel("Shop", "unknown", true), "POD");
  assert.equal(detectBusinessModel("Hallmark", "pod", true), "Hãng/xưởng");
});

test("normalizeFulfillment maps SellerSprite seller types", () => {
  assert.equal(normalizeFulfillment("FBA"), "FBA");
  assert.equal(normalizeFulfillment("FBM"), "FBM");
  assert.equal(normalizeFulfillment("AMZ"), "AMZ");
  assert.equal(normalizeFulfillment("NA"), "");
});

function researchRow(
  asin: string,
  opts: { price?: number | null; brand?: string; production?: "pod" | "manufactured" | "unknown"; design?: "quote" | "text" | "art" | "none" | "unknown" },
) {
  return {
    hit: { asin, title: asin, image: "", priceText: "", boughtText: "", sponsored: false, sort: "relevance", page: 1, position: 1 },
    seenAt: [],
    metrics: opts.price === undefined ? null : ({ price: opts.price, brand: opts.brand ?? "Shop" } as never),
    classification: {
      asin,
      niche: "x",
      nicheGroup: "other",
      material: "acrylic" as const,
      form: "flat_2d" as const,
      personalized: false,
      production: opts.production ?? "pod",
      designType: opts.design ?? "art",
    },
    keywords: [],
  };
}

test("filters keep only POD with quote/text/art priced from $5", () => {
  const rows = [
    researchRow("KEEP_ART", { price: 9.99 }),
    researchRow("KEEP_QUOTE", { price: 5, design: "quote" }),
    researchRow("KEEP_NOPRICE", {}),
    researchRow("CHEAP", { price: 4.99 }),
    researchRow("FIGURINE", { price: 12, production: "manufactured", design: "none" }),
    researchRow("HALLMARK", { price: 20, brand: "Hallmark Keepsake" }),
    researchRow("PLAIN", { price: 8, design: "none" }),
    researchRow("UNSURE", { price: 8, design: "unknown" }),
  ];
  const { kept, counts } = applyFilters(rows, (row) => excludeReason(row, DEFAULT_FILTERS));
  assert.deepEqual(kept.map((r) => r.hit.asin), ["KEEP_ART", "KEEP_QUOTE", "KEEP_NOPRICE"]);
  assert.deepEqual(counts, { few_reviews: 0, low_price: 1, low_revenue: 0, no_sales: 0, not_pod: 2, no_design: 2 });
  assert.equal(describeExcluded(counts, DEFAULT_FILTERS), "đã bỏ 1 giá < $5, 2 không phải POD, 2 không có quote/text/art");
});

test("filters can be switched off", () => {
  const rows = [researchRow("CHEAP", { price: 1 }), researchRow("FIGURINE", { price: 12, production: "manufactured", design: "none" })];
  const { kept } = applyFilters(rows, (row) =>
    excludeReason(row, { minPrice: 0, podOnly: false, requireDesign: false }),
  );
  assert.equal(kept.length, 2);
});

test("refineWithImages only sends unclear, non-brand rows and overrides with clear image verdicts", async () => {
  const unclear = researchRow("UNCLEAR", { price: 9, production: "unknown", design: "unknown" });
  unclear.hit.image = "https://m.media-amazon.com/images/I/abc._AC_UL320_.jpg";
  unclear.classification.material = "unknown" as never;
  const clear = researchRow("CLEAR", { price: 9 });
  clear.hit.image = "https://m.media-amazon.com/images/I/def._AC_UL320_.jpg";
  const brand = researchRow("BRAND", { price: 20, brand: "Hallmark", production: "unknown" });
  brand.hit.image = "https://m.media-amazon.com/images/I/ghi._AC_UL320_.jpg";

  const sent: string[][] = [];
  const updated = await refineWithImages([unclear, clear, brand] as never, {
    caller: async (items) => {
      sent.push(items.map((it) => it.asin));
      return '[{"asin":"UNCLEAR","material":"acrylic","form":"flat_2d","production":"pod","design_type":"art"}]';
    },
  });
  assert.deepEqual(sent, [["UNCLEAR"]]);
  assert.equal(updated, 1);
  assert.equal(unclear.classification.production, "pod");
  assert.equal(unclear.classification.designType, "art");
  assert.equal(unclear.classification.material, "acrylic");
  assert.equal(amazonThumbnail(unclear.hit.image), "https://m.media-amazon.com/images/I/abc._AC_US300_.jpg");
});

test("titleNamesProduct: tiêu đề có nói sản phẩm là gì không", async () => {
  const { titleNamesProduct } = await import("@/lib/niche-research/types");
  assert.equal(titleNamesProduct("Wife Gift from Husband, To My Wife Christmas Anniversary Birthday Gifts Her", "blanket"), false);
  assert.equal(titleNamesProduct("To My Wife Blanket from Husband", "blanket"), true);
  assert.equal(titleNamesProduct("Funny Fishing Blankets for Dad", "blanket"), true);
  assert.equal(titleNamesProduct("Daughter Gifts - You're My Daughter Scented Candle Box", "gift basket"), false); // "gift" không tính
  assert.equal(titleNamesProduct("Nurse Life Tee for Women", "t-shirt"), true);
  assert.equal(titleNamesProduct("Engraved Dads Ice Cream Shovel", "spoon"), false);
  assert.equal(titleNamesProduct("anything", undefined), true);
});

test("refineWithImages: tiêu đề không nói sản phẩm → xem ảnh, ảnh sửa loại sản phẩm", async () => {
  const shovel = researchRow("SHOVEL", { price: 15, design: "quote" });
  shovel.hit.title = "Wife Gift from Husband, To My Wife Christmas Anniversary Birthday Gifts Her";
  shovel.hit.image = "https://m.media-amazon.com/images/I/61d5TknQoEL._AC_UL320_.jpg";
  Object.assign(shovel.classification, { productType: "blanket", material: "fabric" });
  const blanket = researchRow("BLANKET", { price: 30, design: "quote" });
  blanket.hit.title = "To My Wife Blanket from Husband";
  blanket.hit.image = "https://m.media-amazon.com/images/I/81yuBrm6k1L._AC_UL320_.jpg";
  Object.assign(blanket.classification, { productType: "blanket", material: "fabric" });

  const sent: string[][] = [];
  await refineWithImages([shovel, blanket] as never, {
    caller: async (items) => {
      sent.push(items.map((it) => it.asin));
      return '[{"asin":"SHOVEL","product_type":"Shovels","material":"metal","form":"flat_2d","production":"pod","design_type":"quote"}]';
    },
  });
  assert.deepEqual(sent, [["SHOVEL"]]);
  const c = shovel.classification as typeof shovel.classification & { productType?: string; productTypeChecked?: boolean };
  assert.equal(c.productType, "shovel");
  assert.equal(c.material, "metal");
  assert.equal(c.productTypeChecked, true);
});

test("parseVisionVerdicts ignores ASINs outside the batch and maps unknown values", () => {
  const verdicts = parseVisionVerdicts(
    'ok [{"asin":"a1","material":"plastic","form":"3d","production":"manufactured","design_type":"none"},{"asin":"ZZ"}]',
    ["A1"],
  );
  assert.deepEqual(verdicts, [{ asin: "A1", material: "unknown", form: "3d", production: "manufactured", designType: "none" }]);
});

test("buildWatchKeyword ghép ngách + phôi, không lặp tên phôi", async () => {
  const { buildWatchKeyword, normalizeWatchKeyword } = await import("@/lib/niche-research/watch");
  assert.equal(buildWatchKeyword("Fishing", "ornament"), "fishing ornament");
  assert.equal(buildWatchKeyword("  Nurse  Practitioner ", "Mug"), "nurse practitioner mug");
  assert.equal(buildWatchKeyword("christmas ornament", "ornament"), "christmas ornament");
  assert.equal(normalizeWatchKeyword("  Funny   Fishing MUG "), "funny fishing mug");
});

test("isWatchDue: chưa chạy thì tới hạn, hằng ngày ~20 giờ, hằng tuần từ 00:00 thứ 7 (giờ VN), tạm dừng thì không", async () => {
  const { isWatchDue } = await import("@/lib/niche-research/watch");
  const now = new Date("2026-12-02T00:00:00Z");
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();
  assert.equal(isWatchDue({ active: true, frequency: "daily", lastRunAt: null }, now), true);
  assert.equal(isWatchDue({ active: false, frequency: "daily", lastRunAt: null }, now), false);
  assert.equal(isWatchDue({ active: true, frequency: "daily", lastRunAt: hoursAgo(10) }, now), false);
  assert.equal(isWatchDue({ active: true, frequency: "daily", lastRunAt: hoursAgo(22) }, now), true);
  // now = thứ 4 02/12 07:00 VN; mốc tuần này = 00:00 thứ 7 28/11 VN (= 27/11 17:00 UTC)
  assert.equal(isWatchDue({ active: true, frequency: "weekly", lastRunAt: "2026-11-27T18:00:00Z" }, now), false);
  assert.equal(isWatchDue({ active: true, frequency: "weekly", lastRunAt: "2026-11-27T16:00:00Z" }, now), true);
  // Quét thứ 3 thì thứ 4–6 chưa tới hạn, 00:00 thứ 7 thì tới hạn
  const tue = "2026-12-01T03:00:00Z";
  assert.equal(isWatchDue({ active: true, frequency: "weekly", lastRunAt: tue }, new Date("2026-12-04T16:59:00Z")), false);
  assert.equal(isWatchDue({ active: true, frequency: "weekly", lastRunAt: tue }, new Date("2026-12-04T17:00:00Z")), true);
  // Một lần: chưa chạy thì tới hạn, chạy xong thì thôi, lỗi thì quét lại sau ~20 giờ
  assert.equal(isWatchDue({ active: true, frequency: "once", lastRunAt: null }, now), true);
  assert.equal(isWatchDue({ active: true, frequency: "once", lastRunAt: hoursAgo(30 * 24), lastStatus: "completed" }, now), false);
  assert.equal(isWatchDue({ active: true, frequency: "once", lastRunAt: hoursAgo(10), lastStatus: "failed" }, now), false);
  assert.equal(isWatchDue({ active: true, frequency: "once", lastRunAt: hoursAgo(21), lastStatus: "failed" }, now), true);
});

test("pickAdKeywords chỉ lấy keyword có SP rank, ưu tiên search volume", async () => {
  const { pickAdKeywords } = await import("@/lib/niche-research/types");
  const base = { asin: "B000000001", organicRank: null, cpc: null };
  const picked = pickAdKeywords([
    { ...base, keyword: "a", adRank: 20, searchVolume: 100 },
    { ...base, keyword: "b", adRank: null, searchVolume: 9000 },
    { ...base, keyword: "c", adRank: 5, searchVolume: 5000 },
    { ...base, keyword: "d", searchVolume: 8000 },
  ]);
  assert.deepEqual(picked.map((k) => k.keyword), ["c", "a"]);
});

test("summarizeKeywords gom keyword của nhiều ASIN, đếm rank ≤ 20 và số ASIN chạy QC", async () => {
  const { summarizeKeywords, summarizeBlanks } = await import("@/lib/niche-research/aggregate");
  const mk = (asin: string, sales: number, material: string, productType: string | undefined, keywords: Array<[string, number | null, number | null]>) => ({
    hit: { asin, title: "", image: "", priceText: "", boughtText: "", sponsored: false, sort: "relevance", page: 1, position: 1 },
    seenAt: [],
    metrics: { monthlySales: sales, price: 10 } as never,
    classification: { asin, niche: "nurse", nicheGroup: "job", material, form: "flat_2d", personalized: false, production: "pod", productType } as never,
    keywords: keywords.map(([keyword, organicRank, adRank]) => ({ asin, keyword, organicRank, adRank, searchVolume: 1000, cpc: 1 })),
  });
  const rows = [
    mk("A000000001", 500, "ceramic", "mug", [["nurse gifts", 6, 11], ["nurse mug", 30, null]]),
    mk("A000000002", 200, "ceramic", "mug", [["Nurse Gifts", 40, null]]),
    mk("A000000003", 100, "metal", undefined, []),
  ];
  const kw = summarizeKeywords(rows).find((k) => k.keyword.toLowerCase() === "nurse gifts")!;
  assert.equal(kw.asinCount, 2);
  assert.equal(kw.organicTop, 1);
  assert.equal(kw.adCount, 1);
  assert.deepEqual(kw.bestOrganic, { rank: 6, asin: "A000000001" });
  assert.equal(kw.sales, 700);

  const blanks = summarizeBlanks(rows, "tumbler");
  assert.deepEqual(blanks.map((b) => `${b.productType}|${b.material}|${b.count}`), ["mug|ceramic|2", "tumbler|metal|1"]);
});

test("Cerebro: CPC theo cent, giữ keyword có rank trước, nhận Amazon's Choice của đúng ASIN", async () => {
  const { toKeywordRank, trimKeywords } = await import("@/lib/niche-research/helium10-batch");
  const base = {
    iq_score: 1152.7, cpc: 0.85, competing_products: 655, cpr: 11, title_density: 5, search_volume_trend: 108,
    keyword_sales: 12, cpc_low: 0.71, cpc_high: 0.93, sponsored_asins: 0, sponsored_rank: null, sponsored_page: null,
    organic_scraped_at: "2026-11-30T00:00:00.000Z", sponsored_scraped_at: null,
  };
  const k = toKeywordRank("B0H6WSHQC9", { ...base, keyword: "weight lifting christmas ornament", search_volume: 755, organic_rank: 1, amazon_choice_asin: "B0H6WSHQC9" });
  assert.equal(k.source, "helium10");
  assert.equal(k.amazonChoice, true);
  assert.equal(k.bidMin, 0.71);
  assert.equal(k.purchases, 12);

  const many = [
    toKeywordRank("A", { ...base, keyword: "big no rank", search_volume: 9999, organic_rank: null }),
    toKeywordRank("A", { ...base, keyword: "small ranked", search_volume: 10, organic_rank: 3 }),
    toKeywordRank("A", { ...base, keyword: "mid no rank", search_volume: 500, organic_rank: 400 }),
  ];
  assert.deepEqual(trimKeywords(many, 2).map((r) => r.keyword), ["small ranked", "big no rank"]);
});

test("buildWatchKeyword bỏ ghi chú trong ngoặc của từ điển", async () => {
  const { buildWatchKeyword } = await import("@/lib/niche-research/watch");
  assert.equal(buildWatchKeyword("Jiaohu (Chinese bowed stringed instrument)", "ornament"), "jiaohu ornament");
  assert.equal(buildWatchKeyword("Cumbia (gracias Richard Kemp", "ornament"), "cumbia ornament");
  assert.equal(buildWatchKeyword("Jew’s harp", "ornament"), "jews harp ornament");
});

test("summarizeRun: bán tốt, mới nổi, top 3 chiếm, trung vị review top 10", async () => {
  const { summarizeRun } = await import("@/lib/niche-research/aggregate");
  const mk = (asin: string, sales: number, reviews: number, days: number) => ({
    hit: { asin, title: asin, image: "", priceText: "", boughtText: "", sponsored: false, sort: "relevance", page: 1, position: 1 },
    seenAt: [],
    metrics: { monthlySales: sales, reviews, availableDays: days, price: 10, fulfillment: "FBA", brand: "" } as never,
    classification: { asin, niche: "x", nicheGroup: "x", material: "wooden", form: "flat_2d", personalized: false, production: "pod", designType: "text" } as never,
    keywords: [],
  });
  const s = summarizeRun([mk("A", 600, 50, 60), mk("B", 300, 1000, 900), mk("C", 80, 10, 30), mk("D", 20, 5, 400)]);
  assert.equal(s.asinCount, 4);
  assert.equal(s.totalSales, 1000);
  assert.equal(s.winners, 2);
  assert.equal(s.newWinners, 2);
  assert.equal(s.top3SharePct, 98);
  assert.equal(s.top10MedianReviews, 30);
  assert.equal(s.podCount, 4);
});

test("Nghiên cứu ngách mở cho mọi người khi danh sách Beta trống; có danh sách thì chỉ email trong đó", async () => {
  const access = await import("@/lib/niche-research/access");
  assert.equal(access.canUseNicheResearch({ email: "someone@nceglobal.online" }), true);
  assert.equal(access.canUseNicheResearch({}), true);
  access.NICHE_RESEARCH_BETA_EMAILS.push("ndtrince@gmail.com");
  try {
    assert.equal(access.canUseNicheResearch({ email: "  NDTrince@Gmail.com " }), true);
    assert.equal(access.canUseNicheResearch({ email: "someone@nceglobal.online" }), false);
    assert.equal(access.canUseNicheResearch(null), false);
  } finally {
    access.NICHE_RESEARCH_BETA_EMAILS.length = 0;
  }
});

test("authorizeScanner: đúng token mới cho qua, sai/thiếu token hoặc server chưa đặt token thì chặn", async () => {
  const { authorizeScanner } = await import("@/lib/niche-research/scanner-auth");
  const prev = process.env.NICHE_SCANNER_TOKEN;
  const req = (auth?: string) =>
    new Request("http://x/api/niche-research/worker", { method: "POST", headers: auth ? { authorization: auth, "x-scanner-host": "nceminipc" } : {} });
  try {
    delete process.env.NICHE_SCANNER_TOKEN;
    assert.throws(() => authorizeScanner(req("Bearer abc")), /chưa được bật/);
    process.env.NICHE_SCANNER_TOKEN = "t".repeat(40);
    assert.equal(authorizeScanner(req(`Bearer ${"t".repeat(40)}`)), "nceminipc");
    assert.throws(() => authorizeScanner(req("Bearer wrong")), /không hợp lệ/);
    assert.throws(() => authorizeScanner(req()), /không hợp lệ/);
  } finally {
    if (prev === undefined) delete process.env.NICHE_SCANNER_TOKEN;
    else process.env.NICHE_SCANNER_TOKEN = prev;
  }
});

test("lọc doanh thu: bỏ ASIN doanh thu < mức hoặc không có số liệu bán, giữ ASIN SellerSprite đủ số", async () => {
  const { priceExcludeReason } = await import("@/lib/niche-research/filters");
  const filters = { minPrice: 5, podOnly: true, requireDesign: true, minRevenue: 5 };
  const row = (metrics: Record<string, unknown> | null) =>
    ({ hit: { asin: "B000000001", priceText: "$12.99" }, seenAt: [], metrics, classification: null, keywords: [] }) as never;
  assert.equal(priceExcludeReason(row({ price: 12.99, monthlySales: 30, monthlyRevenue: 389 }), filters), null);
  assert.equal(priceExcludeReason(row({ price: 12.99, monthlySales: 0, monthlyRevenue: 0 }), filters), "low_revenue");
  assert.equal(priceExcludeReason(row({ price: 12.99, monthlySales: null, monthlyRevenue: null }), filters), "no_sales");
  assert.equal(priceExcludeReason(row(null), filters), "no_sales");
  // Không có monthlyRevenue thì tính sales × giá
  assert.equal(priceExcludeReason(row({ price: 12.99, monthlySales: 2, monthlyRevenue: null }), filters), null);
  // Không đặt minRevenue thì không lọc doanh thu
  assert.equal(priceExcludeReason(row(null), { ...filters, minRevenue: 0 }), null);
});

test("lọc trước AI: brand lớn bị bỏ là không phải POD, người bán là Amazon thì để AI xét; không lọc giá khi minPrice = 0", async () => {
  const { priceExcludeReason } = await import("@/lib/niche-research/filters");
  const filters = { minPrice: 0, podOnly: true, requireDesign: true, minRevenue: 5 };
  const row = (metrics: Record<string, unknown>) =>
    ({ hit: { asin: "B000000001", priceText: "$3.99" }, seenAt: [], metrics: { brand: "", fulfillment: "FBM", price: 3.99, monthlySales: 40, monthlyRevenue: 160, ...metrics }, classification: null, keywords: [] }) as never;
  assert.equal(priceExcludeReason(row({}), filters), null);
  assert.equal(priceExcludeReason(row({ brand: "Old World Christmas" }), filters), "not_pod");
  assert.equal(priceExcludeReason(row({ fulfillment: "AMZ" }), filters), null);
});

test("Amazon bán (Merch on Demand…): AI quyết theo sản phẩm, không loại theo người bán", async () => {
  const { excludeReason, priceExcludeReason } = await import("@/lib/niche-research/filters");
  const filters = { minPrice: 0, podOnly: true, requireDesign: true, minRevenue: 3 };
  const row = (title: string, production: string | null, brand = "Monkey Punch Baby Graphic") =>
    ({ hit: { asin: "B000000001", title, priceText: "$19.99", boughtText: "" }, seenAt: [], metrics: { title, brand, fulfillment: "AMZ", price: 19.99, monthlySales: 160, monthlyRevenue: 3198 }, classification: production ? { production, designType: "art", personalized: false } : null, keywords: [] }) as never;
  for (const title of ["Pierogi Queen Pullover Hoodie", "Baby Monkey Punch Ceramic Mug, Pink/White, 15oz", "Funny Frog Tumbler", "Cat Dad Throw Pillow, 18x18, Multicolor"]) {
    assert.equal(priceExcludeReason(row(title, null), filters), null, title);
    assert.equal(excludeReason(row(title, "pod"), filters), null, title);
  }
  // Hàng nhập / bản quyền: AI chấm manufactured → loại; brand lớn loại trước AI
  assert.equal(excludeReason(row("Silver Buffalo Peanuts Snoopy, Ceramic Mug, 20oz", "manufactured", "Silver Buffalo"), filters), "not_pod");
  assert.equal(priceExcludeReason(row("Mickey T-Shirt", null, "Disney"), filters), "not_pod");
});

test("ưu tiên nhãn bought của Amazon hơn số H10 / SellerSprite; không có nhãn thì dùng số riêng", async () => {
  const { shownSales, shownRevenue } = await import("@/lib/niche-research/sales-basis");
  const { rowMonthlyRevenue } = await import("@/lib/niche-research/filters");
  const row = (boughtText: string, metrics: Record<string, unknown> = {}) =>
    ({ hit: { asin: "B000000001", boughtText, priceText: "$10.00" }, seenAt: [], metrics: { variations: 1, monthlySales: 97, monthlyRevenue: 970, price: 10, ...metrics }, classification: null, keywords: [] }) as never as import("@/lib/niche-research/types").NicheResearchRow;
  const badge = row("50+ bought in past month");
  assert.deepEqual(shownSales(badge), { value: 50, group: false, floor: true });
  assert.deepEqual(shownRevenue(badge), { value: 500, floor: true });
  assert.equal(shownSales(row("800+ bought in past month", { salesSource: "asin_child", monthlySales: 346 })).value, 800);
  assert.deepEqual(shownSales(row("")), { value: 97, group: false, floor: false });
  assert.deepEqual(shownRevenue(row("")), { value: 970, floor: false });
  // SellerSprite báo 0 nhưng Amazon hiện 50+ → không bị loại vì doanh thu thấp
  assert.equal(rowMonthlyRevenue(row("50+ bought in past month", { monthlySales: 0, monthlyRevenue: 0 })), 500);
});

test("chỉ có bought (không số SellerSprite / H10, kể cả thiếu giá) vẫn giữ; nhãn trống thì lấy theo SellerSprite", async () => {
  const { toMetrics } = await import("@/lib/niche-research/sellersprite-batch");
  const { fillBoughtText } = await import("@/lib/niche-research/pipeline");
  const { priceExcludeReason } = await import("@/lib/niche-research/filters");
  const { shownSales } = await import("@/lib/niche-research/sales-basis");
  const filters = { minPrice: 0, podOnly: true, requireDesign: true, minRevenue: 3 };
  const row = (boughtText: string, metrics: unknown) =>
    ({ hit: { asin: "B000000001", title: "Dog Ornament", boughtText, priceText: "" }, seenAt: [], metrics, classification: null, keywords: [] }) as never as import("@/lib/niche-research/types").NicheResearchRow;
  assert.equal(priceExcludeReason(row("50+ bought in past month", null), filters), null);
  assert.equal(priceExcludeReason(row("", null), filters), "no_sales");
  const only = row("", toMetrics({ asin: "B000000001", units: -1, month_units: 50, variations: 9, seller_type: "FBA" }));
  assert.equal(only.metrics?.salesSource, "amazon_badge");
  assert.equal(fillBoughtText([only]), 1);
  assert.deepEqual(shownSales(only), { value: 50, group: false, floor: true });
  assert.equal(priceExcludeReason(only, filters), null);
  assert.equal(fillBoughtText([row("100+ bought in past month", toMetrics({ asin: "B000000001", units: 230, month_units: 50 }))]), 0);
  assert.equal(toMetrics({ asin: "B000000001", units: 0, month_units: -1 }).salesSource, undefined);
});

test("gộp 2 lần quét gần nhất: mang sang con lần này không gặp, số mới thắng, không cộng dồn lần thứ 3", async () => {
  const { carriedRows } = await import("@/lib/niche-research/merge-scans");
  const row = (asin: string, extra: Record<string, unknown> = {}) =>
    ({ hit: { asin }, seenAt: ["relevance p1#1"], metrics: null, classification: null, keywords: [], ...extra }) as never as import("@/lib/niche-research/types").NicheResearchRow;
  const at = new Date("2026-12-24T01:18:00Z");
  const previous = [row("B000000001"), row("B000000002", { offTopic: true }), row("B000000003", { carriedFromAt: "2026-12-17T00:00:00Z" })];
  const carried = carriedRows([row("B000000001")], previous, at);
  assert.deepEqual(carried.map((r) => r.hit.asin), ["B000000002"]);
  assert.equal(carried[0].offTopic, true);
  assert.equal(carried[0].carriedFromAt, at.toISOString());
  assert.deepEqual(carried[0].seenAt, ["lần quét 24/12:", "relevance p1#1"]);
});

test("tất: bản lưu 'hàng xưởng' trước khi nhận tất in thì phân loại lại", async () => {
  const { canReuse } = await import("@/lib/niche-research/classification-cache");
  const title = "1 Pair Pierogi Socks Polish Food Socks";
  const saved = (updatedAt: string) => ({ title, updatedAt, classification: { asin: "B000000001", niche: "pierogi", nicheGroup: "food_drink", material: "fabric", form: "flat_2d", personalized: false, production: "manufactured", designType: "art", productType: "sock" } }) as never;
  const now = Date.parse("2026-12-25T00:00:00Z");
  assert.equal(canReuse(saved("2026-12-23T00:00:00Z"), title, now), false);
  assert.equal(canReuse(saved("2026-12-24T12:00:00Z"), title, now), true);
});

test("POD: có in tên khách là POD, kể cả tượng đúc sẵn; brand lớn thì không", async () => {
  const { detectBusinessModel } = await import("@/lib/niche-research/types");
  assert.equal(detectBusinessModel("", "manufactured", true), "POD");
  assert.equal(detectBusinessModel("", "manufactured", false), "Hãng/xưởng");
  assert.equal(detectBusinessModel("", "pod", false), "POD");
  assert.equal(detectBusinessModel("", "unknown", true), "POD");
  assert.equal(detectBusinessModel("", "unknown", false), "?");
  assert.equal(detectBusinessModel("Hallmark", "pod", true), "Hãng/xưởng");
});

test("tổng sales ngách: mỗi ASIN cha chỉ tính một lần", async () => {
  const { summarizeRun, summarizeNiches } = await import("../lib/niche-research/aggregate");
  const row = (asin: string, parent: string | null, sales: number) =>
    ({
      hit: { asin, title: "", image: "", priceText: "", boughtText: "", sponsored: false, sort: "relevance", page: 1, position: 1 },
      metrics: { asin, parentAsin: parent, monthlySales: sales, availableDays: 30, variations: parent ? 5 : 1 },
      classification: { niche: "fox", production: "pod" },
      keywords: [],
    }) as never;
  const rows = [row("A1", "P1", 2423), row("A2", "P1", 2423), row("B1", null, 100)];
  const run = summarizeRun(rows);
  assert.equal(run.totalSales, 2523);
  assert.equal(run.asinCount, 3);
  assert.equal(run.winners, 2);
  assert.equal(run.newWinners, 2);
  assert.equal(run.salesBasis, "parent");
  assert.equal(summarizeNiches(rows)[0].sales, 2523);
});

test("cookie Helium 10: đọc được file xuất dạng { url, cookies: [...] }", async () => {
  const { parseHelium10Cookies, buildHelium10CookieHeader } = await import("../lib/helium10-service");
  const raw = JSON.stringify({ url: "https://members.helium10.com", cookies: [
    { name: "a", value: "1", expirationDate: 4102444800 },
    { name: "old", value: "x", expirationDate: 1 },
    { name: "b", value: "2" },
  ] }, null, 2);
  assert.equal(buildHelium10CookieHeader(parseHelium10Cookies(raw)), "a=1; b=2");
});

test("phân loại cũ: dùng lại khi tiêu đề không đổi, chưa quá 90 ngày và đã rõ POD/design/chất liệu", async () => {
  const { canReuse } = await import("../lib/niche-research/classification-cache");
  const classification = {
    asin: "B000000001", niche: "cat", nicheGroup: "animal", material: "acrylic", form: "flat_2d",
    personalized: false, production: "pod", designType: "art",
  } as const;
  const now = Date.parse("2026-12-03T00:00:00Z");
  const fresh = { title: "Cat Ornament, Acrylic 2026!", classification, updatedAt: "2026-11-30T00:00:00Z" };
  assert.equal(canReuse(fresh, "cat ornament acrylic 2026", now), true);
  assert.equal(canReuse(fresh, "Cat Ornament", now), true); // tiêu đề search bị cắt
  assert.equal(canReuse(fresh, "Dog Mug 11oz", now), false); // đổi sản phẩm
  assert.equal(canReuse({ ...fresh, updatedAt: "2026-08-01T00:00:00Z" }, fresh.title, now), false); // quá 90 ngày
  assert.equal(canReuse({ ...fresh, classification: { ...classification, designType: "unknown" } }, fresh.title, now), false);
  assert.equal(canReuse(undefined, fresh.title, now), false);
  // Tiêu đề không nói sản phẩm, loại sản phẩm chỉ đoán từ tiêu đề → phân loại lại; đã xem ảnh thì dùng lại
  const guessed = { title: "Wife Gift from Husband", classification: { ...classification, productType: "blanket" }, updatedAt: fresh.updatedAt };
  assert.equal(canReuse(guessed, guessed.title, now), false);
  assert.equal(canReuse({ ...guessed, classification: { ...guessed.classification, productTypeChecked: true } }, guessed.title, now), true);
  assert.equal(canReuse({ ...fresh, classification: { ...classification, productType: "ornament" } }, fresh.title, now), true);
});

test("lỗi mạng (quét lại sau vài phút) khác lỗi bị chặn (nghỉ 1 giờ)", async () => {
  const { NETWORK_ERROR_RE } = await import("../lib/niche-research/watch");
  for (const network of [
    'page.goto: Timeout 60000ms exceeded.\nCall log:\n  - navigating to "https://www.amazon.com/s?k=ornament"',
    "page.goto: net::ERR_NETWORK_CHANGED at https://www.amazon.com/s?k=ornament",
    "The operation was aborted due to timeout",
    "SellerSprite lỗi 12/14 lô (lần cuối: HTTP_200 Phản hồi không phải JSON)",
  ]) assert.equal(NETWORK_ERROR_RE.test(network), true, network);
  for (const other of [
    "Không thấy nút chọn địa chỉ giao hàng trên Amazon (có thể bị chặn/captcha).",
    "Amazon hiện captcha ở relevance trang 2 — dừng để tránh bị chặn thêm.",
    "AI phân loại lỗi: chỉ phân loại được 3/40 ASIN (kiểm tra số dư CheapKeyAI).",
  ]) assert.equal(NETWORK_ERROR_RE.test(other), false, other);
});

test("SellerSprite chặn: nhận đúng lỗi chặn, thời gian nghỉ tăng dần tối đa 4 giờ", async () => {
  const { isSellerSpriteBlockError, blockHours } = await import("@/lib/niche-research/sellersprite-block");
  assert.equal(isSellerSpriteBlockError("SellerSprite đang chặn (lấy được 0/250 ASIN) — không lưu lượt thiếu số liệu"), true);
  assert.equal(isSellerSpriteBlockError("SellerSprite báo hết lượt / bị giới hạn: ERR_ROBOT_CHECK Sorry, too many requests."), true);
  assert.equal(isSellerSpriteBlockError("page.goto: Timeout 60000ms exceeded."), false);
  assert.equal(isSellerSpriteBlockError("SellerSprite từ chối token: ERR_TOKEN_EXPIRED"), false);
  assert.deepEqual([1, 2, 3, 4, 9].map(blockHours), [1, 2, 2, 2, 2]);
});

test("Cài đặt máy quét: giới hạn ngách/giờ mặc định 30, chặn trong 0–500", async () => {
  const { normalizeScannerSettings } = await import("@/lib/niche-research/scanner-settings");
  assert.equal(normalizeScannerSettings({}).hourlyLimit, 30);
  assert.equal(normalizeScannerSettings({ hourlyLimit: 0 }).hourlyLimit, 0);
  assert.equal(normalizeScannerSettings({ hourlyLimit: 9999 }).hourlyLimit, 500);
});

test("hàng chờ Xray: chỉ ASIN listing ≤ 1 năm và số cả nhóm / số biến thể ≥ 5/tháng; tra tay (childSalesTier) không xét", async () => {
  const { childSalesTier, xrayQueueTier } = await import("@/lib/niche-research/child-sales");
  const row = (metrics: Record<string, unknown>, offTopic = false) =>
    ({ hit: { asin: "B000000001" }, seenAt: [], offTopic, metrics: { variations: 5, monthlySales: 500, availableDays: 100, ...metrics }, classification: null, keywords: [] }) as never;
  assert.equal(xrayQueueTier(row({})), 1);
  assert.equal(xrayQueueTier(row({ monthlySales: 25 })), 1); // 25 / 5 biến thể = 5 → đạt (cả nhóm < 100 vẫn tra)
  assert.equal(xrayQueueTier(row({ monthlySales: 24 })), null); // TB 4,8 / biến thể
  assert.equal(xrayQueueTier(row({ monthlySales: 400, variations: 100 })), null); // cả nhóm cao nhưng TB 4 / biến thể
  assert.equal(xrayQueueTier(row({ availableDays: 400 })), null); // listing > 1 năm
  assert.equal(xrayQueueTier(row({ availableDays: null })), null); // không rõ ngày lên kệ
  assert.equal(xrayQueueTier(row({ variations: 1 })), null); // 1 biến thể: số SellerSprite đã là số riêng
  assert.equal(xrayQueueTier(row({}, true)), null); // lạc đề
  assert.equal(childSalesTier(row({ availableDays: 400, monthlySales: 20 })), 1); // nút ↻ vẫn tra được
  assert.equal(xrayQueueTier(row({ salesSource: "amazon_badge", monthlySales: 100 })), 2);
});

test("áp số con đã tra: cả dòng lạc đề cũng áp (popup vẫn đúng số riêng), dòng đã có số riêng thì không", async () => {
  const { canApplyChildSales } = await import("@/lib/niche-research/child-sales");
  const row = (metrics: Record<string, unknown>, offTopic = false) =>
    ({ hit: { asin: "B000000001" }, seenAt: [], offTopic, metrics: { variations: 16, monthlySales: 1407, ...metrics }, classification: null, keywords: [] }) as never;
  assert.equal(canApplyChildSales(row({}, true)), true);
  assert.equal(canApplyChildSales(row({})), true);
  assert.equal(canApplyChildSales(row({ salesSource: "asin_child", monthlySales: 255 }, true)), false);
  assert.equal(canApplyChildSales(row({ variations: 1 })), false);
});

test("số SellerSprite quá cao so với BSR + nhãn Amazon → dùng nhãn; không nhãn / BSR tốt thì giữ nguyên", async () => {
  const { distrustImplausibleSales } = await import("@/lib/niche-research/pipeline");
  const row = (metrics: Record<string, unknown>, boughtText = "50+ bought in past month") =>
    ({ hit: { asin: "B000000001", boughtText }, seenAt: [], metrics: { monthlySales: 7503, bsr: 268065, price: 20, ...metrics }, classification: null, keywords: [] }) as never as import("@/lib/niche-research/types").NicheResearchRow;
  const bad = row({});
  assert.equal(distrustImplausibleSales([bad]), 1);
  assert.equal(bad.metrics?.monthlySales, 50);
  assert.equal(bad.metrics?.salesSource, "amazon_badge");
  assert.equal(bad.metrics?.monthlyRevenue, 1000);
  assert.equal(distrustImplausibleSales([row({}, "")]), 0); // không có nhãn → không đủ căn cứ
  assert.equal(distrustImplausibleSales([row({ bsr: 5000 })]), 0); // BSR tốt
  assert.equal(distrustImplausibleSales([row({ monthlySales: 120 }, "50+ bought in past month")]), 0); // < 300
  assert.equal(distrustImplausibleSales([row({ monthlySales: 1100 }, "900+ bought in past month")]), 0); // < 3 lần nhãn
});

test("applyKnownRelevance: dùng lại mức chấm cùng phiên bản bộ luật khi tiêu đề không đổi; khác phiên bản / đổi tiêu đề thì hỏi AI", async () => {
  const { applyKnownRelevance, RELEVANCE_VERSION } = await import("@/lib/niche-research/relevance");
  const mk = (asin: string, title: string) =>
    ({ hit: { asin, title }, seenAt: [], metrics: null, classification: null, keywords: [] }) as unknown as import("@/lib/niche-research/types").NicheResearchRow;
  const rows = [mk("B1", "Singer Microphone Ornament"), mk("B2", "Singer Sewing Machine"), mk("B3", "New Item"), mk("B4", "Changed Title Now"), mk("B5", "Old Rule Item")];
  const v = RELEVANCE_VERSION;
  const pending = applyKnownRelevance(rows, {
    B1: { offTopic: false, title: "Singer Microphone Ornament!", level: "close", version: v },
    B2: { offTopic: true, title: "singer sewing machine", level: "off", version: v },
    B4: { offTopic: false, title: "Old Title", level: "exact", version: v },
    B5: { offTopic: true, title: "Old Rule Item" }, // chấm bằng bộ luật cũ (không có mức) → chấm lại
  });
  assert.deepEqual(pending.map((r) => r.hit.asin), ["B3", "B4", "B5"]);
  assert.equal(rows[0].relevance, "close");
  assert.equal(rows[0].offTopic, false);
  assert.equal(rows[1].offTopic, true);
  assert.equal(rows[3].offTopic, undefined);
  assert.equal(applyKnownRelevance(rows, undefined).length, 5);
});

test("applyKnownRelevance: ASIN người dùng bấm X luôn lạc đề — không cần tiêu đề khớp", async () => {
  const { applyKnownRelevance } = await import("@/lib/niche-research/relevance");
  const mk = (asin: string, title: string) =>
    ({ hit: { asin, title }, seenAt: [], metrics: null, classification: null, keywords: [] }) as unknown as import("@/lib/niche-research/types").NicheResearchRow;
  const rows = [mk("B1", "Sister Ornament NEW TITLE"), mk("B2", "Best friend ornament")];
  const pending = applyKnownRelevance(rows, { B1: { offTopic: true, title: "Sister Ornament", user: true } });
  assert.equal(rows[0].offTopic, true);
  assert.equal(rows[0].offTopicByUser, true);
  assert.deepEqual(pending.map((r) => r.hit.asin), ["B2"]);
});

test("judgeRelevance: AI đọc từng tiêu đề (gom theo nhãn), mỗi ASIN một mức; ASIN bị bỏ sót thì hỏi lại", async () => {
  const { judgeRelevance } = await import("@/lib/niche-research/relevance");
  const prompts: string[] = [];
  const client = {
    complete: async (req: { messages: { role: string; content: string }[] }) => {
      const user = req.messages[1].content;
      prompts.push(user);
      const answer: Record<string, string> = {};
      for (const [, n, title] of user.matchAll(/^(\d+)\. (.+)$/gm)) {
        // Lần đầu "quên" ASIN "Forgotten" để kiểm tra hỏi lại
        if (prompts.length === 1 && /Forgotten/.test(title)) continue;
        answer[n] = /teacher/i.test(title) ? "exact" : /coworker/i.test(title) ? "close" : "off";
      }
      return { content: JSON.stringify(answer), model: "test", promptTokens: 1, completionTokens: 1 };
    },
  } as unknown as import("@/lib/agent-core/model-gateway").ModelClient;
  const result = await judgeRelevance("teacher ornament", [
    { asin: "A1", title: "Thank You Ornament Gifts for Teachers", niche: "thank you", sales: 5 },
    { asin: "A2", title: "Thank You Gifts for Coworker", niche: "Thank You ", sales: 50 },
    { asin: "A3", title: "Teacher Ornament 2026", niche: "teacher", sales: 1 },
    { asin: "A4", title: "Book Lover Ornament", niche: "book lover" },
    { asin: "A5", title: "Forgotten teacher gift", niche: "teacher" },
    { asin: "A6", title: "  ", niche: "teacher" },
  ], { client });
  // Cùng nhãn (bỏ hoa / khoảng trắng) đứng liền nhau dưới một dòng LABEL, bán chạy trước
  assert.match(prompts[0], /LABEL: thank you\n1\. Thank You Gifts for Coworker\n2\. Thank You Ornament Gifts for Teachers/);
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /^PRODUCTS:\nLABEL: teacher\n1\. Forgotten teacher gift$/);
  assert.deepEqual(Object.fromEntries(result), { A1: "exact", A2: "close", A3: "exact", A4: "off", A5: "exact" });
});

test("judgeRelevance: không luật cứng — prompt là bộ luật bằng lời (đồng nghĩa, người nhận / người tặng) + ví dụ người dùng", async () => {
  const { judgeRelevance } = await import("@/lib/niche-research/relevance");
  let system = "";
  const client = {
    complete: async (req: { messages: { role: string; content: string }[] }) => {
      system = req.messages[0].content;
      return { content: '{"1":"exact"}', model: "test", promptTokens: 1, completionTokens: 1 };
    },
  } as unknown as import("@/lib/agent-core/model-gateway").ModelClient;
  // Kết luận của AI được giữ nguyên, kể cả ca trước đây luật "from <chủ đề>" ép loại
  const result = await judgeRelevance("mom gifts", [{ asin: "A1", title: "Christmas Ornament Gift from Daughter to Mom", niche: "daughter" }], {
    client,
    examples: [
      { keyword: "mom gifts", title: "Sister Ornament 2026", niche: "friendship", relevant: false },
      { keyword: "dog ornament", title: "Cat Ornament", niche: "cat", relevant: true },
    ],
  });
  assert.equal(result.get("A1"), "exact");
  assert.match(system, /mom = mother = mama = mommy = mum/);
  assert.match(system, /the subject is only the GIVER/);
  assert.match(system, /For "mom gifts":\n- "mom gifts" \| Sister Ornament 2026 → off/);
  assert.match(system, /Other keywords:\n- "dog ornament" \| Cat Ornament → relevant/);
});

test("judgeRelevance: AI trả JSON hỏng một chỗ → chỉ mất dòng đó, hỏi lại theo lô nhỏ", async () => {
  const { judgeRelevance, parseObject } = await import("@/lib/niche-research/relevance");
  assert.deepEqual(
    parseObject('```json\n{"subject":"a","1":["5" tall mug","off"],"2":["curling","exact"],"3":["cut'),
    { 1: "off", 2: "exact" },
  );
  const sizes: number[] = [];
  const logs: string[] = [];
  const client = {
    complete: async (req: { messages: { content: string }[] }) => {
      const nums = [...req.messages[1].content.matchAll(/^(\d+)\. /gm)].map((m) => m[1]);
      sizes.push(nums.length);
      const content = nums.length > 40 ? "sorry" : JSON.stringify(Object.fromEntries(nums.map((n) => [n, "close"])));
      return { content, model: "test", promptTokens: 1, completionTokens: 1 };
    },
  } as unknown as import("@/lib/agent-core/model-gateway").ModelClient;
  const items = Array.from({ length: 100 }, (_, i) => ({ asin: `A${i}`, title: `Mug ${i}` }));
  const result = await judgeRelevance("curling mug", items, { client, onProgress: (m) => logs.push(m) });
  assert.deepEqual(sizes, [100, 40, 40, 20]);
  assert.equal(result.size, 100);
  const silent = { complete: async () => ({ content: "", model: "test", promptTokens: 1, completionTokens: 1 }) } as unknown as import("@/lib/agent-core/model-gateway").ModelClient;
  await judgeRelevance("curling mug", items.slice(0, 2), { client: silent, onProgress: (m) => logs.push(m) });
  assert.match(logs.join("\n"), /2\/2 ASIN AI chưa chấm được/);
});

test("SellerSprite không đo được số bán (units -1, amount 0) → không có số liệu, không bị loại vì doanh thu thấp", async () => {
  const { toMetrics } = await import("@/lib/niche-research/sellersprite-batch");
  const { priceExcludeReason, DEFAULT_FILTERS } = await import("@/lib/niche-research/filters");
  const filters = { ...DEFAULT_FILTERS, minRevenue: 5, allowNoSales: true };
  const row = (item: object) => ({ hit: { asin: "B0GWQ6BDGW", priceText: "$11.49" }, seenAt: [], metrics: toMetrics({ price: 11.49, sub_total_amount: -1, ...item }), classification: null, keywords: [] }) as never;
  assert.equal(toMetrics({ units: -1, amount: 0, sub_total_amount: -1 }).monthlyRevenue, null);
  assert.equal(priceExcludeReason(row({ units: -1, amount: 0 }), filters), null);
  assert.equal(priceExcludeReason(row({ units: 0, amount: 0 }), filters), "low_revenue");
  assert.equal(toMetrics({ units: -1, month_units: 50, sub_total_amount: 698.5 }).monthlyRevenue, 698.5);
});

test("searchCardTitle: tiêu đề ô mất phần design thì lấy ở mô tả ảnh", async () => {
  const { searchCardTitle } = await import("@/lib/niche-research/amazon-search");
  const full = "Darts I Just Don't Wanna Go To Work Ceramic Mug, White, 11oz";
  assert.equal(searchCardTitle("Ceramic Mug, White, 11oz", full), full);
  assert.equal(searchCardTitle("Ceramic Mug, White, 11oz", `Sponsored Ad - ${full}...`), full);
  assert.equal(searchCardTitle("Ceramic Mug, White, 11oz", ""), "Ceramic Mug, White, 11oz");
  const long = "Axe Throw Coffee Mug 11oz Black because darts";
  assert.equal(searchCardTitle(long, `Luxe Gifting ${long}`), long);
});

test("planRelevanceCalls: ngách lớn chia nhiều lần gọi, nhãn đông trước", async () => {
  const { planRelevanceCalls } = await import("@/lib/niche-research/relevance");
  const items = [
    ...Array.from({ length: 3 }, (_, i) => ({ asin: `S${i}`, title: "s", niche: "small" })),
    ...Array.from({ length: 5 }, (_, i) => ({ asin: `B${i}`, title: "b", niche: "big", sales: i })),
  ];
  const calls = planRelevanceCalls(items, 4);
  assert.deepEqual(calls.map((c) => c.map((i) => i.asin)), [["B4", "B3", "B2", "B1"], ["B0", "S0", "S1", "S2"]]);
});

test("giữ hàng POD chưa có số bán: mặc định bật, vẫn bỏ hàng có số mà bán dưới mức", async () => {
  const { priceExcludeReason } = await import("@/lib/niche-research/filters");
  const { normalizeScannerSettings, runOptionsFromSettings } = await import("@/lib/niche-research/scanner-settings");
  const row = (metrics: Record<string, unknown> | null) =>
    ({ hit: { asin: "B000000001", priceText: "$12.99" }, seenAt: [], metrics, classification: null, keywords: [] }) as never;
  // Cài đặt đã lưu trước khi có trường này → bật
  const on = runOptionsFromSettings(normalizeScannerSettings({ minRevenue: 5 })).filters;
  assert.equal(priceExcludeReason(row(null), on), null);
  assert.equal(priceExcludeReason(row({ price: 12.99, monthlySales: null, monthlyRevenue: null }), on), null);
  assert.equal(priceExcludeReason(row({ price: 12.99, monthlySales: 0, monthlyRevenue: 0 }), on), "low_revenue");
  const off = runOptionsFromSettings(normalizeScannerSettings({ keepNoSales: false })).filters;
  assert.equal(priceExcludeReason(row(null), off), "no_sales");
});

test("lọc sớm: giữ hàng có bought, có số bán hoặc từ 5 đánh giá, Store không lọc", async () => {
  const { fewReviewsExcludeReason } = await import("@/lib/niche-research/filters");
  const { normalizeScannerSettings, runOptionsFromSettings } = await import("@/lib/niche-research/scanner-settings");
  // Cài đặt đã lưu trước khi có trường này → mốc 5
  const on = runOptionsFromSettings(normalizeScannerSettings({ minRevenue: 5 })).filters;
  const hit = (boughtText: string, ratingCount: number | null, monthlySales: number | null = null) =>
    ({ hit: { boughtText, ratingCount }, metrics: { monthlySales } }) as never as import("@/lib/niche-research/types").NicheResearchRow;
  // Hàng mới: có số bán thì giữ dù không bought, ít / chưa có đánh giá
  assert.equal(fewReviewsExcludeReason(hit("", 1, 286), on), null);
  assert.equal(fewReviewsExcludeReason(hit("", null, 1), on), null);
  assert.equal(fewReviewsExcludeReason(hit("", 1, 0), on), "few_reviews");
  assert.equal(fewReviewsExcludeReason(hit("50+ bought in past month", null), on), null);
  assert.equal(fewReviewsExcludeReason(hit("", 5), on), null);
  assert.equal(fewReviewsExcludeReason(hit("", 4), on), "few_reviews");
  assert.equal(fewReviewsExcludeReason(hit("", null), on), "few_reviews");
  assert.equal(fewReviewsExcludeReason(hit("", null), { ...on, minReviewsNoBought: 0 }), null);
  assert.equal(fewReviewsExcludeReason(hit("", null), runOptionsFromSettings(normalizeScannerSettings({ minReviewsNoBought: 0 })).filters), null);
});

test("hãng in theo đơn (3dRose, CafePress, MUGBREW): AI ghi manufactured thì sửa thành POD, trừ hàng 3D / không design", async () => {
  const { fixPrintHouseProduction } = await import("@/lib/niche-research/types");
  const c = (extra = {}) =>
    ({ asin: "B07KHMCJLF", production: "manufactured", form: "unknown", designType: "art", ...extra }) as never as import("@/lib/niche-research/types").AsinClassification;
  assert.equal(fixPrintHouseProduction(c(), "", "MUGBREW Blue Sea Turtle Ceramic Coffee Mug Tea Cup, 11 OZ").production, "pod");
  assert.equal(fixPrintHouseProduction(c(), "3dRose", "Koi Fish Mug").production, "pod");
  assert.equal(fixPrintHouseProduction(c({ form: "3d" }), "3dRose", "Shark Mug").production, "manufactured");
  assert.equal(fixPrintHouseProduction(c({ designType: "none" }), "CafePress", "Plain Mug").production, "manufactured");
  assert.equal(fixPrintHouseProduction(c(), "Disney", "Mickey Mug").production, "manufactured");
});

test("chủ đề: con bị loại mà tiêu đề có nhắc chủ đề thì xét lại lần hai; loại đúng thì giữ nguyên", async () => {
  const { judgeRelevance, titleNamesSubject, applyKnownRelevance, RELEVANCE_VERSION } = await import("@/lib/niche-research/relevance");
  assert.equal(titleNamesSubject("otters ceramic mug", "Just A Girl Who Loves Otters Mug"), true);
  assert.equal(titleNamesSubject("polar bear ceramic mug", "Teddy Bear Mug"), false);
  assert.equal(titleNamesSubject("ceramic mug", "Ceramic Mug"), false);
  const calls: string[] = [];
  const client = {
    complete: async ({ messages }: { messages: Array<{ role: string; content: string }> }) => {
      const again = messages[0].content.includes("REFERS TO");
      calls.push(messages[1].content);
      const lines = messages[1].content.split("\n").filter((l) => /^\d+\. /.test(l));
      const answer = Object.fromEntries(lines.map((l) => [l.split(".")[0], again ? ["x", "y", /Loves/.test(l) ? "same" : "different"] : ["x", "off"]]));
      return { content: JSON.stringify(answer), model: "m", promptTokens: 1, completionTokens: 1 };
    },
  } as never;
  const out = await judgeRelevance("otters ceramic mug", [
    { asin: "A1", title: "Just A Girl Who Loves Otters Mug" },
    { asin: "A2", title: "Otter Tail County Mug" },
    { asin: "A3", title: "Cat Mug" },
  ], { client });
  assert.deepEqual([out.get("A1"), out.get("A2"), out.get("A3")], ["exact", "off", "off"]);
  assert.equal(calls.length, 2);
  assert.doesNotMatch(calls[1], /Cat Mug/);
  const row = { hit: { asin: "A1", title: "Just A Girl Who Loves Otters Mug" }, metrics: null } as never as import("@/lib/niche-research/types").NicheResearchRow;
  const known = { A1: { offTopic: true, title: "Just A Girl Who Loves Otters Mug", level: "off" as const, version: RELEVANCE_VERSION } };
  assert.equal(applyKnownRelevance([row], known, "otters ceramic mug").length, 1);
  assert.equal(applyKnownRelevance([row], { A1: { ...known.A1, user: true } }, "otters ceramic mug").length, 0);
});

test("classifyAsins: AI trả thiếu thì hỏi lại đúng các ASIN bị sót", async () => {
  const { classifyAsins } = await import("@/lib/niche-research/classify");
  const asked: string[] = [];
  const client = {
    complete: async ({ messages }: { messages: Array<{ content: string }> }) => {
      const list = messages[1].content.split("PRODUCTS:\n")[1];
      asked.push(list);
      const asins = list.split("\n").map((l) => l.split(" | ")[0]);
      const reply = asked.length === 1 ? asins.slice(0, 1) : asins;
      return { content: JSON.stringify(reply.map((asin) => ({ asin, niche: "cat", production: "pod", design_type: "art" }))), model: "m", promptTokens: 1, completionTokens: 1 };
    },
  } as never;
  const out = await classifyAsins([{ asin: "B000000001", title: "Cat Mug" }, { asin: "B000000002", title: "Dog Mug" }], { client, productType: "mug" });
  assert.equal(out.size, 2);
  assert.deepEqual(asked, ["B000000001 | Cat Mug\nB000000002 | Dog Mug", "B000000002 | Dog Mug"]);
});

test("rowTitle: SellerSprite giữ tên mẫu khác thì tin tên trên Amazon; cùng mẫu thì giữ tên đầy đủ", async () => {
  const { rowTitle } = await import("@/lib/niche-research/types");
  const t = (hit: string, ss: string | null) => rowTitle({ hit: { title: hit }, metrics: ss == null ? null : { title: ss } });
  assert.equal(t("Lotacy Personalized Just A Girl Who Loves Otters Mug", "Lotacy Personalizable Just A Girl Who Loves Bees Mug"), "Lotacy Personalized Just A Girl Who Loves Otters Mug");
  assert.equal(t("Black Cat Mug & Lid", "Black Cat Mug &amp; Lid, 11 Oz Ceramic"), "Black Cat Mug &amp; Lid, 11 Oz Ceramic");
  assert.equal(t("Global Recycled Standard", "Personalized Ceramic Mug with Lid"), "Personalized Ceramic Mug with Lid");
  assert.equal(t("Cat Mug", null), "Cat Mug");
  assert.equal(t("", "Dog Mug"), "Dog Mug");
});
