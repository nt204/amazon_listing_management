import assert from "node:assert/strict";
import test from "node:test";
import { dedupeBatchKeywords, pickCanonical, requestKey } from "../lib/niche-research/request-dedupe";

const heads = new Set(["gift", "mug", "ornament", "tumbler", "shirt"]);

test("cụm chỉ khác gift/gifts, gift for, gift idea(s), số ít/nhiều cùng một khoá", () => {
  const k = requestKey("sister", heads);
  for (const v of [
    "sister gift",
    "sister gifts",
    "Sisters Gift",
    " sister  gifts ",
    "gift for sister",
    "gifts for sisters",
    "Gift For Sister",
    "gift ideas for sister",
    "gift idea for sisters",
    "sister gift ideas",
    "sister gift idea",
  ]) {
    assert.equal(requestKey(v, heads), k, v);
  }
});

test("số nhiều đuôi -es và bất quy tắc chuẩn hoá về cùng khoá", () => {
  assert.equal(requestKey("watches", heads), requestKey("watch", heads));
  assert.equal(requestKey("witches gift", heads), requestKey("witch", heads));
  assert.equal(requestKey("boxes", heads), requestKey("box", heads));
  assert.equal(requestKey("gifts for women", heads), requestKey("woman gift", heads));
  assert.equal(requestKey("gifts for men", heads), requestKey("man", heads));
  assert.equal(requestKey("children gifts", heads), requestKey("child", heads));
});

test("không bỏ gift/gift for khi phần còn lại đã có phôi; phôi khác thì khoá khác", () => {
  assert.notEqual(requestKey("mug gift", heads), requestKey("mug", heads));
  assert.notEqual(requestKey("mug gift ideas", heads), requestKey("mug", heads));
  assert.notEqual(requestKey("gift for sister ornament", heads), requestKey("sister", heads));
  assert.notEqual(requestKey("sister ornament", heads), requestKey("sister", heads));
  assert.notEqual(requestKey("sister in christ gift", heads), requestKey("sister", heads));
  assert.equal(requestKey("puppies", heads), requestKey("puppy", heads));
  assert.equal(requestKey("glass", heads), "glass");
});

test("dedupeBatchKeywords gộp trùng trong cùng 1 batch và chọn cụm ngắn nhất", () => {
  const map1 = dedupeBatchKeywords(["gift for sister", "sister gifts", "sister"], heads);
  assert.equal(map1.get("gift for sister"), "sister");
  assert.equal(map1.get("sister gifts"), "sister");
  assert.equal(map1.get("sister"), "sister");

  const map2 = dedupeBatchKeywords(["gift for mom", "mom gift", "mug gift for mom"], heads);
  assert.equal(map2.get("gift for mom"), "mom gift");
  assert.equal(map2.get("mom gift"), "mom gift");
  assert.equal(map2.get("mug gift for mom"), "mug gift for mom");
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
