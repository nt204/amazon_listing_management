import assert from "node:assert/strict";
import { test } from "node:test";
import { analyzeProducts, pairsOf, type ProductRow } from "../lib/rnd/store-agent/core";
import { lockedBy } from "../lib/rnd/store-agent/niche-teams";
import { factLines, planNote, planWhy, plPlan } from "../lib/rnd/store-agent/phoi-facts";
import { channelsOf, notesFor } from "../lib/rnd/store-agent/split-channel";
import { baseStore, storeLabel } from "../lib/rnd/store-agent/store-channel";

const row = (channel: "FBA" | "FBM", niche: string, phoi: string, q: number): ProductRow => ({
  sku: `${channel}-${niche}-${phoi}`, asin: null, channel, niche, phoi, status: null, listing: "2026-01", image: null,
  months: [9, 10, 11].map((month) => ({ month, q, revenue: q * 30, profit: q * 8, basecost: q * 5 })),
} as ProductRow);
const pairs = (channel: "FBA" | "FBM", rows: ProductRow[]) => pairsOf(analyzeProducts(rows.filter((r) => r.channel === channel), 2026, 11), 11);
const rows = [row("FBA", "daughter", "blanket", 500), row("FBM", "memorial", "suncatcher", 300), row("FBA", "mr mrs", "glass", 80), row("FBM", "mr mrs", "glass", 900), row("FBA", "sloth", "glass", 90)];
const both = { FBA: pairs("FBA", rows), FBM: pairs("FBM", rows) };

test("tên mục và tên store thật", () => {
  assert.equal(baseStore("FASTPEACE-FBM"), "FASTPEACE");
  assert.equal(baseStore("BOZSPACER"), "BOZSPACER");
  assert.equal(storeLabel("FASTPEACE-FBA"), "FASTPEACE FBA");
});

test("cặp đang bán về đúng kênh, bán cả hai kênh thì ở cả hai", () => {
  assert.deepEqual(channelsOf({ direction: "hien_co", niche: "daughter", phoi: "blanket", base: [] }, both), ["FBA"]);
  assert.deepEqual(channelsOf({ direction: "hien_co", niche: "Mr Mrs", phoi: "glass", base: [] }, both), ["FBA", "FBM"]);
});

test("ý mới theo kênh đang win phôi, cả hai cùng win thì theo cặp gốc", () => {
  assert.deepEqual(channelsOf({ direction: "ngach_moi", niche: "aunt", phoi: "suncatcher", base: [] }, both), ["FBM"]);
  assert.deepEqual(channelsOf({ direction: "ngach_moi", niche: "red panda", phoi: "glass", base: [{ niche: "sloth", phoi: "glass" }] }, both), ["FBA"]);
  assert.deepEqual(channelsOf({ direction: "phoi_moi", niche: "daughter", phoi: "hoodie", base: [{ niche: "daughter", phoi: "blanket" }] }, both), ["FBA"]);
});

test("mục con vẫn theo phân ngách của store thật", () => {
  const teams = [{ team: 2, stores: ["FASTPEACE"], niches: ["pickleball"] }];
  assert.equal(lockedBy("pickleball", "FASTPEACE-FBM", teams), null);
  assert.deepEqual(lockedBy("pickleball", "MALFIRST", teams), [2]);
});

test("P/L FBM không có phí FBA, chỉ hỏi giá vốn gồm giao hàng", () => {
  const ask = { year: 2026, running: false, pair: null, phoi: null, ownPrice: null, marketPrice: 20, fba: null, fbm: true };
  const empty = plPlan({ ...ask, quote: null });
  assert.deepEqual(empty.missing, ["giá vốn"]);
  assert.match(planNote(empty)!, /giá vốn gồm giao hàng/);
  const plan = plPlan({ ...ask, quote: { price: 8, bulk: null, from: "số team điền" } });
  assert.equal(plan.cases[0].amazon, 3);
  assert.ok(!JSON.stringify(planWhy(plan)).includes("FBA"));
  assert.equal(factLines({ plan, fee: null, lead: null, order: null, words: null, scale: null })[0].name, "Giao hàng");
});

test("ghi chú có SKU chỉ ở lại kênh có SKU đó, ghi chú chung ở cả hai", () => {
  const notes = "Nhập gấp TPBD04X.\nGiảm quảng cáo PSCL2522703MPP.\nThiếu ngách vài mẫu.";
  assert.equal(notesFor(notes, new Set(["TPBD04X"]), new Set(["PSCL2522703MPP"])), "Nhập gấp TPBD04X.\nThiếu ngách vài mẫu.");
});
