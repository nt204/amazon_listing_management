/**
 * Nạp cân nặng + size tier (accounting_product_weights, migration 275) từ các file 14_MonthlyStorageFees trên R2.
 * Hằng tháng scripts/ingest_monthly_from_raw.py tự cập nhật; script này chỉ để nạp lần đầu / nạp bù. Chạy lại không sao.
 *
 * Dùng: node --conditions=react-server --env-file=.env --import tsx scripts/backfill-product-weights.ts [--dry-run]
 */
import { GetObjectCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import postgres from "postgres";
import { parseCsv } from "../lib/csv";

const dryRun = process.argv.includes("--dry-run");
const MONTHS = 6; // SKU hết hàng vài tháng vẫn còn cân nặng

async function main() {
  const client = new S3Client({
    region: "auto",
    endpoint: process.env.R2_ENDPOINT || `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: process.env.R2_ACCESS_KEY_ID!, secretAccessKey: process.env.R2_SECRET_ACCESS_KEY! },
  });
  const Bucket = process.env.R2_BUCKET_NAME || "amazon-listing-production";
  const prefix = (process.env.ACCOUNTING_R2_PREFIX || "accounting-reports").replace(/^\/+|\/+$/g, "");
  const files = new Map<string, Map<string, string>>(); // store → tháng → key
  let token: string | undefined;
  do {
    const res = await client.send(new ListObjectsV2Command({ Bucket, Prefix: `${prefix}/`, ContinuationToken: token }));
    for (const { Key } of res.Contents ?? []) {
      const m = Key?.match(/\/([^/]+)\/14_MonthlyStorageFees_(\d{4}-\d{2})[^/]*\.csv$/);
      if (!Key || !m) continue;
      const store = m[1].toUpperCase();
      files.set(store, (files.get(store) ?? new Map()).set(m[2], Key));
    }
    token = res.IsTruncated ? res.NextContinuationToken : undefined;
  } while (token);

  const sql = postgres(process.env.DATABASE_URL!, { max: 2 });
  try {
    const stores = new Map((await sql<{ id: string; name: string }[]>`SELECT id::text, name FROM stores`).map((s) => [s.name.trim().toUpperCase(), s.id]));
    for (const [store, months] of files) {
      const storeId = stores.get(store);
      if (!storeId) continue;
      const latest = new Map<string, { store_id: string; fnsku: string; weight_lb: number; size_tier: string; month_of_charge: string }>();
      // Tháng mới trước: FNSKU đã có thì bỏ qua tháng cũ hơn
      for (const month of [...months.keys()].sort().reverse().slice(0, MONTHS)) {
        const res = await client.send(new GetObjectCommand({ Bucket, Key: months.get(month)! }));
        const [head = [], ...rows] = parseCsv(((await res.Body?.transformToString("utf-8")) ?? "").replace(/^\uFEFF/, ""));
        const at = (name: string) => head.indexOf(name);
        const [f, w, u, t] = [at("fnsku"), at("weight"), at("weight_units"), at("product_size_tier")];
        if ([f, w, u, t].some((i) => i < 0)) continue;
        for (const r of rows) {
          const weight = Number(r[w]);
          if (!r[f] || latest.has(r[f]) || !(weight > 0) || r[u] !== "pounds" || !r[t]) continue;
          latest.set(r[f], { store_id: storeId, fnsku: r[f], weight_lb: weight, size_tier: r[t], month_of_charge: month });
        }
      }
      const values = [...latest.values()];
      console.log(`${store}: ${values.length} FNSKU${dryRun ? " [dry-run]" : ""}`);
      if (dryRun || !values.length) continue;
      await sql`
        INSERT INTO accounting_product_weights ${sql(values)}
        ON CONFLICT (store_id, fnsku) DO UPDATE SET weight_lb = EXCLUDED.weight_lb, size_tier = EXCLUDED.size_tier,
          month_of_charge = EXCLUDED.month_of_charge, updated_at = NOW()
        WHERE accounting_product_weights.month_of_charge <= EXCLUDED.month_of_charge
      `;
    }
  } finally {
    await sql.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
