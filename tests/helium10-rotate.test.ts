import assert from "node:assert/strict";
import test from "node:test";
import { rotateAccounts, type Turn } from "../lib/helium10-rotate";

const turn = (left: string[], extra: Partial<Turn> = {}): Turn => ({ left, failed: [], searches: 0, busy: false, reason: "", ...extra });
/** Đồng hồ giả: nghỉ là cộng giờ, không đợi thật. */
const clock = () => { let at = 1_000; const waits: number[] = []; return { waits, now: () => at, wait: async (ms: number) => { waits.push(ms); at += ms; } }; };

test("Hết lượt tra thì phần còn lại sang tài khoản kế, không gọi lại tài khoản đã hết", async () => {
  const calls: string[] = [], c = clock();
  const done = await rotateAccounts(["a", "b", "c"], ["x", "y"], async (account, words) => {
    calls.push(`${account}:${words.join("")}`);
    return account === "x" ? turn(["b", "c"], { reason: "hết lượt" }) : turn([], { searches: 1 });
  }, c);
  assert.deepEqual(calls, ["x:abc", "y:bc"]);
  assert.deepEqual([done.failed, done.searches, c.waits], [[], 1, []]);
});

test("Bị chặn thì đổi tài khoản ngay, cả hai cùng bị chặn mới nghỉ", async () => {
  const calls: string[] = [], c = clock();
  const left = [["b", "c"], ["c"], []];
  await rotateAccounts(["a", "b", "c"], ["x", "y"], async (account, words) => {
    calls.push(`${account}:${words.join("")}`);
    const rest = left.shift()!;
    return turn(rest, { busy: rest.length > 0 });
  }, c);
  assert.deepEqual(calls, ["x:abc", "y:bc", "x:c"]);
  assert.deepEqual(c.waits, [60_000]);
});

test("Bị chặn mãi thì dừng, từ còn lại ghi lý do của từng tài khoản", async () => {
  let runs = 0; const c = clock();
  const done = await rotateAccounts(["a"], ["x", "y"], async (account) => { runs++; return account === "x" ? turn(["a"], { busy: true, reason: "429" }) : turn(["a"], { reason: "hết lượt" }); }, c);
  assert.equal(runs, 7);
  assert.deepEqual(c.waits, [60_000, 120_000, 240_000, 480_000, 600_000]);
  assert.deepEqual(done.failed, [{ keyword: "a", reason: "x: 429; y: hết lượt" }]);
});
