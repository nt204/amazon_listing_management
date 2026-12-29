"use client";

import { useMemo, useState } from "react";
import { SHOPIFY_FORMULAS, type ShopifyFormulaKey } from "@/lib/shopify/formulas";
import type { ShopifyDailyData, ShopifyDay } from "@/lib/shopify/types";
import { AccountingModuleSkeleton } from "@/components/accounting/accounting-skeleton";
import { ErrorNote, StoreSelect, amount2, controlClass, money2, useShopifyJson, viDate } from "./shopify-shared";
import { ShopifySheet, ratioColumns, type SheetColumn } from "./shopify-sheet";

type Totals = Pick<ShopifyDay, "revenue" | "units" | "adsFee" | "adsRevenue" | "baseCost" | "shopifyFee" | "refund" | "other" | "profit" | "missingCost">;
type DayRow = Totals & { date: string };
const KEYS = ["revenue", "units", "adsFee", "adsRevenue", "baseCost", "shopifyFee", "refund", "other", "profit", "missingCost"] as const;
const sum = (days: Totals[]): Totals => {
  const t = Object.fromEntries(KEYS.map((k) => [k, 0])) as Totals;
  for (const d of days) for (const k of KEYS) t[k] += d[k];
  return t;
};
type OpenMissing = (startDate: string, endDate: string) => void;

function MissingButton({ count, onClick }: { count: number; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title="Xem các đơn chưa có base cost"
      className="cursor-pointer rounded border border-amber-300 bg-amber-50 px-1.5 leading-tight text-amber-900 hover:bg-amber-100"
    >
      thiếu {count} đơn
    </button>
  );
}

function dayColumns(openMissing: OpenMissing): SheetColumn<DayRow>[] {
  // Chi phí hiện số âm như sheet kế toán
  const money = (id: ShopifyFormulaKey, label: string, get: (t: Totals) => number, width: number): SheetColumn<DayRow> => ({
    id, label, width, align: "right", note: SHOPIFY_FORMULAS[id], value: get, text: (r) => amount2(get(r)),
    total: (rows) => amount2(get(sum(rows))),
  });
  const cost = money("baseCost", "Base Cost", (t) => -t.baseCost, 200);
  // Chưa nhập base cost đơn nào thì không hiện 0.00 cho khỏi nhầm là giá vốn bằng 0
  const unknown = (t: Totals) => t.missingCost > 0 && !t.baseCost;
  return [
    { id: "date", label: "Date", width: 160, align: "center", className: "font-bold", value: (r) => r.date, text: (r) => viDate(r.date) },
    money("revenue", "Revenue", (t) => t.revenue, 120),
    {
      id: "units", label: "Quantity", width: 105, align: "right", note: SHOPIFY_FORMULAS.units, value: (r) => r.units, text: (r) => r.units.toLocaleString("en-US"),
      total: (rows) => sum(rows).units.toLocaleString("en-US"),
    },
    money("adsFee", "Ads Fee", (t) => -t.adsFee, 110),
    {
      ...cost,
      value: (r) => (unknown(r) ? null : -r.baseCost),
      text: (r) => (unknown(r) ? "" : amount2(-r.baseCost)),
      render: (r) => (
        <span className="inline-flex items-center gap-2">
          {r.missingCost > 0 && <MissingButton count={r.missingCost} onClick={() => openMissing(r.date, r.date)} />}
          {!unknown(r) && amount2(-r.baseCost)}
        </span>
      ),
      total: (rows, filtered) => {
        const t = sum(rows);
        const dates = rows.map((r) => r.date).sort();
        return (
          <span className="inline-flex items-center gap-2">
            {/* Đang lọc thì các ngày không liền nhau, mở theo khoảng ngày sẽ ra thừa đơn → chỉ hiện chữ */}
            {t.missingCost > 0 && (filtered ? <span className="text-amber-900">thiếu {t.missingCost} đơn</span> : <MissingButton count={t.missingCost} onClick={() => openMissing(dates[0], dates.at(-1)!)} />)}
            {!unknown(t) && <span>{cost.total!(rows, filtered)}</span>}
          </span>
        );
      },
    },
    money("shopifyFee", "Shopify Fee", (t) => -t.shopifyFee, 125),
    { ...money("refund", "Refund", (t) => t.refund, 110), className: "!text-black" },
    {
      ...money("profit", "Profit", (t) => t.profit, 120),
      className: "font-bold !text-black",
      result: (rows) => sum(rows).profit,
    },
    // Thứ tự như bảng theo ngày bên Amazon
    ...ratioColumns<DayRow>(["margin", "roi", "tacos", "acos"]),
  ];
}
const BY_MONTH = {
  columnId: "date",
  key: (r: DayRow) => r.date.slice(0, 7),
  label: (month: string) => `THÁNG ${Number(month.slice(5))}/${month.slice(0, 4)}`,
};

export function ShopifyDailyView({ refreshKey, onRefresh, onOpenMissing }: {
  refreshKey: number;
  onRefresh: () => void;
  onOpenMissing: (range: { startDate: string; endDate: string }, storeId: number | null) => void;
}) {
  const { data, error, loading } = useShopifyJson<ShopifyDailyData>("/api/shopify/daily", refreshKey);
  const [storeId, setStoreId] = useState<number | null>(null);
  const [yearChoice, setYear] = useState<string | null>(null);

  const years = useMemo(() => [...new Set((data?.days ?? []).map((d) => d.date.slice(0, 4)))].sort().reverse(), [data]);
  const year = yearChoice ?? years[0] ?? "";
  const rows = useMemo(() => {
    const byDate = new Map<string, ShopifyDay[]>();
    for (const d of data?.days ?? []) {
      if (d.date.startsWith(year) && (storeId == null || d.storeId === storeId)) byDate.set(d.date, [...(byDate.get(d.date) ?? []), d]);
    }
    return [...byDate].map(([date, list]): DayRow => ({ date, ...sum(list) }));
  }, [data, storeId, year]);
  const other = sum(rows).other;

  if (!data) return error ? <ErrorNote>{error}</ErrorNote> : <AccountingModuleSkeleton title="Đang tải số liệu Shopify..." cardsCount={0} />;
  return (
    <ShopifySheet
      storageKey="daily"
      title="Shopify - Tổng hợp"
      columns={dayColumns((startDate, endDate) => onOpenMissing({ startDate, endDate }, storeId))}
      rows={rows}
      rowKey={(r) => r.date}
      defaultSort={{ id: "date", dir: "desc" }}
      frozenThrough="date"
      groupBy={BY_MONTH}
      loading={loading}
      onRefresh={onRefresh}
      searchHint="Tìm ngày, số tiền"
      emptyText="Chưa có dữ liệu. Vào Import → Transaction để nhập file."
      filters={
        <>
          <StoreSelect stores={data.stores} value={storeId} onChange={setStoreId} />
          {years.length > 0 && (
            <select aria-label="Năm" value={year} onChange={(e) => setYear(e.target.value)} className={`${controlClass} cursor-pointer`}>
              {years.map((y) => <option key={y} value={y}>Năm {y}</option>)}
            </select>
          )}
        </>
      }
      notices={error && <ErrorNote>{error}</ErrorNote>}
      note={other !== 0 && (
        <>Khoản khác chưa tính vào Profit (thuế sàn, điều chỉnh…): <b className="tabular-nums text-slate-900">{money2(other)}</b>. Xem ở Import → Transaction.</>
      )}
    />
  );
}
