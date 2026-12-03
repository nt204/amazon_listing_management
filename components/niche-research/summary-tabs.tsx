"use client";

// Tab "Keyword" và "Phôi" của màn kết quả nghiên cứu ngách: gom dữ liệu ASIN theo keyword / theo phôi
// (loại sản phẩm + chất liệu). Bấm một dòng → lọc tab Sản phẩm theo keyword / phôi đó.
import { useMemo, useState } from "react";
import type { BlankSummary, KeywordSummary } from "@/lib/niche-research/aggregate";
import { TrendBadge } from "./asin-keywords-dialog";
import { MATERIAL_LABELS } from "./product-columns";
import { ScrollableResultsTable } from "./scrollable-results-table";

const fmt = (n: number | null | undefined) => (n == null ? "–" : n.toLocaleString("en-US"));
const KEYWORD_PAGE = 100;

const KEYWORD_SORTS = {
  organic: { label: "Nhiều ASIN rank ≤ 20", value: (k: KeywordSummary) => [k.organicTop, k.searchVolume ?? 0] },
  ads: { label: "Nhiều ASIN chạy QC", value: (k: KeywordSummary) => [k.adCount, k.searchVolume ?? 0] },
  volume: { label: "Search volume", value: (k: KeywordSummary) => [k.searchVolume ?? -1, k.asinCount] },
  sales: { label: "Sales ASIN có", value: (k: KeywordSummary) => [k.sales, k.searchVolume ?? 0] },
} as const;
type KeywordSort = keyof typeof KEYWORD_SORTS;

export function blankLabel(productType: string, material: string) {
  return `${productType} · ${MATERIAL_LABELS[material] ?? material}`;
}

export function KeywordTable({
  summaries,
  onOpenKeyword,
  onOpenAsin,
}: {
  summaries: KeywordSummary[];
  onOpenKeyword: (keyword: string) => void;
  onOpenAsin: (asin: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [onlyShared, setOnlyShared] = useState(false);
  const [onlyAds, setOnlyAds] = useState(false);
  const [limit, setLimit] = useState(KEYWORD_PAGE);
  const [sortKey, setSortKey] = useState<KeywordSort>("organic");

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const value = KEYWORD_SORTS[sortKey].value;
    return summaries
      .filter(
        (k) =>
          (!q || k.keyword.toLowerCase().includes(q)) &&
          (!onlyShared || k.asinCount >= 2) &&
          (!onlyAds || k.adCount > 0),
      )
      .sort((a, b) => {
        const [a1, a2] = value(a);
        const [b1, b2] = value(b);
        return b1 - a1 || b2 - a2;
      });
  }, [summaries, query, onlyShared, onlyAds, sortKey]);

  if (summaries.length === 0) {
    return (
      <p className="py-8 text-center text-[14px]/[20px] text-slate-600">
        Lượt này chưa có keyword.
      </p>
    );
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 px-4 py-3 text-[14px]/[20px]">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          type="search"
          aria-label="Tìm keyword"
          placeholder="Tìm keyword"
          className="min-h-[40px] w-full sm:w-64 rounded-lg border border-slate-300 px-3 focus-visible:outline-2 focus-visible:outline-blue-500"
        />
        <select
          aria-label="Sắp xếp keyword"
          value={sortKey}
          onChange={(e) => setSortKey(e.target.value as KeywordSort)}
          className="min-h-[40px] max-w-full rounded-lg border border-slate-300 bg-white px-2.5 font-semibold focus-visible:outline-2 focus-visible:outline-blue-500"
        >
          {(Object.keys(KEYWORD_SORTS) as KeywordSort[]).map((key) => (
            <option key={key} value={key}>
              {KEYWORD_SORTS[key].label}
            </option>
          ))}
        </select>
        <label className="flex cursor-pointer items-center gap-2 font-semibold text-slate-700">
          <input type="checkbox" className="size-[16px] accent-blue-600" checked={onlyShared} onChange={(e) => setOnlyShared(e.target.checked)} />
          Nhiều đối thủ cùng có (≥ 2 ASIN)
        </label>
        <label className="flex cursor-pointer items-center gap-2 font-semibold text-slate-700">
          <input type="checkbox" className="size-[16px] accent-blue-600" checked={onlyAds} onChange={(e) => setOnlyAds(e.target.checked)} />
          Có đối thủ chạy QC
        </label>
        <span className="ml-auto text-slate-500">{shown.length.toLocaleString("en-US")} keyword</span>
      </div>
      <ScrollableResultsTable label="Bảng keyword">
        <table className="w-full min-w-[1500px] text-[14px]/[20px]">
          <thead className="bg-[#2563EB] text-left text-[12px]/[16px] font-medium tracking-[0.01em] text-white">
            <tr>
              <th className="px-4 py-2">Keyword</th>
              <th className="px-2.5 py-2 text-right" title="Lượt mua/tháng từ keyword">Keyword Sales</th>
              <th className="px-2.5 py-2 text-right">Search volume</th>
              <th className="px-2.5 py-2 text-right" title="% đổi search volume tháng gần nhất">Xu hướng</th>
              <th className="px-2.5 py-2 text-right">Giá thầu PPC</th>
              <th className="px-2.5 py-2 text-right" title="Số ASIN chạy QC trên keyword (toàn Amazon)">Sponsored ASINs</th>
              <th className="px-2.5 py-2 text-right" title="Số đơn cần trong 8 ngày để lên trang 1">CPR</th>
              <th className="px-2.5 py-2 text-right" title="Số ASIN (đã tra keyword) có keyword này">ASIN có</th>
              <th className="px-2.5 py-2 text-right" title="Số ASIN rank tự nhiên ≤ 20">Rank ≤ 20</th>
              <th className="px-2.5 py-2 text-right" title="Số ASIN đang chạy quảng cáo Sponsored trên keyword">Chạy QC</th>
              <th className="px-2.5 py-2">Rank tự nhiên tốt nhất</th>
              <th className="px-2.5 py-2">QC tốt nhất</th>
              <th className="px-2.5 py-2 text-right" title="Tổng sales/tháng của các ASIN có keyword này">Sales ASIN có</th>
              <th className="px-4 py-2">Ngách</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {shown.slice(0, limit).map((k) => (
              <tr key={k.keyword} className="even:bg-slate-50/60 hover:bg-blue-50/70">
                <td className="px-4 py-3">
                  <button
                    type="button"
                    onClick={() => onOpenKeyword(k.keyword)}
                    title="Xem các ASIN có keyword này"
                    className="text-left font-bold text-slate-900 hover:text-blue-700"
                  >
                    {k.keyword}
                  </button>
                </td>
                <td className="px-2.5 py-3 text-right tabular-nums">{fmt(k.purchases)}</td>
                <td className="px-2.5 py-3 text-right font-bold tabular-nums text-slate-900">{fmt(k.searchVolume)}</td>
                <td className="px-2.5 py-3 text-right tabular-nums">
                  <TrendBadge value={k.trend} />
                </td>
                <td className="whitespace-nowrap px-2.5 py-3 text-right tabular-nums">
                  {k.cpc != null ? `$${k.cpc.toFixed(2)}` : "–"}
                  {k.bidMin != null && k.bidMax != null && (
                    <span className="block text-[12px] text-slate-500">
                      ${k.bidMin.toFixed(2)} – ${k.bidMax.toFixed(2)}
                    </span>
                  )}
                </td>
                <td className="px-2.5 py-3 text-right tabular-nums">{fmt(k.sponsoredAsins)}</td>
                <td className="px-2.5 py-3 text-right tabular-nums">{fmt(k.spr)}</td>
                <td className="px-2.5 py-3 text-right tabular-nums">{k.asinCount}</td>
                <td className="px-2.5 py-3 text-right tabular-nums">{k.organicTop || "–"}</td>
                <td className="px-2.5 py-3 text-right tabular-nums">{k.adCount || "–"}</td>
                <td className="px-2.5 py-3">
                  {k.bestOrganic ? (
                    <>
                      <span className="font-bold text-slate-900">#{k.bestOrganic.rank}</span>{" "}
                      <button type="button" aria-haspopup="dialog" onClick={() => onOpenAsin(k.bestOrganic!.asin)} className="text-blue-700 hover:underline">
                        {k.bestOrganic.asin}
                      </button>
                    </>
                  ) : (
                    "–"
                  )}
                </td>
                <td className="px-2.5 py-3">
                  {k.bestAd ? (
                    <>
                      <span className="font-bold text-amber-700">QC #{k.bestAd.rank}</span>
                      {k.bestAd.page != null && <span className="text-slate-500"> trang {k.bestAd.page}</span>}{" "}
                      <button type="button" aria-haspopup="dialog" onClick={() => onOpenAsin(k.bestAd!.asin)} className="text-blue-700 hover:underline">
                        {k.bestAd.asin}
                      </button>
                    </>
                  ) : (
                    "–"
                  )}
                </td>
                <td className="px-2.5 py-3 text-right tabular-nums">{fmt(k.sales)}</td>
                <td className="max-w-[240px] px-4 py-3">{k.niches}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollableResultsTable>
      {shown.length === 0 && (
        <p className="px-4 py-8 text-center text-[14px]/[20px] text-slate-600">Không có keyword nào khớp bộ lọc.</p>
      )}
      {shown.length > limit && (
        <div className="border-t border-slate-100 px-4 py-3 text-center">
          <button
            type="button"
            onClick={() => setLimit((l) => l + KEYWORD_PAGE)}
            className="min-h-[40px] rounded-lg px-3 font-semibold text-blue-700 ring-1 ring-slate-200 hover:bg-blue-50"
          >
            Xem thêm {Math.min(KEYWORD_PAGE, shown.length - limit)} keyword
          </button>
        </div>
      )}
    </>
  );
}

type BlankSortKey = "count" | "sales" | "avgSales" | "winners" | "newWinners" | "avgPrice" | "podFba" | "podFbm";
const BLANK_COLUMNS: Array<{ key: BlankSortKey; label: string; title?: string }> = [
  { key: "count", label: "ASIN" },
  { key: "sales", label: "Sales/tháng" },
  { key: "avgSales", label: "TB/ASIN" },
  { key: "winners", label: "Bán tốt", title: "ASIN có sales ≥ 100/tháng" },
  { key: "newWinners", label: "Mới nổi", title: "Lên kệ ≤ 120 ngày, sales ≥ 50/tháng" },
  { key: "avgPrice", label: "Giá TB" },
  { key: "podFba", label: "FBA" },
  { key: "podFbm", label: "FBM" },
];

export function BlankTable({
  summaries,
  onOpenBlank,
  onOpenAsin,
}: {
  summaries: BlankSummary[];
  onOpenBlank: (productType: string, material: string) => void;
  onOpenAsin: (asin: string) => void;
}) {
  // Bấm tiêu đề cột để sắp xếp (lần đầu lớn → nhỏ, bấm lại đảo chiều)
  const [sort, setSort] = useState<{ key: BlankSortKey; asc: boolean }>({ key: "sales", asc: false });
  const rows = useMemo(
    () =>
      [...summaries].sort((x, y) => {
        const a = x[sort.key];
        const b = y[sort.key];
        if (a == null && b == null) return 0;
        if (a == null) return 1;
        if (b == null) return -1;
        return sort.asc ? a - b : b - a;
      }),
    [summaries, sort],
  );
  const totalSales = summaries.reduce((sum, b) => sum + b.sales, 0);
  // Cả lượt chung một loại sản phẩm (vd ornament) thì không lặp lại dưới từng phôi
  const mixedTypes = new Set(summaries.map((b) => b.productType)).size > 1;

  if (!summaries.length) {
    return <p className="px-4 py-8 text-center text-[14px]/[20px] text-slate-600">Không có phôi nào trong kết quả này.</p>;
  }

  return (
    <ScrollableResultsTable label="Bảng phôi" fitViewport={30}>
      <table className="w-full min-w-[1100px] text-[14px]/[20px] text-[#0F172A]">
        <thead className="bg-[#2563EB] text-left text-[13px]/[18px] font-semibold text-white">
          <tr>
            <th className="px-4 py-3">Phôi</th>
            {BLANK_COLUMNS.map(({ key, label, title }) => {
              const active = sort.key === key;
              return (
                <th key={key} title={title} aria-sort={active ? (sort.asc ? "ascending" : "descending") : undefined} className="whitespace-nowrap px-3 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => setSort((prev) => (prev.key === key ? { key, asc: !prev.asc } : { key, asc: false }))}
                    className={`-mx-1 inline-flex items-center gap-1 rounded px-1 py-0.5 font-semibold transition-colors duration-150 hover:bg-white/15 ${active ? "text-white" : "text-white/90"}`}
                  >
                    {label}
                    <span aria-hidden="true" className={`text-[10px] ${active ? "" : "opacity-40"}`}>{active ? (sort.asc ? "▲" : "▼") : "↕"}</span>
                  </button>
                </th>
              );
            })}
            <th className="px-3 py-3">Ngách bán nhiều</th>
            <th className="px-4 py-3">ASIN tốt nhất</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200/80">
          {rows.map((b) => {
            const share = totalSales ? b.sales / totalSales : 0;
            return (
              <tr key={`${b.productType}|${b.material}`} className="align-middle transition-colors duration-150 hover:bg-[#F6F8FB]">
                <td className="px-4 py-3">
                  <button
                    type="button"
                    onClick={() => onOpenBlank(b.productType, b.material)}
                    title="Xem các ASIN của phôi này"
                    className="group/blank text-left"
                  >
                    <span className="block text-[15px]/[20px] font-semibold group-hover/blank:text-[#2563EB] group-hover/blank:underline">
                      {MATERIAL_LABELS[b.material] ?? b.material}
                    </span>
                    {mixedTypes && <span className="block text-[13px] text-slate-500">{b.productType}</span>}
                  </button>
                </td>
                <td className="px-3 py-3 text-right tabular-nums">{b.count}</td>
                <td className="px-3 py-3 text-right">
                  {/* Số sales + thanh tỉ trọng so với tổng sales của lượt */}
                  <span className="block text-[17px]/[22px] font-bold tabular-nums">{fmt(b.sales)}</span>
                  <span className="mt-1 ml-auto flex w-24 items-center gap-1.5">
                    <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#DBEAFE]">
                      <span className="block h-full rounded-full bg-[#2563EB]" style={{ width: `${Math.max(2, share * 100)}%` }} />
                    </span>
                    <span className="w-8 text-right text-[12px] tabular-nums text-slate-500">{Math.round(share * 100)}%</span>
                  </span>
                </td>
                <td className="px-3 py-3 text-right tabular-nums">{fmt(b.avgSales)}</td>
                <td className="px-3 py-3 text-right tabular-nums">{b.winners || <span className="text-slate-400">0</span>}</td>
                <td className="px-3 py-3 text-right tabular-nums">
                  {b.newWinners ? <span className="font-semibold text-emerald-700">{b.newWinners}</span> : <span className="text-slate-400">0</span>}
                </td>
                <td className="px-3 py-3 text-right tabular-nums">{b.avgPrice != null ? `$${b.avgPrice}` : "–"}</td>
                <td className="px-3 py-3 text-right tabular-nums">{b.podFba || <span className="text-slate-400">0</span>}</td>
                <td className="px-3 py-3 text-right tabular-nums">{b.podFbm || <span className="text-slate-400">0</span>}</td>
                <td className="max-w-[240px] px-3 py-3 text-slate-700">{b.niches}</td>
                <td className="px-4 py-3">
                  <button
                    type="button"
                    aria-haspopup="dialog"
                    onClick={() => onOpenAsin(b.topAsin)}
                    title={b.topTitle}
                    className="group/top flex items-center gap-3 text-left"
                  >
                    {b.topImage ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={b.topImage} alt="" loading="lazy" className="size-14 shrink-0 rounded-md border border-slate-200 bg-white object-contain transition-colors duration-150 group-hover/top:border-[#2563EB]" />
                    ) : (
                      <span className="size-14 shrink-0 rounded-md bg-slate-100" />
                    )}
                    <span>
                      <span className="block text-[13px] font-semibold tabular-nums text-[#2563EB] group-hover/top:underline">{b.topAsin}</span>
                      <span className="block font-semibold tabular-nums">{fmt(b.topSales)}</span>
                    </span>
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </ScrollableResultsTable>
  );
}

/** Lọc đang bật từ tab Keyword / Phôi (không nằm trong ô Bộ lọc) — hiện thành nhãn có nút bỏ. */
export function ActiveFilterChips({ chips }: { chips: Array<{ label: string; onClear: () => void }> }) {
  if (chips.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-2 text-[14px]/[20px]">
      {chips.map((chip) => (
        <button
          key={chip.label}
          type="button"
          onClick={chip.onClear}
          title="Bỏ lọc này"
          className="inline-flex min-h-[28px] items-center gap-1.5 rounded-md bg-[#DBEAFE] px-2.5 text-[13px] font-semibold text-[#1D4ED8] transition-colors duration-150 hover:bg-[#BFDBFE]"
        >
          {chip.label}
          <span aria-hidden="true" className="text-[#2563EB]/70">✕</span>
        </button>
      ))}
    </div>
  );
}
