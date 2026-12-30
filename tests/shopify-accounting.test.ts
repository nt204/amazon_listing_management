import assert from "node:assert/strict";
import test from "node:test";
import { buildDays, buildFeeRows, buildSkuRows, type LineInput, type TxnInput } from "@/lib/shopify/calc";
import {
  detectTable, normalizeOrderCode, parseAds, parseBaseCosts, parseCostCode, parseDateTime, parseMoney, parseOrders, parseSkuMap, parseTransactions,
} from "@/lib/shopify/import-parse";

const txn = (o: Partial<TxnInput>): TxnInput => ({
  id: "1", storeId: 1, date: "2026-12-08", type: "charge", orderCode: "rv1", amount: 100, fee: 3, net: 97, isFirstCharge: true, ...o,
});
const line = (o: Partial<LineInput>): LineInput => ({ storeId: 1, orderCode: "rv1", sku: "A", quantity: 1, unitPrice: 10, isTip: false, ...o });

test("đọc số tiền kiểu Việt và kiểu Mỹ", () => {
  assert.equal(parseMoney("35,9"), 35.9);
  assert.equal(parseMoney("$1,234.50"), 1234.5);
  assert.equal(parseMoney("1.234,50"), 1234.5);
  assert.equal(parseMoney("1,234"), 1234);
  assert.equal(parseMoney("-12.5"), -12.5);
  assert.equal(parseMoney(""), null);
  assert.equal(parseMoney("abc"), null);
});

test("giữ giờ store, ngày có gạch chéo là ngày/tháng/năm", () => {
  assert.equal(parseDateTime("2026-12-08 21:12:06 -0500"), "2026-12-08 21:12");
  assert.equal(parseDateTime("08/12/2026 21:12"), "2026-12-08 21:12");
  assert.equal(parseDateTime("12/31/2026"), null);
  assert.equal(parseDateTime("31/02/2026"), null);
});

test("mã đơn: bỏ dấu #, hàng gửi lại tính vào đơn gốc, bỏ dòng vỡ", () => {
  assert.equal(normalizeOrderCode("#rv1332"), "rv1332");
  assert.equal(normalizeOrderCode("omega_market: united-states"), null);
  assert.deepEqual(parseCostCode("RS-rv1011"), { orderCode: "rv1011", rawCode: "RS-rv1011", isReship: true });
  assert.deepEqual(parseCostCode("rv1046R1"), { orderCode: "rv1046", rawCode: "rv1046R1", isReship: true });
  assert.deepEqual(parseCostCode("rv1001"), { orderCode: "rv1001", rawCode: "rv1001", isReship: false });
});

test("nhận loại bảng theo tiêu đề, không nhầm tab tính toán Basecost-Fee", () => {
  assert.equal(detectTable([["Order ID", "NetPrice"]]), "basecost");
  assert.equal(detectTable([["Date", "STORE"]]), "ads");
  assert.equal(detectTable([["STORE", "SKU", "Mockup", "SKU", null, "PIC MKT", "PIC Idea"]]), "skumap");
  assert.equal(detectTable([["Transactio", "Type", "Order", "SKU", "Amount", "Fee", "Net", "Revenue", "Basecost", "STORE", "PIC MKT"]]), null);
});

test("đơn nhiều dòng: tổng lấy dòng đầu, Tip không phải sản phẩm", () => {
  const { rows, errors } = parseOrders([
    ["Name", "Created at", "Total", "Lineitem name", "Lineitem quantity", "Lineitem price", "Lineitem sku"],
    ["#rv1", "2026-12-08 10:00", "40.39", "Cap", 2, 15, "A"],
    ["#rv1", "2026-12-08 10:00", null, "Tip", 1, 4.49, null],
    ["omega_market: us", null, null, null, null, null, null],
  ]);
  assert.deepEqual(errors, []);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].total, 40.39);
  assert.deepEqual(rows[0].lines.map((l) => l.isTip), [false, true]);
});

test("nạp lại cùng file ra cùng khóa; hai dòng giống hệt nhau vẫn là hai giao dịch", () => {
  const table = [
    ["Transaction Date", "Type", "Order", "Amount", "Fee", "Net", "Checkout"],
    ["2026-12-08 10:00:30 -0500", "charge", "#rv1", "35.90", "1.27", "34.63", "#9"],
    ["2026-12-08 10:00:30 -0500", "charge", "#rv1", "35.90", "1.27", "34.63", "#9"],
  ];
  const a = parseTransactions(table).rows.map((r) => r.key);
  assert.equal(new Set(a).size, 2);
  assert.deepEqual(parseTransactions(table).rows.map((r) => r.key), a);
});

test("ads số âm trong sheet lưu số dương; dòng sai được báo", () => {
  const { rows, errors } = parseAds([["Date", "STORE"], [null, "Ranvibes"], ["08/12/2026", "Ranvibes", "-312,45"], ["13/13/2026", "", 5]]);
  assert.deepEqual(rows, [{ day: "2026-12-08", storeName: "Ranvibes", spend: 312.45, campaign: "" }]);
  assert.equal(errors.length, 1);
  assert.equal(parseBaseCosts([["Order ID", "NetPrice"], ["rv1", "x"]]).errors.length, 1);
  assert.equal(parseSkuMap([["STORE", "SKU", "Mockup", "SKU", null, "PIC MKT"], ["Ranvibes", null, "M", "A-1", null, "T"]]).rows[0].sku, "A-1");
});

test("profit theo ngày: trừ base cost một lần, refund vào ngày hoàn, báo đơn thiếu cost và khoản khác", () => {
  const rows = buildFeeRows(
    [
      txn({}),
      txn({ id: "2", amount: 10, fee: 1, net: 9, isFirstCharge: false }),
      txn({ id: "3", orderCode: "rv2", amount: 50, fee: 2, net: 48 }),
      txn({ id: "4", date: "2026-12-09", type: "refund", amount: -100, fee: 0, net: -100, isFirstCharge: false }),
      txn({ id: "5", date: "2026-12-09", type: "marketplace sales tax", amount: -2.52, fee: 0, net: -2.52, isFirstCharge: false }),
    ],
    [line({ quantity: 3 }), line({ sku: "", isTip: true })],
    [{ storeId: 1, orderCode: "rv1", cost: 6.3, factory: "Printbelle" }, { storeId: 1, orderCode: "rv1", cost: 7.1, factory: "Printbelle" }],
    [{ storeId: 1, sku: "a", mockup: "", picMkt: "Thuan" }],
  );
  assert.deepEqual(rows[0].picMkt, ["Thuan"]);
  assert.deepEqual(rows[0].sup, ["Printbelle"]);
  assert.deepEqual(rows[1].sup, []);
  const [d1, d2, d3] = buildDays(rows, [{ storeId: 1, date: "2026-12-08", campaign: "", spend: 20, revenue: 0 }, { storeId: 1, date: "2026-12-10", campaign: "", spend: 5, revenue: 0 }]);
  assert.deepEqual(
    [d1.revenue, d1.shopifyFee, d1.baseCost, d1.adsFee, d1.profit, d1.orders, d1.units, d1.missingCost],
    [160, 6, 13.4, 20, 120.6, 2, 3, 1],
  );
  assert.deepEqual([d2.refund, d2.other, d2.profit], [-100, -2.52, -100]);
  assert.deepEqual([d3.date, d3.profit], ["2026-12-10", -5]);
});

test("theo SKU: chia tiền theo giá trị dòng, tổng không đổi, ads dò SKU dài trước", () => {
  const lines = [line({ sku: "CAP-1", unitPrice: 30 }), line({ sku: "CAP-10", unitPrice: 10 })];
  const rows = buildFeeRows([txn({})], lines, [{ storeId: 1, orderCode: "rv1", cost: 8 }], []);
  const out = buildSkuRows(rows, lines, [
    { storeId: 1, date: "2026-12-08", campaign: "test-cap-10-us", spend: 9, revenue: 0 },
    { storeId: 1, date: "2026-12-08", campaign: "khac", spend: 4, revenue: 0 },
  ], []);
  const by = Object.fromEntries(out.map((r) => [r.sku, r]));
  assert.equal(by["CAP-1"].revenue, 75);
  assert.equal(by["CAP-10"].revenue, 25);
  assert.equal(by["CAP-1"].baseCost, 6);
  assert.equal(by["CAP-10"].adsFee, 9);
  assert.equal(by[""].adsFee, 4);
});
