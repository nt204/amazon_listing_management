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
  assert.deepEqual(counts, { low_price: 1, low_revenue: 0, no_sales: 0, not_pod: 2, no_design: 2 });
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

test("lọc trước AI: brand lớn / Amazon tự bán bị bỏ là không phải POD; không lọc giá khi minPrice = 0", async () => {
  const { priceExcludeReason } = await import("@/lib/niche-research/filters");
  const filters = { minPrice: 0, podOnly: true, requireDesign: true, minRevenue: 5 };
  const row = (metrics: Record<string, unknown>) =>
    ({ hit: { asin: "B000000001", priceText: "$3.99" }, seenAt: [], metrics: { brand: "", fulfillment: "FBM", price: 3.99, monthlySales: 40, monthlyRevenue: 160, ...metrics }, classification: null, keywords: [] }) as never;
  assert.equal(priceExcludeReason(row({}), filters), null);
  assert.equal(priceExcludeReason(row({ brand: "Old World Christmas" }), filters), "not_pod");
  assert.equal(priceExcludeReason(row({ fulfillment: "AMZ" }), filters), "not_pod");
  assert.equal(priceExcludeReason(row({ fulfillment: "AMZ" }), { ...filters, podOnly: false }), null);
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

test("applyKnownRelevance: dùng lại kết quả chủ đề cũ khi tiêu đề không đổi, còn lại hỏi AI", async () => {
  const { applyKnownRelevance } = await import("@/lib/niche-research/relevance");
  const mk = (asin: string, title: string) =>
    ({ hit: { asin, title }, seenAt: [], metrics: null, classification: null, keywords: [] }) as unknown as import("@/lib/niche-research/types").NicheResearchRow;
  const rows = [mk("B000000001", "Singer Microphone Ornament"), mk("B000000002", "Singer Sewing Machine"), mk("B000000003", "New Item"), mk("B000000004", "Changed Title Now")];
  const pending = applyKnownRelevance(rows, {
    B000000001: { offTopic: false, title: "Singer Microphone Ornament!" },
    B000000002: { offTopic: true, title: "singer sewing machine" },
    B000000004: { offTopic: false, title: "Old Title" },
  });
  assert.deepEqual(pending.map((r) => r.hit.asin), ["B000000003", "B000000004"]);
  assert.equal(rows[0].offTopic, false);
  assert.equal(rows[1].offTopic, true);
  assert.equal(rows[3].offTopic, undefined);
  assert.equal(applyKnownRelevance(rows, undefined).length, 4);
});

test("applyKnownRelevance: dòng có nhãn ngách theo kết luận thống nhất của nhóm, nhóm bị chấm lệch thì hỏi AI lại", async () => {
  const { applyKnownRelevance } = await import("@/lib/niche-research/relevance");
  const mk = (asin: string, niche: string | null) =>
    ({ hit: { asin, title: asin }, seenAt: [], metrics: null, classification: niche ? { niche } : null, keywords: [] }) as unknown as import("@/lib/niche-research/types").NicheResearchRow;
  const rows = [mk("B1", "Labrador"), mk("B2", "golden  retriever"), mk("B3", "Pug"), mk("B4", "Corgi")];
  const pending = applyKnownRelevance(rows, {
    X1: { offTopic: true, title: "", niche: "labrador" },
    X2: { offTopic: true, title: "", niche: "Labrador " },
    X3: { offTopic: false, title: "", niche: "Golden Retriever" },
    X4: { offTopic: true, title: "", niche: "pug" },
    X5: { offTopic: false, title: "", niche: "Pug" },
  });
  assert.deepEqual(pending.map((r) => r.hit.asin), ["B3", "B4"]);
  assert.equal(rows[0].offTopic, true);
  assert.equal(rows[1].offTopic, false);
});

test("judgeRelevance: chấm theo nhóm nhãn ngách — cả nhóm cùng một kết luận, luật nhãn chứa chủ đề vẫn giữ", async () => {
  const { judgeRelevance } = await import("@/lib/niche-research/relevance");
  const prompts: string[] = [];
  const client = {
    complete: async (req: { messages: { role: string; content: string }[] }) => {
      const user = req.messages[1].content;
      prompts.push(user);
      const answer = [...user.matchAll(/^(G\d+) \| NICHE: ([^|]+)\|/gm)].map(([, g, niche]) => ({
        group: g,
        relevant: !/labrador|golden retriever puppy/i.test(niche),
      }));
      return { content: JSON.stringify(answer), model: "test", promptTokens: 1, completionTokens: 1 };
    },
  } as unknown as import("@/lib/agent-core/model-gateway").ModelClient;
  const result = await judgeRelevance("golden retriever ornament", [
    { asin: "A1", title: "Golden retriever santa", niche: "Golden Retriever", sales: 10 },
    { asin: "A2", title: "Lab ornament", niche: "Labrador" },
    { asin: "A3", title: "Lab black", niche: "labrador" },
    { asin: "A4", title: "Golden puppy", niche: "Golden Retriever Puppy" },
    { asin: "A5", title: "No label item", niche: null },
    { asin: "A6", title: "Golden 2", niche: "golden retriever" },
  ], { client });
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /G1 \| NICHE: golden retriever \| 2 products/);
  assert.deepEqual(Object.fromEntries(result), { A1: true, A6: true, A2: false, A3: false, A4: true, A5: true });
});

test("applyKnownRelevance: ASIN người dùng bấm X luôn lạc đề — không cần tiêu đề khớp, không kéo cả nhóm", async () => {
  const { applyKnownRelevance } = await import("@/lib/niche-research/relevance");
  const mk = (asin: string, title: string, niche: string | null) =>
    ({ hit: { asin, title }, seenAt: [], metrics: null, classification: niche ? { niche } : null, keywords: [] }) as unknown as import("@/lib/niche-research/types").NicheResearchRow;
  const rows = [mk("B1", "Sister Ornament NEW TITLE", "friendship"), mk("B2", "Best friend ornament", "friendship"), mk("B3", "Mother Son", "son")];
  const pending = applyKnownRelevance(rows, {
    B1: { offTopic: true, title: "Sister Ornament", niche: "friendship", user: true },
    X9: { offTopic: false, title: "", niche: "son" },
  });
  assert.equal(rows[0].offTopic, true);
  assert.equal(rows[0].offTopicByUser, true);
  // Nhóm "friendship" không có kết luận AI thống nhất (dòng người dùng không tính vào nhóm) → hỏi AI
  assert.deepEqual(pending.map((r) => r.hit.asin), ["B2"]);
  assert.equal(rows[2].offTopic, false);
});

test("judgeRelevance: ca người dùng đã loại được đưa vào prompt làm ví dụ (cùng keyword trước)", async () => {
  const { judgeRelevance } = await import("@/lib/niche-research/relevance");
  let system = "";
  const client = {
    complete: async (req: { messages: { role: string; content: string }[] }) => {
      system = req.messages[0].content;
      return { content: '[{"group":"G1","relevant":true}]', model: "test", promptTokens: 1, completionTokens: 1 };
    },
  } as unknown as import("@/lib/agent-core/model-gateway").ModelClient;
  await judgeRelevance("mother ornament", [{ asin: "A1", title: "Mom gift", niche: "mom" }], {
    client,
    examples: [
      { keyword: "mother ornament", title: "Sister Ornament 2026", niche: "friendship", relevant: false },
      { keyword: "dog ornament", title: "Cat Ornament", niche: "cat", relevant: false },
    ],
  });
  assert.match(system, /The seller corrected earlier answers by hand/);
  assert.match(system, /For "mother ornament":\n- "mother ornament" \| NICHE: friendship \| Sister Ornament 2026 → NOT relevant/);
  assert.match(system, /Other keywords:\n- "dog ornament" \| NICHE: cat \| Cat Ornament → NOT relevant/);
  // Mặc định kiểu nới
  assert.match(system, /Be generous: a little link to the subject is enough/);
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

test("labelIsTheme: nhãn chứa chủ đề chỉ ép giữ khi phần thừa là từ chung chung", async () => {
  const { labelIsTheme } = await import("@/lib/niche-research/relevance");
  assert.equal(labelIsTheme("german shepherd", "german ornament", "ornament gift"), false);
  assert.equal(labelIsTheme("jordan basketball", "jordan ornament", "ornament gift"), false);
  assert.equal(labelIsTheme("it guy", "it ornament", "ornament gift"), true);
  assert.equal(labelIsTheme("nurse life", "nurse gifts", "ornament gift"), true);
  assert.equal(labelIsTheme("golden retriever puppy", "golden retriever ornament", "ornament gift"), true);
  assert.equal(labelIsTheme("glow sticks", "glowstick ornament", "ornament gift"), true);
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

test("chủ đề chỉ là người tặng thì lạc đề: \"Daughter Gifts from Mom\" không thuộc mom gifts", async () => {
  const { subjectOnlyGiver } = await import("@/lib/niche-research/relevance");
  assert.equal(subjectOnlyGiver("Daughter Gifts from Mom & Dad, Believe in Yourself", "mom gifts"), true);
  assert.equal(subjectOnlyGiver("CINDYHE Drive Safe Keychain to Son Daughter from Mom Dad", "mom gifts"), true);
  assert.equal(subjectOnlyGiver("To My Son Tumbler from your loving Mom", "mom gifts"), true);
  assert.equal(subjectOnlyGiver("To My Grandson Ornament from Grandma", "grandma ornament"), true);
  // Chủ đề vẫn là người nhận
  assert.equal(subjectOnlyGiver("Gifts for Mom from Daughter Son", "mom gifts"), false);
  assert.equal(subjectOnlyGiver("Mom Gifts from Daughter, Best Mom Ever Blanket", "mom gifts"), false);
  assert.equal(subjectOnlyGiver("Gifts for Son from Mom, Son Birthday Gifts", "son ornament"), false);
  assert.equal(subjectOnlyGiver("Son Christmas Keychain for Teen Boys", "son gifts"), false);
  // Không phải chủ đề người: "from Alaska" không phải người tặng
  assert.equal(subjectOnlyGiver("Greetings from Alaska Christmas Ornament", "alaska ornament"), false);
  assert.equal(subjectOnlyGiver("Daughter Gifts from Mother", "mom gifts"), true);
  // Tiêu đề không nhắc chủ đề → để AI chấm
  assert.equal(subjectOnlyGiver("Daughter Gifts from Parents", "mom gifts"), false);
});

test("dùng lại kết luận lượt trước vẫn loại tiêu đề chỉ có chủ đề là người tặng", async () => {
  const { applyKnownRelevance } = await import("@/lib/niche-research/relevance");
  const row = (asin: string, title: string) =>
    ({ hit: { asin, title }, seenAt: [], metrics: null, classification: { niche: "daughter" }, keywords: [] }) as never as import("@/lib/niche-research/types").NicheResearchRow;
  const rows = [row("B000000001", "Daughter Gifts from Mom & Dad"), row("B000000002", "Mom and Daughter Necklace")];
  const pending = applyKnownRelevance(rows, { B000000009: { offTopic: false, title: "x", niche: "daughter" } }, "mom gifts");
  assert.equal(pending.length, 0);
  assert.equal(rows[0].offTopic, true);
  assert.equal(rows[1].offTopic, false);
});

test("người tặng: từ đồng nghĩa (mother ↔ mom, father ↔ dad)", async () => {
  const { subjectOnlyGiver } = await import("@/lib/niche-research/relevance");
  assert.equal(subjectOnlyGiver("2026 Christmas Ornament for Son Ornaments from Mom and Dad", "mother ornament"), true);
  assert.equal(subjectOnlyGiver("Pocket Hug Coin From Dad For Daughter", "father gifts"), true);
  assert.equal(subjectOnlyGiver("Best Mom Ever Ornament from Daughter", "mother ornament"), false);
  assert.equal(subjectOnlyGiver("Dad Tumbler for Best Dads from Daughter Son", "father gifts"), false);
});
