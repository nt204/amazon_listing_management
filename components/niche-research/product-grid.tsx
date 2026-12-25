"use client";

import { useSyncExternalStore } from "react";
import { HeartIcon, XIcon } from "@phosphor-icons/react";
import { rowListingDays } from "@/lib/niche-research/asin-age";
import { shownGrowth } from "@/lib/niche-research/sales-basis";
import { useFavoriteAsins } from "@/lib/niche-research/use-favorite-asins";
import type { NicheResearchRow } from "@/lib/niche-research/types";
import { decodeEntities, listingMonth, salesDisplay, type ProductColumnId } from "./product-columns";

// Chế độ "Lưới" của bảng ASIN trong một ngách: mỗi ASIN một thẻ ảnh lớn để R&D lướt design nhanh (học theo các tool
// nghiên cứu design kiểu Merch). Bấm thẻ mở popup Chi tiết ASIN (lướt tiếp bằng ‹ › / phím ← →).

/** Mốc "mới lên kệ" — cùng ngưỡng với chỉ số Mới nổi của ngách. */
export const NEW_LISTING_DAYS = 120;
const fmt = (n: number | null | undefined) => (n == null ? "–" : Math.round(n).toLocaleString("en-US"));
function formatScanDate(iso: string): { date: string; full: string } {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { date: iso, full: iso };
  return {
    date: d.toLocaleDateString("vi-VN", {
      day: "2-digit",
      month: "2-digit",
      year: "2-digit",
      timeZone: "Asia/Ho_Chi_Minh",
    }),
    full: d.toLocaleString("vi-VN", {
      dateStyle: "short",
      timeStyle: "short",
      timeZone: "Asia/Ho_Chi_Minh",
    }),
  };
}

/** Các cách sắp xếp nhanh trên thanh công cụ (dùng chung state sắp xếp với bảng). */
export const QUICK_SORTS: Array<{ id: ProductColumnId; asc: boolean; label: string; hint: string }> = [
  { id: "sales", asc: false, label: "Bán chạy", hint: "Sales/tháng cao nhất trước" },
  { id: "growth", asc: false, label: "Tăng mạnh", hint: "Sales Growth (tháng này so tháng trước) cao nhất trước" },
  { id: "age", asc: true, label: "Mới lên kệ", hint: "Listing mới nhất trước" },
  { id: "reviewsDelta", asc: false, label: "Review mới nhiều", hint: "Nhiều review mới trong tháng nhất trước" },
  { id: "rating", asc: false, label: "Đánh giá cao", hint: "Rating cao nhất trước" },
];

// --- Lưới / Bảng: nhớ theo trình duyệt ---
export type ProductView = "grid" | "table";
const VIEW_KEY = "niche-research:product-view";
const VIEW_EVENT = "niche-research-product-view";
function readView(): string {
  try {
    return window.localStorage.getItem(VIEW_KEY) ?? "";
  } catch {
    return "";
  }
}
function subscribeView(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(VIEW_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(VIEW_EVENT, cb);
  };
}
export function useProductView(): [ProductView, (view: ProductView) => void] {
  const stored = useSyncExternalStore(subscribeView, readView, () => "");
  const view: ProductView = stored === "table" ? "table" : "grid";
  const set = (next: ProductView) => {
    try {
      window.localStorage.setItem(VIEW_KEY, next);
    } catch {
      // trình duyệt chặn lưu → bỏ qua
    }
    window.dispatchEvent(new Event(VIEW_EVENT));
  };
  return [view, set];
}

export function ProductGrid({
  rows,
  scannedAt,
  onOpen,
  onRemove,
}: {
  rows: NicheResearchRow[];
  scannedAt: string;
  onOpen: (asin: string) => void;
  /** Nút X "Lạc đề": loại ASIN khỏi ngách (vào kho đã loại, hoàn tác được; AI học theo). */
  onRemove?: (row: NicheResearchRow) => void;
}) {
  const { favSet, toggleFavorite } = useFavoriteAsins();
  const scanInfo = scannedAt ? formatScanDate(scannedAt) : null;
  return (
    <ul className="grid grid-cols-2 gap-3 p-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
      {rows.map((row, index) => {
        const m = row.metrics;
        const image = m?.image || row.hit.image;
        const title = decodeEntities(m?.title || row.hit.title || row.hit.asin);
        const age = rowListingDays(row, scannedAt);
        const isNew = age.days != null && age.days <= NEW_LISTING_DAYS;
        const { value: growth } = shownGrowth(row);
        const sales = salesDisplay(row);
        const isFav = favSet.has(row.hit.asin);
        return (
          <li key={row.hit.asin} className="relative">
            <button
              type="button"
              data-tour={index === 0 ? "niche-first-asin" : undefined}
              aria-haspopup="dialog"
              onClick={() => onOpen(row.hit.asin)}
              title={title}
              className="group flex h-full w-full flex-col overflow-hidden rounded-xl border border-slate-200 bg-white text-left transition-colors duration-150 hover:border-[#2D8952]"
            >
              <div className="relative aspect-square w-full bg-white">
                {image ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={image} alt="" loading="lazy" className="size-full object-contain p-1" />
                ) : (
                  <div className="size-full bg-slate-100" />
                )}
                {m?.price != null && (
                  <span className="absolute bottom-1.5 left-1.5 rounded-md bg-slate-900/85 px-1.5 py-0.5 text-[13px] font-bold tabular-nums text-white">
                    ${m.price.toFixed(2)}
                  </span>
                )}
                {isNew && (
                  <span className="absolute bottom-1.5 right-1.5 rounded-md bg-emerald-600 px-1.5 py-0.5 text-[11px] font-bold text-white">
                    Mới
                  </span>
                )}
                {row.hit.sponsored && (
                  <span className="absolute left-1.5 top-1.5 rounded-md bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800">
                    QC
                  </span>
                )}
              </div>
              <div className="flex flex-1 flex-col gap-1 border-t border-slate-100 p-2.5 text-[13px]/[18px]">
                <div className="flex items-baseline justify-between gap-2">
                  <span
                    title={sales.floor ? row.hit.boughtText || "bought in past month" : undefined}
                    className="text-[16px]/[22px] font-bold tabular-nums text-[#236E41]"
                  >
                    {sales.value}
                    {sales.unit && <span className="ml-1 text-[11px] font-medium text-slate-500">{sales.unit}</span>}
                  </span>
                  {growth != null && (
                    <span
                      title="Sales Growth: tháng này so tháng trước"
                      className={`shrink-0 rounded px-1 text-[12px] font-semibold tabular-nums ${growth >= 0 ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}
                    >
                      {growth > 0 ? "+" : ""}
                      {fmt(growth)}%
                    </span>
                  )}
                </div>
                <p className="line-clamp-2 font-medium text-slate-900">{title}</p>
                {(m?.rating != null || scanInfo) && (
                  <div className="flex items-center justify-between gap-2 tabular-nums">
                    {m?.rating != null ? (
                      <p className="text-slate-600">
                        <span aria-hidden="true" className="text-amber-400">★</span> {m.rating.toFixed(1)} · {fmt(m.reviews)} review
                      </p>
                    ) : (
                      <span />
                    )}
                    {scanInfo && (
                      <span
                        title={`Thời gian quét: ${scanInfo.full}`}
                        className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-700"
                      >
                        Quét {scanInfo.date}
                      </span>
                    )}
                  </div>
                )}
                <p className={`mt-auto flex items-center justify-between gap-2 pt-1 text-[12px] text-slate-500 ${onRemove ? "pr-7" : ""}`}>
                  <span className="font-mono">{row.hit.asin}</span>
                  {age.days != null && (
                    <span title={`${fmt(age.days)} ngày${age.estimated ? " — ước tính từ mã ASIN" : ""}`}>
                      Lên kệ {age.estimated ? "≈ " : ""}
                      {listingMonth(age.days, scannedAt)}
                    </span>
                  )}
                </p>
              </div>
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void toggleFavorite(row);
              }}
              aria-pressed={isFav}
              aria-label={isFav ? "Bỏ yêu thích" : "Thêm vào yêu thích"}
              title={isFav ? "Bỏ yêu thích" : "Lưu vào Yêu thích"}
              className={`absolute right-1.5 top-1.5 flex size-8 items-center justify-center rounded-full shadow-xs ring-1 transition-colors ${
                isFav
                  ? "bg-rose-500 text-white ring-rose-500 hover:bg-rose-600"
                  : "bg-white/90 text-slate-500 ring-slate-200 hover:bg-rose-50 hover:text-rose-500"
              }`}
            >
              <HeartIcon size={16} weight={isFav ? "fill" : "bold"} />
            </button>
            {onRemove && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRemove(row);
                }}
                aria-label={`Loại ${row.hit.asin} khỏi ngách (lạc đề)`}
                title="Lạc đề — loại khỏi ngách (hoàn tác trong kho Đã loại)"
                className="absolute bottom-1.5 right-1.5 flex size-7 items-center justify-center rounded-md text-slate-400 transition-colors duration-150 hover:bg-rose-50 hover:text-rose-600"
              >
                <XIcon size={14} weight="bold" />
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
