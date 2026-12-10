import assert from "node:assert/strict";
import test from "node:test";
import { parseXray, xrayQuotaError } from "../lib/helium10-xray";

// Mẫu rút gọn từ phản hồi thật của h10api.pacvue.com/rta/black-box/sales (09/12/2026)
test("Xray: dùng số con (childSales), lưu kèm số cha và BSR trên trang", () => {
  const x = parseXray("B0FR44426L", {
    error: [],
    productData: { title: "HEXMOZ Cross Ornament", bsr: 1112, price: 7.45, parentAsin: "B0F4QK4HY9", numberOfVariations: 33 },
    salesHistory: { last30DaysSales: 22142 },
    childSales: { last30DaysSales: 276 },
    bsrHistory: { history: { "2026-12-06": 1150, "2026-12-07": 1277, "2026-12-08": null } },
    category: { name: "Home & Kitchen" },
  });
  assert.deepEqual(x, {
    asin: "B0FR44426L",
    sales: 276,
    parentSales: 22142,
    bsr: 1112,
    title: "HEXMOZ Cross Ornament",
    price: 7.45,
    parentAsin: "B0F4QK4HY9",
    variations: 33,
    category: "Home & Kitchen",
    childHistory: null,
  });
});

test("Xray: ASIN không biến thể thiếu childSales thì số cha là số của ASIN; thiếu BSR trang thì lấy ngày gần nhất", () => {
  const x = parseXray("B0SINGLE01", {
    productData: { numberOfVariations: 1 },
    salesHistory: { last30DaysSales: 40 },
    bsrHistory: { history: { "2026-12-05": 900, "2026-12-07": 800, "2026-12-08": null } },
  });
  assert.equal(x?.sales, 40);
  assert.equal(x?.bsr, 800);
});

test("Xray: ASIN có biến thể mà thiếu childSales thì không đoán số con", () => {
  const x = parseXray("B0VARIANT1", { productData: { numberOfVariations: 12 }, salesHistory: { last30DaysSales: 500 } });
  assert.equal(x?.sales, null);
  assert.equal(x?.parentSales, 500);
});

test("Xray: H10 không có số liệu → null", () => {
  assert.equal(parseXray("B0AAAAAAAA", { error: "No data available. Please, try again later.", productData: [], category: [] }), null);
  assert.equal(parseXray("B0AAAAAAAA", undefined), null);
});

test("Xray: hết hạn mức tài khoản → lỗi quota (không tính là lỗi ASIN)", () => {
  const error = xrayQuotaError({ status: "limit", total: 5000, left: 0 });
  assert.equal(error?.kind, "quota");
  assert.match(error?.message ?? "", /hết hạn mức/);
  assert.equal(xrayQuotaError({ status: "success" }), null);
});
