import assert from "node:assert/strict";
import { test } from "node:test";
import { describeFbmCostTable, normalizeManualCosts, parseFbmCostTable } from "../lib/accounting/fbm-order-cost-parse";

test("file Order_*.xlsx: Order ID trùng chỉ lấy dòng đầu (Total Fee là tổng đơn)", () => {
  const parsed = parseFbmCostTable([
    ["Order ID", "Order Code", "Quantity", "Total Fee", "Status"],
    ["111-0000001-0000001", "A", 2, 10.5, "COMPLETED"],
    ["111-0000001-0000001", "A", 1, 10.5, "COMPLETED"],
    ["RESEND_111-0000002-0000002_1", "B", 1, 4.039999961853027, "CONFIRMED"],
    ["", "C", 1, 3, "COMPLETED"],
  ]);
  assert.ok(parsed);
  assert.equal(parsed.mode, "dedupe");
  assert.deepEqual(parsed.rows, [
    { orderId: "111-0000001-0000001", totalFee: 10.5 },
    { orderId: "RESEND_111-0000002-0000002_1", totalFee: 4.04 },
  ]);
  assert.equal(parsed.duplicates, 1);
  assert.equal(parsed.skipped, 1);
});

test("file export Printway: cộng NetPrice các dòng của đơn, bỏ dòng lặp", () => {
  const parsed = parseFbmCostTable([
    ["PWOrderId", "OrderName", "ItemSku", "Amount", "NetPrice"],
    [{ text: "PWN1", hyperlink: "https://x" }, "113-9792747-7906636", "SKU-1", 28.15, 28.7],
    [{ text: "PWN1", hyperlink: "https://x" }, "113-9792747-7906636", "SKU-2", 19.6, 19.6],
    [{ text: "PWN1", hyperlink: "https://x" }, "113-9792747-7906636", "SKU-2", 19.6, 19.6],
    ["PWN2", "114-0000000-0000000", "SKU-3", 8.55, 9.100000000000001],
  ]);
  assert.ok(parsed);
  assert.equal(parsed.mode, "sum_lines");
  assert.equal(parsed.orderColumn, "OrderName");
  assert.deepEqual(parsed.rows, [
    { orderId: "113-9792747-7906636", totalFee: 48.3 },
    { orderId: "114-0000000-0000000", totalFee: 9.1 },
  ]);
  assert.equal(parsed.duplicates, 1);
});

test("bảng không có cột Order ID / phí thì trả null", () => {
  assert.equal(parseFbmCostTable([["SKU", "Price"], ["A", 1]]), null);
});

test("dán tay: Order ID trùng lấy dòng sau, báo dòng thiếu phí", () => {
  const { rows, invalid } = normalizeManualCosts([
    { orderId: "111-1", totalFee: "5" },
    { orderId: "111-1", totalFee: "$6.25" },
    { orderId: "111-2", totalFee: "abc" },
    { orderId: "", totalFee: "" },
  ]);
  assert.deepEqual(rows, [{ orderId: "111-1", totalFee: 6.25 }]);
  assert.deepEqual(invalid, ["111-2"]);
});

test("nhận nhiều tên cột: Amazon Order ID / Mã đơn hàng + Total Cost / Tổng phí", () => {
  const a = parseFbmCostTable([["Amazon-Order-ID", "Shipping Fee", "Total Cost"], ["111-1", 3, 12]]);
  assert.equal(a?.orderColumn, "Amazon-Order-ID");
  assert.equal(a?.feeColumn, "Total Cost");
  const b = parseFbmCostTable([["Mã đơn hàng", "Tổng phí"], ["111-2", "9.5"]]);
  assert.deepEqual(b?.rows, [{ orderId: "111-2", totalFee: 9.5 }]);
  // gần đúng: "Customer Order Number" + "Total Production Cost"; không lấy PWOrderId / Shipping Fee
  const c = parseFbmCostTable([["PWOrderId", "Customer Order Number", "Shipping Fee", "Total Production Cost"], ["PW1", "111-3", 4, 7]]);
  assert.equal(c?.orderColumn, "Customer Order Number");
  assert.equal(c?.feeColumn, "Total Production Cost");
});

test("tên cột lạ: không tự nhận, người dùng chọn cột thì đọc được", () => {
  const table = [["Ma KH", "Tien xuong", "Ghi chu"], ["111-9", "12.3", "x"], ["111-9", "12.3", "y"]];
  assert.equal(parseFbmCostTable(table), null);
  assert.deepEqual(describeFbmCostTable(table), { headerRow: 0, headers: ["Ma KH", "Tien xuong", "Ghi chu"], orderCol: null, feeCol: null });
  const parsed = parseFbmCostTable(table, { order: 0, fee: 1 });
  assert.deepEqual(parsed?.rows, [{ orderId: "111-9", totalFee: 12.3 }]);
  assert.equal(parsed?.duplicates, 1);
  assert.equal(parseFbmCostTable(table, { order: 0, fee: 0 }), null);
  assert.equal(parseFbmCostTable(table, { order: 0, fee: 9 }), null);
});

test("có dòng tên bảng phía trên: lấy dòng nhiều cột nhất làm tiêu đề", () => {
  const table = [["Danh sách quét", "Danh sách quét", "Danh sách quét", "Danh sách quét", "Danh sách quét"], [], ["hang", "danh_muc", "node_id", "sales"], ["1", "Home", "3735061", "644114"]];
  assert.deepEqual(describeFbmCostTable(table).headers, ["hang", "danh_muc", "node_id", "sales"]);
  assert.deepEqual(parseFbmCostTable(table, { order: 2, fee: 3 })?.rows, [{ orderId: "3735061", totalFee: 644114 }]);
});
