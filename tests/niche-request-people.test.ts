import assert from "node:assert/strict";
import test from "node:test";
import { latestPerKeyword, periodStart, statsByPerson } from "../lib/niche-research/request-people";
import type { ScanRequestView } from "../lib/niche-research/scan-requests";

const req = (id: string, by: string, watchItemId: string, stage: ScanRequestView["stage"], createdAt: string, podSales?: number) =>
  ({
    id, requestedById: by, requestedByName: by.toUpperCase(), watchItemId, stage, createdAt,
    summary: podSales == null ? null : { podSales, asinCount: 10 },
  }) as unknown as ScanRequestView;

const rows = [
  req("1", "a", "w1", "done", "2026-12-20T03:00:00.000Z", 100),
  req("2", "b", "w1", "done", "2026-12-24T03:00:00.000Z", 100),
  req("3", "a", "w2", "done", "2026-12-24T03:00:00.000Z", 300),
  req("4", "a", "w3", "failed", "2026-12-24T03:00:00.000Z"),
  req("5", "b", "w4", "waiting", "2026-12-20T03:00:00.000Z"),
  req("6", "b", "w5", "cancelled", "2026-12-24T03:00:00.000Z"),
];

test("ngách hai người cùng gửi tính cho cả hai, xem chung chỉ một dòng", () => {
  const stats = statsByPerson(rows, 0);
  assert.deepEqual(stats.map((p) => [p.id, p.sent, p.done, p.failed, p.open, p.avgSales]), [
    ["a", 3, 2, 1, 0, 200],
    ["b", 2, 1, 0, 1, 100],
  ]);
  assert.deepEqual(latestPerKeyword(rows).map((r) => r.id), ["2", "3", "4", "5", "6"]);
});

test("khoảng ngày theo giờ VN, yêu cầu đang chờ luôn tính", () => {
  const now = Date.parse("2026-12-24T18:00:00.000Z"); // 01:00 ngày 25 giờ VN
  assert.equal(new Date(periodStart("today", now)).toISOString(), "2026-12-24T17:00:00.000Z");
  assert.equal(new Date(periodStart("7d", now)).toISOString(), "2026-12-18T17:00:00.000Z");
  const stats = statsByPerson(rows, Date.parse("2026-12-23T17:00:00.000Z"));
  assert.deepEqual(stats.map((p) => [p.id, p.sent, p.done, p.open]), [["a", 2, 1, 0], ["b", 2, 1, 1]]);
});
