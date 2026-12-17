"use client";

import { forwardRef, useEffect, useImperativeHandle, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowClockwiseIcon, CalculatorIcon, MagnifyingGlassIcon, XIcon } from "@phosphor-icons/react";
import type { FbmPwCostRow, FbmPwFactoryStatus, FbmPwMonth, FbmPwStatusCounts, FbmPwSup } from "@/lib/accounting/fbm-pw-db";
import { PaginationBar } from "./pagination-bar";
import { PpcAmazonDatePicker, type DateRange } from "@/components/ppc/ppc-amazon-date-picker";

// BASECOST FBM: Order ID + Total Fee (bảng dùng chung mọi store FBM, nhập file đơn xưởng / dán tay),
// chỉ hiện Order ID khớp đơn của store, thêm Ngày đặt / SKU / Số lượng nối từ Orders để lọc theo tháng.

export interface FbmPwCostViewRef {
  reload: () => void;
  /** Bộ lọc hiện tại để nút Xuất Excel xuất đúng phần đang xem. */
  exportQuery: () => string;
}

interface FbmPwCostViewProps {
  storeId: string;
  storeName?: string;
  tableZoom?: number;
  onOpenImport?: () => void;
}

interface FbmPwResponse {
  rows: FbmPwCostRow[];
  total: number;
  totalNetPrice: number;
  months: FbmPwMonth[];
  sups: FbmPwSup[];
  statusCounts: FbmPwStatusCounts;
  factoryStatuses: FbmPwFactoryStatus[];
}

const money = (value: number | null | undefined) =>
  value == null ? "—" : value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Status theo dòng file đơn xưởng; dòng của đơn gửi lại ghi kèm Order ID RS-
const statusTitle = (row: FbmPwCostRow) =>
  (row.statuses ?? []).map((s) => `${s.order_id}: ${s.status}${s.excluded ? " (không tính basecost)" : ""}`).join("\n");

// Đơn không tính basecost: có dòng đơn xưởng hủy / hoàn 100% và không còn dòng nào được tính (basecost = 0)
// hoặc đơn đã hủy trên Amazon
const notCounted = (row: FbmPwCostRow) => row.amz_cancelled || (Boolean(row.statuses?.some((s) => s.excluded)) && !row.total_fee);

function monthLabel(month: string | null) {
  if (!month) return "Chưa khớp đơn (mọi store)";
  const [y, m] = month.split("-");
  return `Tháng ${Number(m)}/${y}`;
}

export const FbmPwCostView = forwardRef<FbmPwCostViewRef, FbmPwCostViewProps>(function FbmPwCostView(
  { storeId, storeName, tableZoom = 100, onOpenImport },
  ref,
) {
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [month, setMonth] = useState("");
  const [sup, setSup] = useState("");
  const [status, setStatus] = useState("");
  const [costStatus, setCostStatus] = useState<"" | "imported" | "provisional">("");
  const [range, setRange] = useState<DateRange>({ startDate: "", endDate: "" });
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(100);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(timer);
  }, [search]);

  // Đổi store / bộ lọc thì quay về trang 1
  useEffect(() => setPage(1), [storeId, debouncedSearch, month, sup, status, costStatus, range, limit]);
  useEffect(() => {
    setMonth("");
    setSup("");
    setStatus("");
    setCostStatus("");
    setRange({ startDate: "", endDate: "" });
  }, [storeId]);

  const params = new URLSearchParams({ store_id: storeId });
  if (debouncedSearch.trim()) params.set("search", debouncedSearch.trim());
  if (month) params.set("month", month);
  if (sup) params.set("sup", sup);
  if (status) params.set("status", status);
  if (costStatus) params.set("cost_status", costStatus);
  if (range.startDate) params.set("from", range.startDate);
  if (range.endDate) params.set("to", range.endDate);

  const query = useQuery({
    queryKey: ["fbm-pw-costs", storeId, debouncedSearch, month, sup, status, costStatus, range.startDate, range.endDate, page, limit],
    queryFn: async () => {
      const res = await fetch(`/api/accounting/inventory/fbm-pw-costs?${params}&page=${page}&limit=${limit}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Không tải được Basecost FBM.");
      return data as FbmPwResponse;
    },
    enabled: !!storeId,
    placeholderData: keepPreviousData,
  });

  useImperativeHandle(ref, () => ({
    reload: () => void query.refetch(),
    exportQuery: () => params.toString(),
  }));

  const data = query.data;
  const rows = data?.rows ?? [];
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const loading = query.isLoading || (query.isFetching && !data);

  return (
    <>
      <div className="flex flex-wrap items-center gap-2.5 border-b border-slate-200 bg-slate-50 px-3 py-2.5">
        <div className="relative w-64 focus-within:w-72 transition-all duration-200">
          <MagnifyingGlassIcon size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="Tìm Order ID, SKU, tên file, Sup..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-7 py-1.5 text-sm text-slate-800 placeholder-slate-400 focus:border-indigo-500 focus:outline-hidden shadow-2xs"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-600 rounded cursor-pointer"
              title="Xoá tìm kiếm"
            >
              <XIcon size={13} weight="bold" />
            </button>
          )}
        </div>

        <select
          value={month}
          onChange={(e) => setMonth(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold text-slate-800 focus:border-indigo-500 focus:outline-hidden shadow-2xs cursor-pointer"
          title="Lọc theo tháng đặt hàng (nối từ Orders theo Order ID)"
        >
          <option value="">Tất cả tháng</option>
          {(data?.months ?? []).map((m) => (
            <option key={m.month ?? "none"} value={m.month ?? "none"}>
              {monthLabel(m.month)} · {m.rows.toLocaleString()} dòng · ${money(m.net_price)}
            </option>
          ))}
        </select>

        <select
          value={sup}
          onChange={(e) => setSup(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold text-slate-800 focus:border-indigo-500 focus:outline-hidden shadow-2xs cursor-pointer"
          title="Lọc theo nhà cung cấp (Sup trong Bảng mã FBM)"
        >
          <option value="">Tất cả Sup</option>
          {(data?.sups ?? []).map((s) => (
            <option key={s.sup ?? "none"} value={s.sup ?? "none"}>
              {s.sup ?? "Chưa có Sup"} · {s.rows.toLocaleString()} dòng · ${money(s.net_price)}
            </option>
          ))}
        </select>

        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold text-slate-800 focus:border-indigo-500 focus:outline-hidden shadow-2xs cursor-pointer"
          title="Lọc theo Status trong file đơn xưởng"
        >
          <option value="">Tất cả Status</option>
          {(data?.factoryStatuses ?? []).map((s) => (
            <option key={s.status ?? "none"} value={s.status ?? "none"} className={s.excluded ? "text-red-600" : undefined}>
              {s.status ?? "Chưa có Status"} · {s.rows.toLocaleString()} dòng
            </option>
          ))}
        </select>

        <select
          value={costStatus}
          onChange={(e) => setCostStatus(e.target.value as "" | "imported" | "provisional")}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold text-slate-800 focus:border-indigo-500 focus:outline-hidden shadow-2xs cursor-pointer"
          title="Lọc đơn đã import basecost chuẩn từ file Sup hoặc đơn đang tính basecost tạm tính"
        >
          <option value="">
            Tất cả loại Basecost ({(data?.statusCounts?.all ?? 0).toLocaleString()})
          </option>
          <option value="imported">
            Basecost chuẩn · File Sup ({(data?.statusCounts?.imported ?? 0).toLocaleString()})
          </option>
          <option value="provisional">
            Basecost tạm tính ({(data?.statusCounts?.provisional ?? 0).toLocaleString()})
          </option>
        </select>

        <PpcAmazonDatePicker value={range} onChange={(r) => setRange(r)} align="left" />

        <div className="ml-auto flex items-center gap-2.5 text-sm font-semibold text-slate-600">
          {query.isFetching && data && <ArrowClockwiseIcon size={16} className="animate-spin text-indigo-600" />}
          <span className="rounded-full border border-slate-300 bg-white px-3.5 py-1">
            {total.toLocaleString()} dòng
          </span>
          <span className="rounded-full border border-amber-300 bg-amber-50 px-3.5 py-1 text-amber-900">
            Tổng Total Fee: <strong className="font-black">${money(data?.totalNetPrice ?? 0)}</strong>
          </span>
        </div>
      </div>

      <div className="overflow-x-auto overflow-y-auto max-h-[calc(100vh-270px)] min-h-[480px] flex-1 scrollbar-thin [scrollbar-color:#94a3b8_#f1f5f9]">
        <div style={{ zoom: `${tableZoom}%` }} className="min-w-full">
          <table className="acc-inventory-data-grid min-w-max w-full border-separate border-spacing-0 text-left text-sm">
            <thead className="sticky top-0 z-30 bg-[#ff9900] text-slate-950 border-b-2 border-amber-600 shadow-xs">
              <tr className="acc-inventory-column-head text-xs font-semibold uppercase tracking-[0.04em] [&>th]:py-2.5 [&>th]:px-3 [&>th]:whitespace-nowrap [&>th]:border-r [&>th]:border-amber-600/30">
                <th className="w-14 text-center">STT</th>
                <th>Order ID</th>
                <th className="text-right">Total Fee</th>
                <th>Status</th>
                <th>Sup</th>
                <th>Ngày đặt</th>
                <th>SKU</th>
                <th className="text-right">Số lượng</th>
                <th>Nguồn</th>
                <th>Cập nhật</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={10} className="py-20 text-center text-slate-500 font-bold text-base">
                    <ArrowClockwiseIcon size={28} className="mx-auto mb-2 animate-spin text-indigo-600" />
                    Đang tải Basecost FBM của Store {storeName}...
                  </td>
                </tr>
              ) : query.isError ? (
                <tr>
                  <td colSpan={10} className="py-20 text-center text-rose-600 text-sm font-semibold">
                    {(query.error as Error).message}
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-20 text-center text-slate-500 text-sm">
                    <CalculatorIcon size={40} className="mx-auto mb-2 text-slate-400" />
                    {debouncedSearch || month || sup || costStatus ? (
                      "Không có dòng nào khớp bộ lọc."
                    ) : (
                      <>
                        Chưa có Basecost FBM khớp đơn của Store {storeName}.{" "}
                        {onOpenImport && (
                          <button type="button" onClick={onOpenImport} className="font-bold text-indigo-700 hover:underline cursor-pointer">
                            Nhập file
                          </button>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              ) : (
                rows.map((row, index) => (
                  <tr
                    key={row.order_id}
                    className={`group h-[34px] transition-colors whitespace-nowrap [&>td]:border-b [&>td]:border-slate-200 [&>td]:py-1.5 [&>td]:px-3 text-[13px] ${
                      notCounted(row)
                        ? "bg-red-50 hover:bg-red-100 text-red-700"
                        : "bg-white even:bg-[#f8fafc] hover:bg-amber-50/60 text-slate-800"
                    }`}
                  >
                    <td className="text-center font-medium text-slate-500 tabular-nums">{(page - 1) * limit + index + 1}</td>
                    <td className="font-mono text-[12px]">{row.order_id}</td>
                    <td className="text-right font-semibold tabular-nums">{money(row.total_fee)}</td>
                    <td
                      className="max-w-[300px] truncate"
                      title={[row.amz_cancelled ? "Đơn đã hủy trên Amazon (không tính basecost, doanh thu)" : "", statusTitle(row)].filter(Boolean).join("\n")}
                    >
                      {row.statuses?.length || row.amz_cancelled ? (
                        <span className="inline-flex items-center gap-1">
                          {row.amz_cancelled && (
                            <span className="inline-flex items-center rounded-md bg-red-100 px-1.5 py-0.5 text-[11px] font-semibold text-red-700">
                              Hủy trên Amazon
                            </span>
                          )}
                          {(row.statuses ?? []).map((s) => (
                            <span
                              key={s.order_id}
                              className={
                                s.excluded
                                  ? "inline-flex items-center rounded-md bg-red-100 px-1.5 py-0.5 text-[11px] font-semibold text-red-700"
                                  : "inline-flex items-center rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-600"
                              }
                            >
                              {s.order_id !== row.order_id && "RS · "}
                              {s.status}
                            </span>
                          ))}
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="font-medium text-slate-700">
                      {row.sup ? (
                        <span className="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                          {row.sup}
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="tabular-nums text-slate-600">{row.order_date ?? ""}</td>
                    <td className="font-semibold max-w-[260px] truncate" title={row.skus ?? ""}>{row.skus ?? ""}</td>
                    <td className="text-right tabular-nums">{row.quantity ?? ""}</td>
                    <td className="max-w-[280px] truncate text-slate-600" title={row.file_name ?? ""}>
                      {row.cost_status === "provisional" ? (
                        <span className="inline-flex items-center rounded-md bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">
                          Tạm tính (Bảng mã)
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5">
                          <span className="inline-flex items-center rounded-md bg-emerald-100 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                            Chuẩn
                          </span>
                          <span className="truncate">{row.source === "manual" ? "Nhập tay" : row.file_name ?? ""}</span>
                        </span>
                      )}
                    </td>
                    <td className="tabular-nums text-slate-500">{row.updated_at ?? "—"}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <PaginationBar
        page={page}
        totalPages={totalPages}
        totalItems={total}
        limit={limit}
        onPageChange={setPage}
        onLimitChange={setLimit}
        label="dòng"
      />
    </>
  );
});
