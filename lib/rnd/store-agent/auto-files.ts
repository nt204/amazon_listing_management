// Đọc tiến độ Agent R&D từ file và nhật ký trên máy chạy. Chỉ dùng ở scripts/rnd-auto/may.ts.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface FileBatch { startedAt: string; finishedAt: string | null; pairs: number; kept: number | null; later: number | null }
interface Saved { ideas?: unknown[]; later?: unknown[] }
const json = <T>(file: string): T | null => { try { return JSON.parse(readFileSync(file, "utf8")) as T; } catch { return null; } };

export function batchesOf(dir: string): FileBatch[] {
  const done = join(dir, "xong");
  const past = (existsSync(done) ? readdirSync(done) : []).filter((f) => /^\d{8}T\d{4}-dot\.json$/.test(f)).sort().flatMap((f): FileBatch[] => {
    const at = f.slice(0, 13), batch = json<{ at?: string; pairs: unknown[] }>(join(done, f)), saved = json<Saved>(join(done, `${at}-ideas.json`));
    return batch?.at ? [{ startedAt: batch.at, finishedAt: `${at.slice(0, 4)}-${at.slice(4, 6)}-${at.slice(6, 8)}T${at.slice(9, 11)}:${at.slice(11, 13)}:00.000Z`, pairs: batch.pairs.length, kept: saved?.ideas?.length ?? 0, later: saved?.later?.length ?? 0 }] : [];
  });
  const now = json<{ at?: string; pairs: unknown[] }>(join(dir, "dot.json"));
  return now?.at ? [...past, { startedAt: now.at, finishedAt: null, pairs: now.pairs.length, kept: null, later: null }] : past;
}

type Row = { type?: string; duration_ms?: number; total_cost_usd?: number; rate_limit_info?: { unifiedWindows?: { seven_day?: { utilization?: number; resetsAt?: number } } } };
const rowsOf = (log: string): Row[] => log.split("\n").flatMap((l) => { try { return [JSON.parse(l) as Row]; } catch { return []; } });

/** Đọc từ phần đuôi nhật ký: dòng "result" luôn nằm cuối. */
export function runResult(log: string): { minutes: number; cost: number } {
  const r = rowsOf(log).findLast((x) => x.type === "result");
  return { minutes: (r?.duration_ms ?? 0) / 60_000, cost: r?.total_cost_usd ?? 0 };
}

/** % hạn mức tuần; đã qua lúc mở lại thì số cũ không còn đúng. */
export function weekOf(log: string, nowSeconds: number): number | null {
  const w = rowsOf(log).findLast((x) => x.type === "rate_limit_event" && x.rate_limit_info?.unifiedWindows?.seven_day)?.rate_limit_info?.unifiedWindows?.seven_day;
  return w?.utilization == null || (w.resetsAt ?? 0) < nowSeconds ? null : Math.round(w.utilization * 100);
}

const STEPS: Record<string, string> = { sync: "Tải số liệu thị trường", "tra-thieu": "Tra lượt tìm còn thiếu", quet: "Quét cặp mới", "lay-dot": "Chọn cặp cho đợt", chup: "Chụp biểu đồ", soat: "Soát mâu thuẫn", nhap: "Đưa ý lên app" };
/** Đang làm bước nào, từ danh sách tiến trình (ps -axo command). null = không có đợt nào đang chạy. */
export function stepOf(ps: string): { store: string; step: string } | null {
  const lines = ps.split("\n").map((l) => l.trim());
  const outer = lines.map((l) => l.match(/^(?:\S*\/)?bash scripts\/rnd-auto\/(?:dem\.sh .*--store=|run\.sh )([A-Z0-9_-]+)/)?.[1]).find(Boolean);
  if (!outer) return null;
  const tool = lines.map((l) => l.match(/scripts\/rnd-store-agent\.ts (\S+)/)?.[1]).find((c) => c && c in STEPS);
  const ai = lines.some((l) => /^(?:\S*\/)?claude -p --model/.test(l));
  return { store: outer, step: ai ? "AI đang xét" : tool ? STEPS[tool] : "Chuẩn bị" };
}

export type Ended = { kind: "done"; note: null } | { kind: "empty" | "waiting" | "error"; note: string };
export function whyEnded(log: string, exit: number): Ended {
  if (/ĐÃ XÉT HẾT/.test(log)) return { kind: "empty", note: "Đã xét hết cặp" };
  if (/ý chưa duyệt, bỏ qua/.test(log)) return { kind: "waiting", note: "Chờ team duyệt bớt ý" };
  if (exit === 0) return { kind: "done", note: null };
  if (/CONNECTION_|ECONNRESET|ETIMEDOUT|ssh: connect/.test(log.slice(-4000))) return { kind: "error", note: "Đứt kết nối server" };
  if (/hạn mức tuần của Claude/.test(log)) return { kind: "waiting", note: "Hết hạn mức tuần Claude" };
  const last = log.split("\n").map((l) => l.trim()).filter((l) => /^\(!\)|Error|CONNECTION|ECONN|hết giờ/i.test(l)).slice(-3).join(" ").slice(0, 300);
  return { kind: "error", note: last || `Dừng với mã ${exit}` };
}
