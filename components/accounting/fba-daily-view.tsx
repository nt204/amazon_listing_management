"use client";

import { AccountingFreshness } from "./accounting-freshness";
import { profitColClass } from "./profit-column";
import { ColumnHeaderMenu, filterOptionsFor, passesValueFilters, type ValueFilters } from "./column-header-menu";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowClockwiseIcon,
  CaretDownIcon,
  CaretRightIcon,
  CaretUpIcon,
  DownloadSimpleIcon,
  EyeSlashIcon,
  LockIcon,
  LockOpenIcon,
  MagnifyingGlassIcon,
  MinusIcon,
  PencilSimpleIcon,
  PlusIcon,
  SlidersHorizontalIcon,
  FunnelIcon,
  SidebarSimpleIcon,
} from "@phosphor-icons/react";
import type { FbaDailyItem, FbaDailyStats } from "@/lib/accounting/fba-daily-db";
import type { FbmDailyItem, FbmDailyStats } from "@/lib/accounting/fbm-financials-db";
import { storeCanView, storeHasTeam } from "@/lib/accounting/store-teams";
import type { Store } from "@/lib/accounting/types";
import {
  type ColumnConfig,
  DEFAULT_FBA_DAILY_COLUMNS,
  DEFAULT_FBM_DAILY_COLUMNS,
  ColumnHeaderCell,
  ColumnManagerModal,
  createTextWidthMeasurer,
} from "./column-manager-modal";
import { PpcAmazonDatePicker, type DateRange } from "@/components/ppc/ppc-amazon-date-picker";
import {
  getAmazonLatestAvailableDate,
  getSavedStoreDateRange,
  saveStoreDateRange,
} from "./financials-date-utils";
import {
  AccountingTableSkeletonRows,
  AccountingTopProgressBar,
} from "./accounting-skeleton";
import {
  aggregateLastYear,
  buildMonthRows,
  monthAggregates,
  monthLabel,
  profitGrowth,
  type DailyRow,
  type LastYearAgg,
  type LastYearDay,
  type MonthAgg,
  type MonthFee,
} from "./daily-month-groups";
import { DailySummaryPanel } from "./daily-summary-panel";
import { StoreSelect } from "./store-select";

const FBA_DAILY_COLUMNS_STORAGE_KEY = "acc_fba_daily_columns_global";
const FBA_DAILY_FROZEN_STORAGE_KEY = "acc_fba_daily_frozen_global";

function formatCurrency(val: number | null | undefined): string {
  if (val == null || isNaN(val)) return "—";
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(val);
}

function formatInteger(val: number | null | undefined): string {
  if (val == null || isNaN(val)) return "0";
  return new Intl.NumberFormat("en-US").format(Math.round(val));
}

function formatPercent(val: number | null | undefined): string {
  if (val == null || isNaN(val)) return "—";
  return `${(val * 100).toFixed(1)}%`;
}

// Màu như sheet kế toán (tab FBA / FBM): Profit, Net Profit nền xanh khi ≥ 0, đỏ khi < 0 (định dạng có điều kiện);
// dòng THÁNG / tổng tháng / TB/Quantity nền vàng, vạch xanh navy ngăn các tháng, Refund chữ đỏ.
const SHEET_GREEN = "#83C75D"; // cùng màu xanh ô Trạng thái "Phát triển" của SKU Testing (KQKD)
const SHEET_RED = "#FF0000"; // cùng màu đỏ ô "Hủy" của SKU Testing
// Sheet dùng vàng #f1c232 cho dòng tháng — đổi sang tông cam cùng màu tiêu đề bảng cho dễ nhìn
const MONTH_HEADER_BG = "#fde3c3";
const MONTH_TOTAL_BG = "#fff4e6";
const SHEET_NAVY = "#e9b98a";
const resultBg = (v: number | null | undefined) => (v == null || Number.isNaN(v) ? undefined : v < 0 ? SHEET_RED : SHEET_GREEN);

/** Giá trị số của các cột so sánh năm trước (ly_*) cho 1 ngày; null = năm trước không có số */
function lastYearValue(item: DailyItem, colId: string): number | null {
  const ly = item.ly;
  if (!ly) return null;
  switch (colId) {
    case "ly_revenue":
      return ly.revenue;
    case "ly_quantity":
      return ly.quantity;
    case "ly_ads_fee":
      return ly.ads_fee;
    case "ly_tacos":
      return ly.revenue ? ly.ads_fee / ly.revenue : 0;
    case "ly_profit":
      return ly.profit;
    case "ly_growth":
      // Ngày năm nay chưa có số: không so tăng trưởng
      return item.no_data ? null : profitGrowth(item.profit, ly.profit);
    default:
      return null;
  }
}

/** Nhóm cột thu gọn được như Group/Outline của Excel: Net Profit → Profit/item (nút −/+ ở hàng tiêu đề trên cùng) */
const FOLD_COLUMN_IDS = new Set(["net_profit", "balance", "roi", "tacos", "acos", "margin", "margin_pre_ads", "profit_per_item"]);
const FBM_FOLD_COLUMN_IDS = new Set([
  ...FOLD_COLUMN_IDS, "revenue_ads", "quantity_ads", "clicks", "organic_sales", "aov", "basecost_per_item", "ads_per_item",
]);
const HEADER_ORANGE = "#ff9900";

/** Bộ chọn ngày tab theo ngày: This year mở cả năm (thay Year to date), thêm Last year để so sánh */
const DAILY_DATE_PRESETS = ["all", "today", "yesterday", "last_7_days", "this_week", "last_week", "last_30_days", "this_month", "last_month", "this_year", "last_year"];

/** "This month" mặc định mở cả tháng (1 → ngày cuối tháng), không dừng ở ngày có số mới nhất */
function fullMonthRange(range: DateRange): DateRange {
  if (!range.startDate) return range;
  const [y, m] = range.startDate.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { startDate: `${range.startDate.slice(0, 7)}-01`, endDate: `${range.startDate.slice(0, 7)}-${String(last).padStart(2, "0")}` };
}

const dailyValue = (item: DailyItem, colId: string) =>
  colId.startsWith("ly_") ? lastYearValue(item, colId) : (item as unknown as Record<string, unknown>)[colId];

/** "▲ 12.5%" / "▼ -9.1%" như cột Tăng trưởng của sheet */
function formatGrowth(g: number | null): string {
  if (g == null || Number.isNaN(g)) return "";
  return `${g >= 0 ? "▲" : "▼"} ${(g * 100).toFixed(1)}%`;
}
const growthClass = (g: number | null) => (g == null ? "" : g >= 0 ? "text-emerald-700" : "text-red-600");

/**
 * Ô của khối so sánh năm trước cho dòng tổng (tháng / TOTAL) hoặc TB/Quantity (avg: tiền ÷ Quantity năm trước).
 * curProfit = Profit năm hiện tại của cùng dòng để tính Tăng trưởng.
 */
function lastYearAggCell(colId: string, ly: LastYearAgg | null, curProfit: number, avg: boolean): { text: string; cls: string } | null {
  if (!colId.startsWith("ly_")) return null;
  if (!ly) return { text: "", cls: "" };
  const per = (v: number) => (ly.quantity > 0 ? v / ly.quantity : 0);
  if (avg) {
    if (colId === "ly_revenue") return { text: formatCurrency(per(ly.revenue)), cls: "" };
    if (colId === "ly_ads_fee") return { text: formatCurrency(per(ly.ads_fee)), cls: "" };
    if (colId === "ly_profit") return { text: formatCurrency(per(ly.profit)), cls: "" };
    return { text: "", cls: "" };
  }
  switch (colId) {
    case "ly_revenue":
      return { text: formatCurrency(ly.revenue), cls: "" };
    case "ly_quantity":
      return { text: formatInteger(ly.quantity), cls: "" };
    case "ly_ads_fee":
      return { text: formatCurrency(ly.ads_fee), cls: "" };
    case "ly_tacos":
      return { text: formatPercent(ly.revenue ? ly.ads_fee / ly.revenue : 0), cls: "" };
    case "ly_profit":
      return { text: formatCurrency(ly.profit), cls: "" };
    case "ly_growth": {
      // So với năm trước của đúng các ngày năm nay đã có số (không so vài ngày với cả tháng / cả năm)
      const g = profitGrowth(curProfit, ly.profitMatched);
      return { text: formatGrowth(g), cls: growthClass(g) };
    }
    default:
      return { text: "", cls: "" };
  }
}

type DailyItem = FbaDailyItem &
  Partial<Pick<FbmDailyItem, "organic_sales" | "aov" | "basecost_per_item" | "ads_per_item">> & {
    ly?: LastYearDay | null;
    /** Ngày bù cho đủ khoảng chọn, năm nay chưa có số */
    no_data?: boolean;
  };
type DailyStats = FbaDailyStats & Partial<Pick<FbmDailyStats, "totalQuantityAds" | "avgMarginPreAds">>;

/** channel="fbm": tab FBM theo ngày (sheet "FBM"), chỉ hiện các store có team FBM. */
export function FbaDailyView({ channel = "fba" }: { channel?: "fba" | "fbm" } = {}) {
  const fbm = channel === "fbm";
  const channelLabel = fbm ? "FBM" : "FBA";
  const rangeKey = fbm ? "fbm_daily" : "fba_daily";
  const columnsStorageKey = fbm ? "acc_fbm_daily_columns_global" : FBA_DAILY_COLUMNS_STORAGE_KEY;
  const frozenStorageKey = fbm ? "acc_fbm_daily_frozen_global" : FBA_DAILY_FROZEN_STORAGE_KEY;
  const defaultColumns = fbm ? DEFAULT_FBM_DAILY_COLUMNS : DEFAULT_FBA_DAILY_COLUMNS;
  const foldColumnIds = fbm ? FBM_FOLD_COLUMN_IDS : FOLD_COLUMN_IDS;
  const foldLabel = fbm ? "Net Profit → Ads/item" : "Net Profit → Profit/item";
  const financialMaxDate = useMemo(() => getAmazonLatestAvailableDate(), []);
  const [stores, setStores] = useState<Store[]>([]);
  const [selectedStoreId, setSelectedStoreId] = useState<string>(() => {
    if (typeof window !== "undefined") {
      return localStorage.getItem("acc_selected_store_id") || "";
    }
    return "";
  });
  const [loadingStores, setLoadingStores] = useState(true);

  // Date Range state: defaults to 'This Month' or per-account saved range
  // Cho chọn tới hết năm (xem năm trước cho cả tháng / cả năm); ngày năm nay chưa có số để trống
  const yearEndMax = `${financialMaxDate.slice(0, 4)}-12-31`;
  const [dateRange, setDateRange] = useState<DateRange>(() => {
    const initStoreId = typeof window !== "undefined" ? localStorage.getItem("acc_selected_store_id") || "" : "";
    return fullMonthRange(getSavedStoreDateRange(rangeKey, initStoreId, financialMaxDate));
  });

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  const [sortField, setSortField] = useState<string>("date");
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("asc");

  const [items, setItems] = useState<DailyItem[]>([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<DailyStats | null>(null);
  const [loading, setLoading] = useState(false);
  // FBM: SKU có đơn nhưng thiếu trong Bảng mã FBM
  const [missingSkus, setMissingSkus] = useState<string[]>([]);
  // FBA: Service Fees từng tháng (dòng "Service Fees" + khối Chi phí khác Amazon)
  const [serviceFees, setServiceFees] = useState<MonthFee[]>([]);
  // Service Fees năm trước (khóa theo tháng năm hiện tại) cho dòng tổng tháng của khối so sánh năm trước
  const [lastYearFees, setLastYearFees] = useState<MonthFee[]>([]);
  // Khung tổng hợp bên phải (Tổng theo tuần / tháng / Chi phí khác Amazon) — như các khối bên phải sheet
  const [showSummary, setShowSummary] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    try {
      return localStorage.getItem("acc_daily_summary_panel") !== "0";
    } catch {
      return true;
    }
  });
  const toggleSummary = () => {
    setShowSummary((prev) => {
      try {
        localStorage.setItem("acc_daily_summary_panel", prev ? "0" : "1");
      } catch {
        // bỏ qua
      }
      return !prev;
    });
  };

  // Table zoom — mặc định 100%. Khóa lưu đổi sang _v2 để mọi người về lại 100% (bỏ mức zoom 90% cũ đã lưu).
  const [zoomLevel, setZoomLevel] = useState<number>(() => {
    if (typeof window !== "undefined") {
      const saved = Number(localStorage.getItem("acc_fba_daily_zoom_v2"));
      return saved >= 70 && saved <= 120 ? saved : 100;
    }
    return 100;
  });

  const handleZoomChange = (delta: number) => {
    setZoomLevel((prev) => {
      const next = Math.min(120, Math.max(70, prev + delta));
      localStorage.setItem("acc_fba_daily_zoom_v2", String(next));
      return next;
    });
  };

  // Columns & Freezing
  const [columns, setColumns] = useState<ColumnConfig[]>(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem(columnsStorageKey);
      if (saved) {
        try {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed) && parsed.length > 0) {
            const defaultMap = new Map(defaultColumns.map((c) => [c.id, c]));
            const restored = parsed
              .filter((col: ColumnConfig) => col.id !== "stt")
              .map((col: ColumnConfig) => {
                const def = defaultMap.get(col.id);
                return {
                  ...col,
                  label: col.label?.replace(/\s*\(\$\)\s*/g, "").trim() || def?.label || col.id,
                  defaultLabel: def?.defaultLabel || col.defaultLabel || col.label,
                  align: col.align || def?.align,
                  width: col.width || def?.width,
                };
              });
            // Cột mới thêm vào mặc định (vd Net Profit của FBM) chèn ngay sau cột đứng trước nó trong mặc định
            const out: ColumnConfig[] = [...restored];
            defaultColumns.forEach((col, i) => {
              if (out.some((c) => c.id === col.id)) return;
              const prevId = defaultColumns[i - 1]?.id;
              const at = prevId ? out.findIndex((c) => c.id === prevId) : -1;
              out.splice(at >= 0 ? at + 1 : out.length, 0, col);
            });
            return out;
          }
        } catch {
          // fallback
        }
      }
    }
    return defaultColumns;
  });

  const [frozenColumns, setFrozenColumns] = useState<string[]>(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem(frozenStorageKey);
      if (saved) {
        try {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed)) return parsed.filter((id: string) => id !== "stt");
        } catch {
          // fallback
        }
      }
    }
    return ["week", "date"];
  });

  const [showColumnModal, setShowColumnModal] = useState(false);
  const [headerDragId, setHeaderDragId] = useState<string | null>(null);
  const [headerDragOverId, setHeaderDragOverId] = useState<string | null>(null);
  const [columnContextMenu, setColumnContextMenu] = useState<{
    field: string;
    x: number;
    y: number;
  } | null>(null);
  const columnMenuRef = useRef<HTMLDivElement>(null);

  // Nhóm Net Profit → Profit/item: mặc định mở; bấm − thu gọn (ẩn các cột), bấm + mở lại.
  // Lưu theo tài khoản (ui-preferences); localStorage chỉ để hiện ngay lúc tải trang, số của tài khoản về thì ghi đè.
  const foldStorageKey = fbm ? "acc_fbm_daily_fold_metrics" : "acc_fba_daily_fold_metrics";
  const foldPrefKey = fbm ? "fbmDailyMetricsFolded" : "fbaDailyMetricsFolded";
  const [metricsFolded, setMetricsFolded] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    try {
      return localStorage.getItem(foldStorageKey) === "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    let cancelled = false;
    fetch("/api/settings/ui-preferences", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const v = data?.preferences?.[foldPrefKey];
        if (cancelled || typeof v !== "boolean") return;
        setMetricsFolded(v);
        try {
          localStorage.setItem(foldStorageKey, v ? "1" : "0");
        } catch {
          // bỏ qua
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [foldPrefKey, foldStorageKey]);
  // Cột cần cuộn ngang tới sau khi bấm + mở một nhóm (cột đầu của nhóm vừa hiện)
  const [revealCol, setRevealCol] = useState<string | null>(null);
  const toggleMetricsFold = useCallback(() => {
    const next = !metricsFolded;
    setMetricsFolded(next);
    if (!next) setRevealCol(columns.find((c) => c.visible !== false && foldColumnIds.has(c.id))?.id ?? null);
    try {
      localStorage.setItem(foldStorageKey, next ? "1" : "0");
    } catch {
      // bỏ qua
    }
    fetch("/api/settings/ui-preferences", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ [foldPrefKey]: next }),
    }).catch(() => {});
  }, [metricsFolded, foldStorageKey, foldPrefKey, columns, foldColumnIds]);

  // Khối "SO SÁNH NĂM …": mỗi lần mở trang luôn hiện; bấm − ẩn khi không cần (không nhớ), bấm + hiện lại
  const [lyFolded, setLyFolded] = useState(false);
  const toggleLyFold = useCallback(() => {
    if (lyFolded) setRevealCol(columns.find((c) => c.visible !== false && c.id.startsWith("ly_"))?.id ?? null);
    setLyFolded(!lyFolded);
  }, [lyFolded, columns]);

  const visibleColumns = useMemo(
    () =>
      columns.filter(
        (col) => col.visible !== false && !(metricsFolded && foldColumnIds.has(col.id)) && !(lyFolded && col.id.startsWith("ly_")),
      ),
    [columns, metricsFolded, foldColumnIds, lyFolded]
  );
  const hasLyColumns = columns.some((c) => c.visible !== false && c.id.startsWith("ly_"));

  // Bấm + mở nhóm: cuộn ngang để cột đầu của nhóm vừa hiện nằm ngay sau các cột khoá (Tuần, Date)
  const tableScrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!revealCol) return;
    const frame = requestAnimationFrame(() => {
      const box = tableScrollRef.current;
      const index = visibleColumns.findIndex((c) => c.id === revealCol);
      const head = box?.querySelectorAll<HTMLElement>("thead tr.acc-col-head-row > th")[index];
      if (box && head) {
        const boxLeft = box.getBoundingClientRect().left;
        const lastFrozen = visibleColumns.reduce((at, c, i) => (frozenColumns.includes(c.id) ? i : at), -1);
        const frozenRight =
          lastFrozen >= 0
            ? box.querySelectorAll<HTMLElement>("thead tr.acc-col-head-row > th")[lastFrozen]?.getBoundingClientRect().right ?? boxLeft
            : boxLeft;
        box.scrollBy({ left: head.getBoundingClientRect().left - frozenRight, behavior: "smooth" });
      }
      setRevealCol(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [revealCol, visibleColumns, frozenColumns]);

  const handleResizeColumn = useCallback((colId: string, width: number) => {
    setColumns((prev) => {
      const updated = prev.map((c) => (c.id === colId ? { ...c, width: Math.max(50, width) } : c));
      if (typeof window !== "undefined") {
        localStorage.setItem(columnsStorageKey, JSON.stringify(updated));
      }
      return updated;
    });
  }, [columnsStorageKey]);

  const handleAutoFitColumn = useCallback(
    (colId: string) => {
      const targetCol = columns.find((c) => c.id === colId);
      if (!targetCol) return;
      const measureText = createTextWidthMeasurer();
      let maxContentWidth = 0;

      for (const item of items) {
        const val = dailyValue(item, colId);
        if (val != null) {
          let str = "";
          if (typeof val === "number") {
            str = colId.includes("pct") || colId === "margin" || colId === "roi" || colId === "tacos" || colId === "acos" || colId === "ly_tacos" || colId === "ly_growth"
              ? `${(val * 100).toFixed(1)}%`
              : val.toFixed(2);
          } else {
            str = String(val).trim();
          }
          const w = measureText(str);
          maxContentWidth = Math.max(maxContentWidth, w);
        }
      }

      const contentWidth = maxContentWidth > 0 ? Math.ceil(maxContentWidth + 30) : 0;
      const labelWords = targetCol.label.split(/[-_ ]+/).filter(Boolean);
      const longestWordLength = labelWords.length > 0 ? Math.max(...labelWords.map((w) => w.length)) : 5;
      const headerWidth = Math.round(longestWordLength * 8.2 + 26);
      const snugWidth = Math.max(54, Math.max(contentWidth, headerWidth));

      handleResizeColumn(colId, snugWidth);
    },
    [columns, items, handleResizeColumn]
  );

  const handleReorderColumns = (sourceId: string, targetId: string) => {
    const fromIndex = columns.findIndex((c) => c.id === sourceId);
    const toIndex = columns.findIndex((c) => c.id === targetId);
    if (fromIndex === -1 || toIndex === -1 || fromIndex === toIndex) return;

    const newCols = [...columns];
    const [moved] = newCols.splice(fromIndex, 1);
    newCols.splice(toIndex, 0, moved);
    setColumns(newCols);
    if (typeof window !== "undefined") {
      localStorage.setItem(columnsStorageKey, JSON.stringify(newCols));
    }
  };

  const handleSaveColumns = (newCols: ColumnConfig[]) => {
    setColumns(newCols);
    if (typeof window !== "undefined") {
      localStorage.setItem(columnsStorageKey, JSON.stringify(newCols));
    }
  };

  const handleResetColumns = () => {
    if (typeof window !== "undefined") {
      localStorage.removeItem(columnsStorageKey);
      localStorage.removeItem(frozenStorageKey);
    }
    setColumns(defaultColumns);
    setFrozenColumns(["week", "date"]);
  };

  const handleSetFrozenThrough = useCallback(
    (colId: string) => {
      const targetIndex = visibleColumns.findIndex((col) => col.id === colId);
      if (targetIndex === -1) return;

      const nextFrozenColumns = visibleColumns.slice(0, targetIndex + 1).map((col) => col.id);
      setFrozenColumns(nextFrozenColumns);
      if (typeof window !== "undefined") {
        localStorage.setItem(frozenStorageKey, JSON.stringify(nextFrozenColumns));
      }
    },
    [visibleColumns, frozenStorageKey]
  );

  const handleResetFrozenColumns = useCallback(() => {
    const defaultFrozenColumns = ["week", "date"];
    setFrozenColumns(defaultFrozenColumns);
    if (typeof window !== "undefined") {
      localStorage.setItem(frozenStorageKey, JSON.stringify(defaultFrozenColumns));
    }
  }, [frozenStorageKey]);

  const handleQuickHideColumn = useCallback(
    (colId: string) => {
      handleSaveColumns(columns.map((col) => (col.id === colId ? { ...col, visible: false } : col)));
      setFrozenColumns((current) => {
        if (!current.includes(colId)) return current;
        const next = current.filter((id) => id !== colId);
        if (typeof window !== "undefined") {
          localStorage.setItem(frozenStorageKey, JSON.stringify(next));
        }
        return next;
      });
    },
    [columns, frozenStorageKey]
  );

  useEffect(() => {
    function handlePointerDown(event: PointerEvent) {
      if (columnMenuRef.current && !columnMenuRef.current.contains(event.target as Node)) {
        setColumnContextMenu(null);
      }
    }

    window.addEventListener("pointerdown", handlePointerDown);
    return () => window.removeEventListener("pointerdown", handlePointerDown);
  }, []);

  // Cumulative sticky left offsets for frozen columns
  const getCellFreezeProps = useCallback(
    (colId: string, isHeader = false) => {
      const isFrozen = frozenColumns.includes(colId);
      if (!isFrozen) {
        return {
          isFrozen: false,
          isBoundary: false,
          style: {},
          className: "",
        };
      }

      let leftOffset = 0;
      let isLast = false;
      const frozenVisible = visibleColumns.filter((c) => frozenColumns.includes(c.id));
      for (let i = 0; i < frozenVisible.length; i++) {
        const c = frozenVisible[i];
        if (c.id === colId) {
          isLast = i === frozenVisible.length - 1;
          break;
        }
        leftOffset += typeof c.width === "number" ? c.width : 110;
      }

      // Cột khoá phải rộng đúng bằng độ rộng dùng để tính "left"; để bảng tự giãn thì các cột khoá
      // lệch nhau (hở khe giữa Tuần và Date) và cột Date đè lên Revenue khi cuộn ngang.
      const self = frozenVisible.find((c) => c.id === colId);
      const width = typeof self?.width === "number" ? self.width : 110;

      return {
        isFrozen: true,
        isBoundary: isLast,
        style: {
          position: "sticky" as const,
          left: `${leftOffset}px`,
          zIndex: isHeader ? 30 : 20,
          width,
          minWidth: width,
          maxWidth: width,
        },
        className: isLast
          ? (isHeader
              ? "border-r-2 border-r-amber-700/80 shadow-sm"
              : "border-r-2 border-r-slate-300 shadow-[3px_0_6px_-2px_rgba(0,0,0,0.08)]")
          : "",
      };
    },
    [frozenColumns, visibleColumns]
  );

  // Debounce search
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  // Load stores (only once on mount)
  useEffect(() => {
    let ignore = false;
    async function loadStores() {
      try {
        setLoadingStores(true);
        const res = await fetch("/api/accounting/stores");
        if (res.ok) {
          const data = await res.json();
          if (ignore) return;
          const allStores: Store[] = data.stores || [];
          // Chỉ store được phân quyền xem kênh này (FBM: thêm điều kiện store có team FBM)
          const storeList = fbm
            ? allStores.filter((s) => storeHasTeam(s.team, "FBM") && storeCanView(s, "FBM"))
            : allStores.filter((s) => storeCanView(s, "FBA"));
          setStores(storeList);
          
          if (storeList.length > 0) {
            const savedId = typeof window !== "undefined" ? localStorage.getItem("acc_selected_store_id") || "" : "";
            const matchedStore = storeList.find((s) => s.id === savedId);
            const limimaStore = storeList.find((s) => s.name.toUpperCase().includes("LIMIMA"));
            const targetStore = matchedStore || limimaStore || storeList[0];
            
            setSelectedStoreId(targetStore.id);
            if (typeof window !== "undefined") {
              localStorage.setItem("acc_selected_store_id", targetStore.id);
              // Báo cho thanh tab Financials biết store thực tế (để ẩn/hiện tab FBM)
              if (targetStore.id !== savedId) {
                window.dispatchEvent(new CustomEvent("acc_store_changed", { detail: targetStore.id }));
              }
            }
            setDateRange(fullMonthRange(getSavedStoreDateRange(rangeKey, targetStore.id, financialMaxDate)));
          }
        }
      } catch (err) {
        console.error("Failed to load stores:", err);
      } finally {
        setLoadingStores(false);
      }
    }
    loadStores();
    return () => {
      ignore = true;
    };
  }, [fbm, rangeKey]);

  const handleStoreSelect = (newStoreId: string) => {
    if (!newStoreId) return;
    setSelectedStoreId(newStoreId);
    if (typeof window !== "undefined") {
      localStorage.setItem("acc_selected_store_id", newStoreId);
      window.dispatchEvent(new CustomEvent("acc_store_changed", { detail: newStoreId }));
    }
    setDateRange(fullMonthRange(getSavedStoreDateRange(rangeKey, newStoreId, financialMaxDate)));
  };

  // Sync store change from other tabs
  useEffect(() => {
    const handleSyncStore = (e: any) => {
      const newStoreId = e.detail || (typeof window !== "undefined" ? localStorage.getItem("acc_selected_store_id") : null);
      if (newStoreId && newStoreId !== selectedStoreId && stores.some((s) => s.id === newStoreId)) {
        setSelectedStoreId(newStoreId);
        setDateRange(fullMonthRange(getSavedStoreDateRange(rangeKey, newStoreId, financialMaxDate)));
      }
    };
    window.addEventListener("acc_store_changed", handleSyncStore);
    window.addEventListener("storage", handleSyncStore);
    return () => {
      window.removeEventListener("acc_store_changed", handleSyncStore);
      window.removeEventListener("storage", handleSyncStore);
    };
  }, [selectedStoreId, stores, rangeKey]);

  // Fetch FBA daily data
  const fetchData = useCallback(async () => {
    if (!selectedStoreId) return;
    try {
      setLoading(true);
      const params = new URLSearchParams();
      params.set("store_id", selectedStoreId);
      if (dateRange.startDate) params.set("start_date", dateRange.startDate);
      if (dateRange.endDate) params.set("end_date", dateRange.endDate);
      if (debouncedSearch) params.set("search", debouncedSearch);
      // Cột so sánh năm trước (ly_*) chỉ có sau khi API gắn số năm trước → server xếp theo ngày, client xếp lại
      params.set("sort_field", sortField.startsWith("ly_") ? "date" : sortField);
      params.set("sort_dir", sortDirection);
      params.set("limit", "1000");

      if (fbm) params.set("channel", "fbm");
      const res = await fetch(`/api/accounting/financials/fba-daily?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        setItems(data.items || []);
        setTotal(data.total || 0);
        setStats(data.stats || null);
        setMissingSkus(data.missingSkus || []);
        setServiceFees(data.serviceFees || []);
        setLastYearFees(data.lastYearServiceFees || []);
      }
    } catch {
      // error
    } finally {
      setLoading(false);
    }
  }, [fbm, selectedStoreId, dateRange, debouncedSearch, sortField, sortDirection]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);


  // Chia theo tháng như sheet khi đang xếp theo ngày và không lọc (lọc thì tổng tháng không còn đúng nghĩa)
  // Lọc theo giá trị kiểu Excel (bấm tên cột) — lọc trên các ngày đã tải
  const [valueFilters, setValueFilters] = useState<ValueFilters>({});
  const hasValueFilters = Object.keys(valueFilters).length > 0;
  const filteredItems = useMemo(() => {
    const list = hasValueFilters ? items.filter((it) => passesValueFilters(it, valueFilters, dailyValue)) : items;
    if (!sortField.startsWith("ly_")) return list;
    // Ngày không có số năm trước luôn nằm cuối
    const dir = sortDirection === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      const av = lastYearValue(a, sortField);
      const bv = lastYearValue(b, sortField);
      if (av == null || bv == null) return av == null ? (bv == null ? 0 : 1) : -1;
      return (av - bv) * dir;
    });
  }, [items, valueFilters, hasValueFilters, sortField, sortDirection]);
  const grouped = sortField === "date" && !debouncedSearch && !hasValueFilters;
  const selectedStoreName = stores.find((s) => s.id === selectedStoreId)?.name ?? null;
  const monthAggs = useMemo(
    () => monthAggregates(items, fbm ? [] : serviceFees, !fbm, selectedStoreName, fbm ? [] : lastYearFees),
    [items, serviceFees, fbm, selectedStoreName, lastYearFees],
  );
  const realItems = useMemo(() => items.filter((i) => !i.no_data), [items]);
  // Tiêu đề chung của khối so sánh như sheet: "SO SÁNH NĂM 2025" (khoảng ngày trải 2 năm → "SO SÁNH NĂM TRƯỚC")
  const lastYearTitle = useMemo(() => {
    const years = new Set(items.map((i) => Number(i.date.slice(0, 4)) - 1));
    if (years.size === 0 && dateRange.endDate) years.add(Number(dateRange.endDate.slice(0, 4)) - 1);
    return years.size === 1 ? `SO SÁNH NĂM ${[...years][0]}` : "SO SÁNH NĂM TRƯỚC";
  }, [items, dateRange.endDate]);
  // Hàng tiêu đề gộp như hàng 1 của sheet: các cột năm nay → "BÁO CÁO DOANH THU - …", các cột ly_* → "SO SÁNH NĂM …",
  // nhóm Net Profit → Profit/item ("fold") có nút − như Group của Excel. Cột đang khoá giữ ô riêng (sticky);
  // last = id cột cuối của đoạn (để kẻ vạch ngăn); plus = nhóm đang thu gọn, nút + nằm ở đầu đoạn này (cột ngay sau nhóm).
  const headerGroups = useMemo(() => {
    let plusAt: string | null = null;
    if (metricsFolded) {
      // Cột đứng sau nhóm (bỏ qua khối năm trước đang ẩn); không còn cột nào sau nhóm thì nút + nằm cuối hàng (foldPlusAtEnd)
      const shown = columns.filter((c) => c.visible !== false && !(lyFolded && c.id.startsWith("ly_")));
      let lastFold = -1;
      shown.forEach((c, i) => {
        if (foldColumnIds.has(c.id)) lastFold = i;
      });
      if (lastFold >= 0) {
        plusAt = shown.slice(lastFold + 1).find((c) => !foldColumnIds.has(c.id))?.id ?? null;
      }
    }
    type Group = { key: string; span: number; kind: "frozen" | "cur" | "ly" | "fold"; colId: string; last: string; plus: boolean };
    const groups: Group[] = [];
    for (const col of visibleColumns) {
      const kind: Group["kind"] = frozenColumns.includes(col.id)
        ? "frozen"
        : foldColumnIds.has(col.id)
        ? "fold"
        : col.id.startsWith("ly_")
        ? "ly"
        : "cur";
      const prev = groups[groups.length - 1];
      if (kind !== "frozen" && prev?.kind === kind && col.id !== plusAt) {
        prev.span += 1;
        prev.last = col.id;
      } else groups.push({ key: col.id, span: 1, kind, colId: col.id, last: col.id, plus: col.id === plusAt });
    }
    return groups;
  }, [visibleColumns, frozenColumns, columns, metricsFolded, foldColumnIds, lyFolded]);
  // Nhóm Net Profit → Profit/item thu gọn mà sau nó không còn cột nào (vd khối năm trước cũng đang ẩn): nút + ở cuối hàng
  const foldPlusAtEnd = useMemo(() => {
    if (!metricsFolded) return false;
    const shown = columns.filter((c) => c.visible !== false && !(lyFolded && c.id.startsWith("ly_")));
    const lastFold = shown.map((c) => foldColumnIds.has(c.id)).lastIndexOf(true);
    return lastFold >= 0 && !shown.slice(lastFold + 1).some((c) => !foldColumnIds.has(c.id));
  }, [columns, metricsFolded, lyFolded, foldColumnIds]);
  // Cột năm nay đứng ngay trước khối năm trước → vạch đen đậm bên phải (ngăn năm nay | năm trước) ở mọi dòng
  const lyBoundaryId = useMemo(() => {
    const i = visibleColumns.findIndex((c) => c.id.startsWith("ly_"));
    return i > 0 ? visibleColumns[i - 1].id : null;
  }, [visibleColumns]);
  const lySep = (colId: string) => (colId === lyBoundaryId ? " acc-month-end" : "");
  // Dòng TOTAL của khối so sánh năm trước: Σ các ngày + Service Fees năm trước của các tháng đang xem
  const lastYearTotal = useMemo(() => {
    const shown = new Set(items.map((i) => i.date.slice(0, 7)));
    const fee = lastYearFees.filter((f) => shown.has(f.month)).reduce((sum, f) => sum + (f.fee || 0), 0);
    return aggregateLastYear(items, fee);
  }, [items, lastYearFees]);
  // Như nhóm hàng của sheet: tháng đã qua thu gọn (chỉ tiêu đề + tổng + TB/Quantity), tháng hiện tại mở; bấm tiêu đề để đổi
  const currentMonth = financialMaxDate.slice(0, 7);
  const [monthOpen, setMonthOpen] = useState<Record<string, boolean>>({});
  const isCollapsed = useCallback((m: string) => !(monthOpen[m] ?? m >= currentMonth), [monthOpen, currentMonth]);
  const monthRows = useMemo(() => buildMonthRows(items, monthAggs, isCollapsed), [items, monthAggs, isCollapsed]);
  const setAllMonths = (open: boolean) => setMonthOpen(Object.fromEntries(monthAggs.map((a) => [a.month, open])));
  const allOpen = monthAggs.length > 0 && monthAggs.every((a) => !isCollapsed(a.month));
  // Tổng các dòng phí (Service Fees + Phí chủ store) → TOTAL cũng trừ như tổng từng tháng
  const totalMonthFees = useMemo(
    () => monthAggs.reduce((sum, a) => sum + (a.fee ?? 0) + (a.ownerFee ?? 0), 0),
    [monthAggs],
  );

  const aggValue = (colId: string, a: MonthAgg, avg: boolean): string | null => {
    const q = a.quantity;
    const per = (v: number) => (q > 0 ? v / q : 0);
    const money: Record<string, number | null> = {
      revenue: a.revenue,
      ads_fee: a.ads_fee,
      basecost: a.basecost,
      amazon_fee: a.amazon_fee,
      thue: a.thue,
      promotion: a.promotion,
      return_cost: a.return_cost,
      profit: a.profit,
      net_profit: a.net_profit,
      balance: a.balance,
    };
    if (colId in money) {
      const v = money[colId];
      if (v == null) return null;
      return formatCurrency(avg ? per(v) : v);
    }
    if (avg) return null;
    const ratio = (n: number, d: number) => (d ? n / d : 0);
    switch (colId) {
      case "quantity":
        return formatInteger(a.quantity);
      case "roi":
        return formatPercent(ratio(a.profit, a.basecost));
      case "tacos":
        return formatPercent(ratio(a.ads_fee, a.revenue));
      case "acos":
        return formatPercent(ratio(a.ads_fee, a.revenue_ads));
      case "margin":
        return formatPercent(ratio(a.profit, a.revenue));
      case "margin_pre_ads":
        return formatPercent(ratio(a.revenue - a.basecost - a.amazon_fee, a.revenue));
      case "profit_per_item":
        return formatCurrency(per(a.profit));
      case "revenue_ads":
        return formatCurrency(a.revenue_ads);
      case "quantity_ads":
        return formatInteger(a.quantity_ads);
      case "clicks":
        return formatInteger(a.clicks);
      case "organic_sales":
        return formatInteger(a.quantity - a.quantity_ads);
      case "aov":
        return formatCurrency(per(a.revenue));
      case "basecost_per_item":
        return formatCurrency(per(a.basecost));
      case "ads_per_item":
        return formatCurrency(per(a.ads_fee));
      default:
        return null;
    }
  };

  /** Dòng tiêu đề THÁNG / Service Fees / Phí chủ store / tổng tháng / TB/Quantity */
  const renderGroupRow = (row: Exclude<DailyRow<DailyItem>, { kind: "day" }>) => {
    if (row.kind === "month") {
      const collapsed = isCollapsed(row.month);
      const agg = monthAggs.find((a) => a.month === row.month);
      return (
        <tr
          key={row.key}
          className="cursor-pointer select-none"
          onClick={() => setMonthOpen((prev) => ({ ...prev, [row.month]: collapsed }))}
          title={collapsed ? "Bấm để xem từng ngày" : "Bấm để thu gọn tháng"}
        >
          <td
            colSpan={visibleColumns.length}
            className="px-0 py-2 border-b border-slate-400"
            style={{ backgroundColor: MONTH_HEADER_BG }}
          >
            <span
              className="sticky left-0 inline-flex items-center gap-1.5 px-3 text-[12.5px] font-black tracking-wider"
              style={{ color: "#000000" }}
            >
              {collapsed ? <CaretRightIcon size={12} weight="bold" /> : <CaretDownIcon size={12} weight="bold" />}
              {monthLabel(row.month)}
              {collapsed && agg && (
                <span className="text-[10.5px] font-semibold tracking-normal">· {agg.days} ngày</span>
              )}
            </span>
          </td>
        </tr>
      );
    }
    const isTotal = row.kind === "total";
    const isAvg = row.kind === "avg";
    // Dòng phí nền trắng, dòng tổng tháng nền xanh nhạt; đều chữ đậm
    const bg = row.kind === "fee" ? "#ffffff" : MONTH_TOTAL_BG;
    const label = row.kind === "fee" ? row.label : isTotal ? `Tổng T${Number(row.agg.month.slice(5, 7))}` : "TB/Quantity";
    const totalHint =
      isTotal && (row.agg.fee || row.agg.ownerFee)
        ? `Profit các ngày ${formatCurrency(row.agg.dayProfit)}` +
          (row.agg.fee ? ` + Service Fees ${formatCurrency(row.agg.fee)}` : "") +
          (row.agg.ownerFee ? ` + Phí chủ store ${formatCurrency(row.agg.ownerFee)}` : "")
        : undefined;
    const tr = (
      <tr key={row.key} className="font-bold" style={{ backgroundColor: bg }}>
        {visibleColumns.map((col) => {
          const f = getCellFreezeProps(col.id);
          const isMoneyResult = col.id === "profit" || col.id === "net_profit";
          let content: string | null = null;
          let lyCls = "";
          if (col.id === "date") content = label;
          else if (row.kind === "fee") {
            content = isMoneyResult ? formatCurrency(row.amount) : null;
            // Dòng Service Fees: cột Profit năm trước ghi Service Fees năm trước như sheet
            if (col.id === "ly_profit" && row.label === "Service Fees") {
              const lyFee = monthAggs.find((a) => a.month === row.month)?.ly?.fee;
              content = lyFee ? formatCurrency(lyFee) : null;
            }
          } else if (col.id.startsWith("ly_")) {
            const cell = lastYearAggCell(col.id, row.agg.ly, row.agg.profit, isAvg);
            content = cell?.text || null;
            lyCls = cell?.cls ?? "";
          } else content = aggValue(col.id, row.agg, isAvg);
          const val =
            row.kind === "fee" ? row.amount : row.kind === "total" ? (col.id === "net_profit" ? row.agg.net_profit : row.agg.profit) : null;
          // Định dạng có điều kiện của sheet chỉ áp cho ô Profit / Net Profit của ngày, dòng phí và dòng tổng (không áp TB/Quantity)
          const cellBg = isMoneyResult && !isAvg && content != null ? resultBg(val) ?? bg : bg;
          return (
            <td
              key={col.id}
              style={{ ...f.style, backgroundColor: cellBg }}
              title={row.kind === "fee" && isMoneyResult ? row.hint : isTotal && isMoneyResult ? totalHint : undefined}
              className={`py-1.5 px-2.5 text-xs font-bold whitespace-nowrap border-b border-slate-300${lySep(col.id)} ${
                f.isBoundary ? "border-r-2 border-r-slate-300 shadow-[3px_0_6px_-2px_rgba(0,0,0,0.08)]" : "border-r border-slate-200"
              } ${col.id === "date" ? "text-center" : col.align === "right" ? "text-right font-mono tabular-nums" : "text-center"} ${lyCls || "text-black"}`}
            >
              {content ?? ""}
            </td>
          );
        })}
      </tr>
    );
    // Vạch xanh navy ngăn tháng như sheet (sau dòng TB/Quantity)
    // Vạch ngăn tháng nằm ngay sau dòng tổng tháng
    if (!isTotal) return tr;
    return [
      tr,
      <tr key={`${row.key}-sep`} aria-hidden="true">
        <td colSpan={visibleColumns.length} className="p-0" style={{ backgroundColor: SHEET_NAVY, height: 4 }} />
      </tr>,
    ];
  };

  const getExportUrl = () => {
    const params = new URLSearchParams();
    if (selectedStoreId) params.set("store_id", selectedStoreId);
    if (dateRange.startDate) params.set("start_date", dateRange.startDate);
    if (dateRange.endDate) params.set("end_date", dateRange.endDate);
    if (debouncedSearch) params.set("search", debouncedSearch);
    params.set("sort_field", sortField);
    params.set("sort_dir", sortDirection);
    if (fbm) params.set("channel", "fbm");
    return `/api/accounting/financials/fba-daily/export?${params.toString()}`;
  };

  return (
    <div className="flex h-full flex-col bg-slate-50 text-slate-800">
      <AccountingFreshness view="daily" storeIds={[selectedStoreId]} channel={fbm ? "FBM" : "FBA"} enabled={Boolean(selectedStoreId) && !loadingStores} />
      {/* TOOLBAR: Store, Date Range, Search, Actions */}
      <div className="bg-slate-200/70 p-2 sm:p-2.5 rounded-xl border border-slate-300 flex items-center justify-between gap-2.5 flex-wrap shadow-2xs shrink-0">
        <div className="flex items-center gap-2.5 flex-wrap">
          {/* Store Switcher */}
          <StoreSelect
            id={`${channel}-store-select`}
            stores={stores}
            value={selectedStoreId}
            onChange={handleStoreSelect}
            loading={loadingStores}
          />

          {/* Amazon Date Range Picker */}
          <PpcAmazonDatePicker
            value={dateRange}
            onChange={(next) => {
              setDateRange(next);
              if (selectedStoreId) {
                saveStoreDateRange(rangeKey, selectedStoreId, next);
              }
            }}
            maxDate={yearEndMax}
            anchorDate={financialMaxDate}
            fullPeriods
            presets={DAILY_DATE_PRESETS}
            align="left"
          />

          {/* Search Date or Week */}
          <div className="relative flex items-center">
            <MagnifyingGlassIcon
              size={14}
              className="absolute left-2.5 text-slate-400 pointer-events-none"
            />
            <input
              type="text"
              placeholder="Tìm ngày, tuần, tháng..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-44 sm:w-52 h-9 rounded-lg border border-slate-300 bg-white pl-8 pr-2.5 text-xs sm:text-sm text-slate-900 placeholder-slate-400 focus:border-amber-500 focus:outline-hidden shadow-2xs"
            />
          </div>
        </div>

        {/* Right Toolbar Actions */}
        <div className="flex items-center gap-2 flex-wrap">
          {/* Zoom Controls */}
          <div className="flex items-center border border-slate-300 rounded-lg bg-white overflow-hidden shadow-2xs h-9">
            <button
              type="button"
              onClick={() => handleZoomChange(-5)}
              title="Thu nhỏ"
              className="px-2 py-1 text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer h-full flex items-center justify-center"
            >
              <MinusIcon size={12} weight="bold" />
            </button>
            <span className="px-2 text-xs font-mono font-bold text-slate-700 select-none min-w-[42px] text-center">
              {zoomLevel}%
            </span>
            <button
              type="button"
              onClick={() => handleZoomChange(5)}
              title="Phóng to"
              className="px-2 py-1 text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer h-full flex items-center justify-center"
            >
              <PlusIcon size={12} weight="bold" />
            </button>
          </div>

          <span className="h-6 w-px bg-slate-300 mx-0.5 hidden sm:inline-block" aria-hidden="true" />

          {/* Refresh */}
          <button
            type="button"
            onClick={() => fetchData()}
            disabled={loading}
            title="Tải lại dữ liệu"
            className="flex items-center gap-1.5 h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs sm:text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors shadow-2xs cursor-pointer"
          >
            <ArrowClockwiseIcon
              size={15}
              className={loading ? "animate-spin text-amber-600" : "text-slate-600"}
            />
            <span>Làm mới</span>
          </button>

          {/* Mở / thu gọn mọi tháng (tháng đã qua mặc định thu gọn như sheet) */}
          {grouped && monthAggs.length > 1 && (
            <button
              type="button"
              onClick={() => setAllMonths(!allOpen)}
              title={allOpen ? "Thu gọn mọi tháng, chỉ xem dòng tổng" : "Mở mọi tháng để xem từng ngày"}
              className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors shadow-2xs cursor-pointer"
            >
              {allOpen ? <CaretUpIcon size={13} weight="bold" /> : <CaretDownIcon size={13} weight="bold" />}
              <span>{allOpen ? "Thu gọn tháng" : "Mở hết tháng"}</span>
            </button>
          )}

          {/* Khung tổng hợp tuần / tháng */}
          <button
            type="button"
            onClick={toggleSummary}
            title="Tổng theo tuần, tháng và chi phí khác Amazon"
            className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors shadow-2xs cursor-pointer ${
              showSummary
                ? "border-amber-400 bg-amber-50 text-amber-900"
                : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            <SidebarSimpleIcon size={14} className="-scale-x-100" />
            <span>Tổng hợp</span>
          </button>

          {/* Column Manager */}
          <button
            type="button"
            onClick={() => setShowColumnModal(true)}
            className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors shadow-2xs cursor-pointer"
          >
            <SlidersHorizontalIcon size={14} className="text-slate-600" />
            <span>Tùy chỉnh cột</span>
          </button>

          {/* Export Excel */}
          <a
            href={getExportUrl()}
            download
            className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1 text-xs font-bold text-white hover:bg-emerald-700 transition-colors shadow-2xs cursor-pointer"
          >
            <DownloadSimpleIcon size={14} weight="bold" />
            <span>Xuất Excel</span>
          </a>
        </div>
      </div>

      {fbm && missingSkus.length > 0 && (
        <div className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs text-amber-900 shrink-0">
          <span className="font-bold">
            {missingSkus.length >= 200 ? "200+" : missingSkus.length} SKU có đơn FBM nhưng chưa có trong Bảng mã FBM
          </span>{" "}
          — thiếu % Referal / Total nên AMZ Fee (và Basecost khi đơn chưa có PW) của các SKU này đang tính = 0. Bổ sung ở
          Inventory → Bảng mã FBM:{" "}
          <span className="font-mono">{missingSkus.slice(0, 12).join(", ")}{missingSkus.length > 12 ? ", …" : ""}</span>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
      {/* TABLE CONTAINER */}
      <div ref={tableScrollRef} className="flex-1 overflow-auto bg-white relative">
        <AccountingTopProgressBar loading={loading} variant={fbm ? "indigo" : "amber"} />
        <div
          style={{
            zoom: `${zoomLevel}%`,
          }}
          className="min-w-full inline-block align-top"
        >
          <table className="acc-financial-table w-full border-separate border-spacing-0 text-left border-b border-slate-200">
            {/* THEAD with Header Row + Sticky TOTAL Row */}
            <thead className="sticky top-0 z-30 select-none bg-[#ff9900] text-slate-950">
              {/* ROW 0: tiêu đề gộp như hàng 1 của sheet + nút −/+ thu gọn nhóm Net Profit → Profit/item (như Group của Excel) */}
              <tr className="text-[12px] font-black tracking-wider">
                {headerGroups.map((g, gi) => {
                  const lyBtnEnd = () => (
                    <button
                      type="button"
                      onClick={toggleLyFold}
                      title={`Hiện khối ${lastYearTitle}`}
                      className="inline-flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded-[3px] border border-slate-900 bg-white text-slate-900 hover:bg-amber-100"
                    >
                      <PlusIcon size={10} weight="bold" />
                    </button>
                  );
                  const foldBtn = (folded: boolean) => (
                    <button
                      type="button"
                      onClick={toggleMetricsFold}
                      title={`${folded ? "Mở" : "Thu gọn"} nhóm cột ${foldLabel}`}
                      className="inline-flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded-[3px] border border-slate-900 bg-white text-slate-900 hover:bg-amber-100"
                    >
                      {folded ? <PlusIcon size={10} weight="bold" /> : <MinusIcon size={10} weight="bold" />}
                    </button>
                  );
                  if (g.kind === "frozen") {
                    const f = getCellFreezeProps(g.colId, true);
                    return (
                      <th
                        key={`grp-${g.key}`}
                        style={{ ...f.style, backgroundColor: HEADER_ORANGE }}
                        className={`py-1.5 px-1.5 bg-[#ff9900] border-b border-r${lySep(g.last)}`}
                      >
                        {g.plus && foldBtn(true)}
                      </th>
                    );
                  }
                  if (g.kind === "fold") {
                    // Đường ngoặc của nhóm như outline Excel: nút − rồi vạch ngang tới cột cuối nhóm
                    return (
                      <th
                        key={`grp-${g.key}`}
                        colSpan={g.span}
                        className={`py-1.5 px-1.5 bg-[#ff9900] border-b border-r${lySep(g.last)}`}
                      >
                        <div className="flex items-center gap-1">
                          {foldBtn(false)}
                          <span className="h-0.5 flex-1 bg-slate-900" />
                          <span className="h-2.5 w-0.5 bg-slate-900" />
                          {/* Nhóm này là nhóm cuối (khối năm trước đang ẩn): nút + của khối năm trước đứng cuối */}
                          {gi === headerGroups.length - 1 && lyFolded && hasLyColumns && lyBtnEnd()}
                        </div>
                      </th>
                    );
                  }
                  const firstCur = g.kind === "cur" && !headerGroups.slice(0, gi).some((x) => x.kind === "cur");
                  const label = g.kind === "ly" ? lastYearTitle : firstCur ? `BÁO CÁO DOANH THU - ${channelLabel}` : "";
                  const lyBtn = (folded: boolean) => (
                    <button
                      type="button"
                      onClick={toggleLyFold}
                      title={folded ? `Hiện khối ${lastYearTitle}` : `Ẩn khối ${lastYearTitle}`}
                      className="inline-flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded-[3px] border border-slate-900 bg-white text-slate-900 hover:bg-amber-100"
                    >
                      {folded ? <PlusIcon size={10} weight="bold" /> : <MinusIcon size={10} weight="bold" />}
                    </button>
                  );
                  const lastGroup = gi === headerGroups.length - 1;
                  return (
                    <th
                      key={`grp-${g.key}`}
                      colSpan={g.span}
                      className={`relative py-1.5 px-2.5 text-center whitespace-nowrap bg-[#ff9900] text-slate-950 border-b border-r${lySep(g.last)}`}
                    >
                      {/* Nút + mở nhóm Net Profit → Profit/item (khi đang thu gọn) và nút − ẩn khối năm trước đứng cạnh nhau, không đè */}
                      {(g.plus || g.kind === "ly") && (
                        <span className="absolute left-1.5 top-1/2 flex -translate-y-1/2 items-center gap-1">
                          {g.plus && foldBtn(true)}
                          {g.kind === "ly" && lyBtn(false)}
                        </span>
                      )}
                      {label}
                      {/* Cuối hàng: mỗi nhóm đang ẩn một nút + riêng — trước là nhóm Net Profit → Profit/item, sau là khối năm trước */}
                      {lastGroup && (foldPlusAtEnd || (lyFolded && hasLyColumns)) && (
                        <span className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-1">
                          {foldPlusAtEnd && foldBtn(true)}
                          {lyFolded && hasLyColumns && lyBtn(true)}
                        </span>
                      )}
                    </th>
                  );
                })}
              </tr>
              {/* ROW 1: COLUMN HEADERS */}
              <tr className="acc-col-head-row text-[15px] font-bold shadow-xs">
                {visibleColumns.map((col) => {
                  const f = getCellFreezeProps(col.id, true);
                  const isSorted = sortField === col.id;
                  const bgStyle = f.isFrozen ? { backgroundColor: "#ff9900" } : {};

                  return (
                    <ColumnHeaderCell
                      key={col.id}
                      col={col}
                      isFrozen={f.isFrozen}
                      isBoundary={f.isBoundary}
                      style={{ ...f.style, ...bgStyle }}
                      className={`py-2 px-2.5 whitespace-nowrap bg-[#ff9900] text-slate-950 ${profitColClass(col.id, "head")}${lySep(col.id)}`}
                      draggable={true}
                      isDragging={headerDragId === col.id}
                      isDragOver={headerDragOverId === col.id}
                      onDragStart={() => setHeaderDragId(col.id)}
                      onDragOver={(e) => {
                        e.preventDefault();
                        setHeaderDragOverId(col.id);
                      }}
                      onDragLeave={() => setHeaderDragOverId(null)}
                      onDrop={() => {
                        if (headerDragId && headerDragOverId) {
                          handleReorderColumns(headerDragId, headerDragOverId);
                        }
                        setHeaderDragId(null);
                        setHeaderDragOverId(null);
                      }}
                      onDragEnd={() => {
                        setHeaderDragId(null);
                        setHeaderDragOverId(null);
                      }}
                      onResize={handleResizeColumn}
                      onAutoFit={handleAutoFitColumn}
                      onColumnClick={(id, e) => {
                        if (id === "stt") return;
                        const r = e.currentTarget.getBoundingClientRect();
                        setColumnContextMenu({ field: id, x: r.left, y: r.bottom });
                      }}
                    >
                      <div
                        className={`group/title flex min-h-[38px] w-full items-center gap-1 ${
                          col.align === "center"
                            ? "justify-center"
                            : col.align === "right"
                            ? "justify-end"
                            : "justify-start"
                        }`}
                      >
                        {/* Bấm vào tiêu đề → menu sắp xếp / lọc / tuỳ chọn cột (không còn nút nhỏ dễ bấm nhầm khi kéo dãn) */}
                        <span className="inline-flex min-w-0 cursor-pointer items-center gap-1 truncate" title={`Bấm để sắp xếp / lọc / tuỳ chọn cột ${col.label}`}>
                          <span className="truncate">{col.label}</span>
                          {isSorted && (
                            <span className="shrink-0 text-white">
                              {sortDirection === "asc" ? <CaretUpIcon size={12} weight="bold" /> : <CaretDownIcon size={12} weight="bold" />}
                            </span>
                          )}
                          {valueFilters[col.id] && <FunnelIcon size={11} weight="fill" className="shrink-0 text-slate-900" />}
                        </span>
                      </div>
                    </ColumnHeaderCell>
                  );
                })}
              </tr>

              {/* ROW 2: STICKY TOTAL ROW RIGHT BELOW HEADERS */}
              {stats && (
                <tr className="bg-[#FFE699] text-slate-950 border-b border-amber-300 text-xs select-none shadow-2xs">
                  {visibleColumns.map((col) => {
                    const f = getCellFreezeProps(col.id, true);
                    const isProfitCol = col.id === "profit";
                    // Ô Profit / Net Profit dòng TOTAL tô nền xanh/đỏ giống ô Profit từng ngày
                    const totalResultColor = isProfitCol
                      ? resultBg(stats.totalProfit + totalMonthFees)
                      : col.id === "net_profit" && stats.totalNetProfit != null
                      ? resultBg(stats.totalNetProfit + totalMonthFees)
                      : undefined;
                    const bgStyle = totalResultColor
                      ? { backgroundColor: totalResultColor }
                      : f.isFrozen
                      ? { backgroundColor: "#FFE699" }
                      : {};

                    return (
                      <td
                        key={`total-${col.id}`}
                        style={{ ...f.style, ...bgStyle }}
                        className={`${totalResultColor ? "" : profitColClass(col.id, "total")}${lySep(col.id)} py-1.5 px-2.5 text-xs border-b border-amber-300 whitespace-nowrap font-bold ${
                          f.isBoundary
                            ? "border-r-2 border-r-slate-300 shadow-[3px_0_6px_-2px_rgba(0,0,0,0.08)]"
                            : "border-r border-amber-200/80"
                        } ${
                          col.align === "center"
                            ? "text-center"
                            : col.align === "right"
                            ? "text-right font-mono"
                            : "text-left"
                        }`}
                      >
                        {col.id === "week" && (
                          <span className="inline-block px-1.5 py-0.5 rounded bg-amber-200/70 text-amber-950 text-[10px] font-black tracking-wider">
                            TOTAL
                          </span>
                        )}
                        {col.id === "date" && (
                          <span className="font-bold text-slate-950 text-xs">
                            {stats.totalDays.toLocaleString()} Ngày
                          </span>
                        )}
                        {col.id === "revenue" && (
                          <span className="font-bold text-slate-950 tabular-nums">
                            {formatCurrency(stats.totalRevenue)}
                          </span>
                        )}
                        {col.id === "quantity" && (
                          <span className="font-bold text-slate-950 tabular-nums">
                            {formatInteger(stats.totalQuantity)}
                          </span>
                        )}
                        {col.id === "ads_fee" && (
                          <span className="font-bold text-slate-950 tabular-nums">
                            {formatCurrency(stats.totalAdsFee)}
                          </span>
                        )}
                        {col.id === "basecost" && (
                          <span className="font-bold text-slate-950 tabular-nums">
                            {formatCurrency(stats.totalBasecost)}
                          </span>
                        )}
                        {col.id === "amazon_fee" && (
                          <span className="font-bold text-slate-950 tabular-nums">
                            {formatCurrency(stats.totalAmazonFee)}
                          </span>
                        )}
                        {col.id === "thue" && (
                          <span className="font-bold text-slate-950 tabular-nums">
                            {formatCurrency(stats.totalThue)}
                          </span>
                        )}
                        {col.id === "promotion" && (
                          <span className="font-bold text-slate-950 tabular-nums">
                            {formatCurrency(stats.totalPromotion)}
                          </span>
                        )}
                        {col.id === "return_cost" && (
                          <span className="font-bold text-slate-950 tabular-nums">
                            {formatCurrency(stats.totalReturnCost)}
                          </span>
                        )}
                        {/* Profit: bold và màu xanh như yêu cầu */}
                        {isProfitCol && (
                          <span
                            className="font-bold tabular-nums text-black"
                          >
                            {formatCurrency(stats.totalProfit + totalMonthFees)}
                          </span>
                        )}
                        {col.id === "net_profit" && (
                          <span className={`font-bold tabular-nums ${stats.totalNetProfit == null ? "text-slate-300" : "text-black"}`}>
                            {stats.totalNetProfit == null ? "—" : formatCurrency(stats.totalNetProfit + totalMonthFees)}
                          </span>
                        )}
                        {col.id === "balance" && (
                          <span className="font-bold text-slate-950 tabular-nums">
                            {formatCurrency(stats.totalBalance)}
                          </span>
                        )}
                        {col.id === "roi" && (
                          <span className="font-bold text-slate-950 tabular-nums">
                            {formatPercent(stats.avgRoi)}
                          </span>
                        )}
                        {col.id === "tacos" && (
                          <span className="font-bold text-slate-950 tabular-nums">
                            {formatPercent(stats.avgTacos)}
                          </span>
                        )}
                        {col.id === "acos" && (
                          <span className="font-bold text-slate-950 tabular-nums">
                            {formatPercent(stats.avgAcos)}
                          </span>
                        )}
                        {col.id === "margin" && (
                          <span className="font-bold text-slate-950 tabular-nums">
                            {formatPercent(stats.avgMargin)}
                          </span>
                        )}
                        {col.id === "margin_pre_ads" && (
                          <span className="font-bold text-slate-950 tabular-nums">
                            {formatPercent(
                              stats.avgMarginPreAds ??
                                (stats.totalRevenue > 0
                                  ? (stats.totalRevenue - stats.totalBasecost - stats.totalAmazonFee) / stats.totalRevenue
                                  : 0)
                            )}
                          </span>
                        )}
                        {col.id === "profit_per_item" && (() => {
                          const ppi = stats.totalQuantity > 0 ? (stats.totalProfit + totalMonthFees) / stats.totalQuantity : 0;
                          return (
                            <span className="font-bold tabular-nums text-slate-950">
                              {formatCurrency(ppi)}
                            </span>
                          );
                        })()}
                        {col.id === "revenue_ads" && (
                          <span className="font-bold text-slate-950 tabular-nums">
                            {formatCurrency(stats.totalRevenueAds)}
                          </span>
                        )}
                        {col.id === "quantity_ads" && (
                          <span className="text-slate-400 text-[11px]">—</span>
                        )}
                        {col.id === "clicks" && (
                          <span className="font-bold text-slate-950 tabular-nums">
                            {formatInteger(stats.totalClicks)}
                          </span>
                        )}
                        {col.id === "organic_sales" && (
                          <span className="font-bold text-slate-950 tabular-nums">
                            {formatInteger(stats.totalQuantity - (stats.totalQuantityAds ?? 0))}
                          </span>
                        )}
                        {col.id === "aov" && (
                          <span className="font-bold text-slate-950 tabular-nums">
                            {formatCurrency(stats.totalQuantity > 0 ? stats.totalRevenue / stats.totalQuantity : 0)}
                          </span>
                        )}
                        {col.id === "basecost_per_item" && (
                          <span className="font-bold text-slate-950 tabular-nums">
                            {formatCurrency(stats.totalQuantity > 0 ? stats.totalBasecost / stats.totalQuantity : 0)}
                          </span>
                        )}
                        {col.id === "ads_per_item" && (
                          <span className="font-bold text-slate-950 tabular-nums">
                            {formatCurrency(stats.totalQuantity > 0 ? stats.totalAdsFee / stats.totalQuantity : 0)}
                          </span>
                        )}
                        {col.id.startsWith("ly_") && (() => {
                          const cell = lastYearAggCell(col.id, lastYearTotal, stats.totalProfit + totalMonthFees, false);
                          return (
                            <span className={`font-bold tabular-nums ${cell?.cls || "text-slate-950"}`}>{cell?.text}</span>
                          );
                        })()}
                      </td>
                    );
                  })}
                </tr>
              )}
            </thead>

            {/* TBODY */}
            <tbody
              className={`divide-y divide-slate-100 text-xs transition-opacity duration-200 ${
                loading && items.length > 0 ? "opacity-60 pointer-events-none" : "opacity-100"
              }`}
            >
              {loading && items.length === 0 ? (
                <AccountingTableSkeletonRows rows={10} colSpan={visibleColumns.length} />
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={visibleColumns.length} className="text-center py-12 text-slate-400">
                    Không tìm thấy dữ liệu {channelLabel} cho khoảng thời gian đã chọn.
                  </td>
                </tr>
              ) : (
                (grouped
                  ? monthRows
                  : filteredItems.map((item, index): DailyRow<DailyItem> => ({ kind: "day", key: item.id, item, index }))
                ).map((row) => {
                  if (row.kind !== "day") return renderGroupRow(row);
                  const { item, index } = row;
                  const rowBg = "bg-white";

                  return (
                    <tr
                      key={item.id}
                      className={`${rowBg} hover:bg-amber-50/40 transition-colors group`}
                    >
                      {visibleColumns.map((col) => {
                        const f = getCellFreezeProps(col.id);
                        const resultCol = (col.id === "profit" || col.id === "net_profit") && !item.no_data;
                        const resultColor = resultCol ? resultBg(col.id === "profit" ? item.profit : item.net_profit) : undefined;
                        const cellBg = resultColor
                          ? { backgroundColor: resultColor }
                          : f.isFrozen
                          ? { backgroundColor: "#ffffff" }
                          : {};

                        return (
                          <td
                            key={col.id}
                            style={{ ...f.style, ...cellBg }}
                            className={`${resultColor ? "" : profitColClass(col.id, "body")}${lySep(col.id)} py-1.5 px-2.5 text-xs border-b border-slate-200 whitespace-nowrap ${
                              f.isBoundary
                                ? "border-r-2 border-r-slate-300 shadow-[3px_0_6px_-2px_rgba(0,0,0,0.08)]"
                                : "border-r border-slate-200"
                            } ${
                              col.align === "center"
                                ? "text-center"
                                : col.align === "right"
                                ? "text-right font-mono"
                                : "text-left"
                            }`}
                          >
                            {/* Tuần */}
                            {col.id === "week" && (
                              <span className="inline-block px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-bold">
                                {item.week?.startsWith("Tuần ") ? item.week.replace(/^Tuần\s*/i, "T") : item.week}
                              </span>
                            )}

                            {/* Date */}
                            {col.id === "date" && (
                              <span className={`font-bold font-mono text-[11.5px] ${item.no_data ? "text-slate-400" : "text-slate-900"}`}>
                                {item.date}
                              </span>
                            )}

                            {/* Ngày năm nay chưa có số (bù cho đủ khoảng): bỏ trống các ô năm nay, vẫn hiện khối năm trước */}
                            {!item.no_data && (<>

                            {/* Revenue */}
                            {col.id === "revenue" && (
                              <span className="font-normal text-slate-900 tabular-nums">
                                {formatCurrency(item.revenue)}
                              </span>
                            )}

                            {/* Quantity */}
                            {col.id === "quantity" && (
                              <span className="font-normal text-slate-900 tabular-nums">
                                {formatInteger(item.quantity)}
                              </span>
                            )}

                            {/* Ads Fee */}
                            {col.id === "ads_fee" && (
                              <span className="font-normal text-slate-900 tabular-nums">
                                {formatCurrency(item.ads_fee)}
                              </span>
                            )}

                            {/* Base Cost */}
                            {col.id === "basecost" && (
                              <span className="font-normal text-slate-900 tabular-nums">
                                {formatCurrency(item.basecost)}
                              </span>
                            )}

                            {/* AMZ Fee */}
                            {col.id === "amazon_fee" && (
                              <span className="font-normal text-slate-900 tabular-nums">
                                {formatCurrency(item.amazon_fee)}
                              </span>
                            )}

                            {/* Thuế */}
                            {col.id === "thue" && (
                              <span className="font-normal text-slate-900 tabular-nums">
                                {formatCurrency(item.thue)}
                              </span>
                            )}

                            {/* Promotion */}
                            {col.id === "promotion" && (
                              <span className="font-normal text-slate-900 tabular-nums">
                                {formatCurrency(item.promotion)}
                              </span>
                            )}

                            {/* Refund */}
                            {col.id === "return_cost" && (
                              <span className="font-normal tabular-nums text-black">
                                {formatCurrency(item.return_cost)}
                              </span>
                            )}

                            {/* Profit: font-semibold và xanh/đỏ như yêu cầu */}
                            {col.id === "profit" && (
                              <span className="font-bold tabular-nums text-black">
                                {formatCurrency(item.profit)}
                              </span>
                            )}

                            {col.id === "net_profit" && (
                              <span className={`tabular-nums ${item.net_profit == null ? "text-slate-300" : "text-black"}`}>
                                {formatCurrency(item.net_profit)}
                              </span>
                            )}

                            {/* Balance */}
                            {col.id === "balance" && (
                              <span className="font-normal text-slate-900 tabular-nums">
                                {formatCurrency(item.balance)}
                              </span>
                            )}

                            {/* ROI */}
                            {col.id === "roi" && (
                              <span className="tabular-nums font-normal text-slate-700">
                                {formatPercent(item.roi)}
                              </span>
                            )}

                            {/* TACOS */}
                            {col.id === "tacos" && (
                              <span className="font-normal tabular-nums text-black">
                                {formatPercent(item.tacos)}
                              </span>
                            )}

                            {/* ACOS */}
                            {col.id === "acos" && (
                              <span className="font-normal tabular-nums text-black">
                                {formatPercent(item.acos)}
                              </span>
                            )}

                            {/* % Profit (Margin) */}
                            {col.id === "margin" && (
                              <span className="font-normal tabular-nums text-black">
                                {formatPercent(item.margin)}
                              </span>
                            )}

                            {/* % Profit trước ADS */}
                            {col.id === "margin_pre_ads" && (
                              <span className="tabular-nums font-normal text-slate-700">
                                {formatPercent(item.margin_pre_ads)}
                              </span>
                            )}

                            {/* Profit / item: chữ đen, không in đậm */}
                            {col.id === "profit_per_item" && (
                              <span className="font-normal tabular-nums text-black">
                                {formatCurrency(item.profit_per_item)}
                              </span>
                            )}

                            {/* Revenue ads */}
                            {col.id === "revenue_ads" && (
                              <span className="tabular-nums text-slate-700">
                                {formatCurrency(item.revenue_ads)}
                              </span>
                            )}

                            {/* Quantity ads */}
                            {col.id === "quantity_ads" && (
                              <span className="tabular-nums text-slate-700">
                                {formatInteger(item.quantity_ads)}
                              </span>
                            )}

                            {/* Clicks */}
                            {col.id === "clicks" && (
                              <span className="tabular-nums text-slate-700">
                                {formatInteger(item.clicks)}
                              </span>
                            )}

                            {/* FBM: Organic sale, AOV, Basecost/item, Ads/Item */}
                            {col.id === "organic_sales" && (
                              <span className="tabular-nums text-slate-700">
                                {item.organic_sales == null ? "—" : formatInteger(item.organic_sales)}
                              </span>
                            )}
                            {(col.id === "aov" || col.id === "basecost_per_item" || col.id === "ads_per_item") && (
                              <span className="tabular-nums text-slate-700">
                                {formatCurrency(item[col.id])}
                              </span>
                            )}

                            </>)}

                            {/* Khối so sánh cùng ngày năm trước (trống khi năm trước không có số) */}
                            {col.id.startsWith("ly_") && (() => {
                              const v = lastYearValue(item, col.id);
                              if (v == null) return null;
                              if (col.id === "ly_growth")
                                return <span className={`tabular-nums ${growthClass(v)}`}>{formatGrowth(v)}</span>;
                              const text =
                                col.id === "ly_quantity" ? formatInteger(v) : col.id === "ly_tacos" ? formatPercent(v) : formatCurrency(v);
                              return <span className="font-normal tabular-nums text-black">{text}</span>;
                            })()}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
      {showSummary && (
        <DailySummaryPanel
          items={realItems}
          aggs={monthAggs}
          fees={fbm ? null : serviceFees}
          onClose={toggleSummary}
        />
      )}
      </div>

      {/* COLUMN CONTEXT MENU */}
      {columnContextMenu && (() => {
        const field = columnContextMenu.field;
        const col = columns.find((item) => item.id === field);
        const colLabel = col?.label || field;
        const visibleIndex = visibleColumns.findIndex((item) => item.id === field);
        const isCurrentBoundary =
          visibleIndex >= 0 &&
          frozenColumns.includes(field) &&
          !visibleColumns.slice(visibleIndex + 1).some((item) => frozenColumns.includes(item.id));

        return (
          <ColumnHeaderMenu
            key={field}
            anchor={{ x: columnContextMenu.x, y: columnContextMenu.y }}
            title={colLabel}
            sortDir={sortField === field ? sortDirection : null}
            textSort={field === "week"}
            onSort={(dir) => {
              setSortField(field);
              setSortDirection(dir);
            }}
            actions={<>
              <button
                type="button"
                onClick={() => {
                  handleAutoFitColumn(field);
                  setColumnContextMenu(null);
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
              >
                <SlidersHorizontalIcon size={14} className="shrink-0 text-amber-600" />
                <span>Thu nhỏ cột</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowColumnModal(true);
                  setColumnContextMenu(null);
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
              >
                <PencilSimpleIcon size={14} className="shrink-0 text-slate-500" />
                <span>Setting cột</span>
              </button>

              {!isCurrentBoundary ? (
                <button
                  type="button"
                  onClick={() => {
                    handleSetFrozenThrough(field);
                    setColumnContextMenu(null);
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-left text-xs font-bold text-amber-950 transition hover:bg-amber-100"
                >
                  <LockIcon size={14} weight="bold" className="shrink-0 text-amber-600" />
                  <span>Khóa đến cột này</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    handleResetFrozenColumns();
                    setColumnContextMenu(null);
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
                >
                  <LockOpenIcon size={14} weight="bold" className="shrink-0 text-amber-600" />
                  <span>Về khóa mặc định (Date)</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  handleQuickHideColumn(field);
                  setColumnContextMenu(null);
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-semibold text-rose-700 transition hover:bg-rose-50"
              >
                <EyeSlashIcon size={14} className="shrink-0 text-rose-500" />
                <span>Ẩn cột này</span>
              </button>
            </>}
            options={filterOptionsFor(items, field, valueFilters, dailyValue)}
            selected={valueFilters[field]}
            onApply={(next) =>
              setValueFilters((prev) => {
                const out = { ...prev };
                if (next) out[field] = next;
                else delete out[field];
                return out;
              })
            }
            onClose={() => setColumnContextMenu(null)}
          />
        );
      })()}

      {/* FOOTER BAR */}
      <div className="bg-slate-100 px-3 py-1.5 border-t border-slate-200 text-xs text-slate-500 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span>
            Hiển thị <strong>{items.length}</strong> / <strong>{total}</strong> ngày
          </span>
        </div>
        <div className="flex items-center gap-3 text-[11px] text-slate-400">
          <span>Dữ liệu tự động tổng hợp từ Orders, Ads, Returns & Basecost</span>
        </div>
      </div>

      {/* COLUMN MANAGER MODAL */}
      <ColumnManagerModal
        isOpen={showColumnModal}
        onClose={() => setShowColumnModal(false)}
        title={`${channelLabel} - DOANH THU THEO NGÀY`}
        columns={columns}
        onSave={handleSaveColumns}
        onReset={handleResetColumns}
      />
    </div>
  );
}
