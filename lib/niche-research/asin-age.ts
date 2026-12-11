// Ước tính ngày lên kệ của ASIN từ mã ASIN khi SellerSprite không trả available_days (11/12/2026: ~14k ASIN đúng chủ
// đề không có ngày, chủ yếu ASIN con nhiều biến thể — SellerSprite không có trường ngày nào khác cho chúng).
// Amazon cấp mã ASIN tăng dần theo thời gian (B0D… trước B0F… trước B0H…). Bảng dưới = trung vị ngày lên kệ theo 4 ký
// tự đầu, đo 11/12/2026 trên sellersprite_asin_cache production (ASIN có available_days, ≥ 20 ASIN mỗi tiền tố).
// Độ chính xác: 80% ASIN cùng tiền tố nằm trong khoảng ±1–2 tháng quanh trung vị; tiền tố ≥ B0G6 thì 100% ≤ 1 năm,
// ≤ B0FV thì ≥ 95% > 1 năm. Cập nhật bảng: truy vấn ở cuối scripts/niche-summary-backfill.ts.
import type { NicheResearchRow } from "./types";

/** [tiền tố 4 ký tự, ngày lên kệ trung vị YYYY-MM-DD] — tăng dần theo cả hai cột. */
const PREFIX_LISTED: Array<[string, string]> = [
  ["B0C1","2023-05-13"], ["B0C2","2023-05-25"], ["B0C3","2023-06-05"], ["B0C4","2023-06-18"], ["B0C5","2023-06-18"], ["B0C6","2023-07-12"],
  ["B0C7","2023-07-12"], ["B0C8","2023-07-19"], ["B0C9","2023-07-31"], ["B0CB","2023-08-12"], ["B0CC","2023-08-23"], ["B0CD","2023-09-06"],
  ["B0CF","2023-09-23"], ["B0CG","2023-10-08"], ["B0CH","2023-10-12"], ["B0CJ","2023-10-16"], ["B0CK","2023-11-03"], ["B0CL","2023-11-21"],
  ["B0CM","2023-11-30"], ["B0CN","2023-12-19"], ["B0CP","2024-01-22"], ["B0CQ","2024-01-22"], ["B0CR","2024-02-06"], ["B0CS","2024-03-06"],
  ["B0CT","2024-03-18"], ["B0CV","2024-04-06"], ["B0CW","2024-04-06"], ["B0CX","2024-04-13"], ["B0CY","2024-04-14"], ["B0CZ","2024-04-26"],
  ["B0D1","2024-05-23"], ["B0D2","2024-05-23"], ["B0D3","2024-06-18"], ["B0D4","2024-06-21"], ["B0D5","2024-07-17"], ["B0D6","2024-07-21"],
  ["B0D7","2024-07-31"], ["B0D8","2024-08-09"], ["B0D9","2024-08-21"], ["B0DB","2024-09-06"], ["B0DC","2024-09-20"], ["B0DD","2024-09-24"],
  ["B0DF","2024-10-14"], ["B0DG","2024-10-21"], ["B0DH","2024-10-30"], ["B0DJ","2024-11-10"], ["B0DK","2024-11-22"], ["B0DL","2024-11-27"],
  ["B0DM","2024-12-16"], ["B0DN","2024-12-23"], ["B0DP","2025-01-16"], ["B0DQ","2025-02-12"], ["B0DR","2025-02-12"], ["B0DS","2025-02-18"],
  ["B0DT","2025-02-25"], ["B0DV","2025-02-25"], ["B0DW","2025-03-08"], ["B0DX","2025-04-10"], ["B0DY","2025-04-10"], ["B0DZ","2025-04-18"],
  ["B0F1","2025-04-20"], ["B0F2","2025-05-04"], ["B0F3","2025-05-27"], ["B0F4","2025-05-27"], ["B0F5","2025-06-01"], ["B0F6","2025-06-03"],
  ["B0F7","2025-06-10"], ["B0F8","2025-06-29"], ["B0F9","2025-07-06"], ["B0FB","2025-07-06"], ["B0FC","2025-07-21"], ["B0FD","2025-07-30"],
  ["B0FF","2025-08-05"], ["B0FG","2025-08-11"], ["B0FH","2025-08-22"], ["B0FJ","2025-09-08"], ["B0FK","2025-09-22"], ["B0FL","2025-09-23"],
  ["B0FM","2025-10-06"], ["B0FN","2025-10-08"], ["B0FP","2025-10-08"], ["B0FQ","2025-10-14"], ["B0FR","2025-10-29"], ["B0FS","2025-10-29"],
  ["B0FT","2025-10-29"], ["B0FV","2025-10-31"], ["B0FW","2025-11-10"], ["B0FX","2025-11-23"], ["B0FY","2025-11-28"], ["B0FZ","2025-11-29"],
  ["B0G1","2025-12-12"], ["B0G2","2026-01-04"], ["B0G3","2026-01-17"], ["B0G4","2026-01-28"], ["B0G5","2026-01-28"], ["B0G6","2026-01-28"],
  ["B0G8","2026-01-28"], ["B0GC","2026-02-14"], ["B0GD","2026-02-14"], ["B0GF","2026-02-27"], ["B0GG","2026-02-27"], ["B0GH","2026-03-09"],
  ["B0GJ","2026-03-11"], ["B0GK","2026-03-18"], ["B0GL","2026-03-18"], ["B0GM","2026-03-25"], ["B0GN","2026-03-25"], ["B0GQ","2026-04-01"],
  ["B0GR","2026-04-19"], ["B0GS","2026-04-26"], ["B0GT","2026-05-03"], ["B0GV","2026-05-07"], ["B0GW","2026-05-16"], ["B0GX","2026-05-27"],
  ["B0GY","2026-05-30"], ["B0GZ","2026-06-08"], ["B0H1","2026-06-11"], ["B0H2","2026-06-24"], ["B0H3","2026-07-02"], ["B0H4","2026-07-14"],
  ["B0H5","2026-07-26"], ["B0H6","2026-08-09"], ["B0H7","2026-08-21"], ["B0H8","2026-09-04"], ["B0H9","2026-09-04"], ["B0HB","2026-09-13"],
  ["B0HC","2026-09-15"], ["B0HD","2026-09-23"], ["B0HF","2026-10-01"], ["B0HG","2026-10-01"], ["B0HH","2026-10-06"], ["B0HJ","2026-10-19"],
  ["B0HK","2026-10-22"], ["B0HL","2026-10-22"], ["B0HM","2026-10-23"], ["B0HN","2026-10-31"], ["B0HP","2026-11-04"], ["B0HQ","2026-11-14"],
  ["B0HR","2026-11-18"], ["B0HS","2026-11-26"],
];

const DAY_MS = 86_400_000;

/** Ngày lên kệ ước tính (ms) từ mã ASIN; null khi không phải mã B0… 10 ký tự. */
export function estimateListedAt(asin: string): number | null {
  const a = asin.trim().toUpperCase();
  if (!/^B0[0-9A-Z]{8}$/.test(a)) return null;
  const prefix = a.slice(0, 4);
  // Tiền tố cũ hơn bảng → ngày đầu bảng (đã > 1 năm); mới hơn bảng → ngày cuối bảng (mới nhất)
  let listed = PREFIX_LISTED[0][1];
  for (const [p, d] of PREFIX_LISTED) {
    if (p > prefix) break;
    listed = d;
  }
  return Date.parse(`${listed}T00:00:00Z`);
}

/** Số ngày lên kệ ước tính tính tới `at` (mặc định bây giờ). */
export function estimateAvailableDays(asin: string, at = Date.now()): number | null {
  const listed = estimateListedAt(asin);
  return listed == null ? null : Math.max(0, Math.round((at - listed) / DAY_MS));
}

/**
 * Số ngày lên kệ của dòng: số SellerSprite nếu có, không thì ước tính từ mã ASIN tính tới `scannedAt` (mặc định bây
 * giờ). `estimated` = true khi là số ước tính.
 */
export function rowListingDays(
  row: Pick<NicheResearchRow, "metrics" | "hit">,
  scannedAt?: string | number | null,
): { days: number | null; estimated: boolean } {
  const days = row.metrics?.availableDays;
  if (days != null && Number.isFinite(days)) return { days, estimated: false };
  const at = scannedAt == null ? NaN : typeof scannedAt === "number" ? scannedAt : Date.parse(scannedAt);
  return { days: estimateAvailableDays(row.hit.asin, Number.isFinite(at) ? at : Date.now()), estimated: true };
}
