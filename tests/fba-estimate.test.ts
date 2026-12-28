import assert from "node:assert/strict";
import { test } from "node:test";
import { estimatePhoi, fulfillmentFee, placementFee, referralFee, sizeOf } from "../lib/accounting/fba-estimate";
import { storageCost } from "../lib/accounting/storage-fee-plan";

const near = (a: number | null, b: number) => assert.ok(a != null && Math.abs(a - b) < 1e-6, `${a} ≠ ${b}`);

test("xếp cỡ theo ví dụ của Amazon và các mốc", () => {
  assert.equal(sizeOf([9, 13.8, 0.7], 2.88 / 16).tier, "Small standard");
  assert.equal(sizeOf([8.5, 4.8, 1], 6.08 / 16).tier, "Large standard");
  assert.equal(sizeOf([18.1, 10, 5], 3).tier, "Small bulky");
  assert.equal(sizeOf([30, 20, 10], 5).tier, "Medium bulky");
  assert.equal(sizeOf([60, 20, 10], 5).tier, null);
});
test("cân tính phí: lấy số lớn hơn, riêng Small standard lấy cân thật", () => {
  near(sizeOf([10, 10, 6], 1).shipLb, 600 / 139);
  near(sizeOf([15, 12, 0.75], 0.2).shipLb, 0.2);
});
test("hàng Bulky mỏng tính như dày 2 inch; Large standard thì không (áo thun ví dụ của Amazon: 0.72 lb)", () => {
  near(sizeOf([24, 16, 1], 1).shipLb, (24 * 16 * 2) / 139);
  near(sizeOf([13, 9, 0.85], 5.4 / 16).shipLb, 99.45 / 139);
});
test("giá bán dưới $10 đúng ví dụ của Amazon (trang GMUTB89XM7AATPR3)", () => {
  near(fulfillmentFee(sizeOf([13.8, 9, 0.7], 2.88 / 16), 9.99, "Home and Kitchen"), 2.72 * 1.035);
  near(fulfillmentFee(sizeOf([13, 9, 0.85], 5.4 / 16), 9.99, "Clothing and Accessories"), 3.96 * 1.035);
  near(fulfillmentFee(sizeOf([24, 7.5, 6], 7.9), 9.99, "Home and Kitchen"), 9.46 * 1.035);
});
test("phí giao hàng đúng bảng 2027, đã cộng 3,5%", () => {
  const large = (lb: number) => ({ tier: "Large standard" as const, cuft: 0, shipLb: lb });
  near(fulfillmentFee(large(1.34), 29.95, "Home and Kitchen"), 5.57 * 1.035);
  near(fulfillmentFee(large(1.34), 29.95, "Clothing and Accessories"), 6.13 * 1.035);
  near(fulfillmentFee(large(1), 9.99, "Home and Kitchen"), 3.78 * 1.035);
  near(fulfillmentFee(large(3.3), 60, "Home and Kitchen"), (7.73 + 0.16) * 1.035);
  near(fulfillmentFee({ tier: "Small bulky", cuft: 0, shipLb: 5.2 }, 20, "Home and Kitchen"), (7.51 + 5 * 0.39) * 1.035);
});
test("phí chia kho lấy mức cao nhất của khoảng", () => {
  assert.equal(placementFee({ tier: "Large standard", cuft: 0, shipLb: 1.5 }), 0.5);
  assert.equal(placementFee({ tier: "Extra-large bulky", cuft: 0, shipLb: 13 }), 4.1);
});
test("lưu kho: Bulky giá nền riêng; quần áo giá thấp ở 181–270 ngày", () => {
  const feb = { units: 1, volume: 1, start: "2027-01-31", days: 28 };
  near(storageCost({ ...feb, age: 0, bulky: true }).storage, 0.56);
  near(storageCost({ ...feb, age: 200, lowAged: true }).aged, 1);
  near(storageCost({ ...feb, age: 280, lowAged: true }).aged, 5.9);
  near(storageCost({ units: 1, volume: 1, age: 200, start: "2026-12-31", days: 31, lowAged: true }).aged, 0);
});
test("tổng = các khoản cộng lại; chưa nhập giá vốn thì không có tiền còn lại; quá cỡ thì không tính", () => {
  const input = { sidesIn: [10, 8, 2] as [number, number, number], unitLb: 0.9, price: 29.95, baseCost: 5, days: 90, start: "2027-02-01", category: "Home and Kitchen" as const };
  const e = estimatePhoi(input)!;
  near(e.total, 5 + e.referral + e.fulfillment + e.placement + e.storage + e.aged);
  near(e.left, 29.95 - e.total);
  const noBase = estimatePhoi({ ...input, baseCost: null })!;
  assert.equal(noBase.left, null);
  near(noBase.total, e.total - 5);
  assert.equal(estimatePhoi({ ...input, sidesIn: [70, 10, 10] }), null);
});
test("phí sàn theo ngành hàng, đúng ví dụ của Amazon", () => {
  near(referralFee(33, "Toys and Games"), 4.95);
  near(referralFee(8, "Watches"), 1.28);
  near(referralFee(1500, "Watches"), 240);
  near(referralFee(7000, "Watches"), 405);
  near(referralFee(15, "Clothing and Accessories"), 0.75);
  near(referralFee(20, "Clothing and Accessories"), 2);
  near(referralFee(29.95, "Clothing and Accessories"), 29.95 * 0.17);
  near(referralFee(29.95, "Jewelry"), 5.99);
  near(referralFee(1, "Home and Kitchen"), 0.3);
  near(referralFee(1, "Grocery and Gourmet"), 0.08);
});
test("ngành không được giá dưới $10: bàn là ví dụ của Amazon ra $7.32", () => {
  near(fulfillmentFee(sizeOf([12.6, 6.6, 5.5], 3.35), 9.99, "Compact Appliances"), 7.32 * 1.035);
});
