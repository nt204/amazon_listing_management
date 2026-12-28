"use client";

import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode } from "react";
import { parseUiTheme, uiSceneFor, uiSceneSrc, UI_THEME_ASSETS, type UiTheme, type UiThemeSlot } from "@/lib/ui-theme";

const UiThemeContext = createContext<UiTheme>("default");
const UiDayContext = createContext(0);
const UiTabContext = createContext("");

const PREVIEW_KEY = "nce-ui-theme-preview";

/**
 * Xem trước theme trên riêng tab này: mở link có ?theme=tet (hoặc christmas / default), giữ tới khi đóng tab.
 * ?theme=auto → bỏ xem trước, về đúng lịch.
 */
function readPreview(): UiTheme | null {
  try {
    const asked = new URLSearchParams(window.location.search).get("theme");
    if (asked === "auto") sessionStorage.removeItem(PREVIEW_KEY);
    else if (parseUiTheme(asked)) sessionStorage.setItem(PREVIEW_KEY, asked!);
    return parseUiTheme(sessionStorage.getItem(PREVIEW_KEY));
  } catch {
    return null;
  }
}

const subscribe = () => () => {};

export function UiThemeProvider({ theme, day, children }: { theme: UiTheme; day: number; children: ReactNode }) {
  const active = useSyncExternalStore(subscribe, () => readPreview() ?? theme, () => theme);
  useEffect(() => {
    document.documentElement.dataset.uiTheme = active;
  }, [active]);
  return (
    <UiDayContext.Provider value={day}>
      <UiThemeContext.Provider value={active}>{children}</UiThemeContext.Provider>
    </UiDayContext.Provider>
  );
}

/** Đặt tên tab cho phần bên trong để banner của nó chọn đúng cảnh (tên tab: SCENE_TABS trong lib/ui-theme.ts). */
export const UiTab = UiTabContext.Provider;

export const useUiTheme = () => useContext(UiThemeContext);

export const useUiThemeAssets = () => UI_THEME_ASSETS[useUiTheme()];

/** Ảnh trang trí của theme đang chạy; theme không có ảnh cho ô này thì không vẽ gì. */
export function ThemeImage({
  slot,
  className,
  alt = "",
  priority = false,
}: {
  slot: UiThemeSlot;
  className?: string;
  alt?: string;
  priority?: boolean;
}) {
  const asset = useUiThemeAssets()[slot];
  const day = useContext(UiDayContext);
  if (!asset) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={asset.byDay ? asset.byDay[day % asset.byDay.length] : asset.src}
      alt={alt}
      width={asset.width}
      height={asset.height}
      decoding="async"
      draggable={false}
      fetchPriority={priority ? "high" : undefined}
      style={asset.position ? { objectPosition: asset.position } : undefined}
      className={className}
    />
  );
}

/** Banner đầu trang của các màn Ngách (bản dài hơn cho màn hình rộng). */
export function NicheHeaderBanner() {
  const { nicheHeader, nicheHeaderWide } = useUiThemeAssets();
  const theme = useUiTheme();
  const scene = uiSceneFor(theme, useContext(UiTabContext), useContext(UiDayContext));
  if (!nicheHeader) return null;
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 top-0 z-0 h-[120px] overflow-hidden bg-gradient-to-b from-[var(--ui-banner)] from-70% to-slate-50 sm:h-[132px] min-[1500px]:h-[156px]"
    >
      <picture className="block h-full w-full">
        {nicheHeaderWide && <source media="(min-width: 1500px)" srcSet={scene ? uiSceneSrc(theme, `${scene}-wide`) : nicheHeaderWide.src} />}
        <img
          src={scene ? uiSceneSrc(theme, scene) : nicheHeader.src}
          alt=""
          width={nicheHeader.width}
          height={nicheHeader.height}
          decoding="async"
          fetchPriority="high"
          style={nicheHeader.position ? { objectPosition: nicheHeader.position } : undefined}
          className="h-full w-full object-cover object-bottom"
        />
      </picture>
      <div className="absolute inset-x-0 bottom-0 h-8 bg-gradient-to-b from-transparent to-slate-50" />
    </div>
  );
}

/** Cảnh nhỏ lấp khoảng trống giữa tiêu đề và cụm nút của thanh trên cùng; hết chỗ thì tự ẩn, không đè lên nút. */
export function ThemeStripDecor({ tab }: { tab: string }) {
  const theme = useUiTheme();
  // Lệch cảnh so với banner của cùng tab để không thấy hai lần một hình
  const scene = uiSceneFor(theme, tab, useContext(UiDayContext), 4);
  if (!scene) return null;
  return (
    <div aria-hidden="true" className="ui-strip-decor">
      <div style={{ backgroundImage: `url("${uiSceneSrc(theme, `strip-${scene}`)}")` }} />
    </div>
  );
}
