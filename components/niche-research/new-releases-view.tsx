"use client";

// Trang "New Releases" (mục con của Nghiên cứu ngách): máy quét lấy top 100 Amazon Hot New Releases của từng danh mục
// mỗi tuần, chỉ giữ ASIN POD có design quote/text/art (lib/niche-research/new-releases-store.ts). Trái: danh sách danh
// mục; phải: ASIN POD của lượt gần nhất (lưới ảnh / bảng), đánh dấu ASIN mới vào top so với tuần trước.
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowClockwiseIcon, ArrowSquareOutIcon, CircleNotchIcon, SparkleIcon } from "@phosphor-icons/react";
import type { NrCategory, NrRunView } from "@/lib/niche-research/new-releases-store";
import type { NicheResearchRow } from "@/lib/niche-research/types";
import { rowListingDays } from "@/lib/niche-research/asin-age";
import { shownSales } from "@/lib/niche-research/sales-basis";
import { decodeEntities, DESIGN_LABELS, listingMonth, salesDisplay } from "./product-columns";
import { useProductView } from "./product-grid";
import {
  ago,
  cardCls,
  clock,
  fullTime,
  json,
  NoticeBar,
  num,
  pageCls,
  SearchBox,
  Segmented,
  sendJson,
  theadCls,
  Tile,
  tileValue,
  useAutoReload,
  type Notice,
} from "./scan-ui";

const API = "/api/niche-research/new-releases";
const NEW_LISTING_DAYS = 120;
const fmt = (n: number | null | undefined) => (n == null ? "–" : Math.round(n).toLocaleString("en-US"));

type SortKey = "rank" | "sales" | "age";
const SORTS = [
  ["rank", "Thứ hạng"],
  ["sales", "Bán chạy"],
  ["age", "Mới lên kệ"],
] as const;
type ShowKey = "all" | "new";

function categoryStatus(c: NrCategory, now: number): { text: string; tone: string } {
  if (c.running) return { text: "Đang quét", tone: "text-[#1D4ED8]" };
  if (c.priorityAt) return { text: "Chờ quét lại", tone: "text-amber-700" };
  if (!c.lastRunAt) return { text: c.active ? "Chưa quét" : "Đã tắt", tone: "text-slate-500" };
  if (c.lastStatus === "failed") return { text: `Lỗi ${ago(c.lastRunAt, now)}`, tone: "text-rose-700" };
  return { text: ago(c.lastRunAt, now), tone: "text-slate-500" };
}

const amazonDp = (asin: string) => `https://www.amazon.com/dp/${asin}`;

/** Dòng phụ dưới tên danh mục: department + danh mục cha (phân biệt "Women", "Socks"… ở nhiều nhánh). */
function categoryContext(c: NrCategory): string {
  const parts = c.path.split(" > ");
  const parent = parts.length > 2 ? parts[parts.length - 2] : "";
  return parent && parent !== c.department ? `${c.department} › ${parent}` : c.department;
}

export function NewReleasesView() {
  const [categories, setCategories] = useState<NrCategory[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [run, setRun] = useState<NrRunView | null>(null);
  /** Khoá "danh mục:lượt" của dữ liệu đã tải xong — khác khoá đang chọn = đang tải. */
  const [loadedKey, setLoadedKey] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("rank");
  const [show, setShow] = useState<ShowKey>("all");
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useProductView();
  const [reloadKey, reload] = useAutoReload(60_000);
  const [now, setNow] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetch(API)
      .then((res) => json<{ categories: NrCategory[] }>(res, "Không tải được danh mục New Releases."))
      .then(({ categories: list }) => {
        if (cancelled) return;
        setCategories(list);
        setNow(Date.now());
        setSelected((current) => current ?? list.find((c) => c.kept != null)?.nodeId ?? list[0]?.nodeId ?? null);
      })
      .catch((error) => !cancelled && setNotice({ tone: "error", text: error.message }));
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const current = categories?.find((c) => c.nodeId === selected) ?? null;
  const lastRunId = current?.lastRunId ?? null;

  const runKey = selected ? `${selected}:${lastRunId ?? ""}` : "";
  const runLoading = !!runKey && runKey !== loadedKey;
  useEffect(() => {
    if (!selected) return;
    let cancelled = false;
    const key = `${selected}:${lastRunId ?? ""}`;
    fetch(`${API}?node=${selected}`)
      .then((res) => json<{ run: NrRunView | null }>(res, "Không tải được ASIN của danh mục."))
      .then(({ run: data }) => !cancelled && setRun(data))
      .catch((error) => !cancelled && setNotice({ tone: "error", text: error.message }))
      .finally(() => !cancelled && setLoadedKey(key));
    return () => {
      cancelled = true;
    };
    // lastRunId: lượt mới xong thì tải lại ASIN
  }, [selected, lastRunId]);

  const filteredCategories = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (categories ?? []).filter((c) => !q || c.name.toLowerCase().includes(q) || c.path.toLowerCase().includes(q));
  }, [categories, query]);

  const summary = useMemo(() => {
    const list = categories ?? [];
    return {
      total: list.length,
      scanned: list.filter((c) => c.kept != null).length,
      waiting: list.filter((c) => c.active && (c.kept == null || c.priorityAt)).length,
      pod: list.reduce((sum, c) => sum + (c.kept ?? 0), 0),
    };
  }, [categories]);

  const newSet = useMemo(() => new Set(run?.newAsins ?? []), [run]);
  const rows = useMemo(() => {
    if (!run || run.nodeId !== selected) return [];
    const list = run.rows.filter((r) => show === "all" || newSet.has(r.hit.asin));
    const salesOf = (r: NicheResearchRow) => shownSales(r).value ?? -1;
    const ageOf = (r: NicheResearchRow) => rowListingDays(r, run.finishedAt).days ?? Number.MAX_SAFE_INTEGER;
    return [...list].sort((a, b) =>
      sort === "sales" ? salesOf(b) - salesOf(a) : sort === "age" ? ageOf(a) - ageOf(b) : a.hit.position - b.hit.position,
    );
  }, [run, selected, show, sort, newSet]);

  const scanNow = useCallback(async () => {
    if (!current) return;
    setBusy(true);
    try {
      await json(await sendJson(API, { node: current.nodeId, scanNow: true }, "PATCH"), "Không đưa được danh mục lên đầu hàng chờ.");
      setNotice({ tone: "ok", text: `Đã đưa "${current.name}" lên đầu hàng chờ — máy quét lấy ở lượt kế tiếp.` });
      reload();
    } catch (error) {
      setNotice({ tone: "error", text: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  }, [current, reload]);

  const showRun = run && run.nodeId === selected ? run : null;
  const podPct = showRun && showRun.totalFound ? Math.round((100 * showRun.kept) / showRun.totalFound) : null;

  return (
    <div className={pageCls}>
      <div className="space-y-1 pt-2.5 sm:pt-3">
        <h1 className="text-[22px]/[28px] font-bold tracking-tight text-slate-950 sm:text-[27px]/[34px]">New Releases</h1>
        <p className="text-slate-600">
          Top 100 Amazon Hot New Releases của từng danh mục, quét lại mỗi tuần (từ sáng thứ 7). Chỉ giữ ASIN POD có design
          quote / text / art.
        </p>
      </div>

      <NoticeBar notice={notice} onClose={() => setNotice(null)} />

      <div className={`${cardCls} grid grid-cols-2 divide-x divide-slate-200 sm:grid-cols-4`}>
        <Tile label="Danh mục">
          <p className={tileValue}>{num(summary.total)}</p>
        </Tile>
        <Tile label="Đã quét">
          <p className={tileValue}>{num(summary.scanned)}</p>
        </Tile>
        <Tile label="Chờ quét" title="Danh mục chưa có dữ liệu hoặc vừa bấm Quét lại ngay">
          <p className={tileValue}>{num(summary.waiting)}</p>
        </Tile>
        <Tile label="ASIN POD (lượt gần nhất)">
          <p className={tileValue}>{num(summary.pod)}</p>
        </Tile>
      </div>

      <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
        <aside className={`${cardCls} flex max-h-[calc(100vh-220px)] min-h-[320px] flex-col overflow-hidden`}>
          <div className="border-b border-slate-200 p-3">
            <SearchBox value={query} onChange={setQuery} placeholder="Tìm danh mục" className="w-full" />
          </div>
          {!categories ? (
            <p className="flex items-center gap-2 p-4 text-slate-500">
              <CircleNotchIcon size={16} className="animate-spin" /> Đang tải…
            </p>
          ) : (
            <ul className="thin-scrollbar flex-1 overflow-y-auto">
              {filteredCategories.map((c) => {
                const status = categoryStatus(c, now);
                const active = c.nodeId === selected;
                return (
                  <li key={c.nodeId}>
                    <button
                      type="button"
                      aria-current={active ? "true" : undefined}
                      onClick={() => {
                        setSelected(c.nodeId);
                        setShow("all");
                      }}
                      title={c.path}
                      className={`flex w-full items-start justify-between gap-3 border-b border-slate-100 px-3 py-2.5 text-left transition-colors duration-150 ${
                        active ? "bg-[#DBEAFE]" : "hover:bg-slate-50"
                      }`}
                    >
                      <span className="min-w-0">
                        <span className={`block truncate font-semibold ${active ? "text-[#1D4ED8]" : "text-slate-900"}`}>{c.name}</span>
                        <span className="block truncate text-[12px] text-slate-500">{categoryContext(c)}</span>
                      </span>
                      <span className="shrink-0 text-right text-[12px]">
                        {c.kept != null && (
                          <span className="block font-bold tabular-nums text-slate-900">
                            {c.kept}
                            <span className="font-medium text-slate-500"> / {c.totalFound} POD</span>
                          </span>
                        )}
                        <span className={`block ${status.tone}`}>{status.text}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
              {!filteredCategories.length && <li className="p-4 text-slate-500">Không có danh mục khớp “{query}”.</li>}
            </ul>
          )}
        </aside>

        <section className="min-w-0 space-y-3">
          {current && (
            <div className={`${cardCls} space-y-3 p-4`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-[18px]/[24px] font-bold text-slate-950">{current.name}</h2>
                  <p className="text-[13px] text-slate-500">{current.path}</p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  <a
                    href={current.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 font-semibold text-slate-700 hover:border-slate-400"
                  >
                    <ArrowSquareOutIcon size={16} /> Mở trên Amazon
                  </a>
                  <button
                    type="button"
                    onClick={scanNow}
                    disabled={busy || current.running || !!current.priorityAt}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 font-semibold text-white hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <ArrowClockwiseIcon size={16} weight="bold" />
                    {current.running ? "Đang quét" : current.priorityAt ? "Đã xếp hàng" : "Quét lại ngay"}
                  </button>
                </div>
              </div>
              {showRun ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <Stat label="ASIN POD" value={`${showRun.kept} / ${showRun.totalFound}`} hint="POD có quote/text/art trên top list" />
                  <Stat label="Tỉ lệ POD" value={podPct == null ? "–" : `${podPct}%`} />
                  <Stat
                    label="Mới vào top"
                    value={showRun.previousRunAt ? num(showRun.newAsins.length) : "–"}
                    hint={showRun.previousRunAt ? `so với lượt ${clock(showRun.previousRunAt)}` : "cần 2 lượt quét để so"}
                  />
                  <Stat label="Quét lúc" value={clock(showRun.finishedAt)} hint={fullTime(showRun.finishedAt)} />
                </div>
              ) : (
                !runLoading && (
                  <p className="rounded-lg bg-slate-50 px-3 py-2.5 text-slate-600">
                    {current.lastStatus === "failed"
                      ? `Lượt gần nhất lỗi: ${current.lastError ?? "không rõ"} — máy quét tự quét lại sau ~2 giờ.`
                      : current.running
                        ? "Máy quét đang lấy danh sách New Releases của danh mục này."
                        : "Chưa có dữ liệu — danh mục đang trong hàng chờ máy quét (New Releases được quét trước ngách)."}
                  </p>
                )
              )}
            </div>
          )}

          {showRun && (
            <div className={`${cardCls} overflow-hidden`}>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Segmented
                    value={show}
                    onChange={setShow}
                    options={[
                      ["all", "Tất cả"],
                      ["new", "Mới vào top"],
                    ]}
                    counts={{ all: showRun.rows.length, new: showRun.newAsins.length }}
                  />
                  <Segmented value={sort} onChange={setSort} options={SORTS} />
                </div>
                <Segmented
                  value={view}
                  onChange={setView}
                  options={[
                    ["grid", "Lưới"],
                    ["table", "Bảng"],
                  ]}
                />
              </div>
              {runLoading ? (
                <p className="flex items-center gap-2 p-4 text-slate-500">
                  <CircleNotchIcon size={16} className="animate-spin" /> Đang tải ASIN…
                </p>
              ) : !rows.length ? (
                <p className="p-4 text-slate-500">
                  {show === "new" ? "Không có ASIN POD mới vào top so với lượt trước." : "Lượt này không có ASIN POD nào trên top list."}
                </p>
              ) : view === "grid" ? (
                <ReleaseGrid rows={rows} scannedAt={showRun.finishedAt} newSet={newSet} />
              ) : (
                <ReleaseTable rows={rows} scannedAt={showRun.finishedAt} newSet={newSet} />
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg bg-slate-50 px-3 py-2">
      <p className="text-[12px] font-semibold text-slate-500">{label}</p>
      <p className="text-[20px]/[26px] font-bold tabular-nums text-slate-950">{value}</p>
      {hint && <p className="truncate text-[12px] text-slate-500" title={hint}>{hint}</p>}
    </div>
  );
}

function RankBadge({ rank }: { rank: number }) {
  return (
    <span className="rounded-md bg-[#F97316] px-1.5 py-0.5 text-[12px] font-bold tabular-nums text-white">#{rank}</span>
  );
}

function ReleaseGrid({ rows, scannedAt, newSet }: { rows: NicheResearchRow[]; scannedAt: string; newSet: Set<string> }) {
  return (
    <ul className="grid grid-cols-2 gap-3 p-3 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
      {rows.map((row) => {
        const m = row.metrics;
        const c = row.classification;
        const image = m?.image || row.hit.image;
        const title = decodeEntities(m?.title || row.hit.title || row.hit.asin);
        const age = rowListingDays(row, scannedAt);
        const sales = salesDisplay(row);
        const price = m?.price ?? null;
        const rating = m?.rating ?? row.hit.rating ?? null;
        const reviews = m?.reviews ?? row.hit.ratingCount ?? null;
        const design = DESIGN_LABELS[c?.designType ?? "unknown"];
        return (
          <li key={row.hit.asin}>
            <a
              href={amazonDp(row.hit.asin)}
              target="_blank"
              rel="noreferrer"
              title={title}
              className="flex h-full flex-col overflow-hidden rounded-xl border border-slate-200 bg-white transition-colors duration-150 hover:border-[#2563EB]"
            >
              <div className="relative aspect-square w-full bg-white">
                {image ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={image} alt="" loading="lazy" className="size-full object-contain p-1" />
                ) : (
                  <div className="size-full bg-slate-100" />
                )}
                <span className="absolute left-1.5 top-1.5">
                  <RankBadge rank={row.hit.position} />
                </span>
                {newSet.has(row.hit.asin) && (
                  <span className="absolute right-1.5 top-1.5 inline-flex items-center gap-0.5 rounded-md bg-violet-600 px-1.5 py-0.5 text-[11px] font-bold text-white">
                    <SparkleIcon size={11} weight="fill" /> Mới vào top
                  </span>
                )}
                {price != null && (
                  <span className="absolute bottom-1.5 left-1.5 rounded-md bg-slate-900/85 px-1.5 py-0.5 text-[13px] font-bold tabular-nums text-white">
                    ${price.toFixed(2)}
                  </span>
                )}
              </div>
              <div className="flex flex-1 flex-col gap-1 border-t border-slate-100 p-2.5 text-[13px]/[18px]">
                <span className="text-[16px]/[22px] font-bold tabular-nums text-[#1D4ED8]">
                  {sales.value}
                  {sales.value !== "–" && <span className="ml-0.5 text-[11px] font-medium text-slate-500">{sales.group ? "cả nhóm" : "/tháng"}</span>}
                </span>
                <p className="line-clamp-2 font-medium text-slate-900">{title}</p>
                {rating != null && (
                  <p className="tabular-nums text-slate-600">
                    <span aria-hidden="true" className="text-amber-400">★</span> {rating.toFixed(1)} · {fmt(reviews)} review
                  </p>
                )}
                <p className="flex flex-wrap gap-1">
                  {c?.niche && <span className="rounded bg-slate-100 px-1.5 text-[12px] font-medium text-slate-700">{c.niche}</span>}
                  {design && <span className="rounded bg-violet-50 px-1.5 text-[12px] font-semibold text-violet-700">{design}</span>}
                  {m?.fulfillment && <span className="rounded bg-sky-50 px-1.5 text-[12px] font-semibold text-sky-700">{m.fulfillment}</span>}
                </p>
                <p className="mt-auto flex items-center justify-between gap-2 pt-1 text-[12px] text-slate-500">
                  <span className="font-mono">{row.hit.asin}</span>
                  {age.days != null && (
                    <span className={age.days <= NEW_LISTING_DAYS ? "font-semibold text-emerald-700" : undefined}>
                      Lên kệ {age.estimated ? "≈ " : ""}
                      {listingMonth(age.days, scannedAt)}
                    </span>
                  )}
                </p>
              </div>
            </a>
          </li>
        );
      })}
    </ul>
  );
}

function ReleaseTable({ rows, scannedAt, newSet }: { rows: NicheResearchRow[]; scannedAt: string; newSet: Set<string> }) {
  return (
    <div className="thin-scrollbar overflow-x-auto">
      <table className="w-full min-w-[980px] text-[13px]/[18px]">
        <thead className={theadCls}>
          <tr>
            {["Hạng", "Sản phẩm", "Giá", "Sales/tháng", "BSR", "Rating · review", "Lên kệ", "Ngách · design", "Seller"].map((h) => (
              <th key={h} scope="col" className="px-3 py-2.5 font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((row) => {
            const m = row.metrics;
            const c = row.classification;
            const image = m?.image || row.hit.image;
            const title = decodeEntities(m?.title || row.hit.title || row.hit.asin);
            const age = rowListingDays(row, scannedAt);
            const rating = m?.rating ?? row.hit.rating ?? null;
            const reviews = m?.reviews ?? row.hit.ratingCount ?? null;
            return (
              <tr key={row.hit.asin} className="align-top hover:bg-slate-50">
                <td className="px-3 py-2">
                  <RankBadge rank={row.hit.position} />
                  {newSet.has(row.hit.asin) && <span className="mt-1 block text-[11px] font-bold text-violet-700">Mới vào top</span>}
                </td>
                <td className="px-3 py-2">
                  <a href={amazonDp(row.hit.asin)} target="_blank" rel="noreferrer" className="flex gap-2.5 hover:text-[#1D4ED8]">
                    {image ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={image} alt="" loading="lazy" className="size-14 shrink-0 rounded border border-slate-200 object-contain" />
                    ) : (
                      <span className="size-14 shrink-0 rounded bg-slate-100" />
                    )}
                    <span className="min-w-0">
                      <span className="line-clamp-2 font-medium text-slate-900">{title}</span>
                      <span className="font-mono text-[12px] text-slate-500">{row.hit.asin}</span>
                    </span>
                  </a>
                </td>
                <td className="px-3 py-2 tabular-nums">{m?.price != null ? `$${m.price.toFixed(2)}` : row.hit.priceText || "–"}</td>
                <td className="px-3 py-2 font-bold tabular-nums text-slate-950">{salesDisplay(row).value}</td>
                <td className="px-3 py-2 tabular-nums">{fmt(m?.bsr)}</td>
                <td className="px-3 py-2 tabular-nums">{rating != null ? `${rating.toFixed(1)} · ${fmt(reviews)}` : "–"}</td>
                <td className="px-3 py-2 whitespace-nowrap">
                  {age.days != null ? `${age.estimated ? "≈ " : ""}${listingMonth(age.days, scannedAt)}` : "–"}
                </td>
                <td className="px-3 py-2">
                  {c?.niche ?? "–"}
                  {DESIGN_LABELS[c?.designType ?? "unknown"] && (
                    <span className="ml-1 rounded bg-violet-50 px-1.5 text-[12px] font-semibold text-violet-700">
                      {DESIGN_LABELS[c?.designType ?? "unknown"]}
                    </span>
                  )}
                </td>
                <td className="px-3 py-2">
                  <span className="block">{m?.fulfillment || "–"}</span>
                  {m?.sellerName && <span className="block max-w-[160px] truncate text-[12px] text-slate-500">{m.sellerName}</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
