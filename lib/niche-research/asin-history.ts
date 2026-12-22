// Gom bản ghi của một ASIN thành mỗi ngày (giờ VN) một điểm cho biểu đồ ở popup Chi tiết ASIN.
import type { AsinRecord } from "./asin-refresh";
import { asinSales, salesBasis } from "./sales-basis";
import { parseBoughtPastMonth } from "./types";

export interface HistoryPoint {
  t: number;
  value: number;
}

/** own = số riêng ASIN; badge = số tối thiểu theo nhãn "X+ bought in past month" của Amazon. */
export type SalesSeriesSource = "own" | "badge";

/** Khoá ngày theo giờ VN (yyyy-mm-dd). */
const dayKey = (t: number) => new Date(t).toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" });

/** Mỗi ngày giữ bản ghi mới nhất có số liệu này, xếp từ cũ đến mới. */
export function dailyPoints(
  records: AsinRecord[],
  pick: (record: AsinRecord) => number | null | undefined,
  since = -Infinity,
  measuredAt?: (record: AsinRecord) => string | undefined,
): HistoryPoint[] {
  const byDay = new Map<string, HistoryPoint>();
  for (const record of records) {
    const value = pick(record);
    const t = new Date(measuredAt?.(record) || record.capturedAt).getTime();
    if (value == null || value < 0 || !Number.isFinite(t) || t < since) continue;
    const key = dayKey(t);
    const cur = byDay.get(key);
    if (!cur || t > cur.t) byDay.set(key, { t, value });
  }
  return Array.from(byDay.values()).sort((a, b) => a.t - b.t);
}

/** Thời điểm đo của số riêng ASIN từ H10 (số Xray được chép vào cả lượt quét khác ngày); không phải số H10 → undefined. */
function h10MeasuredAt(r: AsinRecord): string | undefined {
  const m = r.row.metrics;
  if (m?.salesSource === "asin_child") return m.asinSalesAt;
  if (m?.salesSource === "helium10") return r.row.h10?.fetchedAt;
  return undefined;
}

/** Nhãn Amazon lúc quét. Bản crawl lại chỉ chép nhãn của lượt quét cũ nên không tính là một lần đo. */
function badgeSales(r: AsinRecord): number | null {
  if (r.kind === "refresh") return null;
  return parseBoughtPastMonth(r.row.hit?.boughtText ?? "") ?? (salesBasis(r.row) === "floor" ? asinSales(r.row) : null);
}

/**
 * Đường Sales của riêng ASIN, chỉ lấy MỘT nguồn: nhãn Amazon là mức sàn, nối với số riêng thì đường tăng / tụt giả.
 * Nguồn có nhiều ngày hơn thì vẽ, bằng nhau thì ưu tiên số riêng. Không lấy số cả nhóm biến thể.
 */
export function salesPoints(records: AsinRecord[], since = -Infinity): { source: SalesSeriesSource; points: HistoryPoint[] } {
  const own = dailyPoints(records, (r) => (salesBasis(r.row) === "asin" ? asinSales(r.row) : null), since, h10MeasuredAt);
  const badge = dailyPoints(records, badgeSales, since);
  return badge.length > own.length ? { source: "badge", points: badge } : { source: "own", points: own };
}
