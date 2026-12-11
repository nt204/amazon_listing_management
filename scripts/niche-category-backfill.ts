// Tra bù danh mục Amazon (node_label_path / node_id_path của SellerSprite) cho MỌI ASIN POD đã quét được.
// Bộ nhớ SellerSprite (sellersprite_asin_cache) mới có từ 10/12/2026 nên ASIN POD quét trước đó chưa có đường dẫn danh
// mục → thống kê "danh mục nào nhiều POD" (chọn danh mục quét New Releases) chỉ dựa trên ~11% ASIN.
// Script này chỉ gọi competitor-lookup (20 ASIN/lượt, KHÔNG gọi keyword ngược), qua nhịp gọi chung với máy quét
// (sellersprite-pace) và token của server; kết quả lưu vào sellersprite_asin_cache như lượt quét thường.
//
// Chạy trên server (token SellerSprite chỉ server đăng nhập):
//   npm run niche:category-backfill -- --dry-run      # chỉ đếm ASIN còn thiếu
//   npm run niche:category-backfill -- --max=2000     # tra tối đa 2000 ASIN
// ASIN đã có trong bộ nhớ (kể cả "SellerSprite không có bản ghi") thì bỏ qua → chạy lại là chạy tiếp.
// SellerSprite đang chặn / báo hết lượt → dừng ngay (và báo chặn chung để máy quét cùng nghỉ).
import { getDatabaseClient } from "../lib/db";
import { lookupAsinMetrics } from "../lib/niche-research/sellersprite-batch";
import { activeSellerSpriteBlock, noteSellerSpriteBlocked } from "../lib/niche-research/sellersprite-block";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const DRY_RUN = process.argv.includes("--dry-run");
const MAX = Number(arg("max")) || Infinity;
/** Mỗi lần gọi lookupAsinMetrics: 200 ASIN = 10 lượt SellerSprite; giữa các phần kiểm tra lại trạng thái chặn. */
const CHUNK = 200;

const log = (msg: string) =>
  console.log(`[${new Date().toLocaleTimeString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}] ${msg}`);

async function missingPodAsins(): Promise<string[]> {
  const sql = await getDatabaseClient();
  // ASIN POD (không lạc đề) của mọi lượt quét hoàn tất, chưa có bản ghi metrics trong bộ nhớ; sales cao tra trước
  const rows = await sql<{ asin: string }[]>`
    SELECT i.asin
    FROM niche_research_items i
    JOIN niche_research_runs r ON r.id = i.run_id
    WHERE r.status = 'completed'
      AND i.business_model = 'POD'
      AND NOT COALESCE((i.data->>'offTopic')::boolean, false)
      AND i.asin ~ '^[A-Z0-9]{10}$'
      AND NOT EXISTS (SELECT 1 FROM sellersprite_asin_cache c WHERE c.asin = i.asin AND c.kind = 'metrics')
    GROUP BY i.asin
    ORDER BY MAX(COALESCE((i.data->'metrics'->>'monthlySales')::int, 0)) DESC
  `;
  return rows.map((r) => r.asin);
}

async function main() {
  const missing = await missingPodAsins();
  const todo = missing.slice(0, MAX);
  log(`ASIN POD chưa có danh mục: ${missing.length} → lần này tra ${todo.length} (~${Math.ceil(todo.length / 20)} lượt SellerSprite)`);
  if (DRY_RUN || todo.length === 0) return 0;

  let found = 0;
  for (let i = 0; i < todo.length; i += CHUNK) {
    const block = await activeSellerSpriteBlock();
    if (block) {
      log(`SellerSprite đang bị chặn tới ${block.until} — dừng, chạy lại sau sẽ tra tiếp phần còn lại`);
      return 0;
    }
    const part = todo.slice(i, i + CHUNK);
    let quota = "";
    const result = await lookupAsinMetrics(part, () => {}, (message) => {
      quota = message;
    });
    found += result.size;
    log(`${Math.min(i + CHUNK, todo.length)}/${todo.length} ASIN — SellerSprite có bản ghi ${found}`);
    if (quota) {
      await noteSellerSpriteBlocked(quota);
      log(`Dừng: ${quota}`);
      return 0;
    }
  }
  log(`Xong: ${found}/${todo.length} ASIN có bản ghi SellerSprite (phần còn lại SellerSprite không có dữ liệu)`);
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
