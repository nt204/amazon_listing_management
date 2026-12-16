// Hàm thuần dùng chung web + máy quét cho quét Amazon "Hot New Releases" (xem amazon-new-releases.ts, new-releases-store.ts).

/** Kiểu "sort" ghi trên SearchHit của ASIN lấy từ New Releases (hit.position = thứ hạng 1–100). */
export const NEW_RELEASES_SORT = "new_releases";

/** Trang New Releases của danh mục: https://www.amazon.com/gp/new-releases/<slug>/<nodeId>[?pg=2]. */
export function newReleasesUrl(slug: string, nodeId: string, pageNo = 1): string {
  return `https://www.amazon.com/gp/new-releases/${slug}/${nodeId}${pageNo > 1 ? `?pg=${pageNo}` : ""}`;
}

/** Tách slug và nodeId từ link Amazon Hot New Releases (vd: .../gp/new-releases/home-garden/3735061). */
export function parseNewReleasesUrl(rawUrl: string): { slug: string; nodeId: string } | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }
  if (!/(^|\.)amazon\.com$/i.test(parsed.hostname)) return null;
  const match = parsed.pathname.match(/\/new-releases\/([a-z0-9-]+)\/(\d{1,20})(?:\/|$)/i);
  if (!match) return null;
  return { slug: match[1].toLowerCase(), nodeId: match[2] };
}

/**
 * Bộ lọc của lượt New Releases: như ngách (chỉ POD, design quote/text/art) nhưng KHÔNG đòi doanh thu từ $5 — hàng mới
 * lên kệ hay chưa có số liệu bán trên SellerSprite. strictPod: bỏ hàng xưởng trông giống POD (in tràn, tất, đồ len…).
 */
export const NR_FILTERS = {
  minPrice: 0,
  podOnly: true,
  requireDesign: true,
  minRevenue: 0,
  strictPod: true,
  allowUnknownPod: true,
  allowUnknownDesign: true,
} as const;
