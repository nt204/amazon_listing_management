/** Đơn giá lưu kho FBA cơ bản (Standard-size, USD / cu.ft / tháng): Q1–Q3 = $0.78, Q4 (T10–T12) = $2.40. */
export const FBA_RATE_NON_PEAK = 0.78;
export const FBA_RATE_PEAK = 2.4;
/** Đơn giá lưu kho AWD (USD / cu.ft / tháng, cố định quanh năm). */
export const AWD_MONTHLY_RATE = 0.48;

export function fbaMonthlyRate(month1to12: number): number {
  return month1to12 >= 10 && month1to12 <= 12 ? FBA_RATE_PEAK : FBA_RATE_NON_PEAK;
}

export function nextCalendarMonth(year: number, month1to12: number): { year: number; month: number } {
  return month1to12 === 12 ? { year: year + 1, month: 1 } : { year, month: month1to12 + 1 };
}

export function daysInMonth(year: number, month1to12: number): number {
  return new Date(Date.UTC(year, month1to12, 0)).getUTCDate();
}

export function parseYmd(ymd: string): { year: number; month: number; day: number } {
  return {
    year: Number(ymd.slice(0, 4)),
    month: Number(ymd.slice(5, 7)),
    day: Number(ymd.slice(8, 10)),
  };
}

/**
 * Hệ số quy đổi từ `estimated-storage-cost-next-month` (tính theo giá tháng sau của ảnh chụp)
 * sang đơn giá của tháng mục tiêu (`targetDate`):
 *  - Tháng 12 (next=T1 $0.78 → target=T12 $2.40): × 2.40/0.78 ≈ 3.077
 *  - Tháng 9  (next=T10 $2.40 → target=T9 $0.78): × 0.78/2.40 = 0.325
 *  - Các tháng khác cùng mùa: × 1
 */
export function seasonFactorForDate(snapshotYmd: string, targetYmd: string): number {
  const s = parseYmd(snapshotYmd);
  const t = parseYmd(targetYmd);
  const next = nextCalendarMonth(s.year, s.month);
  return fbaMonthlyRate(t.month) / fbaMonthlyRate(next.month);
}

/** Suy ra thể tích (cu.ft / unit) từ phí lưu kho ước tính tháng sau và số lượng đang lưu kho FBA (available + reserved). */
export function inferCuftPerUnit(
  estimatedStorageCostNextMonth: number,
  fbaStoredUnits: number,
  snapshotYmd: string,
): number | null {
  if (!Number.isFinite(estimatedStorageCostNextMonth) || estimatedStorageCostNextMonth <= 0) return null;
  if (!Number.isFinite(fbaStoredUnits) || fbaStoredUnits <= 0) return null;
  const s = parseYmd(snapshotYmd);
  const next = nextCalendarMonth(s.year, s.month);
  const rate = fbaMonthlyRate(next.month);
  return estimatedStorageCostNextMonth / (fbaStoredUnits * rate);
}

export interface DashboardStorageSummary {
  /** Tổng ước tính phí lưu kho (FBA + AWD + tồn lâu ngày AIS) trong kỳ đang chọn (USD). */
  periodTotal: number;
  fbaPeriod: number;
  awdPeriod: number;
  aisPeriod: number;
  /** Nhịp chi phí lưu kho hiện tại mỗi ngày (USD/ngày) theo ảnh chụp tồn kho mới nhất. */
  dailyRateNow: number;
  fbaDailyNow: number;
  awdDailyNow: number;
  aisDailyNow: number;
  /** Dự phóng tổng phí lưu kho của tháng đang xem (USD). */
  thisMonthProjected: number;
  /** Dự báo phí lưu kho tháng sau (USD): FBA từ estimated-storage-cost-next-month + AWD theo cu.ft × $0.48 + AIS. */
  nextMonthForecast: number;
  /** Ngày ảnh chụp tồn kho mới nhất dùng làm gốc. */
  snapshotDate: string | null;
}
