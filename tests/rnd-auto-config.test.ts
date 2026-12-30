import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { AUTO_DEFAULT, nextStore, readConfig, whyIdle, type QueueStore } from "../lib/rnd/store-agent/auto";
import { batchesOf, runResult, stepOf, weekOf, whyEnded } from "../lib/rnd/store-agent/auto-files";

const s = (name: string, todo: number, ord = 0, blocked = false): QueueStore => ({ name, todo, ord, blocked });

test("cấu hình sai ô nào thì ô đó về mặc định", () => {
  assert.deepEqual(readConfig(null), AUTO_DEFAULT);
  assert.deepEqual(readConfig({ enabled: true, cap: 5, usd: 10, model: "x", from: 19, to: "7" }), { ...AUTO_DEFAULT, enabled: true, usd: 10, from: 19 });
});

test("store còn nhiều đợt nhất đi trước, bằng nhau theo thứ tự xếp, bỏ store lỗi và store đang chờ", () => {
  assert.equal(nextStore([s("A", 1, 1), s("B", 2, 2)]), "B");
  assert.equal(nextStore([s("A", 1, 2), s("B", 1, 1)]), "B");
  assert.equal(nextStore([s("A", 3, 1, true), s("B", 1, 2), s("C", 1, 3)], new Set(["B"])), "C");
  assert.equal(nextStore([s("A", 0)]), null);
});

test("lý do không mở đợt mới", () => {
  const on = { ...AUTO_DEFAULT, enabled: true }, work = [s("A", 1)];
  assert.equal(whyIdle(on, 10, 50, work), null);
  assert.equal(whyIdle({ ...on, enabled: false }, 10, 50, work), "Đang tắt");
  assert.match(whyIdle(on, 3, 50, work)!, /5h/);
  assert.equal(whyIdle({ ...on, from: 19, to: 7 }, 23, 50, work), null);
  assert.equal(whyIdle({ ...on, from: 19, to: 7 }, 6, 50, work), null);
  assert.match(whyIdle({ ...on, from: 19, to: 7 }, 12, 50, work)!, /19h/);
  assert.match(whyIdle(on, 10, 85, work)!, /85%/);
  assert.equal(whyIdle(on, 10, null, [s("A", 1, 0, true)]), "Hết việc");
});

test("đợt xong và đợt đang dở đọc từ thư mục của store", () => {
  const dir = mkdtempSync(join(tmpdir(), "rnd-"));
  try {
    mkdirSync(join(dir, "xong"));
    writeFileSync(join(dir, "xong", "20261230T0708-dot.json"), JSON.stringify({ at: "2026-12-30T06:37:38.836Z", pairs: [1, 2, 3] }));
    writeFileSync(join(dir, "xong", "20261230T0708-ideas.json"), JSON.stringify({ ideas: [1], later: [1, 2] }));
    writeFileSync(join(dir, "dot.json"), JSON.stringify({ at: "2026-12-30T08:00:00.000Z", pairs: [1] }));
    assert.deepEqual(batchesOf(dir), [
      { startedAt: "2026-12-30T06:37:38.836Z", finishedAt: "2026-12-30T07:08:00.000Z", pairs: 3, kept: 1, later: 2 },
      { startedAt: "2026-12-30T08:00:00.000Z", finishedAt: null, pairs: 1, kept: null, later: null },
    ]);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("bước đang chạy đọc từ danh sách tiến trình", () => {
  const base = "bash scripts/rnd-auto/vong.sh 2 2340\nbash scripts/rnd-auto/dem.sh --store=LIMIMA --gui\n";
  assert.equal(stepOf("vim scripts/rnd-auto/dem.sh\nbash scripts/rnd-auto/may.sh"), null);
  assert.deepEqual(stepOf(`${base}node --import tsx scripts/rnd-store-agent.ts tra-thieu --store=LIMIMA`), { store: "LIMIMA", step: "Tra lượt tìm còn thiếu" });
  assert.deepEqual(stepOf(`${base}claude -p --model claude-opus-5-6\nnode scripts/rnd-store-agent.ts trang1`), { store: "LIMIMA", step: "AI đang xét" });
});

test("nhật ký: phút, chi phí, hạn mức tuần, lý do dừng", () => {
  const log = ["cắt dở}", JSON.stringify({ type: "rate_limit_event", rate_limit_info: { unifiedWindows: { seven_day: { utilization: 0.53, resetsAt: 200 } } } }), JSON.stringify({ type: "result", duration_ms: 120_000, total_cost_usd: 4.5 })].join("\n");
  assert.deepEqual(runResult(log), { minutes: 2, cost: 4.5 });
  assert.equal(weekOf(log, 100), 53);
  assert.equal(weekOf(log, 300), null);
  assert.equal(whyEnded("== A", 0).kind, "done");
  assert.equal(whyEnded("A: ĐÃ XÉT HẾT, chỉ còn 3 cặp", 1).kind, "empty");
  assert.equal(whyEnded("A còn 30 ý chưa duyệt, bỏ qua tối nay.", 0).kind, "waiting");
  assert.equal(whyEnded("write CONNECTION_CLOSED 127.0.0.1\n(!) A chưa đưa được ý lên app.", 1).note, "Đứt kết nối server");
  assert.equal(whyEnded("(!) Hết hạn mức tuần của Claude, mở lại sau 40 giờ.", 1).kind, "waiting");
  assert.equal(whyEnded("(!) A còn mâu thuẫn, chưa đưa ý lên app.", 1).note, "(!) A còn mâu thuẫn, chưa đưa ý lên app.");
});
