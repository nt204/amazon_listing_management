"use client";

import { useMemo, useState } from "react";
import {
  ArrowClockwiseIcon, ChartPieSliceIcon, CoinsIcon, CurrencyDollarIcon, MegaphoneIcon, PackageIcon, PercentIcon, ReceiptIcon,
  ShoppingBagIcon, StorefrontIcon,
} from "@phosphor-icons/react";
import {
  COMPARE_KEY, Card, DashboardSkeleton, DropdownShell, KpiCard, MarginCell, MenuItem, OVERVIEW_DATE_PRESETS, STORE_COLORS, TacosCell,
  TrendChart, aggregateTrend, changeRatio, compareLabel, int, longDate, money, monthBuckets, pct, profitTone, readSavedCompareBases,
  seriesOf, shortDate, type CompareBase, type CompareSlot, type KpiDef,
} from "@/components/accounting/accounting-dashboard-view";
import { PpcAmazonDatePicker, type DateRange } from "@/components/ppc/ppc-amazon-date-picker";
import {
  addDays, dashboardChartGranularity, dashboardCompareMode, dashboardPresetRange, dashboardRangeUnit, inclusiveDayCount,
  resolveDashboardPeriods, type DashboardChartGranularity,
} from "@/lib/accounting/dashboard-periods";
import { summarizeRange, type DashboardDay, type DashboardTotals } from "@/lib/accounting/dashboard-totals";
import { SHOPIFY_FORMULAS } from "@/lib/shopify/formulas";
import type { ShopifyDailyData, ShopifyDay, ShopifySkuRow } from "@/lib/shopify/types";
import { ErrorNote, WarnNote, useShopifyJson } from "./shopify-shared";
import { TopSkuTable, skuReportUrl } from "./shopify-sku-view";

/** Dùng chung công thức cộng kỳ với Dashboard Amazon: amazonFee = phí Shopify, returnCost = tiền hoàn. */
const toDashboardDay = (d: ShopifyDay): DashboardDay => ({
  date: d.date, revenue: d.revenue, quantity: d.units, orders: d.orders, adsFee: d.adsFee, basecost: d.baseCost,
  amazonFee: d.shopifyFee, tax: 0, promotion: 0, returnCost: -d.refund, profit: d.profit, netProfit: d.profit, revenueAds: 0, clicks: 0,
});

const COMPARE_BASES: CompareBase[] = ["prev", "yoy"];

export function ShopifyDashboardView({ refreshKey, onRefresh }: { refreshKey: number; onRefresh: () => void }) {
  const { data, error, loading } = useShopifyJson<ShopifyDailyData>("/api/shopify/daily", refreshKey);
  const [storeId, setStoreId] = useState<number | null>(null);
  const [storeMenuOpen, setStoreMenuOpen] = useState(false);
  const [dateRange, setDateRange] = useState<DateRange>({ startDate: "", endDate: "" });
  const [preset, setPreset] = useState<string | null>("this_month");
  const [compareBases, setCompareBases] = useState<CompareBase[]>(readSavedCompareBases);
  const [granularityChoice, setGranularity] = useState<DashboardChartGranularity | null>(null);

  // Mốc "hôm nay" = ngày mới nhất có giao dịch Shopify (giờ store), không theo lịch trễ của báo cáo Amazon
  const latest = data?.latestDate || new Date().toISOString().slice(0, 10);
  const firstDate = data?.days[0]?.date ?? latest;
  // "Tất cả thời gian" = từ ngày đầu tiên có dữ liệu
  // Kỳ chọn sẵn tính lại theo ngày mới nhất, để bấm tải lại là thấy luôn ngày vừa có
  const range = (preset && dashboardPresetRange(preset, latest)) || dateRange;
  const start = range.startDate || firstDate;
  const end = range.endDate || latest;
  const granularity = granularityChoice ?? dashboardChartGranularity(dashboardRangeUnit(start, end, preset), start, end);
  const primary = COMPARE_BASES.find((b) => compareBases.includes(b)) ?? null;

  const view = useMemo(() => {
    if (!data) return null;
    const source = storeId == null ? data.days : data.days.filter((d) => d.storeId === storeId);
    const days = source.map(toDashboardDay);
    const periodOf = (base: CompareBase | null) => resolveDashboardPeriods(start, end, latest, dashboardCompareMode(base));
    const main = periodOf(primary);
    const { startDate, endDate } = main.current;
    const bucketsFor = (base: CompareBase | null) => {
      const p = periodOf(base);
      if (granularity === "month") return monthBuckets(days, p.trendStartDate, endDate, base === "yoy" ? 12 : base ? 1 : 0);
      const points = Array.from({ length: inclusiveDayCount(startDate, endDate) }, (_, i) => {
        const date = addDays(startDate, i);
        const prevDate = p.previous ? addDays(p.previous.startDate, i) : null;
        return {
          ...seriesOf(date, summarizeRange(days, date, date)),
          compare: prevDate && prevDate <= p.previous!.endDate ? seriesOf(prevDate, summarizeRange(days, prevDate, prevDate)) : null,
        };
      });
      return aggregateTrend(points, granularity);
    };
    const slots: Partial<Record<CompareBase, CompareSlot>> = {};
    const preview: Partial<Record<CompareBase, string>> = {};
    for (const base of COMPARE_BASES) {
      const previous = periodOf(base).previous!;
      preview[base] = `${shortDate(previous.startDate)} – ${longDate(previous.endDate)}`;
      if (!compareBases.includes(base)) continue;
      const totals = summarizeRange(days, previous.startDate, previous.endDate);
      slots[base] = { field: base === primary ? "compare" : "compare2", totals: totals as CompareSlot["totals"], period: previous, empty: totals.days === 0 };
    }
    let buckets = bucketsFor(primary);
    if (compareBases.length > 1) {
      const second = new Map(bucketsFor("yoy").map((p) => [p.key, p]));
      buckets = buckets.map((p) => {
        const s = second.get(p.key);
        return s?.compare ? { ...p, compare2: s.compare, compare2RangeStart: s.compareRangeStart, compare2RangeEnd: s.compareRangeEnd } : p;
      });
    }
    const inRange = source.filter((d) => d.date >= startDate && d.date <= endDate);
    return {
      startDate, endDate, days, slots, preview, buckets,
      current: summarizeRange(days, startDate, endDate),
      previous: primary && !slots[primary]?.empty ? (slots[primary]?.totals as DashboardTotals | null) : null,
      missingCost: inRange.reduce((s, d) => s + d.missingCost, 0),
      byStore: data.stores
        .map((s) => ({ store: s, totals: summarizeRange(data.days.filter((d) => d.storeId === s.id).map(toDashboardDay), startDate, endDate) }))
        .filter((r) => (storeId == null || r.store.id === storeId) && r.totals.days > 0),
    };
  }, [data, storeId, start, end, latest, primary, compareBases, granularity]);

  const skuRange = { startDate: view?.startDate ?? start, endDate: view?.endDate ?? end };
  const skus = useShopifyJson<{ rows: ShopifySkuRow[] }>(skuReportUrl(skuRange, storeId), refreshKey);

  const toggleCompare = (base: CompareBase) => {
    const next = compareBases.includes(base) ? compareBases.filter((b) => b !== base) : [...compareBases, base];
    setCompareBases(next);
    try {
      localStorage.setItem(COMPARE_KEY, next.join(","));
    } catch {
      // trình duyệt chặn localStorage: chỉ mất phần ghi nhớ
    }
  };

  const defs: (Pick<KpiDef, "id" | "label" | "accent" | "icon" | "format" | "negativeRed"> & { of: (t: DashboardTotals) => number; note: string })[] = [
    { id: "revenue", note: SHOPIFY_FORMULAS.revenue, label: "Revenue", accent: "sky", icon: CurrencyDollarIcon, format: money, of: (t) => t.revenue },
    { id: "profit", note: SHOPIFY_FORMULAS.profit, label: "Profit", accent: "emerald", icon: CoinsIcon, format: money, negativeRed: true, of: (t) => t.profit },
    { id: "margin", note: "Profit ÷ Revenue.", label: "Margin", accent: "teal", icon: PercentIcon, format: pct, negativeRed: true, of: (t) => t.margin },
    { id: "units", note: "Số lượng bán, tính một lần cho mỗi đơn. Không tính Tip.", label: "Units", accent: "amber", icon: ShoppingBagIcon, format: (v) => int.format(Math.round(v)), of: (t) => t.quantity },
    { id: "ads", note: "Tổng chi phí quảng cáo lấy từ Meta, xem ở Import → Ads.", label: "Ads fee", accent: "rose", icon: MegaphoneIcon, format: money, of: (t) => t.adsFee },
    { id: "basecost", note: "Tổng NetPrice ở Import → Basecost, ghép theo mã đơn.", label: "Base cost", accent: "indigo", icon: PackageIcon, format: money, of: (t) => t.basecost },
    { id: "fee", note: "Tổng cột Fee của mọi giao dịch.", label: "Shopify fee", accent: "cyan", icon: ReceiptIcon, format: money, of: (t) => t.amazonFee },
    { id: "refund", note: "Tổng tiền hoàn cho khách, tính theo ngày hoàn.", label: "Refund", accent: "rose", icon: ChartPieSliceIcon, format: money, of: (t) => t.returnCost },
  ];
  const popover = (def: (typeof defs)[number]) => (
    <div className="space-y-1.5">
      <div className="text-[11px] font-semibold uppercase tracking-[0.05em] text-slate-500">{def.label}</div>
      {[["today", shortDate(latest)], ["this_month", `T${Number(latest.slice(5, 7))}/${latest.slice(0, 4)}`], ["this_year", latest.slice(0, 4)]].map(([id, label]) => {
        const range = dashboardPresetRange(id, latest)!;
        return (
          <div key={id} className="flex items-baseline justify-between gap-3 text-[13px]">
            <span className="text-slate-600">{label}</span>
            <span className="font-semibold tabular-nums text-slate-900">{def.format(def.of(summarizeRange(view!.days, range.startDate, range.endDate)))}</span>
          </div>
        );
      })}
      <p className="whitespace-normal border-t border-slate-200 pt-1.5 text-[12px] leading-snug text-slate-600">{def.note}</p>
    </div>
  );
  const colorOf = (id: number) => STORE_COLORS[Math.max(0, data?.stores.findIndex((s) => s.id === id) ?? 0) % STORE_COLORS.length];
  const th = "bg-slate-50 px-3 py-2 text-right !text-[13px] !font-bold !tracking-normal !text-slate-700";

  return (
    <div className="@container mx-auto max-w-[1480px] space-y-4">
      <div className="relative z-20 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Dashboard Shopify</h1>
          {view && data?.latestDate && (
            <p className="mt-0.5 text-[13px] text-slate-600">
              {shortDate(view.startDate)} – {longDate(view.endDate)} · Cập nhật đến {shortDate(data.latestDate)}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DropdownShell
            label={data?.stores.find((s) => s.id === storeId)?.name ?? "All Stores"}
            icon={<StorefrontIcon size={15} weight="bold" className={storeId ? "text-indigo-600" : "text-slate-500"} />}
            open={storeMenuOpen}
            setOpen={setStoreMenuOpen}
            align="left"
          >
            <MenuItem active={storeId == null} onClick={() => { setStoreId(null); setStoreMenuOpen(false); }}>All Stores</MenuItem>
            {data?.stores.map((s) => (
              <MenuItem key={s.id} active={storeId === s.id} onClick={() => { setStoreId(s.id); setStoreMenuOpen(false); }}>
                <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: colorOf(s.id) }} />
                {s.name}
              </MenuItem>
            ))}
          </DropdownShell>
          <PpcAmazonDatePicker
            value={view ? { startDate: view.startDate, endDate: view.endDate } : dateRange}
            onChange={(range, id) => { setDateRange(range); setPreset(id ?? null); setGranularity(null); }}
            maxDate={latest}
            anchorDate={latest}
            align="right"
            presets={OVERVIEW_DATE_PRESETS}
            compactOnMobile
          />
          <button type="button" onClick={onRefresh} disabled={loading} aria-label="Tải lại" title="Tải lại" className="grid size-[34px] cursor-pointer place-items-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:border-slate-300">
            <ArrowClockwiseIcon size={15} weight="bold" className={loading ? "animate-spin text-indigo-600" : ""} />
          </button>
        </div>
      </div>

      {error && <ErrorNote>{error}</ErrorNote>}
      {!view ? (error ? null : <DashboardSkeleton />) : (
        <>
          {view.current.revenue > 0 && (view.missingCost > 0 || view.current.adsFee === 0) && (
            <WarnNote>
              <b>Profit đang cao hơn thực tế:</b>{" "}
              {[
                view.missingCost > 0 ? `${view.missingCost} đơn chưa có base cost` : "",
                view.current.adsFee === 0 ? "chưa có chi phí ads" : "",
              ].filter(Boolean).join(", ")} trong kỳ này.
            </WarnNote>
          )}
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3 @min-[560px]:grid-cols-4 @min-[1240px]:grid-cols-8">
            {defs.map((def, i) => (
              <KpiCard
                key={def.id}
                kpi={{ ...def, value: def.of(view.current), ratio: view.previous ? changeRatio(def.of(view.current), def.of(view.previous)) : null, pick: () => null }}
                delay={i * 30}
                popover={popover(def)}
                showDelta={Boolean(view.previous)}
                compareLabel={primary ? compareLabel(primary) : ""}
              />
            ))}
          </div>
          <div className="grid gap-4 @min-[900px]:grid-cols-5">
            <div className="min-w-0 @min-[900px]:col-span-3">
              <TrendChart
                data={view.buckets}
                granularity={granularity}
                onGranularityChange={setGranularity}
                period={{ startDate: view.startDate, endDate: view.endDate }}
                current={view.current}
                slots={view.slots}
                onToggleCompare={toggleCompare}
                comparePreview={view.preview}
                delay={120}
              />
            </div>
            <div className="min-w-0 @min-[900px]:col-span-2">
              <Card delay={150} className="flex h-full flex-col p-5 max-sm:p-3">
                <h2 className="text-lg font-bold text-slate-900">Stores Performance</h2>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full border-separate border-spacing-0 text-left">
                    <thead>
                      <tr>
                        <th className={`${th} rounded-l-lg pl-4 !text-left`}>Store</th>
                        {["Revenue", "Units", "Profit", "Margin"].map((h) => <th key={h} className={th}>{h}</th>)}
                        <th className={`${th} rounded-r-lg pr-4`}>TACOS</th>
                      </tr>
                    </thead>
                    <tbody className="tabular-nums">
                      {view.byStore.length === 0 && <tr><td colSpan={6} className="py-10 text-center text-[13px] text-slate-500">Không có dữ liệu trong kỳ này</td></tr>}
                      {view.byStore.map(({ store, totals: t }) => (
                        <tr key={store.id} className="[&>td]:border-b [&>td]:border-slate-100 [&>td]:px-3 [&>td]:py-2.5 [&>td]:text-right">
                          <td className="!pl-4 !text-left">
                            <button type="button" onClick={() => setStoreId(storeId === store.id ? null : store.id)} className="inline-flex cursor-pointer items-center gap-2 font-semibold text-slate-900">
                              <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: colorOf(store.id) }} />
                              {store.name}
                            </button>
                          </td>
                          <td>{money(t.revenue)}</td>
                          <td>{int.format(t.quantity)}</td>
                          <td className={`font-bold ${profitTone(t.profit)}`}>{money(t.profit)}</td>
                          <td><MarginCell t={t} /></td>
                          <td className="!pr-4"><TacosCell t={t} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            </div>
          </div>
          <Card delay={180} className="p-5 max-sm:p-3">
            <h2 className="text-lg font-bold text-slate-900">Top SKU</h2>
            {skus.error && <ErrorNote>{skus.error}</ErrorNote>}
            <div className={`mt-2 overflow-x-auto ${skus.loading ? "opacity-70" : ""}`}>
              {skus.data && <TopSkuTable rows={skus.data.rows} limit={10} />}
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
