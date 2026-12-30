"use client";

import { useMemo, useState } from "react";
import { ClipboardTextIcon, TrashIcon, UploadSimpleIcon } from "@phosphor-icons/react";
import { PpcAmazonDatePicker, type DateRange } from "@/components/ppc/ppc-amazon-date-picker";
import type { SheetSort } from "@/lib/shopify/sheet";
import { SHOPIFY_SECTIONS, type ShopifyFeeRow, type ShopifyStore } from "@/lib/shopify/types";
import { ShopifyImportDialog, type PasteKind } from "./shopify-import-dialog";
import { ErrorNote, StatusBadge, StoreSelect, WarnNote, actionButtonClass, amount2, money2, statusLabel, useShopifyJson, viDate } from "./shopify-shared";
import { ShopifySheet, moneyColumn, textColumn, type SheetColumn } from "./shopify-sheet";

export type TableTab = "orders" | "transactions" | "ads" | "basecost" | "fees" | "skumap";
type Row = Record<string, unknown>;
type Col = SheetColumn<Row>;

const str = (key: string, label: string, width = 120): Col => textColumn(key, label, (r) => r[key] as string | null, { width });
const num = (key: string, label: string, width = 105): Col => moneyColumn(key, label, (r) => (r[key] as number | null) ?? null, { width });
const badge = (key: string, label: string, width = 125): Col =>
  textColumn(key, label, (r) => (r[key] ? statusLabel(r[key] as string) : ""), {
    width, align: "center", render: (r) => (r[key] ? <StatusBadge value={r[key] as string} /> : null),
  });
const date = (key: string, label: string, width = 145): Col => ({
  id: key, label, width,
  value: (r) => (r[key] as string) || null,
  text: (r) => (r[key] ? viDate(r[key] as string) : ""),
  filterText: (r) => (r[key] ? viDate((r[key] as string).slice(0, 10)) : ""),
});
const orderCol = (key: string): Col => textColumn(key, "Order", (r) => (r[key] ? `#${r[key]}` : ""), { width: 100 });
const fee = (r: Row) => r as unknown as ShopifyFeeRow;

const COLUMNS: Record<TableTab, Col[]> = {
  orders: [
    orderCol("order_code"), str("store", "Store", 105), date("at", "Created at"), badge("financial_status", "Thanh toán"), badge("fulfillment_status", "Giao hàng"),
    str("items", "SKU", 230), num("subtotal", "Subtotal"), num("shipping", "Shipping", 100), num("taxes", "Taxes", 85), num("discount", "Discount", 100),
    num("total", "Total", 95), num("refunded", "Refunded", 105),
  ],
  transactions: [
    date("at", "Transaction Date", 195), str("store", "Store", 105), badge("type", "Type", 170), orderCol("order_code"), str("card_brand", "Card", 130),
    num("amount", "Amount"), num("fee", "Fee", 85), num("net", "Net"), badge("payout_status", "Payout Status", 140), date("payout_date", "Payout Date", 130),
    {
      id: "presentment_amount", label: "Khách trả", width: 120, align: "right", value: (r) => r.presentment_amount as number | null,
      text: (r) => (r.presentment_amount == null ? "" : `${amount2(r.presentment_amount as number)} ${r.presentment_currency ?? ""}`),
    },
  ],
  ads: [date("at", "Date", 130), str("store", "Store"), str("campaign", "Campaign", 400), num("spend", "Ads Fee", 120),
    { ...num("revenue", "Ads Revenue", 140), note: "Giá trị đơn hàng Meta ghi nhận cho quảng cáo, dùng để tính ACOS." }],
  basecost: [
    textColumn("raw_code", "Order ID", (r) => `${r.raw_code}${r.is_reship ? ` (gửi lại của ${r.order_code})` : ""}`, { width: 230 }),
    str("store", "Store"), num("cost", "NetPrice", 120),
    { ...str("source", "Nguồn", 110), note: "Shopify = nhập ở trang này. FBM = lấy từ file xưởng đã nhập bên Accounting FBM." },
    textColumn("factory", "Xưởng", (r) => [r.factory, r.cancelled && "đã hủy"].filter(Boolean).join(" - "), { width: 150 }),
    {
      ...date("charged_on", "Ngày trừ vào Profit", 190),
      note: "Ngày thu tiền đầu tiên của đơn. Base cost của đơn được trừ vào Profit ngày này.",
      render: (r) => (r.charged_on ? viDate(r.charged_on as string) : <span className="font-semibold text-amber-700">Chưa có giao dịch</span>),
    },
  ],
  fees: [
    date("date", "Transaction", 130), str("storeName", "Store", 105), badge("type", "Type", 170), orderCol("orderCode"),
    textColumn("skus", "SKU", (r) => fee(r).skus.join(", "), { width: 230 }),
    num("amount", "Amount"), num("fee", "Fee", 85), num("net", "Net"), { ...num("revenue", "Revenue"), note: "Bằng Amount nếu là giao dịch Charge; loại khác là 0." },
    moneyColumn("baseCost", "Base Cost", (r) => fee(r).baseCost, {
      note: "Tổng NetPrice ở Import → Basecost có cùng mã đơn. Đơn thu tiền nhiều lần thì chỉ tính ở lần đầu.",
      text: (r) => (fee(r).missingCost ? "Chưa nhập" : fee(r).baseCost == null ? "" : amount2(fee(r).baseCost!)),
      render: (r) => (fee(r).missingCost ? <span className="font-semibold text-amber-700">Chưa nhập</span> : fee(r).baseCost == null ? null : amount2(fee(r).baseCost!)),
    }),
    textColumn("sup", "Sup", (r) => fee(r).sup.join(", "), { width: 120 }),
    textColumn("picMkt", "PIC MKT", (r) => fee(r).picMkt.join(", ")),
  ],
  skumap: [str("sku", "SKU", 240), str("store", "Store"), str("mockup", "Mockup", 160), str("pic_mkt", "PIC MKT", 140), str("pic_idea", "PIC Idea", 140)],
};
const FIRST: Record<TableTab, { sort: SheetSort; frozen: string }> = {
  orders: { sort: { id: "at", dir: "desc" }, frozen: "order_code" },
  transactions: { sort: { id: "at", dir: "desc" }, frozen: "at" },
  ads: { sort: { id: "at", dir: "desc" }, frozen: "at" },
  basecost: { sort: { id: "raw_code", dir: "desc" }, frozen: "raw_code" },
  fees: { sort: { id: "date", dir: "desc" }, frozen: "date" },
  skumap: { sort: { id: "sku", dir: "asc" }, frozen: "sku" },
};
/** Tải hết các dòng của kỳ đang chọn để lọc / sắp xếp trên toàn bộ, không chỉ trang đang xem. */
const MAX_ROWS = 20_000;
const NO_ROWS: Row[] = [];
const PASTE_TABS: Partial<Record<TableTab, PasteKind>> = { ads: "ads", basecost: "basecost", skumap: "skumap" };
const DATE_TABS = new Set<TableTab>(["orders", "transactions", "ads", "fees"]);
const SEARCH_HINT: Record<TableTab, string> = {
  orders: "Tìm mã đơn, SKU", transactions: "Tìm mã đơn, loại", ads: "Tìm campaign", basecost: "Tìm mã đơn",
  fees: "Tìm mã đơn, SKU, Sup, PIC", skumap: "Tìm SKU, mockup, PIC",
};
const DATE_PRESETS = ["all", "today", "yesterday", "this_week", "last_week", "this_month", "last_month", "this_year"];

export interface TablePreset { range: DateRange; storeId: number | null; missing: boolean }

export function ShopifyTableView({ tab, stores, preset, refreshKey, onChanged }: {
  tab: TableTab;
  stores: ShopifyStore[];
  preset: TablePreset | null;
  refreshKey: number;
  onChanged: () => void;
}) {
  const [storeId, setStoreId] = useState<number | null>(preset?.storeId ?? null);
  const [range, setRange] = useState<DateRange>(preset?.range ?? { startDate: "", endDate: "" });
  const [missing, setMissing] = useState(preset?.missing ?? false);
  const [dialog, setDialog] = useState<"file" | "paste" | null>(null);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");
  const paste = PASTE_TABS[tab] ?? null;

  const params = new URLSearchParams({ tab, limit: String(MAX_ROWS) });
  if (storeId) params.set("store_id", String(storeId));
  if (range.startDate) params.set("start_date", range.startDate);
  if (range.endDate) params.set("end_date", range.endDate);
  if (missing) params.set("missing", "1");
  const { data, error, loading } = useShopifyJson<{ rows: Row[]; total: number }>(`/api/shopify/rows?${params}`, refreshKey);

  const rows = useMemo(() => {
    if (tab !== "fees") return data?.rows ?? NO_ROWS;
    const names = new Map(stores.map((s) => [s.id, s.name]));
    return (data?.rows ?? []).map((r) => ({ ...r, storeName: names.get(r.storeId as number) }));
  }, [data, stores, tab]);

  const remove = async (row: Row) => {
    const label = tab === "ads" ? `ads ngày ${viDate(row.at as string)}` : tab === "basecost" ? `base cost ${row.raw_code} (${money2(row.cost as number)})` : `SKU ${row.sku}`;
    if (!window.confirm(`Xóa ${label}?`)) return;
    setActionError("");
    const res = await fetch("/api/shopify/entries", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: paste, id: row.id }),
    }).catch(() => null);
    if (res?.ok) {
      setNotice(`Đã xóa ${label}.`);
      onChanged();
    } else {
      const body = await res?.json().catch(() => null);
      setActionError(body?.error || "Không xóa được dòng này.");
    }
  };

  const addButton = tab !== "fees" && (
    <button type="button" onClick={() => setDialog(paste ? "paste" : "file")} className={actionButtonClass}>
      {paste ? <ClipboardTextIcon size={15} weight="bold" /> : <UploadSimpleIcon size={15} weight="bold" />}
      {paste ? "Dán từ Excel" : "Nhập file"}
    </button>
  );

  return (
    <>
      <ShopifySheet
        storageKey={tab}
        title={`Shopify - ${SHOPIFY_SECTIONS.find((x) => x.key === tab)?.label}`}
        columns={COLUMNS[tab]}
        rows={rows}
        rowKey={(r) => (r.id as string) ?? `${r.store_id}-${r.order_code}`}
        defaultSort={FIRST[tab].sort}
        frozenThrough={FIRST[tab].frozen}
        loading={loading}
        onRefresh={onChanged}
        searchHint={SEARCH_HINT[tab]}
        paged
        filters={
          <>
            <StoreSelect stores={stores} value={storeId} onChange={setStoreId} />
            {DATE_TABS.has(tab) && <PpcAmazonDatePicker value={range} onChange={(r) => setRange(r)} align="left" presets={DATE_PRESETS} compactOnMobile />}
            {tab === "fees" && (
              <label className="flex cursor-pointer items-center gap-1.5 text-[13px] font-semibold text-slate-700">
                <input type="checkbox" checked={missing} onChange={(e) => setMissing(e.target.checked)} />
                Chỉ đơn chưa có base cost
              </label>
            )}
          </>
        }
        actions={addButton}
        notices={
          <>
            {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[13px] font-semibold text-emerald-800">{notice}</p>}
            {(error || actionError) && <ErrorNote>{error || actionError}</ErrorNote>}
            {(data?.total ?? 0) > MAX_ROWS && (
              <WarnNote>Kỳ này có {data!.total.toLocaleString("en-US")} dòng, bảng chỉ tải {MAX_ROWS.toLocaleString("en-US")} dòng mới nhất. Chọn khoảng ngày ngắn hơn để lọc và cộng cho đủ.</WarnNote>
            )}
          </>
        }
        rowAction={paste ? (row) => row.source === "FBM" ? null : (
          <button type="button" onClick={() => void remove(row)} aria-label="Xóa dòng" title="Xóa dòng" className="cursor-pointer rounded p-1.5 text-slate-500 hover:bg-rose-50 hover:text-rose-600">
            <TrashIcon size={14} weight="bold" />
          </button>
        ) : undefined}
      />
      {dialog && (
        <ShopifyImportDialog
          stores={stores}
          defaultStoreId={storeId}
          paste={dialog === "paste" ? paste : null}
          onClose={() => setDialog(null)}
          onSaved={(message) => { setDialog(null); setNotice(message); setActionError(""); onChanged(); }}
        />
      )}
    </>
  );
}
