"use client";

import { useSyncExternalStore } from "react";
import { asinGrowth, isMultiVariant } from "@/lib/niche-research/sales-basis";
import type { NicheResearchRow } from "@/lib/niche-research/types";
import { decodeEntities, DESIGN_LABELS, GROUP_ONLY_HELP, listingMonth, MATERIAL_LABELS, salesDisplay, type ProductColumnId } from "./product-columns";

// Chế độ "Lưới" của bảng ASIN trong một ngách: mỗi ASIN một thẻ ảnh lớn để R&D lướt design nhanh (học theo các tool
// nghiên cứu design kiểu Merch). Bấm thẻ mở popup Chi tiết ASIN (lướt tiếp bằng ‹ › / phím ← →).

/** Mốc "mới lên kệ" — cùng ngưỡng với chỉ số Mới nổi của ngách. */
const NEW_LISTING_DAYS = 120;
const fmt = (n: number | null | undefined) => (n == null ? "–" : Math.round(n).toLocaleString("en-US"));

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
}: {
  rows: NicheResearchRow[];
  scannedAt: string;
  onOpen: (asin: string) => void;
}) {
  return (
    <ul className="grid grid-cols-2 gap-3 p-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
      {rows.map((row) => {
        const m = row.metrics;
        const c = row.classification;
        const image = m?.image || row.hit.image;
        const title = decodeEntities(m?.title || row.hit.title || row.hit.asin);
        const isNew = m?.availableDays != null && m.availableDays <= NEW_LISTING_DAYS;
        const design = DESIGN_LABELS[c?.designType ?? "unknown"];
        const material = MATERIAL_LABELS[c?.material ?? "unknown"];
        const growth = asinGrowth(row);
        const sales = salesDisplay(row);
        const pending = sales.basis === "parent_only" || sales.basis === "under_100";
        return (
          <li key={row.hit.asin}>
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={() => onOpen(row.hit.asin)}
              title={title}
              className="group flex h-full w-full flex-col overflow-hidden rounded-xl border border-slate-200 bg-white text-left transition-colors duration-150 hover:border-[#2563EB]"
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
                  <span className="absolute right-1.5 top-1.5 rounded-md bg-emerald-600 px-1.5 py-0.5 text-[11px] font-bold text-white">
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
                    title={sales.note ? `Sales/tháng của riêng ASIN — ${sales.note}${sales.parentNote ? ` (${sales.parentNote})` : ""}` : undefined}
                    className={`text-[16px]/[22px] font-bold tabular-nums ${pending ? "text-slate-400" : "text-[#1D4ED8]"}`}
                  >
                    {sales.value}
                    {!pending && sales.basis !== "none" && <span className="ml-0.5 text-[11px] font-medium text-slate-500">/tháng</span>}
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
                {m?.rating != null && (
                  <p className="tabular-nums text-slate-600">
                    <span aria-hidden="true" className="text-amber-400">★</span> {m.rating.toFixed(1)} · {fmt(m.reviews)} review
                    {isMultiVariant(row) && (
                      <span title={GROUP_ONLY_HELP} className="ml-1 text-[11px] text-slate-500">
                        (cả nhóm)
                      </span>
                    )}
                  </p>
                )}
                <p className="flex flex-wrap gap-1">
                  {material && <span className="rounded bg-slate-100 px-1.5 text-[12px] font-medium text-slate-700">{material}</span>}
                  {design && <span className="rounded bg-violet-50 px-1.5 text-[12px] font-semibold text-violet-700">{design}</span>}
                </p>
                <p className="mt-auto flex items-center justify-between gap-2 pt-1 text-[12px] text-slate-500">
                  <span className="font-mono">{row.hit.asin}</span>
                  {m?.availableDays != null && <span title={`${fmt(m.availableDays)} ngày`}>Lên kệ {listingMonth(m.availableDays, scannedAt)}</span>}
                </p>
              </div>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
