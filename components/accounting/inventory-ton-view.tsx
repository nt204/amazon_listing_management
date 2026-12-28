"use client";

import { forwardRef, useCallback, useDeferredValue, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { CalculatorIcon, CaretDownIcon, CaretUpIcon, MagnifyingGlassIcon, SlidersHorizontalIcon, XIcon } from "@phosphor-icons/react";
import type { InventoryTonResult, InventoryTonRow } from "@/lib/accounting/inventory-ton-db";
import { AGE_BUCKETS, AIS_BUCKETS, sumKnown } from "@/lib/accounting/aged-inventory";
import { ageLines, feeLines, formatVolume, projectedFeeLines, volumeLines, type InfoLine } from "@/lib/accounting/ton-info-lines";
import { getOptimizedThumbnailUrl } from "@/lib/image-client";
import { ColumnNote } from "./column-note";
import { PaginationBar } from "./pagination-bar";
import { StorageFeePlanModal } from "./storage-fee-plan-modal";
import { linesFromStock, type PlanLine } from "@/lib/accounting/storage-fee-plan";
import { ColumnManagerModal, type ColumnConfig } from "./column-manager-modal";

// Tab TỒN KHO dựa trên tab "TỒN" trong file <STORE> INVENTORY 2026.
// Công thức: lib/accounting/inventory-ton-db.ts.

export interface InventoryTonViewRef {
  reload: () => void;
}

interface Props {
  storeId: string;
  tableZoom?: number;
  stockOn: string;
  onStockDateChange: (date: string) => void;
}

type Fmt = "text" | "int" | "dec" | "money" | "info";
/** Cột gộp nhiều thông tin trong một ô: không phải một trường của dòng, vẽ bằng lines, sắp xếp theo sortBy */
type InfoKey = "volume_info" | "age_info" | "aged_fee_info" | "projected_fee_info";
type Key = keyof InventoryTonRow | InfoKey;

/** Số ngày ảnh AWD cũ hơn ảnh FBA (0 = cùng ngày / không có AWD). Crawler AWD hỏng thì cột AWD lặng lẽ lấy ảnh cũ
 *  (BOZSPACER 04/12/2026: Amazon đổi nút "AWD Reports" → "Reports", app hiện AWD của 02/12) → phải báo trên màn hình. */
function awdLagDays(stockDate?: string | null, awdDate?: string | null): number {
  if (!stockDate || !awdDate || awdDate >= stockDate) return 0;
  return Math.round((Date.parse(stockDate) - Date.parse(awdDate)) / 86_400_000);
}

const fmtDay = (iso: string) => iso.split("-").reverse().join("/");

interface Col {
  key: Key;
  label: string;
  width: number;
  fmt: Fmt;
  head: string;
  /** Màu nền ô dữ liệu cố định / chỉ khi > 0 (định dạng có điều kiện của sheet) */
  cellBg?: string;
  bgWhenPositive?: string;
  bold?: boolean;
  align?: "left" | "center" | "right";
  hint?: string;
  /** Chú thích hiện ngay khi rê chuột vào tiêu đề (thay cho hint) */
  note?: ReactNode;
  lines?: (row: InventoryTonRow) => InfoLine[];
  sortBy?: keyof InventoryTonRow;
}

const ORANGE = "#ff9900";
const YELLOW = "#ffff00";
const PEACH = "#fce5cd";
const CREAM = "#fff2cc";
const GREEN = "#b7e1cd";
const FROZEN = 4;
/** Vạch ngăn vùng cột khóa: đen 1px như tiêu đề; cần "!" vì luật .acc-ton-grid trong globals.css ép viền phần giá trị thành xám nhạt */
const FROZEN_DIVIDER = "border-r-black!";
const ROW_HEIGHT = 52;
const INFO_LINE_HEIGHT = 17;
const TOTAL_COLUMNS: (keyof InventoryTonRow)[] = [
  "ton_dau_nam", "gtri_dau_nam", "sl_di_hang", "tien_hang", "luong_ban", "ton",
  "fba_total", "awd_total", "total_amazon", "gtri_ton", "storage_next_month_usd",
  "storage_total_usd",
];
// Ẩn / hiện / sắp xếp / đổi tên cột (như Kế toán ngày) — lưu trên máy (localStorage)
const COLUMNS_STORAGE_KEY = "acc_inventory_ton_columns_v1";
interface ColPref {
  id: string;
  visible: boolean;
  label?: string;
}

function loadColPrefs(): ColPref[] | null {
  if (typeof window === "undefined") return null;
  try {
    const parsed = JSON.parse(localStorage.getItem(COLUMNS_STORAGE_KEY) || "null");
    return Array.isArray(parsed) ? (parsed as ColPref[]) : null;
  } catch {
    return null;
  }
}

/** Áp lựa chọn đã lưu lên danh sách cột: giữ thứ tự đã lưu, cột mới thêm chèn sau cột đứng trước nó; 4 cột đầu cố định. */
function applyColPrefs(cols: Col[], prefs: ColPref[] | null): { configs: ColumnConfig[]; shown: Col[] } {
  const byKey = new Map(cols.map((c) => [c.key as string, c]));
  const prefById = new Map((prefs ?? []).map((p) => [p.id, p]));
  const frozen = cols.slice(0, FROZEN);
  const order: Col[] = (prefs ?? []).map((p) => byKey.get(p.id)).filter((c): c is Col => !!c && !frozen.includes(c));
  cols.forEach((c, i) => {
    if (i < FROZEN || order.includes(c)) return;
    const prev = cols[i - 1];
    const at = prev ? order.indexOf(prev) : -1;
    order.splice(at >= 0 ? at + 1 : i < FROZEN + 1 ? 0 : order.length, 0, c);
  });
  const all = [...frozen, ...order];
  const configs: ColumnConfig[] = all.map((c, i) => {
    const pref = prefById.get(c.key);
    return {
      id: c.key,
      label: pref?.label || c.label,
      defaultLabel: c.label,
      visible: i < FROZEN || (pref?.visible ?? true),
      isFrozen: i < FROZEN,
      width: c.width,
      align: c.align,
    };
  });
  const shown = all
    .map((c, i) => ({ ...c, label: configs[i].label }))
    .filter((_, i) => configs[i].visible);
  return { configs, shown };
}
// Nền header là class Tailwind (không chỉ style) — luật .acc-black-grid trong globals.css tô trắng mọi th không có class bg-*.
const HEAD_BG: Record<string, string> = {
  [ORANGE]: "bg-[#ff9900]",
  [YELLOW]: "bg-[#ffff00]",
  [PEACH]: "bg-[#fce5cd]",
};

const VOLUME_NOTE = (
  <>
    <p>Thể tích 1 cái / tổng số hàng sẵn bán (Available) ở FBA, không tính hàng đang gửi tới hoặc đang giữ. 1 cu.ft khoảng 28 lít.</p>
    <p>Cân nặng 1 cái theo Amazon, dùng để tính Removal fee.</p>
  </>
);
const STOCKOUT_NOTE = (
  <>
    <p>Hàng trong kho (FBA + AWD) ÷ số bán mỗi ngày của 14 ngày gần nhất, có chỉnh theo mùa năm trước.</p>
    <p>Không cộng hàng đang gửi tới kho.</p>
  </>
);
const AGE_NOTE = <p>Số ngày nằm kho: số cái. Ví dụ “181–270: 31” là 31 cái đã nằm 181–270 ngày.</p>;
const AIS_RATE_TABLE = (
  <table className="w-full">
    <tbody>
      {AIS_BUCKETS.map((b) => (
        <tr key={b.key}>
          <td className="whitespace-nowrap pr-3">{b.label} ngày</td>
          <td className="whitespace-nowrap">{b.rate}</td>
        </tr>
      ))}
    </tbody>
  </table>
);
const FEE_NOTE = (
  <>
    <p>Phí Amazon thu thêm mỗi tháng, chỉ cho hàng nằm kho từ 181 ngày = số cái × volume 1 cái × đơn giá:</p>
    {AIS_RATE_TABLE}
  </>
);
const PROJECTED_FEE_NOTE = (
  <>
    <p>Nếu toàn bộ hàng sẵn bán nằm tới mốc đó thì mỗi tháng bị thu bao nhiêu.</p>
    <p>= Tổng volume × đơn giá lưu kho thường (tháng 1–9 $0.78, tháng 10–12 $2.40 mỗi cu.ft, lấy theo tháng đang xem). Từ 181 ngày cộng thêm:</p>
    {AIS_RATE_TABLE}
  </>
);
const REMOVAL_NOTE = (
  <>
    <p>Phí Amazon thu khi rút hoặc hủy hàng khỏi kho FBA, tính theo cân nặng.</p>
    <p>Tổng = phí 1 cái × số hàng sẵn bán (Available). Trống là Amazon chưa có cân nặng.</p>
  </>
);
const LIQUIDATION_NOTE = (
  <>
    <p>Tiền còn lại nếu bán thanh lý hết hàng sẵn bán (Available). Số âm là lỗ.</p>
    <p>1 cái = 5% giá bán − 15% Amazon thu trên số đó − phí xử lý theo cân nặng. Trống là thiếu giá bán hoặc cân nặng.</p>
  </>
);
const totalNote = (month: number) => <p>Ước tính tháng {month} = phí lưu kho thường (FBA + AWD) + phí hàng trên 180 ngày.</p>;

function buildColumns(year: number, stockMonth: number, nextMonthLabel: string): Col[] {
  return [
    { key: "product_type", label: "Product Type", width: 130, fmt: "text", head: ORANGE, align: "center" },
    { key: "mockup_url", label: "Mockup", width: 72, fmt: "text", head: ORANGE, align: "center" },
    { key: "sku", label: "SKU", width: 160, fmt: "text", head: ORANGE, bold: true, align: "left" },
    { key: "asin", label: "ASIN", width: 112, fmt: "text", head: ORANGE, align: "left" },
    { key: "ton_dau_nam", label: `Hàng tồn 1/1/${year}`, width: 86, fmt: "int", head: ORANGE, cellBg: CREAM, align: "center",
      hint: `Tồn đầu kỳ tháng 1/${year} của Basecost Tháng (nạp từ tab TỒN của sheet)` },
    { key: "gtri_dau_nam", label: "Tổng giá trị tồn đầu năm", width: 104, fmt: "money", head: ORANGE, align: "right",
      hint: "= Hàng tồn 1/1 × Trung bình giá 1/1" },
    { key: "sl_di_hang", label: "SL ĐI HÀNG /NĂM", width: 86, fmt: "int", head: ORANGE, align: "right",
      hint: "= Tổng Quantity của SKU ở Chi Tiết Đi Hàng" },
    { key: "tien_hang", label: "TIỀN HÀNG/NĂM", width: 112, fmt: "money", head: ORANGE, bgWhenPositive: GREEN, align: "center",
      hint: "= Tổng Total Basecost của SKU ở Chi Tiết Đi Hàng" },
    { key: "luong_ban", label: "LƯỢNG BÁN /NĂM", width: 80, fmt: "int", head: ORANGE, align: "right",
      hint: "= Tổng hàng ra kho các tháng trong năm (SL bán − Return + Adjustment + Removal, từ file thô Amazon)" },
    { key: "ton", label: "TỒN", width: 76, fmt: "int", head: ORANGE, align: "right", hint: "= Hàng tồn 1/1 + SL đi hàng − Lượng bán" },
    { key: "fba_total", label: "Inventory (FBA)", width: 96, fmt: "int", head: YELLOW, align: "right",
      hint: "Tồn FBA ngày đang xem = Available + Inbound + Reserved (báo cáo FBA Inventory), cộng theo ASIN" },
    { key: "awd_total", label: "AWD", width: 86, fmt: "int", head: YELLOW, align: "right",
      hint: "Tồn AWD ngày đang xem = Available + Inbound + Reserved (AWD inventory report), cộng theo ASIN" },
    { key: "total_amazon", label: "Total (AMAZON)", width: 96, fmt: "int", head: YELLOW, cellBg: YELLOW, align: "right",
      hint: "= Inventory (FBA) + AWD" },
    { key: "gtri_ton", label: "Tổng giá trị tồn", width: 104, fmt: "money", head: YELLOW, align: "right", hint: "= Total (AMAZON) × Basecost TB/năm (Tiền hàng ÷ SL đi hàng; chưa đi hàng thì lấy giá 1/1)" },
    { key: "volume_info", label: "Volume 1 cái / tổng (cu.ft), cân nặng 1 cái (lb)", width: 112, fmt: "info", head: YELLOW, align: "left", lines: volumeLines, sortBy: "storage_volume", note: VOLUME_NOTE },
    { key: "age_info", label: "Số ngày lưu kho (cái)", width: 108, fmt: "info", head: YELLOW, align: "left", lines: ageLines, sortBy: "units_over_180",
      note: AGE_NOTE },
    { key: "aged_fee_info", label: "Phí lưu kho tháng (hàng >180 ngày)", width: 124, fmt: "info", head: YELLOW, align: "left", lines: feeLines, sortBy: "aged_surcharge_usd",
      note: FEE_NOTE },
    { key: "projected_fee_info", label: "Phí lưu kho quá hạn dự kiến", width: 124, fmt: "info", head: YELLOW, align: "left", lines: projectedFeeLines, sortBy: "storage_volume",
      note: PROJECTED_FEE_NOTE },
    { key: "removal_fee_total", label: "Removal fee 1 cái / tổng", width: 132, fmt: "money", head: YELLOW, align: "right",
      note: REMOVAL_NOTE },
    { key: "liquidation_fee_total", label: "Tiền thanh lý nhận về 1 cái / tổng", width: 136, fmt: "money", head: YELLOW, align: "right",
      note: LIQUIDATION_NOTE },
    { key: "storage_total_usd", label: `Tổng phí lưu kho T${stockMonth}`, width: 118, fmt: "money", head: YELLOW, bold: true, align: "right",
      note: totalNote(stockMonth) },
    { key: "storage_next_month_usd", label: `Phí lưu kho ${nextMonthLabel}`, width: 118, fmt: "money", head: YELLOW, align: "right",
      hint: `Dự báo phí lưu kho ${nextMonthLabel} (tháng sau) theo tồn ngày đang xem và đơn giá của tháng đó (chưa gồm phí hàng >180 ngày)` },
    { key: "stockout_date", label: "Ngày dự kiến hết hàng", width: 126, fmt: "text", head: YELLOW, align: "center",
      note: STOCKOUT_NOTE },
  ];
}

const intFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const decFmt = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function formatValue(value: unknown, fmt: Fmt): string {
  if (fmt === "text") return value == null ? "" : String(value);
  if (value == null || value === "") return "";
  const n = Number(value);
  if (!Number.isFinite(n)) return "";
  if (fmt === "int") return intFmt.format(n);
  if (fmt === "dec") return decFmt.format(n);
  return `${n < 0 ? "-" : ""}$${decFmt.format(Math.abs(n))}`;
}

export const InventoryTonView = forwardRef<InventoryTonViewRef, Props>(function InventoryTonView({ storeId, tableZoom = 100, stockOn, onStockDateChange }, ref) {
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(50);
  const [pagination, setPagination] = useState<{ rows: InventoryTonRow[]; page: number } | null>(null);
  const deferredSearch = useDeferredValue(search);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [statusFilter, setStatusFilter] = useState("");
  const [sort, setSort] = useState<{ key: Key; dir: 1 | -1 } | null>(null);

  const query = useQuery({
    queryKey: ["accounting-inventory-ton", "v2", storeId, stockOn],
    enabled: !!storeId,
    placeholderData: (prev) => prev,
    queryFn: async (): Promise<InventoryTonResult> => {
      const params = new URLSearchParams({ store_id: storeId });
      if (stockOn) params.set("date", stockOn);
      const res = await fetch(`/api/accounting/inventory/ton?${params}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Không tải được tab TỒN");
      return data;
    },
  });

  useImperativeHandle(ref, () => ({ reload: () => void query.refetch() }), [query]);

  const year = query.data?.year ?? new Date().getFullYear();
  const { stockMonth, nextMonthLabel } = useMemo(() => {
    const d = query.data?.stockDate || stockOn || "";
    const now = new Date();
    const y = d.length >= 4 ? Number(d.slice(0, 4)) : now.getFullYear();
    const m = d.length >= 7 ? Number(d.slice(5, 7)) : now.getMonth() + 1;
    const nextMonthLabel = m === 12 ? `T1/${y + 1}` : `T${m + 1}`;
    return { stockMonth: m, nextMonthLabel };
  }, [query.data?.stockDate, stockOn]);
  const allColumns = useMemo(() => buildColumns(year, stockMonth, nextMonthLabel), [year, stockMonth, nextMonthLabel]);
  const [colPrefs, setColPrefs] = useState<ColPref[] | null>(loadColPrefs);
  const [noteAt, setNoteAt] = useState<{ key: Key; anchor: DOMRect } | null>(null);
  const closeNote = useCallback(() => setNoteAt(null), []);
  const [showColumnModal, setShowColumnModal] = useState(false);
  const [showPlan, setShowPlan] = useState(false);
  // Theo store: đổi store thì bảng dự toán trống lại
  const [plan, setPlan] = useState<{ storeId: string; lines: PlanLine[] }>({ storeId, lines: [] });
  const planLines = plan.storeId === storeId ? plan.lines : [];
  const { configs: columnConfigs, shown: columns } = useMemo(() => applyColPrefs(allColumns, colPrefs), [allColumns, colPrefs]);
  const saveColumns = (next: ColumnConfig[] | null) => {
    const prefs = next
      ? next.filter((c) => !c.isCustom).map((c) => ({ id: c.id, visible: c.visible, ...(c.label !== c.defaultLabel ? { label: c.label } : {}) }))
      : null;
    setColPrefs(prefs);
    if (prefs) localStorage.setItem(COLUMNS_STORAGE_KEY, JSON.stringify(prefs));
    else localStorage.removeItem(COLUMNS_STORAGE_KEY);
  };

  const statuses = useMemo(
    () => [...new Set((query.data?.rows ?? []).map((r) => r.status?.trim()).filter(Boolean) as string[])].sort(),
    [query.data],
  );

  const rows = useMemo(() => {
    const term = deferredSearch.trim().toLowerCase();
    let list = (query.data?.rows ?? []).filter((r) => {
      if (statusFilter && (r.status?.trim() || "") !== statusFilter) return false;
      if (!term) return true;
      return [r.sku, r.asin, r.product_type, r.brand].some((v) => v?.toLowerCase().includes(term));
    });
    if (sort) {
      const { dir } = sort;
      const key = (allColumns.find((c) => c.key === sort.key)?.sortBy ?? sort.key) as keyof InventoryTonRow;
      list = [...list].sort((a, b) => {
        const x = a[key];
        const y = b[key];
        if (typeof x === "number" || typeof y === "number") return (Number(x ?? 0) - Number(y ?? 0)) * dir;
        return String(x ?? "").localeCompare(String(y ?? "")) * dir;
      });
    }
    return list;
  }, [query.data, deferredSearch, statusFilter, sort, allColumns]);

  const totalPages = Math.max(1, Math.ceil(rows.length / limit));
  const page = pagination?.rows === rows ? Math.min(pagination.page, totalPages) : 1;
  const pageRows = rows.slice((page - 1) * limit, page * limit);
  const pageRowsKey = pageRows.map((r) => r.id).join();
  const totals = useMemo(() => {
    const sums: Partial<Record<Key, number>> = {};
    for (const key of TOTAL_COLUMNS) {
      sums[key] = rows.reduce((sum, row) => sum + (Number(row[key]) || 0), 0);
    }
    // Không dòng nào có cân nặng thì để trống, không hiện 0
    for (const key of ["removal_fee_total", "liquidation_fee_total"] as const) {
      sums[key] = sumKnown(rows.map((row) => row[key])) ?? undefined;
    }
    return sums;
  }, [rows]);

  const leftOffsets = useMemo(() => {
    const out: number[] = [];
    let x = 0;
    columns.forEach((c, i) => {
      out[i] = x;
      if (i < FROZEN) x += c.width;
    });
    return out;
  }, [columns]);

  // Ô gộp nhiều dòng → dòng của bảng cao theo ô dài nhất đang hiện
  const noteCol = noteAt && columns.find((c) => c.key === noteAt.key);
  const infoColumns = columns.filter((c) => c.lines);
  const rowHeight = (row: InventoryTonRow) =>
    Math.max(ROW_HEIGHT, ...infoColumns.map((c) => c.lines!(row).length * INFO_LINE_HEIGHT + 17));
  const heightKey = infoColumns.map((c) => c.key).join();
  // Không dòng nào có số thật thì để trống, không hiện 0
  const infoTotals = useMemo(() => {
    const total = (keys: (keyof InventoryTonRow)[]) => sumKnown(rows.flatMap((r) => keys.map((k) => r[k] as number | null)));
    const volume = total(["storage_volume"]);
    return {
      volume_info: volume == null ? "" : formatVolume(volume),
      age_info: formatValue(total(AGE_BUCKETS.map((b) => b.key)), "int"),
      aged_fee_info: formatValue(total(AIS_BUCKETS.map((b) => b.key)), "money"),
      // Mỗi mốc là một giả định riêng, không cộng lại với nhau
      projected_fee_info: "",
    } satisfies Record<InfoKey, string>;
  }, [rows]);

  const scale = tableZoom / 100;
  // The scroll container measures zoomed pixels, while spacer rows are inside the zoomed table.
  const virtualizer = useVirtualizer({
    count: pageRows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => rowHeight(pageRows[index]) * scale,
    overscan: 8,
  });
  useEffect(() => {
    virtualizer.measure();
  }, [scale, virtualizer, pageRowsKey, heightKey]);
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [storeId, deferredSearch, statusFilter, sort, page, limit, stockOn]);

  const visibleRows = virtualizer.getVirtualItems();
  const firstRow = visibleRows[0];
  const lastRow = visibleRows.at(-1);
  const topSpacer = (firstRow?.start ?? 0) / scale;
  const bottomSpacer = (virtualizer.getTotalSize() - (lastRow?.end ?? 0)) / scale;
  const spacer = (height: number) => height > 0 && (
    <tr aria-hidden="true">
      <td colSpan={columns.length} className="border-0! p-0!" style={{ height }} />
    </tr>
  );

  const toggleSort = (key: Key) =>
    setSort((prev) => (prev?.key === key ? (prev.dir === 1 ? { key, dir: -1 } : null) : { key, dir: 1 }));

  return (
    <div className="flex flex-col flex-1 min-h-0">
      {/* Thanh công cụ của tab */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2">
        <div className="relative w-52 focus-within:w-64 transition-all duration-200">
          <MagnifyingGlassIcon size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="Tìm SKU, ASIN, Loại SP..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-7 py-1 text-xs text-slate-800 placeholder-slate-400 focus:border-indigo-500 focus:outline-hidden shadow-2xs"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-600 rounded cursor-pointer"
              title="Xoá tìm kiếm"
            >
              <XIcon size={12} weight="bold" />
            </button>
          )}
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-slate-700 focus:border-indigo-500 focus:outline-hidden cursor-pointer shadow-2xs"
        >
          <option value="">Tất cả Trạng thái</option>
          {statuses.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => setShowColumnModal(true)}
          className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors shadow-2xs cursor-pointer"
        >
          <SlidersHorizontalIcon size={14} className="text-slate-600" />
          <span>Tùy chỉnh cột</span>
        </button>
        <button
          type="button"
          disabled={!query.data}
          onClick={() => {
            // Đang tìm ra đúng một SKU thì điền sẵn SKU đó
            if (!planLines.length && search.trim() && rows.length === 1) setPlan({ storeId, lines: linesFromStock(rows[0]) });
            setShowPlan(true);
          }}
          className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors shadow-2xs cursor-pointer"
        >
          <CalculatorIcon size={14} className="text-slate-600" />
          <span>Dự toán phí</span>
        </button>
        {/* Ngày xem tồn Amazon: mặc định mới nhất */}
        <div className="ml-auto flex items-center gap-1.5 text-xs font-semibold text-slate-600">
          {awdLagDays(query.data?.stockDate, query.data?.awdDate) > 1 && query.data?.awdDate && (
            <span
              role="status"
              className="mr-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-bold text-amber-800"
              title={`Cột AWD đang dùng số ngày ${fmtDay(query.data.awdDate)}, cũ hơn FBA (${fmtDay(query.data.stockDate)}) ${awdLagDays(query.data.stockDate, query.data.awdDate)} ngày vì chưa tải được báo cáo AWD mới. Total (AMAZON) có thể sai: hàng đã chuyển AWD → FBA sau ngày ${fmtDay(query.data.awdDate)} bị đếm cả hai cột, số "đang về AWD" cũ vẫn còn.`}
            >
              ⚠ AWD: số ngày {fmtDay(query.data.awdDate)}, chưa cập nhật
            </span>
          )}
          <span>Xem tồn ngày</span>
          <input
            type="date"
            value={stockOn || query.data?.stockDate || ""}
            max={new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10)}
            onChange={(e) => onStockDateChange(e.target.value)}
            className="h-8 rounded-lg border border-slate-300 bg-white px-2 text-xs font-bold text-slate-800 shadow-2xs focus:border-indigo-500 focus:outline-hidden"
          />
          {stockOn && (
            <button
              type="button"
              onClick={() => onStockDateChange("")}
              className="cursor-pointer rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
              title="Về tồn mới nhất"
            >
              <XIcon size={14} weight="bold" />
            </button>
          )}
        </div>
      </div>

      {query.isError ? (
        <div className="p-6 text-sm font-semibold text-rose-600">{(query.error as Error).message}</div>
      ) : query.isLoading ? (
        <div className="p-6 text-sm text-slate-500">Đang tải tab TỒN...</div>
      ) : (
        <div ref={scrollRef} className="flex-1 min-h-0 overflow-auto [overflow-anchor:none]">
          <table
            aria-rowcount={pageRows.length + (pageRows.length ? 2 : 1)}
            className="acc-inventory-data-grid acc-ton-grid border-separate border-spacing-0 text-[13px] text-slate-900"
            style={{ zoom: scale, tableLayout: "fixed", width: columns.reduce((s, c) => s + c.width, 0) }}
          >
            <colgroup>
              {columns.map((c) => (
                <col key={c.key} style={{ width: c.width }} />
              ))}
            </colgroup>
            <thead className="sticky top-0 z-20">
              <tr className="acc-inventory-column-head">
                {columns.map((c, i) => {
                  const frozen = i < FROZEN;
                  const sorted = sort?.key === c.key ? sort.dir : 0;
                  return (
                    <th
                      key={c.key}
                      onClick={() => toggleSort(c.key)}
                      title={c.hint}
                      onMouseEnter={c.note ? (e) => setNoteAt({ key: c.key, anchor: e.currentTarget.getBoundingClientRect() }) : undefined}
                      onMouseLeave={c.note ? closeNote : undefined}
                      className={`${HEAD_BG[c.head]} h-[72px] cursor-pointer select-none border-b border-r border-slate-400 px-1.5 text-[13px] font-bold leading-tight text-black ${frozen ? "sticky z-30" : ""} ${
                        i === FROZEN - 1 ? FROZEN_DIVIDER : ""
                      }`}
                      style={{ left: frozen ? leftOffsets[i] : undefined, textAlign: c.key === "sku" ? "left" : "center" }}
                    >
                      <span className="inline-flex items-center gap-0.5">
                        {c.label}
                        {sorted === 1 ? <CaretUpIcon size={10} weight="bold" /> : sorted === -1 ? <CaretDownIcon size={10} weight="bold" /> : null}
                      </span>
                    </th>
                  );
                })}
              </tr>
              {rows.length > 0 && (
                <tr aria-label="Tổng toàn bộ kết quả lọc">
                  {columns.map((col, index) => (
                    <td
                      key={col.key}
                      className={`border-b border-r bg-[#fff2cc] px-1.5 py-1.5 font-bold tabular-nums ${index < FROZEN ? "sticky z-10" : ""} ${index === FROZEN - 1 ? FROZEN_DIVIDER : ""}`}
                      style={{ left: index < FROZEN ? leftOffsets[index] : undefined, textAlign: col.align }}
                    >
                      {col.key === "sku" ? "Tổng" : col.lines ? infoTotals[col.key as InfoKey] : formatValue(totals[col.key as keyof InventoryTonRow], col.fmt)}
                    </td>
                  ))}
                </tr>
              )}
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={columns.length} className="p-6 text-center text-sm text-slate-500">
                    Không có SKU nào.
                  </td>
                </tr>
              ) : (
                <>
                {spacer(topSpacer)}
                {visibleRows.map(({ index }) => {
                  const r = pageRows[index];
                  return (
                  <tr key={r.id} aria-rowindex={index + 3} className="group">
                    {columns.map((c, i) => {
                      const frozen = i < FROZEN;
                      const raw = c.lines ? null : r[c.key as keyof InventoryTonRow];
                      const positive = c.bgWhenPositive && Number(raw) > 0;
                      const bg = c.cellBg ?? (positive ? c.bgWhenPositive : "#ffffff");
                      const negative = c.fmt !== "text" && Number(raw) < 0;
                      let content: ReactNode = formatValue(raw, c.fmt);
                      if (c.lines) {
                        content = c.lines(r).map((l, n) => (
                          <div key={n} className="whitespace-nowrap" style={{ lineHeight: `${INFO_LINE_HEIGHT}px` }}>
                            {l.label && <span className="text-slate-700">{l.label}: </span>}
                            <span className="font-semibold">{l.value}</span>
                          </div>
                        ));
                      }
                      const perUnit = c.key === "removal_fee_total" ? r.removal_fee_unit : c.key === "liquidation_fee_total" ? r.liquidation_fee_unit : null;
                      if (perUnit != null) content = `${formatValue(perUnit, "money")} / ${formatValue(raw, "money")}`;
                      if (c.key === "mockup_url") {
                        const src = r.mockup_url?.trim();
                        content = src ? (
                          <img
                            src={getOptimizedThumbnailUrl(src, 96) || src}
                            alt={r.sku}
                            loading="lazy"
                            className="mx-auto h-9 w-9 rounded object-cover"
                            onError={(e) => {
                              (e.target as HTMLElement).style.display = "none";
                            }}
                          />
                        ) : null;
                      }
                      return (
                        <td
                          key={c.key}
                          className={`border-b border-r px-2 py-2 align-top text-black group-hover:brightness-95 ${c.bold ? "font-bold" : "font-medium"} ${
                            frozen ? "sticky z-10" : ""
                          } ${i === FROZEN - 1 ? FROZEN_DIVIDER : ""} ${negative ? "text-rose-600!" : ""} ${
                            c.fmt === "text" ? "truncate" : "tabular-nums"
                          }`}
                          style={{ height: rowHeight(r), background: bg, left: frozen ? leftOffsets[i] : undefined, textAlign: c.align }}
                          title={c.fmt === "text" && typeof raw === "string" ? raw : undefined}
                        >
                          {content}
                        </td>
                      );
                    })}
                  </tr>
                  );
                })}
                {spacer(bottomSpacer)}
                </>
              )}
            </tbody>
          </table>
        </div>
      )}
      {noteAt && noteCol?.note && (
        <ColumnNote anchor={noteAt.anchor} title={noteCol.label} onClose={closeNote}>{noteCol.note}</ColumnNote>
      )}
      <StorageFeePlanModal
        isOpen={showPlan}
        onClose={() => setShowPlan(false)}
        stock={query.data?.rows ?? []}
        stockDate={query.data?.stockDate ?? ""}
        lines={planLines}
        onLinesChange={(lines) => setPlan({ storeId, lines })}
      />
      <ColumnManagerModal
        isOpen={showColumnModal}
        onClose={() => setShowColumnModal(false)}
        title="TỒN KHO"
        columns={columnConfigs}
        onSave={saveColumns}
        onReset={() => saveColumns(null)}
        allowAddColumn={false}
      />
      <div className="shrink-0">
        {query.isSuccess && (
          <PaginationBar
            page={page}
            totalPages={totalPages}
            totalItems={rows.length}
            limit={limit}
            onPageChange={(nextPage) => setPagination({ rows, page: nextPage })}
            onLimitChange={(nextLimit) => {
              setLimit(nextLimit);
              setPagination(null);
            }}
            label="SKU"
          />
        )}
        {query.data?.stockDate && (
          <time dateTime={query.data.stockDate} className="block bg-slate-50 px-3 pb-1.5 text-right text-[11px] text-slate-500">
            {(() => {
              const [y, m, d] = query.data.stockDate.split("-");
              const day = `${d}/${m}/${y}`;
              if (!query.data.hasFbaStock) return "Chưa có số tồn Amazon cho ngày này — cột Inventory (FBA) / AWD để trống";
              const req = query.data.requestedDate;
              if (req && req !== query.data.stockDate) {
                return `Tồn Amazon cuối ngày ${day} (chưa có số ngày ${req.split("-").reverse().join("/")})`;
              }
              return `Tồn Amazon cuối ngày ${day}`;
            })()}
            {query.data.hasFbaStock && query.data.awdDate && query.data.awdDate !== query.data.stockDate && (
              <span className={awdLagDays(query.data.stockDate, query.data.awdDate) > 1 ? "font-semibold text-amber-700" : undefined}>
                {` · AWD ngày ${fmtDay(query.data.awdDate)}`}
                {awdLagDays(query.data.stockDate, query.data.awdDate) > 1 &&
                  ` (cũ ${awdLagDays(query.data.stockDate, query.data.awdDate)} ngày — Total (AMAZON) có thể sai)`}
              </span>
            )}
          </time>
        )}
      </div>
    </div>
  );
});
