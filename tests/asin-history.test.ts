import assert from "node:assert/strict";
import test from "node:test";

import { salesPoints } from "../lib/niche-research/asin-history";
import type { AsinRecord } from "../lib/niche-research/asin-refresh";

const rec = (capturedAt: string, metrics: object, boughtText = "", kind: "scan" | "refresh" = "scan") =>
  ({ id: capturedAt, kind, capturedAt, row: { hit: { asin: "B0H36RSVFB", boughtText }, metrics } }) as unknown as AsinRecord;
const group = (monthlySales: number) => ({ monthlySales, variations: 40 });
const child = { monthlySales: 1617, variations: 40, salesSource: "asin_child", asinSalesAt: "2026-12-10T07:32:00Z" };

test("B0H36RSVFB: số Xray chỉ 1 ngày → vẽ theo nhãn Amazon đến ngày quét mới nhất", () => {
  const { source, points } = salesPoints([
    rec("2026-12-22T06:09:00Z", group(14203), "4K+ bought in past month"),
    rec("2026-12-09T08:13:00Z", child, "3K+ bought in past month"),
    rec("2026-12-06T02:03:00Z", { monthlySales: 2000, salesSource: "amazon_badge" }, "2K+ bought in past month", "refresh"),
    rec("2026-12-03T15:21:00Z", child, "2K+ bought in past month"),
  ]);
  assert.equal(source, "badge");
  assert.deepEqual(points.map((p) => p.value), [2000, 3000, 4000]);
  assert.equal(new Date(points[2].t).toISOString(), "2026-12-22T06:09:00.000Z");
});

test("bằng số ngày → ưu tiên số riêng, không trộn nhãn", () => {
  const { source, points } = salesPoints([
    rec("2026-12-02T03:00:00Z", { monthlySales: 460, variations: 1 }, "400+ bought in past month"),
    rec("2026-12-01T03:00:00Z", { monthlySales: 430, variations: 1 }, "400+ bought in past month"),
  ]);
  assert.equal(source, "own");
  assert.deepEqual(points.map((p) => p.value), [430, 460]);
});

test("chỉ có số cả nhóm, không có nhãn → không có điểm; gom ngày theo giờ VN", () => {
  assert.equal(salesPoints([rec("2026-12-01T03:00:00Z", group(900))]).points.length, 0);
  const { points } = salesPoints([
    rec("2026-12-01T18:00:00Z", group(900), "200+ bought in past month"),
    rec("2026-12-02T03:00:00Z", group(900), "300+ bought in past month"),
  ]);
  assert.deepEqual(points.map((p) => p.value), [300]);
});
