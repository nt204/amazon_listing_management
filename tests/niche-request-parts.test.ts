import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { changedParts, knownParam, mergeParts, splitRequests } from "@/lib/niche-research/request-parts";
import type { ScanRequestView } from "@/lib/niche-research/scan-requests";

const hash = (t: string) => createHash("sha1").update(t).digest("hex").slice(0, 12);
const now = Date.parse("2026-12-31T03:20:00Z"); // 10:20 VN
const row = (id: string, stage: string, finishedAt: string | null = null, position: number | null = null) =>
  ({ id, stage, finishedAt, position }) as unknown as ScanRequestView;
const base = [
  row("r", "running"), row("w1", "waiting", null, 1), row("w2", "waiting", null, 2),
  row("h", "done", "2026-12-31T03:05:00Z"), row("t", "failed", "2026-12-30T17:30:00Z"), row("o", "done", "2026-12-30T16:59:00Z"),
  row("c", "cancelled"),
];
const ids = (rows: ScanRequestView[]) => rows.map((r) => r.id).sort();

test("chia phần theo trạng thái và giờ xong (ngày theo giờ VN)", () => {
  const p = splitRequests(base, now);
  assert.deepEqual([ids(p.active), ids(p.waiting), ids(p.hour), ids(p.today), ids(p.old)], [["r"], ["w1", "w2"], ["h"], ["t"], ["c", "o"]]);
});

test("lần sau chỉ gửi phần đã đổi, ghép lại vẫn đủ danh sách", () => {
  const first = mergeParts({}, changedParts(base, "", now, hash));
  assert.deepEqual(ids(first.requests), ids(base));
  // w1 quét xong, w2 lên vị trí 1; sang giờ mới
  const later = now + 3_600_000;
  const next = [row("w2", "waiting", null, 1), row("w1", "done", "2026-12-31T04:10:00Z"), ...base.slice(3)];
  const diff = changedParts(next, knownParam(first.held), later, hash);
  assert.equal(diff.old.rows, undefined);
  assert.deepEqual([ids(diff.waiting.rows!), ids(diff.hour.rows!), ids(diff.today.rows!)], [["w2"], ["w1"], ["h", "t"]]);
  const merged = mergeParts(first.held, diff);
  assert.deepEqual(ids(merged.requests), ids(next));
  assert.equal(changedParts(next, knownParam(merged.held), later, hash).waiting.rows, undefined);
});
