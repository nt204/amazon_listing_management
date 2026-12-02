"use client";

// Bảng keyword của một ASIN, dạng giống Helium 10 Cerebro (số liệu từ SellerSprite reverse keyword):
// keyword sales, search volume + xu hướng, giá thầu PPC, số ASIN chạy QC, CPR (SPR), rank tự nhiên / QC.
import { useEffect, useMemo, useRef, useState } from "react";
import { searchVolumeTrend, type KeywordRank, type NicheResearchRow } from "@/lib/niche-research/types";

const fmt = (n: number | null | undefined) => (n == null ? "–" : n.toLocaleString("en-US"));
const money = (n: number | null | undefined) => (n == null ? "" : `$${n.toFixed(2)}`);

type SortKey =
  | "searchVolume"
  | "purchases"
  | "iqScore"
  | "trend"
  | "cpc"
  | "sponsoredAsins"
  | "spr"
  | "titleDensity"
  | "organicRank"
  | "adRank";

const COLUMNS: Array<{ key: SortKey; label: string; title?: string; asc?: boolean }> = [
  { key: "purchases", label: "Keyword Sales", title: "Lượt bán/tháng từ keyword" },
  { key: "iqScore", label: "Cerebro IQ", title: "Chỉ có với nguồn Helium 10" },
  { key: "searchVolume", label: "Search Volume" },
  { key: "trend", label: "Xu hướng SV", title: "% đổi search volume tháng gần nhất so với tháng trước" },
  { key: "cpc", label: "Giá thầu PPC", title: "Giá thầu gợi ý (khoảng thấp – cao)" },
  { key: "sponsoredAsins", label: "Sponsored ASINs", title: "Số ASIN đang chạy QC trên keyword" },
  { key: "spr", label: "CPR (SPR)", title: "Số đơn cần trong 8 ngày để lên trang 1" },
  { key: "titleDensity", label: "Title Density", title: "Số sản phẩm trang 1 có keyword trong tiêu đề" },
  { key: "organicRank", label: "Rank tự nhiên", asc: true },
  { key: "adRank", label: "Rank QC", asc: true },
];

function sortValue(k: KeywordRank, key: SortKey): number | null {
  if (key === "trend") return searchVolumeTrend(k);
  return (k[key] as number | null | undefined) ?? null;
}

export function TrendBadge({ value }: { value: number | null }) {
  if (value == null) return <span className="text-slate-400">–</span>;
  const up = value >= 0;
  return (
    <span className={`font-semibold ${up ? "text-emerald-700" : "text-rose-600"}`}>
      {up ? "↑" : "↓"} {Math.abs(value)}%
    </span>
  );
}

export function AsinKeywordsDialog({ row, onClose }: { row: NicheResearchRow; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [sortKey, setSortKey] = useState<SortKey>("searchVolume");
  const [asc, setAsc] = useState(false);
  const [onlyRanked, setOnlyRanked] = useState(false);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const keywords = useMemo(() => {
    const list = onlyRanked ? row.keywords.filter((k) => k.organicRank != null && k.organicRank <= 20) : row.keywords;
    return [...list].sort((a, b) => {
      const va = sortValue(a, sortKey);
      const vb = sortValue(b, sortKey);
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      return asc ? va - vb : vb - va;
    });
  }, [row.keywords, sortKey, asc, onlyRanked]);

  const hasCerebroFields = row.keywords.some((k) => "purchases" in k);
  const sourceLabel = row.keywords.some((k) => k.source === "helium10") ? "Helium 10 Cerebro" : "SellerSprite";

  function sortBy(column: (typeof COLUMNS)[number]) {
    if (column.key === sortKey) setAsc((v) => !v);
    else {
      setSortKey(column.key);
      setAsc(Boolean(column.asc));
    }
  }

  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) dialog.current?.close();
      }}
      aria-labelledby="asin-keywords-title"
      className="m-auto max-h-[92dvh] w-[min(96vw,1280px)] max-w-none overflow-hidden rounded-2xl bg-white text-slate-900 shadow-xl backdrop:bg-slate-950/65"
    >
      <div className="flex max-h-[92dvh] flex-col">
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 px-4 py-3">
          <h2 id="asin-keywords-title" className="text-[16px]/[24px] font-bold">
            Keyword của {row.hit.asin}
            <span className="ml-2 text-[14px] font-medium text-slate-500">{row.keywords.length} keyword · nguồn {sourceLabel}</span>
          </h2>
          <label className="flex cursor-pointer items-center gap-2 text-[14px] font-semibold text-slate-700">
            <input type="checkbox" className="size-[16px] accent-indigo-600" checked={onlyRanked} onChange={(e) => setOnlyRanked(e.target.checked)} />
            Chỉ rank tự nhiên ≤ 20
          </label>
          <button
            type="button"
            onClick={() => dialog.current?.close()}
            className="ml-auto min-h-[40px] rounded-lg border border-slate-200 px-3 text-[14px] font-semibold hover:bg-slate-50"
          >
            Đóng
          </button>
        </div>
        {!hasCerebroFields && (
          <p className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-[14px] text-amber-800">
            Lượt này chạy trước khi lưu đủ số liệu kiểu Cerebro (keyword sales, xu hướng, CPR…). Chạy lại keyword để có đủ.
          </p>
        )}
        <div className="overflow-auto">
          <table className="w-full min-w-[1100px] text-[14px]/[20px]">
            <thead className="sticky top-0 z-10 bg-indigo-50 text-left font-bold text-indigo-950">
              <tr>
                <th className="px-4 py-2.5">Keyword</th>
                {COLUMNS.map((column) => (
                  <th key={column.key} className="px-2.5 py-2.5 text-right" title={column.title}>
                    <button type="button" onClick={() => sortBy(column)} className="whitespace-nowrap hover:text-indigo-700">
                      {column.label}
                      {sortKey === column.key ? (asc ? " ▲" : " ▼") : ""}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {keywords.map((k) => (
                <tr key={k.keyword} className="even:bg-slate-50/60 hover:bg-indigo-50/70">
                  <td className="px-4 py-2 font-semibold">
                    <a
                      href={`https://www.amazon.com/s?k=${encodeURIComponent(k.keyword)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="hover:text-indigo-700 hover:underline"
                    >
                      {k.keyword}
                    </a>
                    {k.amazonChoice && (
                      <span className="ml-1.5 rounded bg-slate-800 px-1 py-0.5 text-[11px] font-bold text-white" title="ASIN đang giữ Amazon's Choice cho keyword này">
                        AC
                      </span>
                    )}
                  </td>
                  <td className="px-2.5 py-2 text-right tabular-nums">{fmt(k.purchases)}</td>
                  <td className="px-2.5 py-2 text-right tabular-nums">{k.iqScore != null ? fmt(Math.round(k.iqScore)) : "–"}</td>
                  <td className="px-2.5 py-2 text-right font-bold tabular-nums">{fmt(k.searchVolume)}</td>
                  <td className="px-2.5 py-2 text-right tabular-nums">
                    <TrendBadge value={searchVolumeTrend(k)} />
                  </td>
                  <td className="whitespace-nowrap px-2.5 py-2 text-right tabular-nums">
                    {k.cpc != null ? money(k.cpc) : "–"}
                    {k.bidMin != null && k.bidMax != null && (
                      <span className="text-slate-500"> ({money(k.bidMin)} – {money(k.bidMax)})</span>
                    )}
                  </td>
                  <td className="px-2.5 py-2 text-right tabular-nums">{fmt(k.sponsoredAsins)}</td>
                  <td className="px-2.5 py-2 text-right tabular-nums">{fmt(k.spr)}</td>
                  <td className="px-2.5 py-2 text-right tabular-nums">{fmt(k.titleDensity)}</td>
                  <td className="px-2.5 py-2 text-right tabular-nums" title={k.organicRankAt ? `Ghi nhận ${k.organicRankAt.slice(0, 10)}` : undefined}>
                    {k.organicRank != null ? <span className="font-bold">#{k.organicRank}</span> : "–"}
                  </td>
                  <td className="px-2.5 py-2 text-right tabular-nums" title={k.adRankAt ? `Ghi nhận ${k.adRankAt.slice(0, 10)}` : undefined}>
                    {k.adRank != null ? (
                      <span className="font-bold text-amber-700">
                        #{k.adRank}
                        {k.adRankPage != null && <span className="font-normal text-slate-500"> tr.{k.adRankPage}</span>}
                      </span>
                    ) : (
                      "–"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </dialog>
  );
}
