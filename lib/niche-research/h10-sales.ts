// Helium 10 (Xray: sales 30 ngày + BSR) bù cho ASIN mà SellerSprite không có số liệu bán.
// Đo 03/12/2026 trên 100 ASIN trang 1: SellerSprite có sales 63, H10 74; dùng cả hai = 81. Sales hai nguồn cùng cỡ
// (tổng lệch < 2%, ASIN đơn đều sát nhãn "bought in past month") → SellerSprite vẫn là nguồn chính (đủ trường hơn,
// 20 ASIN/request), H10 chỉ tra phần còn thiếu (2 request/ASIN, cookie hết hạn sau vài ngày).
// Cookie H10 chỉ nằm trên server: máy quét gọi qua /api/niche-research/worker (action "h10-metrics").
import { fetchHelium10AsinMetrics } from "../helium10-direct";
import { buildHelium10CookieHeader, getHelium10Config, parseHelium10Cookies } from "../helium10-service";
import { runWithConcurrency } from "../run-with-concurrency";

export interface H10Sales {
  sales: number | null;
  bsr: number | null;
  brand: string | null;
  title: string | null;
}

/** Cookie hết hạn / bị giới hạn tần suất: bỏ H10 cho lượt này, KHÔNG làm lỗi ngách. */
export class H10UnavailableError extends Error {}

export type H10SalesSource = (asins: string[]) => Promise<Record<string, H10Sales>>;

/** Mỗi request tới server tối đa từng này ASIN (3 song song: ~1,2 giây/ASIN → ~16 giây/40 ASIN). */
export const H10_ASINS_PER_REQUEST = 40;
/**
 * Mỗi ngách tra H10 tối đa từng này ASIN (ưu tiên vị trí cao trên search). 04/12/2026: 150 ASIN/ngách (~300 request
 * mỗi 4–5 phút) làm H10 trả 429 ở 148/175 ngách, cả ngày chỉ bù được 60 ASIN → giảm còn 40 + 2 song song.
 */
export const H10_MAX_ASINS_PER_NICHE = 40;
// 8 song song bị H10 trả 429 sau vài ngách (03/12/2026) → 3 → 2 (04/12), và gặp 429 thì cả lô nghỉ rồi thử lại.
const CONCURRENCY = 2;
const RATE_LIMIT_PAUSE_MS = 15_000;
const MAX_RATE_LIMIT_HITS = 2;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
// H10 chặn thường kéo dài hàng chục phút: lần đầu bỏ cuộc thì server nhớ 30 phút, các ngách sau bỏ qua H10 ngay
// (03/12/2026: mỗi ngách mất thêm ~2,5 phút chờ-thử-lại vô ích khi H10 đang chặn).
const BLOCKED_COOLDOWN_MS = 30 * 60_000;
let blockedUntil = 0;
let blockedReason = "";

/** Tra trực tiếp bằng cookie H10 lưu trên server (web app / route worker). */
export async function fetchH10SalesDirect(asins: string[]): Promise<Record<string, H10Sales>> {
  const config = await getHelium10Config();
  const cookie = buildHelium10CookieHeader(parseHelium10Cookies(config.cookies));
  if (!cookie) throw new H10UnavailableError("Server chưa có cookie Helium 10.");
  if (Date.now() < blockedUntil) {
    const minutes = Math.ceil((blockedUntil - Date.now()) / 60_000);
    throw new H10UnavailableError(`${blockedReason} — tạm bỏ qua H10 thêm ${minutes} phút`);
  }
  const result: Record<string, H10Sales> = {};
  let unavailable: string | null = null;
  let lastError = "";
  let rateLimitHits = 0;
  let pauseUntil = 0;
  await runWithConcurrency(asins, CONCURRENCY, async (asin) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (unavailable) return;
      const wait = pauseUntil - Date.now();
      if (wait > 0) await sleep(wait);
      const r = await fetchHelium10AsinMetrics(asin, cookie);
      if (r.status === "error") lastError = r.error ?? "lỗi không rõ";
      if (r.status === "unauthorized") {
        unavailable = r.error ?? r.status;
        return;
      }
      if (r.status === "rate_limited") {
        // Cả lô nghỉ 15 giây rồi thử lại; bị chặn quá 2 lần thì bỏ H10 cho lô này
        if (Date.now() >= pauseUntil) {
          rateLimitHits++;
          pauseUntil = Date.now() + RATE_LIMIT_PAUSE_MS;
        }
        if (rateLimitHits > MAX_RATE_LIMIT_HITS) {
          unavailable = r.error ?? r.status;
          return;
        }
        attempt--; // 429 không tính vào lượt thử lại
        continue;
      }
      if (r.status === "ok") {
        result[asin] = {
          sales: r.data?.sales ?? null,
          bsr: r.data?.bsr ?? null,
          brand: r.data?.brand ?? null,
          title: r.data?.title ?? null,
        };
        return;
      }
      // "error" thường là quá 8 giây — thử lại 1 lần
    }
  });
  if (unavailable && rateLimitHits > MAX_RATE_LIMIT_HITS) {
    blockedUntil = Date.now() + BLOCKED_COOLDOWN_MS;
    blockedReason = unavailable;
  }
  if (unavailable && Object.keys(result).length === 0) throw new H10UnavailableError(unavailable);
  // Không ASIN nào trả được (vd cookie lưu sai dạng → header hỏng) → báo rõ, không im lặng "bù được 0"
  if (Object.keys(result).length === 0 && lastError) throw new H10UnavailableError(lastError);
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
