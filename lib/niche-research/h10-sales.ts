// Helium 10 Xray (số bán 30 ngày của riêng ASIN + BSR) bù cho ASIN mà SellerSprite không có số liệu bán.
// Đo 03/12/2026 trên 100 ASIN trang 1: SellerSprite có sales 63, H10 74; dùng cả hai = 81 → SellerSprite vẫn là nguồn
// chính (đủ trường hơn), H10 chỉ tra phần còn thiếu.
// Từ 09/12/2026 tra bằng Xray theo lô (lib/helium10-xray.ts, 50 ASIN/request ~5 giây) thay cho Sales Estimator từng
// ASIN (2 request/ASIN, 40 ASIN/ngách đã bị 429 ở 148/175 ngách ngày 04/12). Số "con" của Xray khớp Sales Estimator.
// Cookie H10 chỉ nằm trên server: máy quét gọi qua /api/niche-research/worker (action "h10-metrics").
import { XRAY_ASINS_PER_REQUEST, XrayError, type XrayAsinSales } from "../helium10-xray";

export interface H10Sales {
  /** Số bán 30 ngày của RIÊNG ASIN (Xray "child sales"; ASIN 1 biến thể thì là số chung). */
  sales: number | null;
  bsr: number | null;
  brand: string | null;
  title: string | null;
  /** Từ 10/12/2026: số biến thể / ASIN cha / số cả nhóm theo Xray (server cũ không gửi). */
  variations?: number | null;
  parentAsin?: string | null;
  parentSales?: number | null;
}

/** Cookie hết hạn / bị giới hạn tần suất: bỏ H10 cho lượt này, KHÔNG làm lỗi ngách. */
export class H10UnavailableError extends Error {}

export type H10SalesSource = (asins: string[]) => Promise<Record<string, H10Sales>>;

/** Mỗi request (máy quét → server, server → Xray) tối đa từng này ASIN. */
export const H10_ASINS_PER_REQUEST = XRAY_ASINS_PER_REQUEST;
/** Mỗi ngách tra H10 tối đa từng này ASIN (ưu tiên vị trí cao trên search): 4 request Xray, ~20 giây. */
export const H10_MAX_ASINS_PER_NICHE = 200;
/** Xray báo quá tải: nghỉ chừng này rồi thử lại lô đó; quá MAX_RATE_LIMIT_HITS lần thì bỏ H10. */
const RATE_LIMIT_PAUSE_MS = 15_000;
const MAX_RATE_LIMIT_HITS = 2;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
// H10 chặn thường kéo dài hàng chục phút: lần đầu bỏ cuộc thì server nhớ 30 phút, các ngách sau bỏ qua H10 ngay
// (03/12/2026: mỗi ngách mất thêm ~2,5 phút chờ-thử-lại vô ích khi H10 đang chặn).
const BLOCKED_COOLDOWN_MS = 30 * 60_000;
/** Xray hết hạn mức tài khoản: bỏ H10 lâu hơn (hạn mức không hồi trong vài phút). */
const QUOTA_COOLDOWN_MS = 30 * 60_000;
let blockedUntil = 0;
let blockedReason = "";

/** Tra trực tiếp bằng cookie H10 lưu trên server (web app / route worker). */
export async function fetchH10SalesDirect(
  asins: string[],
  options?: { allowDedicated?: boolean },
): Promise<Record<string, H10Sales>> {
  // Đang mượn tài khoản crawl lẻ (xray-borrow.ts) thì tra bằng phiên đó; không dùng tài khoản Xray riêng trừ khi allowDedicated
  const xb = await import("./xray-borrow");
  const xraySource = await xb.nicheXraySource({ allowDedicated: options?.allowDedicated ?? false });
  const cookie = xraySource.cookie;
  if (!cookie) throw new H10UnavailableError("Server chưa có cookie Helium 10.");
  let budget = xraySource.budget;
  // Bộ nhớ Xray (chỉ trên server — máy quét gọi qua route nên không nạp module DB)
  const { getXraySales } = await import("../helium10-xray-cache");
  const result: Record<string, H10Sales> = {};
  const take = (found: Map<string, XrayAsinSales>) => {
    for (const [asin, x] of found) {
      result[asin] = { sales: x.sales, bsr: x.bsr, brand: null, title: x.title, variations: x.variations, parentAsin: x.parentAsin, parentSales: x.parentSales };
    }
  };
  if (Date.now() < blockedUntil) {
    // H10 đang hết lượt / chặn: vẫn trả phần đã có trong bộ nhớ (không tốn lượt)
    take(await getXraySales(asins, cookie, { cacheOnly: true }));
    if (Object.keys(result).length) return result;
    const minutes = Math.ceil((blockedUntil - Date.now()) / 60_000);
    throw new H10UnavailableError(`${blockedReason} — tạm bỏ qua H10 thêm ${minutes} phút`);
  }
  let rateLimitHits = 0;
  for (let i = 0; i < asins.length; i += XRAY_ASINS_PER_REQUEST) {
    const batch = asins.slice(i, i + XRAY_ASINS_PER_REQUEST);
    for (let attempt = 0; ; attempt++) {
      try {
        take(
          await getXraySales(batch, cookie, {
            ...(xraySource.borrowed ? { maxFetch: Math.max(0, budget ?? 0) } : {}),
            onFetched: xraySource.borrowed
              ? async (n, left) => {
                  budget = (budget ?? 0) - n;
                  await xb.noteXrayBorrowUse(n, left);
                }
              : undefined,
          }),
        );
        break;
      } catch (error) {
        const kind = error instanceof XrayError ? error.kind : "error";
        const message = error instanceof Error ? error.message : String(error);
        if (xraySource.borrowed && (kind === "quota" || kind === "unauthorized")) {
          await xb.stopXrayBorrow(`Tài khoản crawl lẻ: ${message.slice(0, 150)}`);
        }
        if (kind === "rate_limited") {
          // Cả lô nghỉ 15 giây rồi thử lại; bị chặn quá 2 lần thì bỏ H10 (server nhớ 30 phút)
          if (++rateLimitHits > MAX_RATE_LIMIT_HITS) {
            blockedUntil = Date.now() + BLOCKED_COOLDOWN_MS;
            blockedReason = message;
            if (Object.keys(result).length === 0) throw new H10UnavailableError(message);
            return result;
          }
          await sleep(RATE_LIMIT_PAUSE_MS);
          continue;
        }
        if (kind === "quota") {
          blockedUntil = Date.now() + QUOTA_COOLDOWN_MS;
          blockedReason = message;
          if (Object.keys(result).length === 0) throw new H10UnavailableError(message);
          return result;
        }
        if (kind === "unauthorized") {
          if (Object.keys(result).length === 0) throw new H10UnavailableError(message);
          return result;
        }
        // Lỗi lạ / quá thời gian: thử lại 1 lần, vẫn lỗi thì báo (không im lặng "bù được 0")
        if (attempt >= 1) {
          if (Object.keys(result).length === 0) throw new H10UnavailableError(message);
          return result;
        }
      }
    }
  }
  return result;
}

let source: H10SalesSource = fetchH10SalesDirect;
/** Máy quét thay bằng hàm gọi server (không giữ cookie H10 trên máy quét). */
export function setH10SalesSource(next: H10SalesSource) {
  source = next;
}

/** Tra H10 theo lô; H10 hỏng thì ghi log và trả phần đã có. */
export async function lookupH10Sales(asins: string[], log: (message: string) => void = () => {}) {
  const result = new Map<string, H10Sales>();
  for (let i = 0; i < asins.length; i += H10_ASINS_PER_REQUEST) {
    try {
      const part = await source(asins.slice(i, i + H10_ASINS_PER_REQUEST));
      for (const [asin, sales] of Object.entries(part)) result.set(asin, sales);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log(`Helium 10 không dùng được (${message.slice(0, 160)}) → bỏ qua phần bù H10`);
      break;
    }
  }
  return result;
}
