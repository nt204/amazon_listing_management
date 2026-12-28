import { AGE_BUCKETS, AIS_BUCKETS } from "./aged-inventory";
import { daysInMonth, fbaMonthlyRate, parseYmd } from "./dashboard-storage-math";
import type { InventoryTonRow } from "./inventory-ton-db";
import { disposalFees, liquidationNet } from "./removal-fees";

// Dự toán phí nếu giữ hàng ở FBA thêm N ngày (hàng Standard-size, giả định không bán được cái nào).
//   Đến hết 31/01/2027: phí lưu kho thường tính theo ngày + phụ phí hàng từ 181 ngày, Amazon chốt tuổi hàng ngày 15 hằng tháng.
//   Từ 01/02/2027: Amazon gộp thành một giá lưu kho theo tuổi hàng, tính theo ngày
//     (Seller Central GVZX6EAEL2KZ3SGA; mức giá đối chiếu qua novadata.io, profitremains.com, kovimi.com ngày 28/12/2026).
export const UNIFIED_FEE_FROM = "2027-02-01";
/** Phần cộng thêm trên giá lưu kho thường, USD / tháng; từ 366 ngày lấy mức cao hơn giữa cu.ft và cái */
export const UNIFIED_AGED_RATES = [
  { from: 456, perCuFt: 7.9, perUnit: 0.35 },
  { from: 366, perCuFt: 6.9, perUnit: 0.3 },
  { from: 271, perCuFt: 5.9, perUnit: 0 },
  { from: 181, perCuFt: 2.0, perUnit: 0 },
];
const OLD_AGED_RATES = AIS_BUCKETS.map((b) => ({ from: parseInt(b.label, 10), perCuFt: b.perCuFt, perUnit: b.perUnit })).reverse();
export const MAX_PLAN_DAYS = 1095;

export interface PlanLine {
  id: string;
  code: string;
  units: number | null;
  /** Khoảng tuổi hàng của Amazon, để hiện */
  ageLabel: string | null;
  /** Tuổi hàng lúc bắt đầu dùng để tính (ngày) */
  age: number | null;
  /** cu.ft / cái */
  volume: number | null;
  /** lb / cái */
  weight: number | null;
  price: number | null;
  sizeTier: string | null;
}
export interface PlanCost {
  storage: number | null;
  aged: number | null;
  removal: number | null;
  liquidation: number | null;
}

export function addDays(ymd: string, days: number): string {
  return new Date(Date.parse(`${ymd}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

export function planCost(line: PlanLine, start: string, days: number): PlanCost {
  const { units, age, volume } = line;
  const fees = units == null ? null : disposalFees(line.weight, line.sizeTier ?? "Standard-Size");
  const net = fees ? liquidationNet(line.price, fees.liquidation) : null;
  const out: PlanCost = {
    storage: null,
    aged: null,
    removal: fees ? fees.removal * units! : null,
    liquidation: net == null ? null : net * units!,
  };
  if (units == null || age == null || volume == null) return out;
  return { ...out, ...storageCost({ units, age, volume, start, days }) };
}

interface StorageInput {
  units: number;
  age: number;
  volume: number;
  start: string;
  days: number;
  /** Hàng Bulky / Oversize: giá nền thấp hơn */
  bulky?: boolean;
  /** Quần áo, giày, túi, trang sức, đồng hồ: 181–270 ngày được miễn phụ phí (trước 01/02/2027) hoặc giá thấp hơn (sau đó) */
  lowAged?: boolean;
}

export function storageCost({ units, age, volume, start, days, bulky, lowAged }: StorageInput): { storage: number; aged: number } {
  const cuft = units * volume;
  let storage = 0;
  let aged = 0;
  for (let d = 1; d <= Math.min(days, MAX_PLAN_DAYS); d++) {
    const date = addDays(start, d);
    const { year, month, day } = parseYmd(date);
    const monthDays = daysInMonth(year, month);
    storage += (cuft * (bulky ? (month >= 10 ? 1.4 : 0.56) : fbaMonthlyRate(month))) / monthDays;
    const unified = date >= UNIFIED_FEE_FROM;
    if (!unified && day !== 15) continue;
    const rate = (unified ? UNIFIED_AGED_RATES : OLD_AGED_RATES).find((r) => age + d >= r.from);
    if (!rate) continue;
    const perCuFt = lowAged && rate.from < 271 ? (unified ? 1 : 0) : rate.perCuFt;
    aged += Math.max(cuft * perCuFt, units * rate.perUnit) / (unified ? monthDays : 1);
  }
  return { storage, aged };
}

/** Một SKU → mỗi khoảng tuổi hàng một dòng. Amazon chỉ cho khoảng, nên lấy ngày cao nhất của khoảng để dự toán không bị thiếu. */
export function linesFromStock(row: InventoryTonRow): PlanLine[] {
  const base = { code: row.sku, volume: row.item_volume, weight: row.weight_lb, price: row.your_price, sizeTier: row.size_tier };
  const buckets = AGE_BUCKETS.map((b) => ({ age: parseInt(b.label.split("–")[1] ?? b.label, 10), ageLabel: b.label, n: row[b.key] ?? 0 })).filter((b) => b.n > 0);
  const total = buckets.reduce((s, b) => s + b.n, 0);
  if (!total || !row.available_units) return [{ ...base, id: `${row.id}:0`, units: row.available_units, age: null, ageLabel: null }];
  // Số theo tuổi hàng có thể lệch Available (gồm cả hàng đang giữ) → chia lại theo tỷ lệ cho đúng tổng Available
  let seen = 0;
  let given = 0;
  return buckets
    .map((b) => {
      seen += b.n;
      const upTo = Math.round((row.available_units * seen) / total);
      const units = upTo - given;
      given = upTo;
      return { ...base, id: `${row.id}:${b.age}`, units, age: b.age, ageLabel: b.ageLabel };
    })
    .filter((l) => l.units > 0);
}
