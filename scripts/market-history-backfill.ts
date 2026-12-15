// Nạp dữ liệu đã có vào các bảng lịch sử thị trường (migration 235, lib/niche-research/market-history.ts):
//   scan  = mọi lượt quét ngách đã xong (niche_research_items) → market_asin_snapshots (ngày = lúc lượt xong)
//           + keyword_volume_monthly (chuỗi monthlySearches SellerSprite)
//   nr    = mọi lượt New Release đã xong (nr_items) → như trên
//   xray  = helium10_xray_cache → market_asin_daily (chuỗi ngày) + market_asin_snapshots (ngày tra)
//   kw    = keyword_search_volumes → keyword_volume_monthly (tháng lúc tra, theo nguồn)
// Ghi kiểu upsert, chạy lại bao nhiêu lần cũng được. Lượt cũ chạy trước, lượt mới đè sau.
//
//   NICHE_BACKFILL_DB=postgres://…  npx tsx scripts/market-history-backfill.ts [--apply] [--only=scan,nr,xray,kw]
//   (không --apply = chạy thử, chỉ đếm; không có NICHE_BACKFILL_DB thì dùng DATABASE_URL)
// DB production: CHỈ chạy ngoài giờ làm việc (sau 22h VN) — đọc toàn bộ niche_research_items (AGENTS.md).
// Không dùng getDatabaseClient (file đó import "server-only") — nối thẳng vào DB.
import postgres from "postgres";

import type { XrayRaw } from "../lib/helium10-xray";
import {
  currentVolumeRecords,
  keywordMonthRecords,
  scanSnapshotRecords,
  vnDate,
  writeAsinDaily,
  writeAsinSnapshots,
  writeKeywordMonths,
  xrayDailyRecords,
  xraySnapshotRecord,
  type AsinSnapshotRecord,
} from "../lib/niche-research/market-history";
import type { NicheResearchRow } from "../lib/niche-research/types";

const arg = (name: string) => process.argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`))?.split("=")[1] ?? (process.argv.includes(`--${name}`) ? "1" : undefined);
const APPLY = !!arg("apply");
const ONLY = new Set((arg("only") ?? "scan,nr,xray,kw").split(","));

const url = process.env.NICHE_BACKFILL_DB || process.env.DATABASE_URL;
if (!url) throw new Error("Thiếu NICHE_BACKFILL_DB / DATABASE_URL");
const sql = postgres(url, { max: 2, idle_timeout: 20, connect_timeout: 10 });
const pause = () => new Promise((r) => setTimeout(r, 30));

const totals = { snapshots: 0, daily: 0, keywordMonths: 0 };

async function backfillRuns(kind: "scan" | "nr") {
  const runs = kind === "scan"
    ? await sql<{ id: string; at: Date }[]>`
        SELECT id, COALESCE(finished_at, created_at) AS at FROM niche_research_runs
        WHERE status = 'completed' ORDER BY COALESCE(finished_at, created_at), id`
    : await sql<{ id: string; at: Date }[]>`
        SELECT id, COALESCE(finished_at, started_at) AS at FROM nr_runs
        WHERE status = 'completed' ORDER BY COALESCE(finished_at, started_at), id`;
  console.log(`[${kind}] ${runs.length} lượt`);
  let done = 0;
  for (const run of runs) {
    const items = kind === "scan"
      ? await sql<{ data: NicheResearchRow }[]>`SELECT data FROM niche_research_items WHERE run_id = ${run.id}`
      : await sql<{ data: NicheResearchRow }[]>`SELECT data FROM nr_items WHERE run_id = ${run.id}`;
    const rows = items.map((i) => i.data);
    const snaps = scanSnapshotRecords(rows, vnDate(run.at));
    const months = keywordMonthRecords(rows);
    totals.snapshots += snaps.length;
    totals.keywordMonths += months.length;
    if (APPLY) {
      await writeAsinSnapshots(sql, snaps);
      await writeKeywordMonths(sql, months);
    }
    if (++done % 50 === 0) console.log(`[${kind}] ${done}/${runs.length}`);
    await pause();
  }
}

async function backfillXray() {
  let after = "";
  for (;;) {
    const rows = await sql<{ asin: string; raw: { data?: XrayRaw } | null; fetched_at: Date }[]>`
      SELECT asin, raw, fetched_at FROM helium10_xray_cache
      WHERE found AND asin > ${after} ORDER BY asin LIMIT 200`;
    if (!rows.length) break;
    after = rows[rows.length - 1].asin;
    const daily = rows.flatMap((r) => xrayDailyRecords(r.asin, r.raw?.data));
    const snaps = rows
      .map((r) => xraySnapshotRecord(r.asin, r.raw?.data, vnDate(r.fetched_at)))
      .filter((r): r is AsinSnapshotRecord => r != null);
    totals.daily += daily.length;
    totals.snapshots += snaps.length;
    if (APPLY) {
      await writeAsinDaily(sql, daily);
      await writeAsinSnapshots(sql, snaps);
    }
    await pause();
  }
  console.log(`[xray] xong`);
}

async function backfillKeywordVolumes() {
  let after = { marketplace: "", keyword: "" };
  for (;;) {
    const rows = await sql<{ marketplace: string; keyword_norm: string; search_volume: number; source: string; fetched_at: Date }[]>`
      SELECT marketplace, keyword_norm, search_volume, source, fetched_at FROM keyword_search_volumes
      WHERE (marketplace, keyword_norm) > (${after.marketplace}, ${after.keyword}) AND search_volume > 0
      ORDER BY marketplace, keyword_norm LIMIT 2000`;
    if (!rows.length) break;
    const last = rows[rows.length - 1];
    after = { marketplace: last.marketplace, keyword: last.keyword_norm };
    const records = rows.flatMap((r) =>
      currentVolumeRecords(r.marketplace, r.source, [{ keyword: r.keyword_norm, search_volume: r.search_volume }], r.fetched_at),
    );
    totals.keywordMonths += records.length;
    if (APPLY) await writeKeywordMonths(sql, records);
    await pause();
  }
  console.log(`[kw] xong`);
}

async function main() {
  console.log(APPLY ? "GHI THẬT" : "Chạy thử (thêm --apply để ghi)");
  if (ONLY.has("scan")) await backfillRuns("scan");
  if (ONLY.has("nr")) await backfillRuns("nr");
  if (ONLY.has("xray")) await backfillXray();
  if (ONLY.has("kw")) await backfillKeywordVolumes();
  console.log(`Dòng ${APPLY ? "đã ghi" : "sẽ ghi"} (trước khi gộp trùng ngày/tháng):`, totals);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => sql.end());
