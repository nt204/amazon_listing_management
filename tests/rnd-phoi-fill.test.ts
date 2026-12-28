import assert from "node:assert/strict";
import test from "node:test";
import type { AppIdea } from "../lib/rnd/store-agent/app-report";
import { planned, plPlan, SOP } from "../lib/rnd/store-agent/phoi-facts";
import { fillable, filledPlan, parseFill, readMoney } from "../lib/rnd/store-agent/phoi-fill";

const idea = (o: { price?: number | null; fba?: number | null; sup?: number | null } = {}): AppIdea => {
  const sups = o.sup ? [{ sup: "Ella", name: "Bottle", price: o.sup, moq: 30 }] : [];
  const plan = plPlan({ year: 2026, running: false, pair: null, phoi: null, ownPrice: null, marketPrice: o.price === undefined ? 21.99 : o.price, fba: o.fba ?? null, quote: o.sup ? { price: o.sup, bulk: null, from: "giá Ella báo trong file" } : null });
  return { ownPrice: null, marketPrice: 30, phoiPrice: o.price === null ? null : { mid: o.price ?? 21.99 }, cost: { sups, lots: [], trial: null, facts: { plan, fee: o.fba ? { fba: o.fba } : null } } } as unknown as AppIdea;
};

test("đọc số tiền: phẩy hay chấm đều được, trống là chưa điền, chữ và số âm thì báo sai", () => {
  assert.deepEqual(["5,30", " $5.3 ", 5.304, "", null, undefined].map(readMoney), [5.3, 5.3, 5.3, null, null, null]);
  for (const bad of ["năm đô", "-1", "0", "0.001", "1001", "1.2.3", "1,234.50"]) assert.equal(readMoney(bad), undefined, String(bad));
});

test("yêu cầu lưu: phải có store và phôi, số sai thì nói rõ ô nào", () => {
  assert.deepEqual(parseFill({ storeId: "s", phoi: " 32oz Water Bottle ", base: "5,3", fba: "" }), { storeId: "s", phoi: "32oz water bottle", base: 5.3, fba: null });
  assert.match(parseFill({ storeId: "s", phoi: "x", base: "abc", fba: 4 }) as string, /^Giá vốn/);
  assert.match(parseFill({ storeId: "s", phoi: "x", base: 4, fba: -1 }) as string, /^Phí FBA/);
  assert.equal(typeof parseFill({ phoi: "x" }), "string");
  assert.equal(typeof parseFill(null), "string");
});

test("chỉ hỏi đúng ô còn thiếu; đã có P/L thì không hỏi", () => {
  assert.deepEqual(fillable(idea()), ["base", "fba"]);
  assert.deepEqual(fillable(idea({ fba: 4.9 })), ["base"]);
  assert.deepEqual(fillable(idea({ sup: 5 })), ["fba"]);
  assert.deepEqual(fillable(idea({ sup: 5, fba: 4.9 })), []);
  assert.deepEqual(fillable({ cost: null }), []);
});

test("điền đủ thì ra P/L đúng công thức SOP, theo giá đúng phôi chứ không theo giá lẫn phôi khác", () => {
  const plan = filledPlan(idea(), { base: 5.3, fba: 4.92 })!;
  assert.deepEqual(plan.cases.map((c) => c.profit), [planned(21.99, 5.3, 4.92, SOP.tacosTest).profit, planned(21.99, 5.3, 4.92, SOP.tacosWin).profit]);
  assert.equal(plan.from?.base, "số team điền");
  assert.deepEqual(filledPlan(idea(), { base: 5.3, fba: null })!.missing, ["phí FBA"]);
  assert.deepEqual(filledPlan(idea({ price: null }), { base: 5.3, fba: 4 })!.cases[0].price, 30);
  assert.deepEqual(filledPlan(idea(), undefined)!.missing, ["giá vốn", "phí FBA"]);
});

test("số đã có trong báo cáo được giữ, ô team điền không đè lên", () => {
  const plan = filledPlan(idea({ sup: 6 }), { base: 1, fba: 4 })!;
  assert.equal(plan.cases[0].base, 6);
  assert.equal(filledPlan(idea({ fba: 4.9 }), { base: 5, fba: 1 })!.cases[0].amazon, planned(21.99, 5, 4.9, SOP.tacosTest).amazon);
});
