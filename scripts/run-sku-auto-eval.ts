// Tự đánh giá SKU quá hạn chót (lib/accounting/sku-auto-eval.ts) — chạy tay / xem trước.
//   node --conditions=react-server --env-file-if-exists=.env --import tsx scripts/run-sku-auto-eval.ts \
//     [--month 2026-12] [--store LIMIMA[,BOZSPACER]] [--apply] [--json]
// Không có --apply: chỉ in kết quả, không ghi Bảng mã. Lịch mùng 3 (lib/accounting/sku-eval-reminder.ts) tự chạy bước này.

import { autoEvaluateExpiredLot } from "@/lib/accounting/sku-auto-eval";
import { vietnamNow } from "@/lib/accounting/sku-eval-reminder";
import { getDatabaseClient } from "@/lib/db";

function arg(name: string) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const month = arg("--month") || vietnamNow().month;
  const apply = process.argv.includes("--apply");
  const storeNames = (arg("--store") || "").split(",").filter(Boolean);
  const r = await autoEvaluateExpiredLot(month, { dryRun: !apply, storeNames });
  const pct = (v: number | null) => (v == null ? "—" : `${Math.round(v * 100)}%`);
  console.log(`Tháng ${r.month} · lô listing ${r.lot} · tháng đánh giá ghi vào Bảng mã ${r.evalMonth} · ${apply ? "ĐÃ GHI" : "chạy thử (chưa ghi)"}`);
  for (const s of r.stores) {
    console.log(`\n${s.storeName} (${s.team}): ${s.win.length} Phát triển · ${s.loss.length} Hủy · ${s.skipped.length} để nguyên${apply ? ` · ghi ${s.updatedRows} dòng` : ""}`);
    for (const [label, items] of [["WIN ", s.win], ["Hủy ", s.loss], ["Giữ ", s.skipped]] as const) {
      for (const i of items) {
        console.log(`  ${label} ${i.sku.padEnd(20)} sale ${String(i.quantity).padStart(4)} · profit ${i.profit.toFixed(0).padStart(6)}$ · ROI ${pct(i.roi).padStart(6)} · đi hàng ${i.lots} lần${i.byLots ? " (WIN nhờ đi hàng ≥ 2 lần)" : ""}${i.reason ? ` · ${i.reason}` : ""}`);
      }
    }
  }
  if (!r.stores.length) console.log("Không có SKU nào cần tự đánh giá.");
  if (process.argv.includes("--json")) console.log(JSON.stringify(r, null, 2));
  await (await getDatabaseClient()).end();
}

void main();
