import assert from "node:assert/strict";
import { test } from "node:test";
import { AGE_BUCKETS, AIS_BUCKETS, bucketLines, projectedStorageFees } from "../lib/accounting/aged-inventory";
import { parseFbaInventoryReport } from "../lib/accounting/live-inventory";

const header = ["snapshot-date", "sku", "asin", "available", "inbound-quantity", "Total Reserved Quantity", "item-volume", "storage-volume", ...AIS_BUCKETS.map((b) => b.report)];
const file = (...rows: (string | number)[][]) => [header, ...rows].map((r) => r.join("\t")).join("\n");

test("tách phụ phí tồn lâu theo khoảng tuổi và đọc thể tích", () => {
  const [r] = parseFbaInventoryReport(file(["2026-12-28", "A1", "B0A", 10, 0, 2, 0.012635, 0.15162, 1, 2, 3, 4, 5, 6, 7, 8])).rows;
  assert.equal(r.itemVolume, 0.012635);
  assert.equal(r.storageVolume, 0.15162);
  assert.deepEqual(Object.values(r.aisBuckets!), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(r.aisCost, 36);
});

test("ô trống giữ null; dòng trùng SKU cộng phí và storage volume, không cộng item volume", () => {
  const { rows } = parseFbaInventoryReport(file(
    ["2026-12-28", "A1", "B0A", 1, 0, 0, 0.5, 0.5, 1, "", "", "", "", "", "", ""],
    ["2026-12-28", "a1", "B0A", 2, 0, 0, 0.5, 1, 2, "", "", "", "", "", "", 4],
    ["2026-12-28", "A2", "B0B", 0, 0, 0, "", "", "", "", "", "", "", "", "", ""],
  ));
  assert.equal(rows.length, 2);
  assert.equal(rows[0].itemVolume, 0.5);
  assert.equal(rows[0].storageVolume, 1.5);
  assert.equal(rows[0].aisBuckets!.ais_181_210, 3);
  assert.equal(rows[0].aisBuckets!.ais_211_240, null);
  assert.equal(rows[0].aisCost, 7);
  assert.equal(rows[1].itemVolume, null);
  assert.equal(rows[1].aisCost, null);
});

test("số cái theo tuổi hàng: chỉ hiện khoảng khác 0, toàn 0 hiện 0, file trống thì trống", () => {
  const head = ["sku", "available", "inbound-quantity", "Total Reserved Quantity", ...AGE_BUCKETS.map((b) => b.report)].join("\t");
  const { rows } = parseFbaInventoryReport([head, "A\t44\t0\t0\t0\t0\t5\t41\t0\t0", "B\t0\t0\t0\t0\t0\t0\t0\t0\t0", "C\t0\t0\t0\t\t\t\t\t\t"].join("\n"));
  const lines = rows.map((r) => bucketLines(AGE_BUCKETS, r.ageUnits!, String));
  assert.deepEqual(lines[0], [{ label: "181–270", value: "5" }, { label: "271–365", value: "41" }]);
  assert.deepEqual(lines[1], [{ label: "", value: "0" }]);
  assert.deepEqual(lines[2], []);
});

test("phí dự tính: mốc nào cũng có phí lưu kho thường, từ 181 ngày cộng phí tồn lâu, từ 366 ngày không thấp hơn mức theo cái", () => {
  const fees = (v: number | null, n: number, rate: number) => projectedStorageFees(v, n, rate).map((b) => Number(b.fee.toFixed(2)));
  assert.deepEqual(projectedStorageFees(10, 100, 0.78).slice(0, 3).map((b) => b.label), ["0–90", "91–180", "181–210"]);
  assert.deepEqual(fees(10, 100, 0.78), [7.8, 7.8, 12.8, 17.8, 22.8, 62.3, 64.8, 66.8, 76.8, 86.8]);
  assert.deepEqual(fees(4, 151, 0).slice(-2), [45.3, 52.85]);
  assert.deepEqual(fees(null, 5, 2.4), []);
  assert.deepEqual(fees(0, 0, 2.4), []);
});
