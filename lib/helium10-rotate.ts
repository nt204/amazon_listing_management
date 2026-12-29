export interface ShotFailure { keyword: string; reason: string }
/** Một tài khoản làm xong lượt của mình: `left` là phần nó chưa làm được, `busy` là vừa bị Helium 10 chặn 429. */
export interface Turn { left: string[]; failed: ShotFailure[]; searches: number; busy: boolean; reason: string }

const REST_MS = [60_000, 120_000, 240_000, 480_000, 600_000];
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/**
 * Xoay các tài khoản Helium 10: tài khoản hết lượt tra hoặc bị chặn thì phần còn lại sang tài khoản kế, mọi tài khoản cùng bị chặn mới phải nghỉ.
 * Tài khoản chạy hết lượt mà không bị chặn thì không gọi lại, vì phần còn lại nó không làm được.
 */
export async function rotateAccounts<A extends string>(
  words: string[], accounts: A[], run: (account: A, words: string[]) => Promise<Turn>, { wait = sleep, now = Date.now }: { wait?: (ms: number) => Promise<void>; now?: () => number } = {},
): Promise<{ failed: ShotFailure[]; searches: number }> {
  const lanes = accounts.map((account) => ({ account, until: 0, rests: 0, done: false, reason: "" }));
  const failed: ShotFailure[] = [];
  let left = words, searches = 0;
  while (left.length) {
    const [lane] = lanes.filter((l) => !l.done).sort((a, b) => a.until - b.until);
    if (!lane) break;
    const rest = lane.until - now();
    if (rest > 0) {
      console.log(`  Helium 10 báo quá nhiều yêu cầu, nghỉ ${Math.ceil(rest / 60_000)} phút`);
      await wait(rest);
    }
    const turn = await run(lane.account, left);
    failed.push(...turn.failed);
    searches += turn.searches;
    lane.reason = turn.reason;
    if (turn.left.length < left.length) lane.rests = 0;
    left = turn.left;
    if (turn.busy && lane.rests < REST_MS.length) lane.until = now() + REST_MS[lane.rests++];
    else lane.done = true;
  }
  const reason = lanes.map((l) => `${l.account}: ${l.reason}`).join("; ");
  return { failed: [...failed, ...left.map((keyword) => ({ keyword, reason }))], searches };
}
