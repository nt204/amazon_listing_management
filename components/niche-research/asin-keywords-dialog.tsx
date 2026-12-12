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
  { key: "trend", label: "SV Trend", title: "% đổi search volume tháng gần nhất so với tháng trước" },
  { key: "cpc", label: "Suggested PPC Bid", title: "Giá thầu gợi ý (khoảng thấp – cao)" },
  { key: "sponsoredAsins", label: "Sponsored ASINs", title: "Số ASIN đang chạy QC trên keyword" },
  { key: "spr", label: "CPR (SPR)", title: "Số đơn cần trong 8 ngày để lên trang 1" },
  { key: "titleDensity", label: "Title Density", title: "Số sản phẩm trang 1 có keyword trong tiêu đề" },
  { key: "organicRank", label: "Org Rank", title: "Thứ hạng tự nhiên (organic)", asc: true },
  { key: "adRank", label: "SP Rank", title: "Thứ hạng quảng cáo Sponsored Products (P = trang)", asc: true },
];

type Range = { min: string; max: string };
type Filters = { include: string; exclude: string; words: Range } & Partial<Record<SortKey, Range>>;
const EMPTY_FILTERS: Filters = { include: "", exclude: "", words: { min: "", max: "" } };
/** Các cột lọc được theo khoảng min–max, giống bộ lọc Helium 10 Cerebro. */
const RANGE_FILTERS: Array<{ key: SortKey; label: string }> = [
  { key: "searchVolume", label: "Search Volume" },
  { key: "purchases", label: "Keyword Sales" },
  { key: "trend", label: "SV Trend (%)" },
  { key: "cpc", label: "Suggested PPC Bid ($)" },
  { key: "sponsoredAsins", label: "Sponsored ASINs" },
  { key: "spr", label: "CPR (SPR)" },
  { key: "titleDensity", label: "Title Density" },
  { key: "organicRank", label: "Org Rank" },
  { key: "adRank", label: "SP Rank" },
];

const num = (v: string) => (v.trim() === "" || Number.isNaN(Number(v)) ? null : Number(v));
function inRange(value: number | null, range: Range | undefined) {
  if (!range) return true;
  const min = num(range.min);
  const max = num(range.max);
  if (min == null && max == null) return true;
  if (value == null) return false;
  return (min == null || value >= min) && (max == null || value <= max);
}
const terms = (text: string) =>
  text
    .split(",")
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
function activeFilterCount(f: Filters) {
  let n = (f.include.trim() ? 1 : 0) + (f.exclude.trim() ? 1 : 0) + (f.words.min || f.words.max ? 1 : 0);
  for (const { key } of RANGE_FILTERS) if (f[key]?.min || f[key]?.max) n++;
  return n;
}

function RangeInputs({ label, value, onChange }: { label: string; value: Range | undefined; onChange: (r: Range) => void }) {
  const v = value ?? { min: "", max: "" };
  const cls =
    "h-8 w-full min-w-0 rounded-md border border-slate-300 px-2 text-right tabular-nums placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-blue-500";
  return (
    <div>
      <p className="mb-1 font-semibold text-slate-800">{label}</p>
      <div className="flex items-center gap-1.5">
        <input inputMode="decimal" aria-label={`${label} từ`} placeholder="Min" value={v.min} onChange={(e) => onChange({ ...v, min: e.target.value })} className={cls} />
        <span className="text-slate-400">–</span>
        <input inputMode="decimal" aria-label={`${label} đến`} placeholder="Max" value={v.max} onChange={(e) => onChange({ ...v, max: e.target.value })} className={cls} />
      </div>
    </div>
  );
}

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

export function AsinKeywordsDialog({
  row,
  onClose,
  adOnly = false,
}: {
  row: NicheResearchRow;
  onClose: () => void;
  /** Mở từ cột "Keyword QC": lọc sẵn keyword có SP Rank, xếp theo SP Rank tăng dần. */
  adOnly?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [sortKey, setSortKey] = useState<SortKey>(adOnly ? "adRank" : "searchVolume");
  const [asc, setAsc] = useState(adOnly);
  const [filters, setFilters] = useState<Filters>(adOnly ? { ...EMPTY_FILTERS, adRank: { min: "1", max: "" } } : EMPTY_FILTERS);
  const [showFilters, setShowFilters] = useState(false);
  const filterCount = activeFilterCount(filters);
  const adFilterOn = Boolean(filters.adRank?.min || filters.adRank?.max);
  const adCount = row.keywords.filter((k) => k.adRank != null).length;

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const keywords = useMemo(() => {
    const include = terms(filters.include);
    const exclude = terms(filters.exclude);
    const list = row.keywords.filter((k) => {
      const text = k.keyword.toLowerCase();
      if (include.length && !include.some((t) => text.includes(t))) return false;
      if (exclude.some((t) => text.includes(t))) return false;
      if (!inRange(text.split(/\s+/).filter(Boolean).length, filters.words)) return false;
      return RANGE_FILTERS.every(({ key }) => inRange(sortValue(k, key), filters[key]));
    });
    return [...list].sort((a, b) => {
      const va = sortValue(a, sortKey);
      const vb = sortValue(b, sortKey);
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      return asc ? va - vb : vb - va;
    });
  }, [row.keywords, sortKey, asc, filters]);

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
            <span className="ml-2 text-[14px] font-medium text-slate-500">
              {keywords.length !== row.keywords.length && `${keywords.length} / `}
              {row.keywords.length} keyword · nguồn {sourceLabel}
            </span>
          </h2>
          <button
            type="button"
            aria-expanded={showFilters}
            onClick={() => setShowFilters((v) => !v)}
            className={`min-h-[36px] rounded-lg border px-3 text-[14px] font-semibold ${
              filterCount ? "border-blue-300 bg-blue-50 text-blue-800" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
            }`}
          >
            Filter{filterCount ? ` (${filterCount})` : ""}
          </button>
          <button
            type="button"
            onClick={() => setFilters((f) => ({ ...f, organicRank: { min: "", max: "20" } }))}
            className="min-h-[36px] rounded-lg px-2 text-[14px] font-semibold text-blue-700 hover:bg-blue-50"
            title="Lọc nhanh: Org Rank ≤ 20"
          >
            Org Rank ≤ 20
          </button>
          <button
            type="button"
            aria-pressed={adFilterOn}
            onClick={() =>
              setFilters((f) => ({ ...f, adRank: adFilterOn ? { min: "", max: "" } : { min: "1", max: "" } }))
            }
            className={`min-h-[36px] rounded-lg border px-3 text-[14px] font-semibold transition-colors duration-150 ${
              adFilterOn ? "border-[#2D8952] bg-[#D1FAE5] text-[#236E41]" : "border-slate-300 bg-white text-slate-700 hover:border-slate-400"
            }`}
            title="Chỉ hiện keyword ASIN đang chạy quảng cáo (có SP Rank)"
          >
            Chỉ keyword QC{adCount ? ` (${adCount})` : ""}
          </button>
          <button
            type="button"
            onClick={() => dialog.current?.close()}
            className="ml-auto min-h-[40px] rounded-lg border border-slate-200 px-3 text-[14px] font-semibold hover:bg-slate-50"
          >
            Đóng
          </button>
        </div>
        {showFilters && (
          <div className="border-b border-slate-200 bg-slate-50/70 px-4 py-3 text-[13px]">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              <label className="col-span-2 sm:col-span-3 lg:col-span-2">
                <span className="mb-1 block font-semibold text-slate-800">Phrase contains</span>
                <input
                  value={filters.include}
                  onChange={(e) => setFilters((f) => ({ ...f, include: e.target.value }))}
                  placeholder="vd: fishing, bass (cách nhau dấu phẩy)"
                  className="h-8 w-full rounded-md border border-slate-300 px-2 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-blue-500"
                />
              </label>
              <label className="col-span-2 sm:col-span-3 lg:col-span-2">
                <span className="mb-1 block font-semibold text-slate-800">Exclude phrases</span>
                <input
                  value={filters.exclude}
                  onChange={(e) => setFilters((f) => ({ ...f, exclude: e.target.value }))}
                  placeholder="vd: gift, decor"
                  className="h-8 w-full rounded-md border border-slate-300 px-2 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-blue-500"
                />
              </label>
              <RangeInputs label="Word Count" value={filters.words} onChange={(words) => setFilters((f) => ({ ...f, words }))} />
              {RANGE_FILTERS.map(({ key, label }) => (
                <RangeInputs key={key} label={label} value={filters[key]} onChange={(range) => setFilters((f) => ({ ...f, [key]: range }))} />
              ))}
            </div>
            {filterCount > 0 && (
              <button
                type="button"
                onClick={() => setFilters(EMPTY_FILTERS)}
                className="mt-3 min-h-[32px] rounded-lg px-2 font-semibold text-slate-600 hover:bg-slate-100"
              >
                Xoá bộ lọc
              </button>
            )}
          </div>
        )}
        {!hasCerebroFields && (
          <p className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-[14px] text-amber-800">
            Lượt này chạy trước khi lưu đủ số liệu kiểu Cerebro (keyword sales, xu hướng, CPR…). Chạy lại keyword để có đủ.
          </p>
        )}
        <div className="overflow-auto">
          <table className="w-full min-w-[1100px] text-[14px]/[20px]">
            <thead className="sticky top-0 z-10 bg-[#2D8952] text-left font-semibold text-white">
              <tr>
                <th className="px-4 py-2.5">Keyword</th>
                {COLUMNS.map((column) => (
                  <th key={column.key} className="px-2.5 py-2.5 text-right" title={column.title}>
                    <button type="button" onClick={() => sortBy(column)} className="whitespace-nowrap hover:text-blue-200">
                      {column.label}
                      {sortKey === column.key ? (asc ? " ▲" : " ▼") : ""}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-950">
              {keywords.map((k) => (
                <tr key={k.keyword} className="even:bg-slate-50/60 hover:bg-blue-50/70">
                  <td className="px-4 py-2 font-semibold">
                    <a
                      href={`https://www.amazon.com/s?k=${encodeURIComponent(k.keyword)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="hover:text-blue-700 hover:underline"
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
                      <span className="text-slate-600"> ({money(k.bidMin)} – {money(k.bidMax)})</span>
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
                        {k.adRankPage != null && <span className="font-normal text-slate-600"> P{k.adRankPage}</span>}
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
