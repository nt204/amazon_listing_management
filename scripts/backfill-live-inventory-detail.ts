/**
 * Điền thể tích, giá bán, số cái theo tuổi hàng và phụ phí từng khoảng (migration 273–276) vào ảnh chụp FBA ĐÃ CÓ
 * trong accounting_live_inventory_daily, đọc từ file 06_FbaInventory trên R2. Chỉ UPDATE dòng còn trống, không thêm
 * dòng, không đổi số tồn. Ngày ảnh chụp = snapshot-date trong file − 1 (như lib/accounting/live-inventory.ts).
 *
 * Dùng: node --conditions=react-server --env-file=.env --import tsx scripts/backfill-live-inventory-detail.ts <YYYY-MM-DD thư mục R2> [--dry-run]
 */
import { GetObjectCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import postgres from "postgres";
import { AGE_BUCKETS, AIS_BUCKETS, mapBuckets } from "../lib/accounting/aged-inventory";
import { shiftDate } from "../lib/accounting/lark-insights-calc";
import { parseFbaInventoryReport } from "../lib/accounting/live-inventory";

const day = process.argv[2] ?? "";
const dryRun = process.argv.includes("--dry-run");

async function main() {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error("Thiếu ngày thư mục R2 (YYYY-MM-DD).");
  const client = new S3Client({
    region: "auto",
    endpoint: process.env.R2_ENDPOINT || `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: process.env.R2_ACCESS_KEY_ID!, secretAccessKey: process.env.R2_SECRET_ACCESS_KEY! },
  });
  const Bucket = process.env.R2_BUCKET_NAME || "amazon-listing-production";
  const prefix = (process.env.ACCOUNTING_R2_PREFIX || "accounting-reports").replace(/^\/+|\/+$/g, "");
  const list = await client.send(new ListObjectsV2Command({ Bucket, Prefix: `${prefix}/${day}/` }));
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, connection: { statement_timeout: 30_000 } });
  try {
    const stores = new Map((await sql<{ id: string; name: string }[]>`SELECT id::text, name FROM stores`).map((s) => [s.name.trim().toUpperCase(), s.id]));
    for (const { Key } of list.Contents ?? []) {
      if (!Key || !/\/06_FbaInventory_/.test(Key)) continue;
      const store = Key.split("/").at(-2)!.toUpperCase();
      const storeId = stores.get(store);
      if (!storeId) continue;
      const file = await client.send(new GetObjectCommand({ Bucket, Key }));
      const { rows, reportLabel } = parseFbaInventoryReport((await file.Body?.transformToString("utf-8")) ?? "");
      const label = reportLabel?.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
      if (!label) {
        console.log(`${store}: file không có snapshot-date, bỏ qua`);
        continue;
      }
      const snapshotDate = shiftDate(label, -1);
      const detail = rows.map((r) => ({
        sku: r.sku,
        available: r.available,
        item_volume: r.itemVolume ?? null,
        storage_volume: r.storageVolume ?? null,
        your_price: r.yourPrice ?? null,
        ...mapBuckets(AIS_BUCKETS, (key) => r.aisBuckets?.[key] ?? null),
        ...mapBuckets(AGE_BUCKETS, (key) => r.ageUnits?.[key] ?? null),
      }));
      const columns = ["item_volume", "storage_volume", "your_price", ...AIS_BUCKETS.map((b) => b.key), ...AGE_BUCKETS.map((b) => b.key)];
      // Chỉ khớp dòng cùng số Available: ảnh chụp trên DB phải đúng là của file này
      const values = sql`jsonb_populate_recordset(NULL::accounting_live_inventory_daily, ${sql.json(detail)}) v`;
      const where = sql`
        WHERE d.store_id = ${storeId} AND d.source = ${"FBA"} AND d.snapshot_date = ${snapshotDate}
          AND d.sku = v.sku AND d.available = v.available
          AND ((d.item_volume IS NULL AND d.age_0_90 IS NULL) OR (d.your_price IS NULL AND v.your_price IS NOT NULL))
      `;
      const updated = dryRun
        ? (await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM accounting_live_inventory_daily d, ${values} ${where}`)[0].n
        : (await sql`UPDATE accounting_live_inventory_daily d SET ${sql.unsafe(columns.map((c) => `${c} = v.${c}`).join(", "))} FROM ${values} ${where}`).count;
      console.log(`${store}: ngày ${snapshotDate}, file ${rows.length} dòng, ${dryRun ? "sẽ điền" : "đã điền"} ${updated}`);
    }
  } finally {
    await sql.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
