// Theme theo mùa của giao diện: lịch áp dụng + bộ ảnh từng theme. Màu nhấn nằm ở app/globals.css ([data-ui-theme]).
// Thêm đợt lễ mới: thêm một dòng vào UI_THEME_SCHEDULE (và một bộ ảnh vào UI_THEME_ASSETS nếu là theme mới).

export const UI_THEMES = ["default", "christmas", "tet"] as const;
export type UiTheme = (typeof UI_THEMES)[number];

/** Ngày theo giờ Việt Nam, tính cả hai đầu. Ngoài các khoảng này là theme ngày thường. */
export const UI_THEME_SCHEDULE: readonly { theme: UiTheme; from: string; to: string }[] = [
  { theme: "christmas", from: "2026-12-01", to: "2027-01-01" },
  // Tết Đinh Mùi: mùng 1 = 06/02/2027, rằm tháng Giêng = 20/02/2027. Năm sau đổi ngày + ảnh con giáp (supportTop).
  { theme: "tet", from: "2027-01-16", to: "2027-02-21" },
];

export interface UiThemeImage {
  src: string;
  width: number;
  height: number;
  /** object-position khi ảnh bị cắt theo khung (mặc định theo class của component). */
  position?: string;
  /** Nhiều bản cùng cỡ, mỗi ngày hiện một bản (thay cho src). */
  byDay?: readonly string[];
}

export type UiThemeSlot =
  | "dashboardHeader"
  | "nicheHeader"
  | "nicheHeaderWide"
  | "chatHeader"
  | "sidebarHeader"
  | "logo"
  | "botIcon"
  | "sendButton"
  | "supportTop"
  | "supportBottom"
  | "calendarHeader"
  | "calendarSelected"
  | "calendarInRange"
  | "calendarPrev"
  | "calendarNext"
  | "calendarLeft"
  | "calendarRight"
  | "actionPill"
  | "searchAccent";

const image = (src: string, width: number, height: number): UiThemeImage => ({ src, width, height });

/** Dùng chung cho Noel và Tết: ô ngày hồng, nút chuyển tháng đỏ hồng. */
const RED_CALENDAR = {
  calendarInRange: image("/calendar-christmas/pink-date.webp", 112, 112),
  calendarPrev: image("/calendar-christmas/previous-month.webp", 71, 72),
  calendarNext: image("/calendar-christmas/next-month.webp", 71, 72),
};

/** Ô nào không có ảnh thì component tự vẽ bằng màu nhấn / icon thường. Logo thì theme nào cũng phải có. */
export const UI_THEME_ASSETS: Record<UiTheme, Partial<Record<UiThemeSlot, UiThemeImage>> & { logo: UiThemeImage }> = {
  default: {
    logo: image("/themes/default/logo.webp", 240, 90),
  },
  christmas: {
    ...RED_CALENDAR,
    dashboardHeader: image("/dashboard-christmas-header.webp?v=4", 2172, 724),
    nicheHeader: image("/niche-christmas-header.webp?v=6", 1672, 185),
    nicheHeaderWide: image("/niche-christmas-header-wide.webp", 2172, 230),
    chatHeader: image("/bot-header-christmas.webp", 960, 320),
    sidebarHeader: image("/sidebar-header-christmas.webp?v=2", 640, 280),
    logo: image("/nce-noel-transparent.webp?v=2", 240, 118),
    botIcon: image("/bot-christmas-icon.webp", 192, 192),
    sendButton: image("/bot-send-christmas.webp", 160, 160),
    supportTop: image("/support-santa-top.webp", 480, 186),
    supportBottom: image("/support-pines-bottom.webp", 480, 90),
    calendarHeader: image("/calendar-christmas/snow-header.webp", 960, 164),
    calendarSelected: image("/calendar-christmas/selected-date-santa.webp", 107, 112),
    calendarLeft: image("/calendar-christmas/christmas-gifts.webp", 279, 160),
    calendarRight: image("/calendar-christmas/snowy-trees.webp", 204, 160),
    actionPill: image("/ppc-action-pill-christmas.webp", 560, 150),
    searchAccent: image("/search-snow-accent.webp", 238, 120),
  },
  tet: {
    ...RED_CALENDAR,
    // Neo về bên trái để cảnh vật không chạy ra sau tiêu đề khi màn hình hẹp
    dashboardHeader: {
      ...image("/themes/tet/dashboard-header.webp", 2172, 724),
      position: "8% 0%",
      byDay: ["/themes/tet/dashboard-header.webp", "/themes/tet/dashboard-lan.webp", "/themes/tet/dashboard-thuyen.webp"],
    },
    // Neo giữa: màn càng rộng ảnh càng cắt đều trên dưới, Thần Tài không bị mất đầu
    nicheHeader: { ...image("/themes/tet/scenes/lan.webp", 1672, 185), position: "50% 50%" },
    nicheHeaderWide: image("/themes/tet/scenes/lan-wide.webp", 2172, 230),
    chatHeader: image("/themes/tet/chat-header.webp", 960, 320),
    sidebarHeader: image("/themes/tet/sidebar-header.webp", 640, 257),
    logo: image("/themes/tet/logo.webp", 240, 118),
    botIcon: image("/themes/tet/bot-icon.webp", 192, 192),
    sendButton: image("/themes/tet/send-button.webp", 160, 160),
    supportTop: image("/themes/tet/support-top.webp", 480, 186),
    supportBottom: image("/themes/tet/support-bottom.webp", 480, 97),
    calendarHeader: image("/themes/tet/calendar-header.webp", 1080, 80),
    calendarSelected: image("/themes/tet/calendar-selected.webp", 107, 112),
    calendarLeft: image("/themes/tet/calendar-left.webp", 279, 160),
    calendarRight: image("/themes/tet/calendar-right.webp", 204, 160),
    actionPill: image("/themes/tet/action-pill.webp", 560, 184),
    searchAccent: image("/themes/tet/search-accent.webp", 238, 120),
  },
};

/**
 * Cảnh trang trí thay đổi theo tab. Mỗi cảnh có 3 file trong public/themes/<theme>/scenes:
 * <cảnh>.webp (banner màn Ngách), <cảnh>-wide.webp (bản màn rộng), strip-<cảnh>.webp (thanh trên cùng).
 */
export const UI_THEME_SCENES: Partial<Record<UiTheme, readonly string[]>> = {
  tet: ["lan", "ongdo", "thuyen", "noibanh", "thieunhi", "dande", "chohoa", "thantai"],
};

/** Thứ tự tab như trên menu: hai tab cạnh nhau luôn khác cảnh. Tab chưa khai báo dùng cảnh đầu của ngày. */
const SCENE_TABS = [
  "listing", "mockups", "sellersprite",
  "niche/explore", "niche/newreleases", "niche/requests", "niche/stores", "niche/favorites", "niche/rnd", "niche/scanner",
  "ppc/overview", "ppc/portfolios", "ppc/campaigns", "ppc/targets", "ppc/search_terms", "ppc/skus", "ppc/st_campaigns",
  "ppc/st_optimization", "ppc/sale_kw", "ppc/new_camp", "ppc/recommendations", "ppc/manual_bid", "ppc/phoi", "ppc/rules",
  "accounting/dashboard", "accounting/inventory", "accounting/financials", "accounting/kqkd", "accounting/kpi",
  "accounting/stores", "accounting/import", "accounting/access",
  "shopify", "kanban", "settings",
];

/** Cảnh của một tab trong ngày; sang ngày mới cả bộ xoay đi một cảnh. shift: chọn cảnh khác cho chỗ thứ hai trên cùng tab. */
export function uiSceneFor(theme: UiTheme, tab: string, day: number, shift = 0): string | null {
  const scenes = UI_THEME_SCENES[theme];
  if (!scenes) return null;
  return scenes[(Math.max(0, SCENE_TABS.indexOf(tab)) + day + shift) % scenes.length];
}

export const uiSceneSrc = (theme: UiTheme, file: string) => `/themes/${theme}/scenes/${file}.webp`;

const VN_DATE = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit" });

export function uiThemeForDate(now: Date): UiTheme {
  const today = VN_DATE.format(now);
  return UI_THEME_SCHEDULE.find((s) => today >= s.from && today <= s.to)?.theme ?? "default";
}

/** Số thứ tự ngày theo giờ Việt Nam, để đổi cảnh mỗi ngày. */
export const uiDayNumber = (now: Date) => Math.floor(Date.parse(VN_DATE.format(now)) / 86_400_000);

export function parseUiTheme(value: string | null | undefined): UiTheme | null {
  return UI_THEMES.find((t) => t === value) ?? null;
}
