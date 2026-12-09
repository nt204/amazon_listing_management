"use client";

import { AccountingFreshness } from "./accounting-freshness";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ArrowClockwiseIcon,
  ArrowDownRightIcon,
  ArrowUpRightIcon,
  BankIcon,
  CaretDownIcon,
  ChartPieSliceIcon,
  CoinsIcon,
  CurrencyDollarIcon,
  CaretRightIcon,
  CheckIcon,
  MegaphoneIcon,
  PercentIcon,
  QuestionIcon,
  ShoppingBagIcon,
  SparkleIcon,
  StorefrontIcon,
  TargetIcon,
  UsersThreeIcon,
  WarningCircleIcon,
  WarningIcon,
  type Icon,
} from "@phosphor-icons/react";
import type { Store } from "@/lib/accounting/types";
import { AgentChatPanel, type AgentChatRequest } from "@/components/agents/agent-chat-panel";
import { GuideAssistant } from "@/components/guide/guide-assistant";
import { ACC_DASHBOARD_TOURS } from "@/lib/guide/acc-dashboard-tours";

// AI đối soát kế toán (nút "Hỏi AI", nút "?" trên thẻ KPI, panel chat) đang TẠM ẨN.
// Bật lại: đặt NEXT_PUBLIC_AI_RECONCILIATION=1 trong .env rồi build / khởi động lại. API /api/agents/* vẫn giữ nguyên.
const AI_RECONCILIATION_ENABLED = process.env.NEXT_PUBLIC_AI_RECONCILIATION === "1";
import { DataQualityBanner } from "@/components/accounting/data-quality-banner";
import type {
  AccountingDashboardData,
  DashboardSeriesPoint,
  DashboardStoreRow,
  DashboardTotals,
  DashboardSkuGroup,
  DashboardSkuGroupData,
} from "@/lib/accounting/dashboard-db";
import {
  dashboardChartGranularity,
  dashboardCompareMode,
  dashboardPresetRange,
  dashboardRangeUnit,
  previousMonthRange,
  resolveDashboardPeriods,
  type DashboardChartGranularity,
} from "@/lib/accounting/dashboard-periods";
import { summarizeRange, type DashboardDay, type DashboardTotals as Totals } from "@/lib/accounting/dashboard-totals";
import { listTeams, parseStoreTeams, storeCanView, storeHasTeam } from "@/lib/accounting/store-teams";
import { PpcAmazonDatePicker, type DateRange } from "@/components/ppc/ppc-amazon-date-picker";
import { getAmazonLatestAvailableDate, getThisMonthDateRange } from "./financials-date-utils";
import { TopSellingProducts } from "./top-selling-products";

const STORE_IDS_KEY = "acc_dashboard_store_ids";
// v3: chỉ giữ các kiểu so sánh có ý nghĩa ở mọi cấp độ ngày / tuần / tháng.
// v4: lưu kiểu so sánh "prev" (kỳ trước) | "yoy" (cùng kỳ năm trước) | "none"
/** Các kỳ so sánh đang tick, vd "prev,yoy" ("" = không so sánh). v4 lưu 1 kỳ → đọc để chuyển sang. */
const COMPARE_KEY = "acc_dashboard_compare_v5";
const COMPARE_KEY_V4 = "acc_dashboard_compare_v4";

const STORE_COLORS = ["#8b5cf6", "#f59e0b", "#10b981", "#ef4444", "#3b82f6", "#ec4899", "#14b8a6", "#6366f1"];

const SERIES = [
  { key: "revenue", label: "Revenue", color: "#3b82f6" },
  { key: "profit", label: "Profit", color: "#22c55e" },
  { key: "quantity", label: "Units", color: "#f59e0b" },
] as const;
type SeriesKey = (typeof SERIES)[number]["key"];
/** Chuỗi đếm số lượng (Units): định dạng số nguyên. */
const COUNT_SERIES = new Set<SeriesKey>(["quantity"]);
const formatSeries = (key: SeriesKey, v: number) => (COUNT_SERIES.has(key) ? int.format(Math.round(v)) : money(v));

// ---------- format ----------

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const int = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

function money(v: number): string {
  return usd.format(Math.round(v) || 0);
}

function compactMoney(v: number): string {
  const abs = Math.abs(v);
  const sign = v < 0 ? "-" : "";
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(abs >= 10_000 ? 0 : 1)}K`;
  return `${sign}$${Math.round(abs)}`;
}

function pct(v: number, digits = 1): string {
  return `${(v * 100).toFixed(digits)}%`;
}

/** Tỷ lệ chỉ có nghĩa khi mẫu số > 0; ngược lại hiển thị "—". */
function ratioOrDash(v: number, base: number): string {
  return base > 0 ? pct(v) : "—";
}

// Ngưỡng cảnh báo đỏ ở bảng Team / Stores Performance: Margin < 15%, TACOS > 30%
const BAD_MARGIN = 0.15;
const BAD_TACOS = 0.3;
const BAD_TEXT = "!text-rose-600";
/** Margin (đỏ khi < 15%); không có doanh thu → "—". */
function MarginCell({ t, cls = "" }: { t: { margin: number; revenue: number }; cls?: string }) {
  if (t.revenue <= 0) return <span className="text-slate-400">—</span>;
  return <span className={t.margin < BAD_MARGIN ? BAD_TEXT : cls}>{pct(t.margin)}</span>;
}
/** TACOS (đỏ khi > 30%); không có doanh thu → "—". */
function TacosCell({ t }: { t: { tacos: number; revenue: number } }) {
  if (t.revenue <= 0) return <span className="text-slate-400">—</span>;
  return <span className={t.tacos > BAD_TACOS ? BAD_TEXT : ""}>{pct(t.tacos)}</span>;
}

/** Cộng n ngày cho chuỗi YYYY-MM-DD */
function addDays(d: string, n: number): string {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

// Định dạng ngày kiểu Việt: 1/10, 1/10/2026, T10
function shortDate(d: string): string {
  const [, m, day] = d.split("-");
  return `${Number(day)}/${Number(m)}`;
}

function longDate(d: string): string {
  return `${shortDate(d)}/${d.slice(0, 4)}`;
}

function monthLabel(key: string, withYear: boolean): string {
  const [y, m] = key.split("-");
  return withYear ? `T${Number(m)}/${y}` : `T${Number(m)}`;
}

function changeRatio(cur: number, prev: number | undefined): number | null {
  if (prev == null || prev === 0) return null;
  return (cur - prev) / Math.abs(prev);
}

// ---------- animation ----------

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return reduced;
}

function useCountUp(target: number, duration = 600): number {
  const reduced = usePrefersReducedMotion();
  const [value, setValue] = useState(0);
  const currentRef = useRef(0);

  useEffect(() => {
    const from = currentRef.current;
    const t0 = performance.now();
    const total = reduced ? 0 : duration;
    let raf = 0;
    const tick = (now: number) => {
      const p = total > 0 ? Math.min(1, (now - t0) / total) : 1;
      const eased = 1 - Math.pow(1 - p, 3);
      const next = from + (target - from) * eased;
      currentRef.current = next;
      setValue(next);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, duration, reduced]);

  return value;
}

/** true sau frame đầu tiên — để thanh tỷ lệ chạy từ 0 và biểu đồ vẽ sau khi KPI đã hiện. */
function useMounted(): boolean {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    const raf = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(raf);
  }, []);
  return mounted;
}

/** Độ rộng thực của phần tử (ResizeObserver) — dùng để thưa nhãn biểu đồ trên màn hẹp. */
function useElementWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

function AnimatedNumber({ value, format }: { value: number; format: (v: number) => string }) {
  const animated = useCountUp(value);
  return <>{format(animated)}</>;
}

// ---------- small UI ----------

function Card({
  children,
  className = "",
  delay = 0,
  "data-tour": dataTour,
  onMouseEnter,
}: {
  children: React.ReactNode;
  className?: string;
  delay?: number;
  "data-tour"?: string;
  onMouseEnter?: () => void;
}) {
  return (
    <div
      data-tour={dataTour}
      onMouseEnter={onMouseEnter}
      className={`acc-rise rounded-2xl border border-slate-200/70 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04),0_8px_24px_-12px_rgba(15,23,42,0.08)] ${className}`}
      style={{ animationDelay: `${delay}ms` }}
    >
      {children}
    </div>
  );
}

// Quy ước màu: tăng = xanh, giảm = đỏ (kể cả chi phí)
function DeltaPill({ ratio }: { ratio: number | null }) {
  if (ratio == null || !Number.isFinite(ratio)) {
    return <span className="text-[15px] font-medium text-slate-400">—</span>;
  }
  const up = ratio >= 0;
  const abs = Math.abs(ratio * 100).toFixed(1);
  return (
    <span
      title="vs. comparison period"
      className={`inline-flex items-center gap-0.5 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[13px] font-semibold tabular-nums ${
        up ? "bg-emerald-50 text-emerald-600" : "bg-rose-50 text-rose-600"
      }`}
    >
      {/* Mũi tên + màu đã thể hiện tăng / giảm nên không thêm dấu +/− */}
      {up ? <ArrowUpRightIcon size={12} weight="bold" /> : <ArrowDownRightIcon size={12} weight="bold" />}
      {abs}%
    </span>
  );
}

function useClickOutside(ref: React.RefObject<HTMLElement | null>, open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const handle = (event: PointerEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) onClose();
    };
    window.addEventListener("pointerdown", handle);
    return () => window.removeEventListener("pointerdown", handle);
  }, [ref, open, onClose]);
}

function DropdownShell({
  label,
  icon,
  open,
  setOpen,
  children,
  widthClass = "w-56",
  variant = "default",
  align = "right",
  className = "",
  active = false,
  toggleTour,
  panelTour,
}: {
  label: string;
  icon?: React.ReactNode;
  open: boolean;
  setOpen: (open: boolean) => void;
  children: React.ReactNode;
  widthClass?: string;
  variant?: "default" | "chip";
  align?: "left" | "right";
  className?: string;
  /** Chip đang bật (vd đang so sánh): tô tím nhạt. */
  active?: boolean;
  /** Khóa data-tour cho nút mở menu / khung menu (trợ lý hướng dẫn). */
  toggleTour?: string;
  panelTour?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), [setOpen]);
  useClickOutside(ref, open, close);
  return (
    <div ref={ref} className={`relative ${className}`}>
      <button
        type="button"
        data-tour={toggleTour}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={`flex cursor-pointer items-center justify-between gap-2 border text-[13px] font-semibold transition-colors ${
          active ? "border-indigo-300 bg-indigo-50 text-indigo-700" : "border-slate-200 bg-white text-slate-800 hover:border-slate-300"
        } ${
          variant === "chip" ? "rounded-full px-3 py-1" : "w-full min-w-0 rounded-xl px-3 py-2 shadow-2xs max-sm:min-h-[42px] @min-[640px]:min-w-[150px]"
        }`}
      >
        <span className="flex min-w-0 items-center gap-2">
          {icon}
          <span className="truncate">{label}</span>
        </span>
        <CaretDownIcon size={13} weight="bold" className={`shrink-0 text-slate-400 transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
      </button>
      <div
        data-tour={panelTour}
        inert={!open}
        className={`absolute z-40 mt-1.5 rounded-xl ${align === "left" ? "left-0 origin-top-left" : "right-0 origin-top-right"} border border-slate-200 bg-white p-1 shadow-xl transition-all duration-150 ${widthClass} ${
          open ? "scale-100 opacity-100" : "pointer-events-none scale-95 opacity-0"
        }`}
      >
        {children}
      </div>
    </div>
  );
}

function MenuItem({
  active,
  onClick,
  children,
  itemTour,
  pressed,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
  /** Khóa data-tour (trợ lý hướng dẫn). */
  itemTour?: string;
  /** aria-pressed khác `active` (tour dùng để biết có cần bấm hay không). */
  pressed?: boolean;
}) {
  return (
    <button
      type="button"
      data-tour={itemTour}
      aria-pressed={pressed ?? active}
      onClick={onClick}
      className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] font-medium transition-colors ${
        active ? "bg-indigo-50 text-indigo-700 font-semibold" : "text-slate-700 hover:bg-slate-50"
      }`}
    >
      <span className="flex min-w-0 flex-1 items-center gap-2">{children}</span>
      {active && <CheckIcon size={13} weight="bold" className="shrink-0 text-indigo-600" />}
    </button>
  );
}

// ---------- KPI ----------

interface KpiDef {
  id: string;
  label: string;
  accent: KpiAccent;
  icon: Icon;
  value: number;
  format: (v: number) => string;
  ratio: number | null;
  negativeRed?: boolean;
  /** Mã chỉ số trong danh mục của AI đối soát (lib/metrics/accounting/definitions.ts). */
  metricId?: string;
  /** Lấy số của thẻ từ 1 phản hồi dashboard (popover Today / This month / This year). null = không có số. */
  pick: (d: AccountingDashboardData) => number | null;
}

// Mỗi chỉ số 1 màu nhấn nhẹ: chỉ tô ô icon, thẻ giữ nền trắng cho dễ đọc số.
const ACCENTS = {
  emerald: "bg-emerald-50 text-emerald-600 ring-emerald-100",
  indigo: "bg-indigo-50 text-indigo-600 ring-indigo-100",
  rose: "bg-rose-50 text-rose-600 ring-rose-100",
  sky: "bg-sky-50 text-sky-600 ring-sky-100",
  amber: "bg-amber-50 text-amber-600 ring-amber-100",
  cyan: "bg-cyan-50 text-cyan-600 ring-cyan-100",
  teal: "bg-teal-50 text-teal-600 ring-teal-100",
};
type KpiAccent = keyof typeof ACCENTS;

function KpiCard({
  kpi,
  delay,
  showDelta,
  compareLabel,
  onAsk,
  dataTour,
  popover,
  onHover,
}: {
  kpi: KpiDef;
  delay: number;
  showDelta: boolean;
  compareLabel: string;
  /** Bấm "?" để hỏi AI đối soát về con số này. */
  onAsk?: () => void;
  dataTour?: string;
  /** Khung hiện khi rê chuột vào thẻ (vd. Profit hôm nay / tháng này / năm nay). */
  popover?: React.ReactNode;
  /** Rê chuột vào thẻ lần đầu → tải số cho popover. */
  onHover?: () => void;
}) {
  const KpiIcon = kpi.icon;
  const formatted = kpi.format(kpi.value);
  // Tự động thu nhỏ cỡ chữ linh hoạt khi số dài (hàng triệu, trăm nghìn) để không bị che số / cắt '...'
  const isLargeNumber = formatted.length >= 10;
  const isMediumNumber = formatted.length >= 8;
  const sizeClasses = isLargeNumber
    ? "text-[16px] @min-[160px]:text-[18px] @min-[200px]:text-[21px]"
    : isMediumNumber
    ? "text-[18px] @min-[160px]:text-[20px] @min-[200px]:text-[23px]"
    : "text-[21px] @min-[160px]:text-[23px] @min-[190px]:text-[25px]";

  return (
    <Card
      delay={delay}
      data-tour={dataTour}
      onMouseEnter={onHover}
      className={`@container group p-3 transition-[box-shadow,border-color] duration-300 hover:border-slate-300/80 hover:shadow-md @min-[190px]:p-3.5 ${
        popover ? "relative hover:z-30" : ""
      }`}
    >
      <div className="min-w-0">
        <div className="flex items-center justify-between gap-1.5">
          <span className="flex min-w-0 items-center gap-1">
            <span
              title={popover ? undefined : kpi.label}
              className="truncate text-[11px] font-semibold uppercase tracking-[0.05em] text-slate-500 @min-[180px]:text-[11.5px] max-sm:overflow-visible max-sm:whitespace-normal"
            >
              {kpi.label}
            </span>
            {onAsk && (
              <button
                type="button"
                onClick={onAsk}
                title={`Hỏi AI: ${kpi.label} từ đâu ra, vì sao thay đổi?`}
                aria-label={`Hỏi AI về ${kpi.label}`}
                className="shrink-0 cursor-pointer rounded-full text-slate-300 opacity-60 transition-[color,opacity] hover:text-indigo-600 hover:opacity-100 focus-visible:opacity-100 group-hover:opacity-100"
              >
                <QuestionIcon size={13} weight="bold" />
              </button>
            )}
          </span>
          <span
            className={`hidden h-6 w-6 shrink-0 items-center justify-center rounded-lg ring-1 ring-inset @min-[140px]:flex @min-[180px]:h-7 @min-[180px]:w-7 ${ACCENTS[kpi.accent]}`}
          >
            <KpiIcon size={14} weight="bold" />
          </span>
        </div>
        <div
          title={popover ? undefined : formatted}
          className={`mt-1.5 truncate font-bold leading-tight tracking-tight tabular-nums max-sm:overflow-visible max-sm:break-words max-sm:whitespace-normal ${sizeClasses} ${
            kpi.negativeRed && kpi.value < 0 ? "text-rose-600" : "text-slate-900"
          }`}
        >
          <AnimatedNumber value={kpi.value} format={kpi.format} />
        </div>
        {showDelta && (
          <div className="mt-2 flex min-w-0 items-center gap-1.5 max-sm:flex-wrap">
            <DeltaPill ratio={kpi.ratio} />
            {compareLabel && <span className="truncate text-[11px] text-slate-400">{compareLabel}</span>}
          </div>
        )}
      </div>
      {popover && (
        <div
          role="tooltip"
          className="pointer-events-none invisible absolute left-0 top-full z-40 mt-1.5 w-full min-w-[220px] translate-y-1 rounded-xl border border-slate-200 bg-white p-3 opacity-0 shadow-lg transition-[opacity,transform,visibility] delay-0 duration-150 group-hover:visible group-hover:translate-y-0 group-hover:opacity-100 group-hover:delay-[400ms]"
        >
          {popover}
        </div>
      )}
    </Card>
  );
}

// ---------- trend chart ----------

type ChartPoint = AggregatedChartPoint & Partial<Record<`${"compare" | "compare2"}_${SeriesKey}`, number>>;
type ChartGranularity = DashboardChartGranularity;

/** So sánh với: kỳ trước hoặc cùng kỳ năm trước; null = không so sánh. */
type CompareBase = "prev" | "yoy";

function compareLabel(base: CompareBase): string {
  return base === "yoy" ? "Năm trước" : "Tháng trước";
}


/** Đặt trong biểu đồ nhưng điều khiển chung cho KPI, biểu đồ và P&L: so với kỳ nào. */
const GRANULARITY_OPTIONS: { key: ChartGranularity; label: string }[] = [
  { key: "day", label: "Ngày" },
  { key: "week", label: "Tuần" },
  { key: "month", label: "Tháng" },
];

function PeriodControls({
  granularity,
  onGranularityChange,
}: {
  /** Cách gộp biểu đồ: mặc định suy ra từ khoảng ngày, người dùng chọn lại được Ngày / Tuần / Tháng. */
  granularity: ChartGranularity;
  onGranularityChange?: (granularity: ChartGranularity) => void;
}) {
  if (!onGranularityChange) return null;
  return (
    <div data-tour="acc-dash-granularity" className="inline-flex rounded-lg bg-slate-100 p-0.5" role="tablist" aria-label="Gộp biểu đồ theo">
      {GRANULARITY_OPTIONS.map((o) => (
        <button
          key={o.key}
          type="button"
          role="tab"
          aria-selected={granularity === o.key}
          onClick={() => onGranularityChange(o.key)}
          className={`cursor-pointer rounded-md px-3 py-1 text-[13px] font-semibold transition-colors ${
            granularity === o.key ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500 hover:text-slate-800"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Một kỳ so sánh đang bật: dữ liệu nằm ở point.compare (kỳ chính, dùng cho KPI / bảng) hoặc point.compare2 (kỳ thêm). */
interface CompareSlot {
  field: "compare" | "compare2";
  /** Tổng cả kỳ so sánh; null = đang tải. */
  totals: DashboardTotals | null;
  period: { startDate: string; endDate: string } | null;
  /** Cả kỳ không có ngày nào có dữ liệu (vd chưa nhập năm trước) → không vẽ (tránh hiểu nhầm là $0). */
  empty: boolean;
}

/** Mỗi kỳ một màu như Compare Sales của Amazon: Kỳ này xanh ngọc, Kỳ trước đỏ, Năm trước cam. */
const CURRENT_COLOR = "#0e9aa7";
const PREV_COLOR = "#e5484d";
const YOY_COLOR = "#f59e0b";
const compareColor = (base: CompareBase) => (base === "yoy" ? YOY_COLOR : PREV_COLOR);

function LineSwatch({ color, dash }: { color: string; dash?: string }) {
  return (
    <svg width="19" height="6" viewBox="0 0 19 6" className="shrink-0" aria-hidden>
      <line x1="1" y1="3" x2="18" y2="3" stroke={color} strokeWidth="2.5" strokeDasharray={dash} />
    </svg>
  );
}

/** % thay đổi gọn: quá ±999% (thường do kỳ so sánh gần 0 hoặc đổi dấu) thì ghi ">+999%" để không tràn ô. */
function changeText(change: number | null): string {
  if (change == null) return "—";
  const abs = Math.abs(change * 100);
  if (abs > 999) return change >= 0 ? ">+999%" : "<−999%";
  return `${change >= 0 ? "+" : "−"}${abs.toFixed(abs >= 100 ? 0 : 1)}%`;
}

const changeTone = (change: number | null) =>
  change == null ? "text-slate-300" : change >= 0 ? "text-emerald-600" : "text-rose-500";

type AggregatedChartPoint = DashboardSeriesPoint & {
  rangeStart: string;
  rangeEnd: string;
  compareRangeStart?: string;
  compareRangeEnd?: string;
  /** Kỳ so sánh thứ hai (tick cả Kỳ trước và Năm trước): luôn là Năm trước. */
  compare2?: DashboardSeriesPoint | null;
  compare2RangeStart?: string;
  compare2RangeEnd?: string;
};

/** Tuần Chủ nhật → Thứ 7, khớp bộ chọn ngày (This week / Last week) và lịch Amazon. */
function startOfWeek(date: string): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() - value.getUTCDay());
  return value.toISOString().slice(0, 10);
}

const seriesOf = (key: string, t: Totals): DashboardSeriesPoint => ({
  key,
  revenue: t.revenue,
  profit: t.profit,
  netProfit: t.netProfit,
  adsFee: t.adsFee,
  quantity: t.quantity,
});

/**
 * Theo tháng: mọi tháng từ trendStart (1/1 của năm) đến ngày cuối kỳ; khi so sánh, mỗi tháng so với
 * cùng đoạn lùi monthsBack tháng (1 = tháng trước, 12 = cùng tháng năm trước; 0 = không so sánh).
 */
function monthBuckets(days: DashboardDay[], trendStart: string, endDate: string, monthsBack: number): AggregatedChartPoint[] {
  const pad = (n: number) => String(n).padStart(2, "0");
  const points: AggregatedChartPoint[] = [];
  let [y, m] = trendStart.split("-").map(Number);
  const [endY, endM] = endDate.split("-").map(Number);
  while (y < endY || (y === endY && m <= endM)) {
    const key = `${y}-${pad(m)}`;
    const monthLast = `${key}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
    const rangeStart = `${key}-01` < trendStart ? trendStart : `${key}-01`;
    const rangeEnd = monthLast > endDate ? endDate : monthLast;
    const point: AggregatedChartPoint = {
      ...seriesOf(key, summarizeRange(days, rangeStart, rangeEnd)),
      rangeStart,
      rangeEnd,
      compare: null,
    };
    if (monthsBack > 0) {
      const prev = previousMonthRange(rangeStart, rangeEnd, monthsBack);
      point.compare = seriesOf(prev.startDate.slice(0, 7), summarizeRange(days, prev.startDate, prev.endDate));
      point.compareRangeStart = prev.startDate;
      point.compareRangeEnd = prev.endDate;
    }
    points.push(point);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return points;
}

function aggregateTrend(points: DashboardSeriesPoint[], granularity: ChartGranularity): AggregatedChartPoint[] {
  const groups = new Map<string, AggregatedChartPoint>();
  for (const point of points) {
    const groupKey =
      granularity === "day" ? point.key : granularity === "week" ? startOfWeek(point.key) : point.key.slice(0, 7);
    const existing = groups.get(groupKey);
    const compare = point.compare;
    if (!existing) {
      groups.set(groupKey, {
        key: groupKey,
        rangeStart: point.key,
        rangeEnd: point.key,
        revenue: point.revenue,
        profit: point.profit,
        netProfit: point.netProfit,
        adsFee: point.adsFee,
        quantity: point.quantity,
        compare: compare
          ? {
              key: compare.key,
              revenue: compare.revenue,
              profit: compare.profit,
              netProfit: compare.netProfit,
              adsFee: compare.adsFee,
              quantity: compare.quantity,
            }
          : null,
        compareRangeStart: compare?.key,
        compareRangeEnd: compare?.key,
      });
      continue;
    }

    existing.rangeEnd = point.key;
    existing.revenue += point.revenue;
    existing.profit += point.profit;
    existing.netProfit += point.netProfit;
    existing.adsFee += point.adsFee;
    existing.quantity += point.quantity;
    if (compare) {
      existing.compareRangeEnd = compare.key;
      if (!existing.compare) {
        existing.compare = { ...compare };
        existing.compareRangeStart = compare.key;
      } else {
        existing.compare.revenue += compare.revenue;
        existing.compare.profit += compare.profit;
        existing.compare.netProfit += compare.netProfit;
        existing.compare.adsFee += compare.adsFee;
        existing.compare.quantity += compare.quantity;
      }
    }
  }
  return Array.from(groups.values());
}

/** Chỉ số đang vẽ. Chưa lưu → Profit. */
const METRIC_KEY = "acc_dashboard_metric_v1";
function readSavedMetrics(): SeriesKey[] {
  if (typeof window === "undefined") return ["profit"];
  try {
    const saved = localStorage.getItem(METRIC_KEY)?.split(",") ?? [];
    const metrics = SERIES.map((s) => s.key).filter((key) => saved.includes(key))
      .sort((a, b) => saved.indexOf(a) - saved.indexOf(b));
    return metrics.length ? metrics : ["profit"];
  } catch {
    return ["profit"];
  }
}

/** Props so sánh dùng chung cho biểu đồ và dải Compare. */
interface CompareProps {
  /** Kỳ đang bật (đã tải hoặc đang tải). */
  slots: Partial<Record<CompareBase, CompareSlot>>;
  onToggleCompare: (base: CompareBase) => void;
  /** Khoảng ngày cụ thể của từng lựa chọn so sánh, vd { prev: "1/9 – 25/9", yoy: "1/10 – 25/10/2025" }. */
  comparePreview: Partial<Record<CompareBase, string>>;
}

const COMPARE_BASES: CompareBase[] = ["prev", "yoy"];

/** Dải so sánh kiểu "Compare Sales" của Amazon: tổng kỳ này + ô tick từng kỳ so sánh (tick được nhiều kỳ). */
function CompareStrip({
  period,
  current,
  slots,
  onToggleCompare,
  comparePreview,
}: CompareProps & {
  period: { startDate: string; endDate: string };
  current: DashboardTotals;
}) {
  const bases = COMPARE_BASES;
  const rangeOf = (start: string, end: string) =>
    !start ? "Toàn thời gian" : start === end ? longDate(start) : `${shortDate(start)} – ${longDate(end)}`;
  // Luôn đủ 3 dòng (chưa tick / đang tải / chưa có dữ liệu thì "—") để tick / bỏ tick không làm ô đổi chiều cao.
  const figures = (t: DashboardTotals | null, base?: DashboardTotals) => (
    <div className="mt-1 space-y-0.5 tabular-nums">
      {([
        ["Revenue", t?.revenue, base?.revenue, money],
        ["Profit", t?.profit, base?.profit, money],
        ["Units", t?.quantity, base?.quantity, (v: number) => int.format(Math.round(v))],
      ] as const).map(([label, v, b, fmt]) => {
        // Ô kỳ so sánh: % là kỳ này so với kỳ đó (như cột % trên thẻ KPI)
        const change = b != null && v != null ? changeRatio(b, v) : null;
        return (
          <div
            key={label}
            className={`grid items-baseline gap-x-2 text-[13px] ${
              base ? "grid-cols-[minmax(0,1fr)_auto_3.25rem]" : "grid-cols-[minmax(0,1fr)_auto]"
            }`}
          >
            <span className="truncate text-slate-500">{label}</span>
            <span
              className={`whitespace-nowrap text-right font-semibold ${
                v == null ? "text-slate-300" : v < 0 ? "text-rose-600" : "text-slate-900"
              }`}
            >
              {v == null ? "—" : fmt(v)}
            </span>
            {base && (
              <span className={`whitespace-nowrap text-right text-[10.5px] font-semibold ${changeTone(change)}`} title="Kỳ này so với kỳ so sánh">
                {v == null ? "" : changeText(change)}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );

  return (
    <div
      data-tour="acc-dash-compare-strip"
      className={`mt-3 grid gap-2.5 border-t border-slate-100 pt-3 ${
        bases.length > 1 ? "@min-[640px]:grid-cols-3" : "@min-[520px]:grid-cols-2"
      }`}
    >
      <div className="min-w-0 rounded-xl border-t-[3px] bg-white px-3.5 py-2.5 ring-1 ring-slate-200" style={{ borderTopColor: CURRENT_COLOR }}>
        <p className="flex h-5 items-center text-[13px] font-semibold" style={{ color: CURRENT_COLOR }}>
          Kỳ này
        </p>
        <p className="truncate text-xs text-slate-400">{rangeOf(period.startDate, period.endDate)}</p>
        {figures(current)}
      </div>
      {bases.map((base) => {
        const slot = slots[base];
        const selected = Boolean(slot);
        const color = compareColor(base);
        return (
          <button
            key={base}
            type="button"
            aria-pressed={selected}
            data-tour={base === "yoy" ? "acc-dash-compare-yoy" : "acc-dash-compare-prev"}
            onClick={() => onToggleCompare(base)}
            className={`min-w-0 cursor-pointer rounded-xl border-t-[3px] px-3.5 py-2.5 text-left ring-1 transition-colors ${
              selected ? "bg-white ring-slate-200" : "border-t-slate-200 bg-slate-50/60 ring-slate-100 hover:bg-white hover:ring-slate-200"
            }`}
            style={selected ? { borderTopColor: color } : undefined}
          >
            <span className="flex h-5 items-center gap-2">
              <span
                className={`grid h-4 w-4 shrink-0 place-items-center rounded border text-white ${selected ? "" : "border-slate-300 bg-white"}`}
                style={selected ? { backgroundColor: color, borderColor: color } : undefined}
              >
                {selected && (
                  <svg viewBox="0 0 12 12" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth={2}>
                    <path d="M2.5 6.2 5 8.5l4.5-5" />
                  </svg>
                )}
              </span>
              <span className="truncate text-[13px] font-semibold" style={{ color: selected ? color : "#64748b" }}>
                {compareLabel(base)}
              </span>
            </span>
            <span className={`block truncate pl-6 text-xs ${slot?.empty ? "text-amber-700" : "text-slate-400"}`}>
              {comparePreview[base] || "—"}
              {!slot ? " · bấm để so sánh" : slot.empty ? " · chưa có dữ liệu" : !slot.totals ? " · đang tải…" : ""}
            </span>
            {figures(slot && !slot.empty ? slot.totals : null, current)}
          </button>
        );
      })}
    </div>
  );
}

function TrendChart({
  data,
  granularity: mode,
  onGranularityChange,
  period,
  current,
  delay,
  ...compare
}: CompareProps & {
  /** Các ô ngày / tuần / tháng đã gộp sẵn (kèm compare / compare2 của từng kỳ so sánh). */
  data: AggregatedChartPoint[];
  granularity: ChartGranularity;
  onGranularityChange?: (granularity: ChartGranularity) => void;
  period: { startDate: string; endDate: string };
  current: DashboardTotals;
  delay: number;
}) {
  const { slots } = compare;
  const mounted = useMounted();
  const [chartBoxRef, chartWidth] = useElementWidth<HTMLDivElement>();
  const [metrics, setMetrics] = useState<SeriesKey[]>(readSavedMetrics);
  const selectedSeries = SERIES.filter((s) => metrics.includes(s.key));
  const mixed = selectedSeries.length > 1;
  const hasUnits = metrics.includes("quantity");
  const hasMoney = selectedSeries.some((s) => !COUNT_SERIES.has(s.key));
  const primaryAxis = hasMoney ? "money" : "units";
  const unitsColor = SERIES[2].color;
  const axisFor = (key: SeriesKey) => COUNT_SERIES.has(key) ? "units" : "money";
  const axisTick = { fontSize: 12, fill: "#64748b" };
  const axisWidth = chartWidth > 0 && chartWidth < 420 ? 44 : 52;
  const compareDash = (base: CompareBase) => mixed ? (base === "prev" ? "7 4" : "2 4") : undefined;
  const { peakIndex, troughIndex } = useMemo(() => {
    const values = data.map((point) => point[metrics[0]]);
    return {
      peakIndex: values.indexOf(Math.max(...values)),
      troughIndex: values.lastIndexOf(Math.min(...values)),
    };
  }, [data, metrics]);
  const toggleMetric = (key: SeriesKey) => {
    const next = metrics.includes(key) ? metrics.filter((item) => item !== key) : [...metrics, key];
    if (!next.length) return;
    setMetrics(next);
    try {
      localStorage.setItem(METRIC_KEY, next.join(","));
    } catch {
      // ignore
    }
  };

  // Kỳ so sánh vẽ được: đã bật, có dữ liệu, có điểm trên biểu đồ. Kỳ chính (compare) trước, kỳ thêm (compare2) sau.
  const activeCmps = useMemo(
    () =>
      COMPARE_BASES
        .map((base) => ({ base, slot: slots[base], color: compareColor(base) }))
        .filter((c): c is { base: CompareBase; slot: CompareSlot; color: string } =>
          Boolean(c.slot && !c.slot.empty && data.some((p) => p[c.slot!.field])),
        )
        .sort((a, b) => (a.slot.field === "compare" ? -1 : b.slot.field === "compare" ? 1 : 0)),
    [slots, data],
  );
  const chartData = useMemo<ChartPoint[]>(
    () =>
      data.map((p) => {
        const row: ChartPoint = { ...p };
        for (const field of ["compare", "compare2"] as const) {
          const c = p[field];
          if (!c) continue;
          for (const s of SERIES) row[`${field}_${s.key}`] = c[s.key];
        }
        return row;
      }),
    [data],
  );
  const spansYears = new Set(data.map((p) => p.rangeStart.slice(0, 4))).size > 1;
  const pointMap = useMemo(() => new Map(data.map((p) => [p.key, p])), [data]);
  const formatTick = (key: string) => {
    const point = data.find((item) => item.key === key);
    if (!point) return key;
    if (mode === "day") return shortDate(point.rangeStart);
    if (mode === "month") return monthLabel(point.rangeStart.slice(0, 7), spansYears);
    return point.rangeStart === point.rangeEnd
      ? shortDate(point.rangeStart)
      : `${shortDate(point.rangeStart)} - ${shortDate(point.rangeEnd)}`;
  };
  const activeDot = (color: string) => ({ r: 4.5, fill: color, stroke: "#fff", strokeWidth: 2 });

  return (
    <Card delay={delay} data-tour="acc-dash-trend-chart" className="flex h-full min-w-0 flex-col p-5 max-sm:p-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-slate-900">
          <span className="text-teal-700">{selectedSeries.map((s) => s.label).join(" / ")}</span>{" "}
          theo {GRANULARITY_OPTIONS.find((option) => option.key === mode)?.label.toLowerCase()}
        </h2>
        <PeriodControls granularity={mode} onGranularityChange={onGranularityChange} />
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-1.5 pl-1">
        <div data-tour="acc-dash-metric" role="group" aria-label="Chỉ số trên biểu đồ" className="flex flex-wrap items-center gap-1.5">
          {SERIES.map(({ key, label, color }) => {
            const on = metrics.includes(key);
            return (
              <button
                key={key}
                type="button"
                aria-pressed={on}
                aria-disabled={on && metrics.length === 1}
                onClick={() => toggleMetric(key)}
                className={`inline-flex min-h-10 items-center gap-2 rounded-md px-2.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 ${
                  on ? "font-bold text-slate-950" : "font-medium text-slate-500 hover:text-slate-800"
                }`}
              >
                <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: on ? color : "#cbd5e1" }} />
                {label}
              </button>
            );
          })}
        </div>
      </div>

      <div ref={chartBoxRef} className="mt-2 h-[260px] w-full min-w-0 @min-[420px]:h-[300px] @min-[900px]:h-auto @min-[900px]:min-h-[300px] @min-[900px]:flex-1">
        {!mounted ? null : data.length === 0 ? (
          <div className="grid h-full place-items-center rounded-xl border border-dashed border-slate-200 text-[13px] text-slate-400">
            No data for this period
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart key={mode} data={chartData} margin={{ top: 16, right: 12, bottom: 0, left: 0 }}>
              <CartesianGrid yAxisId={primaryAxis} stroke="#eef2f7" vertical={false} />
              <XAxis
                dataKey="key"
                tickFormatter={formatTick}
                tick={{ fontSize: 12, fill: "#64748b" }}
                axisLine={false}
                tickLine={false}
                minTickGap={24}
                padding={{ left: 16, right: 16 }}
                dy={6}
              />
              {hasMoney && (
                <YAxis yAxisId="money" tickFormatter={compactMoney} tick={axisTick} axisLine={false} tickLine={false} width={axisWidth} />
              )}
              {hasUnits && (
                <YAxis
                  yAxisId="units"
                  orientation={hasMoney ? "right" : "left"}
                  tickFormatter={(value) => int.format(value)}
                  allowDecimals={false}
                  tick={{ ...axisTick, fill: mixed ? unitsColor : axisTick.fill }}
                  axisLine={false}
                  tickLine={false}
                  width={axisWidth}
                />
              )}
              <ReferenceLine yAxisId={primaryAxis} y={0} stroke="#94a3b8" strokeWidth={1.25} />
              <Tooltip
                cursor={{ stroke: "#cbd5e1", strokeDasharray: "3 3" }}
                content={({ active, label }) => {
                  const point = active && label != null ? pointMap.get(String(label)) : undefined;
                  if (!point) return null;
                  const formatRange = (start: string, end: string) => {
                    if (mode === "day" || start === end) return longDate(start);
                    if (mode === "month") return monthLabel(start.slice(0, 7), true);
                    return `${shortDate(start)} - ${longDate(end)}`;
                  };
                  const cmps = activeCmps
                    .map((c) => ({
                      ...c,
                      point: point[c.slot.field] ?? null,
                      start: c.slot.field === "compare" ? point.compareRangeStart : point.compare2RangeStart,
                      end: c.slot.field === "compare" ? point.compareRangeEnd : point.compare2RangeEnd,
                    }))
                    .filter((c) => c.point);
                  return (
                    // Mỗi kỳ một hàng, mỗi chỉ số một cột (hẹp ~380px) để tooltip luôn nằm cạnh điểm đang rê, không che điểm.
                    <div className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-[12.5px] shadow-lg max-sm:max-w-[calc(100vw-3.5rem)] max-sm:px-2">
                      <div className="grid grid-cols-[auto_repeat(3,auto)] items-stretch gap-x-4 tabular-nums max-sm:grid-cols-[minmax(0,1fr)_repeat(3,minmax(0,auto))] max-sm:gap-x-1.5 max-sm:[&_span]:whitespace-normal">
                        <div />
                        {SERIES.map((s) => (
                          <div
                            key={s.key}
                            className={`pb-1 text-right text-[11px] ${metrics.includes(s.key) ? "font-bold" : "font-medium text-slate-400"}`}
                            style={mixed && metrics.includes(s.key) ? { color: s.color } : undefined}
                          >
                            {s.label}
                          </div>
                        ))}
                        <div className="border-t border-slate-100 py-1">
                          <span className="flex items-center gap-1.5 text-[11px] font-semibold" style={{ color: mixed ? "#475569" : CURRENT_COLOR }}>
                            <LineSwatch color={mixed ? "#475569" : CURRENT_COLOR} />
                            Kỳ này
                          </span>
                          <span className="block whitespace-nowrap text-[11px] text-slate-500">{formatRange(point.rangeStart, point.rangeEnd)}</span>
                        </div>
                        {SERIES.map((s) => (
                          <div
                            key={s.key}
                            className={`flex items-center justify-end whitespace-nowrap border-t border-slate-100 py-1 font-semibold ${
                              point[s.key] < 0 ? "text-rose-600" : "text-slate-900"
                            }`}
                          >
                            {formatSeries(s.key, point[s.key])}
                          </div>
                        ))}
                        {cmps.map((c) => (
                          <Fragment key={c.base}>
                            <div className="border-t border-slate-100 py-1">
                              <span className="flex items-center gap-1.5 text-[11px] font-semibold" style={{ color: mixed ? "#475569" : c.color }}>
                                <LineSwatch color={mixed ? "#475569" : c.color} dash={compareDash(c.base)} />
                                {compareLabel(c.base)}
                              </span>
                              <span className="block whitespace-nowrap text-[11px] text-slate-500">
                                {c.start && c.end ? formatRange(c.start, c.end) : "—"}
                              </span>
                            </div>
                            {SERIES.map((s) => {
                              const v = c.point![s.key];
                              const change = changeRatio(point[s.key], v);
                              return (
                                <div key={s.key} className="border-t border-slate-100 py-1 text-right whitespace-nowrap">
                                  <span className={`block ${v < 0 ? "text-rose-500" : "text-slate-600"}`}>{formatSeries(s.key, v)}</span>
                                  <span className={`block text-[10.5px] font-semibold ${changeTone(change)}`}>{changeText(change)}</span>
                                </div>
                              );
                            })}
                          </Fragment>
                        ))}
                      </div>
                    </div>
                  );
                }}
              />
              {activeCmps.flatMap((c) =>
                selectedSeries.map(({ key, color }) => {
                  const stroke = mixed ? color : c.color;
                  const dash = compareDash(c.base);
                  return (
                    <Line
                      key={`${c.slot.field}-${key}`}
                      yAxisId={axisFor(key)}
                      type="linear"
                      dataKey={`${c.slot.field}_${key}`}
                      stroke={stroke}
                      strokeDasharray={dash}
                      strokeWidth={2}
                      dot={false}
                      activeDot={activeDot(stroke)}
                      isAnimationActive={false}
                    />
                  );
                }),
              )}
              {selectedSeries.map(({ key, color }) => {
                const stroke = mixed ? color : CURRENT_COLOR;
                return (
                  <Line
                    key={key}
                    yAxisId={axisFor(key)}
                    type="linear"
                    dataKey={key}
                    stroke={stroke}
                    strokeWidth={2.75}
                    dot={key === metrics[0] ? ({ cx, cy, index }) => {
                      if ((index !== peakIndex && index !== troughIndex) || cx == null || cy == null) return null;
                      return <circle cx={cx} cy={cy} r={5} fill={mixed ? stroke : "#b45309"} stroke="#fff" strokeWidth={1.5} />;
                    } : false}
                    activeDot={activeDot(stroke)}
                    isAnimationActive={false}
                  />
                );
              })}
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </div>
      <CompareStrip period={period} current={current} {...compare} />
    </Card>
  );
}

// ---------- store table ----------

type StoreSortKey = "store" | "revenue" | "profit" | "margin" | "basecost" | "tacos" | "acos" | "units" | "spend" | "stockUnits" | "stock";

const STORE_COLUMNS: { key: StoreSortKey; label: string }[] = [
  { key: "store", label: "Store" },
  { key: "revenue", label: "Revenue" },
  { key: "units", label: "Units" },
  { key: "profit", label: "Profit" },
  { key: "spend", label: "Spend" },
  { key: "margin", label: "Margin" },
  { key: "basecost", label: "Base cost" },
  { key: "tacos", label: "TACOS" },
  { key: "acos", label: "ACOS" },
  { key: "stockUnits", label: "Tồn" },
  { key: "stock", label: "Giá trị tồn" },
];

/** Profit: dương xanh, âm đỏ, 0 xám. */
const profitTone = (v: number) => (v > 0 ? "text-emerald-600" : v < 0 ? "text-rose-600" : "text-slate-500");

/** Dòng bảng Stores Performance: 1 store, hoặc 1 kênh của store chạy cả FBA và FBM. */
type StorePerfRow = DashboardStoreRow & { rowKey: string };

/** Giá trị sắp xếp; null (tỷ lệ không có mẫu số) luôn nằm cuối. */
function storeSortValue(row: DashboardStoreRow, key: StoreSortKey): number | string | null {
  const c = row.current;
  switch (key) {
    case "store":
      return row.storeName.toLowerCase();
    case "revenue":
      return c.revenue;
    case "profit":
      return c.profit;
    case "spend":
      return c.adsFee;
    case "margin":
      return c.revenue > 0 ? c.margin : null;
    case "basecost":
      return c.basecost;
    case "tacos":
      return c.revenue > 0 ? c.tacos : null;
    case "acos":
      return c.revenueAds > 0 ? c.acos : null;
    case "units":
      return c.quantity;
    case "stockUnits":
      return row.stockUnits ?? null;
    case "stock":
      return row.stockValue ?? null;
  }
}

type StoreChannel = DashboardStoreRow["channels"][number];

const CHANNEL_BADGE: Record<StoreChannel, string> = {
  FBA: "bg-sky-50 text-sky-600",
  FBM: "bg-violet-50 text-violet-600",
};

function ChannelBadge({ channel, label = channel }: { channel: StoreChannel; label?: string }) {
  return (
    <span className={`shrink-0 whitespace-nowrap rounded px-1.5 py-px text-[10px] font-bold ${CHANNEL_BADGE[channel]}`}>
      {label}
    </span>
  );
}

/** Tên kênh theo Team của store như ở Store Management: "FBA 3" thay vì "FBA". */
type ChannelLabelOf = (storeId: string, channel: StoreChannel) => string;

/** Các ô số liệu (Revenue · Units · Profit · Margin · TACOS · ACOS) dùng chung cho dòng store, kênh FBA / FBM và team. */
function StoreMetricCells({
  t,
  sub = false,
  hideAcos = false,
  showSpend = false,
  stockValue,
  stockUnits,
}: {
  t: DashboardTotals;
  sub?: boolean;
  /** Bỏ cột ACOS (bảng Team Performance). */
  hideAcos?: boolean;
  /** Thêm cột Spend (chi phí quảng cáo) ngay sau Profit và Base cost (giá vốn) ngay sau Margin (bảng Stores Performance). */
  showSpend?: boolean;
  /** Có thì thêm cột Tồn + Giá trị tồn sau Profit (null = kênh FBM không có tồn → "—"). */
  stockValue?: number | null;
  /** Tồn (FBA + AWD) tại ngày cuối kỳ */
  stockUnits?: number | null;
}) {
  const cell = `border-b border-slate-100 px-3 text-right tabular-nums ${sub ? "py-1.5 text-[13px] text-slate-600" : "py-2.5"}`;
  return (
    <>
      <td className={cell}>{money(t.revenue)}</td>
      <td className={cell}>{int.format(t.quantity)}</td>
      <td className={cell}>
        <span className={`${sub ? "font-semibold" : "font-bold"} ${profitTone(t.profit)}`}>{money(t.profit)}</span>
      </td>
      {showSpend && <td className={cell}>{money(t.adsFee)}</td>}
      <td className={cell}>
        <MarginCell t={t} cls={sub ? "" : "text-slate-900"} />
      </td>
      {showSpend && <td className={cell}>{money(t.basecost)}</td>}
      <td className={hideAcos ? `${cell} pr-4` : cell}>
        <TacosCell t={t} />
      </td>
      {!hideAcos && <td className={`${cell} pr-4`}>{ratioOrDash(t.acos, t.revenueAds)}</td>}
      {stockValue !== undefined && (
        <>
          <td className={cell}>{stockUnits == null ? <span className="text-slate-400">—</span> : int.format(stockUnits)}</td>
          <td className={`${cell} pr-4`}>{stockValue == null ? <span className="text-slate-400">—</span> : money(stockValue)}</td>
        </>
      )}
    </>
  );
}

type SkuGroupFilter = "all" | DashboardSkuGroup;
const NO_STORE_ROWS: DashboardStoreRow[] = [];
const SKU_GROUP_OPTIONS: { key: SkuGroupFilter; label: string; title: string }[] = [
  { key: "all", label: "All", title: "Toàn bộ store" },
  { key: "win", label: "Win", title: "FBA: SKU trạng thái Phát triển trong Bảng mã · FBM: toàn bộ FBM" },
  { key: "test", label: "Test", title: "FBA: SKU trạng thái Test trong Bảng mã (không tính FBM)" },
];

/** Số liệu Stores Performance của nhóm SKU Win / Test (tải riêng, chỉ khi chọn nhóm). */
function useSkuGroupData(
  group: SkuGroupFilter,
  query: { startDate: string; endDate: string; storeIds: string[]; team: string; reloadKey: number },
) {
  const [cache, setCache] = useState<Record<string, DashboardSkuGroupData>>({});
  const [settled, setSettled] = useState<{ key: string; error: string | null } | null>(null);
  const params = new URLSearchParams();
  if (group !== "all") params.set("group", group);
  if (query.startDate) params.set("start_date", query.startDate);
  if (query.endDate) params.set("end_date", query.endDate);
  if (query.storeIds.length) params.set("store_ids", query.storeIds.join(","));
  if (query.team) params.set("team", query.team);
  const queryKey = params.toString();
  const requestKey = `${queryKey}#${query.reloadKey}`;
  useEffect(() => {
    if (group === "all") return;
    const controller = new AbortController();
    fetch(`/api/accounting/dashboard/sku-group?${queryKey}`, { cache: "no-store", signal: controller.signal })
      .then(async (res) => {
        const payload = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(payload.error || `Failed to load data (${res.status})`);
        setCache((prev) => ({ ...prev, [queryKey]: payload as DashboardSkuGroupData }));
        setSettled({ key: requestKey, error: null });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setSettled({ key: requestKey, error: err instanceof Error ? err.message : "Failed to load data" });
      });
    return () => controller.abort();
    // group / queryKey nằm trong requestKey
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey]);
  if (group === "all") return { data: null, loading: false, error: null };
  const done = settled?.key === requestKey;
  return { data: cache[queryKey] ?? null, loading: !done, error: done ? settled.error : null };
}

function StoresPerformance({
  data,
  colorOf,
  channelLabel,
  onFocusStore,
  onShowAll,
  query,
  delay,
}: {
  data: AccountingDashboardData;
  colorOf: (storeId: string) => string;
  channelLabel: ChannelLabelOf;
  onFocusStore: (storeId: string) => void;
  /** Bấm tiêu đề "Store": bỏ lọc store / team, về All. */
  onShowAll: () => void;
  /** Bộ lọc đang chọn của Dashboard, để tải số liệu nhóm SKU Win / Test. */
  query: { startDate: string; endDate: string; storeIds: string[]; team: string; reloadKey: number };
  delay: number;
}) {
  // All = số liệu store như cũ; Win / Test = chỉ cộng SKU thuộc nhóm trong Bảng mã (chỉ đổi bảng này).
  const [group, setGroup] = useState<SkuGroupFilter>("all");
  const groupData = useSkuGroupData(group, query);
  const byStore = group === "all" ? data.byStore : groupData.data?.byStore ?? NO_STORE_ROWS;
  // Mặc định gom theo team (FBA 1, FBA 2…, FBM), trong team xếp theo tên store
  const [sort, setSort] = useState<{ key: StoreSortKey; dir: "asc" | "desc" }>({ key: "store", dir: "asc" });
  // Store chạy cả FBA và FBM: tách thành 2 dòng độc lập, mỗi dòng 1 tag kênh, không có dòng gộp.
  const rows = useMemo(() => {
    const sign = sort.dir === "asc" ? 1 : -1;
    const flat: StorePerfRow[] = byStore.flatMap((r): StorePerfRow[] =>
      r.byChannel
        ? r.byChannel.map((c) => ({
            ...r,
            rowKey: `${r.storeId}:${c.channel}`,
            current: c.current,
            previous: c.previous,
            stockValue: c.stockValue ?? null,
            stockUnits: c.stockUnits ?? null,
            stockDate: c.stockDate ?? r.stockDate ?? null,
            channels: [c.channel],
            byChannel: undefined,
          }))
        : [{ ...r, rowKey: r.storeId }],
    );
    // Bấm cột Store: gom theo team (FBA 1, FBA 2…, FBM), trong team xếp theo tên store
    const teamOf = (r: StorePerfRow) => channelLabel(r.storeId, r.channels[0] ?? "FBA");
    return flat.sort((a, b) => {
      if (sort.key === "store") {
        const t = teamOf(a).localeCompare(teamOf(b), undefined, { numeric: true });
        if (t) return sign * t;
      }
      const av = storeSortValue(a, sort.key);
      const bv = storeSortValue(b, sort.key);
      if (av == null || bv == null) return av == null ? (bv == null ? 0 : 1) : -1;
      if (typeof av === "string" || typeof bv === "string") return sign * String(av).localeCompare(String(bv));
      return sign * (av - bv) || b.current.revenue - a.current.revenue;
    });
  }, [byStore, sort, channelLabel]);
  // Khi gom theo team: dòng đầu mỗi team (trừ team đầu tiên) có vạch kẻ phân cách
  const teamStart = (idx: number) =>
    sort.key === "store" &&
    idx > 0 &&
    channelLabel(rows[idx].storeId, rows[idx].channels[0] ?? "FBA") !==
      channelLabel(rows[idx - 1].storeId, rows[idx - 1].channels[0] ?? "FBA");
  const total = group === "all" ? data.current : groupData.data?.current ?? data.current;

  const totalStock = rows.some((r) => r.stockValue != null) ? rows.reduce((sum, r) => sum + (r.stockValue ?? 0), 0) : null;
  const totalStockUnits = rows.some((r) => r.stockUnits != null) ? rows.reduce((sum, r) => sum + (r.stockUnits ?? 0), 0) : null;
  // Tồn lấy theo ảnh chụp Inventory Ledger mới nhất không quá ngày cuối khoảng (crawler chạy theo tuần)
  const stockDates = Array.from(new Set(rows.map((r) => r.stockDate).filter((d): d is string => Boolean(d)))).sort();
  const stockTitle = stockDates.length
    ? `Tồn FBA + AWD theo ảnh chụp kho Amazon ngày ${stockDates.map((d) => `${Number(d.slice(8))}/${Number(d.slice(5, 7))}`).join(", ")} (mới nhất không quá ngày cuối khoảng đang xem)`
    : "Chưa có ảnh chụp tồn kho tới ngày cuối khoảng đang xem";

  // Bấm "Store": về All store (bỏ lọc store / team) và xếp mặc định gom theo team FBA 1 → FBA 2 → … → FBM.
  const toggleSort = (key: StoreSortKey) => {
    if (key === "store") onShowAll();
    setSort((s) =>
      key === "store"
        ? { key: "store", dir: "asc" }
        : s.key === key
          ? { key, dir: s.dir === "asc" ? "desc" : "asc" }
          : { key, dir: "desc" },
    );
  };

  return (
    <Card delay={delay} data-tour="acc-dash-stores-table" className="flex h-full flex-col p-5 max-sm:p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold text-slate-900">Stores Performance</h2>
        <div className="flex items-center gap-2">
          {groupData.loading && <ArrowClockwiseIcon size={13} weight="bold" className="animate-spin text-indigo-500" />}
          <div data-tour="acc-dash-sku-tabs" className="inline-flex rounded-lg bg-slate-100 p-0.5" role="tablist" aria-label="Nhóm SKU">
            {SKU_GROUP_OPTIONS.map((o) => (
              <button
                key={o.key}
                type="button"
                role="tab"
                data-tour={o.key === "win" ? "acc-dash-sku-win" : o.key === "test" ? "acc-dash-sku-test" : "acc-dash-sku-all"}
                aria-selected={group === o.key}
                title={o.title}
                onClick={() => setGroup(o.key)}
                className={`cursor-pointer rounded-md px-3 py-1 text-[13px] font-semibold transition-colors ${
                  group === o.key ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500 hover:text-slate-800"
                }`}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>
      </div>
      {groupData.error && <p className="mt-2 text-[13px] font-medium text-rose-600">{groupData.error}</p>}
      {group !== "all" && !groupData.data && !groupData.error && (
        <p className="mt-3 text-[13px] text-slate-400">Đang tải số liệu SKU {group === "win" ? "Win" : "Test"}…</p>
      )}
      <div className={`transition-opacity duration-200 ${groupData.loading && groupData.data ? "opacity-60" : ""}`}>
      {/* Màn hẹp: danh sách thẻ thay cho bảng để không phải cuộn ngang */}
      <div className="mt-2 divide-y divide-slate-100 @min-[600px]:hidden">
        {rows.map((row, idx) => {
          const c = row.current;
          const suspicious = c.adsFee > 0 && c.revenue <= 0;
          return (
            <div key={row.rowKey} className={`py-1 ${teamStart(idx) ? "!border-t-slate-300" : ""}`}>
              <button
                type="button"
                data-tour={idx === 0 ? "acc-dash-store-first-row" : undefined}
                onClick={() => onFocusStore(row.storeId)}
                className="flex w-full cursor-pointer items-start justify-between gap-3 py-2 text-left transition-colors active:bg-indigo-50/50"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: colorOf(row.storeId) }} />
                    <span className="truncate text-[15px] font-semibold text-slate-900">{row.storeName}</span>
                    {row.channels?.map((ch) => <ChannelBadge key={ch} channel={ch} label={channelLabel(row.storeId, ch)} />)}
                    {suspicious && <WarningIcon size={14} weight="fill" className="shrink-0 text-amber-500" />}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 pl-[18px] text-xs tabular-nums text-slate-500">
                    <span>Rev {money(c.revenue)}</span>
                    <span>Spend {money(c.adsFee)}</span>
                    <span>Base cost {money(c.basecost)}</span>
                    <span>
                      TACOS <TacosCell t={c} />
                    </span>
                    <span>ACOS {ratioOrDash(c.acos, c.revenueAds)}</span>
                    <span>{int.format(c.quantity)} units</span>
                    {row.stockUnits != null && <span>Tồn {int.format(row.stockUnits)}</span>}
                    {row.stockValue != null && <span>Giá trị tồn {money(row.stockValue)}</span>}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className={`text-[15px] font-bold tabular-nums ${profitTone(c.profit)}`}>
                    {money(c.profit)}
                  </div>
                  <div className="mt-1 text-[13px] tabular-nums">
                    <MarginCell t={c} cls="text-slate-900" />
                  </div>
                </div>
              </button>
            </div>
          );
        })}
        {rows.length > 1 && (
          <div
            className={`mt-2 flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-[13px] font-semibold tabular-nums ${
              total.profit < 0 ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-800"
            }`}
          >
            <span>Total · {money(total.revenue)}</span>
            <span>
              {money(total.profit)} ({ratioOrDash(total.margin, total.revenue)})
            </span>
          </div>
        )}
      </div>
      <div className="mt-3 hidden overflow-x-auto @min-[600px]:block">
        <table className="w-full min-w-[720px] border-separate border-spacing-0 text-left">
          <thead>
            <tr>
              {STORE_COLUMNS.map((col, i) => {
                const active = sort.key === col.key;
                return (
                  <th
                    key={col.key}
                    className={`bg-slate-50 px-3 py-2 !text-[13px] !font-bold !tracking-normal !text-slate-700 ${
                      i === 0 ? "rounded-l-lg pl-4" : "text-right"
                    } ${i === STORE_COLUMNS.length - 1 ? "rounded-r-lg pr-4" : ""}`}
                  >
                    <button
                      type="button"
                      data-tour={col.key === "profit" ? "acc-dash-store-sort-profit" : undefined}
                      onClick={() => toggleSort(col.key)}
                      title={col.key === "store" ? "Xem tất cả store (All)" : col.key === "stockUnits" || col.key === "stock" ? stockTitle : undefined}
                      className={`inline-flex cursor-pointer items-center gap-1 !text-[13px] !tracking-normal transition-colors hover:!text-slate-900 ${
                        active ? "!font-bold !text-slate-900" : "!font-bold !text-slate-700"
                      }`}
                    >
                      {col.label}
                      {/* Cột Store không có mũi tên: bấm vào chỉ để về mặc định gom theo team */}
                      <CaretDownIcon
                        size={10}
                        weight="bold"
                        className={`transition-all duration-200 ${active && col.key !== "store" ? "opacity-100" : "opacity-0"} ${
                          active && sort.dir === "asc" ? "rotate-180" : ""
                        }`}
                      />
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          {rows.map((row, idx) => {
            const c = row.current;
            const suspicious = c.adsFee > 0 && c.revenue <= 0;
            return (
              <tbody key={row.rowKey} className="acc-rise" style={{ animationDelay: `${delay + idx * 25}ms` }}>
                <tr
                  data-tour={idx === 0 ? "acc-dash-store-first-row" : undefined}
                  onClick={() => onFocusStore(row.storeId)}
                  title={`View ${row.storeName} only`}
                  className={`cursor-pointer transition-colors duration-150 hover:bg-indigo-50/40 ${
                    teamStart(idx) ? "[&>td]:border-t [&>td]:border-t-slate-300" : ""
                  }`}
                >
                  <td className="border-b border-slate-100 py-2.5 pl-4 pr-3">
                    <div className="flex items-center gap-2.5">
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: colorOf(row.storeId) }} />
                      <span className="truncate font-semibold text-slate-900">{row.storeName}</span>
                      {row.channels?.map((ch) => <ChannelBadge key={ch} channel={ch} label={channelLabel(row.storeId, ch)} />)}
                      {suspicious && (
                        <span title={`Ad spend ${money(c.adsFee)} with no revenue — check ads mapping`}>
                          <WarningIcon size={14} weight="fill" className="text-amber-500" />
                        </span>
                      )}
                    </div>
                  </td>
                  <StoreMetricCells t={c} showSpend stockValue={row.stockValue ?? null} stockUnits={row.stockUnits ?? null} />
                </tr>
              </tbody>
            );
          })}
          {rows.length > 1 && (
            <tfoot>
              {/* Dòng tổng nổi bật: xanh khi có lãi, đỏ khi lỗ */}
              <tr
                className={`text-[13px] font-semibold tabular-nums ${
                  total.profit < 0 ? "bg-rose-50 [&>td]:!text-rose-700" : "bg-emerald-50 [&>td]:!text-emerald-800"
                }`}
              >
                <td className="rounded-l-lg py-2.5 pl-4 pr-3">Total</td>
                <td className="px-3 py-2.5 text-right">{money(total.revenue)}</td>
                <td className="px-3 py-2.5 text-right">{int.format(total.quantity)}</td>
                <td className="px-3 py-2.5 text-right text-[15px] !font-bold">{money(total.profit)}</td>
                <td className="px-3 py-2.5 text-right">{money(total.adsFee)}</td>
                <td className="px-3 py-2.5 text-right"><MarginCell t={total} /></td>
                <td className="px-3 py-2.5 text-right">{money(total.basecost)}</td>
                <td className="px-3 py-2.5 text-right"><TacosCell t={total} /></td>
                <td className="px-3 py-2.5 pr-4 text-right">{ratioOrDash(total.acos, total.revenueAds)}</td>
                <td className="px-3 py-2.5 text-right">{totalStockUnits == null ? "—" : int.format(totalStockUnits)}</td>
                <td className="rounded-r-lg px-3 py-2.5 pr-4 text-right">{totalStock == null ? "—" : money(totalStock)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      </div>
      {totalStockUnits != null && (
        <p className="mt-1.5 text-right text-[11px] italic text-slate-400" title={stockTitle}>
          * Tồn kho cập nhật{" "}
          {stockDates.length
            ? stockDates.map((d) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`).join(", ")
            : "—"}
        </p>
      )}
    </Card>
  );
}

// ---------- team performance ----------

const TEAM_SUM_KEYS = [
  "revenue",
  "quantity",
  "orders",
  "adsFee",
  "basecost",
  "amazonFee",
  "tax",
  "promotion",
  "returnCost",
  "serviceCost",
  "profit",
  "netProfit",
  "revenueAds",
  "clicks",
] as const;

/** Cộng số liệu nhiều store / kênh; tỷ lệ tính lại từ tổng (cùng công thức summarizeDays). */
function sumTotals(list: DashboardTotals[]): DashboardTotals {
  const t = Object.fromEntries(TEAM_SUM_KEYS.map((k) => [k, 0])) as Record<(typeof TEAM_SUM_KEYS)[number], number>;
  let days = 0;
  for (const x of list) {
    for (const k of TEAM_SUM_KEYS) t[k] += x[k] ?? 0;
    days = Math.max(days, x.days);
  }
  return {
    ...t,
    days,
    margin: t.revenue > 0 ? t.profit / t.revenue : 0,
    netMargin: t.revenue > 0 ? t.netProfit / t.revenue : 0,
    roi: t.basecost > 0 ? t.profit / t.basecost : 0,
    tacos: t.revenue > 0 ? t.adsFee / t.revenue : 0,
    acos: t.revenueAds > 0 ? t.adsFee / t.revenueAds : 0,
  };
}

interface TeamRow {
  team: string;
  channel: StoreChannel;
  stores: string[];
  totals: DashboardTotals;
}

/** Hiệu quả theo team (FBA 1, FBA 2…, FBM): gom từng kênh của store vào team của kênh đó (như Store Management). */
function TeamPerformance({
  data,
  channelLabel,
  teams,
  onFocusTeam,
  delay,
}: {
  data: AccountingDashboardData;
  channelLabel: ChannelLabelOf;
  teams: string[];
  onFocusTeam: (team: string) => void;
  delay: number;
}) {
  const rows = useMemo(() => {
    const map = new Map<string, { channel: StoreChannel; stores: Set<string>; parts: DashboardTotals[] }>();
    for (const r of data.byStore) {
      const parts = r.byChannel
        ? r.byChannel.map((c) => ({ channel: c.channel, totals: c.current }))
        : [{ channel: (r.channels[0] ?? "FBA") as StoreChannel, totals: r.current }];
      for (const part of parts) {
        const team = channelLabel(r.storeId, part.channel);
        const g = map.get(team) ?? { channel: part.channel, stores: new Set<string>(), parts: [] };
        g.stores.add(r.storeName);
        g.parts.push(part.totals);
        map.set(team, g);
      }
    }
    return Array.from(map.entries())
      .map(([team, g]): TeamRow => ({ team, channel: g.channel, stores: Array.from(g.stores).sort(), totals: sumTotals(g.parts) }))
      .sort((a, b) => a.team.localeCompare(b.team, undefined, { numeric: true }));
  }, [data.byStore, channelLabel]);
  const total = data.current;
  const canFocus = (team: string) => teams.includes(team);
  const th = "bg-slate-50 px-3 py-2 text-right !text-[13px] !font-bold !tracking-normal !text-slate-700";

  return (
    <Card delay={delay} data-tour="acc-dash-team-table" className="flex h-full flex-col p-5 max-sm:p-3">
      <h2 className="text-lg font-bold text-slate-900">Team Performance</h2>
      {rows.length === 0 ? (
        <div className="mt-3 grid flex-1 place-items-center rounded-xl border border-dashed border-slate-200 py-10 text-[13px] text-slate-400">
          No data in this period
        </div>
      ) : (
        <>
          <div role="group" aria-label="Kết quả theo team" className="mt-2 divide-y divide-slate-100 sm:hidden">
            {rows.map((row) => (
              <div key={row.team} className="py-2.5">
                <div className="flex items-center justify-between gap-2">
                  {canFocus(row.team) ? (
                    <button
                      type="button"
                      onClick={() => onFocusTeam(row.team)}
                      className="inline-flex min-h-[36px] items-center rounded-md focus-visible:outline-2 focus-visible:outline-indigo-500"
                    >
                      <ChannelBadge channel={row.channel} label={row.team} />
                    </button>
                  ) : <ChannelBadge channel={row.channel} label={row.team} />}
                  <span className={`font-bold tabular-nums ${profitTone(row.totals.profit)}`}>{money(row.totals.profit)} profit</span>
                </div>
                <div className="mt-1 grid grid-cols-2 gap-x-3 gap-y-1 text-xs tabular-nums text-slate-600">
                  <span>Revenue {money(row.totals.revenue)}</span>
                  <span>{int.format(row.totals.quantity)} units</span>
                  <span>Margin <MarginCell t={row.totals} /></span>
                  <span>TACOS <TacosCell t={row.totals} /></span>
                </div>
              </div>
            ))}
            {rows.length > 1 && (
              <div className={`space-y-1 rounded-lg px-2.5 py-2 text-xs font-semibold tabular-nums ${total.profit < 0 ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-800"}`}>
                <div className="flex flex-wrap justify-between gap-x-2 gap-y-1">
                  <span>Total · {money(total.revenue)}</span>
                  <span>{money(total.profit)} profit</span>
                </div>
                <div className="flex flex-wrap gap-x-3 gap-y-1">
                  <span>{int.format(total.quantity)} units</span>
                  <span>Margin <MarginCell t={total} /></span>
                  <span>TACOS <TacosCell t={total} /></span>
                </div>
              </div>
            )}
          </div>
          <div className="mt-3 overflow-x-auto max-sm:hidden">
            <table className="w-full border-separate border-spacing-0 text-left">
              <thead>
                <tr>
                  <th className={`${th} rounded-l-lg pl-4 !text-left`}>Team</th>
                  <th className={th}>Revenue</th>
                  <th className={th}>Units</th>
                  <th className={th}>Profit</th>
                  <th className={th}>Margin</th>
                  <th className={`${th} rounded-r-lg pr-4`}>TACOS</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const focusable = canFocus(row.team);
                  return (
                    <tr
                      key={row.team}
                      onClick={focusable ? () => onFocusTeam(row.team) : undefined}
                      title={focusable ? `Xem riêng team ${row.team}` : undefined}
                      className={`transition-colors duration-150 ${focusable ? "cursor-pointer hover:bg-indigo-50/40" : ""}`}
                    >
                      <td className="border-b border-slate-100 py-2.5 pl-4 pr-3">
                        <ChannelBadge channel={row.channel} label={row.team} />
                      </td>
                      <StoreMetricCells t={row.totals} hideAcos />
                    </tr>
                  );
                })}
              </tbody>
              {rows.length > 1 && (
                <tfoot>
                  <tr
                    className={`text-[13px] font-semibold tabular-nums ${
                      total.profit < 0 ? "bg-rose-50 [&>td]:!text-rose-700" : "bg-emerald-50 [&>td]:!text-emerald-800"
                    }`}
                  >
                    <td className="rounded-l-lg py-2.5 pl-4 pr-3">Total</td>
                    <td className="px-3 py-2.5 text-right">{money(total.revenue)}</td>
                    <td className="px-3 py-2.5 text-right">{int.format(total.quantity)}</td>
                    <td className="px-3 py-2.5 text-right text-[15px] !font-bold">{money(total.profit)}</td>
                    <td className="px-3 py-2.5 text-right"><MarginCell t={total} /></td>
                    <td className="rounded-r-lg px-3 py-2.5 pr-4 text-right"><TacosCell t={total} /></td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </>
      )}
    </Card>
  );
}

// ---------- skeleton ----------

function DashboardSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading dashboard">
      <div className="grid grid-cols-2 gap-3 @min-[560px]:grid-cols-4 @min-[1100px]:grid-cols-7">
        {Array.from({ length: 7 }).map((_, i) => (
          <div key={i} className="h-[104px] animate-pulse rounded-2xl border border-slate-200/70 bg-white" />
        ))}
      </div>
      <div className="grid gap-4 @min-[900px]:grid-cols-5">
        <div className="h-[380px] animate-pulse rounded-2xl border border-slate-200/70 bg-white @min-[900px]:col-span-3" />
        <div className="h-[380px] animate-pulse rounded-2xl border border-slate-200/70 bg-white @min-[900px]:col-span-2" />
      </div>
    </div>
  );
}

// ---------- main ----------

function readSavedStoreIds(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const parsed = JSON.parse(localStorage.getItem(STORE_IDS_KEY) || "[]");
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function readSavedCompareBases(): CompareBase[] {
  if (typeof window === "undefined") return [];
  try {
    const saved = localStorage.getItem(COMPARE_KEY) ?? localStorage.getItem(COMPARE_KEY_V4) ?? "";
    return COMPARE_BASES.filter((b) => saved.split(",").includes(b));
  } catch {
    return [];
  }
}

/** Bộ lọc ngày của Overview: bỏ Last 7 / 30 days, Year to date; thêm This year / Last year. */
const OVERVIEW_DATE_PRESETS = ["all", "today", "yesterday", "this_week", "last_week", "this_month", "last_month", "this_year", "last_year"];

/** Kỳ chính / kỳ thêm từ các ô đang tick (xem AccountingDashboardView). */
function splitCompareBases(bases: CompareBase[]): { primary: CompareBase | null; secondary: CompareBase | null } {
  const prev = bases.includes("prev");
  const yoy = bases.includes("yoy");
  return { primary: prev ? "prev" : yoy ? "yoy" : null, secondary: prev && yoy ? "yoy" : null };
}

export function AccountingDashboardView() {
  const maxDate = useMemo(() => getAmazonLatestAvailableDate(), []);
  const [stores, setStores] = useState<Store[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>(readSavedStoreIds);
  // Mỗi lần mở Dashboard luôn bắt đầu từ "This month"
  const [dateRange, setDateRange] = useState<DateRange>(() => getThisMonthDateRange(maxDate));
  // Preset vừa bấm (this_month, last_week…) → đơn vị kỳ chính xác; null = khoảng tự chọn trên lịch.
  const [datePreset, setDatePreset] = useState<string | null>("this_month");
  // Các kỳ so sánh đang tick (tick được cả Kỳ trước và Năm trước như Compare Sales của Amazon).
  const [compareBases, setCompareBases] = useState<CompareBase[]>(readSavedCompareBases);
  // Đơn vị khoảng ngày dùng để chọn cách gộp mặc định cho biểu đồ.
  const periodUnit = dashboardRangeUnit(dateRange.startDate, dateRange.endDate, datePreset);
  // Người dùng chọn Ngày / Tuần / Tháng trên biểu đồ thì giữ lựa chọn đó; chưa chọn thì tự suy ra từ khoảng ngày.
  const [granularityChoice, setGranularityChoice] = useState<ChartGranularity | null>(null);
  const granularity = granularityChoice ?? dashboardChartGranularity(periodUnit, dateRange.startDate, dateRange.endDate);
  // Kỳ chính (KPI, bảng, P&L, đường nét đứt): Kỳ trước nếu có tick, không thì Năm trước.
  // Kỳ thêm (đường chấm chấm + ô Compare): Năm trước khi tick cả hai — tải thêm 1 phản hồi Dashboard riêng.
  const { primary: compareBase, secondary: secondaryBase } = splitCompareBases(compareBases);
  const compare = dashboardCompareMode(compareBase);
  // Ô (ngày / tuần / tháng) đang xem trong P&L; null = ô mới nhất.
  const [storeMenuOpen, setStoreMenuOpen] = useState(false);
  const [selectedTeam, setSelectedTeam] = useState<string | null>(() => {
    if (typeof window !== "undefined") {
      try {
        return localStorage.getItem("acc_dashboard_selected_team") || null;
      } catch {
        return null;
      }
    }
    return null;
  });
  // Cache phản hồi theo bộ lọc: quay lại lựa chọn cũ hiển thị ngay, rồi làm mới ngầm.
  const [responses, setResponses] = useState<Record<string, AccountingDashboardData>>({});
  const [lastKey, setLastKey] = useState<string | null>(null);
  const freshRef = useRef(false);
  // Kỳ so sánh thứ hai cũng bỏ cache server đúng 1 lần ngay sau Refresh (giống freshRef của phản hồi chính)
  const secondaryFreshRef = useRef(false);
  const [settled, setSettled] = useState<{ key: string; error: string | null } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let ignore = false;
    fetch("/api/accounting/stores")
      .then((res) => (res.ok ? res.json() : { stores: [] }))
      .then((payload) => {
        if (!ignore) setStores(payload.stores || []);
      })
      .catch(() => undefined);
    return () => {
      ignore = true;
    };
  }, []);

  // Bỏ các store đã bị xóa khỏi lựa chọn đã lưu
  const validSelectedIds = useMemo(
    () => (stores.length ? selectedIds.filter((id) => stores.some((s) => s.id === id)) : selectedIds),
    [selectedIds, stores],
  );
  const selectionKey = `${validSelectedIds.join(",")}:${selectedTeam || ""}`;
  const queryBase = `${dateRange.startDate}|${dateRange.endDate}|${selectionKey}`;
  const queryKey = `${queryBase}|${compare}`;
  const requestKey = `${queryKey}|${reloadKey}`;
  const data = responses[queryKey] ?? (lastKey ? responses[lastKey] : undefined) ?? null;
  const loading = settled?.key !== requestKey;
  const error = loading ? null : settled.error;

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (dateRange.startDate) params.set("start_date", dateRange.startDate);
    if (dateRange.endDate) params.set("end_date", dateRange.endDate);
    if (validSelectedIds.length) params.set("store_ids", validSelectedIds.join(","));
    if (selectedTeam) params.set("team", selectedTeam);
    params.set("compare", compare);
    if (freshRef.current) {
      params.set("fresh", "1");
      freshRef.current = false;
    }

    fetch(`/api/accounting/dashboard?${params.toString()}`, { cache: "no-store", signal: controller.signal })
      .then(async (res) => {
        const payload = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(payload.error || `Failed to load data (${res.status})`);
        setResponses((prev) => ({ ...prev, [queryKey]: payload as AccountingDashboardData }));
        setLastKey(queryKey);
        setSettled({ key: requestKey, error: null });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setSettled({ key: requestKey, error: err instanceof Error ? err.message : "Failed to load data" });
      });
    return () => controller.abort();
  }, [dateRange.startDate, dateRange.endDate, selectionKey, compare, queryKey, requestKey]);

  // Kỳ so sánh thứ hai: cùng API, cùng cache phản hồi (khoá theo kiểu so sánh), chỉ lấy phần previous / compare.
  // Kỳ thêm luôn là Năm trước (splitCompareBases)
  const secondaryCompare = dashboardCompareMode("yoy");
  const secondaryKey = secondaryBase ? `${queryBase}|${secondaryCompare}` : null;
  const secondaryData = (secondaryKey && responses[secondaryKey]) || null;
  const secondaryLoadedRef = useRef(new Set<string>());
  useEffect(() => {
    if (!secondaryKey || !secondaryBase) {
      // Lúc Refresh không tick Năm trước → không giữ cờ để lần tick sau không bắt server tính lại
      secondaryFreshRef.current = false;
      return;
    }
    const tag = `${secondaryKey}|${reloadKey}`;
    if (secondaryLoadedRef.current.has(tag)) return;
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (dateRange.startDate) params.set("start_date", dateRange.startDate);
    if (dateRange.endDate) params.set("end_date", dateRange.endDate);
    if (validSelectedIds.length) params.set("store_ids", validSelectedIds.join(","));
    if (selectedTeam) params.set("team", selectedTeam);
    params.set("compare", secondaryCompare);
    if (secondaryFreshRef.current) {
      params.set("fresh", "1");
      secondaryFreshRef.current = false;
    }
    fetch(`/api/accounting/dashboard?${params.toString()}`, { cache: "no-store", signal: controller.signal })
      .then((res) => (res.ok ? (res.json() as Promise<AccountingDashboardData>) : null))
      .then((payload) => {
        if (!payload) return;
        secondaryLoadedRef.current.add(tag);
        setResponses((prev) => ({ ...prev, [secondaryKey]: payload }));
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [secondaryKey, secondaryBase, secondaryCompare, reloadKey, dateRange.startDate, dateRange.endDate, validSelectedIds, selectedTeam]);

  // Tải sẵn các preset hay dùng (cùng store / team / kiểu so sánh) sau khi màn hình hiện xong: bấm chuyển preset
  // là có ngay, đồng thời làm nóng cache server (cả Top sản phẩm). Lần lượt từng preset, dừng khi đổi bộ lọc.
  const prefetchedRef = useRef(new Set<string>());
  useEffect(() => {
    if (loading || !data || !maxDate) return;
    const controller = new AbortController();
    const run = async () => {
      for (const presetId of OVERVIEW_DATE_PRESETS) {
        const range = dashboardPresetRange(presetId, maxDate);
        if (!range) continue;
        const mode = dashboardCompareMode(compareBase);
        const key = `${range.startDate}|${range.endDate}|${selectionKey}|${mode}`;
        if (prefetchedRef.current.has(`${key}|${reloadKey}`)) continue;
        prefetchedRef.current.add(`${key}|${reloadKey}`);
        const params = new URLSearchParams({ start_date: range.startDate, end_date: range.endDate, compare: mode });
        if (validSelectedIds.length) params.set("store_ids", validSelectedIds.join(","));
        if (selectedTeam) params.set("team", selectedTeam);
        try {
          const res = await fetch(`/api/accounting/dashboard?${params.toString()}`, { cache: "no-store", signal: controller.signal });
          if (!res.ok) continue;
          const payload = (await res.json()) as AccountingDashboardData;
          setResponses((prev) => (prev[key] ? prev : { ...prev, [key]: payload }));
          // Top sản phẩm: chỉ gọi để server tính sẵn (bảng Top có cache riêng ở client)
          params.delete("compare");
          void fetch(`/api/accounting/dashboard/top-products?${params.toString()}`, { cache: "no-store", signal: controller.signal }).catch(() => {});
        } catch {
          // Bị huỷ giữa chừng (đổi bộ lọc) → lần sau tải lại preset này
          prefetchedRef.current.delete(`${key}|${reloadKey}`);
          if (controller.signal.aborted) return;
        }
      }
    };
    // Chờ màn hình hiện xong rồi mới tải sẵn
    const timer = setTimeout(() => void run(), 800);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // validSelectedIds / selectedTeam nằm trong selectionKey
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, Boolean(data), maxDate, selectionKey, compareBase, reloadKey]);

  const refresh = useCallback(() => {
    freshRef.current = true;
    secondaryFreshRef.current = true;
    setReloadKey((k) => k + 1);
  }, [setReloadKey]);

  // Tự làm mới khi job nạp file kế toán hoàn tất
  useEffect(() => {
    window.addEventListener("accounting-import-completed", refresh);
    return () => window.removeEventListener("accounting-import-completed", refresh);
  }, [refresh]);

  const updateSelection = useCallback(
    (next: string[]) => {
      const normalized = stores.length && next.length >= stores.length ? [] : next;
      setSelectedIds(normalized);
      try {
        localStorage.setItem(STORE_IDS_KEY, JSON.stringify(normalized));
      } catch {
        // ignore
      }
    },
    [stores.length],
  );

  const [activeFlyout, setActiveFlyout] = useState<"store" | "team" | null>(null);

  const handleSelectStore = (storeId: string, team?: string | null) => {
    updateSelection([storeId]);
    persistTeam(team || null);
    setStoreMenuOpen(false);
    setActiveFlyout(null);
  };

  const persistTeam = (team: string | null) => {
    setSelectedTeam(team);
    try {
      if (team) localStorage.setItem("acc_dashboard_selected_team", team);
      else localStorage.removeItem("acc_dashboard_selected_team");
    } catch {
      // ignore
    }
  };

  const handleSelectAll = () => {
    updateSelection([]);
    persistTeam(null);
    setStoreMenuOpen(false);
    setActiveFlyout(null);
  };

  // Tổng kết theo team: gom mọi store có team này (vd FBA 2 = EVERPHANT + FASTPEACE + LIMIMA).
  const handleSelectTeam = (team: string | null) => {
    persistTeam(team);
    updateSelection([]);
    setStoreMenuOpen(false);
    setActiveFlyout(null);
  };

  // Chọn khoảng ngày → biểu đồ tự đổi cách gộp (tuần → từng ngày, tháng → từng tuần).
  const handleRangeChange = (next: DateRange, presetId?: string) => {
    setDateRange(next);
    setDatePreset(presetId ?? null);
  };

  const handleToggleCompare = (base: CompareBase) => {
    const next = compareBases.includes(base)
      ? compareBases.filter((item) => item !== base)
      : [...compareBases, base];
    setCompareBases(next);
    try {
      localStorage.setItem(COMPARE_KEY, next.join(","));
    } catch {
      // ignore
    }
  };

  const colorOf = useCallback(
    (storeId: string) => {
      const idx = stores.findIndex((s) => s.id === storeId);
      return STORE_COLORS[(idx < 0 ? 0 : idx) % STORE_COLORS.length];
    },
    [stores],
  );

  const channelLabel = useCallback<ChannelLabelOf>(
    (storeId, channel) => {
      if (channel === "FBM") return "FBM";
      const fbaTeams = parseStoreTeams(stores.find((s) => s.id === storeId)?.team).filter((t) => /^fba\b/i.test(t));
      return fbaTeams.length ? fbaTeams.join(" / ") : "FBA";
    },
    [stores],
  );

  const kpis: KpiDef[] = useMemo(() => {
    if (!data) return [];
    const c = data.current;
    const p = data.previous;
    const ppDelta = (cur: number, prev: number | undefined, base: number | undefined) =>
      prev != null && base != null && base > 0 ? cur - prev : null;
    const cards: KpiDef[] = [
      {
        id: "revenue",
        metricId: "revenue",
        label: "Revenue",
        accent: "emerald",
        icon: CurrencyDollarIcon,
        value: c.revenue,
        pick: (d) => d.current.revenue,
        format: money,
        ratio: changeRatio(c.revenue, p?.revenue),
      },
      {
        id: "orders",
        metricId: "orders",
        label: "Orders",
        accent: "indigo",
        icon: ShoppingBagIcon,
        value: c.orders,
        pick: (d) => d.current.orders,
        format: (v: number) => int.format(Math.round(v)),
        ratio: changeRatio(c.orders, p?.orders),
      },
      {
        id: "profit",
        metricId: "profit",
        label: "Profit",
        accent: "emerald",
        icon: CoinsIcon,
        value: c.profit,
        pick: (d) => d.current.profit,
        format: money,
        ratio: changeRatio(c.profit, p?.profit),
        negativeRed: true,
      },
      {
        id: "margin",
        metricId: "margin",
        label: "Margin",
        accent: "rose",
        icon: PercentIcon,
        value: c.margin,
        pick: (d) => d.current.margin,
        format: (v: number) => pct(v),
        ratio: ppDelta(c.margin, p?.margin, p?.revenue),
        negativeRed: true,
      },
      {
        id: "ads",
        metricId: "adsFee",
        label: "Ad Spend",
        accent: "sky",
        icon: MegaphoneIcon,
        value: c.adsFee,
        pick: (d) => d.current.adsFee,
        format: money,
        ratio: changeRatio(c.adsFee, p?.adsFee),
      },
      {
        id: "tacos",
        metricId: "tacos",
        label: "TACOS",
        accent: "amber",
        icon: ChartPieSliceIcon,
        value: c.tacos,
        pick: (d) => d.current.tacos,
        format: (v: number) => pct(v),
        ratio: ppDelta(c.tacos, p?.tacos, p?.revenue),
      },
      {
        id: "acos",
        metricId: "acos",
        label: "ACOS",
        accent: "cyan",
        icon: TargetIcon,
        value: c.acos,
        pick: (d) => d.current.acos,
        format: (v: number) => pct(v),
        ratio: ppDelta(c.acos, p?.acos, p?.revenueAds),
      },
    ];

    if (data.payout) {
      cards.push({
        id: "payout",
        metricId: "payout",
        label: "Payout",
        accent: "teal",
        icon: BankIcon,
        value: data.payout.current,
        pick: (d) => d.payout?.current ?? null,
        format: money,
        ratio: changeRatio(data.payout.current, data.payout.previous ?? undefined),
      });
    }

    return cards;
  }, [data]);

  const allSelected = validSelectedIds.length === 0;
  const selectedStore =
    validSelectedIds.length === 1 ? stores.find((s) => s.id === validSelectedIds[0]) : null;
  // 1 dropdown: All / từng store (kèm team của store) / tổng kết theo team
  const storeLabel = allSelected
    ? selectedTeam || "All"
    : selectedStore
    ? selectedTeam
      ? `${selectedStore.name} • ${selectedTeam}`
      : selectedStore.name
    : `${validSelectedIds.length} stores`;
  // Phân quyền kế toán: chỉ team có kênh người dùng được xem (team FBM ↔ kênh FBM, team khác ↔ FBA)
  const teams = listTeams(stores).filter((team) =>
    stores.some((s) => storeHasTeam(s.team, team) && storeCanView(s, /^fbm$/i.test(team) ? "FBM" : "FBA")),
  );
  // Biểu đồ và P&L dùng chung các ô đã gộp: chưa chọn ô thì P&L tóm tắt cả khoảng ngày đã chọn (khớp KPI),
  // bấm vào một ô trên biểu đồ thì P&L tóm tắt riêng ô đó.
  const buckets = useMemo(() => {
    if (!data) return [];
    const build = (d: AccountingDashboardData, base: CompareBase | null) => {
      // Theo tháng: luôn từ tháng 1 của năm (không chỉ các ngày trong khoảng đã chọn)
      if (granularity === "month" && d.trendStartDate && d.period.endDate && d.days) {
        const monthsBack = !d.previous ? 0 : base === "yoy" ? 12 : 1;
        return monthBuckets(d.days, d.trendStartDate, d.period.endDate, monthsBack);
      }
      return aggregateTrend(d.daily, granularity);
    };
    const main = build(data, compareBase);
    if (!secondaryData || !secondaryBase) return main;
    // Kỳ thêm: cùng các ô (cùng khoảng ngày) → ghép compare của phản hồi thứ hai vào compare2 theo key
    const second = new Map(build(secondaryData, secondaryBase).map((p) => [p.key, p]));
    return main.map((p) => {
      const s = second.get(p.key);
      return s?.compare
        ? { ...p, compare2: s.compare, compare2RangeStart: s.compareRangeStart, compare2RangeEnd: s.compareRangeEnd }
        : p;
    });
  }, [data, granularity, compareBase, secondaryData, secondaryBase]);
  const comparePreview = useMemo(() => {
    const period = data?.period;
    if (!period?.startDate || !period.endDate) return {};
    const thisYear = period.endDate.slice(0, 4);
    const label = (base: CompareBase) => {
      const prev = resolveDashboardPeriods(period.startDate, period.endDate, period.endDate, dashboardCompareMode(base)).previous;
      if (!prev) return "";
      // Ghi năm khi khác năm hiện tại
      const end = prev.endDate.slice(0, 4) === thisYear ? shortDate(prev.endDate) : longDate(prev.endDate);
      return prev.startDate === prev.endDate ? end : `${shortDate(prev.startDate)} – ${end}`;
    };
    return { prev: label("prev"), yoy: label("yoy") };
  }, [data?.period]);
  // Cả kỳ so sánh không có ngày nào có dữ liệu (vd chưa nhập dữ liệu năm trước) → ẩn phần so sánh.
  const compareEmpty = Boolean(data?.previous && data.previous.days === 0);
  const compareSlots = useMemo(() => {
    const slots: Partial<Record<CompareBase, CompareSlot>> = {};
    if (compareBase) {
      slots[compareBase] = { field: "compare", totals: data?.previous ?? null, period: data?.previousPeriod ?? null, empty: compareEmpty };
    }
    if (secondaryBase) {
      slots[secondaryBase] = {
        field: "compare2",
        totals: secondaryData?.previous ?? null,
        period: secondaryData?.previousPeriod ?? null,
        empty: Boolean(secondaryData?.previous && secondaryData.previous.days === 0),
      };
    }
    return slots;
  }, [data, compareBase, compareEmpty, secondaryBase, secondaryData]);
  // Lịch chỉ cho chọn tới ngày đã có dữ liệu (Cập nhật đến …); preset vẫn tính theo hôm qua rồi bị kẹp về ngày này.
  const pickerMaxDate = data?.latestDate && data.latestDate < maxDate ? data.latestDate : maxDate;
  // Ngày cuối chưa có dữ liệu (crawler 16h10 chưa nạp) → ô ngày hiện tới ngày có dữ liệu, khớp "Showing …"
  const shownDateRange =
    data?.latestDate && dateRange.endDate > data.latestDate && dateRange.startDate <= data.latestDate
      ? { ...dateRange, endDate: data.latestDate }
      : dateRange;
  const dataClamped = Boolean(data?.period.endDate && dateRange.endDate && data.period.endDate < dateRange.endDate);

  // Rê chuột vào thẻ KPI: số hôm nay / tháng này / năm nay (neo theo ngày có dữ liệu mới nhất), cùng store / team.
  // Dùng chung cache phản hồi với các preset đã tải sẵn; thiếu thì tải khi rê chuột.
  const kpiPeriods = useMemo(() => {
    const anchor = pickerMaxDate;
    const mode = dashboardCompareMode(compareBase);
    return [
      { id: "today", label: "Today", sub: shortDate(anchor) },
      { id: "this_month", label: "This month", sub: `T${Number(anchor.slice(5, 7))}/${anchor.slice(0, 4)}` },
      { id: "this_year", label: "This year", sub: anchor.slice(0, 4) },
    ].flatMap((p) => {
      const range = dashboardPresetRange(p.id, anchor);
      return range ? [{ ...p, range, key: `${range.startDate}|${range.endDate}|${selectionKey}|${mode}`, mode }] : [];
    });
  }, [pickerMaxDate, compareBase, selectionKey]);
  const periodsLoading = useRef(new Set<string>());
  const loadPeriods = useCallback(() => {
    for (const p of kpiPeriods) {
      if (responses[p.key] || periodsLoading.current.has(p.key)) continue;
      periodsLoading.current.add(p.key);
      const params = new URLSearchParams({ start_date: p.range.startDate, end_date: p.range.endDate, compare: p.mode });
      if (validSelectedIds.length) params.set("store_ids", validSelectedIds.join(","));
      if (selectedTeam) params.set("team", selectedTeam);
      fetch(`/api/accounting/dashboard?${params.toString()}`, { cache: "no-store" })
        .then((res) => (res.ok ? (res.json() as Promise<AccountingDashboardData>) : null))
        .then((payload) => {
          if (payload) setResponses((prev) => (prev[p.key] ? prev : { ...prev, [p.key]: payload }));
        })
        .catch(() => undefined)
        .finally(() => periodsLoading.current.delete(p.key));
    }
  }, [kpiPeriods, responses, validSelectedIds, selectedTeam]);
  const periodPopover = (kpi: KpiDef) => (
    <div className="space-y-1.5">
      <div className="text-[11px] font-semibold uppercase tracking-[0.05em] text-slate-500">{kpi.label}</div>
      {kpiPeriods.map((p) => {
        const res = responses[p.key];
        const v = res ? kpi.pick(res) : undefined;
        return (
          <div key={p.id} className="flex items-baseline justify-between gap-3 text-[13px]">
            <span className="text-slate-600">
              {p.label} <span className="text-[11px] text-slate-400">{p.sub}</span>
            </span>
            {v === undefined ? (
              <span className="h-3.5 w-14 animate-pulse rounded bg-slate-100" />
            ) : v === null ? (
              <span className="text-slate-400">—</span>
            ) : (
              <span className={`font-semibold tabular-nums ${kpi.negativeRed && v < 0 ? "text-rose-600" : "text-slate-900"}`}>
                {kpi.format(v)}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );

  // AI đối soát kế toán: panel ghim bên phải (Dashboard vẫn xem / bấm được). Bấm "?" trên thẻ KPI → hỏi về số đó
  // trong cuộc chat đang mở; câu tự gõ gửi kèm store / team / kỳ đang xem.
  const [agentOpen, setAgentOpen] = useState(false);
  const [agentRequest, setAgentRequest] = useState<AgentChatRequest | null>(null);
  const agentRequestSeq = useRef(0);
  const agentContext = useMemo(() => {
    if (!data) return null;
    const preview = (comparePreview as Partial<Record<CompareBase, string>>)[compareBase ?? "prev"];
    const cmp =
      compareBase && data.previous && !compareEmpty
        ? `${compareLabel(compareBase)}${preview ? ` (${preview})` : ""}`
        : undefined;
    return {
      page: "Dashboard kế toán",
      ...(validSelectedIds.length ? { storeIds: validSelectedIds, storeNames: data.stores.map((s) => s.name) } : {}),
      ...(selectedTeam ? { team: selectedTeam } : {}),
      startDate: data.period.startDate,
      endDate: data.period.endDate,
      ...(cmp ? { compareLabel: cmp } : {}),
    };
  }, [data, validSelectedIds, selectedTeam, compareBase, compareEmpty, comparePreview]);
  const agentChips = agentContext
    ? [
        agentContext.startDate ? `${shortDate(agentContext.startDate)} – ${shortDate(agentContext.endDate)}` : "Toàn thời gian",
        agentContext.storeNames?.length ? agentContext.storeNames.join(", ") : "Tất cả store",
        ...(agentContext.team ? [`Team ${agentContext.team}`] : []),
      ]
    : [];
  const askAgentAboutKpi = (kpi: KpiDef) => {
    if (!agentContext || !kpi.metricId) return;
    setAgentOpen(true);
    setAgentRequest({
      id: ++agentRequestSeq.current,
      question: `${kpi.label} = ${kpi.format(kpi.value)}: số này được tính thế nào, từng khoản lấy từ dữ liệu nào${
        agentContext.compareLabel ? `, và vì sao thay đổi so với ${agentContext.compareLabel}` : ""
      }?`,
      context: { ...agentContext, metricId: kpi.metricId, metricLabel: kpi.label, displayedValue: kpi.format(kpi.value) },
    });
  };
  const askAgent = (question: string) => {
    setAgentOpen(true);
    setAgentRequest({ id: ++agentRequestSeq.current, question, context: agentContext });
  };

  return (
    // Lưu ý: html font-size = 13px nên mốc container theo rem bị co lại; các mốc bố cục chính dùng px.
    // Panel AI mở trên màn rộng: chừa chỗ bên phải để panel không che số.
    <div className={`relative h-full overflow-y-auto bg-slate-50 ${AI_RECONCILIATION_ENABLED && agentOpen ? "min-[1180px]:pr-[488px]" : ""}`}>
      <AccountingFreshness
        view="dashboard" storeIds={validSelectedIds} team={selectedTeam} refreshKey={reloadKey}
        showStock={Boolean(responses[queryKey]?.byStore.some((store) => store.stockUnits != null))}
        stockThrough={responses[queryKey]?.period.endDate}
      />
      {AI_RECONCILIATION_ENABLED && agentOpen && agentContext && (
        <AgentChatPanel
          agent="accounting-reconciliation"
          title="AI đối soát kế toán"
          contextChips={agentChips}
          context={agentContext}
          request={agentRequest}
          banner={
            agentContext.startDate ? (
              <DataQualityBanner
                startDate={agentContext.startDate}
                endDate={agentContext.endDate}
                storeIds={agentContext.storeIds}
                team={agentContext.team}
                onAsk={askAgent}
              />
            ) : null
          }
          suggestions={[
            "Số liệu kỳ này có chỗ nào sai không, sai ở đâu?",
            "Vì sao lợi nhuận kỳ này tăng / giảm so với kỳ trước?",
            "Store nào đang kéo Margin xuống?",
            "SKU nào lỗ nhiều nhất kỳ này, vì sao?",
            "Payout khác Profit ở điểm nào?",
          ]}
          footnote="AI chỉ đọc số liệu, không sửa dữ liệu. Số trong câu trả lời lấy từ đúng công thức của Dashboard."
          onClose={() => setAgentOpen(false)}
        />
      )}
      {/* Thanh tiến trình mảnh khi đang tải lại */}
      <div className={`sticky top-0 z-30 h-0.5 overflow-hidden transition-opacity duration-300 ${loading && data ? "opacity-100" : "opacity-0"}`}>
        <div className="acc-progress h-full w-1/3 rounded-full bg-indigo-500" />
      </div>

      <div className="@container mx-auto max-w-[1480px] space-y-4 px-3 pb-8 pt-3 sm:px-6 sm:pt-5">
        {/* HEADER */}
        <div className="acc-rise relative z-20 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-[28px]">
              {/* Bấm tiêu đề → quay về All Stores (bỏ chọn store/team) */}
              <button
                type="button"
                data-tour="acc-dash-title-reset"
                onClick={handleSelectAll}
                title="Về All Stores"
                className="cursor-pointer rounded-md transition-colors hover:text-indigo-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                Dashboard
              </button>
            </h1>
            {data?.period.startDate && (
              <p className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-slate-600">
                <span>
                  Showing {shortDate(data.period.startDate)} – {longDate(data.period.endDate)}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 font-medium ring-1 ${
                    dataClamped ? "bg-amber-50 text-amber-700 ring-amber-200" : "bg-slate-100 text-slate-600 ring-slate-200"
                  }`}
                  data-tour="acc-dash-latest-date"
                  title="Ngày mới nhất đã có đủ đơn hàng và ads"
                >
                  Cập nhật đến {shortDate(data.latestDate)}
                </span>
              </p>
            )}
          </div>
          {/* Hẹp: [Stores][↻] rồi khoảng ngày một hàng riêng; rộng: một hàng */}
          <div className="flex w-full flex-wrap items-center gap-2 @min-[640px]:w-auto">
            <DropdownShell
              className="min-w-0 flex-1 @min-[640px]:flex-none"
              toggleTour="acc-dash-store-toggle"
              panelTour="acc-dash-store-menu"
              widthClass="w-60 sm:w-64 max-sm:max-h-[55dvh] max-sm:w-full max-sm:overflow-y-auto max-sm:overscroll-contain"
              align="left"
              label={storeLabel}
              icon={
                selectedTeam ? (
                  <UsersThreeIcon size={15} weight="bold" className="text-indigo-600" />
                ) : (
                  <StorefrontIcon
                    size={15}
                    weight="bold"
                    className={validSelectedIds.length > 0 ? "text-indigo-600" : "text-slate-500"}
                  />
                )
              }
              open={storeMenuOpen}
              setOpen={(open) => {
                setStoreMenuOpen(open);
                if (!open) setActiveFlyout(null);
              }}
            >
              {storeMenuOpen && (
                <div role="group" aria-label="Lọc cửa hàng và team" className="p-1 sm:hidden [&_button]:min-h-[42px]">
                  <MenuItem active={allSelected && !selectedTeam} onClick={handleSelectAll}>
                    <span className="font-semibold">Tất cả cửa hàng</span>
                  </MenuItem>
                  {stores.length > 0 && (
                    <div className="mt-1 border-t border-slate-100 pt-1">
                      <p className="px-2.5 py-1 text-xs font-bold text-slate-500">Cửa hàng</p>
                      {stores.map((store) => {
                        const storeTeams = parseStoreTeams(store.team);
                        const visibleStoreTeams = storeTeams.filter((team) =>
                          storeCanView(store, /^fbm$/i.test(team) ? "FBM" : "FBA"),
                        );
                        const isSelected = selectedStore?.id === store.id;
                        return (
                          <div key={store.id} className="rounded-lg">
                            <MenuItem
                              active={isSelected && !selectedTeam}
                              onClick={() => handleSelectStore(store.id)}
                            >
                              <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: colorOf(store.id) }} />
                              <span className="min-w-0 break-words">{store.name}</span>
                            </MenuItem>
                            {storeTeams.length > 1 && visibleStoreTeams.length > 0 && (
                              <details className="ml-4 border-l border-slate-200 pl-2">
                                <summary className="cursor-pointer px-2 py-2 text-[13px] font-semibold text-indigo-700">
                                  Team của {store.name}
                                </summary>
                                {visibleStoreTeams.map((team) => (
                                  <MenuItem key={team} active={isSelected && selectedTeam === team} onClick={() => handleSelectStore(store.id, team)}>
                                    Team {team}
                                  </MenuItem>
                                ))}
                              </details>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {teams.length > 0 && (
                    <div className="mt-1 border-t border-slate-100 pt-1">
                      <p className="px-2.5 py-1 text-xs font-bold text-slate-500">Theo team</p>
                      {teams.map((team) => (
                        <MenuItem key={team} active={allSelected && selectedTeam === team} onClick={() => handleSelectTeam(team)}>
                          {team}
                        </MenuItem>
                      ))}
                    </div>
                  )}
                </div>
              )}
              <div
                className="relative p-1 text-[13px] max-sm:hidden"
                onMouseLeave={() => setActiveFlyout(null)}
              >
                {/* MỤC ALL */}
                <MenuItem
                  active={allSelected && !selectedTeam}
                  onClick={handleSelectAll}
                >
                  <StorefrontIcon size={14} weight="bold" className="shrink-0 text-slate-500" />
                  <span className="font-semibold text-slate-800">All</span>
                  <span className="ml-auto text-[11px] font-normal text-slate-400">
                    {stores.length} stores
                  </span>
                </MenuItem>

                <div className="my-1.5 h-px bg-slate-100" />

                {/* 3. CẤP STORE */}
                <div
                  className="group/store relative"
                  onMouseEnter={() => setActiveFlyout("store")}
                >
                  <button
                    type="button"
                    data-tour="acc-dash-store-flyout-btn"
                    aria-expanded={activeFlyout === "store"}
                    onClick={() => setActiveFlyout(activeFlyout === "store" ? null : "store")}
                    className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] font-medium transition-colors ${
                      validSelectedIds.length > 0 || activeFlyout === "store"
                        ? "bg-slate-100 text-slate-900 font-semibold"
                        : "text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <span className="flex min-w-0 flex-1 items-center gap-2">
                      <StorefrontIcon
                        size={14}
                        weight="bold"
                        className={validSelectedIds.length > 0 ? "text-indigo-600" : "text-slate-500"}
                      />
                      <span>Store</span>
                      {validSelectedIds.length > 0 && selectedStore ? (
                        <span className="ml-auto truncate max-w-[90px] rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-600">
                          {selectedStore.name}
                        </span>
                      ) : (
                        <span className="ml-auto text-[11px] font-normal text-slate-400">
                          {stores.length} stores
                        </span>
                      )}
                    </span>
                    <CaretRightIcon
                      size={12}
                      weight="bold"
                      className="shrink-0 text-slate-400 transition-colors group-hover/store:text-indigo-600"
                    />
                  </button>

                  {/* Flyout Submenu cho Cấp Store */}
                  <div
                    className={`absolute left-[calc(100%-4px)] top-0 z-50 w-64 pl-2 ${
                      activeFlyout === "store" ? "block" : "hidden group-hover/store:block"
                    }`}
                  >
                    <div data-tour="acc-dash-store-flyout" className="max-h-[380px] overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl ring-1 ring-black/5 animate-in fade-in duration-150">
                      <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Stores ({stores.length})
                      </div>
                      {stores.map((s) => {
                        const storeTeams = parseStoreTeams(s.team);
                        const isMultiTeam = storeTeams.length > 1;
                        const isStoreActive = validSelectedIds.length === 1 && validSelectedIds[0] === s.id;

                        if (isMultiTeam) {
                          return (
                            <div key={s.id} className="group/sub relative">
                              <div
                                role="button"
                                tabIndex={0}
                                onClick={() => handleSelectStore(s.id, null)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" || e.key === " ") {
                                    e.preventDefault();
                                    handleSelectStore(s.id, null);
                                  }
                                }}
                                className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] font-medium transition-colors ${
                                  isStoreActive
                                    ? "bg-indigo-50 font-semibold text-indigo-700"
                                    : "text-slate-700 hover:bg-slate-50"
                                }`}
                              >
                                <span className="flex min-w-0 flex-1 items-center gap-2">
                                  <span
                                    className="h-2 w-2 shrink-0 rounded-full"
                                    style={{ backgroundColor: colorOf(s.id) }}
                                  />
                                  <span className="truncate">{s.name}</span>
                                  <span className="ml-auto shrink-0 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-600">
                                    {storeTeams.length} teams
                                  </span>
                                </span>
                                <CaretRightIcon
                                  size={12}
                                  weight="bold"
                                  className="shrink-0 text-slate-400 transition-colors group-hover/sub:text-indigo-600"
                                />
                              </div>

                              {/* Submenu cho store có nhiều team */}
                              <div className="absolute left-[calc(100%-4px)] top-0 z-50 hidden w-52 pl-2 group-hover/sub:block group-focus-within/sub:block">
                                <div className="rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl ring-1 ring-black/5 animate-in fade-in duration-150">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleSelectStore(s.id, null);
                                    }}
                                    className={`flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[12px] font-medium transition-colors ${
                                      isStoreActive && !selectedTeam
                                        ? "bg-indigo-50 font-semibold text-indigo-700"
                                        : "text-slate-700 hover:bg-slate-50"
                                    }`}
                                  >
                                    <span className="flex min-w-0 items-center gap-2">
                                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: colorOf(s.id) }} />
                                      <span className="truncate font-semibold">{s.name} (Tất cả)</span>
                                    </span>
                                    {isStoreActive && !selectedTeam && (
                                      <CheckIcon size={12} weight="bold" className="shrink-0 text-indigo-600" />
                                    )}
                                  </button>
                                  <div className="my-1 h-px bg-slate-100" />
                                  {storeTeams.map((t) => {
                                    const isThisTeamActive = isStoreActive && selectedTeam === t;
                                    return (
                                      <button
                                        key={t}
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleSelectStore(s.id, t);
                                        }}
                                        className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] font-medium transition-colors ${
                                          isThisTeamActive
                                            ? "bg-indigo-50 font-semibold text-indigo-700"
                                            : "text-slate-700 hover:bg-slate-50"
                                        }`}
                                      >
                                        <span className="flex min-w-0 items-center gap-1.5 truncate">
                                          <UsersThreeIcon size={13} weight="bold" className="shrink-0 text-indigo-500" />
                                          <span>Team {t}</span>
                                        </span>
                                        {isThisTeamActive && (
                                          <CheckIcon size={12} weight="bold" className="shrink-0 text-indigo-600" />
                                        )}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            </div>
                          );
                        }

                        return (
                          <MenuItem
                            key={s.id}
                            active={isStoreActive && !selectedTeam}
                            onClick={() => handleSelectStore(s.id, null)}
                          >
                            <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: colorOf(s.id) }} />
                            <span className="truncate">{s.name}</span>
                            {s.team && (
                              <span className="ml-auto shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                                {s.team}
                              </span>
                            )}
                          </MenuItem>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* 4. CẤP TEAM */}
                <div
                  className="group/team relative"
                  onMouseEnter={() => setActiveFlyout("team")}
                >
                  <button
                    type="button"
                    data-tour="acc-dash-team-flyout-btn"
                    aria-expanded={activeFlyout === "team"}
                    onClick={() => setActiveFlyout(activeFlyout === "team" ? null : "team")}
                    className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] font-medium transition-colors ${
                      (allSelected && selectedTeam) || activeFlyout === "team"
                        ? "bg-slate-100 text-slate-900 font-semibold"
                        : "text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <span className="flex min-w-0 flex-1 items-center gap-2">
                      <UsersThreeIcon
                        size={14}
                        weight="bold"
                        className={allSelected && selectedTeam ? "text-indigo-600" : "text-indigo-500"}
                      />
                      <span>Team</span>
                      {allSelected && selectedTeam ? (
                        <span className="ml-auto truncate max-w-[90px] rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-600">
                          {selectedTeam}
                        </span>
                      ) : (
                        <span className="ml-auto text-[11px] font-normal text-slate-400">
                          {teams.length} teams
                        </span>
                      )}
                    </span>
                    <CaretRightIcon
                      size={12}
                      weight="bold"
                      className="shrink-0 text-slate-400 transition-colors group-hover/team:text-indigo-600"
                    />
                  </button>

                  {/* Flyout Submenu cho Cấp Team */}
                  <div
                    className={`absolute left-[calc(100%-4px)] top-0 z-50 w-56 pl-2 ${
                      activeFlyout === "team" ? "block" : "hidden group-hover/team:block"
                    }`}
                  >
                    <div data-tour="acc-dash-team-flyout" className="max-h-[380px] overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl ring-1 ring-black/5 animate-in fade-in duration-150">
                      <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Teams ({teams.length})
                      </div>
                      {teams.map((t) => {
                        const count = stores.filter((s) => storeHasTeam(s.team, t)).length;
                        const isThisTeamActive = allSelected && selectedTeam === t;
                        return (
                          <MenuItem
                            key={t}
                            active={isThisTeamActive}
                            onClick={() => handleSelectTeam(t)}
                          >
                            <UsersThreeIcon size={13} weight="bold" className="shrink-0 text-indigo-500" />
                            <span className="truncate">{t}</span>
                            <span className="ml-auto shrink-0 text-[11px] font-normal text-slate-400">
                              {count} {count === 1 ? "store" : "stores"}
                            </span>
                          </MenuItem>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            </DropdownShell>
            <div data-tour="acc-dash-date-picker" className="order-last w-full @min-[640px]:order-none @min-[640px]:w-auto">
              <PpcAmazonDatePicker
                value={shownDateRange}
                onChange={handleRangeChange}
                maxDate={pickerMaxDate}
                anchorDate={maxDate}
                align="right"
                presets={OVERVIEW_DATE_PRESETS}
                compactOnMobile
              />
            </div>
            {AI_RECONCILIATION_ENABLED && (
            <button
              type="button"
              onClick={() => setAgentOpen((v) => !v)}
              disabled={!data}
              title="Hỏi AI đối soát: số nào từ đâu ra, vì sao tăng / giảm"
              className="flex h-[34px] shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-2.5 text-[12px] font-bold text-indigo-700 shadow-2xs transition-colors hover:border-indigo-300 hover:bg-indigo-100 disabled:cursor-default disabled:opacity-50"
            >
              <SparkleIcon size={14} weight="fill" />
              Hỏi AI
            </button>
            )}
            <button
              type="button"
              data-tour="acc-dash-refresh-btn"
              onClick={refresh}
              disabled={loading}
              title="Refresh"
              aria-label="Refresh"
              className="grid h-[34px] w-[34px] shrink-0 cursor-pointer place-items-center rounded-xl border border-slate-200 bg-white text-slate-600 shadow-2xs transition-colors hover:border-slate-300 disabled:cursor-default max-sm:size-[42px]"
            >
              <ArrowClockwiseIcon size={15} weight="bold" className={loading ? "animate-spin text-indigo-600" : ""} />
            </button>
          </div>
        </div>

        {error && (
          <div className="acc-rise flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] text-rose-700">
            <span className="flex items-center gap-2 font-semibold">
              <WarningCircleIcon size={16} weight="bold" />
              {error}
            </span>
            <button
              type="button"
              onClick={refresh}
              className="cursor-pointer rounded-md bg-white px-2.5 py-1 font-semibold text-rose-700 ring-1 ring-rose-200 hover:bg-rose-100"
            >
              Retry
            </button>
          </div>
        )}

        {!data && loading ? (
          <DashboardSkeleton />
        ) : data ? (
          <div className={`space-y-4 transition-opacity duration-300 ${loading ? "opacity-70" : "opacity-100"}`}>
            <div
              data-tour="acc-dash-kpi-grid"
              className={`grid grid-cols-2 gap-2.5 sm:gap-3 @min-[560px]:grid-cols-4 ${
                kpis.length >= 8 ? "@min-[1240px]:grid-cols-8" : "@min-[1100px]:grid-cols-7"
              }`}
            >
              {kpis.map((kpi, i) => (
                <KpiCard
                  key={kpi.id}
                  kpi={kpi}
                  delay={i * 30}
                  dataTour={
                    kpi.id === "revenue"
                      ? "acc-dash-kpi-revenue"
                      : kpi.id === "profit"
                      ? "acc-dash-kpi-profit"
                      : kpi.id === "margin"
                      ? "acc-dash-kpi-margin"
                      : kpi.id === "tacos"
                      ? "acc-dash-kpi-tacos"
                      : kpi.id === "payout"
                      ? "acc-dash-kpi-payout"
                      : undefined
                  }
                  popover={periodPopover(kpi)}
                  onHover={loadPeriods}
                  showDelta={Boolean(data.previous) && !compareEmpty}
                  compareLabel={compareBase ? compareLabel(compareBase) : ""}
                  onAsk={AI_RECONCILIATION_ENABLED && kpi.metricId ? () => askAgentAboutKpi(kpi) : undefined}
                />
              ))}
            </div>

            {/* Row 2: biểu đồ Revenue & Profit (3/5) + Team Performance (2/5, đủ chỗ cho Margin / TACOS) */}
            <div className="grid gap-4 @min-[900px]:grid-cols-5">
              <div className="min-w-0 @min-[900px]:col-span-3">
                <TrendChart
                  data={buckets}
                  granularity={granularity}
                  onGranularityChange={setGranularityChoice}
                  period={data.period}
                  current={data.current}
                  slots={compareSlots}
                  onToggleCompare={handleToggleCompare}
                  comparePreview={comparePreview}
                  delay={120}
                />
              </div>
              <div className="min-w-0 @min-[900px]:col-span-2">
                <TeamPerformance
                  data={data}
                  channelLabel={channelLabel}
                  teams={teams}
                  onFocusTeam={handleSelectTeam}
                  delay={150}
                />
              </div>
            </div>

            {/* Row 3: Stores Performance (cả hàng), lọc All / Win / Test chỉ đổi bảng này */}
            <StoresPerformance
              data={data}
              colorOf={colorOf}
              channelLabel={channelLabel}
              onFocusStore={(id) => updateSelection([id])}
              onShowAll={handleSelectAll}
              query={{
                startDate: dateRange.startDate,
                endDate: dateRange.endDate,
                storeIds: validSelectedIds,
                team: selectedTeam ?? "",
                reloadKey,
              }}
              delay={160}
            />

            {/* Row 4: Top Products FBA | FBM (chỉ kênh có trong bộ lọc), chia đôi hàng để đủ cột chỉ số */}
            <div data-tour="acc-dash-top-products">
              <TopSellingProducts
                startDate={dateRange.startDate}
                endDate={dateRange.endDate}
                storeIds={validSelectedIds}
                team={selectedTeam}
                reloadKey={reloadKey}
                delay={210}
              />
            </div>

            {data.dataLag && (
              <p data-tour="acc-dash-data-lag" className="rounded-lg bg-amber-50 px-3 py-2 text-[13px] text-amber-800 ring-1 ring-amber-200">
                <b>Store chưa có dữ liệu đến {shortDate(data.latestDate)}:</b>{" "}
                {data.dataLag.stores
                  .map((s) =>
                    s.through
                      ? `${s.name} (mới có đến ${shortDate(s.through)}, thiếu ${shortDate(addDays(s.through, 1))}${
                          addDays(s.through, 1) < data.latestDate ? `–${shortDate(data.latestDate)}` : ""
                        })`
                      : `${s.name} (chưa có dữ liệu)`,
                  )
                  .join(", ")}
              </p>
            )}
          </div>
        ) : null}
      </div>

      <GuideAssistant
        screen="acc-dashboard"
        title="Trợ lý hướng dẫn Dashboard Kế toán"
        tours={ACC_DASHBOARD_TOURS}
        context={{
          page: "Kế toán · Dashboard Overview",
          store: validSelectedIds.length === 1 ? stores.find((s) => s.id === validSelectedIds[0])?.name : allSelected ? "Tất cả store" : `${validSelectedIds.length} stores`,
          team: selectedTeam ?? undefined,
          startDate: dateRange.startDate,
          endDate: dateRange.endDate,
        }}
        contextChips={[
          storeLabel,
          `${shortDate(shownDateRange.startDate)} – ${shortDate(shownDateRange.endDate)}`,
          ...(selectedTeam ? [`Team ${selectedTeam}`] : []),
        ]}
        suggestions={[
          "Làm sao đọc nhanh Doanh thu và Lợi nhuận kỳ này?",
          "Vì sao hôm nay chưa thấy số liệu của ngày hôm qua?",
          "Store nào đang bị lỗ hoặc có TACOS vượt mức an toàn?",
          "Làm sao để so sánh số liệu với cùng kỳ năm trước?",
          "Lợi nhuận khác số tiền Payout Amazon chuyển về thế nào?",
        ]}
      />
    </div>
  );
}
