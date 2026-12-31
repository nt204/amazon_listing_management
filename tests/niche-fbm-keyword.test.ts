import assert from "node:assert/strict";
import test from "node:test";
import { fbmKeyword } from "@/lib/niche-research/fbm-keyword";

test("FBM thêm personalized một lần, không lặp", () => {
  assert.equal(fbmKeyword("  Fishing  Ornament "), "personalized fishing ornament");
  assert.equal(fbmKeyword("customer service mug"), "personalized customer service mug");
  for (const k of ["personalized fishing ornament", "custom photo ornament", "customized mug"]) assert.equal(fbmKeyword(k), k);
});
