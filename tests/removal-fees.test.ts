import assert from "node:assert/strict";
import { test } from "node:test";
import type { InventoryTonRow } from "../lib/accounting/inventory-ton-db";
import { disposalFees, liquidationNet } from "../lib/accounting/removal-fees";
import { volumeLines } from "../lib/accounting/ton-info-lines";

test("Standard: đúng từng bậc cân nặng", () => {
  const f = (w: number) => disposalFees(w, "Standard-Size");
  assert.deepEqual(f(0.5), { removal: 0.84, liquidation: 0.25 });
  assert.deepEqual(f(0.51), { removal: 1.53, liquidation: 0.3 });
  assert.deepEqual(f(1.39), { removal: 2.27, liquidation: 0.35 });
  assert.deepEqual(f(2.1), { removal: 3.95, liquidation: 0.6 });
});

test("Oversize dùng bảng giá riêng", () => {
  assert.deepEqual(disposalFees(3, "Oversize"), { removal: 6.36, liquidation: 0.9 });
  assert.deepEqual(disposalFees(12, "Large Bulky"), { removal: 16.44, liquidation: 2.3 });
});

test("thiếu cân nặng hoặc size tier → để trống", () => {
  assert.equal(disposalFees(null, "Standard-Size"), null);
  assert.equal(disposalFees(1, null), null);
});

test("tiền thanh lý còn lại = 5% giá bán − 15% của số đó − phí xử lý; thiếu giá thì trống", () => {
  assert.equal(liquidationNet(20, 0.3)!.toFixed(4), "0.5500");
  assert.equal(liquidationNet(6, 0.35)!.toFixed(4), "-0.0950");
  assert.equal(liquidationNet(null, 0.3), null);
  assert.equal(liquidationNet(0, 0.3), null);
});

test("ô Volume có thêm cân nặng 1 cái (lb); thiếu số nào thì bỏ dòng đó", () => {
  const lines = (r: Partial<InventoryTonRow>) => volumeLines({ item_volume: null, storage_volume: null, weight_lb: null, ...r } as InventoryTonRow);
  assert.deepEqual(lines({ item_volume: 0.0282, storage_volume: 4.03, weight_lb: 0.93 }), [
    { label: "", value: "0.028 / 4.03" },
    { label: "", value: "0.93 lb" },
  ]);
  assert.deepEqual(lines({ item_volume: 0.0282, storage_volume: 4.03 }), [{ label: "", value: "0.028 / 4.03" }]);
  assert.deepEqual(lines({}), []);
});
