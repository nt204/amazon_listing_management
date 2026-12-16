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
  await refineWithImages(rows, { productType: "gift", onProgress: log, concurrency: Number(arg("concurrency")) || 12 });

  const checked = rows.filter((r) => r.classification?.productTypeChecked);
  const changed = checked.filter((r) => r.classification?.productType !== before.get(r.hit.asin));
  for (const r of changed.slice(0, 40)) log(`  ${r.hit.asin}: ${before.get(r.hit.asin)} → ${r.classification?.productType} | ${titleOf(r).slice(0, 70)}`);
  log(`AI đã xem ${checked.length}/${rows.length} ASIN, đổi phôi ${changed.length}`);

  const fixed = new Map(checked.map((r) => [r.hit.asin, r.classification as AsinClassification]));
  for (const table of ["niche_research_items", "nr_items"] as const) {
    const asins = [...new Set(suspect.filter((i) => i.table === table && fixed.has(i.asin)).map((i) => i.asin))];
    for (const asin of asins) {
      const c = fixed.get(asin)!;
      // Chỉ đổi phần ảnh chốt được; ngách / cá nhân hoá… giữ của từng lượt
      const patch = { productType: c.productType, material: c.material, form: c.form, production: c.production, designType: c.designType, productTypeChecked: true };
      await sql.unsafe(`UPDATE ${table} SET data = jsonb_set(data, '{classification}', (data->'classification') || $2::jsonb) WHERE asin = $1`, [
        asin,
        JSON.stringify(patch),
      ]);
    }
  }
  // Bộ nhớ phân loại: lượt quét sau dùng lại bản đã xem ảnh (mọi khoá phôi của ASIN)
  for (const [asin, c] of fixed) {
    const patch = { productType: c.productType, material: c.material, form: c.form, production: c.production, designType: c.designType, productTypeChecked: true };
    await sql`UPDATE niche_asin_classifications SET classification = classification || ${sql.json(patch)}, updated_at = NOW() WHERE asin = ${asin}`;
  }
  log("Xong.");
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
