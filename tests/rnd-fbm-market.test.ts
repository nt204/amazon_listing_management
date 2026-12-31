import assert from "node:assert/strict";
import test from "node:test";
import type { MarketAsin } from "../lib/rnd/store-agent/core";
import { isCustom, isFbmStore, sampleStat, strayQuotes } from "../lib/rnd/store-agent/fbm-market";

test("chỉ mục -FBM mới lọc mẫu", () => {
  assert.equal(isFbmStore("FASTPEACE-FBM"), true);
  for (const name of ["FASTPEACE-FBA", "FASTPEACE", "LIMIMA", ""]) assert.equal(isFbmStore(name), false);
});
test("hàng cá nhân hoá: theo tiêu đề hoặc nhãn phân loại", () => {
  for (const t of ["Personalized Mug", "Custom Photo Ornament", "Customized Stole", "Personalised gift"]) assert.equal(isCustom(t, false), true, t);
  assert.equal(isCustom("Customer favorite glass ornament", false), false);
  assert.equal(isCustom("Bridesmaid Proposal Gift", false), false);
  assert.equal(isCustom("Ornament with name", true), true);
});
test("lời khách của mẫu ngoài danh sách bị chặn, mẫu rẻ hơn nửa giá store không vào danh sách", () => {
  const edge = { seen: "", gap: "", ours: "", worth: "", quotes: [{ asin: "A", text: "x" }, { asin: "B", text: "y" }] };
  assert.deepEqual(strayQuotes(edge, new Set(["A"])), ["B"]);
  assert.deepEqual(strayQuotes(undefined, new Set()), []);
  const a = (asin: string, price: number): MarketAsin => ({ asin, niche: "aunt", pt: "ornament", material: "glass", form: "", title: `Custom ${asin}`, sales: 60, basis: "xray", price, reviews: null, age: null, parent: null });
  assert.deepEqual(sampleStat([a("A", 20), a("B", 5)], 30).top.map((x) => x.asin), ["A"]);
});
