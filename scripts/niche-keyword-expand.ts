// Mở rộng keyword từ ngách đang bán của các store (lib/niche-research/keyword-expansion-run.ts).
//
//   node --conditions=react-server --env-file=.env --import tsx scripts/niche-keyword-expand.ts \
//     [--stores=MALFIRST,BOZSPACER,LIMIMA,EKASPEEK] [--max-seeds=40] [--top=3] [--min-volume=200]
//     [--refresh-days=60] [--frequency=once|weekly] [--dry-run]
//
// Mỗi keyword gốc tốn 1 lượt Magnet (tài khoản H10 chính — phiên bulk, helium10_config). --dry-run: vẫn gọi Magnet, chỉ in biến thể, không ghi DB.
import { runKeywordExpansion } from "../lib/niche-research/keyword-expansion-run";
import type { WatchFrequency } from "../lib/niche-research/watch";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const num = (name: string) => (arg(name) != null ? Number(arg(name)) : undefined);
const freq = arg("frequency");

runKeywordExpansion({
  stores: arg("stores")?.split(",").map((s) => s.trim()).filter(Boolean),
  maxSeeds: num("max-seeds"),
  top: num("top"),
  minSearchVolume: num("min-volume"),
  refreshDays: num("refresh-days"),
  frequency: freq === "weekly" || freq === "daily" || freq === "once" ? (freq as WatchFrequency) : undefined,
  dryRun: process.argv.includes("--dry-run"),
})
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Lỗi:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
