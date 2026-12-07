// Worker ban đêm của danh sách theo dõi "Nghiên cứu ngách": lần lượt chạy các keyword tới hạn
// (hằng ngày / hằng tuần), mỗi lượt lưu vào DB như bấm tay, gắn với keyword theo dõi.
//
// Dùng:
//   npm run niche:watch                  # chạy keyword tới hạn, tối đa 300 ngách/ngày (tính cả lần chạy trước trong ngày)
//   npm run niche:watch -- --max=10
//   npm run niche:watch -- --stop-hour=6 # không bắt đầu lượt mới từ 6h sáng (giờ VN) trở đi
//   npm run niche:watch -- --dry-run     # chỉ liệt kê keyword tới hạn
// Mỗi ngách ~75 giây (2 trang search + SellerSprite + AI, không tra keyword) → 300 ngách ≈ 6,3 giờ.
// Cron gợi ý (22h30 VN mỗi tối, dừng nhận ngách mới lúc 7h): 30 22 * * * cd <app> && npm run niche:watch -- --stop-hour=7
import { startNicheRun, NicheRunBusyError } from "../lib/niche-research/store";
import { getScannerSettings, runOptionsFromSettings } from "../lib/niche-research/scanner-settings";
import { countWatchRunsToday, listDueWatchItems } from "../lib/niche-research/watch-store";

function arg(name: string) {
  return process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=");
}

const log = (msg: string) =>
  console.log(`[${new Date().toLocaleTimeString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}] ${msg}`);

function vnHour() {
  return Number(new Date().toLocaleString("en-US", { timeZone: "Asia/Ho_Chi_Minh", hour: "numeric", hour12: false })) % 24;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  // Hạn mức ngày: mặc định 300 ngách, trừ số đã chạy hôm nay (chạy lại worker không vượt mức)
  const settings = await getScannerSettings();
  if (settings.paused) {
    log("Máy quét đang tạm dừng (trang Cài đặt) — không chạy.");
    return 0;
  }
  const runOptions = runOptionsFromSettings(settings);
  const dailyLimit = Number(arg("daily-limit") ?? settings.dailyLimit);
  const doneToday = await countWatchRunsToday();
  const max = Math.max(0, Math.min(Number(arg("max") ?? dailyLimit), dailyLimit - doneToday));
  log(`Hôm nay đã chạy ${doneToday}/${dailyLimit} ngách → lần này tối đa ${max}`);
  if (max === 0) return 0;
  const stopHourArg = arg("stop-hour");
  const stopHour = stopHourArg != null ? Number(stopHourArg) : null;
  const due = await listDueWatchItems(max);
  log(`${due.length} keyword tới hạn`);
  if (process.argv.includes("--dry-run")) {
    for (const item of due) log(`- ${item.keyword} (${item.frequency}, lần trước: ${item.lastRunAt ?? "chưa"})`);
    return 0;
  }

  let done = 0;
  let failed = 0;
  for (const item of due) {
    // Cửa sổ chạy đêm: qua giờ dừng (và trước 12h trưa) thì để phần còn lại cho đêm sau
    if (stopHour != null && vnHour() >= stopHour && vnHour() < 12) {
      log(`Đã tới ${stopHour}h — dừng, còn ${due.length - done - failed} keyword để đêm sau.`);
      break;
    }
    log(`▶ ${item.keyword}`);
    let started: Awaited<ReturnType<typeof startNicheRun>> | null = null;
    // Có người đang bấm chạy tay cùng team → đợi lượt đó xong (tối đa ~30 phút)
    for (let attempt = 0; attempt < 30 && !started; attempt++) {
      try {
        started = await startNicheRun({
          teamId: item.teamId,
          actorId: "watch-worker",
          seedKeyword: item.keyword,
          options: { ...runOptions, productType: item.productType ?? undefined },
          watchItemId: item.id,
        });
      } catch (error) {
        if (!(error instanceof NicheRunBusyError)) throw error;
        log(`  đang có lượt khác chạy, đợi 60 giây…`);
        await sleep(60_000);
      }
    }
    if (!started) {
      log(`  bỏ qua: đợi quá lâu`);
      failed += 1;
      continue;
    }
    // execute() tự bắt lỗi và ghi trạng thái failed vào DB, không ném ra ngoài
    await started.execute();
    done += 1;
    // Nghỉ giữa các lượt cho Amazon đỡ nghi bot (300 ngách × 8 giây ≈ 40 phút nghỉ)
    await sleep(8_000);
  }
  log(`Xong: chạy ${done} keyword, bỏ qua ${failed}.`);
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error("[niche-watch] Lỗi:", error instanceof Error ? error.message : error);
    process.exit(1);
  });
