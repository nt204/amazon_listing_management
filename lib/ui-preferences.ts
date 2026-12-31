import "server-only";

import { getAppSetting, setAppSetting } from "@/lib/db";
import { mergeListingOptions, parseListingOptions, type ListingOptions } from "@/lib/listing-options";
import type { SalesChannel } from "@/lib/types";

export type ManualBidChannel = "FBA" | "FBM" | "OTHER";

/** Tùy chỉnh giao diện riêng của từng tài khoản (lưu trong app_settings). */
export interface UiPreferences {
  /** Sidebar nền tối có ảnh; mặc định tắt. */
  sidebarDark: boolean;
  /** Trang mở sẵn ở tab Manual Bid (store có bảng mã FBM); mặc định FBA. */
  manualBidChannel: ManualBidChannel;
  /** Bảng FBA / FBM theo ngày: nhóm cột Net Profit → Profit/item đang thu gọn; mặc định mở. */
  fbaDailyMetricsFolded: boolean;
  fbmDailyMetricsFolded: boolean;
  /** Vị trí nút trợ lý hướng dẫn (kéo thả): mép trái / phải, độ cao (0–1 theo chiều cao màn hình), thu vào mép.
   *  null = mặc định góc dưới phải. */
  guideFab: GuideFabPosition | null;
  /** Kênh chọn tay gần nhất ở màn Listing; null thì theo team kế toán (lib/listing-channel.ts). */
  listingChannel: SalesChannel | null;
  listingOptions: ListingOptions;
  /** Hộp thêm yêu cầu quét ngách: lần trước chọn FBM (mặc định Thường). */
  nicheScanFbm: boolean;
  /** Bộ lọc FBA/FBM ở Khám phá ngách; "" = mọi hình thức. */
  nicheFulfillment: "" | "fba" | "fbm";
  /** Trang chi tiết ngách: chỉ hiện sản phẩm có số bán (mặc định bật). */
  nicheWithSalesOnly: boolean;
  /** Trang chi tiết ngách: chỉ hiện hàng cá nhân hoá / FBM. */
  nichePersonalizedOnly: boolean;
}

export interface GuideFabPosition {
  side: "left" | "right";
  y: number;
  tucked: boolean;
}

export const DEFAULT_UI_PREFERENCES: UiPreferences = {
  sidebarDark: false,
  manualBidChannel: "FBA",
  fbaDailyMetricsFolded: false,
  fbmDailyMetricsFolded: false,
  guideFab: null,
  listingChannel: null,
  listingOptions: {},
  nicheScanFbm: false,
  nicheFulfillment: "",
  nicheWithSalesOnly: true,
  nichePersonalizedOnly: false,
};

function parseGuideFab(v: unknown): GuideFabPosition | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if ((o.side !== "left" && o.side !== "right") || typeof o.y !== "number" || !Number.isFinite(o.y)) return null;
  return { side: o.side, y: Math.min(1, Math.max(0, o.y)), tucked: o.tucked === true };
}

function uiPreferencesKey(teamId: string, userId: string) {
  return `ui_prefs:${teamId}:${userId}`;
}

export async function getUiPreferences(actor: { teamId: string; userId: string }): Promise<UiPreferences> {
  const saved = await getAppSetting<Partial<UiPreferences>>(uiPreferencesKey(actor.teamId, actor.userId));
  const channel = saved?.manualBidChannel;
  return {
    sidebarDark: typeof saved?.sidebarDark === "boolean" ? saved.sidebarDark : DEFAULT_UI_PREFERENCES.sidebarDark,
    manualBidChannel: channel === "FBA" || channel === "FBM" || channel === "OTHER"
      ? channel
      : DEFAULT_UI_PREFERENCES.manualBidChannel,
    fbaDailyMetricsFolded: saved?.fbaDailyMetricsFolded === true,
    fbmDailyMetricsFolded: saved?.fbmDailyMetricsFolded === true,
    guideFab: parseGuideFab(saved?.guideFab),
    listingChannel: saved?.listingChannel === "FBA" || saved?.listingChannel === "FBM" ? saved.listingChannel : null,
    listingOptions: parseListingOptions(saved?.listingOptions),
    nicheScanFbm: saved?.nicheScanFbm === true,
    nicheFulfillment: saved?.nicheFulfillment === "fba" || saved?.nicheFulfillment === "fbm" ? saved.nicheFulfillment : "",
    nicheWithSalesOnly: saved?.nicheWithSalesOnly !== false,
    nichePersonalizedOnly: saved?.nichePersonalizedOnly === true,
  };
}

export async function saveUiPreferences(
  actor: { teamId: string; userId: string },
  patch: Partial<UiPreferences>,
): Promise<UiPreferences> {
  const current = await getUiPreferences(actor);
  const next = {
    ...current,
    ...patch,
    listingOptions: mergeListingOptions(current.listingOptions, patch.listingOptions ?? {}),
  };
  await setAppSetting(uiPreferencesKey(actor.teamId, actor.userId), next as unknown as Record<string, unknown>);
  return next;
}
