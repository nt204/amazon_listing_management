// Lấy đơn + giao dịch Payments từ Shopify, chi phí quảng cáo từ Meta vào module kế toán Shopify. Chỉ đọc cả hai phía.
//   npm run shopify:sync             lấy phần mới / thay đổi từ lần trước
//   npm run shopify:sync -- --full   lấy lại toàn bộ đơn và giao dịch
// Server chạy mỗi giờ qua scripts/shopify-sync-cron.sh
import { getDatabaseClient } from "@/lib/db";
import { syncMetaAds } from "@/lib/shopify/meta-ads";
import { syncShopify } from "@/lib/shopify/sync";

async function main() {
  const full = process.argv.includes("--full");
  const { results, errors } = await syncShopify({ full });
  const ads = await syncMetaAds({ full });
  const now = new Date().toISOString();
  for (const r of results) {
    console.log(`${now} ${r.store}: ${r.orders} đơn, ${r.transactions} giao dịch; ghép ${r.matchedFile} giao dịch từ file`);
    if (r.unmatchedFile.length) console.warn(`${now} ${r.store}: ${r.unmatchedFile.length} giao dịch từ file không có trong Shopify`, r.unmatchedFile.slice(0, 5));
  }
  for (const r of ads.results) console.log(`${now} ${r.store}: ads từ ${r.since}, ${r.rows} dòng, ${r.spend.toFixed(2)} USD`);
  const failed = [...errors, ...ads.errors];
  for (const e of failed) console.error(`${now} LỖI ${e}`);
  if (failed.length) process.exitCode = 1;
  await (await getDatabaseClient()).end();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
