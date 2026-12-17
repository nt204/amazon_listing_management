import assert from "node:assert/strict";
import test from "node:test";
import { pickCanonical, requestKey } from "../lib/niche-research/request-dedupe";

const heads = new Set(["gift", "mug", "ornament", "tumbler", "shirt"]);

test("cụm chỉ khác gift/gifts, số ít/nhiều cùng một khoá", () => {
  const k = requestKey("sister", heads);
  for (const v of ["sister gift", "sister gifts", "Sisters Gift", " sister  gifts "]) assert.equal(requestKey(v, heads), k, v);
});

test("không bỏ gift khi phần còn lại đã có phôi; phôi khác thì khoá khác", () => {
  assert.notEqual(requestKey("mug gift", heads), requestKey("mug", heads));
  assert.notEqual(requestKey("sister ornament", heads), requestKey("sister", heads));
  assert.notEqual(requestKey("sister in christ gift", heads), requestKey("sister", heads));
  assert.equal(requestKey("puppies", heads), requestKey("puppy", heads));
  assert.equal(requestKey("glass", heads), "glass");
});

test("chọn keyword đã quét xong gần nhất; keyword đã gộp theo keyword chính", () => {
  const d = (s: string) => new Date(s);
  const items = [
    { id: "1", keyword: "sister", mergedInto: null, lastDoneAt: d("2026-12-17T07:35:00Z"), createdAt: d("2026-12-17T07:33:00Z") },
    { id: "2", keyword: "sister gift", mergedInto: null, lastDoneAt: d("2026-12-17T07:37:00Z"), createdAt: d("2026-12-17T07:33:30Z") },
    { id: "3", keyword: "daddy gifts", mergedInto: "dad gifts", lastDoneAt: null, createdAt: d("2026-12-01T00:00:00Z") },
    { id: "4", keyword: "dad gifts", mergedInto: null, lastDoneAt: d("2026-12-16T00:00:00Z"), createdAt: d("2026-12-02T00:00:00Z") },
  ];
  const best = pickCanonical(items, heads);
  assert.equal(best.get(requestKey("sisters gifts", heads))?.id, "2");
  assert.equal(best.get(requestKey("daddy gift", heads))?.keyword, "dad gifts");
});
