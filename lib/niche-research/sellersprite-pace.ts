// Nhịp gọi SellerSprite chung cho MỌI luồng quét (và web) — cả tài khoản chỉ được gọi đều đặn, không dồn.
// 08–10/12/2026: 4 luồng quét cùng 1 tài khoản, phần keyword ngược gọi liền không nghỉ → ~2.600 lượt/giờ, sau vài giờ
// SellerSprite chặn "ERR_ROBOT_CHECK too many requests" (09/12 từ 18h24 tới nửa đêm, 10/12 từ 5h49 tới quá trưa).
// Mỗi lượt gọi xin một suất ở server (bảng sellersprite_pace): suất sau cách suất trước ≥ khoảng nghỉ (cài đặt máy quét,
// cộng ngẫu nhiên tới 30%) → nhiều luồng thì xếp hàng, tổng nhịp không đổi. Máy quét không có DB: xin qua
// /api/niche-research/worker ("ss-pace"). Không xin được suất (server cũ / mất mạng) → tự nghỉ đủ khoảng mặc định.

/** Khoảng nghỉ mặc định giữa 2 lượt gọi (giây) — ~1.200 lượt/giờ, chưa tới nửa mức đã bị chặn. */
export const SS_DEFAULT_INTERVAL_SEC = 3;

/** Trả số ms phải chờ trước khi được gọi `calls` lượt. */
export type SellerSpritePacer = (calls: number) => Promise<number>;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Server: giữ suất thẳng trong DB. */
export const dbSellerSpritePacer: SellerSpritePacer = async (calls) => {
  const { getDatabaseClient } = await import("../db");
  const { getScannerSettings } = await import("./scanner-settings");
  const sql = await getDatabaseClient();
  const settings = await getScannerSettings().catch(() => null);
  const base = settings?.ssIntervalSec ?? SS_DEFAULT_INTERVAL_SEC;
  if (base <= 0) return 0;
  const seconds = base * Math.max(1, calls) * (1 + Math.random() * 0.3);
  const [row] = await sql<{ wait_ms: number }[]>`
    INSERT INTO sellersprite_pace AS p (id, next_at, hour_start, hour_calls)
    VALUES (1, NOW() + make_interval(secs => ${seconds}), date_trunc('hour', NOW()), ${calls})
    ON CONFLICT (id) DO UPDATE SET
      next_at = GREATEST(p.next_at, NOW()) + make_interval(secs => ${seconds}),
      prev_hour_calls = CASE WHEN p.hour_start = date_trunc('hour', NOW()) THEN p.prev_hour_calls
                             WHEN p.hour_start = date_trunc('hour', NOW()) - INTERVAL '1 hour' THEN p.hour_calls
                             ELSE 0 END,
      hour_calls = CASE WHEN p.hour_start = date_trunc('hour', NOW()) THEN p.hour_calls + ${calls} ELSE ${calls} END,
      hour_start = date_trunc('hour', NOW())
    RETURNING GREATEST(0, EXTRACT(EPOCH FROM (p.next_at - make_interval(secs => ${seconds}) - NOW())) * 1000)::float8 AS wait_ms
  `;
  return Number(row?.wait_ms ?? 0);
};

/** Số lượt gọi SellerSprite giờ này / giờ trước (bảng Quản lý quét). */
export async function sellerSpriteCallsByHour(): Promise<{ thisHour: number; lastHour: number }> {
  const { getDatabaseClient } = await import("../db");
  const sql = await getDatabaseClient();
  const [row] = await sql<{ this_hour: number; last_hour: number }[]>`
    SELECT CASE WHEN hour_start = date_trunc('hour', NOW()) THEN hour_calls ELSE 0 END AS this_hour,
           CASE WHEN hour_start = date_trunc('hour', NOW()) THEN prev_hour_calls
                WHEN hour_start = date_trunc('hour', NOW()) - INTERVAL '1 hour' THEN hour_calls ELSE 0 END AS last_hour
    FROM sellersprite_pace WHERE id = 1
  `;
  return { thisHour: row?.this_hour ?? 0, lastHour: row?.last_hour ?? 0 };
}

let pacer: SellerSpritePacer = dbSellerSpritePacer;

/** Máy quét: xin suất qua server. Test: () => 0. */
export function setSellerSpritePacer(next: SellerSpritePacer) {
  pacer = next;
}

/** Gọi ngay trước mỗi request SellerSprite. */
export async function paceSellerSprite(calls = 1): Promise<void> {
  let wait: number;
  try {
    wait = await pacer(calls);
  } catch {
    wait = SS_DEFAULT_INTERVAL_SEC * 1000 * calls;
  }
  if (wait > 0) await sleep(Math.min(wait, 15 * 60_000));
}
