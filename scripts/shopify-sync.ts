// Lấy đơn + giao dịch Payments từ Shopify vào module kế toán Shopify. Chỉ đọc phía Shopify.
//   npm run shopify:sync             lấy phần mới / thay đổi từ lần trước
//   npm run shopify:sync -- --full   lấy lại toàn bộ đơn và giao dịch
// Server chạy mỗi giờ qua scripts/shopify-sync-cron.sh
import { getDatabaseClient } from "@/lib/db";
import { syncShopify } from "@/lib/shopify/sync";

async function main() {
  const { results, errors } = await syncShopify({ full: process.argv.includes("--full") });
  const now = new Date().toISOString();
  for (const r of results) {
    console.log(`${now} ${r.store}: ${r.orders} đơn, ${r.transactions} giao dịch; ghép ${r.matchedFile} giao dịch từ file`);
    if (r.unmatchedFile.length) console.warn(`${now} ${r.store}: ${r.unmatchedFile.length} giao dịch từ file không có trong Shopify`, r.unmatchedFile.slice(0, 5));
  }
  for (const e of errors) console.error(`${now} LỖI ${e}`);
  if (errors.length) process.exitCode = 1;
  await (await getDatabaseClient()).end();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
