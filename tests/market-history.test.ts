import assert from "node:assert/strict";
import test from "node:test";

import {
  currentVolumeRecords,
  keywordMonthRecords,
  monthStart,
  scanSnapshotRecords,
  vnDate,
  xrayDailyRecords,
  xraySnapshotRecord,
} from "../lib/niche-research/market-history";
import type { NicheResearchRow } from "../lib/niche-research/types";

const row = (asin: string, metrics: Record<string, unknown> | null, keywords: unknown[] = []) =>
  ({ hit: { asin }, seenAt: [], metrics, classification: null, keywords }) as unknown as NicheResearchRow;

test("vnDate: ngày theo giờ VN (UTC 18:00 = sáng hôm sau ở VN)", () => {
  assert.equal(vnDate(new Date("2026-12-14T18:00:00Z")), "2026-12-15");
});

test("scanSnapshotRecords: lấy chỉ số, gộp trùng ASIN, bỏ dòng không có số", () => {
  const records = scanSnapshotRecords(
    [
      row("A1", { monthlySales: 223.4, bsr: 84757, price: 6.96, reviews: 91, rating: 4.6, variations: 1, availableDays: 391 }),
      row("A2", { monthlySales: 50, salesSource: "asin_child", parentSales: 900 }),
      row("A3", { monthlySales: null, bsr: null, price: null, reviews: null }),
      row("A4", null),
    ],
    "2026-12-15",
  );
  assert.equal(records.length, 2);
  assert.deepEqual(records[0], {
    asin: "A1", snapshot_date: "2026-12-15", source: "scan", monthly_sales: 223, parent_sales: null,
    sales_source: "sellersprite", bsr: 84757, price: 6.96, reviews: 91, rating: 4.6, variations: 1, available_days: 391,
  });
  assert.equal(records[1].sales_source, "asin_child");
  assert.equal(records[1].parent_sales, 900);
});

test("xrayDailyRecords: gộp BSR + số bán theo ngày, bỏ ngày sai dạng / null", () => {
  const records = xrayDailyRecords("A1", {
    bsrHistory: { history: { "2026-11-13": 2364093, "2026-11-14": 757790, "2026-11-15": null } },
    childSales: { history: { "2026-11-14": 1.333, "2026-11-16": 0.36, junk: 5 } },
  });
  const byDay = Object.fromEntries(records.map((r) => [r.day, r]));
  assert.deepEqual(Object.keys(byDay).sort(), ["2026-11-13", "2026-11-14", "2026-11-16"]);
  assert.deepEqual(byDay["2026-11-14"], { asin: "A1", day: "2026-11-14", bsr: 757790, child_sales: 1.33 });
  assert.equal(byDay["2026-11-16"].bsr, null);
  assert.deepEqual(xrayDailyRecords("A1", { error: "No data available" }), []);
});

test("xraySnapshotRecord: số con là monthly_sales; không biến thể thì dùng số cha", () => {
  const multi = xraySnapshotRecord("A1", {
    productData: { bsr: 1112, price: 7.45, numberOfVariations: 33 },
    salesHistory: { last30DaysSales: 22142 },
    childSales: { last30DaysSales: 276 },
  }, "2026-12-15");
  assert.equal(multi?.monthly_sales, 276);
  assert.equal(multi?.parent_sales, 22142);
  const single = xraySnapshotRecord("A2", { productData: { numberOfVariations: 1 }, salesHistory: { last30DaysSales: 40 } }, "2026-12-15");
  assert.equal(single?.monthly_sales, 40);
  assert.equal(xraySnapshotRecord("A3", { productData: {} }, "2026-12-15"), null);
});

test("keywordMonthRecords: chuỗi monthlySearches → tháng, chuẩn hoá keyword, gộp trùng", () => {
  assert.equal(monthStart("202510"), "2025-10-01");
  assert.equal(monthStart("2025-10"), "2025-10-01");
  assert.equal(monthStart("202513"), null);
  const records = keywordMonthRecords([
    row("A1", null, [{ keyword: "Dog  Mom Ornament", monthlySearches: [["202510", 100], ["202511", 500.6], ["bad", 1]] }]),
    row("A2", null, [{ keyword: "dog mom ornament", monthlySearches: [["202511", 520]] }, { keyword: "x" }]),
  ]);
  assert.deepEqual(
    records.map((r) => [r.keyword_norm, r.month, r.search_volume, r.source]),
    [
      ["dog mom ornament", "2025-10-01", 100, "sellersprite"],
      ["dog mom ornament", "2025-11-01", 520, "sellersprite"],
    ],
  );
});

test("currentVolumeRecords: tháng lúc tra, bỏ số trống / 0", () => {
  const records = currentVolumeRecords(
    "US",
    "helium10_cerebro",
    [{ keyword: "Gnome+Ornament", search_volume: 1200 }, { keyword: "a", search_volume: 0 }, { keyword: "b", search_volume: null }],
    new Date("2026-12-31T18:00:00Z"),
  );
  assert.deepEqual(records, [
    { marketplace: "US", keyword_norm: "gnome ornament", month: "2027-01-01", source: "helium10_cerebro", search_volume: 1200 },
  ]);
});
