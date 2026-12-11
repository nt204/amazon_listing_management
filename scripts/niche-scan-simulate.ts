// Giả lập máy quét cho "Yêu cầu quét" — CHỈ chạy trên DB local (localhost / 127.0.0.1), không crawl Amazon thật.
// Mỗi luồng lấy ngách đang có yêu cầu mở theo đúng thứ tự thật (listDueWatchItems: gửi trước quét trước), nhận lượt
// (claimRemoteRun + attachScanRequestRun), báo tiến độ 1/4 → 4/4 có độ trễ, rồi lưu kết quả bằng completeRun với các
// dòng ASIN chép từ một lượt đã xong sẵn trong DB local. Dùng để xem giao diện hàng chờ / tiến độ / thông báo.
//
//   node --conditions=react-server --env-file-if-exists=.env --import tsx scripts/niche-scan-simulate.ts \
//     [--lanes=2] [--step=5] [--fail=keyword1,keyword2] [--source=<runId>] [--wait]
//
//   --lanes   số luồng chạy song song (mặc định 2)
//   --step    số giây mỗi bước (mặc định 5)
//   --fail    cụm từ cho lỗi (lỗi đủ 3 lần thì yêu cầu thành "Lỗi"; mỗi lần lỗi được quét lại ngay)
//   --source  lượt lấy dòng ASIN để chép (mặc định: lượt xong gần nhất có 30–150 ASIN)
//   --wait    hết yêu cầu thì chờ yêu cầu mới (Ctrl+C để dừng) thay vì thoát
import { getDatabaseClient } from "../lib/db";
import { attachScanRequestRun } from "../lib/niche-research/scan-requests";
import { claimRemoteRun, completeRun, failRun, getNicheRunItems, updateRunProgress, withRemoteClaimLock } from "../lib/niche-research/store";
import { recordScannerHeartbeat } from "../lib/niche-research/scanner-auth";
import { listDueWatchItems } from "../lib/niche-research/watch-store";

const dbUrl = process.env.DATABASE_URL ?? "";
if (!/@(localhost|127\.0\.0\.1)(:\d+)?\//.test(dbUrl)) {
  console.error("Từ chối: DATABASE_URL không phải DB local — script giả lập không được chạy trên production.");
  process.exit(1);
}

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=");
const LANES = Math.max(1, Number(arg("lanes")) || 2);
const STEP_MS = Math.max(1, Number(arg("step")) || 5) * 1000;
const FAIL = new Set((arg("fail") ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));
const WAIT = process.argv.includes("--wait");
const STEPS = [
  "1/4 Search Amazon: 3 trang, 142 kết quả",
  "2/4 SellerSprite: tra 96 ASIN",
  "3/4 AI phân loại đúng chủ đề",
  "4/4 Keyword rank",
];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function sourceRows() {
  const sql = await getDatabaseClient();
  const id =
    arg("source") ??
    (
      await sql<Array<{ id: string }>>`
        SELECT id FROM niche_research_runs WHERE status = 'completed' AND asin_count BETWEEN 30 AND 150
        ORDER BY finished_at DESC LIMIT 1
      `
    )[0]?.id;
  if (!id) throw new Error("DB local chưa có lượt đã xong nào để chép dòng ASIN.");
  const rows = await getNicheRunItems(id, { includeOffTopic: true });
  console.log(`Chép ${rows.length} dòng ASIN từ lượt ${id} cho mỗi lượt giả lập.`);
  return rows;
}

/** Ngách kế tiếp có yêu cầu mở (đúng thứ tự máy quét thật), chưa luồng nào nhận. */
async function nextItem(taken: Set<string>) {
  const sql = await getDatabaseClient();
  const open = new Set(
    (await sql<Array<{ watch_item_id: string }>>`SELECT watch_item_id FROM niche_scan_requests WHERE status = 'open'`).map(
      (r) => r.watch_item_id,
    ),
  );
  if (!open.size) return null;
  const due = await listDueWatchItems(50);
  return due.find((i) => open.has(i.id) && !taken.has(i.id)) ?? null;
}

async function lane(n: number, rows: Awaited<ReturnType<typeof sourceRows>>, taken: Set<string>) {
  const tag = `[luồng ${n}]`;
  for (;;) {
    const claimed = await withRemoteClaimLock(async () => {
      const item = await nextItem(taken);
      if (!item) return null;
      const res = await claimRemoteRun({
        teamId: item.teamId,
        watchItemId: item.id,
        keyword: item.keyword,
        options: {} as never,
        scannerHost: `simulate/lane${n}`,
      });
      if ("busy" in res) return { busy: res.busy };
      taken.add(item.id);
      await attachScanRequestRun(item.id, res.runId);
      return { item, runId: res.runId };
    });
    if (!claimed) {
      if (!WAIT) return;
      await sleep(3000);
      continue;
    }
    if ("busy" in claimed) {
      await sleep(2000);
      continue;
    }
    const { item, runId } = claimed;
    console.log(`${tag} nhận "${item.keyword}" (lượt ${runId})`);
    // Nhịp luồng (trang hàng chờ đếm số luồng đang chạy theo nhịp 15 phút gần nhất)
    await recordScannerHeartbeat(`simulate/lane${n}`, `[Giả lập] Đang quét "${item.keyword}"`).catch(() => {});
    const log = ["[GIẢ LẬP] lượt tạo bởi scripts/niche-scan-simulate.ts — không crawl thật"];
    try {
      for (const step of STEPS) {
        await updateRunProgress(runId, step);
        log.push(step);
        console.log(`${tag} ${item.keyword}: ${step}`);
        await sleep(STEP_MS);
        if (FAIL.has(item.keyword) && step.startsWith("2/4")) throw new Error("[Giả lập] SellerSprite trả lỗi 500");
      }
      // Bớt ngẫu nhiên vài dòng để mỗi ngách có số ASIN khác nhau
      const copy = structuredClone(rows).filter(() => Math.random() > 0.25);
      await completeRun(runId, copy, `[Giả lập] ${copy.filter((r) => !r.offTopic).length} ASIN đúng chủ đề`, log, item.id);
      console.log(`${tag} xong "${item.keyword}"`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // Lỗi thường (tính 1 lần lỗi cho yêu cầu; đủ 3 lần → "Lỗi"). Không truyền retryAt: retryAt là kiểu "SellerSprite
      // chặn tạm" — không tính lần lỗi. Yêu cầu còn mở thì ngách vẫn tới hạn nên được quét lại ngay.
      await failRun(runId, message, log, item.id, null);
      console.log(`${tag} lỗi "${item.keyword}": ${message}`);
    } finally {
      taken.delete(item.id);
    }
  }
}

async function main() {
  const rows = await sourceRows();
  const taken = new Set<string>();
  await Promise.all(Array.from({ length: LANES }, (_, i) => lane(i + 1, rows, taken)));
  console.log("Hết yêu cầu mở — dừng giả lập.");
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
