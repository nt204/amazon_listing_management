import assert from "node:assert/strict";
import test from "node:test";
import { applySheet, restoreLayout, sheetFilterOptions, stretchWidths, type SheetField } from "@/lib/shopify/sheet";
import { shopifyRatios } from "@/lib/shopify/formulas";

interface Row { code: string; at: string; total: number | null }
const rows: Row[] = [
  { code: "rv9", at: "2026-12-02 08:00", total: 9.5 },
  { code: "rv10", at: "2026-11-30 21:00", total: null },
  { code: "rv2", at: "2026-12-02 23:00", total: 100 },
];
const vi = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}`;
const fields: SheetField<Row>[] = [
  { id: "code", value: (r) => r.code, text: (r) => `#${r.code}` },
  { id: "at", value: (r) => r.at, text: (r) => vi(r.at) + r.at.slice(10), filterText: (r) => vi(r.at) },
  { id: "total", value: (r) => r.total, text: (r) => (r.total == null ? "" : r.total.toFixed(2)) },
];
const codes = (r: Row[]) => r.map((x) => x.code);

test("sắp xếp: số theo độ lớn, mã theo số, ô trống luôn cuối", () => {
  assert.deepEqual(codes(applySheet(rows, fields, {}, "", { id: "total", dir: "desc" })), ["rv2", "rv9", "rv10"]);
  assert.deepEqual(codes(applySheet(rows, fields, {}, "", { id: "total", dir: "asc" })), ["rv9", "rv2", "rv10"]);
  assert.deepEqual(codes(applySheet(rows, fields, {}, "", { id: "code", dir: "asc" })), ["rv2", "rv9", "rv10"]);
});

test("lọc nhiều cột cùng lúc và tìm chữ", () => {
  const byDay = { at: new Set(["02/12/2026"]) };
  assert.deepEqual(codes(applySheet(rows, fields, byDay, "", { id: "code", dir: "asc" })), ["rv2", "rv9"]);
  assert.deepEqual(codes(applySheet(rows, fields, { ...byDay, total: new Set(["9.50"]) }, "", { id: "code", dir: "asc" })), ["rv9"]);
  assert.deepEqual(codes(applySheet(rows, fields, {}, "#RV10", { id: "code", dir: "asc" })), ["rv10"]);
});

test("danh sách giá trị lọc theo đúng thứ tự, (Trống) ở cuối", () => {
  assert.deepEqual(sheetFilterOptions(rows, fields, "at", {}), [{ label: "30/11/2026", count: 1 }, { label: "02/12/2026", count: 2 }]);
  assert.deepEqual(sheetFilterOptions(rows, fields, "total", {}).map((o) => o.label), ["9.50", "100.00", "(Trống)"]);
});

test("cách bày cột đã lưu: giữ thứ tự, bỏ cột lạ, chèn cột mới, hỏng thì về mặc định", () => {
  const col = (id: string, o = {}) => ({ id, label: id, visible: true, width: 100, ...o });
  const defaults = { columns: [col("a"), col("b"), col("c")], frozenThrough: "a" };
  const out = restoreLayout({ columns: [col("c", { width: 200 }), col("x"), col("a", { visible: false })], frozenThrough: "x" }, defaults);
  assert.deepEqual(out.columns.map((c) => c.id), ["c", "a", "b"]);
  assert.equal(out.columns[0].width, 200);
  assert.equal(out.frozenThrough, "a");
  assert.equal(restoreLayout("hỏng", defaults), defaults);
  assert.equal(restoreLayout({ columns: defaults.columns.map((c) => ({ ...c, visible: false })) }, defaults), defaults);
});

test("giãn cột: chỉ cột chưa khóa / chưa tự chỉnh nhận phần dư", () => {
  const w = stretchWidths([{ id: "a", width: 100, fixed: true }, { id: "b", width: 100, fixed: false }, { id: "c", width: 300, fixed: false }], 900);
  assert.deepEqual([...w.values()], [100, 200, 600]);
});

test("tỷ lệ: công thức như Amazon, thiếu số liệu thì để trống", () => {
  const r = shopifyRatios({ revenue: 200, adsFee: 50, adsRevenue: 125, baseCost: 40, profit: 60 });
  assert.deepEqual(r, { margin: 0.3, roi: 1.5, tacos: 0.25, acos: 0.4 });
  assert.deepEqual(shopifyRatios({ revenue: 0, adsFee: 0, adsRevenue: 0, baseCost: 0, profit: -5 }), { margin: null, roi: null, tacos: null, acos: null });
});
