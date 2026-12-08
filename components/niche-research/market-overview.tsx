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
import {
  evaluateNiche,
  LEVEL_LABEL,
  SCORE_RULES,
  SIZE_LARGE_MIN,
  SIZE_MID_MIN,
  sizeTierOf,
  trendPct,
  type Level,
  type SizeTier,
} from "@/lib/niche-research/niche-score";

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
  // Quy mô
  { id: "podSales", label: "Bán/tháng", sub: "POD · quy mô ngách", right: true, sort: true, def: true },
  // Cạnh tranh
  { id: "podCount", label: "ASIN POD", sub: "số đối thủ", right: true, sort: true, def: true },
  { id: "avgReviews", label: "Review TB", sub: "đối thủ mạnh cỡ nào", right: true, sort: true, def: true },
  // Cơ hội
  { id: "newWinners", label: "Mới nổi", sub: "người mới vẫn bán được", right: true, sort: true, def: true },
  { id: "medianPrice", label: "Giá phổ biến", right: true, sort: true, def: true },
  // Mẫu bán chạy để xem design
  { id: "top", label: "Top bán chạy", sub: "bấm ảnh mở Amazon", def: true },
  // Kết luận nhanh
  { id: "verdictScore", label: "Đánh giá", sub: "tạm tính", sort: true, def: true },
  // Ẩn mặc định — bật lại ở "Cột"
  { id: "trendPct", label: "Xu hướng", sub: "so lần trước", right: true, sort: true, def: false },
  { id: "winners", label: "Bán tốt", sub: "số ASIN", right: true, sort: true, def: false },
  { id: "fbaPct", label: "% FBA", right: true, sort: true, def: false },
  { id: "offTopicPct", label: "% bị loại", sub: "không thuộc ngách", right: true, sort: true, def: false },
  { id: "materials", label: "Chất liệu", def: false },
  { id: "lastRunAt", label: "Ngày quét", sort: true, def: false },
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

/**
 * Độ rộng cố định từng cột (px). Bảng dùng table-layout: fixed — nếu để trình duyệt tự co giãn theo nội dung thì mỗi
 * lần sắp xếp (dòng khác hiện ra, mũi tên ▼ chuyển cột) mọi cột đổi độ rộng và bảng "nhảy".
 */
const COLUMN_WIDTH: Record<ColumnId, number> = {
  podSales: 140,
  podCount: 110,
  avgReviews: 150,
  newWinners: 170,
  medianPrice: 120,
  top: 200,
  verdictScore: 130,
  trendPct: 120,
  winners: 100,
  fbaPct: 90,
  offTopicPct: 140,
  materials: 220,
  lastRunAt: 110,
  asinCount: 110,
  totalSales: 140,
  top10MedianReviews: 130,
  top3SharePct: 110,
};
const NICHE_COL_MIN = 240;

/** Mũi tên sắp xếp luôn chiếm chỗ (ẩn khi không phải cột đang sắp xếp) để tiêu đề không đổi độ rộng. */
function SortArrow({ active, asc }: { active: boolean; asc: boolean }) {
  return (
    <span aria-hidden="true" className={`ml-1 inline-block w-3 text-center ${active ? "" : "invisible"}`}>
      {active && asc ? "▲" : "▼"}
    </span>
  );
}

// --- Cột đang hiện: nhớ trong localStorage (tiện riêng mỗi người; lỗi/không có thì dùng mặc định) ---
const COLUMNS_KEY = "niche-research:market-columns:v3";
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
    "Độ DỄ VÀO ngách: Tốt / Trung bình / Kém, chấm từ top 3 chiếm doanh số, review top 10, tỉ lệ ASIN mới nổi và xu hướng (xem cách chấm ở nút ? góc trên). Quy mô ngách xem ở nhãn Lớn / Vừa / Nhỏ cạnh Bán/tháng. Rê chuột vào nhãn để xem từng tiêu chí.",
  trendPct:
    "% đổi của Bán/tháng POD so với lần quét xong ngay trước. Trống = chưa có lần quét trước để so.",
  offTopicPct:
    "Phần trăm ASIN search ra theo keyword nhưng AI thấy không thuộc ngách nên đã loại — các số trên dòng (ASIN, Bán/tháng, giá…) KHÔNG tính phần này. ASIN bị loại được chuyển sang ngách đúng của nó, nhưng vẫn đếm ở đây để biết keyword kéo về bao nhiêu hàng không liên quan: cao = keyword dễ ra hàng lạc chủ đề. Trống = lượt quét cũ chưa ghi.",
  keyword:
    "Ngách = keyword máy đem đi search Amazon (ngách trong từ điển ghép với phôi). Bấm để xem toàn bộ sản phẩm.",
  lastRunAt:
    "Ngày máy quét ngách này gần nhất. Mọi số trên dòng là ảnh chụp của ngày đó.",
  asinCount:
    "Số sản phẩm khác nhau trong 2 trang đầu kết quả search Amazon của ngách (tính cả quảng cáo).",
  podCount:
    "Số ASIN là hàng POD (in/khắc lên phôi trơn, không phải brand lớn hay hàng đúc) trong 2 trang search đầu — đối thủ trực tiếp của mình.",
  totalSales:
    "Tổng lượt bán/tháng ước tính (SellerSprite) của mọi ASIN trong ngách. ASIN nhiều biến thể có thể bị tính theo cả listing cha nên số hơi cao.",
  podSales:
    "Tổng sales/tháng ước tính của các ASIN POD (mỗi ASIN cha tính 1 lần) — độ lớn phần thị trường mình có thể chen vào. Nhãn Lớn / Vừa / Nhỏ chia theo con số này.",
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
  top: "3 ASIN bán chạy nhất của ngách để xem nhanh kiểu design đang bán; số dưới ảnh là sales/tháng. Bấm ảnh để mở trên Amazon.",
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
  // Đọc từ trái sang phải theo đúng thứ tự cột: quy mô → cạnh tranh → cơ hội → giá → mẫu → kết luận
  const shown: Array<[string, string]> = [
    ["Ngách", HELP.keyword],
    ["Bán/tháng", HELP.podSales],
    ["ASIN POD", HELP.podCount],
    ["Review TB", HELP.avgReviews],
    ["Mới nổi", newWinnersHelp(def)],
    ["Giá phổ biến", HELP.medianPrice],
    ["Top bán chạy", HELP.top],
    ["Đánh giá", "Độ dễ vào ngách — cách chấm ở mục bên dưới."],
  ];
  const extra: Array<[string, string]> = [
    ["Xu hướng", HELP.trendPct],
    ["Bán tốt", winnersHelp(def)],
    ["% FBA", HELP.fbaPct],
    ["% bị loại", HELP.offTopicPct],
    ["Chất liệu", HELP.materials],
    ["Ngày quét", HELP.lastRunAt],
    ["Tổng ASIN", HELP.asinCount],
    ["Tổng bán/tháng", HELP.totalSales],
    ["Review top 10", HELP.top10MedianReviews],
    ["Top 3", HELP.top3SharePct],
  ];
  const scoring: Array<[string, string]> = [
    ["Top 3 ASIN chiếm doanh số", `${SCORE_RULES.top3.rule}. Thấp = doanh số chia đều, người mới dễ có phần.`],
    ["Review của top 10 (trung vị)", `${SCORE_RULES.reviews.rule}. Thấp = top chưa quá mạnh.`],
    ["Tỉ lệ ASIN mới nổi", `${SCORE_RULES.fresh.rule} (số mới nổi / số ASIN của ngách). Cao = người mới vẫn bán được.`],
    ["Xu hướng", `${SCORE_RULES.trend.rule}. Chỉ tính khi đã có lần quét trước.`],
  ];
  const levelRule = `Mỗi tiêu chí Tốt = 2 điểm, Trung bình = 1, Kém = 0; lấy trung bình các tiêu chí có số liệu (cần ít nhất 2): từ 1,4 là Tốt, từ 0,8 là Trung bình, dưới 0,8 là Kém. Ngách Nhỏ (bán dưới ${n0(SIZE_MID_MIN)}/tháng) tối đa Trung bình. Ngưỡng chia theo phân bố thật (Tốt ≈ 1/3 ngách dễ vào nhất), chưa đối chiếu với SKU đã WIN / Hủy.`;
  const section = (title: string, items: Array<[string, string]>) => (
    <>
      <h4 className="mt-3 mb-1.5 text-[13px] font-bold uppercase text-slate-500">{title}</h4>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5">
        {items.map(([term, text]) => (
          <Fragment key={term}>
            <dt className="font-semibold text-slate-800">{term}</dt>
            <dd className="text-slate-600">{text}</dd>
          </Fragment>
        ))}
      </dl>
    </>
  );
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
              Cách đọc bảng ngách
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
          <div className="max-h-[70vh] overflow-y-auto pr-1">
            {section("Cột đang hiện (trái → phải)", shown)}
            <h4 className="mt-3 mb-1.5 text-[13px] font-bold uppercase text-slate-500">Quy mô ngách</h4>
            <p className="text-slate-600">
              {SIZE_TIERS.map((t) => `${t.label} ${t.hint}`).join(" · ")} (Bán/tháng POD). Chia theo phân bố production: mỗi nhóm khoảng 1/3 số ngách.
            </p>
            {section("Đánh giá — cách chấm độ dễ vào ngách", scoring)}
            <p className="mt-1.5 text-slate-600">{levelRule}</p>
            {section("Cột bật thêm ở nút Cột", extra)}
          </div>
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

/** Nhãn quy mô ngách (ngưỡng ở lib/niche-research/niche-score.ts, theo phân bố production). */
const n0 = (v: number) => v.toLocaleString("en-US");
const SIZE_TIERS: Array<{ id: SizeTier; label: string; hint: string; cls: string }> = [
  { id: "large", label: "Lớn", hint: `≥ ${n0(SIZE_LARGE_MIN)}/tháng`, cls: "bg-[#DBEAFE] text-[#1E40AF]" },
  { id: "mid", label: "Vừa", hint: `${n0(SIZE_MID_MIN)} – ${n0(SIZE_LARGE_MIN)}/tháng`, cls: "bg-slate-100 text-slate-700" },
  { id: "small", label: "Nhỏ", hint: `< ${n0(SIZE_MID_MIN)}/tháng`, cls: "bg-amber-50 text-amber-800" },
];
function sizeTier(row: MarketOverviewRow): SizeTier | null {
  return sizeTierOf(row.summary?.podSales);
}
const OFF_TOPIC_WARN = 40;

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
        .concat(verdict.note ? [`⚠ ${verdict.note}`] : [])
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
  const [sizeFilter, setSizeFilter] = useState<SizeTier | "">("");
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
    activeRanges + (defChanged ? 1 : 0) + (sizeFilter ? 1 : 0);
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
    setSizeFilter("");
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

  // Số ngách mỗi quy mô (trên mọi bộ lọc khác) — để nút lọc quy mô hiện số
  const tierCounts = useMemo(() => {
    const counts: Record<SizeTier, number> = { large: 0, mid: 0, small: 0 };
    for (const r of baseRows) {
      const t = sizeTier(r);
      if (t) counts[t] += 1;
    }
    return counts;
  }, [baseRows]);
  const sizedRows = useMemo(
    () => (sizeFilter ? baseRows.filter((r) => sizeTier(r) === sizeFilter) : baseRows),
    [baseRows, sizeFilter],
  );

  const stats = useMemo(() => {
    const prices: number[] = [];
    // ASIN không trùng: một ASIN nằm ở nhiều ngách chỉ đếm một lần (mã số từ API, cùng ASIN = cùng số)
    const unique = new Set<number>();
    for (const r of sizedRows) {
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
  }, [sizedRows]);

  const shown = useMemo(() => {
    return [...sizedRows].sort((a, b) => {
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
  }, [sizedRows, sortKey, asc]);

  // Phân trang: đổi lọc / sắp xếp / tab thì quay về trang 1
  const pageKey = JSON.stringify([
    productType,
    group,
    query,
    onlyCrawled,
    ranges,
    def,
    sizeFilter,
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
        <div role="group" aria-label="Lọc theo quy mô ngách" className="flex rounded-lg border border-slate-300 bg-white p-0.5">
          {[{ id: "" as const, label: "Mọi quy mô", hint: "", count: null as number | null }, ...SIZE_TIERS.map((t) => ({ ...t, count: tierCounts[t.id] }))].map((t) => (
            <button
              key={t.id || "all"}
              type="button"
              aria-pressed={sizeFilter === t.id}
              title={t.hint ? `Ngách ${t.label.toLowerCase()}: ${t.hint}` : "Mọi quy mô"}
              onClick={() => setSizeFilter(t.id)}
              className={`min-h-[34px] rounded-md px-2.5 font-semibold ${
                sizeFilter === t.id ? "bg-[#2563EB] text-white" : "text-slate-600 hover:text-slate-950"
              }`}
            >
              {t.label}
              {t.count != null && <span className={`ml-1 tabular-nums ${sizeFilter === t.id ? "text-blue-100" : "text-slate-400"}`}>{fmt(t.count)}</span>}
            </button>
          ))}
        </div>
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

      {rows && sizedRows.length > 0 && (
        <div className="grid grid-cols-1 gap-3 border-t border-slate-100 bg-slate-50/60 px-4 py-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard tone="blue" icon={<SquaresFourIcon weight="bold" />} label="Số ngách" value={fmt(sizedRows.length)} hint="khớp bộ lọc đang chọn" />
          <StatCard
            tone="violet"
            icon={<PackageIcon weight="bold" />}
            label="ASIN POD"
            value={fmt(stats.asins)}
            title="Một ASIN xuất hiện ở nhiều ngách chỉ đếm một lần. Lấy từ lượt quét gần nhất của mỗi ngách, bỏ ASIN bị loại (không thuộc ngách)."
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
        <table
          className="w-full table-fixed text-[14px]/[20px]"
          style={{ minWidth: NICHE_COL_MIN + shownColumns.reduce((sum, c) => sum + COLUMN_WIDTH[c.id], 0) }}
        >
          <colgroup>
            <col style={{ minWidth: NICHE_COL_MIN }} />
            {shownColumns.map((c) => (
              <col key={c.id} style={{ width: COLUMN_WIDTH[c.id] }} />
            ))}
          </colgroup>
          <thead className="bg-[#2563EB] text-left align-top font-bold text-white">
            <tr>
              <th className="px-4 py-3">
                <button
                  type="button"
                  onClick={() => sortBy("keyword")}
                  className="hover:text-[#DBEAFE]"
                >
                  Ngách
                  <SortArrow active={sortKey === "keyword"} asc={asc} />
                </button>
              </th>
              {shownColumns.map((c) => (
                <th
                  key={c.id}
                  className={`px-2.5 py-3 ${c.right ? "text-right" : ""}`}
                >
                  {c.sort ? (
                    <button
                      type="button"
                      onClick={() => sortBy(c.id as SortKey)}
                      className="whitespace-nowrap hover:text-[#DBEAFE]"
                    >
                      {c.label}
                      <SortArrow active={sortKey === c.id} asc={asc} />
                    </button>
                  ) : (
                    c.label
                  )}
                  {c.sub && (
                    <div className={`text-[11px] font-medium text-slate-300 ${c.sort && c.right ? "pr-4" : ""}`}>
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
                      {r.nicheGroup && (
                        <div className="text-[12px] font-medium uppercase text-slate-400">{r.nicheGroup}</div>
                      )}
                      {r.summary?.offTopicPct != null && r.summary.offTopicPct > OFF_TOPIC_WARN && (
                        <div className="text-[12px] font-semibold text-rose-700" title={HELP.offTopicPct}>
                          {r.summary.offTopicPct}% ASIN bị loại — xem lại trước khi tin số
                        </div>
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
                        }`}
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
