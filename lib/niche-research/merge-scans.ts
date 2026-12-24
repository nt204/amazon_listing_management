// Kết quả một ngách = gộp 2 lần quét gần nhất (người dùng chốt 24/12/2026). Amazon trả danh sách khác nhau mỗi lần search:
// "pierogi joy" quét lại sau 2 giờ chỉ gặp lại ≤ 1/3 số ASIN, 18 con đang bán biến mất khỏi ngách vì lượt mới thay lượt cũ.
import type { NicheResearchRow } from "./types";

/**
 * ASIN lần trước có mà lần này không gặp → mang sang (đánh dấu carriedFromAt = ngày quét lần trước). Con nào lần trước cũng
 * chỉ là mang sang thì bỏ: chỉ giữ đúng 2 lần quét gần nhất, không cộng dồn mãi. ASIN có ở cả hai: dùng số liệu mới.
 */
export function carriedRows(rows: NicheResearchRow[], previous: NicheResearchRow[], previousAt: Date): NicheResearchRow[] {
  const have = new Set(rows.map((r) => r.hit.asin));
  // Giờ VN (+7), "24/12"
  const [, month, date] = new Date(previousAt.getTime() + 7 * 3_600_000).toISOString().slice(0, 10).split("-");
  const day = `${date}/${month}`;
  return previous
    .filter((r) => !have.has(r.hit.asin) && !r.carriedFromAt)
    .map((r) => ({ ...r, carriedFromAt: previousAt.toISOString(), seenAt: [`lần quét ${day}:`, ...r.seenAt] }));
}
