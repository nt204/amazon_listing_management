"use client";

import { useEffect, useState, type ReactNode, type RefObject } from "react";
import { ArrowClockwiseIcon, ArrowSquareOutIcon, ClockCounterClockwiseIcon, XIcon } from "@phosphor-icons/react";
import type { AsinRecord } from "@/lib/niche-research/asin-refresh";
import { businessModelLabel } from "@/lib/niche-research/aggregate";
import type { NicheResearchRow } from "@/lib/niche-research/types";
import { AsinHistoryChart } from "./asin-history-chart";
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
const when = (iso: string) =>
  new Date(iso).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Ho_Chi_Minh" });

/** Thay đổi so với bản ghi trước: "▲ 18%" (xanh = tốt). lowerIsBetter cho BSR. */
function Delta({ now, before, lowerIsBetter = false, absolute = false }: { now?: number | null; before?: number | null; lowerIsBetter?: boolean; absolute?: boolean }) {
  if (now == null || before == null || now === before) return null;
  const up = now > before;
  const good = lowerIsBetter ? !up : up;
  const text = absolute || before === 0 ? `${up ? "+" : ""}${Math.round((now - before) * 10) / 10}` : `${Math.abs(Math.round(((now - before) / before) * 100))}%`;
  return (
    <span className={`text-[12px]/[16px] font-semibold tabular-nums ${good ? "text-emerald-700" : "text-rose-600"}`}>
      {up ? "▲" : "▼"} {text}
    </span>
  );
}

export function AsinDetailsDialog({
  dialogRef,
  row: currentRow,
  runId,
  scannedAt,
  onClose,
  onImage,
  onRowUpdated,
}: {
  dialogRef: RefObject<HTMLDialogElement | null>;
  row: NicheResearchRow | null;
  /** Lượt đang xem — crawl lại ghi đè dòng của ASIN trong lượt này. */
  runId?: string;
  scannedAt: string;
  onClose: () => void;
  onImage: (row: NicheResearchRow) => void;
  onRowUpdated?: (row: NicheResearchRow) => void;
}) {
  const asin = currentRow?.hit.asin;
  // Lịch sử bản ghi của ASIN (bản quét các lượt + các lần crawl lại); viewing = id bản cũ đang xem, null = bản hiện tại
  const [history, setHistory] = useState<{ asin: string; records: AsinRecord[] } | null>(null);
  // Các trạng thái gắn với ASIN: mở ASIN khác thì tự về mặc định (không cần reset trong effect)
  const [viewingState, setViewingState] = useState<{ asin: string; id: string | null } | null>(null);
  const [historyFor, setHistoryFor] = useState<string | null>(null);
  const [refreshState, setRefresh] = useState<{ asin: string; state: "running" | "done" | "error"; message?: string } | null>(null);
  const records = history && history.asin === asin ? history.records : [];
  const viewing = viewingState && viewingState.asin === asin ? viewingState.id : null;
  const setViewing = (id: string | null) => asin && setViewingState({ asin, id });
  const historyOpen = Boolean(asin) && historyFor === asin;
  const setHistoryOpen = (open: boolean) => setHistoryFor(open && asin ? asin : null);
  const refresh = refreshState && refreshState.asin === asin ? refreshState : null;

  useEffect(() => {
    if (!asin) return;
    let cancelled = false;
    fetch(`/api/niche-research/asin?asin=${asin}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : { records: [] }))
      .then((body: { records?: AsinRecord[] }) => !cancelled && setHistory({ asin, records: body.records ?? [] }))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [asin]);

  // Bản ghi ứng với dòng hiện tại trong lượt: bản crawl lại mới nhất, hoặc bản quét của lượt
  const currentIndex = currentRow
    ? records.findIndex((r) =>
        currentRow.refreshedAt
          ? r.kind === "refresh" && r.capturedAt === new Date(currentRow.refreshedAt).toISOString()
          : r.id === `run:${runId}`,
      )
    : -1;
  const viewingIndex = viewing ? records.findIndex((r) => r.id === viewing) : currentIndex;
  const viewingRecord = viewing ? records[viewingIndex] : null;
  const row = viewingRecord?.row ?? currentRow;
  const previous = viewingIndex >= 0 ? records[viewingIndex + 1]?.row.metrics : undefined;
  const refreshing = refresh?.state === "running";

  async function crawlAgain() {
    if (!asin || !runId || refreshing) return;
    setRefresh({ asin, state: "running" });
    try {
      const res = await fetch("/api/niche-research/asin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ runId, asin }),
      });
      const body = (await res.json().catch(() => ({}))) as { row?: NicheResearchRow; warnings?: string[]; records?: AsinRecord[]; error?: string };
      if (!res.ok || !body.row) throw new Error(body.error || `Lỗi ${res.status}`);
      setHistory({ asin, records: body.records ?? [] });
      setViewing(null);
      onRowUpdated?.(body.row);
      setRefresh({ asin, state: "done", message: body.warnings?.length ? body.warnings.join(" ") : undefined });
    } catch (error) {
      setRefresh({ asin, state: "error", message: error instanceof Error ? error.message : String(error) });
    }
  }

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

  const kpis: Array<{ label: string; hint?: string; value: ReactNode; sub?: ReactNode; delta?: ReactNode; primary?: boolean }> = row
    ? [
        {
          label: "Sales/tháng",
          value: fmt(m?.monthlySales),
          sub: row.hit.boughtText?.replace(/ in past month/i, ""),
          delta: <Delta now={m?.monthlySales} before={previous?.monthlySales} />,
          primary: true,
        },
        { label: "Doanh thu", value: m?.monthlyRevenue != null ? `$${fmt(m.monthlyRevenue)}` : "–", delta: <Delta now={m?.monthlyRevenue} before={previous?.monthlyRevenue} /> },
        {
          label: "Sales Growth (MoM)",
          hint: "SellerSprite Sales Growth: sales tháng này so với tháng trước",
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
        { label: "Giá", value: m?.price != null ? `$${m.price.toFixed(2)}` : row.hit.priceText || "–", delta: <Delta now={m?.price} before={previous?.price} /> },
        { label: "BSR", value: m?.bsr != null ? `#${fmt(m.bsr)}` : "–", sub: m?.bsrCategory, delta: <Delta now={m?.bsr} before={previous?.bsr} lowerIsBetter /> },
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
          delta: <Delta now={m?.rating} before={previous?.rating} absolute />,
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
        <div className="relative ml-auto flex items-center gap-1">
          <button
            type="button"
            aria-expanded={historyOpen}
            aria-haspopup="menu"
            onClick={() => setHistoryOpen(!historyOpen)}
            title="Bản ghi cũ của ASIN"
            className={`inline-flex h-9 items-center gap-1.5 rounded-md px-2.5 text-[13px] font-medium transition-colors duration-150 hover:bg-white/15 ${historyOpen ? "bg-white/15" : ""}`}
          >
            <ClockCounterClockwiseIcon aria-hidden="true" size={17} />
            <span className="tabular-nums">{records.length || ""}</span>
          </button>
          {runId && (
            <button
              type="button"
              onClick={crawlAgain}
              disabled={refreshing}
              aria-label="Crawl lại ASIN này"
              title="Crawl lại ASIN này (SellerSprite: số liệu + keyword)"
              className="flex size-9 items-center justify-center rounded-md transition-colors duration-150 hover:bg-white/15 disabled:cursor-wait"
            >
              <ArrowClockwiseIcon aria-hidden="true" size={18} className={refreshing ? "animate-spin" : ""} />
            </button>
          )}
          {historyOpen && (
            <div role="menu" className="absolute right-0 top-11 z-20 w-[340px] overflow-hidden rounded-lg border border-slate-200 bg-white text-[#0F172A] shadow-lg">
              <p className="border-b border-slate-100 bg-[#DBEAFE] px-3 py-2 text-[13px] font-semibold text-[#1E40AF]">Bản ghi của {asin}</p>
              {records.length ? (
                <ul className="max-h-80 overflow-y-auto py-1">
                  {records.map((r, index) => {
                    const active = index === viewingIndex;
                    return (
                      <li key={r.id}>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setViewing(index === currentIndex ? null : r.id);
                            setHistoryOpen(false);
                          }}
                          className={`flex w-full items-center gap-3 px-3 py-2 text-left text-[13px] transition-colors duration-150 ${active ? "bg-[#EFF6FF]" : "hover:bg-[#F1F5F9]"}`}
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block font-semibold tabular-nums">
                              {when(r.capturedAt)}
                              {index === currentIndex && <span className="ml-1.5 font-medium text-[#2563EB]">· hiện tại</span>}
                            </span>
                            <span className="block truncate text-slate-500">
                              {r.kind === "refresh" ? "Crawl lại" : `Quét ngách${r.seedKeyword ? ` · ${r.seedKeyword}` : ""}`}
                            </span>
                          </span>
                          <span className="text-right tabular-nums">
                            <span className="block font-semibold">{fmt(r.row.metrics?.monthlySales)}</span>
                            <span className="block text-[12px] text-slate-500">sales</span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="px-3 py-3 text-[13px] text-slate-500">Chưa có bản ghi nào.</p>
              )}
            </div>
          )}
        </div>
        <button
          type="button"
          aria-label="Đóng"
          onClick={() => dialogRef.current?.close()}
          className="flex size-9 items-center justify-center rounded-md text-white transition-colors duration-150 hover:bg-white/15"
        >
          <XIcon aria-hidden="true" size={18} />
        </button>
      </header>

      {(viewingRecord || refresh) && (
        <div className="space-y-2 px-3 pt-3 text-[13px]/[18px] sm:px-4">
          {viewingRecord && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">
              <ClockCounterClockwiseIcon aria-hidden="true" size={16} />
              <span>
                Đang xem bản ghi <b className="tabular-nums">{when(viewingRecord.capturedAt)}</b> ·{" "}
                {viewingRecord.kind === "refresh" ? "crawl lại" : `quét ngách${viewingRecord.seedKeyword ? ` "${viewingRecord.seedKeyword}"` : ""}`}
              </span>
              <button type="button" onClick={() => setViewing(null)} className="ml-auto rounded-md px-2 py-1 font-semibold text-[#2563EB] hover:bg-white">
                Về bản hiện tại
              </button>
            </div>
          )}
          {refresh?.state === "running" && (
            <p role="status" className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2 text-[#1E40AF]">
              Đang crawl lại số liệu + keyword từ SellerSprite…
            </p>
          )}
          {refresh?.state === "done" && (
            <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-800">
              Đã cập nhật số mới nhất.{refresh.message ? ` ${refresh.message}` : ""}
            </p>
          )}
          {refresh?.state === "error" && (
            <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700">
              Không crawl lại được: {refresh.message}
            </p>
          )}
        </div>
      )}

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
                {!viewingRecord && row.refreshedAt && (
                  <p className="mt-2 text-[13px] text-slate-500">
                    Crawl lại lúc <span className="tabular-nums">{when(row.refreshedAt)}</span>
                  </p>
                )}
              </div>
            </div>
            <dl className="grid grid-cols-2 border-t border-slate-200 sm:grid-cols-3 lg:grid-cols-6">
              {kpis.map(({ label, hint, value, sub, delta, primary }) => (
                <div key={label} className="min-w-0 border-b border-r border-slate-100 px-4 py-3 last:border-r-0 lg:border-b-0">
                  <dt title={hint} className="text-[12px]/[16px] font-medium text-slate-500">{label}</dt>
                  <dd className={`mt-0.5 font-bold tabular-nums ${primary ? "text-[22px]/[28px] text-[#2563EB]" : "text-[17px]/[24px]"}`}>{value}</dd>
                  {sub && <dd className="truncate text-[12px]/[16px] text-slate-500">{sub}</dd>}
                  {delta && <dd>{delta}</dd>}
                </div>
              ))}
            </dl>
          </section>

          {/* Biểu đồ lịch sử số liệu ngay dưới thẻ chỉ số để thấy xu hướng không cần cuộn (từ các lần quét / crawl lại đã lưu) */}
          <AsinHistoryChart records={records} loading={!history || history.asin !== asin} />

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
