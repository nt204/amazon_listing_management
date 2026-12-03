"use client";

import { useState, type ReactNode, type RefObject } from "react";
import { ArrowSquareOutIcon, XIcon } from "@phosphor-icons/react";
import { businessModelLabel } from "@/lib/niche-research/aggregate";
import type { NicheResearchRow } from "@/lib/niche-research/types";
import { decodeEntities, PRODUCT_COLUMNS, renderProductCell, type ProductColumnId } from "./product-columns";

// Các nhóm thông tin phụ, đọc theo hàng "nhãn — giá trị". Số bán hàng chính nằm ở dải KPI phía trên.
const SECTIONS: Array<{ title: string; ids: ProductColumnId[] }> = [
  { title: "Phân loại", ids: ["material", "design", "niche"] },
  { title: "Listing", ids: ["listing", "age", "variations", "badges"] },
  { title: "Seller", ids: ["seller", "fulfillment", "sellerCountry"] },
  { title: "Tìm kiếm", ids: ["seenAt", "sponsored", "reviewsDelta"] },
];
const LABEL: Partial<Record<ProductColumnId, string>> = {
  material: "Phôi",
  listing: "Tháng listing",
  age: "Lên kệ",
  seller: "Store",
  fulfillment: "Giao hàng",
  sellerCountry: "Quốc gia",
  seenAt: "Vị trí",
  sponsored: "Quảng cáo",
  reviewsDelta: "Review mới/tháng",
};
const num = new Intl.NumberFormat("en-US");
const fmt = (n: number | null | undefined) => (n == null || n < 0 ? "–" : num.format(Math.round(n)));
type KwSortKey = "keyword" | "organicRank" | "adRank" | "searchVolume" | "cpc";
// Rank: nhỏ là tốt nên bấm lần đầu xếp tăng dần; số lượng/giá: lớn trước
const KW_DEFAULT_ASC: Record<KwSortKey, boolean> = { keyword: true, organicRank: true, adRank: true, searchVolume: false, cpc: false };
const isEmpty = (node: ReactNode) => node == null || node === "" || node === "–";

export function AsinDetailsDialog({
  dialogRef,
  row,
  scannedAt,
  onClose,
  onImage,
}: {
  dialogRef: RefObject<HTMLDialogElement | null>;
  row: NicheResearchRow | null;
  scannedAt: string;
  onClose: () => void;
  onImage: (row: NicheResearchRow) => void;
}) {
  const asin = row?.hit.asin;
  const m = row?.metrics;
  const title = row ? decodeEntities(m?.title || row.hit.title || row.hit.asin) : "";
  const image = row?.hit.image || m?.image;
  const [kwSort, setKwSort] = useState<{ key: KwSortKey; asc: boolean }>({ key: "organicRank", asc: true });
  const keywords = [...(row?.keywords ?? [])].sort((a, b) => {
    if (kwSort.key === "keyword") return (kwSort.asc ? 1 : -1) * a.keyword.localeCompare(b.keyword);
    const va = a[kwSort.key];
    const vb = b[kwSort.key];
    // Ô trống luôn xuống cuối
    if (va == null && vb == null) return (b.searchVolume ?? 0) - (a.searchVolume ?? 0);
    if (va == null) return 1;
    if (vb == null) return -1;
    return kwSort.asc ? va - vb : vb - va;
  });
  const sortHeader = (key: KwSortKey, label: string, className: string) => {
    const active = kwSort.key === key;
    return (
      <th scope="col" aria-sort={active ? (kwSort.asc ? "ascending" : "descending") : undefined} className={`${className} font-medium`}>
        <button
          type="button"
          onClick={() => setKwSort((prev) => (prev.key === key ? { key, asc: !prev.asc } : { key, asc: KW_DEFAULT_ASC[key] }))}
          className="-mx-1 inline-flex items-center gap-1 rounded px-1 py-0.5 transition-colors duration-150 hover:bg-white/15"
        >
          {label}
          <span aria-hidden="true" className={`text-[10px] ${active ? "" : "opacity-40"}`}>{active ? (kwSort.asc ? "▲" : "▼") : "↕"}</span>
        </button>
      </th>
    );
  };
  const hasAdRank = keywords.some((k) => "adRank" in k);
  const cellContext = { scannedAt, model: row ? businessModelLabel(row) : "" };

  const kpis: Array<{ label: string; value: ReactNode; sub?: ReactNode; primary?: boolean }> = row
    ? [
        {
          label: "Sales/tháng",
          value: fmt(m?.monthlySales),
          sub: row.hit.boughtText?.replace(/ in past month/i, ""),
          primary: true,
        },
        { label: "Doanh thu", value: m?.monthlyRevenue != null ? `$${fmt(m.monthlyRevenue)}` : "–" },
        {
          label: "Tăng trưởng",
          value:
            m?.salesGrowth != null ? (
              <span className={m.salesGrowth >= 0 ? "text-emerald-700" : "text-rose-600"}>
                {m.salesGrowth > 0 ? "+" : ""}
                {fmt(m.salesGrowth)}%
              </span>
            ) : (
              "–"
            ),
        },
        { label: "Giá", value: m?.price != null ? `$${m.price.toFixed(2)}` : row.hit.priceText || "–" },
        { label: "BSR", value: m?.bsr != null ? `#${fmt(m.bsr)}` : "–", sub: m?.bsrCategory },
        {
          label: "Rating",
          value:
            m?.rating != null ? (
              <span className="inline-flex items-center gap-1">
                {m.rating.toFixed(1)}
                <span aria-hidden="true" className="text-amber-400">★</span>
              </span>
            ) : (
              "–"
            ),
          sub: m?.reviews != null ? `${fmt(m.reviews)} review` : undefined,
        },
      ]
    : [];

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="niche-asin-details-title"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) dialogRef.current?.close();
      }}
      className="m-auto max-h-[92dvh] w-[min(94vw,960px)] max-w-none overflow-y-auto overscroll-contain rounded-xl bg-[#F1F5F9] text-[#0F172A] shadow-xl backdrop:bg-slate-950/60"
    >
      <header className="sticky top-0 z-10 flex h-14 items-center gap-3 bg-[#2563EB] px-4 text-white sm:px-5">
        <h2 id="niche-asin-details-title" className="text-[15px]/[22px] font-semibold tabular-nums">
          {asin}
        </h2>
        {asin && (
          <a
            href={`https://www.amazon.com/dp/${asin}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-[32px] items-center gap-1.5 rounded-md px-2 text-[13px] font-medium text-[#DBEAFE] transition-colors duration-150 hover:bg-white/15 hover:text-white"
          >
            Amazon <ArrowSquareOutIcon aria-hidden="true" size={14} />
          </a>
        )}
        <button
          type="button"
          aria-label="Đóng"
          onClick={() => dialogRef.current?.close()}
          className="ml-auto flex size-9 items-center justify-center rounded-md text-white transition-colors duration-150 hover:bg-white/15"
        >
          <XIcon aria-hidden="true" size={18} />
        </button>
      </header>

      {row && (
        <div className="space-y-3 p-3 text-[14px]/[20px] sm:p-4">
          {/* Sản phẩm + KPI */}
          <section className="rounded-lg border border-slate-200 bg-white">
            <div className="flex items-start gap-4 p-4">
              {image ? (
                <button
                  type="button"
                  aria-label={`Phóng to ảnh ${asin}`}
                  aria-haspopup="dialog"
                  onClick={() => onImage(row)}
                  className="size-28 shrink-0 cursor-zoom-in overflow-hidden rounded-lg border border-slate-200 bg-white transition-colors duration-150 hover:border-[#2563EB] sm:size-36"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={image} alt="" className="size-full object-contain" />
                </button>
              ) : (
                <div className="size-28 shrink-0 rounded-lg bg-slate-100 sm:size-36" />
              )}
              <div className="min-w-0 flex-1">
                <p className="break-words text-[16px]/[24px] font-semibold">{title}</p>
                {(m?.brand || m?.sellerName) && (
                  <p className="mt-1 text-slate-600">{[m?.brand, m?.sellerName !== m?.brand ? m?.sellerName : ""].filter(Boolean).join(" · ")}</p>
                )}
              </div>
            </div>
            <dl className="grid grid-cols-2 border-t border-slate-200 sm:grid-cols-3 lg:grid-cols-6">
              {kpis.map(({ label, value, sub, primary }) => (
                <div key={label} className="min-w-0 border-b border-r border-slate-100 px-4 py-3 last:border-r-0 lg:border-b-0">
                  <dt className="text-[12px]/[16px] font-medium text-slate-500">{label}</dt>
                  <dd className={`mt-0.5 font-bold tabular-nums ${primary ? "text-[22px]/[28px] text-[#2563EB]" : "text-[17px]/[24px]"}`}>{value}</dd>
                  {sub && <dd className="truncate text-[12px]/[16px] text-slate-500">{sub}</dd>}
                </div>
              ))}
            </dl>
          </section>

          {/* Thông tin phụ: hàng nhãn — giá trị, ẩn ô trống */}
          <div className="grid gap-3 md:grid-cols-2">
            {SECTIONS.map(({ title: heading, ids }) => {
              const rows = ids
                .map((id) => ({ id, value: renderProductCell(id, row, cellContext) }))
                .filter(({ value }) => !isEmpty(value));
              if (!rows.length) return null;
              return (
                <section key={heading} className="rounded-lg border border-[#DBEAFE] bg-white">
                  <h3 className="rounded-t-lg bg-[#DBEAFE] px-4 py-2 text-[13px]/[18px] font-semibold text-[#1E40AF]">{heading}</h3>
                  <dl className="divide-y divide-slate-100">
                    {rows.map(({ id, value }) => (
                      <div key={id} className="grid grid-cols-[120px_1fr] gap-3 px-4 py-2">
                        <dt className="text-slate-500">{LABEL[id] ?? PRODUCT_COLUMNS.find((c) => c.id === id)?.label}</dt>
                        <dd className="min-w-0 break-words font-medium [&_.whitespace-nowrap]:whitespace-normal [&_span]:min-w-0">{value}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              );
            })}
          </div>

          {/* Keyword */}
          <section className="rounded-lg border border-[#DBEAFE] bg-white">
            <h3 className="sticky top-[calc(3.5rem+6px)] z-[6] flex h-9 items-center gap-2 rounded-t-lg bg-[#DBEAFE] px-4 text-[13px]/[18px] font-semibold text-[#1E40AF] shadow-[0_-6px_0_0_#F1F5F9]">
              Keyword <span className="font-medium tabular-nums text-[#2563EB]">{num.format(keywords.length)}</span>
            </h3>
            {keywords.length ? (
              <div role="region" aria-label="Bảng keyword">
                <table className="w-full text-left">
                  <thead className="sticky top-[calc(5.75rem+6px)] z-[5] bg-[#2563EB] text-[12px]/[16px] font-medium text-white">
                    <tr>
                      {sortHeader("keyword", "Keyword", "px-4 py-2")}
                      {sortHeader("organicRank", "Org Rank", "px-3 py-2 text-right")}
                      {hasAdRank && sortHeader("adRank", "SP Rank", "px-3 py-2 text-right")}
                      {sortHeader("searchVolume", "Search Volume", "px-3 py-2 text-right")}
                      {sortHeader("cpc", "CPC", "px-4 py-2 text-right")}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {keywords.map((k, index) => (
                      <tr key={`${k.keyword}-${index}`} className="hover:bg-[#F6F8FB]">
                        <td className="break-words px-4 py-2">{k.keyword}</td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums">{k.organicRank == null ? "–" : `#${num.format(k.organicRank)}`}</td>
                        {hasAdRank && (
                          <td className="px-3 py-2 text-right tabular-nums text-amber-700">{k.adRank == null ? <span className="text-slate-400">–</span> : `#${k.adRank}`}</td>
                        )}
                        <td className="px-3 py-2 text-right tabular-nums">{k.searchVolume == null ? "–" : num.format(k.searchVolume)}</td>
                        <td className="px-4 py-2 text-right tabular-nums">{k.cpc == null ? "–" : `$${k.cpc.toFixed(2)}`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="px-4 py-3 text-slate-500">Chưa có keyword.</p>
            )}
          </section>
        </div>
      )}
    </dialog>
  );
}
