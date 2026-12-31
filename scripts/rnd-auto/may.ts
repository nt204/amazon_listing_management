// Vòng lặp của máy chạy Agent R&D (mở bằng may.sh): 15 giây một lần báo tiến độ lên DB, rảnh thì mở đợt kế theo cấu hình trên web.
import { execFileSync, spawn } from "node:child_process";
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";
import { nextStore, readConfig, slotOf, whyIdle, type AutoState, type QueueStore } from "../../lib/rnd/store-agent/auto";
import { tipCounts } from "../../lib/rnd/store-agent/auto-waiting";
import { batchesOf, runResult, stepOf, weekOf, whyEnded } from "../../lib/rnd/store-agent/auto-files";

const ROOT = join("output", "rnd-store"), LOGS = join(ROOT, "_nhat-ky");
const url = process.env.MAY_DB_URL ?? "";
if (!url) throw new Error("Chạy qua scripts/rnd-auto/may.sh.");
const sql = postgres(url, { max: 1, connect_timeout: 20, onnotice: () => undefined, connection: { statement_timeout: 30_000 } as never });
const say = (text: string) => console.log(`${new Date().toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour12: false })} ${text}`);
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

const tail = (file: string, bytes = 200_000) => {
  const size = statSync(file).size, from = Math.max(0, size - bytes), buffer = Buffer.alloc(size - from), fd = openSync(file, "r");
  try { readSync(fd, buffer, 0, buffer.length, from); } finally { closeSync(fd); }
  return buffer.toString("utf8");
};
const logsOf = (dir: string) => (existsSync(dir) ? readdirSync(dir) : []).filter((f) => /^chay-.*\.jsonl$/.test(f)).map((f) => join(dir, f));

/** Đợt đã báo xong thì thôi, không đọc lại nhật ký. */
const reported = new Set<string>();
async function report(store: { id: string; name: string }) {
  const dir = join(ROOT, store.name, "dem");
  for (const b of batchesOf(dir)) {
    const key = `${store.name}|${b.startedAt}`;
    if (reported.has(key)) continue;
    const runs = b.finishedAt ? logsOf(dir).filter((f) => { const at = statSync(f).mtimeMs; return at >= Date.parse(b.startedAt) && at <= Date.parse(b.finishedAt!) + 60_000; }).map((f) => runResult(tail(f))) : [];
    const sum = (k: "minutes" | "cost") => (runs.length ? runs.reduce((t, r) => t + r[k], 0) : null);
    await sql.begin(async (tx) => {
      const [old] = await tx<{ finished_at: Date | null }[]>`SELECT finished_at FROM rnd_agent_batches WHERE store_id = ${store.id} AND started_at = ${b.startedAt} FOR UPDATE`;
      await tx`INSERT INTO rnd_agent_batches (store_id, started_at, finished_at, pairs, kept, later, ai_minutes, cost_usd)
        VALUES (${store.id}, ${b.startedAt}, ${b.finishedAt}, ${b.pairs}, ${b.kept}, ${b.later}, ${sum("minutes")}, ${sum("cost")})
        ON CONFLICT (store_id, started_at) DO UPDATE SET finished_at = EXCLUDED.finished_at, pairs = EXCLUDED.pairs, kept = EXCLUDED.kept, later = EXCLUDED.later, ai_minutes = EXCLUDED.ai_minutes, cost_usd = EXCLUDED.cost_usd`;
      // Đợt vừa xong, dù ai mở, thì bớt một đợt cần chạy. Đợt cũ nạp lần đầu thì không trừ
      if (old && !old.finished_at && b.finishedAt) await tx`UPDATE rnd_agent_stores SET todo = greatest(todo - 1, 0), note = NULL, blocked = false WHERE store_id = ${store.id}`;
    });
    if (b.finishedAt) reported.add(key);
  }
  const scan = join(LOGS, "..", store.name, "scan.json"), rest = restOf.get(store.name);
  const mtime = existsSync(scan) ? statSync(scan).mtimeMs : 0;
  if (mtime && rest !== mtime) {
    const logs = readdirSync(LOGS).filter((f) => f.endsWith(".log")).map((f) => join(LOGS, f)).sort((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs).flatMap((f) => tail(f).split("\n"));
    const left = logs.findLast((l) => l.startsWith(`${store.name}: `) && /Ngoài đợt này còn [\d.,]+ cặp/.test(l))?.match(/Ngoài đợt này còn ([\d.,]+) cặp/)?.[1];
    if (left) { await sql`UPDATE rnd_agent_stores SET rest = ${Number(left.replace(/[.,]/g, ""))} WHERE store_id = ${store.id}`; restOf.set(store.name, mtime); }
  }
}
const restOf = new Map<string, number>();

interface Child { store: string; log: string; exit: number | null }
let child: Child | null = null;
const fails = new Map<string, number>(), waitUntil = new Map<string, number>();

function open(store: string, c: ReturnType<typeof readConfig>) {
  const log = join(LOGS, `may-${store}-${new Date().toISOString().slice(0, 16).replace(/[-:]/g, "")}.log`), fd = openSync(log, "a");
  const { MAY_DB_URL: _own, ...env } = process.env;
  void _own;
  const run = spawn("bash", ["scripts/rnd-auto/dem.sh", `--store=${store}`, "--gui"], {
    detached: true, stdio: ["ignore", fd, fd],
    env: { ...env, RND_AUTO_CAP: String(c.cap), RND_AUTO_USD: String(c.usd), RND_AUTO_MODEL: c.model, RND_AUTO_EFFORT: c.effort, RND_AUTO_CHO: "9999", ...(c.bestFirst ? { RND_TOT_TRUOC: "1" } : {}) },
  });
  closeSync(fd);
  const mine: Child = { store, log, exit: null };
  run.on("exit", (code) => { mine.exit = code ?? 1; });
  run.on("error", () => { mine.exit = 1; });
  run.unref();
  child = mine;
  say(`mở đợt ${store}`);
}

async function closed(done: Child, storeId: string) {
  const end = whyEnded(readFileSync(done.log, "utf8"), done.exit!);
  say(`${done.store}: ${end.note ?? "xong đợt"}`);
  if (end.kind === "done") { fails.delete(done.store); return; }
  if (end.kind === "empty") { await sql`UPDATE rnd_agent_stores SET todo = 0, note = ${end.note} WHERE store_id = ${storeId}`; return; }
  const count = end.kind === "error" ? (fails.get(done.store) ?? 0) + 1 : 0;
  fails.set(done.store, count);
  waitUntil.set(done.store, Date.now() + (end.kind === "error" ? 5 : 60) * 60_000);
  if (count >= 3) fails.delete(done.store);
  await sql`UPDATE rnd_agent_stores SET note = ${end.note}, blocked = ${count >= 3} WHERE store_id = ${storeId}`;
}

/** Tới lịch thì thêm một đợt; store đang có đợt chờ thì thôi. */
async function schedule(config: ReturnType<typeof readConfig>) {
  const rows = await sql<{ id: string; name: string; days: number[]; last: string | null }[]>`
    SELECT s.id, s.name, a.days, a.last_slot::text AS last FROM rnd_agent_stores a JOIN rnd_stores s ON s.id = a.store_id WHERE s.status = 'active' AND cardinality(a.days) > 0`;
  for (const r of rows) {
    const slot = slotOf(r.days, config.startAt, new Date(), r.last);
    if (!slot) continue;
    const day = slot.date.slice(5).split("-").reverse().join("/");
    let note: string | null = slot.state === "missed" ? `Lỡ lịch ${day}, máy không chạy` : null;
    if (!note && config.maxWaiting) {
      const t = await tipCounts(sql, r.id), waiting = t.tips - t.approved - t.rejected;
      if (waiting > config.maxWaiting) note = `Nghỉ lịch ${day}, còn ${waiting} ý chưa duyệt`;
    }
    if (note) await sql`UPDATE rnd_agent_stores SET last_slot = ${slot.date}, note = ${note} WHERE store_id = ${r.id}`;
    else await sql`UPDATE rnd_agent_stores SET last_slot = ${slot.date}, todo = greatest(todo, 1), note = NULL, blocked = false WHERE store_id = ${r.id}`;
    say(`${r.name}: ${note ?? `tới lịch ${day}, thêm một đợt`}`);
  }
}

async function tick() {
  const [settings] = await sql<{ value: unknown }[]>`SELECT value FROM agent_settings WHERE key = 'rnd_agent'`;
  const config = readConfig(settings?.value);
  const stores = await sql<Array<QueueStore & { id: string }>>`SELECT s.id, s.name, a.ord, a.todo, a.blocked FROM rnd_agent_stores a JOIN rnd_stores s ON s.id = a.store_id WHERE s.status = 'active'`;
  for (const s of stores) await report(s);
  if (config.enabled) await schedule(config);
  if (child && child.exit != null) { const done = child; child = null; await closed(done, stores.find((s) => s.name === done.store)!.id); return tick2(config, true); }
  return tick2(config, false);
}

async function tick2(config: ReturnType<typeof readConfig>, fresh: boolean) {
  const stores = await sql<QueueStore[]>`SELECT s.name, a.ord, a.todo, a.blocked FROM rnd_agent_stores a JOIN rnd_stores s ON s.id = a.store_id WHERE s.status = 'active'`;
  const step = stepOf(execFileSync("ps", ["-axo", "command"], { encoding: "utf8", maxBuffer: 2e7 }));
  const latest = stores.flatMap((s) => logsOf(join(ROOT, s.name, "dem"))).sort((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs).at(-1);
  const week = latest ? weekOf(tail(latest), Date.now() / 1000) : null;
  const hour = Number(new Date().toLocaleString("en-GB", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", hour12: false }).slice(0, 2)) % 24;
  let idle: string | null = null;
  if (!step && !child && !fresh) {
    idle = whyIdle(config, hour, week, stores);
    if (!idle) {
      const skip = new Set([...waitUntil].filter(([, until]) => until > Date.now()).map(([name]) => name));
      const next = nextStore(stores, skip);
      if (next) open(next, config); else idle = "Chờ thử lại";
    }
  }
  const store = step?.store ?? child?.store ?? null;
  const batch = store ? batchesOf(join(ROOT, store, "dem")).find((b) => !b.finishedAt) : undefined;
  const state: AutoState = { at: new Date().toISOString(), week, idle, running: store ? { store, step: step?.step ?? "Chuẩn bị", since: batch?.startedAt ?? null, pairs: batch?.pairs ?? null } : null };
  await sql`INSERT INTO agent_settings (key, value, updated_by, updated_at) VALUES ('rnd_agent_state', ${sql.json(state as never)}, 'may', NOW())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`;
}

async function main() {
  await sql`INSERT INTO rnd_agent_stores (store_id, ord) SELECT id, row_number() OVER (ORDER BY name) FROM rnd_stores
    WHERE status = 'active' AND id IN (SELECT store_id FROM rnd_store_reports) ON CONFLICT DO NOTHING`;
  say("máy chạy đã nối server");
  let bad = 0;
  for (;;) {
    // Đứt mạng giữa chừng không được làm mất đợt đang theo dõi: thử lại vài lần rồi mới để may.sh nối lại
    try { await tick(); bad = 0; } catch (error) {
      say(`(!) ${error instanceof Error ? error.message : error}`);
      if ((bad += 1) >= 4) process.exit(1);
    }
    await sleep(15_000);
  }
}
void main();
