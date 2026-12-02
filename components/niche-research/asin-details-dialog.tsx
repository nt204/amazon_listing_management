"use client";

import type { RefObject } from "react";
import { businessModelLabel } from "@/lib/niche-research/aggregate";
import type { NicheResearchRow } from "@/lib/niche-research/types";
import { decodeEntities, PRODUCT_COLUMNS, renderProductCell } from "./product-columns";

const FIELD_GROUPS = [
  { title: "Bán hàng", groups: ["Bán hàng"] },
  { title: "Phân loại và listing", groups: ["Phân loại", "Listing"] },
  { title: "Seller và vị trí tìm kiếm", groups: ["Seller", "Search"] },
];
const wholeNumber = new Intl.NumberFormat("en-US");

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
  const title = row ? decodeEntities(row.metrics?.title || row.hit.title || row.hit.asin) : "";
  const image = row?.hit.image || row?.metrics?.image;
  const keywords = [...(row?.keywords ?? [])].sort(
    (a, b) => (a.organicRank ?? Infinity) - (b.organicRank ?? Infinity) || (b.searchVolume ?? 0) - (a.searchVolume ?? 0),
  );
  const cellContext = { scannedAt, model: row ? businessModelLabel(row) : "" };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="niche-asin-details-title"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) dialogRef.current?.close();
      }}
      className="m-auto max-h-[92dvh] w-[min(94vw,880px)] max-w-none overflow-y-auto overscroll-contain rounded-2xl bg-white text-slate-900 shadow-xl backdrop:bg-slate-950/65"
    >
      <div>
        <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-slate-800 bg-slate-900 px-4 py-3 text-white sm:px-6">
          <h2 id="niche-asin-details-title" className="text-[19px]/[26px] font-bold text-white">
            Chi tiết ASIN{asin ? ` ${asin}` : ""}
          </h2>
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            className="min-h-[40px] shrink-0 rounded-lg border border-slate-600 bg-slate-800 px-3 text-[14px] font-semibold text-white hover:bg-slate-700"
          >
            Đóng
          </button>
        </header>
        {row && (
          <div className="space-y-5 p-4 text-[14px]/[20px] sm:p-6">
            <div className="flex items-start gap-4">
              {image && (
                <button
                  type="button"
                  aria-label={`Phóng to ảnh ${asin}`}
                  aria-haspopup="dialog"
                  onClick={() => onImage(row)}
                  className="size-24 shrink-0 cursor-zoom-in rounded-xl border border-slate-200 bg-white hover:border-indigo-500 sm:size-32"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={image} alt="" className="size-full rounded-xl object-contain" />
                </button>
              )}
              <div className="min-w-0 break-words">
                <p className="text-[16px]/[24px] font-bold">{title}</p>
                {row.metrics?.brand && <p className="mt-1 text-slate-600">{row.metrics.brand}</p>}
                <p className="mt-1 text-slate-600">
                  Ngày quét {renderProductCell("date", row, cellContext)}
                </p>
                <a
                  href={`https://www.amazon.com/dp/${asin}`}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 inline-flex min-h-[40px] items-center rounded-lg border border-indigo-200 bg-indigo-50 px-3 font-semibold text-indigo-800 hover:bg-indigo-100"
                >
                  Mở trên Amazon
                </a>
              </div>
            </div>
            {FIELD_GROUPS.map(({ title: heading, groups }) => (
              <section key={heading} className="overflow-hidden rounded-xl border border-slate-200">
                <h3 className="bg-slate-50 px-4 py-2.5 text-[15px] font-bold">{heading}</h3>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-3 p-4 sm:grid-cols-4">
                  {PRODUCT_COLUMNS.filter((column) => groups.includes(column.group)).map((column) => (
                    <div key={column.id} className="min-w-0 break-words">
                      <dt className="text-slate-600">{column.label}</dt>
                      <dd className="mt-1 font-semibold text-slate-900 [&_.whitespace-nowrap]:whitespace-normal [&_span]:min-w-0">
                        {renderProductCell(column.id, row, cellContext)}
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
            <section className="overflow-hidden rounded-xl border border-indigo-100">
              <h3 className="bg-indigo-50 px-4 py-2.5 text-[15px] font-bold text-indigo-950">
                Keyword rank ({wholeNumber.format(keywords.length)})
              </h3>
              {keywords.length ? (
                <div role="region" aria-label="Bảng keyword rank" tabIndex={0} className="overflow-x-auto thin-scrollbar">
                  <table className="w-full min-w-[360px] text-left">
                    <thead className="bg-slate-50 text-slate-700">
                      <tr>
                        <th scope="col" className="px-4 py-2">Keyword</th>
                        <th scope="col" className="px-3 py-2 text-right">Rank tự nhiên</th>
                        <th scope="col" className="px-3 py-2 text-right">Search volume</th>
                        <th scope="col" className="px-3 py-2 text-right">CPC</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {keywords.map((keyword, index) => (
                        <tr key={`${keyword.keyword}-${index}`}>
                          <td className="break-words px-4 py-2">{keyword.keyword}</td>
                          <td className="px-3 py-2 text-right font-semibold tabular-nums">{keyword.organicRank == null ? "–" : `#${wholeNumber.format(keyword.organicRank)}`}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{keyword.searchVolume == null ? "–" : wholeNumber.format(keyword.searchVolume)}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{keyword.cpc == null ? "–" : `$${keyword.cpc.toFixed(2)}`}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="px-4 py-3 text-slate-600">Lượt quét này chưa có dữ liệu keyword cho ASIN.</p>
              )}
            </section>
          </div>
        )}
      </div>
    </dialog>
  );
}
