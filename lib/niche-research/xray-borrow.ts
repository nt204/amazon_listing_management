// Niche "mượn" tạm tài khoản Helium 10 crawl lẻ (phiên "single" của PPC) để tra Xray khi tài khoản chính hết hạn mức.
// 10/12/2026: tài khoản chính hết 5000/5000; tài khoản crawl lẻ còn ~4.700 → cho Niche dùng tối đa 3.500 ASIN, phần còn
// lại để PPC. Hạn mức Xray trừ theo TỪNG ASIN (đo 10/12: 1 ASIN −1, 3 ASIN −3), nên đếm số ASIN tra mới (không tính
// ASIN lấy từ bộ nhớ Xray). Đủ hạn / hết lượt / hết phiên → tự trả về tài khoản chính.
// Bật / tắt: app_settings "niche_xray_borrow" = { active: true, account: "single", limit, minLeft, used: 0, startedAt } (tắt: active=false).
import "server-only";

import { getAppSetting, getDatabaseClient, setAppSetting } from "../db";
import { buildHelium10CookieHeader as buildMain, getHelium10Config, parseHelium10Cookies as parseMain } from "../helium10-service";

const KEY = "niche_xray_borrow";

export interface XrayBorrow {
  active: boolean;
  account: "single";
  /** Số ASIN tối đa Niche được tra bằng tài khoản mượn. */
  limit: number;
  /** Tài khoản còn ≤ từng này lượt thì thôi mượn (giữ phần cho PPC dù người khác cũng đang dùng tài khoản). */
  minLeft?: number | null;
  used: number;
  startedAt: string;
  lastLeft?: number | null;
  stoppedAt?: string | null;
  stopReason?: string | null;
}

export async function getXrayBorrow(): Promise<XrayBorrow | null> {
  const value = await getAppSetting<XrayBorrow>(KEY).catch(() => null);
  return value && typeof value.limit === "number" ? value : null;
}

export interface NicheXraySource {
  cookie: string;
  /** Còn được tra bao nhiêu ASIN mới (null = tài khoản chính/riêng, không giới hạn ở đây). */
  budget: number | null;
  borrowed: boolean;
  /** Tài khoản H10 riêng cho Xray Yêu cầu quét (`helium10_xray_config`). */
  dedicated: boolean;
}

/**
 * Cookie Xray cho Niche:
 * 1. Nếu `allowDedicated` (mặc định true) và có tài khoản Xray riêng (`helium10_xray_config`, chưa hết hạn) → dùng tài khoản riêng.
 * 2. Đang mượn và còn hạn → phiên crawl lẻ ("single").
 * 3. Không thì tài khoản chính ("bulk").
 */
export async function nicheXraySource(options?: { allowDedicated?: boolean }): Promise<NicheXraySource> {
  if (options?.allowDedicated !== false) {
    const { getHelium10PlaywrightConfig, buildHelium10CookieHeader, parseHelium10Cookies } = await import("../helium10-playwright");
    const xrayConfig = await getHelium10PlaywrightConfig("xray").catch(() => null);
    if (xrayConfig && xrayConfig.status !== "expired" && xrayConfig.cookies?.trim()) {
      const cookie = buildHelium10CookieHeader(parseHelium10Cookies(xrayConfig.cookies));
      if (cookie) return { cookie, budget: null, borrowed: false, dedicated: true };
    }
  }
  const borrow = await getXrayBorrow();
  const leftOk = borrow?.minLeft == null || borrow.lastLeft == null || borrow.lastLeft > borrow.minLeft;
  if (borrow?.active && borrow.used < borrow.limit && leftOk) {
    const { getHelium10PlaywrightConfig, buildHelium10CookieHeader, parseHelium10Cookies } = await import("../helium10-playwright");
    const config = await getHelium10PlaywrightConfig(borrow.account);
    const cookie = buildHelium10CookieHeader(parseHelium10Cookies(config.cookies));
    if (cookie) return { cookie, budget: borrow.limit - borrow.used, borrowed: true, dedicated: false };
  }
  const config = await getHelium10Config();
  return { cookie: buildMain(parseMain(config.cookies)), budget: null, borrowed: false, dedicated: false };
}

/** Cộng số ASIN vừa tra mới bằng tài khoản mượn (cộng nguyên tử trong DB); đủ hạn thì tự tắt. */
export async function noteXrayBorrowUse(asins: number, left: number | null): Promise<void> {
  if (asins <= 0) return;
  const sql = await getDatabaseClient();
  const [row] = await sql<{ used: number; limit: number; minLeft: number | null }[]>`
    UPDATE app_settings
    SET value = value || jsonb_build_object(
      'used', COALESCE((value->>'used')::int, 0) + ${asins}::int,
      'lastLeft', ${left}::int
    )
    WHERE key = ${KEY}
    RETURNING (value->>'used')::int AS used, (value->>'limit')::int AS "limit", (value->>'minLeft')::int AS "minLeft"
  `;
  if (row && row.used >= row.limit) await stopXrayBorrow(`Đã dùng đủ ${row.limit} ASIN`);
  else if (row?.minLeft != null && left != null && left <= row.minLeft) {
    await stopXrayBorrow(`Tài khoản chỉ còn ${left} lượt (giữ ≥ ${row.minLeft} cho PPC)`);
  }
}

export async function stopXrayBorrow(reason: string): Promise<void> {
  const borrow = await getXrayBorrow();
  if (!borrow?.active) return;
  await setAppSetting(KEY, { ...borrow, active: false, stoppedAt: new Date().toISOString(), stopReason: reason.slice(0, 200) } as unknown as Record<string, unknown>);
  console.warn(`[Xray] thôi mượn tài khoản crawl lẻ: ${reason}`);
}
