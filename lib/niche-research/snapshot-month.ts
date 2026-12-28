// Xem lại Khám phá ngách theo tháng: chọn "2026-12" → mỗi ngách lấy lượt quét xong cuối cùng tính tới hết 31/12 (giờ VN),
// để mùa sau mở lại đúng sản phẩm đã crawl mùa này dù listing đã hết hàng. Dùng chung server + trình duyệt.

const VN_OFFSET_MS = 7 * 3_600_000;

/** Tháng dạng "YYYY-MM"; sai dạng → null (= xem bản mới nhất). */
export function parseSnapshotMonth(raw: string | null | undefined): string | null {
  return raw && /^20\d{2}-(0[1-9]|1[0-2])$/.test(raw) ? raw : null;
}

/** Tháng (giờ VN) của một thời điểm. */
export function vnMonth(at: Date = new Date()): string {
  return new Date(at.getTime() + VN_OFFSET_MS).toISOString().slice(0, 7);
}

/** 00:00 ngày 1 tháng sau (giờ VN) — lượt quét xong TRƯỚC mốc này thuộc bản chụp của tháng. */
export function snapshotCutoff(month: string): Date {
  const [year, m] = month.split("-").map(Number);
  return new Date(Date.UTC(year, m, 1) - VN_OFFSET_MS);
}

/** Ngày cuối tháng để hiện, vd "31/12/2026". */
export function snapshotEndLabel(month: string): string {
  const last = new Date(snapshotCutoff(month).getTime() + VN_OFFSET_MS - 86_400_000).toISOString().slice(0, 10);
  return last.split("-").reverse().join("/");
}

/** Mốc chặn cho truy vấn: tháng đã qua → mốc cuối tháng; tháng này / tháng sau / bỏ trống → null (= bản mới nhất). */
export function pastCutoff(month: string | null, now: Date = new Date()): Date | null {
  if (!month) return null;
  const cutoff = snapshotCutoff(month);
  return cutoff.getTime() <= now.getTime() ? cutoff : null;
}

/** Giữ tối đa `max` khoá thoả `match` trong Map (bỏ khoá thêm vào sớm nhất) — bản chụp tháng cũ nặng vài MB mỗi bản. */
export function trimCache<V>(cache: Map<string, V>, match: (key: string) => boolean, max: number): void {
  const keys = [...cache.keys()].filter(match);
  for (const key of keys.slice(0, Math.max(0, keys.length - max))) cache.delete(key);
}
