// Cho AI đọc lại các ASIN New Releases ĐÃ LƯU (không kéo lại Amazon / SellerSprite): phân loại lại theo prompt mới,
// BỎ QUA bộ nhớ phân loại cũ (nếu không sẽ dùng lại kết quả sai), bỏ ASIN không còn là POD (NR_FILTERS, kể cả strictPod),
// ghi lại phân loại mới + số liệu từng lượt. Chạy trên server (có key AI):
//   npm run nr:reclassify -- --dry-run [--category=Men] [--limit=100]   # chỉ đếm sẽ bỏ bao nhiêu, không ghi gì
//   npm run nr:reclassify                                               # chạy thật mọi danh mục (lượt hoàn tất gần nhất)
import { getDatabaseClient } from "../lib/db";
import { cacheProductType, isSettled, saveClassifications } from "../lib/niche-research/classification-cache";
import { classifyAsins } from "../lib/niche-research/classify";
import { refineWithImages } from "../lib/niche-research/classify-vision";
import { excludeReason, type ExcludeReason } from "../lib/niche-research/filters";
import { NR_FILTERS } from "../lib/niche-research/new-releases";
import type { NicheResearchRow } from "../lib/niche-research/types";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const DRY_RUN = process.argv.includes("--dry-run");
const ONLY = arg("category")?.toLowerCase();
const LIMIT = Number(arg("limit")) || Infinity;

const log = (msg: string) =>
  console.log(`[${new Date().toLocaleTimeString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}] ${msg}`);

async function main() {
  const sql = await getDatabaseClient();
  const cats = await sql<{ node_id: string; name: string; last_run_id: string }[]>`
    SELECT node_id, name, last_run_id FROM nr_categories
    WHERE last_run_id IS NOT NULL AND last_status = 'completed' ORDER BY sort_order
  `;
  let totalBefore = 0;
  let totalDropped = 0;
  for (const cat of cats) {
    if (ONLY && cat.name.toLowerCase() !== ONLY) continue;
    const items = await sql<{ asin: string; data: NicheResearchRow }[]>`
      SELECT asin, data FROM nr_items WHERE run_id = ${cat.last_run_id} ORDER BY rank LIMIT ${Number.isFinite(LIMIT) ? LIMIT : 100000}
    `;
    if (!items.length) continue;
    const rows = items.map((i) => ({ ...i.data, classification: null }) as NicheResearchRow);
    const productType = cat.name.toLowerCase();
    const titleOf = (r: NicheResearchRow) => r.metrics?.title || r.hit.title;
    const classes = await classifyAsins(
      rows.map((r) => ({ asin: r.hit.asin, title: titleOf(r) })),
      { productType, onProgress: () => {} },
    );
    if (rows.length >= 4 && classes.size < rows.length / 2) {
      throw new Error(`AI lỗi ở "${cat.name}": chỉ phân loại được ${classes.size}/${rows.length} ASIN — dừng, không ghi gì thêm.`);
    }
    for (const row of rows) row.classification = classes.get(row.hit.asin) ?? null;
    await refineWithImages(rows, { productType, onProgress: () => {} });

    const dropReasons = new Map<ExcludeReason, number>();
    const drop: string[] = [];
    for (const row of rows) {
      const reason = excludeReason(row, NR_FILTERS);
      if (reason) {
        drop.push(row.hit.asin);
        dropReasons.set(reason, (dropReasons.get(reason) ?? 0) + 1);
      }
    }
    totalBefore += rows.length;
    totalDropped += drop.length;
    log(`${cat.name}: ${rows.length} ASIN → bỏ ${drop.length} (${[...dropReasons].map(([k, v]) => `${k} ${v}`).join(", ") || "–"})`);
    if (DRY_RUN) continue;

    await sql.begin(async (tx) => {
      for (const row of rows) {
        if (drop.includes(row.hit.asin)) {
          await tx`DELETE FROM nr_items WHERE run_id = ${cat.last_run_id} AND asin = ${row.hit.asin}`;
        } else if (row.classification) {
          await tx`UPDATE nr_items SET data = jsonb_set(data, '{classification}', ${tx.json(row.classification as never)}) WHERE run_id = ${cat.last_run_id} AND asin = ${row.hit.asin}`;
        }
      }
      await tx`UPDATE nr_runs SET kept = (SELECT count(*) FROM nr_items WHERE run_id = ${cat.last_run_id}) WHERE id = ${cat.last_run_id}`;
    });
    // Lưu phân loại MỚI vào bộ nhớ (ghi đè bản cũ) để các lượt quét sau dùng lại bản đúng
    await saveClassifications(
      rows.flatMap((r) => (isSettled(r.classification) ? [{ asin: r.hit.asin, title: titleOf(r), classification: r.classification }] : [])),
      cacheProductType(productType),
      log,
    );
  }
  log(`Xong: ${totalBefore} ASIN, ${DRY_RUN ? "sẽ bỏ" : "đã bỏ"} ${totalDropped}${DRY_RUN ? " (dry-run, chưa ghi)" : ""}.`);
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
