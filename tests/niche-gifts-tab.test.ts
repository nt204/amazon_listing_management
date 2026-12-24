import assert from "node:assert/strict";
import test from "node:test";
import { isGiftsKeyword, pickGiftsTabIds } from "@/lib/niche-research/gifts-tab";
import { productHeads } from "@/lib/niche-research/gifts-variant";

const heads = productHeads(["ornament", "mug", "gifts"]);
const free = (id: string, keyword: string, podCount: number | null = null) => ({ id, keyword, productType: null, podCount });

test("cụm được thêm gifts hoặc gõ sẵn gift → ngách Gifts; cụm có phôi thì không", () => {
  for (const k of ["hockey prayer", "nurse gifts", "gifts for wine lovers"]) assert.ok(isGiftsKeyword(k, heads), k);
  for (const k of ["puffin ornament", "mug gift", "gifts", "anniversary card with gift"]) assert.ok(!isGiftsKeyword(k, heads), k);
  assert.ok(!isGiftsKeyword("hairdresser trinket dish", heads, ["trinket dish"]));
});

test("chỉ đưa ngách mới: tab Gifts đã có cụm cùng nghĩa (kể cả keyword đã gộp) thì bỏ qua", () => {
  const ids = pickGiftsTabIds(
    [
      { id: "g", keyword: "dad gifts", productType: "gifts", variants: ["papa gifts"] },
      free("1", "dad"),
      free("2", "gift for papa"),
      free("3", "border collie"),
      { id: "o", keyword: "border collie ornament", productType: "ornament" },
    ],
    heads,
  );
  assert.deepEqual([...ids], ["3"]);
});

test("nhiều cụm tự do cùng nghĩa → lấy dòng nhiều ASIN nhất", () => {
  const ids = pickGiftsTabIds([free("1", "quilter gifts", 3), free("2", "gifts for quilter", 9), free("3", "quilter")], heads);
  assert.deepEqual([...ids], ["2"]);
});
