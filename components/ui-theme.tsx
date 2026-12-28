"use client";

import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode } from "react";
import { parseUiTheme, UI_THEME_ASSETS, type UiTheme, type UiThemeSlot } from "@/lib/ui-theme";

const UiThemeContext = createContext<UiTheme>("default");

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

export function UiThemeProvider({ theme, children }: { theme: UiTheme; children: ReactNode }) {
  const active = useSyncExternalStore(subscribe, () => readPreview() ?? theme, () => theme);
  useEffect(() => {
    document.documentElement.dataset.uiTheme = active;
  }, [active]);
  return <UiThemeContext.Provider value={active}>{children}</UiThemeContext.Provider>;
}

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
  if (!asset) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={asset.src}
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
  if (!nicheHeader) return null;
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 top-0 z-0 h-[120px] overflow-hidden bg-gradient-to-b from-[var(--ui-banner)] from-70% to-slate-50 sm:h-[132px] min-[1500px]:h-[156px]"
    >
      <picture className="block h-full w-full">
        {nicheHeaderWide && <source media="(min-width: 1500px)" srcSet={nicheHeaderWide.src} />}
        <img
          src={nicheHeader.src}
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
