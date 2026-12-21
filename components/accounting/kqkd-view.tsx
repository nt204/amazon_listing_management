/* eslint-disable @next/next/no-img-element */
"use client";

import { AccountingFreshness } from "./accounting-freshness";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useDeferredValue, type ReactNode } from "react";
import {
  ArrowClockwiseIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  ArrowsDownUpIcon,
  CaretDownIcon,
  CaretLeftIcon,
  CaretRightIcon,
  CheckIcon,
  FunnelSimpleIcon,
  MagnifyingGlassIcon,
  MinusIcon,
  PlusIcon,
  SlidersHorizontalIcon,
  XIcon,
} from "@phosphor-icons/react";
import { createPortal } from "react-dom";
import { parseStoreTeams, storeCanEdit, storeCanView } from "@/lib/accounting/store-teams";
import type { StoreAccessInfo } from "@/lib/accounting/types";
import { SKU_EVAL_STATUSES } from "@/lib/accounting/sku-win-criteria";
import { getOptimizedThumbnailUrl } from "@/lib/image-client";
import { AccountingTopProgressBar, AccountingViewTransition, AnimatedTabPill } from "./accounting-skeleton";
import { StoreSelect } from "./store-select";
import { MonthRangePicker } from "./month-range-picker";

// Tab KQKD — tham khảo file "BÁO CÁO KQKD SKU TESTING" (tab Tổng quan tháng + SKU TESTING).

interface Store {
  id: string;
  name: string;
  team?: string;
  access?: StoreAccessInfo;
}

interface MonthCell {
  revenue: number;
  quantity: number;
  ads_fee: number;
  profit: number;
}

interface KqkdSku {
  id: string;
  store_id?: string;
  sku: string;
  asin: string | null;
  product_type: string | null;
  niche?: string | null;
  mockup_url: string | null;
  status: string | null;
  pic_idea: string | null;
  pic_mkt?: string | null;
  design_pic?: string | null;
  ton_kho?: number | null;
  ton_kho_updated_at?: string | null;
  listing_month: string;
  eval_month: string | null;
  von_hang: number;
  qty_di: number;
  unit_cost: number | null;
  revenue: number;
  quantity: number;
  ads_fee: number;
  profit: number;
  months: Record<string, MonthCell>;
}

// SKU listing năm trước, tháng đánh giá thuộc năm đang xem — chỉ vào phần "Đánh giá SKU WIN"
type KqkdEvalSku = Pick<KqkdSku, "sku" | "product_type" | "status" | "pic_idea" | "pic_mkt" | "design_pic" | "listing_month" | "eval_month">;

interface KqkdData {
  year: number;
  months: { month: string; source: "closed" | "live" }[];
  skus: KqkdSku[];
  evalSkus?: KqkdEvalSku[];
  winResults: { eval_month: string; product_type: string; win_count: number; updated_by: string | null; updated_at: string }[];
  generatedAt: string;
}

type ViewMode = "overview" | "skus";
type Metric = "revenue" | "quantity" | "ads_fee" | "tacos" | "profit" | "roi";

// Sheet: Mục tiêu SKU WIN = 40% × số SKU đánh giá
const WIN_TARGET_RATE = 0.4;
const SHOW_MONTH_COLS = false;
// Trạng thái Bảng mã của SKU đã WIN — dùng để gợi ý số WIN cho team
const WIN_STATUS = "phát triển";
const LOSS_STATUS = "hủy";

const MONTHS_12 = Array.from({ length: 12 }, (_, i) => i + 1);

const METRICS: { key: Metric; label: string }[] = [
  { key: "revenue", label: "Revenue" },
  { key: "quantity", label: "Quantity" },
  { key: "ads_fee", label: "Ads Fee" },
  { key: "tacos", label: "TAcos" },
  { key: "profit", label: "Profit" },
  { key: "roi", label: "ROI" },
];

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const int = new Intl.NumberFormat("en-US");
const usd0 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

function fmtUsd(v: number | null | undefined) {
  if (v == null || !Number.isFinite(v)) return "";
  return usd.format(v);
}
function fmtPct(v: number | null | undefined) {
  if (v == null || !Number.isFinite(v)) return "";
  return `${(v * 100).toFixed(1)}%`;
}
function fmtInt(v: number | null | undefined) {
  if (v == null || !Number.isFinite(v)) return "";
  return int.format(v);
}
function fmtTarget(v: number) {
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}
function ratio(num: number, den: number) {
  return den ? num / den : null;
}
// "YYYY-MM" + n tháng
function addMonths(ym: string, n: number) {
  const [y, m] = ym.split("-").map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

// Sheet SKU TESTING cột "Thời gian đánh giá": tháng listing + 3 → + 4 (đánh giá sau 3, muộn nhất 4 tháng).
// Tô đỏ khi đã đến hạn (tháng thứ 3–4) hoặc quá hạn — so theo YYYY-MM để qua năm vẫn đúng.
function evalWindow(listingMonth: string) {
  const from = addMonths(listingMonth, 3);
  const to = addMonths(listingMonth, 4);
  return { from, to, label: `Tháng ${monthNum(from)} - Tháng ${monthNum(to)}` };
}

// Trạng thái ô "Thời gian đánh giá" của 1 SKU:
// done = đã đánh giá (Bảng mã đã chốt Phát triển / Hủy) → nền nhạt
// late = chưa đánh giá mà đã qua tháng thứ 4 · due = đang trong tháng thứ 3–4 · soon = tháng sau bắt đầu đến hạn → đỏ tươi
// later = còn xa → hồng nhạt
type EvalState = "done" | "late" | "due" | "soon" | "later";
function evalState(s: KqkdSku, currentMonth: string): EvalState {
  if (statusKind(s.status) !== "test") return "done";
  const w = evalWindow(s.listing_month);
  if (w.to < currentMonth) return "late";
  if (w.from <= currentMonth) return "due";
  if (w.from === addMonths(currentMonth, 1)) return "soon";
  return "later";
}
const EVAL_STATE_LABEL: Record<EvalState, string> = {
  done: "đã đánh giá",
  late: "quá hạn, chưa đánh giá",
  due: "đến hạn đánh giá",
  soon: "sắp đến hạn (tháng sau)",
  later: "chưa đến hạn",
};
// Cần đánh giá ngay = chưa đánh giá mà đã tới tháng đánh giá (tháng thứ 3–4) hoặc quá hạn → đỏ đậm
const needsEval = (st: EvalState) => st === "late" || st === "due";

// Ô Profit âm: tô đỏ cả ô cho dễ thấy SKU / tháng lỗ
const NEG_CELL = "!bg-[#FF0000] !text-slate-950 !font-bold";
// Ô Hoàn vốn khi đã thu về nhiều hơn Tổng vốn hàng: tô xanh cả ô
const POS_CELL = "!bg-[#83C75D] !text-slate-950 !font-normal";
// Hai cột Tổng vốn hàng / Hoàn vốn: nền vàng (như sheet) để dễ so với nhau
const YELLOW_CELL = "!bg-[#FACE9C]";
// Cột Profit (SKU Testing): nền xanh khi ≥ 0 như ô Profit các bảng khác (FBA theo ngày), âm thì NEG_CELL đỏ
const PROFIT_CELL = "!bg-[#83C75D] !text-slate-950";
// Ô Trạng thái tô như sheet: Phát triển xanh lá · Test vàng nhạt · Hủy đỏ
function statusCellClass(status: string | null) {
  const s = (status || "").normalize("NFC").trim().toLowerCase();
  if (s === WIN_STATUS) return POS_CELL;
  if (s === "test") return "!bg-[#FFF2CC] !text-slate-950";
  if (s === LOSS_STATUS) return "!bg-[#FF0000] !text-slate-950";
  return "";
}

const ym2 = (y: number, m: number) => `${y}-${String(m).padStart(2, "0")}`;

function monthNum(period: string) {
  return Number(period.slice(5, 7));
}
function monthLabel(period: string) {
  return `T${monthNum(period)}/${period.slice(0, 4)}`;
}
function statusKind(status: string | null) {
  const s = (status || "").normalize("NFC").trim().toLowerCase();
  return s === WIN_STATUS ? "win" : s === LOSS_STATUS ? "loss" : "test";
}
function signClass(v: number | null | undefined) {
  if (v == null || !Number.isFinite(v) || Math.abs(v) < 0.005) return "";
  return v > 0 ? "" : "!text-red-600";
}

// Basecost = giá vốn lô × đã bán · ROI = Profit / Basecost · Hoàn vốn = Basecost + Profit (tiền vốn đã thu về)
function derive(s: KqkdSku) {
  const basecost = s.unit_cost != null ? s.unit_cost * s.quantity : 0;
  const hoanVon = basecost + s.profit;
  return {
    basecost,
    tacos: ratio(-s.ads_fee, s.revenue),
    roi: ratio(s.profit, basecost),
    hoanVon,
    hoanVonPct: ratio(hoanVon, s.von_hang),
    // Tồn = tồn kho mới nhất hệ thống đang tính (Inventory Ledger FBA + AWD). Chưa có dữ liệu tồn → null (để trống)
    ton: s.ton_kho ?? null,
    // Giá trị tồn = Tồn × giá vốn 1 sp (Tổng vốn hàng ÷ Số lượng đi hàng) — chưa có tồn / chưa đi hàng → null
    tonValue: s.ton_kho != null && s.unit_cost != null ? s.ton_kho * s.unit_cost : null,
  };
}

// Sắp xếp bảng SKU Testing: key = tên cột, hoặc "m|YYYY-MM|metric" cho cột theo tháng
type SortState = { key: string; dir: "asc" | "desc" } | null;
const TEXT_SORT_KEYS = new Set(["sku", "product_type", "niche", "status", "pic_idea", "listing_month", "eval_month", "eval_window"]);

function sortValue(s: KqkdSku, key: string): string | number | null {
  if (key.startsWith("m|")) {
    const [, month, mt] = key.split("|");
    return cellMetric(s.months[month], mt as Metric, s.unit_cost);
  }
  const d = derive(s);
  switch (key) {
    case "sku":
      return s.sku;
    case "product_type":
      return s.product_type || null;
    case "niche":
      return s.niche?.trim() || null;
    case "status":
      return s.status || null;
    case "pic_idea":
      return s.pic_idea?.trim() || null;
    case "listing_month":
      return s.listing_month;
    case "eval_window":
      return addMonths(s.listing_month, 3);
    case "eval_month":
      return s.eval_month;
    case "von_hang":
      return s.von_hang;
    case "revenue":
      return s.revenue;
    case "quantity":
      return s.quantity;
    case "basecost":
      return d.basecost;
    case "ads_fee":
      return s.ads_fee;
    case "tacos":
      return d.tacos;
    case "profit":
      return s.profit;
    case "roi":
      return d.roi;
    case "hoanVon":
      return d.hoanVon;
    case "hoanVonPct":
      return d.hoanVonPct;
    case "qty_di":
      return s.qty_di;
    case "ton":
      return d.ton;
    case "ton_value":
      return d.tonValue;
    default:
      return null;
  }
}

// Tiêu đề cột bấm được để sắp xếp: lần 1 giảm dần (chữ: A→Z), lần 2 đảo chiều, lần 3 bỏ sắp xếp
function SortTh({
  k,
  sort,
  onSort,
  className,
  align = "right",
  rowSpan,
  tip,
  children,
}: {
  k: string;
  rowSpan?: number;
  /** Chú thích cách tính, hiện khi chỉ chuột vào tiêu đề */
  tip?: string;
  sort: SortState;
  onSort: (k: string) => void;
  className: string;
  align?: "left" | "right";
  children: ReactNode;
}) {
  const active = sort?.key === k;
  const Icon = !active ? ArrowsDownUpIcon : sort.dir === "asc" ? ArrowUpIcon : ArrowDownIcon;
  return (
    <th rowSpan={rowSpan} className={className} data-kq-tip={tip} aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
      <button
        type="button"
        onClick={() => onSort(k)}
        title={tip ? undefined : "Bấm để sắp xếp"}
        className={`group/sort inline-flex w-full cursor-pointer select-none items-center gap-1 ${align === "right" ? "flex-row-reverse" : ""}`}
      >
        <span>{children}</span>
        <Icon
          size={11}
          weight="bold"
          className={`shrink-0 transition-all duration-150 ${active ? "text-blue-600" : "opacity-0 group-hover/sort:opacity-50"}`}
        />
      </button>
    </th>
  );
}

// ===== Chú thích cách tính khi chỉ chuột vào tiêu đề cột =====
// Tiêu đề nào có data-kq-tip thì hiện hộp chú thích ngay dưới (vẽ ra body để không bị khung cuộn của bảng cắt mất).
const TIP = {
  stt: "Số thứ tự dòng trong bảng",
  product_type: "Phôi của SKU — cột Product Type trong Bảng mã",
  sku: "Mã SKU trong Bảng mã, có Tháng listing thuộc năm đang xem",
  niche: "Ngách của SKU — cột Ngách trong Bảng mã",
  status: "Trạng thái trong Bảng mã. Phát triển = WIN · Hủy = không đạt · còn lại = Đang test. Sửa ở đây ghi thẳng vào Bảng mã",
  pic_idea: "Người lên idea — cột PIC Idea trong Bảng mã",
  listing_month: "Tháng listing trong Bảng mã",
  eval_month: "Tháng đánh giá trong Bảng mã, chọn trong khoảng Tháng listing + 3 đến + 4",
  eval_window: "Tháng listing + 3 → Tháng listing + 4. Đỏ = đến hạn / quá hạn chưa đánh giá · xanh = đã đánh giá · hồng = chưa đến hạn",
  von_hang: "Tổng tiền hàng (total basecost) mọi lô đi hàng FBA của SKU",
  revenue: "Cộng Revenue các tháng trong năm: tháng đã chốt lấy SKU Monthly, tháng chưa chốt tạm tính từ dữ liệu ngày",
  quantity: "Cộng số lượng bán các tháng trong năm (cùng nguồn với Revenue)",
  basecost: "Giá vốn 1 sp × Quantity, với giá vốn 1 sp = Tổng vốn hàng ÷ Số lượng đi hàng",
  ads_fee: "Cộng chi phí quảng cáo các tháng trong năm (số âm)",
  tacos: "−Ads Fee ÷ Revenue",
  profit: "Cộng Profit các tháng trong năm (cùng nguồn với Revenue)",
  roi: "Profit ÷ Basecost",
  qty_di: "Số Amazon thực nhận của mọi lô đi hàng (lô chưa Closed tạm lấy số đi)",
  ton: "Tồn kho mới nhất hệ thống đang tính (Inventory Ledger FBA + AWD)",
  ton_value: "Tồn × giá vốn 1 sp, với giá vốn 1 sp = Tổng vốn hàng ÷ Số lượng đi hàng",
  m_revenue: "Revenue của tháng",
  m_quantity: "Số lượng bán của tháng",
  m_ads_fee: "Chi phí quảng cáo của tháng (số âm)",
  m_tacos: "−Ads Fee ÷ Revenue của tháng",
  m_profit: "Profit của tháng",
  m_roi: "Profit ÷ (giá vốn 1 sp × số lượng bán) của tháng",
  // Tổng quan tháng — bảng Theo tháng
  ov_month: "Tháng trong năm. Bấm một tháng để mở ra theo phôi / người",
  ov_rd: "SKU có Tháng listing rơi vào tháng này",
  ov_rd_name: "Phôi (hoặc người) của các SKU listing trong tháng",
  ov_rd_n: "Số SKU listing trong tháng",
  ov_rd_von: "Cộng Tổng vốn hàng của các SKU listing trong tháng",
  ov_rd_hoan: "(Basecost + Profit) ÷ Vốn test — phần vốn đã thu về",
  ov_eval: "SKU có Tháng đánh giá rơi vào tháng này (gồm cả SKU listing năm trước)",
  ov_eval_name: "Phôi (hoặc người) của các SKU đánh giá trong tháng",
  ov_eval_n: "Số SKU có Tháng đánh giá là tháng này. Dòng Tổng chỉ cộng các tháng đã đến hạn",
  ov_eval_target: `${Math.round(WIN_TARGET_RATE * 100)}% × Số SKU đánh giá`,
  ov_eval_win: "Số SKU WIN team điền theo tháng đánh giá + phôi. Tháng đã qua mà chưa điền thì tự đếm SKU trạng thái Phát triển",
  ov_eval_rate: "WIN thực tế ÷ Số SKU đã có kết quả (phôi chưa điền không tính vào mẫu số)",
  // PIC IDEA
  pp_name: "PIC Idea trong Bảng mã (gộp tên viết có dấu / không dấu). Bấm để mở theo phôi",
  pp_rank: "Rank nhân sự R&D (Intern / Fresher / Junior / Senior). Bấm vào tiêu đề Rank để cấu hình mức KPI",
  pp_n: "Số SKU listing trong năm của người này",
  pp_due: "Số SKU có Tháng đánh giá đã qua (trước tháng hiện tại)",
  pp_win: "Số SKU trạng thái Phát triển",
  pp_test: "Số SKU chưa Phát triển cũng chưa Hủy",
  pp_loss: "Số SKU trạng thái Hủy",
  pp_rate: "SKU WIN đã đánh giá ÷ SKU đã đánh giá (chỉ tính SKU có Tháng đánh giá đã qua)",
  pp_von: "Cộng Tổng vốn hàng các SKU",
  pp_revenue: "Cộng Revenue các SKU trong năm",
  pp_ads: "Cộng chi phí quảng cáo các SKU (số âm)",
  pp_profit: "Cộng Profit các SKU trong năm",
  pp_stock_win: "Giá trị tồn của SKU đã WIN (Phát triển) — vốn đang sinh lời",
  pp_stock_test: "Giá trị tồn của SKU đang test — vốn đang chờ kết quả",
  pp_stock_loss: "Giá trị tồn của SKU đã Hủy — vốn chìm, cần xả hàng hoặc thanh lý",
  pp_stock: "Cộng Giá trị tồn các SKU (Tồn × giá vốn 1 sp = Tổng vốn hàng ÷ Số lượng đi hàng). Bấm ＋ để tách theo WIN / đang test / Hủy",
  pp_hoan: "(Basecost + Profit) ÷ Vốn test — phần vốn đã thu về",
  st_name: "Team / Store / R&D (PIC Idea) / Phôi / Ngách của SKU. Bấm dòng để xem các SKU ở SKU Testing",
  st_n: "Số SKU có Tháng listing trong khoảng thời gian đã chọn",
} as const;

function HeaderTips() {
  const [tip, setTip] = useState<{ text: string; rect: DOMRect } | null>(null);
  useEffect(() => {
    let cur: Element | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const over = (e: MouseEvent) => {
      const el = (e.target as Element | null)?.closest?.("[data-kq-tip]") ?? null;
      if (el === cur) return;
      cur = el;
      clearTimeout(timer);
      if (!el) return setTip(null);
      const text = el.getAttribute("data-kq-tip") || "";
      timer = setTimeout(() => setTip(text ? { text, rect: el.getBoundingClientRect() } : null), 250);
    };
    const hide = () => {
      cur = null;
      clearTimeout(timer);
      setTip(null);
    };
    document.addEventListener("mouseover", over);
    document.addEventListener("scroll", hide, true);
    document.addEventListener("mousedown", hide, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("mouseover", over);
      document.removeEventListener("scroll", hide, true);
      document.removeEventListener("mousedown", hide, true);
    };
  }, []);
  if (!tip || typeof document === "undefined") return null;
  const W = 260;
  const left = Math.max(8, Math.min(tip.rect.left + tip.rect.width / 2 - W / 2, window.innerWidth - W - 8));
  return createPortal(
    <div
      role="tooltip"
      style={{ left, top: tip.rect.bottom + 6, width: W }}
      className="pointer-events-none fixed z-[1000] rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11.5px] font-medium leading-snug text-white shadow-lg animate-in fade-in duration-100"
    >
      {tip.text}
    </div>,
    document.body
  );
}

// ===== Lọc kiểu Excel trên tiêu đề cột (bảng SKU Testing) =====
// Bấm tên cột → hộp lọc: sắp xếp, tìm, tích chọn từng giá trị đang có trong cột (kèm số dòng).
// Danh sách giá trị của 1 cột tính trên các dòng đã qua bộ lọc của CÁC CỘT KHÁC (giống Excel).
// Bộ lọc lưu tập giá trị được chọn theo đúng chữ hiển thị trong ô; không có key = không lọc cột đó.
type ColFilters = Record<string, Set<string>>;
const BLANK = "(Trống)";
const USD_KEYS = new Set(["von_hang", "revenue", "basecost", "ads_fee", "profit", "hoanVon", "ton_value"]);
const INT_KEYS = new Set(["quantity", "qty_di", "ton"]);
const PCT_KEYS = new Set(["tacos", "roi", "hoanVonPct"]);

function filterLabel(s: KqkdSku, key: string, year: number): string {
  switch (key) {
    case "listing_month":
      return monthLabel(s.listing_month);
    case "eval_month":
      return s.eval_month ? monthLabel(s.eval_month) : BLANK;
    case "eval_window": {
      const w = evalWindow(s.listing_month);
      const y = w.from.slice(0, 4);
      return y !== String(year) ? `${w.label} (${y})` : w.label;
    }
  }
  const v = sortValue(s, key);
  if (v == null || v === "") return BLANK;
  if (typeof v === "string") return v.trim() || BLANK;
  const out = USD_KEYS.has(key) ? fmtUsd(v) : INT_KEYS.has(key) ? fmtInt(v) : PCT_KEYS.has(key) ? fmtPct(v) : String(v);
  return out || BLANK;
}

function passesColFilters(s: KqkdSku, filters: ColFilters, year: number, except?: string) {
  for (const k in filters) {
    if (k !== except && !filters[k].has(filterLabel(s, k, year))) return false;
  }
  return true;
}

type FilterOption = { label: string; count: number };
type FilterOpen = { key: string; title: string; rect: DOMRect };

// Tiêu đề cột: bấm mở hộp lọc; mũi tên = đang sắp xếp, phễu xanh đặc = đang lọc
function FilterTh({
  k,
  sort,
  filters,
  onOpen,
  className,
  align = "right",
  tip,
  children,
}: {
  k: string;
  sort: SortState;
  filters: ColFilters;
  /** Chú thích cách tính, hiện khi chỉ chuột vào tiêu đề */
  tip?: string;
  onOpen: (k: string, th: HTMLElement) => void;
  className: string;
  align?: "left" | "right";
  children: ReactNode;
}) {
  const dir = sort?.key === k ? sort.dir : null;
  const filtered = k in filters;
  return (
    <th className={className} data-kq-tip={tip} aria-sort={dir ? (dir === "asc" ? "ascending" : "descending") : "none"}>
      <button
        type="button"
        onClick={(e) => onOpen(k, e.currentTarget.closest("th") as HTMLElement)}
        title={tip ? undefined : "Bấm để lọc / sắp xếp"}
        className={`group/f inline-flex w-full cursor-pointer select-none items-center gap-1 ${align === "right" ? "flex-row-reverse" : ""}`}
      >
        <span>{children}</span>
        {dir && (dir === "asc" ? <ArrowUpIcon size={11} weight="bold" className="shrink-0 text-blue-800" /> : <ArrowDownIcon size={11} weight="bold" className="shrink-0 text-blue-800" />)}
        {filtered && (
          <FunnelSimpleIcon
            size={11}
            weight="fill"
            className="shrink-0 text-blue-800"
          />
        )}
      </button>
    </th>
  );
}

function ColumnFilterPopover({
  open,
  options,
  selected,
  sortDir,
  textSort,
  onSort,
  onApply,
  onClose,
}: {
  open: FilterOpen;
  options: FilterOption[];
  selected: Set<string> | undefined;
  sortDir: "asc" | "desc" | null;
  textSort: boolean;
  onSort: (dir: "asc" | "desc") => void;
  onApply: (next: Set<string> | null) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [draft, setDraft] = useState<Set<string>>(
    () => new Set(options.filter((o) => !selected || selected.has(o.label)).map((o) => o.label))
  );
  const ref = useRef<HTMLDivElement>(null);

  // Đóng khi bấm ra ngoài, Esc, cuộn trang/bảng hoặc đổi cỡ cửa sổ (hộp đặt theo vị trí tiêu đề lúc mở)
  useEffect(() => {
    const inside = (t: EventTarget | null) => !!ref.current && t instanceof Node && ref.current.contains(t);
    const onDown = (e: MouseEvent) => {
      if (!inside(e.target)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onScroll = (e: Event) => {
      if (!inside(e.target)) onClose();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onClose);
    };
  }, [onClose]);

  const term = q.trim().toLowerCase();
  const visible = term ? options.filter((o) => o.label.toLowerCase().includes(term)) : options;
  const checkedVisible = visible.filter((o) => draft.has(o.label)).length;

  const setMany = (labels: string[], on: boolean) =>
    setDraft((prev) => {
      const next = new Set(prev);
      for (const l of labels) {
        if (on) next.add(l);
        else next.delete(l);
      }
      return next;
    });
  const toggle = (label: string) => setMany([label], !draft.has(label));

  // Đang tìm: chỉ giữ các giá trị khớp từ khoá và được tích (như Excel). Tích đủ mọi giá trị = bỏ lọc cột.
  const apply = () => {
    const next = term ? new Set(visible.filter((o) => draft.has(o.label)).map((o) => o.label)) : draft;
    onApply(options.every((o) => next.has(o.label)) ? null : next);
  };
  const canApply = (term ? checkedVisible : draft.size) > 0;

  const W = 290;
  const left = Math.max(8, Math.min(open.rect.left, window.innerWidth - W - 8));
  const top = Math.min(open.rect.bottom + 4, window.innerHeight - 200);

  const sortBtn = (dir: "asc" | "desc", label: string) => (
    <button
      type="button"
      onClick={() => onSort(dir)}
      className={`flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] hover:bg-slate-100 ${sortDir === dir ? "font-semibold text-blue-700" : "text-slate-800"}`}
    >
      {dir === "asc" ? <ArrowUpIcon size={13} weight="bold" /> : <ArrowDownIcon size={13} weight="bold" />}
      {label}
      {sortDir === dir && <CheckIcon size={13} weight="bold" className="ml-auto" />}
    </button>
  );

  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label={`Lọc cột ${open.title}`}
      style={{ left, top, width: W }}
      className="animate-in fade-in zoom-in-95 fixed z-[200] flex max-h-[min(560px,calc(100vh-24px))] flex-col rounded-xl border border-slate-200 bg-white p-2 font-sans shadow-xl duration-100"
    >
      <div className="px-2.5 pb-1 pt-0.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">{open.title}</div>
      {sortBtn("asc", textSort ? "Sắp xếp A → Z" : "Sắp xếp nhỏ → lớn")}
      {sortBtn("desc", textSort ? "Sắp xếp Z → A" : "Sắp xếp lớn → nhỏ")}
      <div className="my-1.5 h-px bg-slate-200" />
      {selected && (
        <button
          type="button"
          onClick={() => onApply(null)}
          className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] text-slate-800 hover:bg-slate-100"
        >
          <XIcon size={13} weight="bold" className="text-rose-600" />
          Xoá bộ lọc cột này
        </button>
      )}
      <div className="px-2.5 pb-1 pt-1 text-[13px] font-semibold text-slate-800">Lọc theo giá trị</div>
      <div className="flex items-center justify-between px-2.5 pb-1.5 text-xs">
        <span>
          <button type="button" onClick={() => setMany(visible.map((o) => o.label), true)} className="cursor-pointer text-blue-700 underline-offset-2 hover:underline">
            Chọn tất cả {visible.length}
          </button>
          <span className="text-slate-400"> - </span>
          <button type="button" onClick={() => setMany(visible.map((o) => o.label), false)} className="cursor-pointer text-blue-700 underline-offset-2 hover:underline">
            Xóa
          </button>
        </span>
        <span className="text-slate-500">Đang hiển thị {visible.length}</span>
      </div>
      <div className="relative mx-1 mb-1.5">
        <MagnifyingGlassIcon size={14} className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-slate-400" />
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && canApply) apply();
          }}
          placeholder="Tìm giá trị..."
          className="h-8 w-full rounded-lg border border-slate-300 bg-white pl-2.5 pr-7 text-xs text-slate-800 outline-hidden focus:border-blue-500"
        />
      </div>
      <div className="mx-1 min-h-0 flex-1 overflow-y-auto rounded-lg border border-slate-200 py-1 scrollbar-thin" style={{ maxHeight: 260 }}>
        {visible.length === 0 && <div className="px-3 py-3 text-center text-xs text-slate-400">Không có giá trị khớp</div>}
        {visible.map((o) => {
          const on = draft.has(o.label);
          return (
            <label key={o.label} className="flex cursor-pointer items-center gap-2 px-2.5 py-1 text-[13px] text-slate-800 hover:bg-slate-50">
              <input type="checkbox" checked={on} onChange={() => toggle(o.label)} className="h-3.5 w-3.5 cursor-pointer accent-emerald-700" />
              <span className={`min-w-0 flex-1 truncate ${o.label === BLANK ? "italic text-slate-500" : ""}`} title={o.label}>
                {o.label}
              </span>
              <span className="shrink-0 text-[11px] tabular-nums text-slate-400">{o.count}</span>
            </label>
          );
        })}
      </div>
      <div className="mt-2 flex justify-end gap-2 px-1">
        <button type="button" onClick={onClose} className="h-8 cursor-pointer rounded-lg border border-slate-300 px-4 text-xs font-semibold text-emerald-800 hover:bg-slate-50">
          Hủy
        </button>
        <button
          type="button"
          disabled={!canApply}
          onClick={apply}
          className="h-8 cursor-pointer rounded-lg bg-emerald-800 px-5 text-xs font-bold text-white hover:bg-emerald-900 disabled:cursor-not-allowed disabled:opacity-40"
        >
          OK
        </button>
      </div>
    </div>,
    document.body
  );
}

function cellMetric(c: MonthCell | undefined, metric: Metric, unitCost: number | null): number | null {
  if (!c) return null;
  switch (metric) {
    case "revenue":
      return c.revenue;
    case "quantity":
      return c.quantity;
    case "ads_fee":
      return c.ads_fee;
    case "profit":
      return c.profit;
    case "tacos":
      return ratio(-c.ads_fee, c.revenue);
    case "roi":
      return unitCost ? ratio(c.profit, c.quantity * unitCost) : null;
  }
}
function fmtMetric(v: number | null, metric: Metric) {
  if (v == null) return "";
  if (metric === "quantity") return fmtInt(v);
  if (metric === "tacos" || metric === "roi") return fmtPct(v);
  return fmtUsd(v);
}

// Ô "SKU WIN thực tế" (team điền): lưu khi rời ô / Enter; trống = chưa điền. Placeholder = số SKU "Phát triển" trong Bảng mã.
function WinInput({
  value,
  max,
  suggest,
  disabled,
  saving,
  onCommit,
}: {
  value: number | null;
  max: number;
  suggest: number;
  disabled: boolean;
  saving: boolean;
  onCommit: (v: number | null) => void;
}) {
  const [draft, setDraft] = useState(value == null ? "" : String(value));
  const reset = () => setDraft(value == null ? "" : String(value));
  const commit = () => {
    const t = draft.trim();
    const next = t === "" ? null : Number.parseInt(t, 10);
    if (next != null && (!Number.isFinite(next) || next < 0 || next > max)) return reset();
    if (next !== value) onCommit(next);
  };
  return (
    <input
      type="number"
      inputMode="numeric"
      min={0}
      max={max}
      step={1}
      value={draft}
      placeholder={disabled ? "" : String(suggest)}
      disabled={disabled || saving}
      aria-label="SKU WIN thực tế"
      title={disabled ? undefined : `Tối đa ${max}. Gợi ý ${suggest} = số SKU trạng thái Phát triển`}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") {
          reset();
          (e.target as HTMLInputElement).blur();
        }
      }}
      className={`w-14 rounded-md border border-slate-300 bg-white px-1.5 py-0.5 text-right font-mono text-xs outline-hidden placeholder:italic placeholder:text-slate-400 focus:border-sky-500 focus:bg-white focus:ring-1 focus:ring-sky-200 transition-all duration-150 disabled:cursor-not-allowed disabled:border-transparent disabled:bg-transparent ${
        saving ? "opacity-60 animate-pulse" : ""
      }`}
    />
  );
}

const C_TARGET = "#bfdbfe";
const C_WIN = "#2563eb";
const C_GOOD = "#16a34a";
const C_TEST = "#f59e0b";

// Kết quả SKU WIN theo tháng đánh giá: cột Mục tiêu cạnh cột WIN thực tế (một trục = số SKU), % WIN ghi trên cột.
function WinChart({
  items,
}: {
  items: {
    month: number;
    target: number | null;
    win: number | null;
    rate: number | null;
    note?: string;
    tip: string;
    n?: number;
    doneN?: number;
  }[];
}) {
  const max = Math.max(1, ...items.map((i) => Math.max(i.target ?? 0, i.win ?? 0)));
  const h = (v: number) => `${(v / max) * 100}%`;
  return (
    <figure className="min-w-0 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-2xs transition-all duration-200 hover:shadow-xs">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-[13px] font-bold text-slate-800">SKU WIN theo tháng</span>
        <span className="flex items-center gap-3 text-[11px] text-slate-500">
          <span className="flex items-center gap-1">
            <i className="inline-block h-2.5 w-2.5 rounded-sm transition-transform duration-200 hover:scale-125" style={{ background: C_TARGET }} /> Mục tiêu
          </span>
          <span className="flex items-center gap-1">
            <i className="inline-block h-2.5 w-2.5 rounded-sm transition-transform duration-200 hover:scale-125" style={{ background: C_WIN }} /> WIN thực tế
          </span>
        </span>
      </figcaption>
      <div className="relative mt-6 h-28 border-b border-slate-200">
        <div aria-hidden className="absolute inset-0 flex flex-col justify-between">
          <div className="border-t border-dashed border-slate-100" />
          <div className="border-t border-dashed border-slate-100" />
          <div />
        </div>
        <div className="absolute inset-0 flex">
          {items.map((it) => (
            <div key={it.month} aria-label={it.tip} className="group/bar relative flex h-full flex-1 items-end justify-center gap-[3px] rounded-t-sm transition-colors duration-150 hover:bg-slate-100/70">
              {/* Hộp số liệu khi rê chuột: số SKU đánh giá, mục tiêu, WIN thực tế */}
              <div
                className={`pointer-events-none absolute bottom-full z-30 mb-2 w-max min-w-[168px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11.5px] opacity-0 shadow-lg transition-all duration-150 translate-y-1 group-hover/bar:translate-y-0 group-hover/bar:opacity-100 ${
                  it.month <= 2 ? "left-0" : it.month >= 11 ? "right-0" : "left-1/2 -translate-x-1/2"
                }`}
              >
                <div className="mb-1 font-bold text-slate-800">Tháng {it.month}</div>
                {it.n ? (
                  <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5">
                    <dt className="text-slate-500">SKU đánh giá</dt>
                    <dd className="text-right font-mono font-semibold tabular-nums text-slate-900">{it.n}</dd>
                    {it.target != null && (
                      <>
                        <dt className="flex items-center gap-1.5 text-slate-500">
                          <i className="inline-block h-2 w-2 rounded-sm" style={{ background: C_TARGET }} />
                          Mục tiêu
                        </dt>
                        <dd className="text-right font-mono font-semibold tabular-nums text-slate-900">{fmtTarget(it.target)} SKU</dd>
                        <dt className="flex items-center gap-1.5 text-slate-500">
                          <i className="inline-block h-2 w-2 rounded-sm" style={{ background: C_WIN }} />
                          WIN thực tế
                        </dt>
                        <dd className="text-right font-mono font-semibold tabular-nums text-slate-900">
                          {it.win != null ? `${it.win}/${it.doneN ?? it.n} SKU` : <span className="font-sans font-normal text-amber-700">chưa điền</span>}
                        </dd>
                      </>
                    )}
                    {it.rate != null && (
                      <>
                        <dt className="text-slate-500">Tỉ lệ WIN</dt>
                        <dd className={`text-right font-mono font-bold tabular-nums ${it.rate >= WIN_TARGET_RATE ? "text-emerald-700" : "text-slate-900"}`}>{fmtPct(it.rate)}</dd>
                      </>
                    )}
                    {it.note && <dd className="col-span-2 text-slate-400">{it.note}</dd>}
                    {it.doneN != null && it.doneN < it.n && it.win != null && (
                      <dd className="col-span-2 text-amber-700">{it.n - it.doneN} SKU chưa điền</dd>
                    )}
                  </dl>
                ) : (
                  <div className="text-slate-400">Không có SKU đánh giá</div>
                )}
              </div>
              {(it.rate != null || it.note) && (
                <span
                  className={`absolute left-1/2 -translate-x-1/2 whitespace-nowrap text-[10.5px] transition-transform duration-200 group-hover/bar:scale-105 ${it.rate != null ? "font-semibold text-slate-800" : "text-slate-400"}`}
                  style={{ bottom: `calc(${h(Math.max(it.target ?? 0, it.win ?? 0))} + 4px)` }}
                >
                  {it.rate != null ? fmtPct(it.rate) : it.note}
                </span>
              )}
              {it.target != null && (
                <div
                  className="w-[40%] max-w-7 rounded-t-[3px] transition-[height] duration-500 ease-out group-hover/bar:brightness-95"
                  style={{ height: h(it.target), background: C_TARGET }}
                />
              )}
              {it.target != null && (
                <div
                  className="w-[40%] max-w-7 rounded-t-[3px] transition-[height] duration-500 ease-out group-hover/bar:brightness-110"
                  style={{ height: it.win ? h(it.win) : "0", background: C_WIN }}
                />
              )}
            </div>
          ))}
        </div>
      </div>
      <div className="flex pt-1">
        {items.map((it) => (
          <span key={it.month} className="flex-1 text-center text-[11px] text-slate-500 font-medium transition-colors duration-150 hover:text-slate-900">
            T{it.month}
          </span>
        ))}
      </div>
    </figure>
  );
}

// Trạng thái SKU (Bảng mã): WIN = Phát triển · Đang test · Hủy
type StatusPartItem = { key: "win" | "test" | "loss"; label: string; n: number; color: string };

function StatusDonut({
  parts,
  onSelect,
}: {
  parts: StatusPartItem[];
  onSelect?: (key: "win" | "test" | "loss", label: string) => void;
}) {
  const total = parts.reduce((a, p) => a + p.n, 0);
  const R = 42;
  const C = 2 * Math.PI * R;
  const segs = parts.map((p, i) => {
    const len = total ? (p.n / total) * C : 0;
    const offset = parts.slice(0, i).reduce((a, q) => a + (total ? (q.n / total) * C : 0), 0);
    return { ...p, len, offset };
  });
  return (
    <figure className="min-w-0 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-2xs transition-all duration-200 hover:shadow-xs">
      <figcaption className="text-[13px] font-bold text-slate-800">Trạng thái SKU ({total})</figcaption>
      <div className="mt-2 flex items-center gap-6">
        <svg viewBox="0 0 110 110" className="h-28 w-28 shrink-0 -rotate-90" role="img" aria-label="Trạng thái SKU">
          <circle cx={55} cy={55} r={R} fill="none" stroke="#f1f5f9" strokeWidth={16} />
          {segs.map((p) => (
            <circle
              key={p.label}
              cx={55}
              cy={55}
              r={R}
              fill="none"
              stroke={p.color}
              strokeWidth={16}
              strokeDasharray={`${Math.max(0, p.len - 1.5)} ${C}`}
              strokeDashoffset={-p.offset}
              onClick={() => {
                if (p.n > 0) onSelect?.(p.key, p.label);
              }}
              className={`transition-all duration-500 ease-out ${p.n > 0 ? "cursor-pointer hover:opacity-80" : ""}`}
            >
              <title>{`${p.label}: ${p.n} SKU${p.n > 0 ? " (Bấm để xem ở SKU Testing)" : ""}`}</title>
            </circle>
          ))}
          <text x={55} y={52} textAnchor="middle" transform="rotate(90 55 55)" fontSize={20} fontWeight={700} fill="#0f172a">
            {total}
          </text>
          <text x={55} y={68} textAnchor="middle" transform="rotate(90 55 55)" fontSize={10} fill="#64748b">
            SKU
          </text>
        </svg>
        <ul className="space-y-2.5 text-[13px]">
          {parts.map((p) => (
            <li
              key={p.label}
              onClick={() => {
                if (p.n > 0) onSelect?.(p.key, p.label);
              }}
              className={`group/item flex items-center gap-2 transition-transform duration-150 select-none ${p.n > 0 ? "cursor-pointer hover:translate-x-0.5" : "opacity-60"}`}
              title={p.n > 0 ? `Bấm để lọc các SKU ${p.label} ở SKU Testing` : undefined}
            >
              <i className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full transition-transform duration-150 ${p.n > 0 ? "group-hover/item:scale-125" : ""}`} style={{ background: p.color }} />
              <span className={`w-20 font-medium ${p.n > 0 ? "text-slate-700 group-hover/item:text-slate-900 group-hover/item:underline" : "text-slate-400"}`}>{p.label}</span>
              <span className="w-8 text-right font-mono font-semibold tabular-nums text-slate-900">{p.n}</span>
              <span className="w-14 text-right font-mono tabular-nums text-slate-500">{fmtPct(ratio(p.n, total))}</span>
            </li>
          ))}
        </ul>
      </div>
    </figure>
  );
}

// Lưới kẻ mảnh mọi ô; vạch dọc đậm hơn (SEP) ở đầu mỗi nhóm cột.
// Màu chữ trên td/th phải dùng "!" vì CSS chung của Accounting đặt màu cho table td/th.
const TH_BASE = "border border-slate-300 px-3 py-2.5 text-[13.5px] font-bold whitespace-nowrap";
const TH = `${TH_BASE} bg-slate-100 !text-slate-900`;
const TD = "border border-slate-100 px-2 py-1 text-right font-mono tabular-nums whitespace-nowrap";
const TDL = "border border-slate-100 px-2 py-1 text-left whitespace-nowrap";
const SEP = "kq-sep border-l-2 border-l-slate-200";

// % hoàn vốn: chỉ số; âm = đỏ
function PctBar({ v }: { v: number | null }) {
  if (v == null || !Number.isFinite(v)) return null;
  return <span className={v < 0 ? "text-red-600" : ""}>{fmtPct(v)}</span>;
}

// Bảng SKU Testing: số 0 / trống in nhạt để số thật nổi lên; Profit xanh khi lãi, đỏ khi lỗ
function zc(v: number | null | undefined) {
  return v == null || !Number.isFinite(v) || Math.abs(v) < 0.005 ? "!text-slate-300" : "";
}
function profitCls(v: number | null | undefined) {
  if (v == null || !Number.isFinite(v) || Math.abs(v) < 0.005) return "!text-slate-300";
  return v > 0 ? "!text-emerald-700" : "!text-red-600";
}

// % hoàn vốn dạng thanh: đầy = đã thu đủ vốn hàng
function HoanVonBar({ v }: { v: number | null }) {
  if (v == null || !Number.isFinite(v)) return null;
  const w = Math.max(0, Math.min(1, v)) * 100;
  const color = v < 0 ? "bg-red-500" : v >= 1 ? "bg-emerald-500" : v >= 0.5 ? "bg-blue-500" : "bg-amber-500";
  return (
    <span className="flex items-center justify-end gap-2">
      <span className={v < 0 ? "text-red-600" : v >= 1 ? "font-semibold text-emerald-700" : ""}>{fmtPct(v)}</span>
      <span className="h-1.5 w-12 shrink-0 overflow-hidden rounded-full bg-slate-200">
        <span className={`block h-full rounded-full ${color}`} style={{ width: `${w}%` }} />
      </span>
    </span>
  );
}

// Ảnh SKU: lia chuột hoặc bấm để xem ảnh to (fixed, không bị khung cuộn của bảng cắt)
function ThumbZoom({ url }: { url: string | null }) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [pinned, setPinned] = useState(false);
  const thumb = getOptimizedThumbnailUrl(url, 64);
  const big = getOptimizedThumbnailUrl(url, 320);
  // Ảnh đang hiện: cuộn bảng hoặc bấm chỗ khác thì đóng
  useEffect(() => {
    if (!pos) return;
    const close = () => {
      setPinned(false);
      setPos(null);
    };
    window.addEventListener("scroll", close, true);
    window.addEventListener("mousedown", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("mousedown", close);
    };
  }, [pos]);
  if (!thumb) return <span className="h-7 w-7 shrink-0 rounded border border-dashed border-slate-200" />;
  const show = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const size = 240;
    const y = Math.max(8, Math.min(window.innerHeight - size - 8, r.top + r.height / 2 - size / 2));
    setPos({ x: r.right + 8, y });
  };
  return (
    <>
      <img
        src={thumb}
        alt=""
        loading="lazy"
        onMouseEnter={(e) => show(e.currentTarget)}
        onMouseLeave={() => !pinned && setPos(null)}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          if (pinned) {
            setPinned(false);
            setPos(null);
          } else {
            setPinned(true);
            show(e.currentTarget);
          }
        }}
        className="h-7 w-7 shrink-0 cursor-zoom-in rounded border border-slate-200 object-cover transition-transform duration-150 hover:scale-110"
      />
      {/* Portal ra body: ô SKU sticky (z-10) và dòng có animation transform tạo stacking context riêng,
          để popup bên trong sẽ bị ô khác đè / lệch vị trí */}
      {pos &&
        createPortal(
          <span
            className="animate-in fade-in zoom-in-95 duration-150 pointer-events-none fixed z-[1000] block h-60 w-60 overflow-hidden rounded-lg border border-slate-200 bg-white p-1 shadow-xl"
            style={{ left: Math.min(pos.x, window.innerWidth - 248), top: pos.y }}
          >
            <img src={big || thumb} alt="" className="h-full w-full rounded object-contain" />
          </span>,
          document.body
        )}
    </>
  );
}

// Tỉ lệ WIN so với mục tiêu: nhãn màu
// Nội dung ô trượt mở/đóng mượt (bảng không animate được chiều cao dòng, nên animate nội dung trong ô)
function Slide({ open, className = "", children }: { open: boolean; className?: string; children?: ReactNode }) {
  return (
    <div
      className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none ${
        open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
      }`}
    >
      <div className="min-h-0 overflow-hidden">
        <div className={`px-3 py-2.5 ${className}`}>{children}</div>
      </div>
    </div>
  );
}

// total: dòng Tổng (nền xanh) — đậm như các ô cùng dòng và xanh đậm hơn để không chìm vào nền
// (font-[900] vì CSS chung của Accounting ép .font-black về 600)
function RatePill({ v, total = false }: { v: number | null; total?: boolean }) {
  if (v == null || !Number.isFinite(v)) return null;
  const ok = v >= WIN_TARGET_RATE;
  return (
    <span
      title={ok ? "Đạt mục tiêu" : "Chưa đạt mục tiêu"}
      className={`tabular-nums ${total ? "font-[900]" : "font-bold"} ${ok ? (total ? "text-emerald-900" : "text-emerald-700") : "text-rose-600"}`}
    >
      {fmtPct(v)}
    </span>
  );
}

// ===== SKU Testing: sửa Trạng thái / Tháng đánh giá ngay trên bảng → ghi thẳng vào Bảng mã =====
// (PATCH /api/accounting/inventory/sku-master, có kiểm quyền + lịch sử). Đồng bộ Google Sheet không kéo ngược kết quả
// đã chốt về Test / trống (lib/accounting/inventory-sheet-sync.ts) — ưu tiên người điền trước.
function StatusSelect({ value, disabled, onChange }: { value: string | null; disabled: boolean; onChange: (v: string) => void }) {
  const norm = (v: string | null) => (v || "").normalize("NFC").trim().toLowerCase();
  const known = SKU_EVAL_STATUSES.find((o) => norm(o) === norm(value));
  return (
    <select
      aria-label="Trạng thái đánh giá"
      title="Đổi trạng thái — lưu luôn vào Bảng mã"
      value={known ?? value ?? ""}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      className="-mx-1 w-[calc(100%+8px)] cursor-pointer rounded bg-transparent px-1 py-0.5 text-[12px] text-slate-950 outline-hidden transition-colors hover:bg-white/60 focus-visible:ring-2 focus-visible:ring-blue-400 disabled:cursor-wait disabled:opacity-50"
    >
      {!known && <option value={value ?? ""}>{value || "(trống)"}</option>}
      {SKU_EVAL_STATUSES.map((o) => (
        <option key={o} value={o}>
          {o}
        </option>
      ))}
    </select>
  );
}

// Chọn tháng bằng lịch: lưới 12 tháng + đổi năm. Các tháng trong thời gian đánh giá (tháng thứ 3–4) tô vàng để dễ chọn.
function EvalMonthPicker({
  value,
  windowFrom,
  windowTo,
  required = false,
  disabled,
  onChange,
}: {
  value: string | null;
  windowFrom: string;
  windowTo: string;
  /** SKU đã chốt Phát triển / Hủy: bắt buộc có tháng đánh giá → không cho xoá */
  required?: boolean;
  disabled: boolean;
  onChange: (v: string | null) => void;
}) {
  // top: vị trí đã chốt; anchorTop / anchorBottom: mép trên / dưới của ô để lật hộp lên trên khi bên dưới không đủ chỗ
  const [pos, setPos] = useState<{ top: number; left: number; anchorTop: number; anchorBottom: number } | null>(null);
  const [viewYear, setViewYear] = useState(() => Number((value || windowFrom).slice(0, 4)));
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!pos) return;
    const inside = (t: EventTarget | null) =>
      t instanceof Node && (!!popRef.current?.contains(t) || !!btnRef.current?.contains(t));
    const onDown = (e: MouseEvent) => !inside(e.target) && setPos(null);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setPos(null);
    const onScroll = (e: Event) => !inside(e.target) && setPos(null);
    const onResize = () => setPos(null);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [pos]);

  const openPicker = () => {
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    const width = 300;
    setViewYear(Number((value || windowFrom).slice(0, 4)));
    setPos({ top: r.bottom + 4, left: Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8)), anchorTop: r.top, anchorBottom: r.bottom });
  };
  // Đo hộp sau khi hiện: tràn đáy màn hình (dòng cuối bảng) → mở lên phía trên ô
  useLayoutEffect(() => {
    const el = popRef.current;
    if (!pos || !el) return;
    const h = el.offsetHeight;
    const below = pos.anchorBottom + 4;
    const top = below + h > window.innerHeight - 8 ? Math.max(8, pos.anchorTop - h - 4) : below;
    if (top !== pos.top) setPos({ ...pos, top });
  }, [pos]);
  const pick = (v: string | null) => {
    setPos(null);
    if (v !== value) onChange(v);
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        disabled={disabled}
        onClick={() => (pos ? setPos(null) : openPicker())}
        title="Chọn tháng đánh giá — lưu luôn vào Bảng mã"
        aria-haspopup="dialog"
        aria-expanded={!!pos}
        aria-label={value ? `Tháng đánh giá ${monthLabel(value)}` : "Chọn tháng đánh giá"}
        className={`-mx-1 block min-h-[22px] w-[calc(100%+8px)] cursor-pointer rounded px-1 py-0.5 text-right transition-colors hover:bg-blue-50 focus-visible:ring-2 focus-visible:ring-blue-400 disabled:cursor-wait disabled:opacity-50 ${
          pos ? "bg-blue-50 ring-2 ring-blue-400" : ""
        }`}
      >
        {value ? monthLabel(value) : ""}
      </button>
      {pos &&
        createPortal(
          <div
            ref={popRef}
            role="dialog"
            aria-label="Chọn tháng đánh giá"
            style={{ top: pos.top, left: pos.left, width: 300 }}
            className="animate-in fade-in zoom-in-95 fixed z-[80] rounded-xl border border-slate-300 bg-white p-3 font-sans text-sm shadow-[0_12px_32px_rgba(15,23,42,0.22)] ring-1 ring-slate-900/5 duration-100"
          >
            <div className="mb-1 text-[11px] font-bold uppercase text-slate-500">Tháng đánh giá</div>
            <div className="mb-2.5 flex items-center justify-between rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setViewYear((y) => y - 1)}
                className="grid h-8 w-8 cursor-pointer place-items-center rounded-md text-slate-700 transition-colors hover:bg-white hover:shadow-xs"
                aria-label="Năm trước"
              >
                <CaretLeftIcon size={14} weight="bold" />
              </button>
              <span className="text-[15px] font-bold tabular-nums text-slate-900">{viewYear}</span>
              <button
                type="button"
                onClick={() => setViewYear((y) => y + 1)}
                className="grid h-8 w-8 cursor-pointer place-items-center rounded-md text-slate-700 transition-colors hover:bg-white hover:shadow-xs"
                aria-label="Năm sau"
              >
                <CaretRightIcon size={14} weight="bold" />
              </button>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {MONTHS_12.map((m) => {
                const ym = `${viewYear}-${String(m).padStart(2, "0")}`;
                const selected = ym === value;
                const inWindow = ym >= windowFrom && ym <= windowTo;
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => pick(ym)}
                    title={inWindow ? "Trong thời gian đánh giá" : undefined}
                    className={`h-10 cursor-pointer rounded-lg border text-[14px] font-bold transition-colors ${
                      selected
                        ? "border-blue-600 bg-blue-600 text-white shadow-sm"
                        : inWindow
                          ? "border-amber-400 bg-amber-100 text-amber-950 hover:bg-amber-200"
                          : "border-slate-200 bg-white text-slate-800 hover:border-blue-300 hover:bg-blue-50"
                    }`}
                  >
                    T{m}
                  </button>
                );
              })}
            </div>
            <div className="mt-2.5 flex items-center justify-between border-t border-slate-200 pt-2.5 text-[12px]">
              <span className="text-slate-600">
                <span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm border border-amber-400 bg-amber-100 align-middle" />
                Hạn đánh giá {monthLabel(windowFrom)} – {monthLabel(windowTo)}
              </span>
              {value && !required && (
                <button
                  type="button"
                  onClick={() => pick(null)}
                  className="cursor-pointer rounded-md px-2 py-1 font-semibold text-rose-600 transition-colors hover:bg-rose-50"
                >
                  Xoá
                </button>
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}

function StatusPill({ status }: { status: string | null }) {
  if (!status) return null;
  // Ô đã tô màu theo trạng thái (statusCellClass) nên chữ luôn đen, kể cả Hủy
  return <span>{status}</span>;
}

function Kpi({
  label,
  value,
  sub,
  highlight,
  valueClass,
  onClick,
  clickTitle,
}: {
  label: string;
  value: string;
  sub?: ReactNode;
  highlight?: boolean;
  valueClass?: string;
  /** Bấm thẻ → sang SKU Testing lọc đúng các SKU của thẻ */
  onClick?: () => void;
  clickTitle?: string;
}) {
  return (
    <div
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      onClick={onClick}
      onKeyDown={onClick ? (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onClick()) : undefined}
      title={onClick ? clickTitle : undefined}
      className={`min-w-0 rounded-xl border px-4 py-3.5 shadow-2xs transition-all duration-200 hover:-translate-y-0.5 hover:shadow-xs select-none ${
        highlight ? "border-emerald-200 bg-emerald-50/70" : "border-slate-200 bg-white"
      } ${onClick ? "cursor-pointer hover:border-blue-300" : ""}`}
    >
      <div className="text-[12px] font-semibold text-slate-500">{label}</div>
      <div className={`mt-1.5 font-mono text-[26px] font-bold leading-none tracking-tight tabular-nums transition-colors duration-200 ${valueClass ?? (highlight ? "text-emerald-700" : "text-slate-900")}`}>{value}</div>
      {sub && <div className="mt-2 text-[11.5px] text-slate-500">{sub}</div>}
    </div>
  );
}

// Skeleton loading cho tab KQKD: chống giật layout, tăng độ mượt khi đổi năm / đổi store
function KqkdSkeleton() {
  return (
    <div className="flex-1 overflow-auto bg-slate-50/60 p-3 space-y-3 font-sans">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-2xs space-y-2">
            <div className="h-3 w-20 rounded bg-slate-200/70 acc-shimmer" />
            <div className="h-7 w-28 rounded bg-slate-200/90 acc-shimmer" />
            <div className="h-2.5 w-24 rounded bg-slate-100 acc-shimmer" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-[2fr_1fr]">
        <div className="h-44 rounded-xl border border-slate-200 bg-white p-4 space-y-4 shadow-2xs">
          <div className="flex justify-between">
            <div className="h-4 w-32 rounded bg-slate-200/70 acc-shimmer" />
            <div className="h-3 w-36 rounded bg-slate-200/60 acc-shimmer" />
          </div>
          <div className="h-28 rounded bg-slate-100/70 acc-shimmer" />
        </div>
        <div className="h-44 rounded-xl border border-slate-200 bg-white p-4 space-y-4 shadow-2xs">
          <div className="h-4 w-28 rounded bg-slate-200/70 acc-shimmer" />
          <div className="flex items-center gap-4">
            <div className="h-24 w-24 rounded-full bg-slate-200/70 acc-shimmer" />
            <div className="space-y-2 flex-1">
              <div className="h-3 w-full rounded bg-slate-200/60 acc-shimmer" />
              <div className="h-3 w-4/5 rounded bg-slate-200/60 acc-shimmer" />
              <div className="h-3 w-3/5 rounded bg-slate-200/60 acc-shimmer" />
            </div>
          </div>
        </div>
      </div>
      <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-3 shadow-2xs">
        <div className="h-4 w-28 rounded bg-slate-200/70 acc-shimmer" />
        <div className="h-36 rounded bg-slate-100/70 acc-shimmer" />
      </div>
    </div>
  );
}

// ===== NGƯỜI R&D: hiệu quả theo từng người (PIC Idea / PIC MKT / Design) =====
type PersonRole = "pic_idea" | "pic_mkt" | "design_pic";
const PERSON_ROLES: { key: PersonRole; label: string }[] = [{ key: "pic_idea", label: "PIC Idea" }];
const RND_RANKS = ["Intern", "Fresher", "Junior", "Senior"] as const;
type RndRank = (typeof RND_RANKS)[number];
const RANK_ORDER: Record<RndRank, number> = { Intern: 1, Fresher: 2, Junior: 3, Senior: 4 };
const RANK_CLS: Record<RndRank | "", string> = {
  "": "border-slate-200 bg-white text-slate-400",
  Intern: "border-slate-300 bg-slate-100 text-slate-700",
  Fresher: "border-sky-300 bg-sky-50 text-sky-700",
  Junior: "border-emerald-300 bg-emerald-50 text-emerald-700",
  Senior: "border-violet-300 bg-violet-50 text-violet-700",
};

interface RndRankKpi {
  rank: RndRank;
  sku_test_per_month: number | null;
  win_rate_pct: number | null;
  min_roi_pct: number | null;
  net_ref_usd: number | null;
}

const DEFAULT_RANK_KPIS: Record<RndRank, RndRankKpi> = {
  Intern: { rank: "Intern", sku_test_per_month: null, win_rate_pct: null, min_roi_pct: null, net_ref_usd: null },
  Fresher: { rank: "Fresher", sku_test_per_month: null, win_rate_pct: null, min_roi_pct: null, net_ref_usd: null },
  Junior: { rank: "Junior", sku_test_per_month: 15, win_rate_pct: 40, min_roi_pct: null, net_ref_usd: null },
  Senior: { rank: "Senior", sku_test_per_month: null, win_rate_pct: null, min_roi_pct: 80, net_ref_usd: 10000 },
};

function formatRankKpiSummary(kpi: RndRankKpi | undefined): string | undefined {
  if (!kpi) return undefined;
  const parts: string[] = [];
  if (kpi.sku_test_per_month != null) parts.push(`${kpi.sku_test_per_month} SKU test/tháng`);
  if (kpi.win_rate_pct != null) parts.push(`${kpi.win_rate_pct}% WIN`);
  if (kpi.min_roi_pct != null) parts.push(`ROI ≥ ${kpi.min_roi_pct}%`);
  if (kpi.net_ref_usd != null) parts.push(`Net tham chiếu $${kpi.net_ref_usd.toLocaleString("en-US")}`);
  return parts.length ? `KPI ${kpi.rank}: ${parts.join(" · ")}` : `KPI ${kpi.rank}: chưa đặt mục tiêu`;
}

function RankKpiModal({
  open,
  kpis,
  canEdit,
  saving,
  onClose,
  onSave,
}: {
  open: boolean;
  kpis: Record<RndRank, RndRankKpi>;
  canEdit: boolean;
  saving: boolean;
  onClose: () => void;
  onSave: (items: RndRankKpi[]) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<Record<RndRank, { sku: string; win: string; roi: string; net: string }>>(() => ({
    Intern: { sku: "", win: "", roi: "", net: "" },
    Fresher: { sku: "", win: "", roi: "", net: "" },
    Junior: { sku: "", win: "", roi: "", net: "" },
    Senior: { sku: "", win: "", roi: "", net: "" },
  }));
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setLocalError(null);
    const next = {} as Record<RndRank, { sku: string; win: string; roi: string; net: string }>;
    for (const r of RND_RANKS) {
      const k = kpis[r] ?? DEFAULT_RANK_KPIS[r];
      next[r] = {
        sku: k.sku_test_per_month == null ? "" : String(k.sku_test_per_month),
        win: k.win_rate_pct == null ? "" : String(k.win_rate_pct),
        roi: k.min_roi_pct == null ? "" : String(k.min_roi_pct),
        net: k.net_ref_usd == null ? "" : String(k.net_ref_usd),
      };
    }
    setDraft(next);
  }, [open, kpis]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, saving, onClose]);

  if (!open) return null;

  const parseNum = (raw: string, label: string, { min, max, integer }: { min: number; max?: number; integer?: boolean }) => {
    const t = raw.trim();
    if (!t) return null;
    const n = Number(t);
    if (!Number.isFinite(n) || n < min || (max != null && n > max)) {
      throw new Error(`${label} không hợp lệ.`);
    }
    if (integer && !Number.isInteger(n)) {
      throw new Error(`${label} phải là số nguyên.`);
    }
    return n;
  };

  const handleSave = async () => {
    if (!canEdit || saving) return;
    setLocalError(null);
    try {
      const items: RndRankKpi[] = RND_RANKS.map((r) => ({
        rank: r,
        sku_test_per_month: parseNum(draft[r].sku, `${r} · SKU test/tháng`, { min: 0, max: 100_000, integer: true }),
        win_rate_pct: parseNum(draft[r].win, `${r} · Tỉ lệ WIN`, { min: 0, max: 100 }),
        min_roi_pct: parseNum(draft[r].roi, `${r} · ROI tối thiểu`, { min: 0, max: 10_000 }),
        net_ref_usd: parseNum(draft[r].net, `${r} · Net tham chiếu`, { min: 0, max: 100_000_000 }),
      }));
      const ok = await onSave(items);
      if (ok) onClose();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "Giá trị không hợp lệ.");
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[220] flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div>
            <h3 className="text-[16px] font-bold text-slate-900">Cấu hình mức KPI theo Rank</h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Thiết lập mục tiêu tháng cho từng Rank R&D. Để trống ô nếu Rank chưa áp dụng chỉ tiêu đó.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Đóng"
            className="cursor-pointer rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          >
            <XIcon size={16} weight="bold" />
          </button>
        </div>

        <div className="p-5">
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full border-collapse text-[13px]">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-left text-[12px] font-bold text-slate-700">
                  <th className="px-3 py-2.5">Rank</th>
                  <th className="px-3 py-2.5 text-right">SKU test / tháng</th>
                  <th className="px-3 py-2.5 text-right">Tỉ lệ WIN (%)</th>
                  <th className="px-3 py-2.5 text-right">ROI tối thiểu (%)</th>
                  <th className="px-3 py-2.5 text-right">Net tham chiếu ($)</th>
                </tr>
              </thead>
              <tbody>
                {RND_RANKS.map((r, idx) => (
                  <tr key={r} className={idx % 2 ? "bg-slate-50/50" : "bg-white"}>
                    <td className="border-t border-slate-100 px-3 py-2.5">
                      <span className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-bold ${RANK_CLS[r]}`}>
                        {r}
                      </span>
                    </td>
                    {(
                      [
                        ["sku", "vd: 15", "1"],
                        ["win", "vd: 40", "0.1"],
                        ["roi", "vd: 80", "0.1"],
                        ["net", "vd: 10000", "100"],
                      ] as const
                    ).map(([field, placeholder, step]) => (
                      <td key={field} className="border-t border-slate-100 px-3 py-2">
                        <input
                          type="number"
                          min={0}
                          step={step}
                          disabled={!canEdit || saving}
                          value={draft[r][field]}
                          placeholder={placeholder}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              [r]: { ...prev[r], [field]: e.target.value },
                            }))
                          }
                          className="h-8 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-right text-[13px] font-semibold tabular-nums text-slate-900 placeholder-slate-300 outline-hidden transition-colors focus:border-blue-500 disabled:bg-slate-50 disabled:text-slate-500"
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {localError && (
            <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
              {localError}
            </p>
          )}
          {!canEdit && (
            <p className="mt-3 text-xs text-slate-500">
              Bạn chỉ có quyền xem, không thể chỉnh sửa mức KPI.
            </p>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="cursor-pointer rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50"
          >
            Đóng
          </button>
          {canEdit && (
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="cursor-pointer rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-50"
            >
              {saving ? "Đang lưu..." : "Lưu KPI"}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

function RankSelect({
  value,
  disabled,
  saving,
  label,
  title,
  onChange,
}: {
  value: RndRank | "";
  disabled: boolean;
  saving: boolean;
  label: string;
  title?: string;
  onChange: (next: RndRank | null) => void;
}) {
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; flip: boolean } | null>(null);

  useEffect(() => {
    if (!pos) return;
    const close = () => setPos(null);
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (btnRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close, true);
    };
  }, [pos]);

  const toggle = () => {
    if (disabled || saving) return;
    if (pos) {
      setPos(null);
      return;
    }
    const rect = btnRef.current?.getBoundingClientRect();
    if (!rect) return;
    const spaceBelow = window.innerHeight - rect.bottom;
    const flip = spaceBelow < 185 && rect.top > 185;
    setPos({
      left: Math.min(rect.left, window.innerWidth - 120),
      top: flip ? rect.top - 4 : rect.bottom + 4,
      flip,
    });
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        aria-label={label}
        title={title}
        aria-expanded={Boolean(pos)}
        disabled={disabled || saving}
        onClick={toggle}
        className={`inline-flex h-6 w-[84px] items-center justify-between gap-1 rounded-md border px-2 text-[11px] font-semibold outline-hidden transition-colors ${
          RANK_CLS[value]
        } ${!disabled ? "cursor-pointer hover:brightness-95" : "cursor-default opacity-80"} ${
          saving ? "opacity-50" : ""
        }`}
      >
        <span className="truncate">{value || "—"}</span>
        {!disabled && <CaretDownIcon size={10} weight="bold" className="shrink-0 opacity-60" />}
      </button>
      {pos &&
        createPortal(
          <div
            ref={menuRef}
            onClick={(e) => e.stopPropagation()}
            style={{
              position: "fixed",
              left: pos.left,
              top: pos.top,
              transform: pos.flip ? "translateY(-100%)" : undefined,
            }}
            className="z-[200] w-[112px] rounded-lg border border-slate-200 bg-white p-1 shadow-xl"
          >
            {(["" as const, ...RND_RANKS] as const).map((opt) => {
              const active = value === opt;
              return (
                <button
                  key={opt || "__empty"}
                  type="button"
                  onClick={() => {
                    setPos(null);
                    if (opt !== value) onChange(opt || null);
                  }}
                  className={`flex w-full cursor-pointer items-center justify-between rounded-md px-2 py-1.5 text-left text-[12px] font-semibold transition-colors ${
                    active ? "bg-blue-50 text-blue-700" : "text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  <span>{opt || "—"}</span>
                  {active && <CheckIcon size={11} weight="bold" className="text-blue-600" />}
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </>
  );
}
// Bảng mã ghi tên không thống nhất ("Cường"/"Cuong", "Đức"/"Duc"): gom theo tên bỏ dấu, viết thường
function personKey(name: string | null | undefined) {
  const t = (name || "").trim();
  if (!t) return "";
  return t.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/\s+/g, " ");
}

// key (bỏ dấu) → tên hiển thị = cách viết gặp nhiều nhất
function personNames(skus: Pick<KqkdSku, PersonRole>[], role: PersonRole) {
  const counts = new Map<string, Map<string, number>>();
  for (const s of skus) {
    const raw = (s[role] ?? "").trim();
    const k = personKey(raw) || "(trống)";
    const m = counts.get(k) || new Map<string, number>();
    m.set(raw || "(chưa ghi tên)", (m.get(raw || "(chưa ghi tên)") || 0) + 1);
    counts.set(k, m);
  }
  const out = new Map<string, string>();
  for (const [k, m] of counts) out.set(k, Array.from(m.entries()).sort((x, y) => y[1] - x[1])[0][0]);
  return out;
}

type PersonStat = {
  key: string;
  name: string;
  skus: KqkdSku[];
  n: number;
  win: number;
  test: number;
  loss: number;
  due: number;
  winDue: number;
  von: number;
  revenue: number;
  ads: number;
  basecost: number;
  profit: number;
  hoanVon: number;
  /** Giá trị tồn (Tồn × giá vốn 1 sp) */
  stock: number;
  /** Giá trị tồn tách theo trạng thái SKU: WIN = vốn đang sinh lời · đang test = chờ kết quả · Hủy = vốn chìm */
  stockWin: number;
  stockTest: number;
  stockLoss: number;
};

const SUB_BLANK = { phoi: "(chưa ghi phôi)", niche: "(chưa ghi ngách)", store: "(không rõ store)" } as const;
const SUB_NAME = { phoi: "phôi", niche: "ngách", store: "store" } as const;

function KqkdPeople({
  skus,
  currentMonth,
  role,
  onJump,
  groupOf,
  nameHeader = "Người",
  sub = "phoi",
  storeName,
  extra,
  byName = false,
  ranks,
  rankKpis,
  canEditRank = false,
  savingRank = null,
  savingRankKpis = false,
  onSaveRank,
  onSaveRankKpis,
}: {
  skus: KqkdSku[];
  currentMonth: string;
  role: PersonRole;
  /** Bấm dòng phôi: sang tab SKU Testing, chỉ hiện SKU của người + phôi đó (đúng bộ lọc trạng thái đang chọn) */
  onJump: (label: string, skus: string[]) => void;
  /** All: gom theo Team / Store / Phôi / Ngách thay cho người (mặc định = cột role) */
  groupOf?: (s: KqkdSku) => string | null | undefined;
  nameHeader?: string;
  /** Mở một dòng ra theo phôi (mặc định), ngách (khi gom theo phôi) hoặc store (khi gom theo team) */
  sub?: "phoi" | "niche" | "store";
  /** Tên store theo id — cần khi sub = "store" */
  storeName?: (id: string | undefined) => string | null;
  /** Nút chọn nhóm + khung thời gian (chỉ ở All) */
  extra?: ReactNode;
  /** Mặc định xếp theo tên (Team: FBA 1 → FBA 2 → FBA 3) thay vì Profit */
  byName?: boolean;
  /** Rank theo personKey cho bảng R&D / PIC IDEA */
  ranks?: Record<string, RndRank>;
  rankKpis?: Record<RndRank, RndRankKpi>;
  canEditRank?: boolean;
  savingRank?: string | null;
  savingRankKpis?: boolean;
  onSaveRank?: (personKey: string, displayName: string, rank: RndRank | null) => void;
  onSaveRankKpis?: (items: RndRankKpi[]) => Promise<boolean>;
}) {
  const rawOf = (s: KqkdSku) => (groupOf ? groupOf(s) : s[role]);
  const blankName = groupOf ? "(trống)" : "(chưa ghi tên)";
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [q, setQ] = useState("");
  const [fKind, setFKind] = useState<"" | "win" | "test" | "loss">("");
  const [sort, setSort] = useState<SortState>(null);
  // Bấm ＋ ở cột Giá trị tồn: tách thêm 3 cột tồn theo trạng thái (WIN / đang test / Hủy)
  const [showStock, setShowStock] = useState(false);
  const [kpiModalOpen, setKpiModalOpen] = useState(false);
  const onSort = (k: string) =>
    setSort((prev) => {
      const first: "asc" | "desc" = k === "name" ? "asc" : "desc";
      if (prev?.key !== k) return { key: k, dir: first };
      if (prev.dir === first) return { key: k, dir: first === "asc" ? "desc" : "asc" };
      return null;
    });
  const deferredQ = useDeferredValue(q);

  // Lọc SKU trước khi gom theo người: số liệu từng người = đúng phần SKU đang lọc
  const filtered = useMemo(() => {
    const t = personKey(deferredQ);
    return skus.filter((s) => {
      if (fKind && statusKind(s.status) !== fKind) return false;
      if (!t) return true;
      return (
        personKey(rawOf(s)).includes(t) ||
        s.sku.toLowerCase().includes(t) ||
        personKey(s.product_type).includes(t)
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skus, deferredQ, fKind, role, groupOf]);

  const people = useMemo(() => {
    const map = new Map<string, PersonStat & { names: Map<string, number> }>();
    for (const s of filtered) {
      const raw = (rawOf(s) ?? "").trim();
      const key = personKey(raw) || "(trống)";
      const cur: PersonStat & { names: Map<string, number> } = map.get(key) || {
        key, name: "", names: new Map(), skus: [], n: 0, win: 0, test: 0, loss: 0, due: 0, winDue: 0, von: 0, revenue: 0, ads: 0, basecost: 0, profit: 0, hoanVon: 0, stock: 0, stockWin: 0, stockTest: 0, stockLoss: 0,
      };
      cur.names.set(raw || "(trống)", (cur.names.get(raw || "(trống)") || 0) + 1);
      const d = derive(s);
      const kind = statusKind(s.status);
      cur.skus.push(s);
      cur.n += 1;
      cur[kind] += 1;
      if (s.eval_month && s.eval_month < currentMonth) {
        cur.due += 1;
        if (kind === "win") cur.winDue += 1;
      }
      cur.von += s.von_hang;
      cur.revenue += s.revenue;
      cur.ads += s.ads_fee;
      cur.basecost += d.basecost;
      cur.profit += s.profit;
      cur.hoanVon += d.hoanVon;
      cur.stock += d.tonValue ?? 0;
      if (kind === "win") cur.stockWin += d.tonValue ?? 0;
      else if (kind === "loss") cur.stockLoss += d.tonValue ?? 0;
      else cur.stockTest += d.tonValue ?? 0;
      map.set(key, cur);
    }
    const out: PersonStat[] = [];
    for (const p of map.values()) {
      // Tên hiển thị = cách viết gặp nhiều nhất
      const name = Array.from(p.names.entries()).sort((a, b) => b[1] - a[1])[0][0];
      p.skus.sort((a, b) => b.profit - a.profit);
      out.push({ ...p, name });
    }
    return out.sort((a, b) =>
      a.key === "(trống)"
        ? 1
        : b.key === "(trống)"
          ? -1
          : byName
            ? a.name.localeCompare(b.name, "vi", { numeric: true })
            : b.profit - a.profit || b.n - a.n
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered, role, groupOf, currentMonth, byName]);

  // Sắp xếp người theo cột đã chọn; "(chưa ghi tên)" luôn ở cuối
  const sortedPeople = useMemo(() => {
    if (!sort) return people;
    const val = (p: PersonStat): number | string | null => {
      switch (sort.key) {
        case "name":
          return p.name;
        case "rank":
          return ranks?.[p.key] ? RANK_ORDER[ranks[p.key]] : null;
        case "rate":
          return ratio(p.winDue, p.due);
        case "winDue":
          return p.due ? p.winDue : null;
        case "hoanVonPct":
          return ratio(p.hoanVon, p.von);
        default:
          return (p as unknown as Record<string, number>)[sort.key] ?? null;
      }
    };
    const sign = sort.dir === "asc" ? 1 : -1;
    return [...people].sort((a, b) => {
      if (a.key === "(trống)" || b.key === "(trống)") return a.key === "(trống)" ? 1 : -1;
      const x = val(a);
      const y = val(b);
      if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1;
      if (typeof x === "string" || typeof y === "string") return sign * String(x).localeCompare(String(y), "vi");
      return sign * (x - y);
    });
  }, [people, sort, ranks]);

  // Mở một người: tóm tắt theo phôi (Product Type) của người đó, cùng cột với dòng người.
  // Sắp theo cột đang chọn (cột "Người" = tên phôi A→Z), mặc định Profit giảm dần.
  const phoiOf = (p: PersonStat): PersonStat[] => {
    const m = new Map<string, PersonStat>();
    for (const s of p.skus) {
      const key = (sub === "niche" ? s.niche?.trim() : sub === "store" ? storeName?.(s.store_id) : s.product_type) || "(trống)";
      const cur: PersonStat = m.get(key) || {
        key, name: key, skus: [], n: 0, win: 0, test: 0, loss: 0, due: 0, winDue: 0, von: 0, revenue: 0, ads: 0, basecost: 0, profit: 0, hoanVon: 0, stock: 0, stockWin: 0, stockTest: 0, stockLoss: 0,
      };
      const d = derive(s);
      const kind = statusKind(s.status);
      cur.skus.push(s);
      cur.n += 1;
      cur[kind] += 1;
      if (s.eval_month && s.eval_month < currentMonth) {
        cur.due += 1;
        if (kind === "win") cur.winDue += 1;
      }
      cur.von += s.von_hang;
      cur.revenue += s.revenue;
      cur.ads += s.ads_fee;
      cur.basecost += d.basecost;
      cur.profit += s.profit;
      cur.hoanVon += d.hoanVon;
      cur.stock += d.tonValue ?? 0;
      if (kind === "win") cur.stockWin += d.tonValue ?? 0;
      else if (kind === "loss") cur.stockLoss += d.tonValue ?? 0;
      else cur.stockTest += d.tonValue ?? 0;
      m.set(key, cur);
    }
    const list = Array.from(m.values());
    const k = sort?.key ?? "profit";
    const sign = sort ? (sort.dir === "asc" ? 1 : -1) : -1;
    const val = (x: PersonStat): number | string | null =>
      k === "name" ? x.name : k === "hoanVonPct" ? ratio(x.hoanVon, x.von) : k === "rate" ? ratio(x.winDue, x.due) : ((x as unknown as Record<string, number>)[k] ?? null);
    return list.sort((a, b) => {
      const x = val(a);
      const y = val(b);
      if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1;
      if (typeof x === "string" || typeof y === "string") return sign * String(x).localeCompare(String(y), "vi");
      return sign * (x - y);
    });
  };
  const filtering = Boolean(q || fKind || sort);


  // Mở một dòng ở gần cuối màn hình: tự cuộn để thấy hết các dòng con (dòng cha không bị đẩy khỏi mép trên)
  const revealOpened = (row: HTMLTableRowElement) => {
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        let last: Element = row;
        while (last.nextElementSibling?.hasAttribute("data-sub-row")) last = last.nextElementSibling;
        if (last === row) return;
        let box: HTMLElement | null = row.parentElement;
        // Bỏ qua khung cuộn ngang của bảng (trình duyệt coi cả chiều dọc là auto, chỉ chênh vài px vì thanh cuộn)
        while (box && !(/(auto|scroll)/.test(getComputedStyle(box).overflowY) && box.scrollHeight - box.clientHeight > 20)) box = box.parentElement;
        const view = box ? box.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
        const over = last.getBoundingClientRect().bottom - view.bottom + 12;
        if (over <= 0) return;
        const delta = Math.min(over, row.getBoundingClientRect().top - view.top - 12);
        if (delta > 0) (box ?? window).scrollBy({ top: delta, behavior: "smooth" });
      })
    );
  };

  const toggle = (k: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });

  // 3 ô tồn theo trạng thái; rê chuột xem % trên tổng tồn của dòng
  const stockSplit = (x: PersonStat) =>
    (
      [
        ["win", x.stockWin, "WIN"],
        ["test", x.stockTest, "đang test"],
        ["loss", x.stockLoss, "Hủy"],
      ] as const
    ).map(([k, v, label]) => (
      <td
        key={k}
        className={`${TD} bg-purple-50/40 ${zc(v)} ${k === "loss" && v > 0.005 ? "!text-red-600 font-semibold" : ""}`}
        title={x.stock > 0 ? `Tồn ${label}: ${fmtPct(ratio(v, x.stock))} tổng tồn` : undefined}
      >
        {fmtUsd(v)}
      </td>
    ));

  const H = TH;
  return (
    <section className="mx-3 mb-3 rounded-xl border border-slate-200 bg-white shadow-2xs">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-2.5">
        <h3
          className="text-[17px] font-bold text-slate-900"
          title="Đã đánh giá = SKU đã đến tháng đánh giá. Bấm vào một người để xem từng SKU."
        >
          {groupOf || extra ? "THỐNG KÊ" : "PIC IDEA"}
        </h3>
        {extra}
        <div className="relative ml-2 w-48 transition-all duration-200 focus-within:w-60">
          <MagnifyingGlassIcon size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={groupOf ? "Tìm tên, SKU, phôi..." : "Tìm người, SKU, phôi..."}
            aria-label="Tìm trong bảng PIC IDEA"
            className="h-7 w-full rounded-lg border border-slate-300 bg-white pl-7 pr-6 text-xs font-medium text-slate-800 placeholder-slate-400 outline-hidden transition-colors focus:border-blue-500"
          />
          {q && (
            <button type="button" onClick={() => setQ("")} aria-label="Xoá tìm kiếm" className="absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer text-slate-400 hover:text-slate-600">
              <XIcon size={10} />
            </button>
          )}
        </div>
        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
          {(
            [
              { k: "", label: "Tất cả" },
              { k: "win", label: "WIN" },
              { k: "test", label: "Đang test" },
              { k: "loss", label: "Hủy" },
            ] as const
          ).map((o) => (
            <button
              key={o.k}
              type="button"
              aria-pressed={fKind === o.k}
              onClick={() => setFKind(o.k)}
              className={`relative z-10 cursor-pointer rounded-md px-2.5 py-0.5 text-[11px] font-semibold select-none transition-colors duration-150 ${
                fKind === o.k ? "text-blue-700" : "text-slate-500 hover:text-slate-800"
              }`}
            >
              {fKind === o.k && <AnimatedTabPill layoutId="kqkd-people-kind-pill" className="rounded-md bg-white shadow-2xs" />}
              <span className="relative z-10">{o.label}</span>
            </button>
          ))}
        </div>
        {filtering && (
          <button
            type="button"
            onClick={() => {
              setQ("");
              setFKind("");
              setSort(null);
            }}
            className="animate-in fade-in zoom-in-95 duration-150 flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2 text-[11px] font-semibold text-blue-700 transition-colors hover:bg-blue-100"
          >
            <XIcon size={10} weight="bold" />
            Xoá lọc
          </button>
        )}
        <button
          type="button"
          onClick={() => setOpen((prev) => (prev.size ? new Set() : new Set(sortedPeople.map((p) => p.key))))}
          className="ml-auto cursor-pointer rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 shadow-2xs transition-all duration-150 hover:bg-slate-50 hover:text-slate-900 active:scale-95"
        >
          {open.size ? "Thu gọn tất cả" : "Mở tất cả"}
        </button>
      </div>

      <div className="overflow-x-auto">
        <table className="acc-sku-testing-table acc-kqkd-big w-full min-w-[1100px] border-collapse text-[13px] [&_td]:py-2.5">
          <thead>
            <tr>
              <th rowSpan={2} data-kq-tip={TIP.stt} className={`${H} w-10 text-center align-bottom bg-slate-200 !text-black font-black`}>STT</th>
              {groupOf ? (
                <SortTh k="name" tip={TIP.pp_name} sort={sort} onSort={onSort} align="left" rowSpan={2} className={`${H} text-left align-bottom bg-slate-200 !text-black font-black`}>{nameHeader}</SortTh>
              ) : (
                <th colSpan={2} className={`${TH_BASE} text-center bg-slate-300 !text-black font-black text-[13.5px] uppercase tracking-wide`}>{nameHeader}</th>
              )}
              <th colSpan={6} className={`${TH_BASE} ${SEP} text-center bg-blue-300 !text-black font-black text-[13.5px] uppercase tracking-wide`}>SKU</th>
              <th colSpan={showStock ? 9 : 6} className={`${TH_BASE} ${SEP} text-center bg-purple-300 !text-black font-black text-[13.5px] uppercase tracking-wide`}>Tiền</th>
            </tr>
            <tr>
              {!groupOf && (
                <>
                  <SortTh k="name" tip={TIP.pp_name} sort={sort} onSort={onSort} align="left" className={`${TH_BASE} text-left bg-slate-200 !text-black font-bold`}>Tên</SortTh>
                  <th
                    className={`${TH_BASE} w-[98px] text-center bg-slate-200 !text-black font-bold`}
                    data-kq-tip={TIP.pp_rank}
                    aria-sort={sort?.key === "rank" ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
                  >
                    <span className="inline-flex w-full items-center justify-center gap-1">
                      <button
                        type="button"
                        onClick={() => setKpiModalOpen(true)}
                        title="Cấu hình mức KPI theo Rank"
                        className="inline-flex cursor-pointer items-center gap-1 rounded px-1 py-0.5 transition-colors hover:bg-slate-300/70"
                      >
                        <span>Rank</span>
                        <SlidersHorizontalIcon size={11} weight="bold" className="text-slate-600" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onSort("rank")}
                        title="Sắp xếp theo Rank"
                        className="cursor-pointer rounded p-0.5 text-slate-500 transition-colors hover:bg-slate-300/70 hover:text-slate-900"
                      >
                        {sort?.key === "rank" ? (
                          sort.dir === "asc" ? (
                            <ArrowUpIcon size={11} weight="bold" className="text-blue-600" />
                          ) : (
                            <ArrowDownIcon size={11} weight="bold" className="text-blue-600" />
                          )
                        ) : (
                          <ArrowsDownUpIcon size={11} weight="bold" className="opacity-60" />
                        )}
                      </button>
                    </span>
                  </th>
                </>
              )}
              <SortTh k="n" tip={TIP.pp_n} sort={sort} onSort={onSort} className={`${TH_BASE} ${SEP} text-right bg-blue-200 !text-black font-bold`}>Tổng</SortTh>
              <SortTh k="due" tip={TIP.pp_due} sort={sort} onSort={onSort} className={`${TH_BASE} text-right bg-blue-200 !text-black font-bold`}>Đã đánh giá</SortTh>
              <SortTh k="win" tip={TIP.pp_win} sort={sort} onSort={onSort} className={`${TH_BASE} text-right bg-blue-200 !text-black font-bold`}>WIN</SortTh>
              <SortTh k="test" tip={TIP.pp_test} sort={sort} onSort={onSort} className={`${TH_BASE} text-right bg-blue-200 !text-black font-bold`}>Đang test</SortTh>
              <SortTh k="loss" tip={TIP.pp_loss} sort={sort} onSort={onSort} className={`${TH_BASE} text-right bg-blue-200 !text-black font-bold`}>Hủy</SortTh>
              <SortTh k="rate" tip={TIP.pp_rate} sort={sort} onSort={onSort} className={`${TH_BASE} text-center bg-blue-200 !text-black font-bold`}>Tỉ lệ WIN</SortTh>
              <SortTh k="von" tip={TIP.pp_von} sort={sort} onSort={onSort} className={`${TH_BASE} ${SEP} text-right bg-purple-200 !text-black font-bold`}>Vốn test</SortTh>
              <SortTh k="revenue" tip={TIP.pp_revenue} sort={sort} onSort={onSort} className={`${TH_BASE} text-right bg-purple-200 !text-black font-bold`}>Revenue</SortTh>
              <SortTh k="ads" tip={TIP.pp_ads} sort={sort} onSort={onSort} className={`${TH_BASE} text-right bg-purple-200 !text-black font-bold`}>Ads Fee</SortTh>
              <SortTh k="profit" tip={TIP.pp_profit} sort={sort} onSort={onSort} className={`${TH_BASE} text-right bg-purple-200 !text-black font-bold`}>Profit</SortTh>
              <th className={`${TH_BASE} text-right bg-purple-200 !text-black font-bold`} data-kq-tip={TIP.pp_stock} aria-sort={sort?.key === "stock" ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
                <span className="inline-flex w-full items-center justify-end gap-1.5">
                  <button type="button" onClick={() => onSort("stock")} className="inline-flex cursor-pointer items-center gap-1 select-none">
                    Giá trị tồn
                    {sort?.key === "stock" && (sort.dir === "asc" ? <ArrowUpIcon size={11} weight="bold" className="text-blue-600" /> : <ArrowDownIcon size={11} weight="bold" className="text-blue-600" />)}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowStock((v) => !v)}
                    aria-expanded={showStock}
                    aria-label={showStock ? "Thu gọn tồn theo trạng thái" : "Tách tồn theo WIN / đang test / Hủy"}
                    className="grid h-4 w-4 shrink-0 cursor-pointer place-items-center rounded-sm border border-purple-400 bg-white !text-purple-800 transition-colors hover:bg-purple-100"
                  >
                    {showStock ? <MinusIcon size={9} weight="bold" /> : <PlusIcon size={9} weight="bold" />}
                  </button>
                </span>
              </th>
              {showStock && (
                <>
                  <SortTh k="stockWin" tip={TIP.pp_stock_win} sort={sort} onSort={onSort} className={`${TH_BASE} text-right bg-purple-100 !text-black font-bold`}>Tồn WIN</SortTh>
                  <SortTh k="stockTest" tip={TIP.pp_stock_test} sort={sort} onSort={onSort} className={`${TH_BASE} text-right bg-purple-100 !text-black font-bold`}>Tồn đang test</SortTh>
                  <SortTh k="stockLoss" tip={TIP.pp_stock_loss} sort={sort} onSort={onSort} className={`${TH_BASE} text-right bg-purple-100 !text-black font-bold`}>Tồn Hủy</SortTh>
                </>
              )}
              <SortTh k="hoanVonPct" tip={TIP.pp_hoan} sort={sort} onSort={onSort} className={`${TH_BASE} text-right bg-purple-200 !text-black font-bold`}>% Hoàn vốn</SortTh>
            </tr>
          </thead>
          <tbody>
            {sortedPeople.length === 0 && (
              <tr>
                <td colSpan={(showStock ? 17 : 14) + (!groupOf ? 1 : 0)} className="px-4 py-8 text-left text-sm !text-slate-500">
                  Không có người / SKU khớp bộ lọc.
                </td>
              </tr>
            )}
            {sortedPeople.map((p, i) => {
              const isOpen = open.has(p.key);
              return (
                <Fragment key={p.key}>
                  <tr
                    onClick={(e) => {
                      const opening = !open.has(p.key);
                      toggle(p.key);
                      if (opening) revealOpened(e.currentTarget);
                    }}
                    className={`cursor-pointer transition-colors duration-150 hover:!bg-amber-50/60 ${isOpen ? "bg-blue-50 [&>td]:!font-bold [&>td]:!text-slate-900" : i % 2 ? "bg-slate-50/80" : "bg-white"}`}
                  >
                    <td className={`${TD} !text-center !text-slate-400`}>{i + 1}</td>
                    <td className={`${TDL} font-semibold ${isOpen ? "border-l-4 border-l-blue-500" : ""}`}>
                      <span className="inline-flex items-center gap-1.5">
                        <CaretRightIcon size={12} className={`shrink-0 transition-transform duration-200 ${isOpen ? "rotate-90 text-blue-600" : "text-slate-400"}`} />
                        <span className={p.key === "(trống)" ? "italic text-slate-400" : ""}>{p.key === "(trống)" ? blankName : p.name}</span>
                      </span>
                    </td>
                    {!groupOf && (
                      <td className={`${TD} !text-center`} onClick={(e) => e.stopPropagation()}>
                        {p.key === "(trống)" ? null : (
                          <RankSelect
                            value={ranks?.[p.key] ?? ""}
                            disabled={!canEditRank}
                            saving={savingRank === p.key}
                            label={`Rank của ${p.name}`}
                            title={ranks?.[p.key] ? formatRankKpiSummary(rankKpis?.[ranks[p.key]]) : "Chưa chọn Rank"}
                            onChange={(val) => onSaveRank?.(p.key, p.name, val)}
                          />
                        )}
                      </td>
                    )}
                    <td className={`${TD} ${SEP}`}>{p.n}</td>
                    <td className={`${TD} ${zc(p.due)}`}>{p.due}</td>
                    <td className={`${TD} ${p.win ? "!text-emerald-700 font-semibold" : "!text-slate-300"}`}>{p.win}</td>
                    <td className={`${TD} ${zc(p.test)}`}>{p.test}</td>
                    <td className={`${TD} ${zc(p.loss)}`}>{p.loss}</td>
                    <td className={`${TD} text-center`} title={p.due ? `${p.winDue}/${p.due} SKU đã đánh giá là WIN` : "Chưa có SKU đến hạn đánh giá"}>
                      <RatePill v={ratio(p.winDue, p.due)} />
                    </td>
                    <td className={`${TD} ${SEP} ${zc(p.von)}`}>{fmtUsd(p.von)}</td>
                    <td className={`${TD} ${zc(p.revenue)}`}>{fmtUsd(p.revenue)}</td>
                    <td className={`${TD} ${zc(p.ads)}`}>{fmtUsd(p.ads)}</td>
                    <td className={`${TD} ${profitCls(p.profit)}`}>{fmtUsd(p.profit)}</td>
                    <td className={`${TD} ${zc(p.stock)}`}>{fmtUsd(p.stock)}</td>
                    {showStock && stockSplit(p)}
                    <td className={TD}><HoanVonBar v={ratio(p.hoanVon, p.von)} /></td>
                  </tr>
                  {isOpen &&
                    (() => {
                      const rows = phoiOf(p);
                      const personLabel = p.key === "(trống)" ? blankName : p.name;
                      const kindLabel = fKind === "win" ? " · WIN" : fKind === "test" ? " · Đang test" : fKind === "loss" ? " · Hủy" : "";
                      return rows.map((f, j) => (
                        <tr
                          key={f.key}
                          onClick={() =>
                            onJump(`${personLabel} · ${f.key === "(trống)" ? SUB_BLANK[sub] : f.name}${kindLabel}`, f.skus.map((s) => s.sku))
                          }
                          title={`Xem các SKU của ${SUB_NAME[sub]} này ở tab SKU Testing`}
                          data-sub-row
                          className={`acc-rise group/phoi cursor-pointer bg-white hover:!bg-amber-50/50 [&_td]:!text-slate-600 ${j === rows.length - 1 ? "[&_td]:border-b-2 [&_td]:border-b-blue-200" : ""}`}
                          style={{ animationDelay: `${Math.min(j * 30, 400)}ms` }}
                        >
                          <td className={`${TD} !text-center !text-slate-300`}>{j + 1}</td>
                          <td className={`${TDL} pl-8`}>
                            <span className="mr-2 inline-block h-1.5 w-1.5 rounded-full bg-slate-300 align-middle" />
                            <span className={`group-hover/phoi:!text-blue-700 group-hover/phoi:underline ${f.key === "(trống)" ? "italic !text-slate-400" : ""}`}>
                              {f.key === "(trống)" ? SUB_BLANK[sub] : f.name}
                            </span>
                          </td>
                          {!groupOf && <td className={TD} />}
                          <td className={`${TD} ${SEP}`}>{f.n}</td>
                          <td className={`${TD} ${zc(f.due)}`}>{f.due}</td>
                          <td className={`${TD} ${f.win ? "!text-emerald-700 font-semibold" : "!text-slate-300"}`}>{f.win}</td>
                          <td className={`${TD} ${zc(f.test)}`}>{f.test}</td>
                          <td className={`${TD} ${zc(f.loss)}`}>{f.loss}</td>
                          <td className={`${TD} text-center`} title={f.due ? `${f.winDue}/${f.due} SKU đã đánh giá là WIN` : "Chưa có SKU đến hạn đánh giá"}>
                            <RatePill v={ratio(f.winDue, f.due)} />
                          </td>
                          <td className={`${TD} ${SEP} ${zc(f.von)}`}>{fmtUsd(f.von)}</td>
                          <td className={`${TD} ${zc(f.revenue)}`}>{fmtUsd(f.revenue)}</td>
                          <td className={`${TD} ${zc(f.ads)}`}>{fmtUsd(f.ads)}</td>
                          <td className={`${TD} ${profitCls(f.profit)}`}>{fmtUsd(f.profit)}</td>
                          <td className={`${TD} ${zc(f.stock)}`}>{fmtUsd(f.stock)}</td>
                          {showStock && stockSplit(f)}
                          <td className={TD}>
                            <HoanVonBar v={ratio(f.hoanVon, f.von)} />
                          </td>
                        </tr>
                      ));
                    })()}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {!groupOf && (
        <RankKpiModal
          open={kpiModalOpen}
          kpis={rankKpis ?? DEFAULT_RANK_KPIS}
          canEdit={canEditRank}
          saving={savingRankKpis}
          onClose={() => setKpiModalOpen(false)}
          onSave={async (items) => (onSaveRankKpis ? onSaveRankKpis(items) : false)}
        />
      )}
    </section>
  );
}

// ===== THỐNG KÊ (All): bảng PIC IDEA gom theo Team / Store / R&D / Phôi / Ngách, theo tháng–năm trên thanh công cụ =====
type StatGroup = "team" | "store" | "rnd" | "phoi" | "niche";
const STAT_GROUPS: { key: StatGroup; label: string }[] = [
  { key: "team", label: "Team" },
  { key: "rnd", label: "R&D" },
  { key: "phoi", label: "Phôi" },
  { key: "niche", label: "Ngách" },
];

function KqkdStats({
  stores,
  skus,
  currentMonth,
  onJump,
  ranks,
  rankKpis,
  canEditRank,
  savingRank,
  savingRankKpis,
  onSaveRank,
  onSaveRankKpis,
}: {
  stores: Store[];
  /** SKU đã lọc theo store All + tháng–năm + phôi trên thanh công cụ */
  skus: KqkdSku[];
  currentMonth: string;
  onJump: (label: string, skus: string[]) => void;
  ranks: Record<string, RndRank>;
  rankKpis: Record<RndRank, RndRankKpi>;
  canEditRank: boolean;
  savingRank: string | null;
  savingRankKpis: boolean;
  onSaveRank: (personKey: string, displayName: string, rank: RndRank | null) => void;
  onSaveRankKpis: (items: RndRankKpi[]) => Promise<boolean>;
}) {
  const [group, setGroup] = useState<StatGroup>("team");
  const storeById = useMemo(() => new Map(stores.map((st) => [st.id, st])), [stores]);

  // R&D = gom theo PIC Idea như bảng PIC IDEA (gộp tên có dấu / không dấu); nhóm khác lấy giá trị của SKU / store
  const groupOf = useMemo(() => {
    if (group === "rnd") return undefined;
    return (s: KqkdSku): string | null => {
      const st = s.store_id ? storeById.get(s.store_id) : undefined;
      switch (group) {
        case "team":
          // KQKD là SKU test FBA: chỉ lấy team FBA của store ("FBA 3 / FBM" → "FBA 3")
          return st ? parseStoreTeams(st.team).filter((t) => /^fba\b/i.test(t)).join(", ") || null : null;
        case "store":
          return st?.name || s.store_id || null;
        case "phoi":
          return s.product_type;
        case "niche":
          return s.niche ?? null;
      }
    };
  }, [group, storeById]);
  const storeName = useCallback((id: string | undefined) => (id ? storeById.get(id)?.name || id : null), [storeById]);

  const groupLabel = STAT_GROUPS.find((g) => g.key === group)!.label;

  return (
    <KqkdPeople
      key={group}
      skus={skus}
      currentMonth={currentMonth}
      role="pic_idea"
      onJump={onJump}
      groupOf={groupOf}
      nameHeader={groupLabel}
      // Team mở ra các store của team; Phôi mở ra ngách; còn lại mở ra phôi
      sub={group === "team" ? "store" : group === "phoi" ? "niche" : "phoi"}
      storeName={storeName}
      byName={group === "team"}
      ranks={ranks}
      rankKpis={rankKpis}
      canEditRank={canEditRank}
      savingRank={savingRank}
      savingRankKpis={savingRankKpis}
      onSaveRank={onSaveRank}
      onSaveRankKpis={onSaveRankKpis}
      extra={
        <div className="ml-1 inline-flex rounded-lg border border-slate-300 bg-slate-100 p-0.5">
          {STAT_GROUPS.map((o) => (
            <button
              key={o.key}
              type="button"
              aria-pressed={group === o.key}
              onClick={() => setGroup(o.key)}
              className={`relative z-10 cursor-pointer rounded-md px-2.5 py-0.5 text-[11px] font-bold select-none transition-colors duration-150 ${
                group === o.key ? "text-blue-900" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {group === o.key && <AnimatedTabPill layoutId="kqkd-stats-group-pill" className="rounded-md bg-white shadow-xs border border-slate-300" />}
              <span className="relative z-10">{o.label}</span>
            </button>
          ))}
        </div>
      }
    />
  );
}

// Mục "KQKD SKU" riêng trên sidebar: hai trang Tổng quan tháng / SKU Testing chuyển bằng nút trên thanh công cụ.
// Link từ tin Lark "SKU cần đánh giá" (lib/accounting/sku-eval-reminder.ts):
// ?view=accounting&section=kqkd&kqkd_store=<storeId>&kqkd_year=2026&kqkd_skus=A,B&kqkd_label=...
// → mở SKU Testing đúng store + năm, lọc đúng các SKU đó (như lọc mang từ KPI kinh doanh).
function readUrlJump(): { storeId: string; year: number; label: string; skus: string[]; tab?: ViewMode; status?: "win" | "loss" | "test"; search?: string; from: string } | null {
  if (typeof window === "undefined") return null;
  try {
    const p = new URL(window.location.href).searchParams;
    const storeId = p.get("kqkd_store")?.trim();
    const skus = (p.get("kqkd_skus") || "").split(",").map((s) => s.trim()).filter(Boolean);
    const rawTab = p.get("kqkd_tab")?.trim();
    const tab: ViewMode | undefined = rawTab === "skus" || rawTab === "overview" ? rawTab : undefined;
    const rawStatus = p.get("kqkd_status")?.trim().toLowerCase();
    const status = rawStatus === "win" || rawStatus === "loss" || rawStatus === "test" ? rawStatus : undefined;
    const search = p.get("kqkd_search")?.trim() || undefined;
    if (!storeId && !tab && !status && !search) return null;
    return {
      storeId: storeId || "",
      year: Number(p.get("kqkd_year")),
      label: p.get("kqkd_label") || "SKU cần đánh giá",
      skus,
      tab: tab || (status ? "skus" : undefined),
      status,
      search,
      from: skus.length ? "Lark" : "AI Kế toán",
    };
  } catch {
    return null;
  }
}
function clearUrlJump() {
  try {
    const url = new URL(window.location.href);
    const keys = ["kqkd_store", "kqkd_year", "kqkd_skus", "kqkd_label", "kqkd_tab", "kqkd_status", "kqkd_search"];
    if (!keys.some((k) => url.searchParams.has(k))) return;
    for (const k of keys) url.searchParams.delete(k);
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // bỏ qua
  }
}

const ALL_STORES = "__all__";

export function KqkdView() {
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = `${currentYear}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const [stores, setStores] = useState<Store[]>([]);
  const [loadingStores, setLoadingStores] = useState(true);
  const [selectedStoreId, setSelectedStoreId] = useState("");
  const [year, setYear] = useState(() => {
    if (typeof window === "undefined") return currentYear;
    try {
      const urlYear = readUrlJump()?.year;
      if (urlYear && Number.isFinite(urlYear) && urlYear >= 2020) return urlYear;
      const y = Number(JSON.parse(window.sessionStorage.getItem("acc_kqkd_jump") || "null")?.year);
      return Number.isFinite(y) && y >= 2020 ? y : currentYear;
    } catch {
      return currentYear;
    }
  });
  const [mode, setMode] = useState<ViewMode>(() => {
    if (typeof window === "undefined") return "overview";
    const jump = readUrlJump();
    if (jump?.tab) return jump.tab;
    if (jump?.skus.length) return "skus";
    try {
      const saved = window.sessionStorage.getItem("acc_kqkd_mode");
      return saved === "skus" ? "skus" : "overview";
    } catch {
      return "overview";
    }
  });
  const handleMode = (m: ViewMode) => {
    setMode(m);
    try {
      window.sessionStorage.setItem("acc_kqkd_mode", m);
    } catch {
      // bỏ qua: trình duyệt chặn storage
    }
  };
  const [data, setData] = useState<KqkdData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savingWin, setSavingWin] = useState<string | null>(null);
  const [search, setSearch] = useState(() => (typeof window !== "undefined" ? readUrlJump()?.search || "" : ""));
  const [urlStatusFilter, setUrlStatusFilter] = useState<"win" | "loss" | "test" | null>(() =>
    typeof window !== "undefined" ? readUrlJump()?.status ?? null : null,
  );
  // Bảng SKU Testing: lọc kiểu Excel trên từng cột
  const [colFilters, setColFilters] = useState<ColFilters>({});
  // Lọc mang từ thẻ KPI của Tổng quan sang (bấm thẻ): giữ đúng danh sách SKU của thẻ, có nhãn để bỏ
  // (chỉ áp cho đúng store + năm lúc bấm; đổi store / năm là tự bỏ)
  // Bấm dòng phôi ở tab KPI kinh doanh → mở thẳng SKU Testing lọc đúng các SKU đó (KpiPhoiPicTable ghi acc_kqkd_jump)
  const [kpiJump] = useState<{ storeId: string; year: number; label: string; skus: string[]; tab?: ViewMode; status?: "win" | "loss" | "test"; search?: string; from?: string } | null>(() => {
    if (typeof window === "undefined") return null;
    const fromUrl = readUrlJump();
    if (fromUrl) return fromUrl;
    try {
      // Không xoá ở đây (StrictMode gọi hàm khởi tạo 2 lần) — xoá trong effect bên dưới
      const raw = window.sessionStorage.getItem("acc_kqkd_jump");
      if (!raw) return null;
      const j = JSON.parse(raw);
      return j?.storeId && Array.isArray(j.skus) ? { storeId: String(j.storeId), year: Number(j.year), label: String(j.label || ""), skus: j.skus.map(String) } : null;
    } catch {
      return null;
    }
  });
  useEffect(() => {
    try {
      window.sessionStorage.removeItem("acc_kqkd_jump");
    } catch {
      // bỏ qua
    }
    clearUrlJump();
  }, []);
  const [kpiPresetState, setKpiPreset] = useState<{ scope: string; label: string; skus: Set<string>; outside: number; from?: string } | null>(() =>
    kpiJump && kpiJump.skus.length
      ? { scope: `${kpiJump.storeId}|${kpiJump.year}`, label: kpiJump.label, skus: new Set(kpiJump.skus), outside: -1, from: kpiJump.from || "KPI kinh doanh" }
      : null,
  );
  const kpiPreset = kpiPresetState?.scope === `${selectedStoreId}|${year}` ? kpiPresetState : null;
  const [filterOpen, setFilterOpen] = useState<FilterOpen | null>(null);
  const openFilter = useCallback(
    (key: string, th: HTMLElement) => setFilterOpen({ key, title: th.textContent?.trim() || key, rect: th.getBoundingClientRect() }),
    [setFilterOpen]
  );
  const closeFilter = useCallback(() => setFilterOpen(null), [setFilterOpen]);
  const [sort, setSort] = useState<SortState>(null);
  const onSort = (k: string) =>
    setSort((prev) => {
      const first: "asc" | "desc" = TEXT_SORT_KEYS.has(k) ? "asc" : "desc";
      if (prev?.key !== k) return { key: k, dir: first };
      if (prev.dir === first) return { key: k, dir: first === "asc" ? "desc" : "asc" };
      return null;
    });
  const [metric, setMetric] = useState<Metric | "all">("profit");
  const [fPhoi, setFPhoi] = useState("");
  // Lọc khoảng tháng listing (cả Tổng quan lẫn SKU Testing); "" = không giới hạn đầu / cuối
  const [fFrom, setFFrom] = useState("");
  const [fTo, setFTo] = useState("");
  // Tháng đang mở xem chi tiết phôi (mặc định mở sẵn tháng hiện tại, các tháng khác thu gọn)
  const [openMonths, setOpenMonths] = useState<Set<string>>(() => new Set([currentMonth]));
  const toggleMonth = (m: string) =>
    setOpenMonths((prev) => {
      const next = new Set(prev);
      if (next.has(m)) next.delete(m);
      else next.add(m);
      return next;
    });

  useEffect(() => {
    let ignore = false;
    fetch("/api/accounting/stores")
      .then((res) => (res.ok ? res.json() : { stores: [] }))
      .then((json: { stores?: Store[] }) => {
        if (ignore) return;
        const list = (json.stores || []).filter((s) => storeCanView(s, "FBA"));
        setStores(list);
        const savedKqkd = window.sessionStorage.getItem("acc_kqkd_store_id") || "";
        const saved = window.localStorage.getItem("acc_selected_store_id") || "";
        // Mở từ link (Lark / KPI kinh doanh) thì chọn đúng store của link
        const jumpTarget = kpiJump ? list.find((s) => s.id === kpiJump.storeId) : undefined;
        const targetId =
          jumpTarget?.id ||
          (savedKqkd === ALL_STORES ? ALL_STORES : list.find((s) => s.id === savedKqkd)?.id) ||
          list.find((s) => s.id === saved)?.id ||
          list[0]?.id;
        if (targetId) setSelectedStoreId(targetId);
        if (jumpTarget) {
          window.sessionStorage.setItem("acc_kqkd_store_id", jumpTarget.id);
          window.localStorage.setItem("acc_selected_store_id", jumpTarget.id);
          window.dispatchEvent(new CustomEvent("acc_store_changed", { detail: jumpTarget.id }));
        }
      })
      .catch(() => {
        if (!ignore) setStores([]);
      })
      .finally(() => {
        if (!ignore) setLoadingStores(false);
      });
    return () => {
      ignore = true;
    };
  }, [kpiJump]);

  // Đồng bộ store với các tab khác
  useEffect(() => {
    const sync = (e: Event) => {
      const id = (e as CustomEvent<string>).detail || window.localStorage.getItem("acc_selected_store_id") || "";
      if (id && stores.some((s) => s.id === id)) {
        setSelectedStoreId(id);
        try {
          window.sessionStorage.setItem("acc_kqkd_store_id", id);
        } catch {
          // bỏ qua
        }
      }
    };
    window.addEventListener("acc_store_changed", sync);
    return () => window.removeEventListener("acc_store_changed", sync);
  }, [stores]);

  const handleStoreSelect = (id: string) => {
    setSelectedStoreId(id);
    try {
      window.sessionStorage.setItem("acc_kqkd_store_id", id);
    } catch {
      // bỏ qua
    }
    // "All" chỉ có ở tab này: không ghi vào store dùng chung của các tab khác
    if (id === ALL_STORES) return;
    window.localStorage.setItem("acc_selected_store_id", id);
    window.dispatchEvent(new CustomEvent("acc_store_changed", { detail: id }));
  };

  const load = useCallback(
    async (refresh = false) => {
      if (!selectedStoreId) return;
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({ store_id: selectedStoreId, year: String(year) });
        if (refresh) params.set("refresh", "1");
        const res = await fetch(`/api/accounting/financials/kqkd?${params.toString()}`);
        const json = await res.json();
        if (!res.ok) throw new Error(json?.error || "Không tải được dữ liệu");
        setData(json as KqkdData);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Không tải được dữ liệu");
      } finally {
        setLoading(false);
      }
    },
    [selectedStoreId, year]
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const isAllStores = selectedStoreId === ALL_STORES;
  // Tổng toàn công ty chỉ để xem (SKU thuộc nhiều store)
  const canEdit = !isAllStores && storeCanEdit(stores.find((s) => s.id === selectedStoreId), "FBA");
  const canEditRank = isAllStores ? stores.some((s) => storeCanEdit(s, "FBA")) : canEdit;

  const [rndRanks, setRndRanks] = useState<Record<string, RndRank>>({});
  const [rankKpis, setRankKpis] = useState<Record<RndRank, RndRankKpi>>(DEFAULT_RANK_KPIS);
  const [savingRank, setSavingRank] = useState<string | null>(null);
  const [savingRankKpis, setSavingRankKpis] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/accounting/financials/kqkd/rnd-ranks")
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (cancelled || !json) return;
        if (json.ranks) setRndRanks(json.ranks as Record<string, RndRank>);
        if (json.kpis) setRankKpis(json.kpis as Record<RndRank, RndRankKpi>);
      })
      .catch(() => {
        // bỏ qua lỗi tải rank ban đầu
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const saveRank = useCallback(async (pKey: string, displayName: string, rank: RndRank | null) => {
    setSavingRank(pKey);
    setError(null);
    let prevRank: RndRank | undefined;
    setRndRanks((prev) => {
      prevRank = prev[pKey];
      const next = { ...prev };
      if (rank) next[pKey] = rank;
      else delete next[pKey];
      return next;
    });
    try {
      const res = await fetch("/api/accounting/financials/kqkd/rnd-ranks", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ person_key: pKey, display_name: displayName, rank }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || "Không lưu được Rank R&D");
    } catch (err) {
      setRndRanks((prev) => {
        const next = { ...prev };
        if (prevRank) next[pKey] = prevRank;
        else delete next[pKey];
        return next;
      });
      setError(err instanceof Error ? err.message : "Không lưu được Rank R&D");
    } finally {
      setSavingRank(null);
    }
  }, []);

  const saveRankKpis = useCallback(async (items: RndRankKpi[]) => {
    setSavingRankKpis(true);
    setError(null);
    try {
      const res = await fetch("/api/accounting/financials/kqkd/rnd-ranks", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kpis: items }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || "Không lưu được KPI theo Rank");
      if (json?.kpis) setRankKpis(json.kpis as Record<RndRank, RndRankKpi>);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không lưu được KPI theo Rank");
      return false;
    } finally {
      setSavingRankKpis(false);
    }
  }, []);

  const saveWin = useCallback(
    async (evalMonth: string, productType: string, winCount: number | null) => {
      if (!selectedStoreId) return;
      setSavingWin(`${evalMonth}|${productType}`);
      setError(null);
      try {
        const res = await fetch("/api/accounting/financials/kqkd", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ store_id: selectedStoreId, eval_month: evalMonth, product_type: productType, win_count: winCount }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json?.error || "Không lưu được số SKU WIN");
        setData((prev) => {
          if (!prev) return prev;
          const rest = prev.winResults.filter((w) => !(w.eval_month === evalMonth && w.product_type === productType));
          return {
            ...prev,
            winResults:
              winCount == null
                ? rest
                : [...rest, { eval_month: evalMonth, product_type: productType, win_count: winCount, updated_by: null, updated_at: new Date().toISOString() }],
          };
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : "Không lưu được số SKU WIN");
      } finally {
        setSavingWin(null);
      }
    },
    [selectedStoreId]
  );

  // Sửa Trạng thái / Tháng đánh giá của 1 SKU → Bảng mã. Hiện ngay trên bảng, lỗi thì trả lại giá trị cũ.
  const [savingSkuId, setSavingSkuId] = useState<string | null>(null);
  const saveSkuEval = useCallback(
    async (s: KqkdSku, next: { status?: string; eval_month?: string | null }) => {
      if (!selectedStoreId) return;
      // Chốt Phát triển / Hủy mà chưa có tháng đánh giá → điền tháng hiện tại (sửa lại được)
      if (next.status && statusKind(next.status) !== "test" && !s.eval_month && next.eval_month === undefined) {
        next = { ...next, eval_month: currentMonth };
      }
      const apply = (src: Pick<KqkdSku, "status" | "eval_month">) =>
        setData((prev) =>
          prev ? { ...prev, skus: prev.skus.map((x) => (x.id === s.id ? { ...x, status: src.status, eval_month: src.eval_month } : x)) } : prev
        );
      apply({
        status: next.status !== undefined ? next.status : s.status,
        eval_month: next.eval_month !== undefined ? next.eval_month : s.eval_month,
      });
      setSavingSkuId(s.id);
      setError(null);
      try {
        const fields: [string, string | null | undefined][] = [
          ["status", next.status],
          ["thang_danh_gia", next.eval_month],
        ];
        for (const [field, value] of fields) {
          if (value === undefined) continue;
          const res = await fetch("/api/accounting/inventory/sku-master", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: s.id, store_id: selectedStoreId, field, value: value ?? "", channel: "fba" }),
          });
          const json = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(json?.error || `Không lưu được ${field === "status" ? "trạng thái" : "tháng đánh giá"} của ${s.sku}`);
        }
      } catch (err) {
        apply({ status: s.status, eval_month: s.eval_month });
        setError(err instanceof Error ? err.message : `Không lưu được ${s.sku}`);
      } finally {
        setSavingSkuId(null);
      }
    },
    [selectedStoreId, currentMonth]
  );

  const rawSkus = useMemo(() => data?.skus || [], [data]);
  const allSkus = useMemo(
    () => (fFrom ? rawSkus.filter((s) => s.listing_month >= fFrom && s.listing_month <= (fTo || fFrom)) : rawSkus),
    [rawSkus, fFrom, fTo]
  );
  // Tổng quan: lọc theo Tên Phôi (= Product Type) — KPI, biểu đồ, bảng cùng cập nhật
  const allEvalSkus = useMemo(() => data?.evalSkus || [], [data]);
  const phoiOptions = useMemo(
    () => Array.from(new Set([...allSkus, ...allEvalSkus].map((s) => s.product_type || "(trống)"))).sort((a, b) => a.localeCompare(b)),
    [allSkus, allEvalSkus]
  );
  const baseSkus = useMemo(() => (fPhoi ? allSkus.filter((s) => (s.product_type || "(trống)") === fPhoi) : allSkus), [allSkus, fPhoi]);
  // Phần Đánh giá SKU WIN = cohort + SKU listing năm trước có tháng đánh giá trong năm (sheet Tổng quan tháng: T1/T2)
  const evalPool = useMemo<KqkdEvalSku[]>(
    () => [...baseSkus, ...(fPhoi ? allEvalSkus.filter((s) => (s.product_type || "(trống)") === fPhoi) : allEvalSkus)],
    [baseSkus, allEvalSkus, fPhoi]
  );
  const deferredSearch = useDeferredValue(search);
  const activeFilters = (search ? 1 : 0) + (urlStatusFilter ? 1 : 0) + Object.keys(colFilters).length + (kpiPreset ? 1 : 0);
  const clearFilters = () => {
    setSearch("");
    setUrlStatusFilter(null);
    setColFilters({});
    setKpiPreset(null);
  };

  // SKU Testing: ô tìm kiếm + lọc từng cột kiểu Excel, rồi sắp xếp. Không phụ thuộc bộ lọc Phôi của Tổng quan
  // (cột Product Type có bộ lọc riêng).
  const searchedSkus = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    let pool = kpiPreset ? allSkus.filter((s) => kpiPreset.skus.has(s.sku)) : allSkus;
    if (urlStatusFilter) pool = pool.filter((s) => statusKind(s.status) === urlStatusFilter);
    if (!q) return pool;
    return pool.filter(
      (s) =>
        s.sku.toLowerCase().includes(q) ||
        (s.asin || "").toLowerCase().includes(q) ||
        (s.product_type || "").toLowerCase().includes(q) ||
        (s.niche || "").toLowerCase().includes(q) ||
        (s.pic_idea || "").toLowerCase().includes(q)
    );
  }, [allSkus, deferredSearch, kpiPreset, urlStatusFilter]);

  const skus = useMemo(() => {
    const out = searchedSkus.filter((s) => passesColFilters(s, colFilters, year));
    if (!sort) return out;
    const sign = sort.dir === "asc" ? 1 : -1;
    return out
      .map((s) => ({ s, v: sortValue(s, sort.key) }))
      .sort((a, b) => {
        // Ô trống luôn nằm cuối, bất kể chiều sắp xếp
        if (a.v == null || b.v == null) return a.v == null ? (b.v == null ? 0 : 1) : -1;
        if (typeof a.v === "string" || typeof b.v === "string") return sign * String(a.v).localeCompare(String(b.v), "vi");
        return sign * (a.v - b.v);
      })
      .map((x) => x.s);
  }, [searchedSkus, colFilters, year, sort]);

  // Giá trị cho hộp lọc đang mở: các dòng đã qua bộ lọc cột khác, xếp theo giá trị thật (số / tháng), ô trống cuối
  const filterOptions = useMemo<FilterOption[]>(() => {
    if (!filterOpen) return [];
    const key = filterOpen.key;
    const m = new Map<string, { v: string | number | null; count: number }>();
    for (const s of searchedSkus) {
      if (!passesColFilters(s, colFilters, year, key)) continue;
      const label = filterLabel(s, key, year);
      const cur = m.get(label);
      if (cur) cur.count++;
      else m.set(label, { v: label === BLANK ? null : sortValue(s, key), count: 1 });
    }
    return Array.from(m.entries())
      .sort(([la, a], [lb, b]) => {
        if (a.v == null || b.v == null) return a.v == null ? (b.v == null ? 0 : 1) : -1;
        if (typeof a.v === "number" && typeof b.v === "number") return a.v - b.v;
        return String(a.v).localeCompare(String(b.v), "vi") || la.localeCompare(lb, "vi");
      })
      .map(([label, x]) => ({ label, count: x.count }));
  }, [filterOpen, searchedSkus, colFilters, year]);

  const months = useMemo(() => data?.months || [], [data]);

  // ===== TỔNG QUAN: listing theo tháng (tháng listing) =====
  const lastMonth = year < currentYear ? 12 : year > currentYear ? 0 : now.getMonth() + 1;

  const listing = useMemo(() => {
    const byMonth = new Map<string, Map<string, { n: number; von: number; hoanVon: number }>>();
    for (const s of baseSkus) {
      if (!s.listing_month.startsWith(String(year))) continue;
      const g = byMonth.get(s.listing_month) || new Map();
      const phoi = s.product_type || "(trống)";
      const cur = g.get(phoi) || { n: 0, von: 0, hoanVon: 0 };
      cur.n += 1;
      cur.von += s.von_hang;
      cur.hoanVon += derive(s).hoanVon;
      g.set(phoi, cur);
      byMonth.set(s.listing_month, g);
    }
    const maxM = Math.max(lastMonth, ...Array.from(byMonth.keys()).map(monthNum));
    const out: { month: string; n: number; von: number; hoanVon: number; rows: { phoi: string; n: number; von: number; hoanVon: number }[] }[] = [];
    for (let m = 1; m <= maxM; m++) {
      const key = `${year}-${String(m).padStart(2, "0")}`;
      const rows = Array.from((byMonth.get(key) || new Map()).entries())
        .map(([phoi, v]) => ({ phoi, ...v }))
        .sort((a, b) => b.von - a.von);
      out.push({
        month: key,
        rows,
        n: rows.reduce((a, r) => a + r.n, 0),
        von: rows.reduce((a, r) => a + r.von, 0),
        hoanVon: rows.reduce((a, r) => a + r.hoanVon, 0),
      });
    }
    return out;
  }, [baseSkus, year, lastMonth]);

  // ===== TỔNG QUAN: đánh giá theo tháng đánh giá =====
  const winMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const w of data?.winResults || []) map.set(`${w.eval_month}|${w.product_type}`, w.win_count);
    return map;
  }, [data]);

  const evals = useMemo(() => {
    const byMonth = new Map<string, Map<string, { n: number; suggest: number }>>();
    for (const s of evalPool) {
      if (!s.eval_month || !s.eval_month.startsWith(String(year))) continue;
      const g = byMonth.get(s.eval_month) || new Map();
      const phoi = s.product_type || "(trống)";
      const cur = g.get(phoi) || { n: 0, suggest: 0 };
      cur.n += 1;
      if (statusKind(s.status) === "win") cur.suggest += 1;
      g.set(phoi, cur);
      byMonth.set(s.eval_month, g);
    }
    return Array.from(byMonth.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([month, g]) => {
        const rows = Array.from(g.entries())
          .sort((a, b) => a[0].localeCompare(b[0]))
          .map(([phoi, v]) => ({ phoi, ...v, win: winMap.has(`${month}|${phoi}`) ? winMap.get(`${month}|${phoi}`)! : null }));
        // Tỉ lệ chỉ tính trên các phôi team đã điền — phôi chưa điền không kéo tỉ lệ xuống
        const done = rows.filter((r) => r.win != null);
        return {
          month,
          // Đến hạn = tháng đánh giá đã qua, hoặc tháng đang chạy mà team đã điền kết quả
          due: month < currentMonth || done.length > 0,
          rows,
          n: rows.reduce((a, r) => a + r.n, 0),
          suggest: rows.reduce((a, r) => a + r.suggest, 0),
          doneN: done.reduce((a, r) => a + r.n, 0),
          win: done.length ? done.reduce((a, r) => a + (r.win || 0), 0) : null,
        };
      });
  }, [evalPool, year, winMap, currentMonth]);

  const noEvalCount = useMemo(() => baseSkus.filter((s) => !s.eval_month).length, [baseSkus]);

  // Kỳ đánh giá = các tháng đánh giá đã đến hạn. Tháng chưa đến hạn không vào mục tiêu lẫn mẫu số.
  // n = SKU đến hạn · doneN = SKU đã có kết quả (team đã điền) · pendingN = đến hạn nhưng chưa điền (khác với "không WIN")
  const evalYear = useMemo(() => {
    const due = evals.filter((e) => e.due);
    const n = due.reduce((a, b) => a + b.n, 0);
    const doneN = due.reduce((a, b) => a + b.doneN, 0);
    const win = due.reduce((a, b) => a + (b.win || 0), 0);
    const notDueN = evals.filter((e) => !e.due).reduce((a, b) => a + b.n, 0);
    return { n, doneN, win, pendingN: n - doneN, notDueN };
  }, [evals]);

  // SKU đã đánh giá (mẫu số của Tỉ lệ WIN): tháng đánh giá trong năm, đã đến hạn, phôi đã điền kết quả WIN
  const _evalDoneSkus = useMemo(() => {
    const out = new Set<string>();
    for (const s of evalPool) {
      if (!s.eval_month || !s.eval_month.startsWith(String(year)) || s.eval_month > currentMonth) continue;
      if (winMap.has(`${s.eval_month}|${s.product_type || "(trống)"}`)) out.add(s.sku);
    }
    return out;
  }, [evalPool, year, currentMonth, winMap]);
  void _evalDoneSkus;

  // SKU WIN: tháng đánh giá trong năm, đã đến hạn, trạng thái WIN ("Phát triển")
  const evalWinSkus = useMemo(() => {
    const out = new Set<string>();
    for (const s of evalPool) {
      if (!s.eval_month || !s.eval_month.startsWith(String(year)) || s.eval_month >= currentMonth) continue;
      if (statusKind(s.status) === "win") out.add(s.sku);
    }
    return out;
  }, [evalPool, year, currentMonth]);

  // Bấm thẻ KPI → sang SKU Testing, lọc đúng các SKU của thẻ (bỏ các lọc cũ). Phôi đang chọn ở Tổng quan đi kèm.
  const jumpToSkus = (label: string, skus: Iterable<string>) => {
    const set = new Set(skus);
    const inTable = allSkus.filter((s) => set.has(s.sku)).length;
    setSearch("");
    setColFilters({});
    setSort(null);
    setKpiPreset({ scope: `${selectedStoreId}|${year}`, label: fPhoi ? `${label} · ${fPhoi}` : label, skus: set, outside: set.size - inTable });
    handleMode("skus");
  };


  // Bảng tháng: mở một tháng ra chia theo Phôi (mặc định) hoặc theo người (PIC Idea / PIC MKT / Design).
  // Số tổng của tháng giữ nguyên; chỉ các dòng con đổi cách gom. Theo người: WIN = số SKU "Phát triển" (chỉ xem, không điền).
  const [breakdown, setBreakdown] = useState<"phoi" | PersonRole>("phoi");
  const [peopleRole, setPeopleRole] = useState<PersonRole>("pic_idea");
  const pickBreakdown = (b: "phoi" | PersonRole) => {
    setBreakdown(b);
    if (b !== "phoi") setPeopleRole(b);
  };
  const byPerson = breakdown !== "phoi";
  const nameLabel = byPerson ? PERSON_ROLES.find((r) => r.key === breakdown)?.label : "Tên Phôi";
  const tableListing = useMemo(() => {
    if (breakdown === "phoi") return listing;
    const names = personNames(baseSkus, breakdown);
    return listing.map((b) => {
      const g = new Map<string, { n: number; von: number; hoanVon: number }>();
      for (const s of baseSkus) {
        if (s.listing_month !== b.month) continue;
        const k = names.get(personKey(s[breakdown]) || "(trống)") || "(chưa ghi tên)";
        const cur = g.get(k) || { n: 0, von: 0, hoanVon: 0 };
        cur.n += 1;
        cur.von += s.von_hang;
        cur.hoanVon += derive(s).hoanVon;
        g.set(k, cur);
      }
      return { ...b, rows: Array.from(g.entries()).map(([phoi, v]) => ({ phoi, ...v })).sort((x, y) => y.von - x.von) };
    });
  }, [listing, baseSkus, breakdown]);
  const tableEvals = useMemo(() => {
    if (breakdown === "phoi") return evals;
    const names = personNames(evalPool, breakdown);
    return evals.map((e) => {
      const g = new Map<string, { n: number; suggest: number }>();
      for (const s of evalPool) {
        if (s.eval_month !== e.month) continue;
        const k = names.get(personKey(s[breakdown]) || "(trống)") || "(chưa ghi tên)";
        const cur = g.get(k) || { n: 0, suggest: 0 };
        cur.n += 1;
        if (statusKind(s.status) === "win") cur.suggest += 1;
        g.set(k, cur);
      }
      const rows = Array.from(g.entries())
        .map(([phoi, v]) => ({ phoi, ...v, win: v.suggest as number | null }))
        .sort((x, y) => x.phoi.localeCompare(y.phoi));
      return { ...e, rows };
    });
  }, [evals, evalPool, breakdown]);

  // SKU của 1 dòng con trong bảng tháng: theo Phôi, hoặc theo người khi đang chia theo PIC Idea / PIC MKT / Design
  const groupSkus = (pool: KqkdEvalSku[], monthOf: (s: KqkdEvalSku) => string | null, month: string, name: string) => {
    const names = breakdown === "phoi" ? null : personNames(pool, breakdown);
    const groupOf = (s: KqkdEvalSku) =>
      names && breakdown !== "phoi"
        ? names.get(personKey(s[breakdown]) || "(trống)") || "(chưa ghi tên)"
        : s.product_type || "(trống)";
    return pool.filter((s) => monthOf(s) === month && groupOf(s) === name).map((s) => s.sku);
  };
  const jumpListingGroup = (month: string, name: string) =>
    jumpToSkus(`${name} · listing T${monthNum(month)}`, groupSkus(baseSkus, (s) => s.listing_month, month, name));
  const jumpEvalGroup = (month: string, name: string) =>
    jumpToSkus(`${name} · đánh giá T${monthNum(month)}`, groupSkus(evalPool, (s) => s.eval_month, month, name));

  // Một bảng chung theo tháng: phần Listing (SKU listing tháng đó) + phần Đánh giá (SKU đến hạn đánh giá tháng đó).
  // Dòng phôi = hợp các phôi của hai phần; phần nào không có phôi đó thì để trống. Tháng trống liền nhau gộp một dòng.
  const mergedRows = useMemo(() => {
    type L = (typeof tableListing)[number];
    type E = (typeof tableEvals)[number];
    type Row = { kind: "month"; month: string; l?: L; e?: E; phoi: string[] } | { kind: "empty"; from: number; to: number };
    const maxM = Math.max(lastMonth, ...tableListing.map((b) => monthNum(b.month)), ...tableEvals.map((e) => monthNum(e.month)));
    const out: Row[] = [];
    for (let m = 1; m <= maxM; m++) {
      const key = `${year}-${String(m).padStart(2, "0")}`;
      const l = tableListing.find((b) => b.month === key && b.n);
      const e = tableEvals.find((x) => x.month === key);
      const last = out[out.length - 1];
      if (!l && !e) {
        if (last?.kind === "empty" && last.to === m - 1) last.to = m;
        else out.push({ kind: "empty", from: m, to: m });
        continue;
      }
      const phoi = Array.from(new Set([...(l?.rows.map((r) => r.phoi) || []), ...(e?.rows.map((r) => r.phoi) || [])]));
      out.push({ kind: "month", month: key, l, e, phoi });
    }
    return out;
  }, [tableListing, tableEvals, lastMonth, year]);

  // Nút "Xem tất cả / Thu gọn" chỉ xét các tháng đang hiện trên bảng (tháng hiện tại có thể chưa có dòng)
  const anyMonthOpen = mergedRows.some((r) => r.kind === "month" && openMonths.has(r.month));

  const statusParts = useMemo<StatusPartItem[]>(() => {
    const c = { win: 0, test: 0, loss: 0 };
    for (const s of baseSkus) c[statusKind(s.status)] += 1;
    return [
      { key: "win", label: "WIN", n: c.win, color: C_GOOD },
      { key: "test", label: "Đang test", n: c.test, color: C_TEST },
      { key: "loss", label: "Hủy", n: c.loss, color: "#cbd5e1" },
    ];
  }, [baseSkus]);

  const listingYear = useMemo(
    () => ({
      n: listing.reduce((a, b) => a + b.n, 0),
      von: listing.reduce((a, b) => a + b.von, 0),
      hoanVon: listing.reduce((a, b) => a + b.hoanVon, 0),
    }),
    [listing]
  );

  // ===== SKU TESTING: dòng tổng =====
  // Số phôi = số Product Type khác nhau (bỏ trống) trong danh sách đang lọc / toàn bộ
  const phoiCount = useMemo(() => {
    const count = (list: KqkdSku[]) => new Set(list.map((s) => s.product_type?.trim()).filter(Boolean)).size;
    return { shown: count(skus), all: count(allSkus) };
  }, [skus, allSkus]);

  const totals = useMemo(() => {
    let von = 0, revenue = 0, quantity = 0, basecost = 0, ads = 0, profit = 0, hoanVon = 0, qtyDi = 0, ton = 0, tonValue = 0;
    let hasTon = false;
    let hasTonValue = false;
    for (const s of skus) {
      const d = derive(s);
      von += s.von_hang;
      revenue += s.revenue;
      quantity += s.quantity;
      basecost += d.basecost;
      ads += s.ads_fee;
      profit += s.profit;
      hoanVon += d.hoanVon;
      qtyDi += s.qty_di;
      if (s.ton_kho != null) {
        ton += s.ton_kho;
        hasTon = true;
      }
      if (d.tonValue != null) {
        tonValue += d.tonValue;
        hasTonValue = true;
      }
    }
    const byMonth = new Map<string, { cell: MonthCell; cost: number }>();
    for (const { month } of months) {
      const cell = { revenue: 0, quantity: 0, ads_fee: 0, profit: 0 };
      let cost = 0;
      for (const s of skus) {
        const c = s.months[month];
        if (!c) continue;
        cell.revenue += c.revenue;
        cell.quantity += c.quantity;
        cell.ads_fee += c.ads_fee;
        cell.profit += c.profit;
        cost += c.quantity * (s.unit_cost || 0);
      }
      byMonth.set(month, { cell, cost });
    }
    return { von, revenue, quantity, basecost, ads, profit, hoanVon, qtyDi, ton: hasTon ? ton : null, tonValue: hasTonValue ? tonValue : null, byMonth };
  }, [skus, months]);

  // Cột theo tháng chỉ dùng để tính toán, không hiển thị trên bảng (bật lại: SHOW_MONTH_COLS = true)
  const tableMonths = SHOW_MONTH_COLS ? months : [];
  const monthMetrics = metric === "all" ? METRICS : METRICS.filter((m) => m.key === metric);
  const totalMetric = (month: string, mt: Metric) => {
    const t = totals.byMonth.get(month);
    if (!t) return null;
    if (mt === "roi") return ratio(t.cell.profit, t.cost);
    return cellMetric(t.cell, mt, null);
  };

  const selectCls = "h-8 cursor-pointer rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800 focus:outline-hidden";
  // Bộ lọc đang bật thì tô xanh để nhìn là biết đang lọc gì
  const filterCls = (value: string) =>
    `h-8 cursor-pointer rounded-lg border px-2.5 text-xs font-semibold focus:outline-hidden ${
      value ? "border-blue-400 bg-blue-50 text-blue-800" : "border-slate-300 bg-white text-slate-800"
    }`;
  const phoiSelect = (
    <select id="kqkd-phoi" aria-label="Tên Phôi" value={fPhoi} onChange={(e) => setFPhoi(e.target.value)} className={filterCls(fPhoi)}>
      <option value="">Phôi: tất cả</option>
      {phoiOptions.map((p) => (
        <option key={p} value={p}>
          {p}
        </option>
      ))}
    </select>
  );

  return (
    <div className="flex h-full w-full flex-col gap-2 overflow-auto p-2 font-sans">
      <HeaderTips />
      <AccountingFreshness view="testing" storeIds={isAllStores ? stores.map((st) => st.id) : [selectedStoreId]} channel="FBA" enabled={Boolean(selectedStoreId) && !loadingStores} showStock={mode === "skus" && baseSkus.some((sku) => sku.ton_kho != null)} />
      {/* TOOLBAR — tầng 1: bối cảnh (store · năm · chế độ) · tầng 2 (SKU Testing): tìm + lọc · tuỳ chọn hiển thị */}
      <div className="flex shrink-0 flex-col divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center gap-2 p-2">
          <StoreSelect
            id="kqkd-store-select"
            stores={stores}
            value={selectedStoreId}
            onChange={handleStoreSelect}
            loading={loadingStores}
            allOption={{ id: ALL_STORES, name: "All" }}
            size="sm"
          />

          {/* Năm + tháng listing trong một bộ chọn (như SKU Monthly): mũi tên đổi năm, "Cả năm" hoặc bấm tháng đầu → tháng cuối, Apply */}
          <div className="flex items-center gap-1" title="Năm + tháng listing">
            <MonthRangePicker
              value={
                fFrom
                  ? { year: Number(fFrom.slice(0, 4)), from: monthNum(fFrom), to: fTo && fTo !== fFrom ? monthNum(fTo) : null }
                  : { year, from: "all", to: null }
              }
              allowAllYear
              minYear={2024}
              onChange={(v) => {
                if (v.from === "all") {
                  if (v.year !== year) setYear(v.year);
                  setFFrom("");
                  setFTo("");
                  return;
                }
                // Cohort theo năm listing: chọn tháng ở năm khác thì đổi năm, tháng cuối vượt năm thì cắt ở T12
                const from = ym2(v.year, v.from);
                const to = v.to == null ? "" : v.toYear && v.toYear > v.year ? ym2(v.year, 12) : ym2(v.year, v.to);
                if (v.year !== year) setYear(v.year);
                setFFrom(from);
                setFTo(to);
              }}
            />
            {fFrom && (
              <button
                type="button"
                onClick={() => {
                  setFFrom("");
                  setFTo("");
                }}
                className="grid h-8 w-8 cursor-pointer place-items-center rounded-lg text-slate-500 hover:bg-slate-100"
                aria-label="Bỏ lọc tháng"
                title="Bỏ lọc tháng (cả năm)"
              >
                <XIcon size={11} weight="bold" />
              </button>
            )}
          </div>

          <span className="mx-0.5 hidden h-5 w-px bg-slate-200 sm:block" aria-hidden />

          <div className="relative flex h-8 items-center rounded-lg border border-slate-300 bg-slate-100/90 p-0.5 shadow-2xs">
            {(
              [
                { key: "overview", label: "Tổng quan tháng" },
                { key: "skus", label: "SKU Testing" },
              ] as const
            ).map((o) => {
              const isActive = mode === o.key;
              return (
                <button
                  key={o.key}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => handleMode(o.key)}
                  className={`relative z-10 cursor-pointer rounded-md px-3.5 py-1 text-xs font-bold select-none transition-colors duration-150 ${
                    isActive ? "text-white" : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {isActive && (
                    <AnimatedTabPill
                      layoutId="kqkd-mode-pill"
                      className="bg-blue-600 shadow-xs rounded-md"
                    />
                  )}
                  <span className="relative z-10">{o.label}</span>
                </button>
              );
            })}
          </div>

          {mode === "overview" && rawSkus.length > 0 && phoiSelect}

          <button
            type="button"
            onClick={() => load(true)}
            disabled={loading || !selectedStoreId}
            className="ml-auto flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50"
          >
            <ArrowClockwiseIcon size={14} className={loading ? "animate-spin text-amber-600" : "text-slate-600"} />
            <span>Làm mới</span>
          </button>
        </div>

        {mode === "skus" && rawSkus.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 bg-slate-50/60 p-2">
            <div className="relative w-56 transition-all duration-200 focus-within:w-72">
              <MagnifyingGlassIcon size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                id="kqkd-search"
                type="text"
                placeholder="Tìm SKU, ASIN, phôi..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className={`h-8 w-full rounded-lg border bg-white pl-7 pr-5 text-xs font-medium text-slate-800 placeholder-slate-400 outline-hidden focus:border-blue-500 ${search ? "border-blue-400" : "border-slate-300"}`}
              />
              {search && (
                <button type="button" onClick={() => setSearch("")} className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600" aria-label="Xoá tìm kiếm">
                  <XIcon size={10} />
                </button>
              )}
            </div>

            {kpiPreset && (() => {
              // Mở từ KPI kinh doanh: chưa biết SKU nào nằm ngoài bảng lúc tạo lọc → đếm theo dữ liệu đã tải
              const outside = kpiPreset.outside >= 0 ? kpiPreset.outside : kpiPreset.skus.size - allSkus.filter((s) => kpiPreset.skus.has(s.sku)).length;
              return (
              <span
                className="animate-in fade-in zoom-in-95 duration-150 inline-flex h-8 items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 pl-2.5 pr-1 text-xs font-semibold text-blue-800"
                title={outside ? `${outside} SKU listing năm trước không có trong bảng SKU Testing (chỉ có ở phần đánh giá)` : undefined}
              >
                Từ {kpiPreset.from || "Tổng quan"}: {kpiPreset.label} ({kpiPreset.skus.size - outside}
                {outside ? ` + ${outside} SKU năm trước` : ""})
                <button
                  type="button"
                  onClick={() => {
                    // Bỏ lọc và quay lại Tổng quan tháng
                    setKpiPreset(null);
                    handleMode("overview");
                  }}
                  className="grid h-6 w-6 cursor-pointer place-items-center rounded-md hover:bg-blue-100"
                  aria-label="Bỏ lọc, quay lại Tổng quan tháng"
                  title="Bỏ lọc, quay lại Tổng quan tháng"
                >
                  <XIcon size={10} weight="bold" />
                </button>
              </span>
              );
            })()}
            <span className="text-[11px] font-medium text-slate-400">Bấm tên cột để lọc / sắp xếp</span>
            {(activeFilters > 0 || sort) && (
              <button
                type="button"
                onClick={() => {
                  clearFilters();
                  setSort(null);
                }}
                className="animate-in fade-in zoom-in-95 duration-150 flex h-8 cursor-pointer items-center gap-1 rounded-lg px-2 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-50"
              >
                <XIcon size={11} weight="bold" />
                Xoá lọc{activeFilters ? ` (${activeFilters})` : ""}
              </button>
            )}

            {SHOW_MONTH_COLS && (
            <label htmlFor="kqkd-metric" className="ml-auto flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
              Cột tháng
              <select id="kqkd-metric" aria-label="Chỉ số theo tháng" value={metric} onChange={(e) => setMetric(e.target.value as Metric | "all")} className={selectCls}>
                {METRICS.map((m) => (
                  <option key={m.key} value={m.key}>
                    {m.label}
                  </option>
                ))}
                <option value="all">Tất cả chỉ số</option>
              </select>
            </label>
            )}
          </div>
        )}
      </div>

      {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">{error}</div>}

      <div className="relative flex min-h-[420px] flex-1 flex-col overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
        <AccountingTopProgressBar loading={loading} variant="indigo" />

        {loading && !data && <KqkdSkeleton />}

        {!loading && data && rawSkus.length > 0 && allSkus.length === 0 && (
          <div className="flex flex-1 items-center justify-center p-10 text-sm text-slate-500">Không có SKU listing trong khoảng tháng đã chọn</div>
        )}

        {!loading && data && rawSkus.length === 0 && (
          <div className="flex flex-1 items-center justify-center p-10 text-sm text-slate-500">
            Không có SKU listing năm {year}
          </div>
        )}

        {/* TỔNG QUAN THÁNG */}
        {mode === "overview" && rawSkus.length > 0 && (
          <AccountingViewTransition transitionKey="overview" className="flex-1 overflow-auto bg-slate-50">
            <div className="grid grid-cols-2 gap-3 p-3 pb-0 md:grid-cols-3 xl:grid-cols-6">
              <Kpi
                label="Số lượng SKU"
                value={fmtInt(listingYear.n)}
                sub={`Listing ${year}`}
                onClick={() => jumpToSkus(`SKU listing ${year}`, baseSkus.map((s) => s.sku))}
                clickTitle="Xem các SKU này ở SKU Testing"
              />
              <Kpi
                onClick={() => jumpToSkus(`SKU listing ${year}`, baseSkus.map((s) => s.sku))}
                clickTitle="Xem các SKU này ở SKU Testing"
                label="Tổng vốn test"
                value={usd0.format(listingYear.von)}
                sub={`Hoàn vốn ${fmtPct(ratio(listingYear.hoanVon, listingYear.von)) || "0%"}`}
              />
              {(() => {
                // Revenue / Profit cả đời của các SKU listing trong năm (theo bộ lọc phôi)
                const rev = baseSkus.reduce((a, s) => a + s.revenue, 0);
                const ads = baseSkus.reduce((a, s) => a + s.ads_fee, 0);
                const profit = baseSkus.reduce((a, s) => a + s.profit, 0);
                const margin = ratio(profit, rev);
                return (
                  <>
                    <Kpi
                      label="Revenue"
                      value={usd0.format(rev)}
                      sub={`TACoS ${fmtPct(ratio(-ads, rev)) || "0%"}`}
                      onClick={() => jumpToSkus(`SKU listing ${year}`, baseSkus.map((s) => s.sku))}
                      clickTitle="Xem các SKU này ở SKU Testing"
                    />
                    <Kpi
                      onClick={() => jumpToSkus(`SKU listing ${year}`, baseSkus.map((s) => s.sku))}
                      clickTitle="Xem các SKU này ở SKU Testing"
                      label="Profit"
                      value={usd0.format(profit)}
                      valueClass={profit < 0 ? "text-red-600" : undefined}
                      sub={`Biên lợi nhuận ${fmtPct(margin) || "0%"}`}
                    />
                  </>
                );
              })()}
              <Kpi
                onClick={evalWinSkus.size ? () => jumpToSkus(`SKU WIN ${year}`, evalWinSkus) : undefined}
                clickTitle="Xem các SKU WIN ở SKU Testing"
                label="SKU WIN (KQ thực tế)"
                value={evalYear.doneN ? `${fmtInt(evalYear.win)}/${fmtInt(evalYear.doneN)}` : "—"}
                sub={evalYear.pendingN ? `${evalYear.pendingN} SKU chưa điền` : "Đã đánh giá"}
              />
              {(() => {
                const r = ratio(evalYear.win, evalYear.doneN);
                return (
                  <Kpi
                    onClick={evalWinSkus.size ? () => jumpToSkus(`SKU WIN ${year}`, evalWinSkus) : undefined}
                    clickTitle="Xem các SKU WIN ở SKU Testing"
                    label="Tỉ lệ WIN"
                    value={r != null ? fmtPct(r) : "—"}
                    highlight={r != null && r >= WIN_TARGET_RATE}
                  />
                );
              })()}
            </div>

            <div className="grid grid-cols-1 gap-3 p-3 xl:grid-cols-[2fr_1fr]">
              <WinChart
                items={MONTHS_12.map((m) => {
                  const e = evals.find((x) => monthNum(x.month) === m);
                  if (!e) return { month: m, target: null, win: null, rate: null, tip: `Tháng ${m}: không có SKU đánh giá` };
                  if (!e.due) return { month: m, n: e.n, target: null, win: null, rate: null, note: "chưa đến hạn", tip: `Tháng ${m}: ${e.n} SKU, chưa đến hạn đánh giá` };
                  const target = e.n * WIN_TARGET_RATE;
                  if (e.win != null) {
                    const r = ratio(e.win, e.doneN);
                    return {
                      month: m,
                      n: e.n,
                      doneN: e.doneN,
                      target,
                      win: e.win,
                      rate: r,
                      tip: `Tháng ${m}: ${e.win}/${e.doneN} SKU WIN / SKU đã đánh giá = ${fmtPct(r)} · mục tiêu ${fmtTarget(target)} (${Math.round(WIN_TARGET_RATE * 100)}% × ${e.n})${e.doneN < e.n ? ` · ${e.n - e.doneN} SKU chưa điền` : ""}`,
                    };
                  }
                  return {
                    month: m,
                    n: e.n,
                    target,
                    win: null,
                    rate: null,
                    note: undefined,
                    tip: `Tháng ${m}: ${e.n} SKU đến hạn, chưa điền kết quả · mục tiêu ${fmtTarget(target)}`,
                  };
                })}
              />
              <StatusDonut
                parts={statusParts}
                onSelect={(key, label) => {
                  const skus = baseSkus.filter((s) => statusKind(s.status) === key).map((s) => s.sku);
                  if (skus.length) jumpToSkus(`Trạng thái: ${label}`, skus);
                }}
              />
            </div>

            <section className="mx-3 mb-3 overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-2xs">
              <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-[17px] font-bold text-slate-900">Theo tháng</h3>
                  <div className="ml-2 inline-flex rounded-lg border border-slate-300 bg-slate-100 p-0.5">
                    {([{ key: "phoi", label: "Phôi" }, ...PERSON_ROLES] as const).map((o) => (
                      <button
                        key={o.key}
                        type="button"
                        aria-pressed={breakdown === o.key}
                        onClick={() => pickBreakdown(o.key)}
                        className={`relative z-10 cursor-pointer rounded-md px-2.5 py-0.5 text-[11px] font-bold select-none transition-colors duration-150 ${
                          breakdown === o.key ? "text-blue-900" : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        {breakdown === o.key && <AnimatedTabPill layoutId="kqkd-breakdown-pill" className="rounded-md bg-white shadow-xs border border-slate-300" />}
                        <span className="relative z-10">{o.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setOpenMonths(() =>
                      anyMonthOpen ? new Set() : new Set(mergedRows.flatMap((r) => (r.kind === "month" ? [r.month] : [])))
                    )
                  }
                  className="cursor-pointer rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 shadow-2xs transition-all duration-150 hover:bg-slate-50 hover:text-slate-900 active:scale-95"
                >
                  {anyMonthOpen ? "Thu gọn tất cả" : "Xem tất cả theo phôi"}
                </button>
              </div>
              {/* table-fixed + colgroup: độ rộng cột cố định, mở/đóng tháng không làm bảng co giãn */}
              {/* Đường giữa tên cột và dòng Tổng: kẻ thường (bỏ nét đậm chung của lưới đen) */}
              <table className="acc-sku-testing-table acc-kqkd-big w-full min-w-[960px] table-fixed border-collapse text-[13px] [&_td]:py-2.5 [&_td]:!text-[13px] [&_thead_th]:![border-bottom-width:1px]">
                <colgroup>
                  <col className="w-[6%]" />
                  <col className="w-[16%]" />
                  <col className="w-[7%]" />
                  <col className="w-[10%]" />
                  <col className="w-[9%]" />
                  <col className="w-[16%]" />
                  <col className="w-[7%]" />
                  <col className="w-[8%]" />
                  <col className="w-[10%]" />
                  <col className="w-[11%]" />
                </colgroup>
                <thead>
                  <tr>
                    <th rowSpan={2} data-kq-tip={TIP.ov_month} className={`${TH} text-left align-bottom bg-slate-200 !text-black font-black`}>Tháng</th>
                    <th colSpan={4} data-kq-tip={TIP.ov_rd} className={`${TH_BASE} ${SEP} text-center bg-blue-300 !text-black font-black text-[13.5px] uppercase tracking-wide`}>R&amp;D Testing</th>
                    <th colSpan={5} data-kq-tip={TIP.ov_eval} className={`${TH_BASE} ${SEP} text-center bg-emerald-300 !text-black font-black text-[13.5px] uppercase tracking-wide`}>Đánh giá SKU WIN</th>
                  </tr>
                  <tr>
                    <th data-kq-tip={TIP.ov_rd_name} className={`${TH_BASE} ${SEP} text-left bg-blue-200 !text-black font-bold`}>{nameLabel}</th>
                    <th data-kq-tip={TIP.ov_rd_n} className={`${TH_BASE} text-right bg-blue-200 !text-black font-bold`}>Số SKU</th>
                    <th data-kq-tip={TIP.ov_rd_von} className={`${TH_BASE} text-right bg-blue-200 !text-black font-bold`}>Vốn test</th>
                    <th data-kq-tip={TIP.ov_rd_hoan} className={`${TH_BASE} text-right bg-blue-200 !text-black font-bold`}>% Hoàn vốn</th>
                    <th data-kq-tip={TIP.ov_eval_name} className={`${TH_BASE} ${SEP} text-left bg-emerald-200 !text-black font-bold`}>{nameLabel}</th>
                    <th data-kq-tip={TIP.ov_eval_n} className={`${TH_BASE} text-right bg-emerald-200 !text-black font-bold`}>Số SKU</th>
                    <th data-kq-tip={TIP.ov_eval_target} className={`${TH_BASE} text-right bg-emerald-200 !text-black font-bold`}>Mục tiêu</th>
                    <th data-kq-tip={TIP.ov_eval_win} className={`${TH_BASE} text-right bg-emerald-200 !text-black font-bold`}>WIN thực tế</th>
                    <th data-kq-tip={TIP.ov_eval_rate} className={`${TH_BASE} text-center bg-emerald-200 !text-black font-bold`}>Tỉ lệ WIN</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="bg-emerald-200/90 border-y-2 border-emerald-400 [&>td]:!font-black [&>td]:!text-black">
                    <td className={`${TDL} font-bold`}>Tổng</td>
                    <td className={`${TDL} ${SEP}`} />
                    <td className={`${TD} font-semibold`}>{listingYear.n}</td>
                    <td className={`${TD} font-semibold`}>{fmtUsd(listingYear.von)}</td>
                    <td className={`${TD} font-semibold`}>
                      <PctBar v={ratio(listingYear.hoanVon, listingYear.von)} />
                    </td>
                    <td className={`${TDL} ${SEP}`} />
                    <td className={`${TD} font-semibold`} title="SKU thuộc các tháng đánh giá đã đến hạn">
                      {evalYear.n || ""}
                    </td>
                    <td className={`${TD} font-semibold`}>{evalYear.n ? fmtTarget(evalYear.n * WIN_TARGET_RATE) : ""}</td>
                    <td className={`${TD} font-semibold`} title={evalYear.pendingN ? `${evalYear.pendingN} SKU chưa điền kết quả` : undefined}>
                      {evalYear.doneN ? evalYear.win : ""}
                    </td>
                    <td className={`${TD} text-center font-semibold`}>
                      <RatePill v={ratio(evalYear.win, evalYear.doneN)} total />
                    </td>
                  </tr>
                  {mergedRows.map((row, idx) => {
                    // Dòng xen kẽ màu cho dễ dò theo hàng
                    const stripe = idx % 2 === 1 ? "bg-slate-50/80" : "bg-white";
                    if (row.kind === "empty")
                      return (
                        <tr key={`e${row.from}`} className={stripe}>
                          <td className={`${TDL} pl-8 font-semibold !text-slate-500`}>T{row.from === row.to ? row.from : `${row.from}–T${row.to}`}</td>
                          <td colSpan={4} className={`${TDL} ${SEP} !text-center !text-slate-400`}>
                            Không có
                          </td>
                          <td colSpan={5} className={`${TDL} ${SEP} !text-center !text-slate-400`}>
                            Không có
                          </td>
                        </tr>
                      );
                    const { l, e } = row;
                    const rate = e && e.win != null ? ratio(e.win, e.doneN) : null;
                    const open = openMonths.has(row.month);
                    // Hai khối độc lập (như Excel): mỗi bên tự liệt kê phôi của mình, dòng i bên trái không liên quan dòng i bên phải
                    const lRows = l?.rows ?? [];
                    const eRows = e?.rows ?? [];
                    const childN = Math.max(lRows.length, eRows.length);
                    return (
                      <Fragment key={row.month}>
                        <tr
                          // Tháng đóng: các dòng phôi ẩn (cao 0) nằm giữa viền dưới tháng này và viền trên tháng sau → 2 nét chồng
                          // thành đường đậm. Bỏ viền dưới của tháng đóng để chỉ còn 1 nét mảnh; tháng mở thì kẻ đậm viền trên.
                          className={`cursor-pointer transition-colors duration-150 hover:!bg-amber-50/60 ${
                            open
                              ? "bg-blue-50 [&>td]:!font-bold [&>td]:!text-slate-900 [&>td]:!border-t-2"
                              : `${stripe} ${childN > 0 ? "[&>td:not([rowspan])]:!border-b-0" : ""}`
                          }`}
                          onClick={() => toggleMonth(row.month)}
                        >
                          <td
                            rowSpan={childN + 1}
                            className={`${TDL} font-semibold ${open ? "!align-top border-l-4 border-l-blue-500 bg-blue-50" : ""}`}
                          >
                            <span className="inline-flex items-center gap-1.5">
                              <CaretRightIcon
                                size={12}
                                className={`transition-transform duration-200 ease-out shrink-0 ${open ? "rotate-90 text-blue-600 font-bold" : "text-slate-400"}`}
                              />
                              T{monthNum(row.month)}
                            </span>
                          </td>
                          {l ? (
                            <>
                              <td className={`${TDL} ${SEP} ${open ? "" : "!text-slate-700"}`}>{open ? (byPerson ? "" : `${lRows.length} phôi`) : "Tất cả"}</td>
                              <td className={TD}>{l.n}</td>
                              <td className={TD}>{fmtUsd(l.von)}</td>
                              <td className={TD}>
                                <PctBar v={ratio(l.hoanVon, l.von)} />
                              </td>
                            </>
                          ) : (
                            <td colSpan={4} className={`${TDL} ${SEP} !text-center`}>
                              <span className="font-normal text-slate-400">Không có</span>
                            </td>
                          )}
                          {e ? (
                            <>
                              <td className={`${TDL} ${SEP} ${open ? "" : "!text-slate-700"}`}>{open ? (byPerson ? "" : `${eRows.length} phôi`) : "Tất cả"}</td>
                              <td className={`${TD} ${!e.due ? "!text-slate-400" : ""}`}>{e.n}</td>
                              <td className={`${TD} ${!e.due ? "!text-slate-400" : ""}`}>{fmtTarget(e.n * WIN_TARGET_RATE)}</td>
                              <td className={TD} title={e.due && e.win != null && e.doneN < e.n ? `${e.n - e.doneN} SKU chưa điền kết quả` : undefined}>
                                {!e.due ? (
                                  <span className="text-[11px] text-slate-400">chưa đến hạn</span>
                                ) : e.win != null ? (
                                  e.win
                                ) : (
                                  <span className="text-[11px] font-semibold text-amber-700">chưa điền</span>
                                )}
                              </td>
                              <td className={`${TD} text-center`}>{rate != null && <RatePill v={rate} />}</td>
                            </>
                          ) : (
                            <td colSpan={5} className={`${TDL} ${SEP} !text-center`}>
                              <span className="font-normal text-slate-400">Không có</span>
                            </td>
                          )}
                        </tr>
                        {Array.from({ length: childN }, (_, pi) => {
                          const lr = lRows[pi];
                          const er = eRows[pi];
                          const last = pi === childN - 1;
                          // Dòng con luôn có trong bảng, đóng thì cao 0 — mở ra trượt xuống mượt
                          const cell = `!p-0 ${open ? "" : "!border-y-0"}`;
                          const blank = (span: number) => (
                            <td colSpan={span} className={`${TDL} ${SEP} ${cell}`}>
                              <Slide open={open}>{"\u00a0"}</Slide>
                            </td>
                          );
                          // Bấm dòng con (1 phôi / 1 người) → sang SKU Testing lọc đúng các SKU đó
                          const goL = open && lr ? () => jumpListingGroup(row.month, lr.phoi) : undefined;
                          const goR = open && er && e ? () => jumpEvalGroup(e.month, er.phoi) : undefined;
                          const click = (go?: () => void) =>
                            go ? { onClick: go, title: "Xem các SKU này ở SKU Testing", className: "cursor-pointer" } : { className: "" };
                          const name = (text: string, go?: () => void) => (
                            <td onClick={go} className={`${TDL} ${SEP} ${cell} ${go ? "cursor-pointer hover:!text-blue-700 hover:underline" : ""}`}>
                              <Slide open={open} className="truncate pl-5" >
                                <span className="mr-2 inline-block h-1.5 w-1.5 rounded-full bg-slate-300 align-middle" />
                                <span title={go ? `${text} — bấm để xem các SKU ở SKU Testing` : text}>{text}</span>
                              </Slide>
                            </td>
                          );
                          return (
                            <tr
                              key={pi}
                              aria-hidden={!open}
                              className={`bg-white transition-colors duration-150 hover:!bg-amber-50/50 [&_td]:!text-slate-600 ${
                                open && last ? "[&_td]:border-b-2 [&_td]:border-b-blue-200" : ""
                              }`}
                            >
                              {lr ? (
                                <>
                                  {name(lr.phoi, goL)}
                                  <td onClick={goL} className={`${TD} ${cell} ${click(goL).className}`}>
                                    <Slide open={open}>{lr.n}</Slide>
                                  </td>
                                  <td onClick={goL} className={`${TD} ${cell} ${click(goL).className}`}>
                                    <Slide open={open}>{fmtUsd(lr.von)}</Slide>
                                  </td>
                                  <td onClick={goL} className={`${TD} ${cell} ${click(goL).className}`}>
                                    <Slide open={open}>
                                      <PctBar v={ratio(lr.hoanVon, lr.von)} />
                                    </Slide>
                                  </td>
                                </>
                              ) : (
                                blank(4)
                              )}
                              {er && e ? (
                                <>
                                  {name(er.phoi, goR)}
                                  <td onClick={goR} className={`${TD} ${cell} ${click(goR).className}`}>
                                    <Slide open={open}>{er.n}</Slide>
                                  </td>
                                  <td onClick={goR} className={`${TD} ${cell} ${click(goR).className}`}>
                                    <Slide open={open}>{fmtTarget(er.n * WIN_TARGET_RATE)}</Slide>
                                  </td>
                                  <td className={`${TD} ${cell}`}>
                                    <Slide open={open} className="!py-1.5">
                                      {byPerson ? (
                                        e.due ? er.win : <span className="text-[11px] text-slate-400">chưa đến hạn</span>
                                      ) : (
                                        <WinInput
                                          key={`${e.month}|${er.phoi}|${er.win ?? ""}`}
                                          value={er.win}
                                          max={er.n}
                                          suggest={er.suggest}
                                          disabled={!open || !canEdit || !e.due}
                                          saving={savingWin === `${e.month}|${er.phoi}`}
                                          onCommit={(v) => saveWin(e.month, er.phoi, v)}
                                        />
                                      )}
                                    </Slide>
                                  </td>
                                  <td onClick={goR} className={`${TD} text-center ${cell} ${click(goR).className}`}>
                                    <Slide open={open}>
                                      <RatePill v={er.win != null && (!byPerson || e.due) ? ratio(er.win, er.n) : null} />
                                    </Slide>
                                  </td>
                                </>
                              ) : (
                                blank(5)
                              )}
                            </tr>
                          );
                        })}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
              {noEvalCount > 0 && <p className="px-3 py-2 text-[11px] text-slate-600">{noEvalCount} SKU chưa có tháng đánh giá</p>}
            </section>

            {/* Từng store: bảng PIC IDEA như cũ. All: cùng bảng đó, thêm chọn nhóm Team / Store / R&D / Phôi / Ngách + khung tháng–năm */}
            {isAllStores ? (
              <KqkdStats
                stores={stores}
                skus={baseSkus}
                currentMonth={currentMonth}
                onJump={jumpToSkus}
                ranks={rndRanks}
                rankKpis={rankKpis}
                canEditRank={canEditRank}
                savingRank={savingRank}
                savingRankKpis={savingRankKpis}
                onSaveRank={saveRank}
                onSaveRankKpis={saveRankKpis}
              />
            ) : (
              <KqkdPeople
                skus={baseSkus}
                currentMonth={currentMonth}
                role={peopleRole}
                onJump={jumpToSkus}
                ranks={rndRanks}
                rankKpis={rankKpis}
                canEditRank={canEditRank}
                savingRank={savingRank}
                savingRankKpis={savingRankKpis}
                onSaveRank={saveRank}
                onSaveRankKpis={saveRankKpis}
              />
            )}
          </AccountingViewTransition>
        )}

        {/* SKU TESTING */}
        {mode === "skus" && rawSkus.length > 0 && (
          <AccountingViewTransition transitionKey="skus" className="flex-1 overflow-auto scrollbar-thin">
            {/* border-separate: tiêu đề dính (sticky) mang theo viền của ô — border-collapse để lại khe trong suốt giữa các dòng khi cuộn.
                Bỏ viền trên/trái của từng ô để không bị viền đôi; giữ vạch dọc đậm (kq-sep) đầu mỗi nhóm cột. */}
            <table className="acc-sku-testing-table min-w-max border-separate border-spacing-0 text-xs [&_td]:!border-black [&_th]:!border-black [&_td]:border-t-0 [&_th]:border-t-0 [&_td:not(.kq-sep)]:border-l-0 [&_th:not(.kq-sep)]:border-l-0 [&_thead_tr:last-child>td]:border-b-2 [&_thead_tr:last-child>td]:border-b-slate-300">
              <thead className="sticky top-0 z-20">
                <tr>
                  <th colSpan={3} className={`${TH_BASE} text-left bg-[#FF8C00] !text-black !border-black !border-t !border-l sticky left-0 z-30`}>Thông tin cơ bản</th>
                  <th colSpan={6} className={`${TH_BASE} bg-[#FF8C00] !border-black !border-t`} />
                  <th colSpan={11} className={`${TH_BASE} ${SEP} text-left bg-blue-200 !text-blue-900`}>Life time</th>
                  {tableMonths.map((m, mi) => (
                    <th
                      key={m.month}
                      colSpan={monthMetrics.length}
                      className={`${TH_BASE} ${SEP} text-left ${mi % 2 ? "bg-amber-200 !text-amber-900" : "bg-violet-200 !text-violet-900"}`}
                      title={m.source === "closed" ? "Số đã chốt sổ tháng" : "Tính từ dữ liệu ngày (chưa chốt sổ)"}
                    >
                      {monthLabel(m.month)}
                      {m.month >= currentMonth && <span className="ml-1 font-normal text-slate-400">tạm tính</span>}
                    </th>
                  ))}
                </tr>
                <tr>
                  <th data-kq-tip={TIP.stt} className={`${TH_BASE} bg-[#FF8C00] !text-black !border-black !border-l sticky left-0 z-30 w-[36px] min-w-[36px] max-w-[36px] !px-1 text-center`}>STT</th>
                  <FilterTh k="product_type" tip={TIP.product_type} sort={sort} filters={colFilters} onOpen={openFilter} align="left" className={`${TH_BASE} bg-[#FF8C00] !text-black !border-black sticky left-[36px] z-30 w-[145px] min-w-[145px] max-w-[145px] text-left`}>Product Type</FilterTh>
                  <FilterTh k="sku" tip={TIP.sku} sort={sort} filters={colFilters} onOpen={openFilter} align="left" className={`${TH_BASE} bg-[#FF8C00] !text-black !border-black sticky left-[181px] z-30 text-left`}>SKU</FilterTh>
                  <FilterTh k="niche" tip={TIP.niche} sort={sort} filters={colFilters} onOpen={openFilter} align="left" className={`${TH_BASE} bg-[#FF8C00] !text-black !border-black text-left`}>Ngách</FilterTh>
                  <FilterTh k="status" tip={TIP.status} sort={sort} filters={colFilters} onOpen={openFilter} align="left" className={`${TH_BASE} bg-[#FF8C00] !text-black !border-black text-left`}>Trạng thái</FilterTh>
                  <FilterTh k="pic_idea" tip={TIP.pic_idea} sort={sort} filters={colFilters} onOpen={openFilter} align="left" className={`${TH_BASE} bg-[#FF8C00] !text-black !border-black text-left`}>PIC Idea</FilterTh>
                  <FilterTh k="listing_month" tip={TIP.listing_month} sort={sort} filters={colFilters} onOpen={openFilter} align="right" className={`${TH_BASE} bg-[#FF8C00] !text-black !border-black text-right`}>Tháng listing</FilterTh>
                  <FilterTh k="eval_month" tip={TIP.eval_month} sort={sort} filters={colFilters} onOpen={openFilter} align="right" className={`${TH_BASE} bg-[#FF8C00] !text-black !border-black text-right`}>Tháng đánh giá</FilterTh>
                  <FilterTh k="eval_window" tip={TIP.eval_window} sort={sort} filters={colFilters} onOpen={openFilter} align="left" className={`${TH_BASE} bg-[#FF8C00] !text-black !border-black text-left`}>Thời gian đánh giá</FilterTh>
                  <FilterTh k="von_hang" tip={TIP.von_hang} sort={sort} filters={colFilters} onOpen={openFilter} align="right" className={`${TH_BASE} !bg-yellow-200 !text-yellow-900 ${SEP} text-right`}>Tổng vốn hàng</FilterTh>
                  <FilterTh k="revenue" tip={TIP.revenue} sort={sort} filters={colFilters} onOpen={openFilter} align="right" className={`${TH_BASE} bg-blue-100 !text-blue-900 text-right`}>Revenue</FilterTh>
                  <FilterTh k="quantity" tip={TIP.quantity} sort={sort} filters={colFilters} onOpen={openFilter} align="right" className={`${TH_BASE} bg-blue-100 !text-blue-900 text-right`}>Quantity</FilterTh>
                  <FilterTh k="basecost" tip={TIP.basecost} sort={sort} filters={colFilters} onOpen={openFilter} align="right" className={`${TH_BASE} bg-blue-100 !text-blue-900 text-right`}>Basecost</FilterTh>
                  <FilterTh k="ads_fee" tip={TIP.ads_fee} sort={sort} filters={colFilters} onOpen={openFilter} align="right" className={`${TH_BASE} bg-blue-100 !text-blue-900 text-right`}>Ads Fee</FilterTh>
                  <FilterTh k="tacos" tip={TIP.tacos} sort={sort} filters={colFilters} onOpen={openFilter} align="right" className={`${TH_BASE} bg-blue-100 !text-blue-900 text-right`}>TAcos</FilterTh>
                  <FilterTh k="profit" tip={TIP.profit} sort={sort} filters={colFilters} onOpen={openFilter} align="right" className={`${TH_BASE} !bg-yellow-200 !text-yellow-900 text-right`}>Profit</FilterTh>
                  <FilterTh k="roi" tip={TIP.roi} sort={sort} filters={colFilters} onOpen={openFilter} align="right" className={`${TH_BASE} bg-blue-100 !text-blue-900 text-right`}>ROI</FilterTh>
                  <FilterTh k="qty_di" tip={TIP.qty_di} sort={sort} filters={colFilters} onOpen={openFilter} align="right" className={`${TH_BASE} bg-blue-100 !text-blue-900 text-right`}>Số lượng đi hàng</FilterTh>
                  <FilterTh k="ton" tip={TIP.ton} sort={sort} filters={colFilters} onOpen={openFilter} align="right" className={`${TH_BASE} bg-blue-100 !text-blue-900 text-right`}>Tồn</FilterTh>
                  <FilterTh k="ton_value" tip={TIP.ton_value} sort={sort} filters={colFilters} onOpen={openFilter} align="right" className={`${TH_BASE} bg-blue-100 !text-blue-900 text-right`}>Giá trị tồn</FilterTh>
                  {tableMonths.map((m) =>
                    monthMetrics.map((mt, j) => (
                      <SortTh
                        key={`${m.month}-${mt.key}`}
                        k={`m|${m.month}|${mt.key}`}
                        tip={TIP[`m_${mt.key}`]}
                        sort={sort}
                        onSort={onSort}
                        className={`${TH_BASE} text-right ${j === 0 ? SEP : ""} ${tableMonths.indexOf(m) % 2 ? "bg-amber-100 !text-amber-900" : "bg-violet-100 !text-violet-900"}`}
                      >
                        {mt.label}
                      </SortTh>
                    ))
                  )}
                </tr>
                {/* Dòng Tổng ngay dưới tên cột: kẻ thường (không dùng viền trên đậm của TOTAL_ROW) */}
                <tr className="bg-slate-100">
                  <td className={`${TDL} font-semibold sticky left-0 z-30 w-[36px] min-w-[36px] max-w-[36px] !px-1 text-center bg-slate-100`}>Tổng</td>
                  <td className={`${TDL} font-semibold sticky left-[36px] z-30 w-[145px] min-w-[145px] max-w-[145px] bg-slate-100`}>
                    {phoiCount.shown}
                    {phoiCount.shown !== phoiCount.all && <span className="font-normal text-slate-500">/{phoiCount.all}</span>} phôi
                  </td>
                  <td className={`${TDL} font-semibold sticky left-[181px] z-30 bg-slate-100`}>
                    {skus.length}
                    {skus.length !== allSkus.length && <span className="font-normal text-slate-500">/{allSkus.length}</span>} SKU
                  </td>
                  <td colSpan={6} className={`${TDL} font-semibold`} />
                  <td className={`${TD} ${SEP} ${YELLOW_CELL} font-semibold`}>{fmtUsd(totals.von)}</td>
                  <td className={`${TD} font-semibold`}>{fmtUsd(totals.revenue)}</td>
                  <td className={`${TD} font-semibold`}>{fmtInt(totals.quantity)}</td>
                  <td className={`${TD} font-semibold`}>{fmtUsd(totals.basecost)}</td>
                  <td className={`${TD} font-semibold`}>{fmtUsd(totals.ads)}</td>
                  <td className={`${TD} font-semibold`}>{fmtPct(ratio(-totals.ads, totals.revenue))}</td>
                  <td className={`${TD} font-semibold ${totals.profit <= -0.005 ? NEG_CELL : PROFIT_CELL}`}>{fmtUsd(totals.profit)}</td>
                  <td className={`${TD} font-semibold`}>{fmtPct(ratio(totals.profit, totals.basecost))}</td>
                  <td className={`${TD} font-semibold`}>{fmtInt(totals.qtyDi)}</td>
                  <td className={`${TD} font-semibold`}>{fmtInt(totals.ton)}</td>
                  <td className={`${TD} font-semibold`}>{fmtUsd(totals.tonValue)}</td>
                  {tableMonths.map((m) =>
                    monthMetrics.map((mt, j) => {
                      const v = totalMetric(m.month, mt.key);
                      return (
                        <td key={`${m.month}-${mt.key}`} className={`${TD} ${j === 0 ? SEP : ""} font-semibold ${mt.key === "profit" ? signClass(v) : ""}`}>
                          {fmtMetric(v, mt.key)}
                        </td>
                      );
                    })
                  )}
                </tr>
              </thead>
              <tbody>
                {skus.length === 0 && (
                  <tr>
                    <td colSpan={20 + tableMonths.length * monthMetrics.length} className="px-4 py-10 text-left text-sm !text-slate-500">
                      Không có SKU khớp bộ lọc.{" "}
                      <button type="button" onClick={clearFilters} className="cursor-pointer font-semibold text-blue-600 hover:underline">
                        Xoá lọc
                      </button>
                    </td>
                  </tr>
                )}
                {skus.map((s, i) => {
                  const d = derive(s);
                  return (
                    <tr key={s.id} className="group bg-white even:bg-slate-50/70 transition-colors duration-150 hover:!bg-orange-50 [content-visibility:auto] [contain-intrinsic-size:36px]">
                      <td className={`${TD} sticky left-0 z-10 w-[36px] min-w-[36px] max-w-[36px] !px-1 !text-center !text-slate-400 bg-white group-even:bg-slate-50 group-hover:!bg-orange-50 transition-colors duration-150`}>
                        {i + 1}
                      </td>
                      <td
                        className={`${TDL} sticky left-[36px] z-10 w-[145px] min-w-[145px] max-w-[145px] truncate bg-white group-even:bg-slate-50 group-hover:!bg-orange-50 transition-colors duration-150`}
                        title={s.product_type || ""}
                      >
                        {s.product_type}
                      </td>
                      <td className={`${TDL} sticky left-[181px] z-10 bg-white shadow-[1px_0_0_#e2e8f0] group-even:bg-slate-50 group-hover:!bg-orange-50 transition-colors duration-150`}>
                        <span className="flex items-center gap-2">
                          <ThumbZoom url={s.mockup_url} />
                          <span className="font-mono text-[11.5px] font-bold text-slate-900">{s.sku}</span>
                        </span>
                      </td>
                      <td className={`${TDL} max-w-[180px] truncate`} title={s.niche || ""}>{s.niche}</td>
                      <td className={`${TDL} ${statusCellClass(s.status)}`}>
                        {canEdit ? (
                          <StatusSelect value={s.status} disabled={savingSkuId === s.id} onChange={(v) => saveSkuEval(s, { status: v })} />
                        ) : (
                          <StatusPill status={s.status} />
                        )}
                      </td>
                      <td className={TDL}>{s.pic_idea}</td>
                      <td className={TD}>{monthLabel(s.listing_month)}</td>
                      <td className={TD}>
                        {canEdit ? (
                          <EvalMonthPicker
                            value={s.eval_month}
                            windowFrom={evalWindow(s.listing_month).from}
                            windowTo={evalWindow(s.listing_month).to}
                            required={statusKind(s.status) !== "test"}
                            disabled={savingSkuId === s.id}
                            onChange={(v) => saveSkuEval(s, { eval_month: v })}
                          />
                        ) : s.eval_month ? (
                          monthLabel(s.eval_month)
                        ) : (
                          ""
                        )}
                      </td>
                      {(() => {
                        const w = evalWindow(s.listing_month);
                        // Chưa đánh giá mà quá hạn / đến hạn / sắp đến hạn: đỏ tươi; đã đánh giá: nền nhạt; còn xa: hồng nhạt
                        const st = evalState(s, currentMonth);
                        const cls = needsEval(st)
                          ? "!bg-[#FF0000] !font-normal !text-slate-950"
                          : st === "done"
                            ? "!bg-[#AFD788] !text-slate-950"
                            : "!bg-rose-50 !text-rose-700";
                        return (
                          <td
                            className={`${TDL} ${cls}`}
                            title={`Đánh giá ${monthLabel(w.from)} – ${monthLabel(w.to)} (listing ${monthLabel(s.listing_month)} + 3–4 tháng) · ${EVAL_STATE_LABEL[st]}`}
                          >
                            {w.label}
                          </td>
                        );
                      })()}
                      <td className={`${TD} ${SEP} ${YELLOW_CELL} ${zc(s.von_hang)}`}>{fmtUsd(s.von_hang)}</td>
                      <td className={`${TD} ${zc(s.revenue)}`}>{fmtUsd(s.revenue)}</td>
                      <td className={`${TD} ${zc(s.quantity)}`}>{fmtInt(s.quantity)}</td>
                      <td className={`${TD} ${zc(d.basecost)}`}>{fmtUsd(d.basecost)}</td>
                      <td className={`${TD} ${zc(s.ads_fee)}`}>{fmtUsd(s.ads_fee)}</td>
                      <td className={`${TD} ${zc(d.tacos)}`}>{fmtPct(d.tacos)}</td>
                      <td className={`${TD} ${s.profit <= -0.005 ? NEG_CELL : `${PROFIT_CELL} font-semibold`}`}>{fmtUsd(s.profit)}</td>
                      <td className={`${TD} ${zc(d.roi)}`}>{fmtPct(d.roi)}</td>
                      <td className={`${TD} ${zc(s.qty_di)}`}>{fmtInt(s.qty_di)}</td>
                      <td
                        className={`${TD} ${zc(d.ton)}`}
                        title={
                          d.ton == null
                            ? "Chưa có dữ liệu tồn kho (Inventory Ledger) cho SKU này"
                            : `Tồn kho hệ thống${s.ton_kho_updated_at ? ` · cập nhật ${s.ton_kho_updated_at.slice(0, 10)}` : ""}`
                        }
                      >
                        {fmtInt(d.ton)}
                      </td>
                      <td
                        className={`${TD} ${zc(d.tonValue)}`}
                        title={d.tonValue != null && s.unit_cost != null ? `${fmtInt(d.ton)} × ${fmtUsd(s.unit_cost)}` : undefined}
                      >
                        {fmtUsd(d.tonValue)}
                      </td>
                      {tableMonths.map((m) => {
                        const before = m.month < s.listing_month;
                        return monthMetrics.map((mt, j) => {
                          const v = cellMetric(s.months[m.month], mt.key, s.unit_cost);
                          return (
                            <td
                              key={`${m.month}-${mt.key}`}
                              className={`${TD} ${j === 0 ? SEP : ""} ${before ? "bg-slate-100/70" : ""} ${mt.key === "profit" ? (v != null && v <= -0.005 ? NEG_CELL : profitCls(v)) : zc(v)}`}
                            >
                              {fmtMetric(v, mt.key)}
                            </td>
                          );
                        });
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {filterOpen && (
              <ColumnFilterPopover
                key={filterOpen.key}
                open={filterOpen}
                options={filterOptions}
                selected={colFilters[filterOpen.key]}
                sortDir={sort?.key === filterOpen.key ? sort.dir : null}
                textSort={TEXT_SORT_KEYS.has(filterOpen.key)}
                onSort={(dir) => {
                  setSort({ key: filterOpen.key, dir });
                  setFilterOpen(null);
                }}
                onApply={(next) => {
                  const key = filterOpen.key;
                  setColFilters((prev) => {
                    const out = { ...prev };
                    if (next) out[key] = next;
                    else delete out[key];
                    return out;
                  });
                  setFilterOpen(null);
                }}
                onClose={closeFilter}
              />
            )}
          </AccountingViewTransition>
        )}
      </div>
    </div>
  );
}
