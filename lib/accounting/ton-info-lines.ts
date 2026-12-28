import { AGE_BUCKETS, AIS_BUCKETS, bucketLines } from "./aged-inventory";
import type { InventoryTonRow } from "./inventory-ton-db";

// Nội dung các cột gộp của tab TỒN (Volume, Số ngày lưu kho, Phí lưu kho tháng của hàng >180 ngày) — dùng chung cho màn hình và file Excel.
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
  if (row.item_volume == null && row.storage_volume == null) return [];
  const item = row.item_volume == null ? "–" : itemVolFmt.format(row.item_volume);
  const total = row.storage_volume == null ? "–" : formatVolume(row.storage_volume);
  return [{ label: "", value: `${item} / ${total}` }];
}
export const ageLines = (row: InventoryTonRow): InfoLine[] => bucketLines(AGE_BUCKETS, row, (n) => intFmt.format(n));
export const feeLines = (row: InventoryTonRow): InfoLine[] => bucketLines(AIS_BUCKETS, row, (n) => `$${usdFmt.format(n)}`);
