import assert from "node:assert/strict";
import test from "node:test";
import {
  backfillScore,
  pickBackfillCandidates,
  titleMatchesTopic,
  topicWords,
} from "@/lib/niche-research/h10-backfill-score";
import { inWindow, prescreenHint } from "@/lib/niche-research/h10-backfill";
import type { AsinMetrics, NicheResearchRow, SearchHit } from "@/lib/niche-research/types";

function row(asin: string, seenAt: string[], hit: Partial<SearchHit> = {}, metrics: Partial<AsinMetrics> | null = null): NicheResearchRow {
  return {
    hit: {
      asin,
      title: "Tai Chi Ornament Funny Gift for Tai Chi Lovers",
      image: "",
      priceText: "$14.99",
      boughtText: "",
      sponsored: false,
      sort: "relevance",
      page: 1,
      position: 1,
      ...hit,
    },
    seenAt,
    metrics: metrics ? ({ asin, monthlySales: null, monthlyRevenue: null, brand: "", fulfillment: "", ...metrics } as AsinMetrics) : null,
    classification: null,
    keywords: [],
  };
}

test("topic words drop product type and generic words", () => {
  assert.deepEqual(topicWords("tai chi gifts", "gifts"), ["tai", "chi"]);
  assert.deepEqual(topicWords("sergent major of the army gifts", "gifts"), ["sergent", "major", "army"]);
  // Keyword chỉ toàn từ chung vẫn còn gì đó để so
  assert.deepEqual(topicWords("christmas gifts", "gifts"), ["christmas"]);
});

test("title must mention at least half of the topic words", () => {
  assert.ok(titleMatchesTopic("Tai Chi Lover Ornament", ["tai", "chi"]));
  assert.ok(titleMatchesTopic("Sergeant Major Army Retirement Gift", ["sergent", "major", "army"]));
  assert.equal(titleMatchesTopic("Singer Sewing Machine Needles", ["tai", "chi"]), false);
});

test("organic page 1 with reviews outranks a sponsored-only listing on page 5", () => {
  const top = backfillScore(row("B000000001", ["relevance p1#3"], { ratingCount: 12, rating: 4.7 }));
  const ad = backfillScore(row("B000000002", ["relevance p5#40 (ad)"], { sponsored: true }));
  const fresh = backfillScore(row("B000000003", ["newest p1#5"]));
  assert.ok(top > fresh && fresh > ad, `${top} > ${fresh} > ${ad}`);
});

test("candidates exclude rows with sales, big brands, off-topic titles and odd prices", () => {
  const rows = [
    row("B000000001", ["relevance p1#2"], { ratingCount: 3 }),
    row("B000000002", ["relevance p1#4"], {}, { monthlySales: 40 }), // đã có số liệu bán → không cần H10
    row("B000000003", ["relevance p1#5"], {}, { brand: "Hallmark" }),
    row("B000000004", ["relevance p1#6"], { ratingCount: 1 }, { fulfillment: "AMZ" }), // Merch on Demand: Amazon bán vẫn là ứng viên
    row("B000000005", ["relevance p1#7"], { title: "Stainless Steel Sewing Needles" }),
    row("B000000006", ["relevance p1#8"], { priceText: "$129.00" }),
    row("B000000007", ["relevance p5#50 (ad)"], { sponsored: true, priceText: "" }), // điểm quá thấp
    row("B000000008", ["newest p1#1"], { ratingCount: 2 }), // ASIN mới đã có đánh giá
    row("B000000009", ["newest p1#2"], { ratingCount: 0 }), // mới đăng, chưa có dấu hiệu bán
  ];
  const picked = pickBackfillCandidates(rows, { seedKeyword: "tai chi gifts", productType: "gifts" });
  assert.deepEqual(picked.map((c) => c.asin), ["B000000001", "B000000004", "B000000008"]);
  assert.ok(picked[0].score >= picked[1].score);
});

test("candidates are capped per niche, best first", () => {
  const rows = Array.from({ length: 40 }, (_, i) =>
    row(`B${String(i).padStart(9, "0")}`, [`relevance p${1 + Math.floor(i / 20)}#${(i % 20) + 1}`]),
  );
  const picked = pickBackfillCandidates(rows, { seedKeyword: "tai chi gifts", productType: "gifts", limit: 10 });
  assert.equal(picked.length, 10);
  assert.equal(picked[0].asin, "B000000000");
});

test("night window wraps around midnight", () => {
  assert.ok(inWindow(23, [22, 7]));
  assert.ok(inWindow(3, [22, 7]));
  assert.equal(inWindow(7, [22, 7]), false);
  assert.equal(inWindow(12, [22, 7]), false);
  assert.ok(inWindow(12, [9, 17]));
  assert.ok(inWindow(5, [0, 0]));
});

test("AI đọc trước: POD có design thì tra H10, hàng xưởng / không design thì loại luôn (không tra)", () => {
  const classified = (production: string, designType: string, personalized = false) => {
    const r = row("B0PRESCRN1", []);
    r.classification = { asin: r.hit.asin, niche: "Tai Chi", production, designType, personalized, material: "ceramic" } as NicheResearchRow["classification"];
    return r;
  };
  assert.deepEqual(prescreenHint(classified("pod", "quote")), { hint: "likely", note: null });
  assert.equal(prescreenHint(classified("manufactured", "quote")).hint, "unlikely");
  assert.equal(prescreenHint(classified("pod", "none")).hint, "unlikely");
  // Chưa rõ cách sản xuất nhưng có in tên khách → coi là POD
  assert.equal(prescreenHint(classified("unknown", "text", true)).hint, "likely");
  assert.equal(prescreenHint(classified("unknown", "text")).hint, "unlikely");
});
