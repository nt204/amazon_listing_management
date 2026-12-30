// Cài đặt máy quét ngách chỉnh trên web (trang "Cài đặt"), lưu ở app_settings. Server áp dụng lúc giao việc (claim)
// nên đổi xong có hiệu lực từ lượt tới, không cần cài lại máy quét.
import "server-only";

import { getAppSetting, setAppSetting } from "../db";
import { SS_DEFAULT_INTERVAL_SEC } from "./sellersprite-pace";
import { WATCH_DAILY_LIMIT, WATCH_RUN_OPTIONS } from "./watch";

const KEY = "niche_scanner_settings";

export interface ScannerSettings {
  /** Tạm dừng cả máy quét (không giao ngách mới). */
  paused: boolean;
  /** Lúc bấm "Chạy lại" gần nhất (ISO) — máy quét thấy mốc này mới hơn lúc nó tự nghỉ (lỗi / bị chặn) thì bỏ giờ nghỉ. */
  resumedAt: string;
  /** Số ngách tối đa mỗi ngày (giờ VN). */
  dailyLimit: number;
  /**
   * Số ngách tối đa mỗi giờ, cộng mọi luồng (0 = không giới hạn). Các luồng dùng chung 1 tài khoản SellerSprite: 08–09/12/2026
   * chạy 4 luồng (40–50 ngách/giờ) thì SellerSprite chặn "too many requests" từng đợt 2–6 giờ.
   */
  hourlyLimit: number;
  /** Khoảng nghỉ tối thiểu giữa 2 lượt gọi SellerSprite, cộng mọi luồng (giây; 0 = không nghỉ) — sellersprite-pace.ts. */
  ssIntervalSec: number;
  /** Khung giờ nhận ngách mới (giờ VN, 0–23). startHour = endHour → cả ngày. Qua nửa đêm được (vd 22 → 7). */
  startHour: number;
  endHour: number;
  /** Ngân sách AI mỗi ngày (USD). 0 = không giới hạn. */
  aiDailyBudgetUsd: number;
  /**
   * Số luồng tối đa quét New Releases cùng lúc (New Releases đi trước ngách và yêu cầu người dùng).
   * 0 = không quét New Releases.
   */
  nrMaxLanes: number;
  /** Số trang search "liên quan" và "mới nhất" mỗi ngách. */
  relevancePages: number;
  newestPages: number;
  /** Số trang search "liên quan" và "mới nhất" cho yêu cầu cá nhân (Ngách của tôi), áp dụng ngay cả khi đang chờ. */
  requestRelevancePages: number;
  requestNewestPages: number;
  /** Bộ lọc giữ ASIN. */
  minRevenue: number;
  /** Giữ cả hàng POD chưa có số bán (không nhãn "bought", SellerSprite không có số) — hiện "–", không cộng vào tổng bán. */
  keepNoSales: boolean;
  /** Không có nhãn "bought" và không có số bán thì phải có từ chừng này đánh giá mới giữ (0 = không lọc). */
  minReviewsNoBought: number;
  minPrice: number;
  podOnly: boolean;
  requireDesign: boolean;
}

export const DEFAULT_SCANNER_SETTINGS: ScannerSettings = {
  paused: false,
  resumedAt: "",
  dailyLimit: WATCH_DAILY_LIMIT,
  hourlyLimit: 30,
  ssIntervalSec: SS_DEFAULT_INTERVAL_SEC,
  startHour: 0,
  endHour: 0,
  aiDailyBudgetUsd: 0,
  nrMaxLanes: 4,
  relevancePages: WATCH_RUN_OPTIONS.pagesBySort.relevance ?? 5,
  newestPages: WATCH_RUN_OPTIONS.pagesBySort.newest ?? 1,
  requestRelevancePages: 7,
  requestNewestPages: 1,
  minRevenue: WATCH_RUN_OPTIONS.filters.minRevenue ?? 5,
  keepNoSales: true,
  minReviewsNoBought: 5,
  minPrice: WATCH_RUN_OPTIONS.filters.minPrice,
  podOnly: WATCH_RUN_OPTIONS.filters.podOnly,
  requireDesign: WATCH_RUN_OPTIONS.filters.requireDesign,
};

const clampInt = (value: unknown, min: number, max: number, fallback: number) => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const clampNum = (value: unknown, min: number, max: number, fallback: number) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

/** Chuẩn hoá giá trị (từ DB hoặc người dùng gửi lên): thiếu / sai thì lấy mặc định. */
export function normalizeScannerSettings(raw: unknown, base: ScannerSettings = DEFAULT_SCANNER_SETTINGS): ScannerSettings {
  const v = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof ScannerSettings, unknown>>;
  const bool = (value: unknown, fallback: boolean) => (typeof value === "boolean" ? value : fallback);
  return {
    paused: bool(v.paused, base.paused),
    resumedAt: typeof v.resumedAt === "string" && !Number.isNaN(Date.parse(v.resumedAt)) ? v.resumedAt : base.resumedAt,
    dailyLimit: clampInt(v.dailyLimit, 0, 2000, base.dailyLimit),
    hourlyLimit: clampInt(v.hourlyLimit, 0, 500, base.hourlyLimit),
    ssIntervalSec: clampNum(v.ssIntervalSec, 0, 60, base.ssIntervalSec),
    startHour: clampInt(v.startHour, 0, 23, base.startHour),
    endHour: clampInt(v.endHour, 0, 23, base.endHour),
    aiDailyBudgetUsd: clampNum(v.aiDailyBudgetUsd, 0, 1000, base.aiDailyBudgetUsd),
    nrMaxLanes: clampInt(v.nrMaxLanes, 0, 8, base.nrMaxLanes),
    relevancePages: clampInt(v.relevancePages, 1, 10, base.relevancePages),
    newestPages: clampInt(v.newestPages, 0, 5, base.newestPages),
    requestRelevancePages: clampInt(v.requestRelevancePages, 1, 10, base.requestRelevancePages),
    requestNewestPages: clampInt(v.requestNewestPages, 0, 5, base.requestNewestPages),
    minRevenue: clampNum(v.minRevenue, 0, 100_000, base.minRevenue),
    keepNoSales: bool(v.keepNoSales, base.keepNoSales),
    minReviewsNoBought: clampInt(v.minReviewsNoBought, 0, 1000, base.minReviewsNoBought),
    minPrice: clampNum(v.minPrice, 0, 1000, base.minPrice),
    podOnly: bool(v.podOnly, base.podOnly),
    requireDesign: bool(v.requireDesign, base.requireDesign),
  };
}

export async function getScannerSettings(): Promise<ScannerSettings> {
  const raw = await getAppSetting(KEY).catch(() => null);
  return normalizeScannerSettings(raw);
}

export async function saveScannerSettings(patch: unknown): Promise<ScannerSettings> {
  const current = await getScannerSettings();
  const next = normalizeScannerSettings(patch, current);
  // Mốc "Chạy lại" chỉ server đặt (không nhận từ người gửi lên)
  next.resumedAt = current.paused && !next.paused ? new Date().toISOString() : current.resumedAt;
  await setAppSetting(KEY, next as unknown as Record<string, unknown>);
  return next;
}

/** Tuỳ chọn lượt quét tự động theo cài đặt (thay WATCH_RUN_OPTIONS cố định). */
export function runOptionsFromSettings(s: ScannerSettings): typeof WATCH_RUN_OPTIONS {
  const sorts: typeof WATCH_RUN_OPTIONS.sorts = s.newestPages > 0 ? ["relevance", "newest"] : ["relevance"];
  return {
    ...WATCH_RUN_OPTIONS,
    maxPages: s.relevancePages,
    sorts,
    pagesBySort: { relevance: s.relevancePages, ...(s.newestPages > 0 ? { newest: s.newestPages } : {}) },
    filters: {
      minPrice: s.minPrice,
      podOnly: s.podOnly,
      requireDesign: s.requireDesign,
      minRevenue: s.minRevenue,
      ...(s.keepNoSales ? { allowNoSales: true } : {}),
      ...(s.minReviewsNoBought > 0 ? { minReviewsNoBought: s.minReviewsNoBought } : {}),
    },
  };
}

export function vnHour(now: Date = new Date()) {
  return Number(now.toLocaleString("en-US", { timeZone: "Asia/Ho_Chi_Minh", hour: "numeric", hour12: false })) % 24;
}

/** Giờ hiện tại có nằm trong khung nhận ngách không (start = end → cả ngày). */
export function withinScanHours(s: Pick<ScannerSettings, "startHour" | "endHour">, hour = vnHour()) {
  if (s.startHour === s.endHour) return true;
  return s.startHour < s.endHour ? hour >= s.startHour && hour < s.endHour : hour >= s.startHour || hour < s.endHour;
}
