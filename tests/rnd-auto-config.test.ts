import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { AUTO_DEFAULT, nextStore, readConfig, slotFloor, slotOf, whyIdle, type QueueStore } from "../lib/rnd/store-agent/auto";
import { freshTips, splitIdeas, type AppIdea } from "../lib/rnd/store-agent/app-report";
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

test("lịch tuần theo giờ VN: tới giờ thì chạy, lỡ thì chạy bù trong đêm, tới sáng thì bỏ", () => {
  const vn = (text: string) => new Date(`${text}:00+07:00`), thu = [4];
  assert.equal(slotOf(thu, 22, vn("2026-12-31T21:59"), "2026-12-29"), null);
  assert.deepEqual(slotOf(thu, 22, vn("2026-12-31T22:00"), "2026-12-29"), { date: "2026-12-31", state: "due" });
  assert.equal(slotOf(thu, 22, vn("2026-12-31T22:01"), "2026-12-31"), null);
  assert.deepEqual(slotOf(thu, 22, vn("2027-01-01T06:59"), "2026-12-29"), { date: "2026-12-31", state: "due" });
  assert.deepEqual(slotOf(thu, 22, vn("2027-01-01T07:00"), "2026-12-29"), { date: "2026-12-31", state: "missed" });
  assert.equal(slotOf([], 22, vn("2026-12-31T22:00"), null), null);
  assert.equal(slotOf([7], 22, vn("2027-01-03T22:30"), "2026-12-31")?.date, "2027-01-03");
  // Vừa đặt lịch chiều thứ Tư: tối thứ Tư vẫn chạy; đặt lúc 23h thì đợi tuần sau
  assert.equal(slotOf([3], 22, vn("2026-12-30T22:00"), slotFloor(22, vn("2026-12-30T16:00")))?.state, "due");
  assert.equal(slotOf([3], 22, vn("2026-12-30T23:30"), slotFloor(22, vn("2026-12-30T23:00"))), null);
});

test("NEW chỉ ở ý của đợt mới nhất và trong 7 ngày", () => {
  const idea = (tipAt?: string, tip = true) => ({ tip, tipAt }) as AppIdea, now = Date.parse("2027-01-08T00:00:00Z");
  const old = idea("2026-12-31T16:00:00Z"), fresh = idea("2027-01-07T16:10:00Z"), base = idea(undefined, false), undated = idea();
  assert.deepEqual([...freshTips([old, fresh, base, undated], now)], [fresh]);
  assert.deepEqual([...freshTips([old, base], Date.parse("2027-01-05T00:00:00Z"))], [old]);
  assert.equal(freshTips([old], now).size, 0);
  assert.equal(freshTips([base], now).size, 0);
});

test("đã bấm hoặc quá 4 tuần chưa bấm thì rời danh sách chính, hàng đang bán ở lại", () => {
  const idea = (niche: string, direction: AppIdea["direction"], tipAt?: string) => ({ niche, phoi: "p", direction, tipAt }) as AppIdea;
  const pick = (niche: string) => ({ niche, phoi: "p", status: "approved" as const, reason: null, by: null, at: "2027-01-01T00:00:00Z" });
  const ideas = [
    idea("selling", "hien_co"), idea("more", "them_mau", "2026-12-01T00:00:00Z"), idea("moreDone", "them_mau"),
    idea("fresh", "ngach_moi", "2027-01-20T00:00:00Z"), idea("stale", "phoi_moi", "2026-12-30T00:00:00Z"), idea("base", "ngach_moi"), idea("done", "ngach_moi", "2026-12-01T00:00:00Z"),
  ];
  const at = (now: string) => { const s = splitIdeas({ ideas, generatedAt: "2026-12-28T00:00:00Z" }, ["selling", "moreDone", "done"].map(pick), Date.parse(now)); return [s.main, s.decided, s.old].map((l) => l.map((i) => i.niche)); };
  assert.deepEqual(at("2027-01-28T00:00:00Z"), [["selling", "more", "fresh"], ["moreDone", "done"], ["stale", "base"]]);
  assert.deepEqual(at("2027-01-25T00:00:00Z"), [["selling", "more", "fresh", "stale", "base"], ["moreDone", "done"], []]);
});
