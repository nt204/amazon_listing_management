import assert from "node:assert/strict";
import { test } from "node:test";

import { coreKey, pickVariants, searchWordForProductType } from "../lib/niche-research/keyword-expansion";

test("phôi kế toán → chữ tìm kiếm", () => {
  assert.equal(searchWordForProductType("glass ornament"), "ornament");
  assert.equal(searchWordForProductType("bullet tumbler"), "tumbler");
  assert.equal(searchWordForProductType("stained glass suncatcher"), "suncatcher");
  assert.equal(searchWordForProductType("3d popup card"), "card");
  assert.equal(searchWordForProductType("garden flag"), "garden flag");
  assert.equal(searchWordForProductType("sweatshirt"), "sweatshirt");
  assert.equal(searchWordForProductType("stone"), null);
});

test("lõi keyword bỏ năm, chữ đệm, số nhiều, thứ tự", () => {
  assert.equal(coreKey("Wedding Anniversary Ornament 2026"), coreKey("anniversary wedding christmas ornaments"));
  assert.notEqual(coreKey("25th wedding anniversary ornament"), coreKey("wedding anniversary ornament"));
});

test("chọn top biến thể đúng ngách, bỏ trùng lõi và volume thấp", () => {
  const picked = pickVariants({
    niche: "wedding anniversary",
    productWord: "ornament",
    seedKeyword: "wedding anniversary ornament",
    top: 3,
    minSearchVolume: 200,
    existingCores: new Set([coreKey("personalized wedding anniversary ornament")]),
    keywords: [
      { keyword: "wedding anniversary ornament 2026", searchVolume: 9000 }, // cùng lõi keyword gốc
      { keyword: "anniversary ornament", searchVolume: 8000 }, // thiếu chữ "wedding"
      { keyword: "personalized wedding anniversary ornament", searchVolume: 7000 }, // đã theo dõi
      { keyword: "25th wedding anniversary ornament", searchVolume: 5000 },
      { keyword: "25th wedding anniversary ornaments 2026", searchVolume: 4000 }, // trùng lõi biến thể trên
      { keyword: "wedding anniversary ornament for couple", searchVolume: 3000 },
      { keyword: "50th wedding anniversary ornament", searchVolume: 2500 },
      { keyword: "1st wedding anniversary ornament", searchVolume: 2400 }, // quá top 3
      { keyword: "wedding anniversary ornament photo", searchVolume: 100 }, // volume thấp
    ],
  });
  assert.deepEqual(
    picked.map((p) => p.keyword),
    ["25th wedding anniversary ornament", "wedding anniversary ornament for couple", "50th wedding anniversary ornament"],
  );
});

test("bỏ keyword dạng tiêu đề sản phẩm và có brand lớn; sun catcher = suncatcher", () => {
  const picked = pickVariants({
    niche: "police",
    productWord: "tumbler",
    seedKeyword: "police tumbler",
    top: 3,
    minSearchVolume: 100,
    keywords: [
      { keyword: "made in usa | police tumbler 20 oz | gift", searchVolume: 900 },
      { keyword: "tervis police officer tumbler", searchVolume: 800 },
      { keyword: "swig police tumbler", searchVolume: 700 },
      { keyword: "police tumbler dog toy", searchVolume: 600 },
      { keyword: "police officer tumbler", searchVolume: 500 },
    ],
  });
  assert.deepEqual(picked.map((p) => p.keyword), ["police officer tumbler"]);
  assert.equal(coreKey("40th anniversary sun catcher"), coreKey("40th anniversary suncatcher"));
});
