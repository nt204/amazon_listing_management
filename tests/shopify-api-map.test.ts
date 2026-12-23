import assert from "node:assert/strict";
import test from "node:test";
import { mapOrder, mapTransaction, matchFileTransactions, storeTime, type ApiOrder, type ApiTransaction } from "@/lib/shopify/api-map";

const TZ = "America/Denver";
const usd = (amount: string) => ({ shopMoney: { amount } });
const order = (o: Partial<ApiOrder> = {}): ApiOrder => ({
  legacyResourceId: "1", name: "#rv1001", createdAt: "2026-12-08T04:30:00Z", cancelledAt: null, test: false, currencyCode: "USD",
  displayFinancialStatus: "PAID", displayFulfillmentStatus: "PARTIALLY_FULFILLED",
  subtotalPriceSet: usd("30"), totalShippingPriceSet: usd("5"), totalTaxSet: usd("0"), totalDiscountsSet: usd("0"),
  totalPriceSet: usd("35"), totalRefundedSet: usd("0"),
  lineItems: { pageInfo: { hasNextPage: false }, nodes: [
    { sku: "A", name: "Cap", vendor: "V", quantity: 2, originalUnitPriceSet: usd("15") },
    { sku: null, name: "Tip", vendor: null, quantity: 1, originalUnitPriceSet: usd("3") },
  ] },
  ...o,
});
const txn = (o: Partial<ApiTransaction> = {}): ApiTransaction => ({
  id: 9, type: "charge", test: false, payout_id: 7, payout_status: "paid", currency: "USD", amount: "35.00", fee: "1.20", net: "33.80",
  source_order_id: 1, processed_at: "2026-12-08T04:30:00Z", ...o,
});
const map = (t: ApiTransaction) => mapTransaction(t, TZ, new Map([["1", "rv1001"]]), new Map([[7, "2026-12-10"]]));

test("đổi giờ theo múi giờ store, kể cả nửa đêm và giờ mùa hè", () => {
  assert.equal(storeTime("2026-12-08T04:30:00Z", TZ), "2026-12-07 21:30");
  assert.equal(storeTime("2026-12-08T07:05:00Z", TZ), "2026-12-08 00:05");
  assert.equal(storeTime("2026-10-13T09:10:57Z", TZ), "2026-10-13 03:10");
});

test("đơn API ra cùng dạng với file export", () => {
  const o = mapOrder(order(), TZ);
  assert.equal(o.orderCode, "rv1001");
  assert.equal(o.financialStatus, "paid");
  assert.equal(o.fulfillmentStatus, "partial");
  assert.deepEqual(o.lines.map((l) => [l.sku, l.quantity, l.unitPrice, l.isTip]), [["A", 2, 15, false], [null, 1, 3, true]]);
});

test("dừng khi thiếu dữ liệu thay vì lưu sai", () => {
  assert.throws(() => mapOrder(order({ lineItems: { pageInfo: { hasNextPage: true }, nodes: [] } }), TZ));
  assert.throws(() => map(txn({ source_order_id: 2 })));
  assert.equal(map(txn({ source_order_id: null })).orderCode, null);
});

test("ghép giao dịch từ file: mỗi giao dịch API chỉ dùng một lần", () => {
  const api = [map(txn())];
  assert.equal(api[0].payoutDate, "2026-12-10");
  const f = { id: "1", at: "2026-12-07 21:30", orderCode: "rv1001", amount: 35, fee: 1.2, net: 33.8 };
  const r = matchFileTransactions([f, { ...f, id: "2" }], api);
  assert.deepEqual(r.matched, [{ id: "1", key: "api|9" }]);
  assert.deepEqual(r.unmatched.map((u) => u.id), ["2"]);
});
