import assert from "node:assert/strict";
import { test } from "node:test";
import type { InventoryTonRow } from "../lib/accounting/inventory-ton-db";
import { linesFromStock, planCost, type PlanLine } from "../lib/accounting/storage-fee-plan";

const line = (l: Partial<PlanLine>): PlanLine => ({ id: "x", code: "X", units: 10, age: 0, ageLabel: null, volume: 0.1, weight: 0.93, price: 20, sizeTier: "Standard-Size", ...l });
const near = (a: number | null, b: number) => assert.ok(a != null && Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);

test("trọn tháng = giá tháng; đổi mùa giữa T12 và T1", () => {
  near(planCost(line({}), "2026-11-30", 31).storage, 2.4);
  near(planCost(line({}), "2026-11-30", 62).storage, 2.4 + 0.78);
});
test("trước 01/02/2027: phụ phí chỉ thu ngày 15, theo tuổi hàng ngày đó", () => {
  near(planCost(line({ age: 200 }), "2026-12-31", 14).aged, 0);
  near(planCost(line({ age: 200 }), "2026-12-31", 31).aged, 1); // 215 ngày → $1/cu.ft
  near(planCost(line({ age: 165 }), "2026-12-31", 15).aged, 0); // 180 ngày
});
test("từ 01/02/2027: giá gộp theo ngày, có mức tối thiểu theo cái", () => {
  const feb = planCost(line({ age: 300 }), "2027-01-31", 28);
  near(feb.storage! + feb.aged!, 6.68);
  near(planCost(line({ age: 190 }), "2027-01-31", 28).aged, 2);
  near(planCost(line({ age: 400, volume: 0.01 }), "2027-01-31", 28).aged, 3); // 10 cái × $0.30
});
test("thiếu số thì để trống, không đoán", () => {
  assert.deepEqual(planCost(line({ age: null, price: null }), "2026-12-26", 90), { storage: null, aged: null, removal: 15.3, liquidation: null });
});
test("chia theo tuổi hàng, tổng đúng bằng Available", () => {
  const row = { id: "a", sku: "S", available_units: 35, age_0_90: 20, age_181_270: 18 } as InventoryTonRow;
  const lines = linesFromStock(row);
  assert.deepEqual(lines.map((l) => l.age), [90, 270]);
  assert.equal(lines.reduce((s, l) => s + l.units!, 0), 35);
});
