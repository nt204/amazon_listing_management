import "server-only";

import { getDatabaseClient } from "@/lib/db";
import { getKqkd } from "@/lib/accounting/kqkd-db";
import {
  EVAL_AUTO_OFFSET,
  EVAL_LAST_OFFSET,
  LOSS_STATUS_LABEL,
  SKU_WIN_CRITERIA,
  WIN_STATUS_LABEL,
  addMonthsYm,
  checkSkuWin,
  isDecidedStatus,
} from "@/lib/accounting/sku-win-criteria";

// Tự đánh giá SKU quá hạn chót (lib/accounting/sku-win-criteria.ts): lô listing T7 có hạn chót T11 (tháng thứ 4);
// sang T12 SKU nào trong Bảng mã vẫn để Test (hoặc trống) thì hệ thống tự chấm theo tiêu chí cộng dồn T7 → T11:
//   đạt cả 3 (Sale > 30, ROI > 50%, Profit > $50) hoặc đã đi hàng từ 2 lần → "Phát triển", không đạt → "Hủy",
//   Tháng đánh giá = T11.
// Ưu tiên người điền trước:
//   - SKU đã có Phát triển / Hủy: không đụng (UPDATE cũng chặn lại lần nữa phòng người vừa điền trong lúc chạy).
//   - Người đã ghi Tháng đánh giá sau hạn chót (gia hạn test): bỏ qua.
//   - Người đã ghi Tháng đánh giá trong hạn nhưng chưa chọn trạng thái: giữ tháng họ ghi, chỉ điền trạng thái.
// Chỉ xử lý đúng 1 lô mỗi tháng (lô vừa hết hạn); SKU quá hạn cũ hơn để team tự xử lý.
// Sale / Profit đạt mà chưa có giá vốn lô (không tính được ROI) → để nguyên, báo lại.
// Chỉ Bảng mã FBA (accounting_sku_master) — cùng phạm vi tab KQKD SKU.

export const AUTO_EVAL_ACTOR = "auto:danh-gia-sku";

export interface AutoEvalItem {
  sku: string;
  quantity: number;
  profit: number;
  roi: number | null;
  /** Số lần đi hàng (lô) */
  lots: number;
  /** WIN nhờ đi hàng từ 2 lần (không đạt đủ 3 chỉ số) */
  byLots?: boolean;
  /** Lý do để nguyên (chỉ có ở skipped) */
  reason?: string;
}

export interface StoreAutoEval {
  storeId: string;
  storeName: string;
  team: string;
  win: AutoEvalItem[];
  loss: AutoEvalItem[];
  skipped: AutoEvalItem[];
  /** Số dòng Bảng mã đã ghi (0 khi chạy thử) */
  updatedRows: number;
}

export interface AutoEvalResult {
  /** YYYY-MM tháng chạy */
  month: string;
  /** YYYY-MM lô listing được đánh giá */
  lot: string;
  /** YYYY-MM hạn chót = tháng đánh giá ghi vào Bảng mã */
  evalMonth: string;
  dryRun: boolean;
  stores: StoreAutoEval[];
}

export function autoEvalLot(month: string) {
  const lot = addMonthsYm(month, -EVAL_AUTO_OFFSET);
  return { lot, evalMonth: addMonthsYm(lot, EVAL_LAST_OFFSET) };
}

export async function autoEvaluateExpiredLot(
  month: string,
  options: { dryRun?: boolean; storeNames?: string[] } = {},
): Promise<AutoEvalResult> {
  const dryRun = options.dryRun ?? true;
  const names = (options.storeNames || []).map((s) => s.trim().toUpperCase()).filter(Boolean);
  const { lot, evalMonth } = autoEvalLot(month);
  const sql = await getDatabaseClient();

  // Store có SKU của lô còn chưa chốt
  const stores = await sql<{ id: string; name: string; team: string }[]>`
    SELECT DISTINCT s.id::text AS id, s.name, COALESCE(s.team, '') AS team
    FROM accounting_sku_master m JOIN stores s ON s.id = m.store_id
    WHERE s.status = 'active' AND m.deleted_at IS NULL
      AND left(m.thang_listing, 7) = ${lot}
      AND lower(trim(COALESCE(m.status, ''))) NOT IN ('phát triển', 'hủy')
      AND (${names.length === 0} OR upper(s.name) = ANY(${names}))
    ORDER BY s.name
  `;

  const out: StoreAutoEval[] = [];
  for (const store of stores) {
    const kqkd = await getKqkd(store.id, Number(lot.slice(0, 4)));
    const res: StoreAutoEval = { storeId: store.id, storeName: store.name, team: store.team, win: [], loss: [], skipped: [], updatedRows: 0 };
    for (const s of kqkd.skus) {
      if (s.listing_month !== lot || isDecidedStatus(s.status)) continue;
      const w = s.win_window;
      const item: AutoEvalItem = { sku: s.sku, quantity: w.quantity, profit: w.profit, roi: w.roi, lots: w.lot_count };
      if (s.eval_month && s.eval_month > evalMonth) {
        res.skipped.push({ ...item, reason: `đã ghi tháng đánh giá ${s.eval_month} (gia hạn)` });
        continue;
      }
      const c = checkSkuWin(w);
      if (c.pass) res.win.push(c.sales && c.profit && c.roi === true ? item : { ...item, byLots: true });
      else if (c.sales && c.profit && c.roi == null) res.skipped.push({ ...item, reason: "chưa có giá vốn lô, không tính được ROI" });
      else res.loss.push(item);
    }
    if (!dryRun) {
      for (const [status, items] of [
        [WIN_STATUS_LABEL, res.win],
        [LOSS_STATUS_LABEL, res.loss],
      ] as const) {
        if (!items.length) continue;
        // Theo SKU (Bảng mã có thể có nhiều dòng cùng SKU); chặn lại SKU người vừa chốt trong lúc chạy
        const rows = await sql<{ id: string }[]>`
          UPDATE accounting_sku_master SET
            status = ${status},
            thang_danh_gia = COALESCE(NULLIF(trim(thang_danh_gia), ''), ${evalMonth}),
            last_changed_by = ${AUTO_EVAL_ACTOR},
            updated_at = NOW()
          WHERE store_id = ${store.id} AND deleted_at IS NULL
            AND sku = ANY(${items.map((i) => i.sku)}::text[])
            AND left(thang_listing, 7) = ${lot}
            AND lower(trim(COALESCE(status, ''))) NOT IN ('phát triển', 'hủy')
          RETURNING id::text
        `;
        res.updatedRows += rows.length;
      }
    }
    if (res.win.length || res.loss.length || res.skipped.length) out.push(res);
  }
  return { month, lot, evalMonth, dryRun, stores: out };
}

const monthLabel = (ym: string) => `T${Number(ym.slice(5, 7))}/${ym.slice(0, 4)}`;

/** Đoạn markdown cho tin nhắc Lark: mỗi store 1 dòng kết quả tự đánh giá */
export function autoEvalMarkdown(r: AutoEvalResult, stores: StoreAutoEval[]) {
  if (!stores.length) return "";
  const lines = stores.map((s) => {
    const skipped = s.skipped.length ? ` · để nguyên **${s.skipped.length}** (${[...new Set(s.skipped.map((x) => x.reason))].join("; ")})` : "";
    return `**${s.storeName}**: **${s.win.length}** Phát triển · **${s.loss.length}** Hủy${skipped}`;
  });
  return [
    `🤖 **Hệ thống đã tự đánh giá lô listing ${monthLabel(r.lot)}** (quá hạn chót ${monthLabel(r.evalMonth)}, SKU còn Test):`,
    `Tiêu chí cộng dồn: Sale > ${SKU_WIN_CRITERIA.minSales} · ROI > ${Math.round(SKU_WIN_CRITERIA.minRoi * 100)}% · Profit > $${SKU_WIN_CRITERIA.minProfit} — hoặc đi hàng từ ${SKU_WIN_CRITERIA.autoWinLots} lần`,
    ...lines,
  ].join("\n");
}
