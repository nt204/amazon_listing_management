import { AGE_BUCKETS, AIS_BUCKETS, bucketLines, projectedStorageFees } from "./aged-inventory";
import type { InventoryTonRow } from "./inventory-ton-db";

// Nội dung các cột gộp của tab TỒN (Volume + cân nặng, Số ngày lưu kho, Phí lưu kho tháng của hàng >180 ngày, Phí lưu kho quá hạn dự kiến) — dùng chung cho màn hình và file Excel.
export interface InfoLine {
  label: string;
  value: string;
}

const itemVolFmt = new Intl.NumberFormat("en-US", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const intFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const usdFmt = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Tổng thể tích: 2 số lẻ (1 cái: 3 số lẻ) — đủ đọc, số đầy đủ nằm trong file Amazon */
export const formatVolume = (n: number) => usdFmt.format(n);

export function volumeLines(row: InventoryTonRow): InfoLine[] {
  const lines: InfoLine[] = [];
  if (row.item_volume != null || row.storage_volume != null) {
    const item = row.item_volume == null ? "–" : itemVolFmt.format(row.item_volume);
    const total = row.storage_volume == null ? "–" : formatVolume(row.storage_volume);
    lines.push({ label: "", value: `${item} / ${total}` });
  }
  if (row.weight_lb != null) lines.push({ label: "", value: `${usdFmt.format(row.weight_lb)} lb` });
  return lines;
}
export const ageLines = (row: InventoryTonRow): InfoLine[] => bucketLines(AGE_BUCKETS, row, (n) => intFmt.format(n));
/** Phí hiện tại theo báo cáo Amazon */
export const feeLines = (row: InventoryTonRow): InfoLine[] => bucketLines(AIS_BUCKETS, row, (n) => `$${usdFmt.format(n)}`);
/** Phí dự kiến nếu toàn bộ hàng nằm tới từng mốc, không phải phí hiện tại */
export const projectedFeeLines = (row: InventoryTonRow): InfoLine[] =>
  projectedStorageFees(row.storage_volume, row.available_units, row.fba_storage_rate).map((b) => ({ label: b.label, value: `$${usdFmt.format(b.fee)}` }));
