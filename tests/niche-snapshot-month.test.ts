import assert from "node:assert/strict";
import test from "node:test";
import { parseSnapshotMonth, pastCutoff, snapshotCutoff, snapshotEndLabel, trimCache, vnMonth } from "../lib/niche-research/snapshot-month";

test("tháng xem lại: chỉ nhận dạng YYYY-MM", () => {
  assert.equal(parseSnapshotMonth("2026-12"), "2026-12");
  for (const bad of [null, undefined, "", "2026-13", "2026-1", "12/2026", "2026-12-31", "1999-12"]) assert.equal(parseSnapshotMonth(bad), null);
});

test("mốc cuối tháng tính theo giờ VN, qua năm đúng", () => {
  assert.equal(snapshotCutoff("2026-12").toISOString(), "2026-12-31T17:00:00.000Z");
  assert.equal(snapshotCutoff("2027-02").toISOString(), "2027-02-28T17:00:00.000Z");
  assert.equal(snapshotEndLabel("2026-12"), "31/12/2026");
  assert.equal(snapshotEndLabel("2028-02"), "29/02/2028");
  // 23:59 ngày 31/12 còn thuộc tháng 12, 00:00 ngày 1/1 thì không
  assert.equal(vnMonth(new Date("2026-12-31T16:59:59Z")), "2026-12");
  assert.equal(vnMonth(new Date("2026-12-31T17:00:00Z")), "2027-01");
});

test("tháng chưa hết hoặc tháng sau = bản mới nhất; hết tháng mới chốt", () => {
  const now = new Date("2026-12-28T03:00:00Z");
  assert.equal(pastCutoff(null, now), null);
  assert.equal(pastCutoff("2026-12", now), null);
  assert.equal(pastCutoff("2027-03", now), null);
  assert.equal(pastCutoff("2026-11", now)?.toISOString(), "2026-11-30T17:00:00.000Z");
  assert.equal(pastCutoff("2026-12", new Date("2027-07-10T03:00:00Z"))?.toISOString(), "2026-12-31T17:00:00.000Z");
});

test("bộ nhớ đệm chỉ bỏ bản tháng cũ thừa, giữ bản mới nhất", () => {
  const cache = new Map([["t:365", 1], ["t:365@a", 2], ["t:365@b", 3], ["t:90", 4], ["t:365@c", 5]]);
  trimCache(cache, (k) => k.includes("@"), 2);
  assert.deepEqual([...cache.keys()], ["t:365", "t:365@b", "t:90", "t:365@c"]);
});
