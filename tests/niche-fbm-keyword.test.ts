import assert from "node:assert/strict";
import test from "node:test";
import { fbmKeyword, isPersonalizedOrFbm } from "@/lib/niche-research/fbm-keyword";

test("FBM thêm personalized một lần, không lặp", () => {
  assert.equal(fbmKeyword("  Fishing  Ornament "), "personalized fishing ornament");
  assert.equal(fbmKeyword("customer service mug"), "personalized customer service mug");
  for (const k of ["personalized fishing ornament", "custom photo ornament", "customized mug"]) assert.equal(fbmKeyword(k), k);
});

test("lọc FBM / cá nhân hoá chỉ giữ hàng cá nhân hoá hoặc đã rõ FBM", () => {
  const row = (title: string, personalized = false) => ({ hit: { title }, classification: { personalized } });
  assert.ok(isPersonalizedOrFbm(row("Afghan Flag Ceramic Mug"), "POD-FBM"));
  assert.ok(isPersonalizedOrFbm(row("Apple Mug With Name", true), "POD"));
  assert.ok(isPersonalizedOrFbm(row("Personalised Dog Tee"), "POD"));
  assert.ok(!isPersonalizedOrFbm(row("Afghan Flag Ceramic Mug, Black/White, 11oz"), "POD"));
});
