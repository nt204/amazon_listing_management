"use client";

import { useEffect, useState, type ReactNode } from "react";
import { ArrowClockwiseIcon } from "@phosphor-icons/react";
import { StoreSelect as AccountingStoreSelect } from "@/components/accounting/store-select";
import { AccountingTopProgressBar } from "@/components/accounting/accounting-skeleton";
import type { ShopifyStore } from "@/lib/shopify/types";

const usd2 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
/** Số tiền trong bảng kế toán: đủ 2 số lẻ; −0 hiện là 0. */
export const money2 = (v: number) => usd2.format(Math.round(v * 100) / 100 || 0);
const plain2 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Số trong bảng, không ký hiệu $ như các bảng Accounting; −0 hiện là 0.00. */
export const amount2 = (v: number) => plain2.format(Math.round(v * 100) / 100 || 0);
/** YYYY-MM-DD[ HH:MM] → DD/MM/YYYY[ HH:MM] */
export const viDate = (v: string) => `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)}${v.slice(10)}`;

/** Tải JSON theo url; đổi url / refreshKey thì giữ số cũ tới khi có số mới. */
export function useShopifyJson<T>(url: string, refreshKey = 0) {
  const key = `${url}#${refreshKey}`;
  const [state, setState] = useState<{ key: string; data: T | null; error: string | null }>({ key: "", data: null, error: null });
  useEffect(() => {
    const controller = new AbortController();
    fetch(url, { cache: "no-store", signal: controller.signal })
      .then(async (res) => {
        const body = await res.json().catch(() => null);
        // Đổi bộ lọc khi đang tải dở: phần thân bị hủy, không được coi là dữ liệu rỗng
        if (controller.signal.aborted) return;
        if (!res.ok || !body) throw new Error(body?.error || `Không tải được dữ liệu (${res.status})`);
        setState({ key, data: body as T, error: null });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setState((prev) => ({ key, data: prev.data, error: err instanceof Error ? err.message : "Không tải được dữ liệu" }));
      });
    return () => controller.abort();
  }, [url, key]);
  return { data: state.data, error: state.key === key ? state.error : null, loading: state.key !== key };
}

export const controlClass =
  "h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-[13px] font-semibold text-slate-800 shadow-2xs focus:border-amber-500 focus:outline-hidden";
export const primaryButtonClass =
  "inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-indigo-600 px-3 text-[13px] font-bold text-white hover:bg-indigo-700 disabled:cursor-default disabled:opacity-50";

const ALL_STORES = "__all__";
export function StoreSelect({ stores, value, onChange, allLabel = "Tất cả store" }: {
  stores: ShopifyStore[];
  value: number | null;
  onChange: (id: number | null) => void;
  /** null = bắt buộc chọn một store. */
  allLabel?: string | null;
}) {
  return (
    <AccountingStoreSelect
      stores={stores.map((s) => ({ id: String(s.id), name: s.name }))}
      value={value == null ? ALL_STORES : String(value)}
      onChange={(id) => onChange(id === ALL_STORES ? null : Number(id))}
      allOption={allLabel ? { id: ALL_STORES, name: allLabel } : undefined}
    />
  );
}

// ----------------- KHUNG BẢNG KIỂU ACCOUNTING -----------------

export const sheetTableClass = "acc-financial-table table-fixed border-separate border-spacing-0 text-left";
export const sheetHeadClass = "sticky top-0 z-20 select-none bg-[#ff9900] text-slate-950";
export const actionButtonClass =
  "inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 text-xs font-bold text-indigo-700 shadow-2xs transition hover:bg-indigo-100";

export function Toolbar({ children, actions, loading, onRefresh }: { children: ReactNode; actions?: ReactNode; loading: boolean; onRefresh: () => void }) {
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-300 bg-slate-200/70 p-2 shadow-2xs sm:p-2.5">
      <div className="flex flex-wrap items-center gap-2.5">{children}</div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 shadow-2xs transition-colors hover:bg-slate-50"
        >
          <ArrowClockwiseIcon size={15} className={loading ? "animate-spin text-amber-600" : "text-slate-600"} />
          Làm mới
        </button>
        {actions}
      </div>
    </div>
  );
}

/** Khung cuộn riêng của bảng: tiêu đề cam đứng yên khi cuộn, chân bảng luôn thấy. */
export function SheetFrame({ loading, footer, children }: { loading: boolean; footer?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-black bg-white">
      <div className="thin-scrollbar relative min-h-0 flex-1 overflow-auto">
        <AccountingTopProgressBar loading={loading} variant="amber" />
        {children}
      </div>
      {footer}
    </div>
  );
}
export function SheetFooter({ children }: { children: ReactNode }) {
  return <div className="shrink-0 border-t border-slate-300 bg-[#f8fafc] px-4 py-2 text-xs text-slate-600">{children}</div>;
}

const BADGE_TONES: Record<string, string> = {
  paid: "border-emerald-300 bg-emerald-50 text-emerald-800", fulfilled: "border-emerald-300 bg-emerald-50 text-emerald-800",
  charge: "border-emerald-300 bg-emerald-50 text-emerald-800",
  pending: "border-amber-300 bg-amber-50 text-amber-900", unfulfilled: "border-amber-300 bg-amber-50 text-amber-900",
  partial: "border-amber-300 bg-amber-50 text-amber-900", partially_paid: "border-amber-300 bg-amber-50 text-amber-900",
  scheduled: "border-sky-300 bg-sky-50 text-sky-800", in_transit: "border-sky-300 bg-sky-50 text-sky-800",
  refund: "border-rose-300 bg-rose-50 text-rose-800", refunded: "border-rose-300 bg-rose-50 text-rose-800",
  partially_refunded: "border-rose-300 bg-rose-50 text-rose-800", failed: "border-rose-300 bg-rose-50 text-rose-800",
};
export const statusLabel = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).replace(/_/g, " ");
export function StatusBadge({ value }: { value: string }) {
  return (
    <span className={`inline-block rounded border px-1.5 py-0.5 leading-tight ${BADGE_TONES[value] ?? "border-slate-300 bg-slate-50 text-slate-700"}`}>
      {statusLabel(value)}
    </span>
  );
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[13px] font-semibold text-rose-700">{children}</p>;
}
export function WarnNote({ children }: { children: ReactNode }) {
  return <p className="rounded-lg bg-amber-50 px-3 py-2 text-[13px] text-amber-900 ring-1 ring-amber-200">{children}</p>;
}
