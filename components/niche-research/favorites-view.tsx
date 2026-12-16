"use client";

import { Fragment, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { CircleNotchIcon, HeartIcon } from "@phosphor-icons/react";
import type { FavoriteAsinView } from "@/lib/niche-research/favorites";
import type { NicheResearchRow } from "@/lib/niche-research/types";
import { rowListingDays } from "@/lib/niche-research/asin-age";
import { parentSales } from "@/lib/niche-research/sales-basis";
import { FAV_SYNCED_EVENT, useFavoriteAsins } from "@/lib/niche-research/use-favorite-asins";
import { AsinDetailsDialog } from "./asin-details-dialog";
import { decodeEntities, DESIGN_LABELS, listingMonth, salesDisplay } from "./product-columns";
import { useProductView } from "./product-grid";
import { cardCls, json, NicheChristmasShell, num, pageCls, PageHeader, SearchBox, Segmented, theadCls, TZ } from "./scan-ui";

const FAV_API = "/api/niche-research/favorites";
const NEW_LISTING_DAYS = 120;
const fmt = (n: number | null | undefined) => (n == null ? "–" : Math.round(n).toLocaleString("en-US"));

const dayKey = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: TZ });
function dayLabel(key: string) {
  const today = dayKey(new Date().toISOString());
  const yesterday = dayKey(new Date(Date.now() - 86_400_000).toISOString());
  const [y, m, d] = key.split("-");
  const date = `${d}/${m}${y !== today.slice(0, 4) ? `/${y}` : ""}`;
  return key === today ? `Hôm nay · ${date}` : key === yesterday ? `Hôm qua · ${date}` : date;
}

export function FavoritesView() {
  const [items, setItems] = useState<FavoriteAsinView[] | null>(null);
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [view, setView] = useProductView();
  const [asinDetails, setAsinDetails] = useState<NicheResearchRow | null>(null);
  const asinDialog = useRef<HTMLDialogElement>(null);
  const { toggleFavorite, clearFavorites } = useFavoriteAsins();

  const load = useCallback(() => {
    fetch(FAV_API, { cache: "no-store" })
      .then((res) => json<{ favorites: FavoriteAsinView[] }>(res, "Không tải được danh sách yêu thích."))
      .then((body) => {
        setItems(body.favorites);
        setLoadedAt(Date.now());
      })
      .catch(() => { });
  }, []);

  useEffect(() => {
    load();
    window.addEventListener(FAV_SYNCED_EVENT, load);
    return () => window.removeEventListener(FAV_SYNCED_EVENT, load);
  }, [load]);

  const filtered = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return (items ?? []).filter((item) => {
      if (!q) return true;
      const m = item.row.metrics;
      const title = (m?.title || item.row.hit.title || "").toLowerCase();
      const niche = (item.row.classification?.niche || "").toLowerCase();
      return item.asin.toLowerCase().includes(q) || title.includes(q) || niche.includes(q);
    });
  }, [items, deferredQuery]);

  const days = useMemo(() => {
    const map = new Map<string, FavoriteAsinView[]>();
    for (const item of filtered) {
      const key = dayKey(item.createdAt);
      map.set(key, [...(map.get(key) ?? []), item]);
    }
    return [...map.entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([key, rows]) => ({ key, label: dayLabel(key), rows }));
  }, [filtered]);

  const handleClearAll = useCallback(async () => {
    if (!items?.length) return;
    if (!window.confirm(`Xoá tất cả ${num(items.length)} ASIN yêu thích?`)) return;
    await clearFavorites();
  }, [items, clearFavorites]);

  const openAsin = useCallback((row: NicheResearchRow) => {
    setAsinDetails(row);
    asinDialog.current?.showModal();
  }, []);

  return (
    <NicheChristmasShell>
      <div className={pageCls}>
        <PageHeader title="Yêu thích" loadedAt={loadedAt} onReload={load}>
          {items && (
            <button
              type="button"
              disabled={items.length === 0}
              onClick={handleClearAll}
              title={items.length > 0 ? "Bấm để xoá tất cả yêu thích" : undefined}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-rose-50 px-3 text-[13px] font-bold tabular-nums text-rose-700 ring-1 ring-rose-200 transition-colors hover:bg-rose-100 hover:ring-rose-300 disabled:cursor-default disabled:opacity-70 disabled:hover:bg-rose-50 disabled:hover:ring-rose-200"
            >
              <HeartIcon size={15} weight="fill" className="text-rose-500" aria-hidden="true" />
              {num(items.length)} ASIN
            </button>
          )}
        </PageHeader>

        <div className={`${cardCls} overflow-hidden`}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-3 py-2.5">
            <SearchBox value={query} onChange={setQuery} placeholder="Tìm ASIN, tên sản phẩm, ngách" className="w-full sm:w-72" />
            <Segmented
              value={view}
              onChange={setView}
              options={[
                ["grid", "Lưới"],
                ["table", "Bảng"],
              ]}
            />
          </div>

          {!items ? (
            <p className="flex items-center gap-2 p-6 text-slate-500">
              <CircleNotchIcon size={16} className="animate-spin" /> Đang tải…
            </p>
          ) : filtered.length === 0 ? (
            <p className="px-4 py-12 text-center text-slate-500">
              {items.length === 0
                ? "Chưa có ASIN yêu thích — mở chi tiết một ASIN và bấm nút tim để lưu vào đây."
                : `Không có ASIN nào khớp “${query}”.`}
            </p>
          ) : view === "grid" ? (
            <div className="divide-y divide-slate-200">
              {days.map((day) => (
                <section key={day.key}>
                  <div className="flex items-center gap-2 border-y border-rose-100 border-l-[3px] border-l-rose-500 bg-rose-50/70 px-4 py-2 pl-[13px] text-[13px] font-semibold text-rose-950">
                    <span>{day.label}</span>
                    <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[12px] font-bold tabular-nums text-rose-700">
                      {num(day.rows.length)}
                    </span>
                  </div>
                  <ul className="grid grid-cols-2 gap-3 p-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
                    {day.rows.map(({ asin, createdAt, row }) => {
                      const m = row.metrics;
                      const c = row.classification;
                      const image = m?.image || row.hit.image;
                      const title = decodeEntities(m?.title || row.hit.title || asin);
                      const age = rowListingDays(row, createdAt);
                      const sales = salesDisplay(row);
                      const price = m?.price ?? null;
                      const rating = m?.rating ?? row.hit.rating ?? null;
                      const reviews = m?.reviews ?? row.hit.ratingCount ?? null;
                      const design = DESIGN_LABELS[c?.designType ?? "unknown"];
                      return (
                        <li key={asin} className="relative">
                          <button
                            type="button"
                            onClick={() => openAsin(row)}
                            title={title}
                            className="flex h-full w-full cursor-pointer flex-col overflow-hidden rounded-xl border border-slate-200 bg-white text-left transition-colors duration-150 hover:border-[#2D8952]"
                          >
                            <div className="relative aspect-square w-full bg-white">
                              {image ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={image} alt="" loading="lazy" className="size-full object-contain p-1" />
                              ) : (
                                <div className="size-full bg-slate-100" />
                              )}
                              {price != null && (
                                <span className="absolute bottom-1.5 left-1.5 rounded-md bg-slate-900/85 px-1.5 py-0.5 text-[13px] font-bold tabular-nums text-white">
                                  ${price.toFixed(2)}
                                </span>
                              )}
                            </div>
                            <div className="flex flex-1 flex-col gap-1 border-t border-slate-100 p-2.5 text-[13px]/[18px]">
                              <span
                                title={sales.floor ? row.hit.boughtText || "bought in past month" : undefined}
                                className="text-[16px]/[22px] font-bold tabular-nums text-[#236E41]"
                              >
                                {sales.value}
                                {sales.unit && (
                                  <span className="ml-1 text-[11px] font-medium text-slate-500">{sales.unit}</span>
                                )}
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
                                <span className="font-mono">{asin}</span>
                                {age.days != null && (
                                  <span className={age.days <= NEW_LISTING_DAYS ? "font-semibold text-emerald-700" : undefined}>
                                    Lên kệ {age.estimated ? "≈ " : ""}
                                    {listingMonth(age.days, createdAt)}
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
                            aria-label="Bỏ yêu thích"
                            title="Bỏ yêu thích"
                            className="absolute right-1.5 top-1.5 flex size-8 items-center justify-center rounded-full bg-white/90 text-rose-500 shadow-xs ring-1 ring-slate-200 hover:bg-rose-50"
                          >
                            <HeartIcon size={16} weight="fill" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>
          ) : (
            <div className="thin-scrollbar overflow-x-auto">
              <table className="w-full min-w-[920px] border-collapse text-left text-[13px]/[18px]">
                <thead className={theadCls}>
                  <tr>
                    {["Sản phẩm", "Giá", "Sales ASIN", "Sales cả nhóm", "BSR", "Rating · review", "Lên kệ", "Ngách · design", "Seller", ""].map((h) => (
                      <th key={h} scope="col" className="px-3 py-2.5 font-semibold">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {days.map((day) => (
                    <Fragment key={day.key}>
                      <tr className="border-y border-rose-100 bg-rose-50/70">
                        <td colSpan={10} className="border-l-[3px] border-l-rose-500 px-4 py-2 pl-[13px]">
                          <div className="flex items-center gap-2 text-[13px] font-semibold text-rose-950">
                            <span>{day.label}</span>
                            <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[12px] font-bold tabular-nums text-rose-700">
                              {num(day.rows.length)}
                            </span>
                          </div>
                        </td>
                      </tr>
                      {day.rows.map(({ asin, createdAt, row }) => {
                        const m = row.metrics;
                        const c = row.classification;
                        const image = m?.image || row.hit.image;
                        const title = decodeEntities(m?.title || row.hit.title || asin);
                        const age = rowListingDays(row, createdAt);
                        const rating = m?.rating ?? row.hit.rating ?? null;
                        const reviews = m?.reviews ?? row.hit.ratingCount ?? null;
                        return (
                          <tr key={asin} onClick={() => openAsin(row)} className="cursor-pointer align-top hover:bg-slate-50">
                            <td className="px-3 py-2">
                              <div className="flex gap-2.5">
                                {image ? (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img src={image} alt="" loading="lazy" className="size-12 shrink-0 rounded border border-slate-200 object-contain" />
                                ) : (
                                  <span className="size-12 shrink-0 rounded bg-slate-100" />
                                )}
                                <div className="min-w-0">
                                  <span className="line-clamp-2 font-medium text-slate-900">{title}</span>
                                  <span className="font-mono text-[12px] text-slate-500">{asin}</span>
                                </div>
                              </div>
                            </td>
                            <td className="px-3 py-2 tabular-nums">{m?.price != null ? `$${m.price.toFixed(2)}` : row.hit.priceText || "–"}</td>
                            <td className="px-3 py-2 font-bold tabular-nums text-slate-950">{salesDisplay(row).value}</td>
                            <td className="px-3 py-2 tabular-nums text-slate-600">{fmt(parentSales(row))}</td>
                            <td className="px-3 py-2 tabular-nums">{fmt(m?.bsr)}</td>
                            <td className="px-3 py-2 tabular-nums">{rating != null ? `${rating.toFixed(1)} · ${fmt(reviews)}` : "–"}</td>
                            <td className="px-3 py-2 whitespace-nowrap">
                              {age.days != null ? `${age.estimated ? "≈ " : ""}${listingMonth(age.days, createdAt)}` : "–"}
                            </td>
                            <td className="px-3 py-2">
                              {c?.niche ?? "–"}
                              {DESIGN_LABELS[c?.designType ?? "unknown"] && (
                                <span className="ml-1 rounded bg-violet-50 px-1.5 text-[12px] font-semibold text-violet-700">
                                  {DESIGN_LABELS[c?.designType ?? "unknown"]}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2">{m?.fulfillment || "–"}</td>
                            <td className="px-3 py-2 text-right" onClick={(e) => e.stopPropagation()}>
                              <button
                                type="button"
                                onClick={() => void toggleFavorite(row)}
                                aria-label="Bỏ yêu thích"
                                title="Bỏ yêu thích"
                                className="flex size-8 items-center justify-center rounded-md text-rose-500 hover:bg-rose-50"
                              >
                                <HeartIcon size={16} weight="fill" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <AsinDetailsDialog
          dialogRef={asinDialog}
          row={asinDetails}
          scannedAt=""
          onClose={() => setAsinDetails(null)}
          onImage={(row) => window.open(`https://www.amazon.com/dp/${row.hit.asin}`, "_blank", "noopener,noreferrer")}
          {...(() => {
            const index = asinDetails ? filtered.findIndex((f) => f.asin === asinDetails.hit.asin) : -1;
            if (index < 0) return {};
            return {
              position: index + 1,
              total: filtered.length,
              onPrev: index > 0 ? () => setAsinDetails(filtered[index - 1].row) : undefined,
              onNext: index < filtered.length - 1 ? () => setAsinDetails(filtered[index + 1].row) : undefined,
            };
          })()}
        />
      </div>
    </NicheChristmasShell>
  );
}
