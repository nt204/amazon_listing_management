"use client";

// Tổng quan thị trường: mỗi ngách theo dõi một dòng, số liệu từ lượt chạy gần nhất (tóm tắt lưu sẵn).
// Dùng để nhìn toàn bộ ngách trên một phôi (vd ornament), lọc/sắp xếp, rồi mở lượt chi tiết của ngách đáng xem.
import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { ProductTypeInput } from "./product-type-input";
import type { MarketOverviewRow } from "@/lib/niche-research/watch-store";
import { WATCH_DAILY_LIMIT } from "@/lib/niche-research/watch";
import { FREE_KEYWORD, ProductTabs } from "./product-tabs";
import { ScrollableResultsTable } from "./scrollable-results-table";
import { StatCard } from "./stat-card";
import { EqualsIcon, PackageIcon, SquaresFourIcon, TagIcon } from "@phosphor-icons/react";
import { PaginationBar } from "@/components/accounting/pagination-bar";
import { evaluateNiche, LEVEL_LABEL, trendPct, type Level } from "@/lib/niche-research/niche-score";

const fmt = (n: number | null | undefined) =>
  n == null ? "–" : n.toLocaleString("en-US");
const DEFAULT_PAGE_SIZE = 50;

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

type SortKey =
  | "keyword"
  | "lastRunAt"
  | "asinCount"
  | "podCount"
  | "totalSales"
  | "podSales"
  | "winners"
  | "newWinners"
  | "medianPrice"
  | "top10MedianReviews"
  | "top3SharePct"
  | "avgReviews"
  | "fbaPct"
  | "offTopicPct"
  | "trendPct"
  | "verdictScore";

/**
 * Các cột bảng Thị trường (theo thứ tự hiển thị). `sort` = cột số sắp xếp được; `def` = hiện mặc định.
 * Người dùng bật/tắt ở nút "Cột"; lựa chọn nhớ theo trình duyệt.
 */
type ColumnId = Exclude<SortKey, "keyword"> | "materials" | "top";
const COLUMNS: Array<{
  id: ColumnId;
  label: string;
  sub?: string;
  right?: boolean;
  sort?: boolean;
  def: boolean;
}> = [
  { id: "verdictScore", label: "Đánh giá", sub: "tạm tính", sort: true, def: true },
  { id: "lastRunAt", label: "Ngày quét", sort: true, def: false },
  {
    id: "podCount",
    label: "ASIN",
    right: true,
    sort: true,
    def: true,
  },
  {
    id: "podSales",
    label: "Bán/tháng",
    right: true,
    sort: true,
    def: true,
  },
  { id: "trendPct", label: "Xu hướng", sub: "so lần trước", right: true, sort: true, def: true },
  { id: "winners", label: "Bán tốt", right: true, sort: true, def: true },
  { id: "newWinners", label: "Mới nổi", right: true, sort: true, def: true },
  {
    id: "medianPrice",
    label: "Giá phổ biến",
    right: true,
    sort: true,
    def: true,
  },
  {
    id: "avgReviews",
    label: "TB review",
    right: true,
    sort: true,
    def: true,
  },
  { id: "fbaPct", label: "% FBA", right: true, sort: true, def: true },
  { id: "offTopicPct", label: "% lạc đề", right: true, sort: true, def: true },
  { id: "materials", label: "Chất liệu", def: true },
  { id: "top", label: "Top ASIN", def: true },
  {
    id: "asinCount",
    label: "Tổng ASIN",
    sub: "cả hãng",
    right: true,
    sort: true,
    def: false,
  },
  {
    id: "totalSales",
    label: "Tổng bán/tháng",
    sub: "cả hãng",
    right: true,
    sort: true,
    def: false,
  },
  {
    id: "top10MedianReviews",
    label: "Review top 10",
    sub: "trung vị",
    right: true,
    sort: true,
    def: false,
  },
  {
    id: "top3SharePct",
    label: "Top 3",
    sub: "% doanh số",
    right: true,
    sort: true,
    def: false,
  },
];
const DEFAULT_COLUMNS = COLUMNS.filter((c) => c.def).map((c) => c.id);

// --- Cột đang hiện: nhớ trong localStorage (tiện riêng mỗi người; lỗi/không có thì dùng mặc định) ---
const COLUMNS_KEY = "niche-research:market-columns:v2";
const COLUMNS_EVENT = "niche-research-market-columns";
function readColumns(): string {
  try {
    return window.localStorage.getItem(COLUMNS_KEY) ?? "";
  } catch {
    return "";
  }
}
function subscribeColumns(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(COLUMNS_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(COLUMNS_EVENT, cb);
  };
}
function useMarketColumns(): [ColumnId[], (ids: ColumnId[]) => void] {
  const stored = useSyncExternalStore(subscribeColumns, readColumns, () => "");
  const visible = useMemo(() => {
    try {
      const ids = stored ? (JSON.parse(stored) as string[]) : null;
      return ids
        ? COLUMNS.filter((c) => ids.includes(c.id)).map((c) => c.id)
        : DEFAULT_COLUMNS;
    } catch {
      return DEFAULT_COLUMNS;
    }
  }, [stored]);
  const set = (ids: ColumnId[]) => {
    try {
      window.localStorage.setItem(COLUMNS_KEY, JSON.stringify(ids));
    } catch {
      // trình duyệt chặn lưu → bỏ qua
    }
    window.dispatchEvent(new Event(COLUMNS_EVENT));
  };
  return [visible, set];
}

function ColumnsMenu({
  visible,
  onChange,
}: {
  visible: ColumnId[];
  onChange: (ids: ColumnId[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node))
        setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const toggle = (id: ColumnId) =>
    onChange(
      COLUMNS.filter((c) =>
        c.id === id ? !visible.includes(id) : visible.includes(c.id),
      ).map((c) => c.id),
    );
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`min-h-[40px] rounded-lg border px-3 font-semibold ${
          open
            ? "border-[#BFDBFE] bg-[#EFF6FF] text-[#1E40AF]"
            : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
        }`}
      >
        Cột ({visible.length}/{COLUMNS.length})
      </button>
      {open && (
        <div className="absolute left-0 top-full z-30 mt-1 w-64 rounded-xl border border-slate-200 bg-white p-2 shadow-lg">
          <ul className="max-h-80 overflow-y-auto">
            {COLUMNS.map((c) => (
              <li key={c.id}>
                <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-slate-50">
                  <input
                    type="checkbox"
                    className="size-[15px] accent-[#2563EB]"
                    checked={visible.includes(c.id)}
                    onChange={() => toggle(c.id)}
                  />
                  <span className="font-semibold text-slate-800">
                    {c.label}
                  </span>
                  {c.sub && (
                    <span className="text-[12px] text-slate-400">{c.sub}</span>
                  )}
                </label>
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={() => onChange(DEFAULT_COLUMNS)}
            className="mt-1 w-full rounded-md px-2 py-1.5 text-left text-[13px] font-semibold text-[#1D4ED8] hover:bg-[#EFF6FF]"
          >
            Về mặc định
          </button>
        </div>
      )}
    </div>
  );
}

/** Giải thích từng thông số (dấu "?" cạnh tên cột và trong bộ lọc). */
const HELP: Record<string, string> = {
  verdictScore:
    "Đánh giá nhanh Tốt / Trung bình / Kém từ nhu cầu, độ tập trung của top 3, review top 10, ASIN mới nổi, xu hướng và % lạc đề. Ngưỡng là giả thuyết ban đầu, chưa kiểm chứng với SKU đã WIN/Hủy. Rê chuột vào nhãn để xem từng tiêu chí.",
  trendPct:
    "% đổi của Bán/tháng POD so với lần quét xong ngay trước. Trống = chưa có lần quét trước để so.",
  offTopicPct:
    "Phần trăm ASIN quét được nhưng lạc đề keyword (không tính vào ngách). Cao nghĩa là keyword này kéo về nhiều sản phẩm không liên quan, số liệu ngách kém tin cậy. Trống = lượt quét cũ chưa ghi.",
  keyword:
    "Ngách = keyword máy đem đi search Amazon (ngách trong từ điển ghép với phôi). Bấm để xem toàn bộ sản phẩm.",
  lastRunAt:
    "Ngày máy quét ngách này gần nhất. Mọi số trên dòng là ảnh chụp của ngày đó.",
  asinCount:
    "Số sản phẩm khác nhau trong 2 trang đầu kết quả search Amazon của ngách (tính cả quảng cáo).",
  podCount:
    "Số ASIN là hàng POD: in/khắc lên phôi trơn, không phải brand lớn hay hàng đúc. Đây là đối thủ giống mình.",
  totalSales:
    "Tổng lượt bán/tháng ước tính (SellerSprite) của mọi ASIN trong ngách. ASIN nhiều biến thể có thể bị tính theo cả listing cha nên số hơi cao.",
  podSales:
    "Tổng sales/tháng của riêng các ASIN POD — phần thị trường mình có thể chen vào.",
  avgReviews:
    "Số review trung bình của các ASIN trong ngách (2 trang search đầu). Thấp = đối thủ còn non, dễ vào; cao = ngách đã chín.",
  medianPrice:
    "Xếp giá mọi ASIN từ thấp đến cao rồi lấy giá ở giữa: mức giá phổ biến nhất của ngách.",
  top10MedianReviews:
    "Lấy 10 ASIN bán chạy nhất, lấy số review ở giữa. Thấp (vài chục – vài trăm) = top chưa quá mạnh, người mới dễ chen; hàng nghìn = khó.",
  top3SharePct:
    "Phần trăm tổng sales nằm ở 3 ASIN bán chạy nhất. Cao (trên ~50%) = vài ASIN thống trị; thấp = sales chia đều, dễ có phần.",
  fbaPct:
    "Tỉ lệ ASIN giao hàng bằng FBA (kho Amazon) trong số ASIN biết hình thức giao hàng.",
  materials:
    "3 chất liệu phôi phổ biến nhất trong ngách (AI đọc tiêu đề và ảnh), kèm số ASIN.",
  top: "3 ASIN bán chạy nhất của ngách; số dưới ảnh là sales/tháng. Bấm ảnh để mở trên Amazon.",
};

function winnersHelp(def: Def) {
  return `Số ASIN bán từ ${def.winMin || 0}${def.winMax ? ` đến ${def.winMax}` : " trở lên"}/tháng trong ngách. Đổi mức này ở Bộ lọc → Cách đếm.`;
}
function newWinnersHelp(def: Def) {
  return `Số ASIN lên kệ chưa quá ${def.newDays || "∞"} ngày mà đã bán ít nhất ${def.newMinSales || 0}/tháng: dấu hiệu người mới vẫn vào được ngách. Đổi mức này ở Bộ lọc → Cách đếm.`;
}

/** Cột số lọc được theo khoảng từ–đến (như bộ lọc Black Box). */
type RangeKey = Exclude<SortKey, "keyword" | "lastRunAt" | "trendPct" | "verdictScore">;
type Ranges = Partial<Record<RangeKey, { min: string; max: string }>>;
const RANGE_FIELDS: Array<{ key: RangeKey; label: string; unit?: string }> = [
  { key: "podCount", label: "ASIN POD" },
  { key: "podSales", label: "Bán/tháng POD" },
  { key: "winners", label: "Số ASIN bán tốt" },
  { key: "newWinners", label: "Số ASIN mới nổi" },
  { key: "medianPrice", label: "Giá phổ biến", unit: "$" },
  { key: "avgReviews", label: "TB review" },
  { key: "fbaPct", label: "% FBA", unit: "%" },
  { key: "asinCount", label: "Tổng ASIN" },
  { key: "totalSales", label: "Tổng bán/tháng" },
  { key: "top10MedianReviews", label: "Review top 10" },
  { key: "top3SharePct", label: "Top 3", unit: "% doanh số" },
];

/** Định nghĩa mặc định khớp cách tính lúc quét (Bán tốt ≥ 100/tháng; Mới nổi ≤ 120 ngày & ≥ 50/tháng). */
const DEFAULT_DEF = {
  winMin: "100",
  winMax: "",
  newDays: "120",
  newMinSales: "50",
};
export type Def = typeof DEFAULT_DEF;

function countDefined(points: Array<[number | null, number | null]>, def: Def) {
  const num = (v: string) => (v.trim() === "" ? null : Number(v));
  const winMin = num(def.winMin) ?? 0;
  const winMax = num(def.winMax);
  const newDays = num(def.newDays);
  const newMin = num(def.newMinSales) ?? 0;
  let winners = 0;
  let newWinners = 0;
  for (const [sales, days] of points) {
    const s = sales ?? 0;
    if (s >= winMin && (winMax == null || s <= winMax)) winners += 1;
    if (days != null && (newDays == null || days <= newDays) && s >= newMin)
      newWinners += 1;
  }
  return { winners, newWinners };
}

function countRanges(ranges: Ranges) {
  return Object.values(ranges).filter(
    (r) => r && (r.min.trim() || r.max.trim()),
  ).length;
}

/** Dấu "?" ở góc trên bên phải trang: bấm để xem giải thích mọi thông số của bảng. */
export function MetricsHelp({ def = DEFAULT_DEF }: { def?: Def }) {
  const [open, setOpen] = useState(false);
  const items: Array<[string, string]> = [
    ["Ngách", HELP.keyword],
    ["ASIN (POD)", HELP.podCount],
    ["Bán/tháng (POD)", HELP.podSales],
    ["Bán tốt", winnersHelp(def)],
    ["Mới nổi", newWinnersHelp(def)],
    ["Giá phổ biến", HELP.medianPrice],
    ["TB review", HELP.avgReviews],
    ["% FBA", HELP.fbaPct],
    ["Chất liệu", HELP.materials],
    ["Top ASIN", HELP.top],
    ["Ngày quét", HELP.lastRunAt],
    ["Tổng ASIN", HELP.asinCount],
    ["Tổng bán/tháng", HELP.totalSales],
    ["Review top 10", HELP.top10MedianReviews],
    ["Top 3", HELP.top3SharePct],
  ];
  return (
    <div className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-label="Giải thích các thông số"
        title="Giải thích các thông số"
        onClick={() => setOpen((v) => !v)}
        className={`flex size-10 shrink-0 items-center justify-center rounded-full border text-[16px] font-bold ${
          open
            ? "border-[#93C5FD] bg-[#EFF6FF] text-[#1E40AF]"
            : "border-slate-300 bg-white text-slate-500 hover:text-slate-900"
        }`}
      >
        ?
      </button>
      {open && (
        <div className="absolute right-0 top-12 z-30 w-[min(720px,calc(100vw-2rem))] rounded-xl border border-slate-200 bg-white p-4 text-[14px] shadow-xl">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="font-bold text-slate-900">
              Các thông số trong bảng
            </h3>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-slate-500 hover:text-slate-900"
              aria-label="Đóng"
            >
              ✕
            </button>
          </div>
          <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5">
            {items.map(([term, text]) => (
              <Fragment key={term}>
                <dt className="font-semibold text-slate-800">{term}</dt>
                <dd className="text-slate-600">{text}</dd>
              </Fragment>
            ))}
          </dl>
        </div>
      )}
    </div>
  );
}

function FieldLabel({ title, hint }: { title: string; hint: string }) {
  return (
    <span className="flex items-center text-slate-600">
      {title && <b className="mr-1.5 text-slate-800">{title}</b>}
      {hint}
    </span>
  );
}

function RangeInput({
  value,
  label,
  placeholder,
  onChange,
}: {
  value: string;
  label: string;
  placeholder: string;
  onChange: (v: string) => void;
}) {
  return (
    <input
      type="number"
      inputMode="decimal"
      aria-label={label}
      placeholder={placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={`h-8 w-24 shrink-0 rounded-md border px-2 text-right tabular-nums placeholder:text-slate-300 focus-visible:outline-2 focus-visible:outline-[#2563EB] ${
        value
          ? "border-[#93C5FD] bg-[#EFF6FF] font-semibold"
          : "border-slate-200 bg-white"
      }`}
    />
  );
}

function inRanges(row: MarketOverviewRow, ranges: Ranges): boolean {
  for (const [key, range] of Object.entries(ranges) as Array<
    [RangeKey, { min: string; max: string }]
  >) {
    const min = range.min.trim() === "" ? null : Number(range.min);
    const max = range.max.trim() === "" ? null : Number(range.max);
    if (min == null && max == null) continue;
    const v = row.summary?.[key];
    if (v == null) return false;
    if (min != null && Number.isFinite(min) && v < min) return false;
    if (max != null && Number.isFinite(max) && v > max) return false;
  }
  return true;
}

function rowTrend(row: MarketOverviewRow): number | null {
  return trendPct(row.summary?.podSales, row.previous?.podSales);
}

function value(row: MarketOverviewRow, key: SortKey): number | string | null {
  if (key === "keyword") return row.keyword;
  if (key === "lastRunAt") return row.lastRunAt;
  if (key === "trendPct") return rowTrend(row);
  if (key === "verdictScore") return evaluateNiche(row.summary, rowTrend(row))?.score ?? null;
  return row.summary?.[key] ?? null;
}

function renderCell(id: ColumnId, r: MarketOverviewRow) {
  const s = r.summary;
  switch (id) {
    case "lastRunAt":
      return r.lastRunAt
        ? new Date(r.lastRunAt).toLocaleDateString("vi-VN", {
            timeZone: "Asia/Ho_Chi_Minh",
          })
        : "chờ chạy";
    case "verdictScore": {
      const verdict = evaluateNiche(s, rowTrend(r));
      if (!verdict) return <span className="text-slate-400" title="Chưa đủ số liệu để đánh giá">–</span>;
      const style: Record<Level, string> = {
        good: "bg-emerald-100 text-emerald-800",
        ok: "bg-amber-100 text-amber-800",
        bad: "bg-rose-100 text-rose-800",
      };
      const mark: Record<Level, string> = { good: "●", ok: "◐", bad: "○" };
      const tip = verdict.criteria
        .map((c) => `${mark[c.level]} ${c.label}: ${c.display} (${LEVEL_LABEL[c.level]}) — ${c.rule}`)
        .join("\n");
      return (
        <span title={tip} className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[13px] font-semibold ${style[verdict.level]}`}>
          <span aria-hidden="true">{mark[verdict.level]}</span>
          {LEVEL_LABEL[verdict.level]}
        </span>
      );
    }
    case "trendPct": {
      const t = rowTrend(r);
      if (t == null) return <span className="text-slate-400" title="Chưa có lần quét trước để so">–</span>;
      const cls = t >= 10 ? "text-emerald-700" : t <= -10 ? "text-rose-700" : "text-slate-700";
      return (
        <span className={`font-semibold ${cls}`}>
          {t > 0 ? "▲ +" : t < 0 ? "▼ " : ""}
          {t}%
        </span>
      );
    }
    case "offTopicPct":
      return s?.offTopicPct != null ? (
        <span className={s.offTopicPct > 40 ? "font-semibold text-rose-700" : ""}>{s.offTopicPct}%</span>
      ) : (
        "–"
      );
    case "medianPrice":
      return s?.medianPrice != null ? `$${s.medianPrice}` : "–";
    case "fbaPct":
    case "top3SharePct":
      return s?.[id] != null ? `${s[id]}%` : "–";
    case "materials":
      return s?.materials || "–";
    case "top":
      return (
        <div className="flex gap-1.5">
          {(s?.top ?? []).map((t) => (
            <a
              key={t.asin}
              href={`https://www.amazon.com/dp/${t.asin}`}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => e.stopPropagation()}
              title={`${t.title}\n${t.asin} · ${fmt(t.sales)}/tháng · ${fmt(t.reviews)} review`}
              className="block w-14 text-center text-[11px] text-slate-950 hover:text-[#1D4ED8]"
            >
              {t.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={t.image}
                  alt=""
                  loading="lazy"
                  className="mx-auto size-12 rounded border border-slate-200 object-contain"
                />
              ) : (
                <div className="mx-auto size-12 rounded bg-slate-100" />
              )}
              {fmt(t.sales)}
            </a>
          ))}
        </div>
      );
    default:
      return fmt(s?.[id] ?? null);
  }
}

async function fetchOverview(): Promise<MarketOverviewRow[]> {
  const res = await fetch("/api/niche-research/overview", {
    cache: "no-store",
  });
  const body = await res.json();
  if (!res.ok)
    throw new Error(body.error || "Không tải được tổng quan thị trường.");
  return body.rows;
}

export function MarketOverview({
  onOpenRun,
  onDefChange,
  refreshKey,
}: {
  onOpenRun: (runId: string) => void;
  /** Báo cách đếm Bán tốt / Mới nổi đang áp dụng (cho bảng giải thích ở góc trên trang). */
  onDefChange?: (def: Def) => void;
  refreshKey?: unknown;
}) {
  const [rows, setRows] = useState<MarketOverviewRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [group, setGroup] = useState("");
  const [productType, setProductType] = useState("ornament");
  const [query, setQuery] = useState("");
  const [onlyCrawled, setOnlyCrawled] = useState(true);
  const [sortKey, setSortKey] = useState<SortKey>("podSales");
  const [visibleColumns, setVisibleColumns] = useMarketColumns();
  const shownColumns = COLUMNS.filter((c) => visibleColumns.includes(c.id));
  const [asc, setAsc] = useState(false);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const sectionRef = useRef<HTMLElement>(null);
  // Bộ lọc đang áp dụng (ranges, def) và bản nháp đang gõ trong bảng lọc — chỉ áp khi bấm "Áp dụng"
  const [ranges, setRanges] = useState<Ranges>({});
  // Định nghĩa tự đặt: "Bán tốt" = ASIN bán trong khoảng; "Mới nổi" = lên kệ ≤ N ngày và bán ≥ M/tháng
  const [def, setDef] = useState(DEFAULT_DEF);
  const [draftRanges, setDraftRanges] = useState<Ranges>({});
  const [draftDef, setDraftDef] = useState(DEFAULT_DEF);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const defChanged = JSON.stringify(def) !== JSON.stringify(DEFAULT_DEF);
  const activeRanges = countRanges(ranges);
  const filterCount =
    activeRanges + (defChanged ? 1 : 0);
  const draftDirty =
    JSON.stringify(draftRanges) !== JSON.stringify(ranges) ||
    JSON.stringify(draftDef) !== JSON.stringify(def);
  const setDraftRange = (key: RangeKey, side: "min" | "max", v: string) =>
    setDraftRanges((cur) => ({
      ...cur,
      [key]: { min: cur[key]?.min ?? "", max: cur[key]?.max ?? "", [side]: v },
    }));
  function toggleFilters() {
    if (!filtersOpen) {
      setDraftRanges(ranges);
      setDraftDef(def);
    }
    setFiltersOpen((v) => !v);
  }
  function applyFilters() {
    setRanges(draftRanges);
    setDef(draftDef);
    onDefChange?.(draftDef);
    setFiltersOpen(false);
  }
  function clearFilters() {
    setRanges({});
    setDef(DEFAULT_DEF);
    onDefChange?.(DEFAULT_DEF);
    setDraftRanges({});
    setDraftDef(DEFAULT_DEF);
  }

  useEffect(() => {
    let cancelled = false;
    fetchOverview()
      .then((list) => !cancelled && setRows(list))
      .catch((e) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  // Đếm lại Bán tốt / Mới nổi theo định nghĩa đang đặt (từ points lưu trong tóm tắt mỗi lần quét)
  const derivedRows = useMemo(
    () =>
      (rows ?? []).map((r) => {
        const points = r.summary?.points;
        if (!r.summary || !points) return r;
        return {
          ...r,
          summary: { ...r.summary, ...countDefined(points, def) },
        };
      }),
    [rows, def],
  );

  const groups = useMemo(
    () =>
      Array.from(
        new Set(
          (rows ?? [])
            .map((r) => r.nicheGroup)
            .filter((g): g is string => Boolean(g)),
        ),
      ).sort(),
    [rows],
  );

  // Ngách khớp mọi bộ lọc — cũng là tập để tính thống kê tổng quan
  const baseRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return derivedRows.filter(
      (r) =>
        (!productType || (r.productType || FREE_KEYWORD) === productType) &&
        (!group || r.nicheGroup === group) &&
        (!q ||
          r.keyword.toLowerCase().includes(q) ||
          (r.niche ?? "").toLowerCase().includes(q)) &&
        (!onlyCrawled || r.summary) &&
        inRanges(r, ranges),
    );
  }, [derivedRows, productType, group, query, onlyCrawled, ranges]);

  const stats = useMemo(() => {
    const prices: number[] = [];
    // ASIN không trùng: một ASIN nằm ở nhiều ngách chỉ đếm một lần (mã số từ API, cùng ASIN = cùng số)
    const unique = new Set<number>();
    for (const r of baseRows) {
      if (r.summary?.medianPrice != null) prices.push(r.summary.medianPrice);
      for (const id of r.podAsinIds ?? []) unique.add(id);
    }
    return {
      asins: unique.size,
      avgPrice: prices.length ? prices.reduce((a, b) => a + b, 0) / prices.length : null,
      medianPrice: median(prices),
      priceMin: prices.length ? Math.min(...prices) : null,
      priceMax: prices.length ? Math.max(...prices) : null,
    };
  }, [baseRows]);

  const shown = useMemo(() => {
    return [...baseRows].sort((a, b) => {
      const va = value(a, sortKey);
      const vb = value(b, sortKey);
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      const cmp =
        typeof va === "string"
          ? va.localeCompare(String(vb))
          : va - (vb as number);
      return asc ? cmp : -cmp;
    });
  }, [baseRows, sortKey, asc]);

  // Phân trang: đổi lọc / sắp xếp / tab thì quay về trang 1
  const pageKey = JSON.stringify([
    productType,
    group,
    query,
    onlyCrawled,
    ranges,
    def,
    sortKey,
    asc,
    pageSize,
  ]);
  const [pageState, setPageState] = useState({ key: pageKey, page: 1 });
  const totalPages = Math.max(1, Math.ceil(shown.length / pageSize));
  const page = Math.min(pageState.key === pageKey ? pageState.page : 1, totalPages);
  const setPage = (p: number) => setPageState({ key: pageKey, page: p });
  const pageRows = shown.slice((page - 1) * pageSize, page * pageSize);

  // Tab phôi: mỗi phôi một tab, kèm số ngách (ornament trước, keyword tự do cuối)
  const productTabs = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of rows ?? []) {
      if (onlyCrawled && !r.summary) continue;
      const key = r.productType || FREE_KEYWORD;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort(
      (a, b) =>
        Number(a[0] === FREE_KEYWORD) - Number(b[0] === FREE_KEYWORD) ||
        b[1] - a[1],
    );
  }, [rows, onlyCrawled]);

  const crawled = (rows ?? []).filter((r) => r.summary).length;

  function sortBy(key: SortKey) {
    if (key === sortKey) setAsc((v) => !v);
    else {
      setSortKey(key);
      setAsc(
        key === "keyword" ||
          key === "top10MedianReviews" ||
          key === "top3SharePct",
      );
    }
  }

  return (
    <section ref={sectionRef} className="scroll-mt-4 rounded-2xl border border-slate-200 bg-white shadow-xs">
      <ProductTabs
        tabs={productTabs}
        value={productType}
        onChange={setProductType}
      />
      <div className="flex flex-wrap items-center gap-3 px-4 py-3 text-[14px]">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Tìm ngách"
          className="min-h-[40px] w-56 rounded-lg border border-slate-300 px-3 focus-visible:outline-2 focus-visible:outline-[#2563EB]"
        />
        <select
          aria-label="Lọc theo nhóm ngách"
          value={group}
          onChange={(e) => setGroup(e.target.value)}
          className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 font-semibold"
        >
          <option value="">Mọi nhóm</option>
          {groups.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </select>
        <label className="flex cursor-pointer items-center gap-2 font-semibold text-slate-700">
          <input
            type="checkbox"
            className="size-[16px] accent-[#2563EB]"
            checked={onlyCrawled}
            onChange={(e) => setOnlyCrawled(e.target.checked)}
          />
          Chỉ ngách đã có dữ liệu
        </label>
        <button
          type="button"
          aria-expanded={filtersOpen}
          onClick={toggleFilters}
          className={`min-h-[40px] rounded-lg border px-3 font-semibold ${
            filtersOpen || filterCount
              ? "border-[#BFDBFE] bg-[#EFF6FF] text-[#1E40AF]"
              : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
          }`}
        >
          Bộ lọc{filterCount ? ` (${filterCount})` : ""}
        </button>
        <ColumnsMenu visible={visibleColumns} onChange={setVisibleColumns} />
        {filterCount > 0 && (
          <button
            type="button"
            onClick={clearFilters}
            className="min-h-[40px] rounded-lg px-2 font-semibold text-[#1D4ED8] hover:bg-[#EFF6FF]"
          >
            Xoá lọc
          </button>
        )}
        <span
          className="ml-auto text-slate-500"
          title="Ngách đang hiện · đã quét / tổng ngách đang theo dõi"
        >
          {shown.length.toLocaleString("en-US")} ngách
          {rows &&
            ` · ${crawled.toLocaleString("en-US")}/${rows.length.toLocaleString("en-US")} đã quét`}
        </span>
      </div>

      {rows && baseRows.length > 0 && (
        <div className="grid grid-cols-1 gap-3 border-t border-slate-100 bg-slate-50/60 px-4 py-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard tone="blue" icon={<SquaresFourIcon weight="bold" />} label="Số ngách" value={fmt(baseRows.length)} hint="khớp bộ lọc đang chọn" />
          <StatCard
            tone="violet"
            icon={<PackageIcon weight="bold" />}
            label="ASIN POD"
            value={fmt(stats.asins)}
            title="Một ASIN xuất hiện ở nhiều ngách chỉ đếm một lần. Lấy từ lượt quét gần nhất của mỗi ngách, bỏ ASIN lạc đề."
          />
          <StatCard
            tone="emerald"
            icon={<TagIcon weight="bold" />}
            label="Giá trung bình"
            value={stats.avgPrice != null ? `$${stats.avgPrice.toFixed(2)}` : "–"}
            hint={
              stats.priceMin != null && stats.priceMax != null
                ? `từ $${stats.priceMin.toFixed(2)} đến $${stats.priceMax.toFixed(2)}`
                : undefined
            }
            title="Trung bình cột Giá phổ biến của các ngách đang hiện."
          />
          <StatCard
            tone="amber"
            icon={<EqualsIcon weight="bold" />}
            label="Giá trung vị"
            value={stats.medianPrice != null ? `$${stats.medianPrice.toFixed(2)}` : "–"}
            hint="mức giữa của các ngách"
            title="Xếp Giá phổ biến của các ngách từ thấp đến cao, lấy mức ở giữa."
          />
        </div>
      )}

      {filtersOpen && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            applyFilters();
          }}
          className="border-y border-slate-100 bg-slate-50/70 px-4 py-3 text-[14px]"
        >
          <div className="flex flex-wrap items-start gap-3">
            {/* Cách đếm: đổi ở đây thì cột Bán tốt / Mới nổi đếm lại cho từng ngách */}
            <section className="rounded-xl border border-slate-200 bg-white p-3">
              <h3 className="mb-2 font-bold text-slate-800">Cách đếm</h3>
              <div className="grid grid-cols-[max-content_max-content] items-center gap-x-4 gap-y-1.5">
                <FieldLabel title="Bán chạy" hint="sales/tháng của SP" />
                <span className="flex items-center gap-1.5">
                  <RangeInput
                    value={draftDef.winMin}
                    label="Bán tốt từ"
                    placeholder="từ"
                    onChange={(v) => setDraftDef({ ...draftDef, winMin: v })}
                  />
                  <span className="text-slate-400">–</span>
                  <RangeInput
                    value={draftDef.winMax}
                    label="Bán tốt đến"
                    placeholder="∞"
                    onChange={(v) => setDraftDef({ ...draftDef, winMax: v })}
                  />
                </span>
                <FieldLabel title="SP mới" hint="lên kệ tối đa (ngày)" />
                <RangeInput
                  value={draftDef.newDays}
                  label="Mới nổi số ngày lên kệ tối đa"
                  placeholder="ngày"
                  onChange={(v) => setDraftDef({ ...draftDef, newDays: v })}
                />
                <FieldLabel title="" hint="và sales tối thiểu/tháng" />
                <RangeInput
                  value={draftDef.newMinSales}
                  label="Mới nổi sales tối thiểu"
                  placeholder="sales"
                  onChange={(v) => setDraftDef({ ...draftDef, newMinSales: v })}
                />
              </div>
            </section>

            {/* Lọc ngách: chỉ giữ ngách có chỉ số trong khoảng */}
            <section className="rounded-xl border border-slate-200 bg-white p-3">
              <h3 className="mb-2 font-bold text-slate-800">
                Lọc ngách theo chỉ số
              </h3>
              <div className="grid grid-cols-1 gap-x-8 gap-y-1.5 sm:grid-cols-[repeat(2,max-content)]">
                {RANGE_FIELDS.map((f) => (
                  <div
                    key={f.key}
                    className="grid grid-cols-[9.5rem_max-content] items-center gap-x-3"
                  >
                    <span className="flex min-w-0 items-center text-slate-600">
                      <span className="truncate">
                        {f.label}
                        {f.unit ? ` (${f.unit})` : ""}
                      </span>
                    </span>
                    <span className="flex items-center gap-1.5">
                      <RangeInput
                        value={draftRanges[f.key]?.min ?? ""}
                        label={`${f.label} từ`}
                        placeholder="từ"
                        onChange={(v) => setDraftRange(f.key, "min", v)}
                      />
                      <span className="text-slate-400">–</span>
                      <RangeInput
                        value={draftRanges[f.key]?.max ?? ""}
                        label={`${f.label} đến`}
                        placeholder="đến"
                        onChange={(v) => setDraftRange(f.key, "max", v)}
                      />
                    </span>
                  </div>
                ))}
              </div>
            </section>
          </div>
          <div className="mt-3 flex items-center justify-end gap-2">
            {draftDirty && (
              <span className="mr-auto text-[13px] text-amber-700">
                Có thay đổi chưa áp dụng
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                setDraftRanges({});
                setDraftDef(DEFAULT_DEF);
              }}
              className="min-h-[38px] rounded-lg px-3 font-semibold text-slate-600 hover:bg-slate-100"
            >
              Đặt lại
            </button>
            <button
              type="button"
              onClick={() => setFiltersOpen(false)}
              className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 font-semibold text-slate-700 hover:bg-slate-100"
            >
              Huỷ
            </button>
            <button
              type="submit"
              className="min-h-[38px] rounded-lg bg-[#2563EB] px-4 font-semibold text-white hover:bg-[#1D4ED8]"
            >
              Áp dụng
            </button>
          </div>
        </form>
      )}

      {error && (
        <p className="mx-4 mb-3 rounded-lg bg-rose-50 px-3 py-2 text-[14px] text-rose-700">
          {error}
        </p>
      )}

      <ScrollableResultsTable label="Bảng tổng quan thị trường" fullHeight>
        <table className="w-full min-w-[900px] text-[14px]/[20px]">
          <thead className="bg-[#2563EB] text-left align-top font-bold text-white">
            <tr>
              <th className="px-4 py-3">
                <button
                  type="button"
                  onClick={() => sortBy("keyword")}
                  className="hover:text-[#DBEAFE]"
                >
                  Ngách{sortKey === "keyword" ? (asc ? " ▲" : " ▼") : ""}
                </button>
              </th>
              {shownColumns.map((c) => (
                <th
                  key={c.id}
                  className={`whitespace-nowrap px-2.5 py-3 ${c.right ? "text-right" : ""}`}
                >
                  {c.sort ? (
                    <button
                      type="button"
                      onClick={() => sortBy(c.id as SortKey)}
                      className="whitespace-nowrap hover:text-[#DBEAFE]"
                    >
                      {c.label}
                      {sortKey === c.id ? (asc ? " ▲" : " ▼") : ""}
                    </button>
                  ) : (
                    c.label
                  )}
                  {c.sub && (
                    <div className="whitespace-nowrap text-[11px] font-medium text-slate-300">
                      {c.sub}
                    </div>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-slate-950">
            {pageRows.map((r) => {
              const open = () => r.lastRunId && onOpenRun(r.lastRunId);
              return (
                <Fragment key={r.watchItemId}>
                  <tr
                    onClick={open}
                    title={
                      r.lastRunId
                        ? "Bấm để mở chi tiết ngách"
                        : "Ngách chưa được quét"
                    }
                    className={`align-top ${r.lastRunId ? "cursor-pointer" : ""} even:bg-slate-50/60 hover:bg-[#EFF6FF]`}
                  >
                    <td className="px-4 py-3">
                      {r.lastRunId ? (
                        <button
                          type="button"
                          aria-haspopup="dialog"
                          onClick={(e) => {
                            e.stopPropagation();
                            open();
                          }}
                          title={`Keyword quét: "${r.keyword}"`}
                          className="text-left font-bold text-slate-950 hover:text-[#1D4ED8]"
                        >
                          {r.niche ?? r.keyword}
                        </button>
                      ) : (
                        <span className="font-bold text-slate-500">
                          {r.niche ?? r.keyword}
                        </span>
                      )}
                      {/* Tab "Tất cả phôi": cùng ngách có thể có nhiều phôi → ghi phôi để phân biệt */}
                      {productType === "" && r.niche && (
                        <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[12px] font-semibold text-slate-600">
                          {r.productType ?? "tự do"}
                        </span>
                      )}
                    </td>
                    {shownColumns.map((c) => (
                      <td
                        key={c.id}
                        className={`px-2.5 py-3 ${c.right ? "text-right tabular-nums" : ""} ${
                          c.id === "podSales" ? "font-bold" : ""
                        } ${c.id === "materials" ? "max-w-[180px]" : ""}`}
                      >
                        {renderCell(c.id, r)}
                      </td>
                    ))}
                  </tr>
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </ScrollableResultsTable>
      {shown.length === 0 && rows && (
        <p className="border-t border-slate-100 py-8 text-center text-[14px] text-slate-600">
          {rows.length === 0
            ? 'Chưa có ngách nào. Vào tab "Danh sách ngách" để thêm hoặc nạp ngách từ từ điển.'
            : "Không có ngách khớp bộ lọc."}
        </p>
      )}
      {shown.length > 0 && (
        <PaginationBar
          page={page}
          totalPages={totalPages}
          totalItems={shown.length}
          limit={pageSize}
          onPageChange={(p) => {
            setPage(p);
            sectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
          }}
          onLimitChange={setPageSize}
          label="ngách"
        />
      )}
    </section>
  );
}

/** Nạp cả từ điển (hoặc vài nhóm) × phôi vào danh sách theo dõi. */
export function SeedPanel({ onDone }: { onDone: () => void }) {
  const [productType, setProductType] = useState("ornament");
  const [groups, setGroups] = useState<string[] | null>(null);
  // Mặc định bỏ nhóm quá rộng / ít giá trị: 1.600 thành phố Mỹ, tên người, tuổi, và MUSIC (phần lớn là tên nhạc cụ hiếm)
  const [excluded, setExcluded] = useState<string[]>([
    "U.S. CITIES",
    "NAMES",
    "IDEAS",
    "MUSIC",
  ]);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [counts, setCounts] = useState<Map<string, number>>(new Map());

  useEffect(() => {
    fetch("/api/niche-research/watch?taxonomy=1", { cache: "no-store" })
      .then((res) => res.json())
      .then((body: { taxonomy: Array<{ group: string }> }) => {
        const counts = new Map<string, number>();
        for (const t of body.taxonomy)
          counts.set(t.group, (counts.get(t.group) ?? 0) + 1);
        setGroups(Array.from(counts.keys()));
        setCounts(counts);
      })
      .catch(() => setGroups([]));
  }, []);
  const total = (groups ?? [])
    .filter((g) => !excluded.includes(g))
    .reduce((sum, g) => sum + (counts.get(g) ?? 0), 0);

  async function seed() {
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch("/api/niche-research/watch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          seedTaxonomy: { productType, excludeGroups: excluded },
          frequency: "weekly",
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Không nạp được.");
      setMessage(`Đã nạp ${body.added.toLocaleString("en-US")} ngách.`);
      onDone();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-3 px-4 py-3 text-[14px]">
      <p className="text-slate-600">
        Ghép mọi ngách trong từ điển với phôi thành keyword (vd &quot;fishing ornament&quot;). Ngách đã có giữ nguyên.
      </p>
      <label className="flex items-center gap-2 font-semibold text-slate-700">
        Phôi
        <ProductTypeInput
          value={productType}
          onChange={setProductType}
          className="min-h-[36px] w-52 rounded-lg border border-slate-300 bg-white px-2.5"
        />
      </label>
      <div>
        <p className="mb-1 font-semibold text-slate-700">
          Bỏ tick nhóm không muốn nạp:
        </p>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {(groups ?? []).map((g) => (
            <label
              key={g}
              className="flex cursor-pointer items-center gap-1.5 text-slate-700"
            >
              <input
                type="checkbox"
                className="size-[15px] accent-[#2563EB]"
                checked={!excluded.includes(g)}
                onChange={() =>
                  setExcluded((cur) =>
                    cur.includes(g) ? cur.filter((x) => x !== g) : [...cur, g],
                  )
                }
              />
              {g} <span className="text-slate-400">({counts.get(g) ?? 0})</span>
            </label>
          ))}
        </div>
      </div>
      <div className="flex items-center gap-3">
        <button
          type="button"
          disabled={saving || !productType.trim() || total === 0}
          onClick={seed}
          className="min-h-[40px] rounded-lg bg-[#2563EB] px-4 font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-50"
        >
          {saving
            ? "Đang nạp…"
            : `Nạp ${total.toLocaleString("en-US")} ngách × "${productType.trim()}"`}
        </button>
        {total > 0 && (
          <span className="text-slate-500">
            ≈ {Math.ceil(total / WATCH_DAILY_LIMIT)} ngày để quét hết
          </span>
        )}
        {message && (
          <span className="font-semibold text-slate-700">{message}</span>
        )}
      </div>
    </div>
  );
}
