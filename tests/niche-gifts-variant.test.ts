import assert from "node:assert/strict";
import test from "node:test";
import { giftsVariant, productHeads } from "@/lib/niche-research/gifts-variant";

const heads = productHeads(["11oz ceramic mug", "acrylic ornament", "garden flag", "20oz tumbler", "tumbler 20 oz", "gifts"]);

test("cụm chưa có phôi → thêm gifts", () => {
  assert.equal(giftsVariant("hockey prayer", heads), "hockey prayer gifts");
  assert.equal(giftsVariant("  Nurse  Life ", heads), "nurse life gifts");
});

test("cụm đã có phôi hoặc gift → không thêm", () => {
  for (const k of ["hockey gift", "mom gifts", "ceramic mugs", "nurse christmas ornament", "dog garden flag", "fishing dad shirt", "teacher tumblers"]) {
    assert.equal(giftsVariant(k, heads), null, k);
  }
});

test("phôi có số ở cuối không biến số thành phôi", () => {
  assert.ok(!heads.has("oz"));
  assert.ok(!heads.has("20"));
});
