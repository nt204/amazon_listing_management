import assert from "node:assert/strict";
import test from "node:test";
import type { MarketAsin } from "../lib/rnd/store-agent/core";
import { ideaPrice, phoiPriceOf } from "../lib/rnd/store-agent/phoi-price";

let id = 0;
const a = (title: string, price: number | null, o: Partial<MarketAsin> = {}): MarketAsin => ({
  asin: `B${id++}`, niche: "", pt: "tumbler", material: "metal", form: "", title, sales: 100, basis: "asin", price, reviews: null, age: null, parent: null, ...o,
});
const bullet = [
  a("Hunting Gifts for Men 17 oz Bullet Tumbler", 32.99, { parent: "P1", sales: 457 }),
  a("250 We The People 17oz Cool Bullet Tumbler", 26.99, { parent: "P1", sales: 689 }),
  a("17oz Bullet Tumbler for Men Stainless Steel Copper", 21.99),
  a("Gun Deer Water Bottle, Hunt Bullet Tumbler With Lid", 16.99, { pt: "thermo" }),
];

test("giá theo phôi: chỉ lấy đúng kiểu cốc ở mọi ngách, kể cả mẫu bị xếp nhầm loại hàng", () => {
  const p = phoiPriceOf([
    ...bullet, a("USMC 30 oz Tumbler with Handle, Marine Corps Mug", 39.99), a("Bullet Shape Car Coaster", 13.99, { pt: "car coaster" }),
    a("Bullet Tumbler chia đều từ cả nhóm", 50, { basis: "rough", sales: 900 }), a("Bullet Tumbler bán ít", 51, { sales: 20 }), a("Bullet Tumbler không giá", -1),
  ], "bullet tumbler", 28)!;
  assert.deepEqual([p.count, p.mid, p.low, p.high, p.trimmed], [4, 24.49, 16.99, 32.99, false]);
  assert.deepEqual(p.list.map((x) => x.price), [16.99, 21.99, 26.99, 32.99]);
});

test("giá theo phôi: biến thể cùng giá tính một lần, và cần 3 listing khác nhau", () => {
  const twin = a("17oz Bullet Tumbler for Men, đen", 26.99, { parent: "P1" });
  assert.equal(phoiPriceOf([...bullet, twin], "bullet tumbler", 28)!.count, 4);
  const two = phoiPriceOf(bullet.slice(0, 3), "bullet tumbler", 28)!;
  assert.deepEqual([two.count, two.mid, two.low], [3, null, null]);
});

test("giá theo phôi: đúng cỡ, đúng chất liệu, tên gõ sai ở Bảng mã vẫn khớp", () => {
  const cups = [a("Dog Mom 14 oz Tumbler", 17), a("Grandpa Tumbler 14oz", 19), a("Nurse Travel Cup, 14 OZ", 21), a("Cat 30 oz Tumbler", 35)];
  assert.equal(phoiPriceOf(cups, "14oz tumbler", null)!.mid, 19);
  const o = (title: string, price: number, material: string) => a(title, price, { pt: "ornament", material });
  const tree = [o("Dog Ornament", 10, "acrylic"), o("Cat Ornament", 12, "acrylic"), o("Owl Ornament", 14, "acrylic"), o("Fox Ornament", 30, "glass")];
  assert.equal(phoiPriceOf(tree, "aryclic ornament", null)!.mid, 12);
  const cards = [1, 2, 3].map((x) => a(`Pop-up Card mẫu ${["hoa", "tim", "cây"][x - 1]}`, 9 + x, { pt: "card", material: "paper" }));
  assert.equal(phoiPriceOf([...cards, a("Flat Card", 3, { pt: "card" })], "3d popup card", null)!.mid, 11);
});

test("giá theo phôi: bỏ mẫu của chính store, bỏ mẫu rẻ hơn nửa giá store và đếm lại", () => {
  const p = phoiPriceOf([...bullet, a("Bullet Tumbler nhựa mini", 9.99)], "bullet tumbler", 28, new Set([bullet[2].asin]))!;
  assert.deepEqual([p.count, p.cheap, p.mid], [3, 1, null]);
  const packs = phoiPriceOf([...bullet, a("12 Pcs Bullet Tumbler Bulk", 60), a("Bullet Tumbler Set of 4", 70), a("1 Pc Bullet Tumbler 2 Sided", 24)], "bullet tumbler", 28)!;
  assert.deepEqual([packs.count, packs.packs, packs.mid], [5, 2, 24]);
  assert.equal(phoiPriceOf(bullet, "món chưa khai báo", 28), null);
});

test("giá theo phôi: từ 8 mẫu trở lên thì khoảng giá là nửa số mẫu nằm giữa", () => {
  const many = [5, 10, 11, 12, 13, 14, 15, 16, 60].map((price, x) => a(`Bullet Tumbler ${"abcdefghi"[x]}${x}`, price));
  const p = phoiPriceOf(many, "bullet tumbler", null)!;
  assert.deepEqual([p.count, p.mid, p.low, p.high, p.trimmed, p.list.length], [9, 13, 11, 15, true, 8]);
});

test("giá để so: đúng ngách đủ 3 listing thì không trộn ngách khác, thiếu thì lấy cả phôi và giữ lại mẫu đúng ngách", () => {
  const hunting = [a("Hunting Bullet Tumbler", 30), a("Deer Hunting Bullet Tumbler Camo", 31), a("Duck Hunting Bullet Tumbler Lake", 33)];
  const wide = phoiPriceOf([...bullet, ...hunting], "bullet tumbler", 28);
  const enough = ideaPrice(phoiPriceOf(hunting, "bullet tumbler", 28), wide)!;
  assert.deepEqual([enough.scope, enough.count, enough.mid, enough.near.length], ["niche", 3, 31, 0]);
  const few = ideaPrice(phoiPriceOf(hunting.slice(0, 2), "bullet tumbler", 28), wide)!;
  assert.deepEqual([few.scope, few.count, few.mid, few.near.map((x) => x.price)], ["phoi", 7, wide!.mid, [30, 31]]);
  assert.equal(ideaPrice(null, null), null);
});
