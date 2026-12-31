// Thứ tự tab phôi ở Khám phá ngách: Ornament, Gifts luôn đầu, rồi phôi vừa quét, còn lại theo số ngách.

const DAY_MS = 86_400_000;
const VN_OFFSET_MS = 7 * 3_600_000;
/** Tính là "vừa quét": ngày quét mới nhất trong bảng và ngày liền trước (giờ VN). */
const RECENT_DAYS = 2;
/** Luôn đứng đầu, theo đúng thứ tự này. */
const PINNED = ["ornament", "gifts"];
const pinRank = (key: string) => (PINNED.includes(key) ? PINNED.indexOf(key) : PINNED.length);

export interface ProductTabStat {
  key: string;
  count: number;
  /** Lượt quét xong mới nhất của phôi (ISO); null = chưa có. */
  lastRunAt: string | null;
}

/**
 * Phôi vừa quét xếp theo NGÀY quét rồi số ngách — không theo giờ phút, để hai phôi quét song song không đổi chỗ liên tục.
 * `last` (keyword tự do) luôn đứng cuối. Mốc "mới nhất" lấy từ chính dữ liệu nên xem lại tháng cũ vẫn đúng.
 */
export function orderProductTabs(stats: ProductTabStat[], last: string): Array<[string, number]> {
  const day = (iso: string | null) => (iso ? Math.floor((Date.parse(iso) + VN_OFFSET_MS) / DAY_MS) : 0);
  const newest = Math.max(0, ...stats.filter((s) => s.key !== last).map((s) => day(s.lastRunAt)));
  const recent = (s: ProductTabStat) => (newest && day(s.lastRunAt) > newest - RECENT_DAYS ? day(s.lastRunAt) : 0);
  return [...stats]
    .sort((a, b) => Number(a.key === last) - Number(b.key === last) || pinRank(a.key) - pinRank(b.key) || recent(b) - recent(a) || b.count - a.count)
    .map((s) => [s.key, s.count]);
}
