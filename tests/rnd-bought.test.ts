import assert from "node:assert/strict";
import test from "node:test";
import { boughtBy, boughtTerms, ordersFor, otherNiches, skuFinder, type BoughtRow, type BoughtTerm } from "../lib/rnd/store-agent/bought";
import type { ProductResult } from "../lib/rnd/store-agent/core";

const product = (sku: string, niche: string, phoi: string) => ({ sku, niche, phoi }) as ProductResult;
const row = (sku: string, term: string, orders: number): BoughtRow => ({ sku, term, orders, clicks: orders * 5, spend: orders, sales: orders * 16 });

test("SKU quảng cáo thiếu chữ cái đầu vẫn khớp; ra hai sản phẩm khác nhau thì không đoán", () => {
  const find = skuFinder([product("AONLEP1", "cat", "acrylic ornament"), product("AONLEP2", "cowboy", "acrylic ornament"), product("HONLEP2", "baby", "glass ornament")]);
  assert.equal(find("onlep1")?.niche, "cat");
  assert.equal(find("ONLEP2"), null);
  assert.equal(find("HONLEP2")?.niche, "baby");
});

test("gộp câu gõ theo phôi, bỏ ASIN đối thủ, báo đơn không khớp Bảng mã", () => {
  const products = [product("A1", "blue jay", "glass ornament"), product("A2", "cardinal", "glass ornament"), product("M1", "blue jay", "11oz mug")];
  const { terms, missed } = boughtTerms([row("A1", "Blue Jay Ornament", 5), row("A2", "blue jay ornament", 2), row("M1", "blue jay ornament", 1), row("A1", "b0hc5rx897", 9), row("ZZ", "x", 3)], products);
  assert.deepEqual(terms.map((t) => [t.term, t.phoi, t.orders, t.niches]), [["blue jay ornament", "glass ornament", 7, ["blue jay", "cardinal"]], ["blue jay ornament", "11oz mug", 1, ["blue jay"]]]);
  assert.equal(missed, 3);
});

test("gõ ngách khác mà vẫn mua: bỏ tên phôi, chữ tìm quà, ngách của mẫu, thương hiệu", () => {
  const products = [product("A1", "blue jay", "glass ornament"), product("T1", "mother in groom", "ceramic tray")];
  const { terms } = boughtTerms([
    row("A1", "blue jay ornament", 5), row("A1", "toronto christmas ornament", 4), row("A1", "ornament toronto", 2), row("A1", "glass ornament gifts for women", 3),
    row("A1", "dolly parton ornament", 3), row("T1", "mothers of the groom gift", 6),
  ], products);
  assert.deepEqual(otherNiches(terms).map((t) => [t.word, t.orders, t.said.length]), [["toronto", 6, 2]]);
});

test("đơn của store cho một ngách: đúng phôi, không lẫn người nhận khác", () => {
  const products = [product("T1", "sister", "ceramic tray"), product("A1", "sister", "glass ornament")];
  const { terms } = boughtTerms([row("T1", "grandma gifts", 4), row("T1", "great grandma gifts", 9), row("T1", "gifts from grandma", 7), row("A1", "grandma ornament", 5)], products);
  assert.equal(ordersFor(terms, "grandma", "ceramic tray"), 4);
});

test("đơn của đúng nhóm khách: nhiều cách gọi, bỏ chữ phải loại, đúng phôi", () => {
  const t = (term: string, orders: number, phoi = "bullet tumbler"): BoughtTerm => ({ term, phoi, niches: [], skus: [], orders, clicks: 0, spend: 0, sales: 0 });
  const terms = [t("army veteran gifts for men", 9), t("vietnam vet cup", 4), t("army veteran wife shirt", 3), t("army gifts", 50), t("army veteran mug", 7, "20oz tumbler")];
  assert.equal(boughtBy(terms, "Bullet Tumbler", { text: "army veteran|vietnam vet", not: "wife" }), 13);
  assert.equal(boughtBy(terms, "bullet tumbler", {}), 0);
  const trays = [t("gifts for aunts from niece", 19, "ceramic tray"), t("niece gifts from aunt", 2, "ceramic tray")];
  assert.equal(boughtBy(trays, "ceramic tray", { text: "niece" }), 2, "mua tặng dì không phải khách của khay cháu gái");
});
