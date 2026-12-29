// Lượt Claude vừa dừng có phải vì hết hạn mức 5 giờ không: in số giây phải chờ và số tiền quy đổi đã tiêu, để run.sh chạy tiếp. Không phải, hoặc phải chờ quá lâu (hạn mức tuần) thì không in gì ra stdout.
//   node scripts/rnd-auto/cho-han-muc.mjs <nhật ký .jsonl>
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** Hạn mức 5 giờ không bao giờ mở lại muộn hơn chừng này; muộn hơn là hạn mức tuần. */
const MAX_WAIT = 5.5 * 3600;

/** @param {string} log @param {number} now giây @returns {{ wait: number, cost: number } | { reason: string } | null} null = dừng vì chuyện khác */
export function limitWait(log, now) {
  const rows = log.split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
  const result = rows.findLast((r) => r.type === "result");
  if (result && !result.is_error) return null;
  const last = rows.findLast((r) => r.type === "rate_limit_event")?.rate_limit_info;
  const said = /(hit|reached) your .{0,30}limit|usage limit reached/i.test(String(result?.result ?? ""));
  if (last?.status !== "rejected" && !said) return null;
  const week = last?.unifiedWindows?.seven_day;
  const at = week?.status === "rejected" ? week.resetsAt : last?.resetsAt;
  if (!at) return { reason: "Hết hạn mức Claude, không rõ giờ mở lại." };
  // Thêm một phút: đồng hồ máy và server có thể lệch
  const wait = Math.max(60, Math.ceil(at - now) + 60);
  return wait > MAX_WAIT ? { reason: `Hết hạn mức tuần của Claude, mở lại sau ${Math.round(wait / 3600)} giờ.` } : { wait, cost: result?.total_cost_usd ?? 0 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const out = limitWait(readFileSync(process.argv[2], "utf8"), Date.now() / 1000);
  if (out && "wait" in out) console.log(out.wait, out.cost);
  else if (out) console.error(`(!) ${out.reason}`);
}
