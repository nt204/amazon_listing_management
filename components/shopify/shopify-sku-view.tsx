"use client";

import { useState } from "react";
import { PpcAmazonDatePicker, type DateRange } from "@/components/ppc/ppc-amazon-date-picker";
import { SKU_FORMULAS } from "@/lib/shopify/formulas";
import type { ShopifySkuRow, ShopifyStore } from "@/lib/shopify/types";
import { ErrorNote, StoreSelect, amount2, money2, useShopifyJson } from "./shopify-shared";
import { ShopifySheet, moneyColumn, ratioColumns, textColumn, type SheetColumn } from "./shopify-sheet";

export function skuReportUrl(range: DateRange, storeId: number | null) {
  const params = new URLSearchParams();
  if (storeId) params.set("store_id", String(storeId));
  if (range.startDate) params.set("start_date", range.startDate);
  if (range.endDate) params.set("end_date", range.endDate);
  return `/api/shopify/skus?${params}`;
}
const skuName = (r: ShopifySkuRow) => r.sku || "Không gắn được SKU";

/** Bảng gọn ở Dashboard: các SKU bán nhiều nhất. */
export function TopSkuTable({ rows, limit }: { rows: ShopifySkuRow[]; limit: number }) {
  const heads = ["SKU", "Mockup", "PIC MKT", "Revenue", "Quantity", "Ads Fee", "Base Cost", "Shopify Fee", "Refund", "Profit"];
  return (
    <table className="w-full min-w-[960px] text-[13px] text-slate-900">
      <thead>
        <tr className="border-b border-slate-200">{heads.map((h, i) => <th key={h} className={`px-3 py-2 font-bold ${i > 2 ? "text-right" : "text-left"}`}>{h}</th>)}</tr>
      </thead>
      <tbody>
        {rows.length === 0 && <tr><td colSpan={heads.length} className="px-3 py-10 text-center text-slate-500">Không có dữ liệu trong kỳ này.</td></tr>}
        {rows.slice(0, limit).map((r) => (
          <tr key={`${r.storeId}|${r.sku}`} className="border-b border-slate-100 hover:bg-indigo-50/40 [&>td]:px-3 [&>td]:py-1.5">
            <td className="whitespace-nowrap font-semibold">{skuName(r)}</td>
            <td>{r.mockup || "—"}</td>
            <td>{r.picMkt || "—"}</td>
            {[money2(r.revenue), r.units, money2(-r.adsFee), money2(-r.baseCost), money2(-r.shopifyFee), money2(r.refund)].map((v, i) => (
              <td key={i} className="text-right tabular-nums">{v}</td>
            ))}
            <td className={`text-right font-bold tabular-nums ${r.profit < 0 ? "text-rose-600" : "text-emerald-700"}`}>{money2(r.profit)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const COLUMNS: SheetColumn<ShopifySkuRow>[] = [
  textColumn("sku", "SKU", skuName, { width: 250, className: "font-semibold" }),
  textColumn("mockup", "Mockup", (r) => r.mockup, { width: 130 }),
  textColumn("picMkt", "PIC MKT", (r) => r.picMkt, { width: 110 }),
  moneyColumn("revenue", "Revenue", (r) => r.revenue, { width: 115, note: SKU_FORMULAS.revenue }),
  {
    id: "units", label: "Quantity", width: 105, align: "right", note: SKU_FORMULAS.units, value: (r) => r.units, text: (r) => r.units.toLocaleString("en-US"),
    total: (rows) => rows.reduce((s, r) => s + r.units, 0).toLocaleString("en-US"),
  },
  moneyColumn("adsFee", "Ads Fee", (r) => -r.adsFee, { width: 105, note: SKU_FORMULAS.adsFee }),
  moneyColumn("baseCost", "Base Cost", (r) => -r.baseCost, { width: 115, note: SKU_FORMULAS.baseCost }),
  moneyColumn("shopifyFee", "Shopify Fee", (r) => -r.shopifyFee, { width: 125, note: SKU_FORMULAS.shopifyFee }),
  moneyColumn("refund", "Refund", (r) => r.refund, { width: 100, note: SKU_FORMULAS.refund }),
  moneyColumn("profit", "Profit", (r) => r.profit, {
    width: 115, note: SKU_FORMULAS.profit, className: "font-bold", render: (r) => <span className={`font-bold ${r.profit < 0 ? "text-rose-600" : ""}`}>{amount2(r.profit)}</span>,
  }),
  // Thứ tự như bảng SKU Monthly bên Amazon
  ...ratioColumns<ShopifySkuRow>(["tacos", "acos", "margin", "roi"]),
];
const NO_ROWS: ShopifySkuRow[] = [];

export function ShopifySkuView({ stores, refreshKey, onRefresh }: { stores: ShopifyStore[]; refreshKey: number; onRefresh: () => void }) {
  const [storeId, setStoreId] = useState<number | null>(null);
  const [range, setRange] = useState<DateRange>({ startDate: "", endDate: "" });
  const { data, error, loading } = useShopifyJson<{ rows: ShopifySkuRow[] }>(skuReportUrl(range, storeId), refreshKey);
  return (
    <ShopifySheet
      storageKey="skus"
      title="Shopify - Lọc SKU"
      columns={COLUMNS}
      rows={data?.rows ?? NO_ROWS}
      rowKey={(r) => `${r.storeId}|${r.sku}`}
      defaultSort={{ id: "revenue", dir: "desc" }}
      frozenThrough="sku"
      loading={loading}
      onRefresh={onRefresh}
      searchHint="Tìm SKU, mockup, PIC"
      paged
      filters={
        <>
          <StoreSelect stores={stores} value={storeId} onChange={setStoreId} />
          <PpcAmazonDatePicker value={range} onChange={setRange} align="left" presets={["all", "this_week", "last_week", "this_month", "last_month", "this_year"]} compactOnMobile />
        </>
      }
      notices={error && <ErrorNote>{error}</ErrorNote>}
      note="Đơn nhiều SKU: tiền, phí và base cost chia theo giá trị từng dòng. Ads gắn theo SKU có trong tên campaign."
    />
  );
}
