// Kiểm tra lại PHÔI của các ASIN đã lưu mà tiêu đề không nói sản phẩm là gì (vd "Wife Gift from Husband…" thật ra là
// cái xẻng kem nhưng AI đoán blanket). Lượt quét mới tự xem ảnh (classify-vision.needsVision); script này sửa dữ liệu
// cũ quét trước bản đó: AI xem ảnh chốt loại sản phẩm, ghi lại vào niche_research_items / nr_items + bộ nhớ phân loại.
//
//   node --conditions=react-server --env-file=.env --import tsx scripts/niche-recheck-product-type.ts [--dry-run] [--days=90]
//
// DB production: đọc mọi item POD trong N ngày → chỉ chạy ngoài giờ làm việc (sau 22h VN), AGENTS.md.
import { getDatabaseClient } from "../lib/db";
import { refineWithImages } from "../lib/niche-research/classify-vision";
import { titleNamesProduct, type AsinClassification, type NicheResearchRow } from "../lib/niche-research/types";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const DRY_RUN = process.argv.includes("--dry-run");
const DAYS = Number(arg("days")) || 90;
const CHUNK = 300;
const log = (msg: string) => console.log(`[${new Date().toLocaleTimeString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}] ${msg}`);

type Item = { table: "niche_research_items" | "nr_items"; asin: string; data: NicheResearchRow };

async function main() {
  const sql = await getDatabaseClient();
  const load = (items: string, runs: string) =>
    sql.unsafe<Array<{ asin: string; data: NicheResearchRow }>>(
      `SELECT i.asin, i.data FROM ${items} i JOIN ${runs} r ON r.id = i.run_id
       WHERE r.status = 'completed' AND r.finished_at > NOW() - make_interval(days => $1::int)
         AND i.data->'classification'->>'production' = 'pod'
         AND COALESCE(i.data->'classification'->>'productType', '') <> ''
         AND COALESCE((i.data->'classification'->>'productTypeChecked')::boolean, false) = false`,
      [DAYS],
    );
  const items: Item[] = [
    ...(await load("niche_research_items", "niche_research_runs")).map((r) => ({ ...r, table: "niche_research_items" as const })),
    ...(await load("nr_items", "nr_runs")).map((r) => ({ ...r, table: "nr_items" as const })),
  ];
  const titleOf = (d: NicheResearchRow) => d.metrics?.title || d.hit?.title || "";
  const suspect = items.filter((i) => !titleNamesProduct(titleOf(i.data), i.data.classification?.productType));
  // Mỗi ASIN xem ảnh một lần (bản mới nhất), rồi ghi cho mọi lượt có ASIN đó
  const byAsin = new Map<string, NicheResearchRow>();
  for (const i of suspect) if (!byAsin.has(i.asin)) byAsin.set(i.asin, structuredClone(i.data));
  log(`${items.length} item POD chưa xem ảnh phôi (${DAYS} ngày) → ${suspect.length} item / ${byAsin.size} ASIN tiêu đề không nói sản phẩm`);
  if (DRY_RUN || !byAsin.size) process.exit(0);

  const rows = [...byAsin.values()];
  const before = new Map(rows.map((r) => [r.hit.asin, r.classification?.productType]));
  const tablesOf = new Map<string, Set<Item["table"]>>();
  for (const i of suspect) tablesOf.set(i.asin, (tablesOf.get(i.asin) ?? new Set()).add(i.table));
  const patchOf = (c: AsinClassification) => ({
    productType: c.productType, material: c.material, form: c.form, production: c.production, designType: c.designType, productTypeChecked: true,
  });
  // Ghi theo từng lô: script bị dừng giữa chừng thì chạy lại đi tiếp (ASIN đã ghi có productTypeChecked, không xem lại)
  let checkedTotal = 0;
  let changedTotal = 0;
  for (let start = 0; start < rows.length; start += CHUNK) {
    const chunk = rows.slice(start, start + CHUNK);
    await refineWithImages(chunk, {
      productType: "gift",
      onProgress: (m) => log(`[${start + 1}–${start + chunk.length}/${rows.length}] ${m}`),
      concurrency: Number(arg("concurrency")) || 12,
    });
    const checked = chunk.filter((r) => r.classification?.productTypeChecked);
    const changed = checked.filter((r) => r.classification?.productType !== before.get(r.hit.asin));
    for (const r of changed.slice(0, 10)) log(`  ${r.hit.asin}: ${before.get(r.hit.asin)} → ${r.classification?.productType} | ${titleOf(r).slice(0, 70)}`);
    for (const r of checked) {
      const asin = r.hit.asin;
      const patch = JSON.stringify(patchOf(r.classification as AsinClassification));
      // Chỉ đổi phần ảnh chốt được; ngách / cá nhân hoá… giữ của từng lượt
      for (const table of tablesOf.get(asin) ?? []) {
        await sql.unsafe(`UPDATE ${table} SET data = jsonb_set(data, '{classification}', (data->'classification') || $2::jsonb) WHERE asin = $1`, [asin, patch]);
      }
      // Bộ nhớ phân loại: lượt quét sau dùng lại bản đã xem ảnh
      await sql.unsafe(`UPDATE niche_asin_classifications SET classification = classification || $2::jsonb, updated_at = NOW() WHERE asin = $1`, [asin, patch]);
    }
    checkedTotal += checked.length;
    changedTotal += changed.length;
    log(`Đã ghi ${start + chunk.length}/${rows.length}: AI xem được ${checkedTotal}, đổi phôi ${changedTotal}`);
  }
  log("Xong.");
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
