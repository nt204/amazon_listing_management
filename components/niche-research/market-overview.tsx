"use client";

// Tổng quan thị trường: mỗi ngách theo dõi một dòng, số liệu từ lượt chạy gần nhất (tóm tắt lưu sẵn).
// Dùng để nhìn toàn bộ ngách trên một phôi (vd ornament), lọc/sắp xếp, rồi mở lượt chi tiết của ngách đáng xem.
import {
  Fragment,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { ThemeImage } from "@/components/ui-theme";
import { ProductTypeInput } from "./product-type-input";
import type { ListingAgeWindow } from "@/lib/niche-research/aggregate";
import { orderProductTabs, type ProductTabStat } from "@/lib/niche-research/product-tab-order";
import { trimCache } from "@/lib/niche-research/snapshot-month";
import type { MarketOverviewRow } from "@/lib/niche-research/watch-store";
import { WATCH_DAILY_LIMIT } from "@/lib/niche-research/watch";
import { FREE_KEYWORD, ProductTabs } from "./product-tabs";
import { StatCard } from "./stat-card";
import { useNichePref } from "./use-niche-pref";
import { SnapshotMonthNotice } from "./snapshot-month-picker";
import { ColumnsIcon, EqualsIcon, FunnelIcon, PackageIcon, SpinnerGapIcon, SquaresFourIcon, TagIcon } from "@phosphor-icons/react";
import {
  DEFAULT_SCORE_RULES,
  evaluateNiche,
  LEVEL_LABEL,
  normalizeScoreRules,
  type ScoreRules,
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
  | "ownUnits"
  | "ownRevenue"
  | "avgUnits"
  | "avgRevenue"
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
  // Quy mô: số ASIN, tổng cả ngách
  { id: "podCount", label: "ASIN", sub: "số ASIN thu được", right: true, sort: true, def: true },
  { id: "ownRevenue", label: "Sales/tháng", sub: "tiền bán được ($)", right: true, sort: true, def: true },
  { id: "ownUnits", label: "Units/tháng", sub: "ASIN có số riêng", right: true, sort: true, def: true },
  // Trung bình mỗi ASIN, giá
  { id: "avgRevenue", label: "TB sales", sub: "tiền / ASIN có số", right: true, sort: true, def: true },
  { id: "avgUnits", label: "TB units", sub: "units / ASIN có số", right: true, sort: true, def: true },
  { id: "medianPrice", label: "Giá phổ biến", right: true, sort: true, def: true },
  // Cạnh tranh & cơ hội cho người mới
  { id: "avgReviews", label: "Review TB", sub: "đối thủ mạnh cỡ nào", right: true, sort: true, def: true },
  { id: "newWinners", label: "Mới nổi", sub: "người mới vẫn bán được", right: true, sort: true, def: true },
  // Mẫu bán chạy để xem design
  { id: "top", label: "Top bán chạy", sub: "bấm ảnh mở Amazon", def: true },
  // Ẩn mặc định — bật lại ở "Cột"
  { id: "verdictScore", label: "Đánh giá", sub: "độ dễ vào", sort: true, def: false },
  { id: "podSales", label: "Bán/tháng (cả nhóm)", sub: "POD · quy mô ngách", right: true, sort: true, def: false },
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
  ownUnits: 120,
  ownRevenue: 130,
  avgUnits: 110,
  avgRevenue: 120,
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
/** Cột Ngách cố định (tên ngách ngắn — để rộng thì tên và số cách xa nhau); cột Top bán chạy lấy phần còn lại. */
const NICHE_COL_WIDTH = 240;

/**
 * Mũi tên sắp xếp luôn chiếm chỗ (ẩn khi không phải cột đang sắp xếp) để tiêu đề không đổi độ rộng.
 * Cột số canh phải đặt mũi tên TRƯỚC chữ (before) để mép phải của tên cột thẳng với số.
 */
function SortArrow({ active, asc, before = false }: { active: boolean; asc: boolean; before?: boolean }) {
  return (
    <span aria-hidden="true" className={`${before ? "mr-1" : "ml-1"} inline-block w-3 text-center ${active ? "" : "invisible"}`}>
      {active && asc ? "▲" : "▼"}
    </span>
  );
}

// --- Cột đang hiện: nhớ trong localStorage (tiện riêng mỗi người; lỗi/không có thì dùng mặc định) ---
const COLUMNS_KEY = "niche-research:market-columns:v6";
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

/** Bản nháp ô nhập của "Cách chấm Đánh giá": giữ chữ đang gõ, đổi sang số khi Áp dụng (ô trống / sai → giữ số cũ). */
type RulesDraft = {
  top3: { good: string; ok: string };
  reviews: { good: string; ok: string };
  fresh: { good: string; ok: string };
  trend: { good: string; ok: string };
  sizeLarge: string;
  sizeMid: string;
  capSmall: boolean;
};
function toDraft(r: ScoreRules): RulesDraft {
  const pair = (x: { good: number; ok: number }) => ({ good: String(x.good), ok: String(x.ok) });
  return {
    top3: pair(r.top3),
    reviews: pair(r.reviews),
    fresh: pair(r.fresh),
    trend: pair(r.trend),
    sizeLarge: String(r.sizeLarge),
    sizeMid: String(r.sizeMid),
    capSmall: r.capSmall,
  };
}
function fromDraft(d: RulesDraft, base: ScoreRules): ScoreRules {
  const num = (v: string, fallback: number) => (v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : fallback);
  const pair = (x: { good: string; ok: string }, b: { good: number; ok: number }) => ({ good: num(x.good, b.good), ok: num(x.ok, b.ok) });
  return {
    top3: pair(d.top3, base.top3),
    reviews: pair(d.reviews, base.reviews),
    fresh: pair(d.fresh, base.fresh),
    trend: pair(d.trend, base.trend),
    sizeLarge: num(d.sizeLarge, base.sizeLarge),
    sizeMid: num(d.sizeMid, base.sizeMid),
    capSmall: d.capSmall,
  };
}

// --- Cấu hình chấm Đánh giá: nhớ trong localStorage (riêng mỗi người); nút "?" và bảng đọc cùng một nguồn ---
const RULES_KEY = "niche-research:score-rules:v1";
const RULES_EVENT = "niche-research-score-rules";
function readRules(): string {
  try {
    return window.localStorage.getItem(RULES_KEY) ?? "";
  } catch {
    return "";
  }
}
function subscribeRules(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(RULES_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(RULES_EVENT, cb);
  };
}
function useScoreRules(): [ScoreRules, (rules: ScoreRules) => void] {
  const stored = useSyncExternalStore(subscribeRules, readRules, () => "");
  const rules = useMemo(() => {
    try {
      return stored ? normalizeScoreRules(JSON.parse(stored)) : DEFAULT_SCORE_RULES;
    } catch {
      return DEFAULT_SCORE_RULES;
    }
  }, [stored]);
  const set = (next: ScoreRules) => {
    try {
      if (JSON.stringify(next) === JSON.stringify(DEFAULT_SCORE_RULES)) window.localStorage.removeItem(RULES_KEY);
      else window.localStorage.setItem(RULES_KEY, JSON.stringify(next));
    } catch {
      // trình duyệt chặn lưu → bỏ qua
    }
    window.dispatchEvent(new Event(RULES_EVENT));
  };
  return [rules, set];
}

/** Nhóm cột trong bảng chọn cột (giống bảng chọn cột ở trang chi tiết ngách). */
const COLUMN_GROUPS: Array<{ title: string; ids: ColumnId[] }> = [
  { title: "Kết luận", ids: ["verdictScore"] },
  { title: "Quy mô", ids: ["podSales", "totalSales"] },
  { title: "Cạnh tranh", ids: ["podCount", "asinCount", "avgReviews", "top10MedianReviews", "top3SharePct", "fbaPct"] },
  { title: "Cơ hội", ids: ["newWinners", "winners", "trendPct"] },
  { title: "Giá & mẫu", ids: ["medianPrice", "top", "materials"] },
  { title: "Khác", ids: ["offTopicPct", "lastRunAt"] },
];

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
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  const toggle = (id: ColumnId) =>
    onChange(
      COLUMNS.filter((c) =>
        c.id === id ? !visible.includes(id) : visible.includes(c.id),
      ).map((c) => c.id),
    );
  const label = (id: ColumnId) => COLUMNS.find((c) => c.id === id)?.label ?? id;
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={`Cột hiển thị (${visible.length}/${COLUMNS.length})`}
        title={`Cột hiển thị (${visible.length}/${COLUMNS.length})`}
        onClick={() => setOpen((v) => !v)}
        className={`flex size-10 shrink-0 items-center justify-center rounded-lg border transition-colors duration-150 ${
          open
            ? "border-[#2D8952] bg-[#D1FAE5] text-[#236E41]"
            : "border-slate-300 bg-white text-slate-700 hover:border-[#2D8952] hover:text-[#2D8952]"
        }`}
      >
        <ColumnsIcon aria-hidden="true" size={19} />
      </button>
      {open && (
      <div
        role="dialog"
        aria-labelledby="market-column-picker-title"
        className="absolute right-0 top-full z-40 mt-2 max-h-[75dvh] w-[min(92vw,600px)] overflow-y-auto rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-xl"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-3">
          <h2 id="market-column-picker-title" className="text-[16px]/[24px] font-bold">
            Cột hiển thị <span className="text-[13px] font-medium text-slate-400">{visible.length}/{COLUMNS.length}</span>
          </h2>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="min-h-[36px] rounded-lg bg-blue-700 px-4 font-bold text-white hover:bg-blue-800"
          >
            Xong
          </button>
        </div>
        <div className="p-4">
          <div className="mb-4 flex flex-wrap items-center gap-2 border-b border-slate-100 pb-3 text-[14px] font-semibold">
            <button
              type="button"
              onClick={() => onChange(COLUMNS.map((c) => c.id))}
              className="min-h-[36px] rounded-md bg-blue-50 px-2 text-blue-800 hover:bg-blue-100"
            >
              Hiện tất cả
            </button>
            <button
              type="button"
              onClick={() => onChange(DEFAULT_COLUMNS)}
              className="min-h-[36px] rounded-md bg-blue-50 px-2 text-blue-800 hover:bg-blue-100"
            >
              Mặc định
            </button>
            <button
              type="button"
              onClick={() => onChange([])}
              className="min-h-[36px] rounded-md px-2 text-slate-700 hover:bg-slate-100"
            >
              Bỏ chọn hết
            </button>
          </div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
            {COLUMN_GROUPS.map((g) => (
              <fieldset key={g.title}>
                <legend className="mb-1 text-[14px] font-bold text-slate-900">{g.title}</legend>
                {g.ids.map((id) => (
                  <label key={id} className="flex min-h-[34px] cursor-pointer items-center gap-2 text-[14px] text-slate-700">
                    <input
                      type="checkbox"
                      className="size-[15px] accent-blue-600"
                      checked={visible.includes(id)}
                      onChange={() => toggle(id)}
                    />
                    {label(id)}
                  </label>
                ))}
              </fieldset>
            ))}
          </div>
        </div>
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
    "Số ASIN đúng chủ đề máy quét thu được của ngách ở lần quét gần nhất — đúng bằng số ASIN thấy khi bấm vào ngách (không lọc theo tuổi listing).",
  totalSales:
    "Tổng lượt bán/tháng ước tính (SellerSprite) của mọi ASIN trong ngách. ASIN nhiều biến thể có thể bị tính theo cả listing cha nên số hơi cao.",
  podSales:
    "Tổng sales/tháng ước tính của các ASIN POD (mỗi ASIN cha tính 1 lần) — độ lớn phần thị trường mình có thể chen vào. Nhãn Lớn / Vừa / Nhỏ chia theo con số này.",
  ownUnits:
    "Tổng số lượng bán được/tháng (units) của các ASIN đã có số riêng (H10 Xray, số con tra bù, SellerSprite 1 biến thể) hoặc nhãn 'X+ bought' Amazon. ASIN nhiều biến thể chưa có số riêng được bỏ qua.",
  ownRevenue:
    "Tổng tiền bán được ước tính/tháng ($) = cộng (Units × Giá) của các ASIN đã có số riêng (hoặc monthlyRevenue từ SellerSprite 1 biến thể). ASIN chưa có số riêng hoặc chưa có giá được bỏ qua.",
  avgUnits:
    "Trung bình units/tháng trên mỗi ASIN = Tổng Units/tháng ÷ Số ASIN có số bán riêng.",
  avgRevenue:
    "Trung bình tiền bán được/tháng ($) trên mỗi ASIN = Tổng Sales/tháng ÷ Số ASIN có doanh thu riêng.",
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

/** Ô lọc chia nhóm theo câu hỏi: ngách lớn không → đối thủ mạnh không → còn cơ hội không → giá. */
const FILTER_GROUPS: Array<{ title: string; fields: Array<{ key: RangeKey; label: string; unit?: string }> }> = [
  {
    title: "Quy mô",
    fields: [
      { key: "podSales", label: "Bán/tháng POD" },
      { key: "totalSales", label: "Tổng bán/tháng (cả hãng)" },
    ],
  },
  {
    title: "Cạnh tranh",
    fields: [
      { key: "podCount", label: "ASIN" },
      { key: "asinCount", label: "Tổng ASIN (cả hãng)" },
      { key: "avgReviews", label: "Review TB" },
      { key: "top10MedianReviews", label: "Review top 10 (trung vị)" },
      { key: "top3SharePct", label: "Top 3 chiếm", unit: "% doanh số" },
    ],
  },
  {
    title: "Cơ hội",
    fields: [
      { key: "newWinners", label: "Số ASIN mới nổi" },
      { key: "winners", label: "Số ASIN bán tốt" },
    ],
  },
  {
    title: "Giá & giao hàng",
    fields: [
      { key: "medianPrice", label: "Giá phổ biến", unit: "$" },
      { key: "fbaPct", label: "% FBA", unit: "%" },
    ],
  },
];

/** Tuổi listing tính vào ngách (tóm tắt tính sẵn theo LISTING_AGE_WINDOWS ở lib/niche-research/aggregate.ts). */
type AgeChoice = ListingAgeWindow | "all";
const DEFAULT_AGE: AgeChoice = "365";
const AGE_CHOICES: Array<{ id: AgeChoice; label: string; hint: string }> = [
  { id: "90", label: "3 tháng", hint: "Chỉ tính ASIN lên kệ trong 3 tháng gần đây (thiếu ngày thì ước tính từ mã ASIN)" },
  { id: "180", label: "6 tháng", hint: "Chỉ tính ASIN lên kệ trong 6 tháng gần đây (thiếu ngày thì ước tính từ mã ASIN)" },
  { id: "365", label: "12 tháng", hint: "Chỉ tính ASIN lên kệ trong 12 tháng gần đây (thiếu ngày thì ước tính từ mã ASIN)" },
  { id: "all", label: "Mọi listing", hint: "Tính cả listing lên kệ lâu năm" },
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

/** Dấu "?" ở góc trên bên phải trang: bấm để xem cách đọc bảng ngách (cột, quy mô, cách chấm Đánh giá). */
export function MetricsHelp({ def = DEFAULT_DEF }: { def?: Def }) {
  const [open, setOpen] = useState(false);
  const [rules] = useScoreRules();
  const SIZE_TIERS = sizeTiersFor(rules);
  const pct = (v: number) => `${v}%`;
  const signedPct = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v)}%`;
  // Cột đang hiện, đúng thứ tự trái → phải; màu chấm = nhóm câu hỏi
  const columns: Array<{ name: string; group: string; dot: string; text: string }> = [
    { name: "Đánh giá", group: "Kết luận", dot: "bg-emerald-500", text: "Độ dễ vào ngách — cách chấm ở bảng bên dưới." },
    { name: "Bán/tháng", group: "Quy mô", dot: "bg-[#2D8952]", text: "Tổng sales/tháng của ASIN POD (mỗi ASIN cha tính 1 lần). Chia ngách Lớn / Vừa / Nhỏ." },
    { name: "ASIN POD", group: "Cạnh tranh", dot: "bg-rose-500", text: "Số đối thủ POD trực tiếp trong 2 trang search đầu." },
    { name: "Review TB", group: "Cạnh tranh", dot: "bg-rose-500", text: "Review trung bình của ASIN trong ngách. Thấp = đối thủ còn non." },
    { name: "Mới nổi", group: "Cơ hội", dot: "bg-amber-500", text: newWinnersHelp(def) },
    { name: "Giá phổ biến", group: "Giá", dot: "bg-slate-400", text: "Giá ở giữa khi xếp giá mọi ASIN từ thấp đến cao." },
    { name: "Top bán chạy", group: "Mẫu", dot: "bg-violet-500", text: "3 ASIN bán chạy nhất để xem nhanh design; bấm ảnh mở Amazon." },
  ];
  const criteria: Array<{ name: string; hint: string; good: string; ok: string; bad: string }> = [
    { name: "Top 3 chiếm doanh số", hint: "thấp = sales chia đều", good: `≤ ${pct(rules.top3.good)}`, ok: `≤ ${pct(rules.top3.ok)}`, bad: `> ${pct(rules.top3.ok)}` },
    { name: "Review top 10 (trung vị)", hint: "thấp = top chưa mạnh", good: `≤ ${n0(rules.reviews.good)}`, ok: `≤ ${n0(rules.reviews.ok)}`, bad: `> ${n0(rules.reviews.ok)}` },
    { name: "Tỉ lệ ASIN mới nổi", hint: "cao = người mới bán được", good: `≥ ${pct(rules.fresh.good)}`, ok: `≥ ${pct(rules.fresh.ok)}`, bad: `< ${pct(rules.fresh.ok)}` },
    { name: "Xu hướng", hint: "khi đã quét ≥ 2 lần", good: `≥ ${signedPct(rules.trend.good)}`, ok: `≥ ${signedPct(rules.trend.ok)}`, bad: `< ${signedPct(rules.trend.ok)}` },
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
  const sectionTitle = (n: number, title: string) => (
    <h4 className="mb-2 flex items-center gap-2 text-[13px] font-bold text-slate-800">
      <span className="flex size-5 items-center justify-center rounded-full bg-[#2D8952] text-[11px] text-white">{n}</span>
      {title}
    </h4>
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
            ? "border-[#6EE7B7] bg-[#ECFDF5] text-[#1E40AF]"
            : "border-slate-300 bg-white text-slate-500 hover:text-slate-900"
        }`}
      >
        ?
      </button>
      {open && (
        <div className="absolute right-0 top-12 z-30 w-[min(760px,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-slate-200 bg-white text-[14px]/[20px] shadow-xl">
          <div className="flex items-center justify-between bg-[#2D8952] px-4 py-3 text-white">
            <h3 className="font-bold">Cách đọc bảng ngách</h3>
            <button type="button" onClick={() => setOpen(false)} className="rounded-md px-1.5 hover:bg-white/15" aria-label="Đóng">
              ✕
            </button>
          </div>
          <div className="max-h-[70vh] space-y-4 overflow-y-auto bg-slate-50/60 p-4">
            {/* 1. Các cột */}
            <section className="rounded-xl border border-slate-200 bg-white p-3">
              {sectionTitle(1, "Các cột — đọc từ trái sang phải")}
              <ul className="divide-y divide-slate-100">
                {columns.map((c) => (
                  <li key={c.name} className="grid grid-cols-[132px_88px_1fr] items-start gap-2 py-1.5">
                    <span className="flex items-center gap-2 font-semibold text-slate-900">
                      <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${c.dot}`} />
                      {c.name}
                    </span>
                    <span className="text-[12px]/[20px] font-medium text-slate-400">{c.group}</span>
                    <span className="text-slate-600">{c.text}</span>
                  </li>
                ))}
              </ul>
            </section>

            {/* 2. Quy mô */}
            <section className="rounded-xl border border-slate-200 bg-white p-3">
              {sectionTitle(2, "Quy mô ngách (Bán/tháng POD)")}
              <div className="flex flex-wrap gap-2">
                {SIZE_TIERS.map((t) => (
                  <span key={t.id} className={`rounded-lg px-3 py-1.5 font-semibold ${t.cls}`}>
                    {t.label} <span className="font-medium opacity-80">{t.hint}</span>
                  </span>
                ))}
              </div>
            </section>

            {/* 3. Cách chấm Đánh giá */}
            <section className="rounded-xl border border-slate-200 bg-white p-3">
              {sectionTitle(3, "Đánh giá = độ dễ vào ngách")}
              <table className="w-full overflow-hidden rounded-lg text-[13px]">
                <thead>
                  <tr className="text-left text-[12px] font-semibold">
                    <th className="pb-1.5 text-slate-500">Tiêu chí</th>
                    <th className="pb-1.5 text-center text-emerald-700">● Tốt · 2đ</th>
                    <th className="pb-1.5 text-center text-amber-700">◐ Trung bình · 1đ</th>
                    <th className="pb-1.5 text-center text-rose-700">○ Kém · 0đ</th>
                  </tr>
                </thead>
                <tbody>
                  {criteria.map((c) => (
                    <tr key={c.name} className="border-t border-slate-100">
                      <td className="py-1.5 pr-2">
                        <div className="font-semibold text-slate-900">{c.name}</div>
                        <div className="text-[12px] text-slate-400">{c.hint}</div>
                      </td>
                      <td className="px-1 py-1.5"><div className="rounded-md bg-emerald-50 py-1 text-center font-semibold tabular-nums text-emerald-800">{c.good}</div></td>
                      <td className="px-1 py-1.5"><div className="rounded-md bg-amber-50 py-1 text-center font-semibold tabular-nums text-amber-800">{c.ok}</div></td>
                      <td className="px-1 py-1.5"><div className="rounded-md bg-rose-50 py-1 text-center font-semibold tabular-nums text-rose-800">{c.bad}</div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="mt-3 rounded-lg border border-[#BFDBFE] bg-[#ECFDF5] p-3 text-[13px] text-slate-700">
                <p className="font-semibold text-[#1E40AF]">Cách ra nhãn</p>
                <p className="mt-1">Lấy điểm trung bình các tiêu chí có số liệu (cần ít nhất 2):</p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 font-semibold text-emerald-800">● Tốt từ 1,4</span>
                  <span className="rounded-full bg-amber-100 px-2.5 py-0.5 font-semibold text-amber-800">◐ Trung bình từ 0,8</span>
                  <span className="rounded-full bg-rose-100 px-2.5 py-0.5 font-semibold text-rose-800">○ Kém dưới 0,8</span>
                </div>
                {rules.capSmall && <p className="mt-1.5">Ngách Nhỏ (dưới {n0(rules.sizeMid)}/tháng) tối đa Trung bình.</p>}
                <p className="mt-1.5 text-[12px] text-slate-500">
                  Ngưỡng mặc định chia theo phân bố thật, chưa đối chiếu với SKU đã WIN / Hủy. Chỉnh ở Bộ lọc → Cách chấm Đánh giá.
                </p>
              </div>
            </section>

            {/* 4. Cột bật thêm */}
            <details className="rounded-xl border border-slate-200 bg-white p-3">
              <summary className="cursor-pointer text-[13px] font-bold text-slate-800">Các cột bật thêm ở nút Cột ({extra.length})</summary>
              <dl className="mt-2 grid grid-cols-[120px_1fr] gap-x-3 gap-y-1.5">
                {extra.map(([term, desc]) => (
                  <Fragment key={term}>
                    <dt className="font-semibold text-slate-800">{term}</dt>
                    <dd className="text-slate-600">{desc}</dd>
                  </Fragment>
                ))}
              </dl>
            </details>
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
  full = false,
  highlight = true,
}: {
  value: string;
  label: string;
  placeholder: string;
  onChange: (v: string) => void;
  /** Giãn hết bề ngang ô chứa (bảng lọc); mặc định rộng cố định. */
  full?: boolean;
  /** Tô xanh khi có giá trị (ô lọc). Ô cấu hình luôn có số → tắt để không xanh cả bảng. */
  highlight?: boolean;
}) {
  return (
    <input
      type="number"
      inputMode="decimal"
      aria-label={label}
      placeholder={placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={`h-9 rounded-lg border px-2.5 text-right tabular-nums placeholder:text-slate-400 transition-colors focus-visible:border-[#2D8952] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2D8952]/20 ${
        full ? "w-full min-w-0" : "w-24 shrink-0"
      } ${
        highlight && value
          ? "border-[#6EE7B7] bg-[#ECFDF5] font-semibold text-[#1E3A8A]"
          : "border-slate-300 bg-white text-slate-900 hover:border-slate-400"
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
function sizeTiersFor(rules: ScoreRules): Array<{ id: SizeTier; label: string; hint: string; cls: string }> {
  return [
    { id: "large", label: "Lớn", hint: `≥ ${n0(rules.sizeLarge)}/tháng`, cls: "bg-[#D1FAE5] text-[#1E40AF]" },
    { id: "mid", label: "Vừa", hint: `${n0(rules.sizeMid)} – ${n0(rules.sizeLarge)}/tháng`, cls: "bg-slate-100 text-slate-700" },
    { id: "small", label: "Nhỏ", hint: `< ${n0(rules.sizeMid)}/tháng`, cls: "bg-amber-50 text-amber-800" },
  ];
}
const OFF_TOPIC_WARN = 40;

function rowTrend(row: MarketOverviewRow): number | null {
  return trendPct(row.summary?.podSales, row.previous?.podSales);
}

function value(row: MarketOverviewRow, key: SortKey, rules: ScoreRules): number | string | null {
  if (key === "keyword") return row.keyword;
  if (key === "lastRunAt") return row.lastRunAt;
  if (key === "trendPct") return rowTrend(row);
  if (key === "verdictScore") return evaluateNiche(row.summary, rowTrend(row), rules)?.score ?? null;
  return row.summary?.[key] ?? null;
}

function renderCell(id: ColumnId, r: MarketOverviewRow, rules: ScoreRules) {
  const s = r.summary;
  switch (id) {
    case "lastRunAt":
      return r.lastRunAt
        ? new Date(r.lastRunAt).toLocaleDateString("vi-VN", {
            timeZone: "Asia/Ho_Chi_Minh",
          })
        : "chờ chạy";
    case "verdictScore": {
      const verdict = evaluateNiche(s, rowTrend(r), rules);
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
    case "ownUnits": {
      if (s?.ownUnits == null) return <span className="text-slate-400" title="Chưa có dữ liệu tính riêng — hệ thống đang cập nhật bù">–</span>;
      const tip = `Cách tính: Tổng units/tháng của ${fmt(s.ownUnitsCount)} ASIN có số riêng (H10 Xray / 1 biến thể / nhãn bought Amazon). Bỏ qua ASIN nhiều biến thể chưa có số riêng.`;
      return (
        <span title={tip} className="font-medium tabular-nums text-slate-900">
          {fmt(Math.round(s.ownUnits))}
        </span>
      );
    }
    case "ownRevenue": {
      if (s?.ownRevenue == null) return <span className="text-slate-400" title="Chưa có dữ liệu tính riêng — hệ thống đang cập nhật bù">–</span>;
      const tip = `Cách tính: Tổng (Units × Giá) của ${fmt(s.ownRevenueCount)} ASIN có số riêng và có giá.`;
      return (
        <span title={tip} className="font-medium tabular-nums text-slate-900">
          ${fmt(Math.round(s.ownRevenue))}
        </span>
      );
    }
    case "avgUnits": {
      if (s?.avgUnits == null) return <span className="text-slate-400" title="Chưa có ASIN có số riêng để tính trung bình">–</span>;
      const tip = `Cách tính: ${fmt(Math.round(s.ownUnits ?? 0))} units ÷ ${fmt(s.ownUnitsCount)} ASIN có số = ${fmt(Math.round(s.avgUnits))} units/ASIN`;
      return (
        <span title={tip} className="tabular-nums text-slate-800">
          {fmt(Math.round(s.avgUnits))}
        </span>
      );
    }
    case "avgRevenue": {
      if (s?.avgRevenue == null) return <span className="text-slate-400" title="Chưa có ASIN có doanh thu riêng để tính trung bình">–</span>;
      const tip = `Cách tính: $${fmt(Math.round(s.ownRevenue ?? 0))} ÷ ${fmt(s.ownRevenueCount)} ASIN có doanh thu = $${fmt(Math.round(s.avgRevenue))}/ASIN`;
      return (
        <span title={tip} className="tabular-nums text-slate-800">
          ${fmt(Math.round(s.avgRevenue))}
        </span>
      );
    }
    case "medianPrice":
      return s?.medianPrice != null ? `$${s.medianPrice}` : "–";
    case "fbaPct":
    case "top3SharePct":
      return s?.[id] != null ? `${s[id]}%` : "–";
    case "materials":
      return s?.materials || "–";
    case "top":
      return (
        // Ảnh nằm giữa ô 52px nên kéo sang trái cho ảnh đầu thẳng với tên cột
        <div className="-ml-2 flex gap-1.5">
          {(s?.top ?? []).map((t) => (
            <a
              key={t.asin}
              href={`https://www.amazon.com/dp/${t.asin}`}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => e.stopPropagation()}
              title={`${t.title}\n${t.asin} · ${fmt(t.sales)}/tháng · ${fmt(t.reviews)} review`}
              className="block w-[52px] text-center text-[11px]/[14px] text-slate-600 hover:text-[#236E41]"
            >
              {t.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={t.image}
                  alt=""
                  loading="lazy"
                  className="mx-auto size-11 rounded border border-slate-200 object-contain"
                />
              ) : (
                <div className="mx-auto size-11 rounded bg-slate-100" />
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

/** Bảng đã tải theo từng mốc tuổi listing (server chỉ gửi số của mốc đang xem) và tháng xem lại (null = mới nhất). */
type LoadedOverview = { age: AgeChoice; month: string | null; rows: MarketOverviewRow[]; firstMonth: string | null; etag: string | null };
type LoadedPodAsins = { month: string | null; byRun: Record<string, number[]>; etag: string | null };
const overviewMemCache = new Map<string, LoadedOverview>();
const podAsinsMemCache = new Map<string, LoadedPodAsins>();
const overviewCacheKey = (age: AgeChoice, month: string | null) => `${age}${month ? `@${month}` : ""}`;
const monthParam = (month: string | null) => (month ? `month=${month}` : "");

async function fetchOverview(age: AgeChoice, month: string | null): Promise<LoadedOverview> {
  const cacheKey = overviewCacheKey(age, month);
  const cached = overviewMemCache.get(cacheKey);
  const headers: HeadersInit = cached?.etag ? { "If-None-Match": cached.etag } : {};
  const res = await fetch(`/api/niche-research/overview?age=${age}&${monthParam(month)}`, { cache: "no-store", headers });
  if (res.status === 304 && cached) return cached;
  const body = await res.json();
  if (!res.ok)
    throw new Error(body.error || "Không tải được tổng quan thị trường.");
  const loaded: LoadedOverview = { age, month, rows: body.rows, firstMonth: body.firstMonth ?? null, etag: res.headers.get("etag") };
  overviewMemCache.set(cacheKey, loaded);
  // Mỗi bản ~7.000 ngách: chỉ giữ 1 bản tháng cũ trong trình duyệt
  trimCache(overviewMemCache, (k) => k.includes("@"), 1);
  return loaded;
}

async function fetchPodAsins(month: string | null): Promise<LoadedPodAsins> {
  const cacheKey = month ? `@${month}` : "";
  const cached = podAsinsMemCache.get(cacheKey);
  const headers: HeadersInit = cached?.etag ? { "If-None-Match": cached.etag } : {};
  const res = await fetch(`/api/niche-research/overview/pod-asins?${monthParam(month)}`, {
    cache: "no-store",
    headers,
  });
  if (res.status === 304 && cached) return cached;
  if (!res.ok) return cached ?? { month, byRun: {}, etag: null };
  const body: { byRun?: Record<string, number[]> } = await res.json();
  const loaded: LoadedPodAsins = { month, byRun: body.byRun ?? {}, etag: res.headers.get("etag") ?? cached?.etag ?? null };
  podAsinsMemCache.set(cacheKey, loaded);
  trimCache(podAsinsMemCache, (k) => k.includes("@"), 1);
  return loaded;
}

function parseAsinQuery(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const dpMatch = trimmed.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})(?:[/?#]|$)/i);
  const candidate = (dpMatch ? dpMatch[1] : trimmed).toUpperCase();
  return /^(?=.*\d)[A-Z0-9]{10}$/.test(candidate) ? candidate : null;
}

export function MarketOverview({
  onOpenRun,
  onDefChange,
  refreshKey,
  month,
  onMonthChange,
  onFirstMonth,
}: {
  onOpenRun: (runId: string, fulfillment?: "" | "fba" | "fbm", searchAsin?: string) => void;
  /** Báo cách đếm Bán tốt / Mới nổi đang áp dụng (cho bảng giải thích ở góc trên trang). */
  onDefChange?: (def: Def) => void;
  refreshKey?: unknown;
  /** Tháng xem lại (ô lịch ở góc trên trang): null = bản quét mới nhất; "2026-12" = lượt quét cuối cùng tính tới hết tháng đó. */
  month: string | null;
  onMonthChange: (month: string | null) => void;
  /** Báo tháng đầu tiên có dữ liệu quét, để ô lịch làm mờ các tháng trước đó. */
  onFirstMonth: (month: string | null) => void;
}) {
  const [loaded, setLoaded] = useState<LoadedOverview | null>(() => overviewMemCache.get(overviewCacheKey(DEFAULT_AGE, null)) ?? null);
  const rows = loaded?.rows ?? null;
  // ASIN POD theo lượt quét (mã số) — tải riêng sau bảng vì truy vấn chậm; null = đang tải
  const [pod, setPod] = useState<LoadedPodAsins | null>(() => podAsinsMemCache.get("") ?? null);
  const podByRun = pod && loaded && pod.month === loaded.month ? pod.byRun : null;
  const [error, setError] = useState<string | null>(null);
  const [group, setGroup] = useState("");
  const [fulfillment, setFulfillment] = useNichePref("nicheFulfillment", "");
  const [productType, setProductType] = useState("ornament");
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const asinQuery = useMemo(() => parseAsinQuery(deferredQuery), [deferredQuery]);
  const [asinMatch, setAsinMatch] = useState<{ asin: string; month: string | null; runIds: Set<string> } | null>(null);
  const asinSearching = Boolean(asinQuery && (asinMatch?.asin !== asinQuery || asinMatch.month !== month));
  // Luôn chỉ hiện ngách đã có dữ liệu (bỏ ô tích 08/12/2026 — ngách chưa quét toàn số trống)
  const onlyCrawled = true;
  const [hideZeroAsin, setHideZeroAsin] = useState(false);
  // Tuổi listing tính vào số liệu ngách: ≤ 3 / 6 / 12 tháng hoặc mọi listing (mặc định 12 tháng)
  const [ageWindow, setAgeWindow] = useState<AgeChoice>(DEFAULT_AGE);
  const [draftAge, setDraftAge] = useState<AgeChoice>(DEFAULT_AGE);
  const [sortKey, setSortKey] = useState<SortKey>("ownUnits");
  const [visibleColumns, setVisibleColumns] = useMarketColumns();
  const shownColumns = COLUMNS.filter((c) => visibleColumns.includes(c.id));
  const tableMinWidth = NICHE_COL_WIDTH + shownColumns.reduce((sum, c) => sum + COLUMN_WIDTH[c.id], 0);
  const [asc, setAsc] = useState(false);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const sectionRef = useRef<HTMLElement>(null);
  // Tiêu đề bảng (dính theo trang) và thân bảng (cuộn ngang) — đồng bộ cuộn ngang
  const headScrollRef = useRef<HTMLDivElement>(null);
  const bodyScrollRef = useRef<HTMLDivElement>(null);
  // Bộ lọc đang áp dụng (ranges, def) và bản nháp đang gõ trong bảng lọc — chỉ áp khi bấm "Áp dụng"
  const [ranges, setRanges] = useState<Ranges>({});
  // Định nghĩa tự đặt: "Bán tốt" = ASIN bán trong khoảng; "Mới nổi" = lên kệ ≤ N ngày và bán ≥ M/tháng
  const [def, setDef] = useState(DEFAULT_DEF);
  const [draftRanges, setDraftRanges] = useState<Ranges>({});
  const [draftDef, setDraftDef] = useState(DEFAULT_DEF);
  // Cấu hình chấm Đánh giá (lưu theo trình duyệt) + bản nháp trong bảng lọc
  const [rules, setRules] = useScoreRules();
  const [draftRules, setDraftRules] = useState<RulesDraft>(() => toDraft(DEFAULT_SCORE_RULES));
  const rulesChanged = JSON.stringify(rules) !== JSON.stringify(DEFAULT_SCORE_RULES);
  const [filtersOpen, setFiltersOpen] = useState(false);
  // Bảng lọc chia 2 tab: lọc ngách (dùng thường xuyên) / cách đếm & chấm điểm (ít khi chỉnh)
  const [panelTab, setPanelTab] = useState<"filter" | "settings">("filter");
  const defChanged = JSON.stringify(def) !== JSON.stringify(DEFAULT_DEF);
  const activeRanges = countRanges(ranges);
  // Tuổi listing khác mặc định → tính là một bộ lọc đang bật
  const filterCount =
    activeRanges + (defChanged ? 1 : 0) + (ageWindow === DEFAULT_AGE ? 0 : 1);
  const draftDirty =
    JSON.stringify(fromDraft(draftRules, rules)) !== JSON.stringify(rules) ||
    JSON.stringify(draftRanges) !== JSON.stringify(ranges) ||
    draftAge !== ageWindow ||
    JSON.stringify(draftDef) !== JSON.stringify(def);
  const setDraftRange = (key: RangeKey, side: "min" | "max", v: string) =>
    setDraftRanges((cur) => ({
      ...cur,
      [key]: { min: cur[key]?.min ?? "", max: cur[key]?.max ?? "", [side]: v },
    }));
  function toggleFilters() {
    if (!filtersOpen) {
      setDraftRules(toDraft(rules));
      setDraftRanges(ranges);
      setDraftAge(ageWindow);
      setDraftDef(def);
    }
    setFiltersOpen((v) => !v);
  }
  /** Áp dụng bộ lọc. Nhấn Enter trong ô → áp dụng nhưng giữ bảng lọc mở; bấm "Áp dụng" → áp dụng rồi đóng. */
  function applyFilters(close = true) {
    setRules(fromDraft(draftRules, rules));
    setRanges(draftRanges);
    setAgeWindow(draftAge);
    setDef(draftDef);
    onDefChange?.(draftDef);
    if (close) setFiltersOpen(false);
  }
  function clearFilters() {
    setRanges({});
    setAgeWindow(DEFAULT_AGE);
    setDraftAge(DEFAULT_AGE);
    setDef(DEFAULT_DEF);
    onDefChange?.(DEFAULT_DEF);
    setDraftRanges({});
    setDraftDef(DEFAULT_DEF);
  }

  useEffect(() => {
    let cancelled = false;
    fetchOverview(ageWindow, month)
      .then((next) => {
        if (cancelled) return;
        setLoaded(next);
        onFirstMonth(next.firstMonth);
        setError(null);
      })
      .catch((e) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [refreshKey, ageWindow, month, onFirstMonth]);

  useEffect(() => {
    let cancelled = false;
    // Không chặn bảng: số ASIN POD không trùng điền vào card khi có
    fetchPodAsins(month)
      .then((next) => !cancelled && setPod(next))
      .catch(() => !cancelled && setPod((cur) => (cur?.month === month ? cur : { month, byRun: {}, etag: null })));
    return () => {
      cancelled = true;
    };
  }, [refreshKey, month]);

  useEffect(() => {
    if (!asinQuery) return;
    let cancelled = false;
    fetch(`/api/niche-research/overview/find-asin?asin=${encodeURIComponent(asinQuery)}&${monthParam(month)}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : { runIds: [] }))
      .then((body: { runIds?: string[] }) => {
        if (!cancelled) setAsinMatch({ asin: asinQuery, month, runIds: new Set(body.runIds ?? []) });
      })
      .catch(() => {
        if (!cancelled) setAsinMatch({ asin: asinQuery, month, runIds: new Set() });
      });
    return () => {
      cancelled = true;
    };
  }, [asinQuery, month]);

  // Đổi mốc tuổi: giữ bảng của mốc cũ tới khi tải xong mốc mới
  const shownAge = loaded?.age ?? ageWindow;
  // Đếm lại Bán tốt / Mới nổi theo định nghĩa đang đặt (từ points lưu trong tóm tắt mỗi lần quét)
  const derivedRows = useMemo(
    () =>
      (rows ?? []).map((r) => {
        if (!r.summary) return r;
        // Lọc theo tuổi listing: dùng phần byAge của tóm tắt (lượt cũ chưa tính bù thì vẫn hiện số toàn bộ);
        // xu hướng so với cùng mốc của lượt trước (lượt trước chưa có → không so)
        const aged = shownAge !== "all" ? r.summary.byAge?.[shownAge] : undefined;
        // Cột "ASIN" = số ASIN thu được của ngách (như khi bấm vào ngách), không theo tuổi listing
        const summary = aged
          ? { ...aged, podCount: r.summary.asinCount, offTopicPct: r.summary.offTopicPct, unknownAgeCount: r.summary.unknownAgeCount }
          : { ...r.summary, podCount: r.summary.asinCount };
        const prevAged = aged ? r.previous?.byAge?.[shownAge] : undefined;
        const previous = aged ? (prevAged && r.previous ? { ...r.previous, ...prevAged } : null) : r.previous;
        const points = summary?.points;
        if (!summary || !points) {
          return { ...r, summary, previous };
        }
        return {
          ...r,
          previous,
          summary: { ...summary, ...countDefined(points, def) },
        };
      }),
    [rows, def, shownAge],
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

  // Nhiều keyword cùng ngách + phôi (ngách nhỏ gắn ngách mẹ, keyword quét sâu) → hiện keyword để phân biệt các dòng
  const sharedNicheKeys = useMemo(() => {
    const count = new Map<string, number>();
    for (const r of rows ?? []) {
      if (!r.niche) continue;
      const key = `${r.niche.toLowerCase()}|${r.productType ?? ""}`;
      count.set(key, (count.get(key) ?? 0) + 1);
    }
    return new Set([...count].filter(([, n]) => n > 1).map(([key]) => key));
  }, [rows]);
  const rowLabel = (r: { niche?: string | null; keyword: string; productType?: string | null }) =>
    r.niche && !sharedNicheKeys.has(`${r.niche.toLowerCase()}|${r.productType ?? ""}`) ? r.niche : r.keyword;

  // Ngách khớp mọi bộ lọc — cũng là tập để tính thống kê tổng quan
  const baseRows = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return derivedRows.filter(
      (r) =>
        (!productType || (r.productType || FREE_KEYWORD) === productType) &&
        (!group || r.nicheGroup === group) &&
        (!fulfillment ||
          (r.summary?.fbaPct != null &&
            (fulfillment === "fba" ? r.summary.fbaPct >= 50 : r.summary.fbaPct < 50))) &&
        (!q ||
          (asinQuery
            ? Boolean(r.lastRunId && asinMatch?.asin === asinQuery && asinMatch.runIds.has(r.lastRunId))
            : r.keyword.toLowerCase().includes(q) ||
              (r.niche ?? "").toLowerCase().includes(q) ||
              (r.variants ?? []).some((v) => v.toLowerCase().includes(q)))) &&
        (!onlyCrawled || r.summary) &&
        (!hideZeroAsin || (r.summary?.podCount ?? 0) > 0) &&
        inRanges(r, ranges),
    );
  }, [derivedRows, productType, group, fulfillment, deferredQuery, asinQuery, asinMatch, onlyCrawled, hideZeroAsin, ranges]);

  const stats = useMemo(() => {
    const prices: number[] = [];
    // ASIN không trùng: một ASIN nằm ở nhiều ngách chỉ đếm một lần (mã số từ API, cùng ASIN = cùng số)
    const unique = new Set<number>();
    for (const r of baseRows) {
      if (r.summary?.medianPrice != null) prices.push(r.summary.medianPrice);
      const ids = r.lastRunId ? podByRun?.[r.lastRunId] : undefined;
      if (ids) {
        for (let i = 0; i < ids.length; i++) unique.add(ids[i]);
      }
    }
    return {
      asins: podByRun ? unique.size : null,
      avgPrice: prices.length ? prices.reduce((a, b) => a + b, 0) / prices.length : null,
      medianPrice: median(prices),
      priceMin: prices.length ? Math.min(...prices) : null,
      priceMax: prices.length ? Math.max(...prices) : null,
    };
  }, [baseRows, podByRun]);

  const shown = useMemo(() => {
    return [...baseRows].sort((a, b) => {
      const va = value(a, sortKey, rules);
      const vb = value(b, sortKey, rules);
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      const cmp =
        typeof va === "string"
          ? va.localeCompare(String(vb))
          : va - (vb as number);
      return asc ? cmp : -cmp;
    });
  }, [baseRows, sortKey, asc, rules]);

  // Phân trang: đổi lọc / sắp xếp / tab thì quay về trang 1
  const pageKey = JSON.stringify([
    productType,
    group,
    fulfillment,
    query,
    onlyCrawled,
    ageWindow,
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
  // Đổi trang → cuộn lên đầu bảng ngách
  const goToPage = (p: number) => {
    setPage(p);
    sectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const pageRows = shown.slice((page - 1) * pageSize, page * pageSize);

  // Tab phôi: mỗi phôi một tab, kèm số ngách (vừa quét trước, rồi nhiều ngách trước, keyword tự do cuối)
  const productTabs = useMemo(() => {
    const stats = new Map<string, ProductTabStat>();
    for (const r of rows ?? []) {
      if (onlyCrawled && !r.summary) continue;
      const key = r.productType || FREE_KEYWORD;
      const s = stats.get(key) ?? { key, count: 0, lastRunAt: null };
      s.count += 1;
      if (r.lastRunAt && (!s.lastRunAt || r.lastRunAt > s.lastRunAt)) s.lastRunAt = r.lastRunAt;
      stats.set(key, s);
    }
    return orderProductTabs([...stats.values()], FREE_KEYWORD);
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
        <div className="relative w-56 overflow-hidden rounded-lg bg-white">
          <ThemeImage slot="searchAccent" className="pointer-events-none absolute bottom-0 right-1 z-0 h-[34px] w-auto object-contain opacity-65" />
          <input
            data-tour="niche-search-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm ngách hoặc dán ASIN"
            title="Nhập tên ngách hoặc dán mã ASIN / link Amazon để tìm các ngách có chứa ASIN đó"
            className="relative z-10 min-h-[40px] w-full rounded-lg border border-slate-300 bg-transparent pl-3 pr-14 focus-visible:outline-2 focus-visible:outline-[#2D8952]"
          />
        </div>
        {asinQuery && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#ECFDF5] px-2.5 py-1 text-[12px] font-semibold text-[#236E41] ring-1 ring-[#6EE7B7]">
            {asinSearching ? `Đang tìm ${asinQuery}…` : `Ngách chứa ${asinQuery}`}
          </span>
        )}
        <select
          data-tour="niche-group-select"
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
        <select
          data-tour="niche-fulfillment-select"
          aria-label="Lọc theo hình thức giao hàng FBA/FBM"
          value={fulfillment}
          onChange={(e) => setFulfillment(e.target.value as "" | "fba" | "fbm")}
          className={`min-h-[40px] rounded-lg border px-2.5 font-semibold transition-colors ${
            fulfillment === "fba"
              ? "border-sky-400 bg-sky-50 text-sky-800"
              : fulfillment === "fbm"
                ? "border-violet-400 bg-violet-50 text-violet-800"
                : "border-slate-300 bg-white text-slate-900"
          }`}
        >
          <option value="">Mọi FBA/FBM</option>
          <option value="fba">Chủ yếu FBA</option>
          <option value="fbm">Chủ yếu FBM</option>
        </select>
        <button
          type="button"
          aria-pressed={hideZeroAsin}
          onClick={() => setHideZeroAsin((v) => !v)}
          title="Ẩn các ngách có 0 ASIN"
          className={`min-h-[40px] rounded-lg border px-3 font-semibold transition-colors ${
            hideZeroAsin
              ? "border-[#2D8952] bg-[#D1FAE5] text-[#236E41]"
              : "border-slate-300 bg-white text-slate-700 hover:border-[#2D8952] hover:text-[#236E41]"
          }`}
        >
          Ẩn ngách 0
        </button>
        {filterCount > 0 && (
          <button
            type="button"
            onClick={clearFilters}
            className="min-h-[40px] rounded-lg px-2 font-semibold text-[#236E41] hover:bg-[#ECFDF5]"
          >
            Xoá lọc
          </button>
        )}
        <span
          className="ml-auto text-slate-500"
          title="Ngách đang hiện · đã quét / tổng ngách đang theo dõi"
        >
          {shown.length.toLocaleString("en-US")} ngách
          {loaded && loaded.month !== month && !error
            ? " · đang tải tháng đã chọn…"
            : loaded && loaded.age !== ageWindow && !error && " · đang tải mốc tuổi mới…"}
          {rows &&
            ` · ${crawled.toLocaleString("en-US")}/${rows.length.toLocaleString("en-US")} đã quét`}
        </span>
        <ColumnsMenu visible={visibleColumns} onChange={setVisibleColumns} />
        {/* Bộ lọc: icon phễu ở góc phải (số tròn = số bộ lọc đang bật) */}
        <button
          type="button"
          data-tour="niche-filter-btn"
          data-tour-safe
          aria-expanded={filtersOpen}
          aria-label={filterCount ? `Bộ lọc (${filterCount} đang bật)` : "Bộ lọc"}
          title="Bộ lọc"
          onClick={toggleFilters}
          className={`relative flex size-10 shrink-0 items-center justify-center rounded-lg border transition-colors duration-150 ${
            filtersOpen || filterCount
              ? "border-[#2D8952] bg-[#D1FAE5] text-[#236E41]"
              : "border-slate-300 bg-white text-slate-700 hover:border-[#2D8952] hover:text-[#2D8952]"
          }`}
        >
          <FunnelIcon aria-hidden="true" size={19} weight={filterCount ? "fill" : "regular"} />
          {filterCount > 0 && (
            <span className="absolute -right-1.5 -top-1.5 flex size-[18px] items-center justify-center rounded-full bg-[#2D8952] text-[11px] font-bold tabular-nums text-white">
              {filterCount}
            </span>
          )}
        </button>
      </div>

      {month && <SnapshotMonthNotice month={month} onReset={() => onMonthChange(null)} />}

      {rows && baseRows.length > 0 && (
        <div data-tour="niche-kpi-row" className="grid grid-cols-1 gap-3 border-t border-slate-100 bg-slate-50/60 px-4 py-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard tone="blue" icon={<SquaresFourIcon weight="bold" />} label="Số ngách" value={fmt(baseRows.length)} hint="khớp bộ lọc đang chọn" />
          <StatCard
            tone="violet"
            icon={<PackageIcon weight="bold" />}
            label="ASIN POD"
            value={stats.asins == null ? "…" : fmt(stats.asins)}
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
          data-tour="niche-filter-panel"
          onSubmit={(e) => {
            // Enter trong ô nhập: áp dụng ngay, giữ bảng lọc mở để chỉnh tiếp
            e.preventDefault();
            applyFilters(false);
          }}
          className="border-y border-slate-200 bg-white text-[14px]"
        >
          {/* Tab trong bảng lọc */}
          <div role="tablist" aria-label="Bảng lọc" className="flex items-center gap-5 border-b border-slate-100 px-4">
            {([
              { id: "filter", label: "Lọc ngách", badge: countRanges(draftRanges) + (draftAge === DEFAULT_AGE ? 0 : 1) || null },
              { id: "settings", label: "Cách đếm & chấm điểm", badge: null },
            ] as const).map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={panelTab === t.id}
                onClick={() => setPanelTab(t.id)}
                className={`-mb-px flex items-center gap-1.5 border-b-2 py-2.5 text-[13px] font-semibold transition-colors ${
                  panelTab === t.id ? "border-[#2D8952] text-[#236E41]" : "border-transparent text-slate-500 hover:text-slate-800"
                }`}
              >
                {t.label}
                {t.badge != null && (
                  <span className="rounded-full bg-[#2D8952] px-1.5 text-[11px] font-bold text-white tabular-nums">{t.badge}</span>
                )}
                {t.id === "settings" && (defChanged || rulesChanged) && (
                  <span title="Đã chỉnh khác mặc định" className="size-1.5 rounded-full bg-amber-500" />
                )}
              </button>
            ))}
          </div>

          <div className="px-4 py-4">
            {panelTab === "filter" ? (
              <div className="grid gap-x-6 gap-y-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
                {/* Tuổi listing tính vào số liệu ngách (mặc định ≤ 12 tháng — listing lâu năm team không cạnh tranh) */}
                <section className="min-w-0">
                  <h4 className="mb-3 text-[12px] font-semibold uppercase tracking-wide text-slate-500">Listing</h4>
                  <div className="mb-1 text-[13px] font-medium text-slate-700">Lên kệ trong</div>
                  <div role="radiogroup" aria-label="Tuổi listing tính vào ngách" className="grid grid-cols-2 gap-0.5 rounded-lg border border-slate-300 bg-white p-0.5">
                    {AGE_CHOICES.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        role="radio"
                        aria-checked={draftAge === t.id}
                        title={t.hint}
                        onClick={() => setDraftAge(t.id)}
                        className={`min-h-[34px] rounded-md px-2 font-semibold ${
                          draftAge === t.id ? "bg-[#2D8952] text-white" : "text-slate-600 hover:bg-slate-50 hover:text-slate-950"
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                  <p className="mt-1.5 text-[12px] text-slate-500">Bán/tháng, ASIN bán tốt, Mới nổi, top bán chạy và xu hướng chỉ tính ASIN lên kệ trong khoảng này.</p>
                </section>
                {FILTER_GROUPS.map((g) => (
                  <section key={g.title} className="min-w-0">
                    <h4 className="mb-3 text-[12px] font-semibold uppercase tracking-wide text-slate-500">{g.title}</h4>
                    <div className="space-y-3">
                      {g.fields.map((f) => (
                        <div key={f.key}>
                          <div className="mb-1 text-[13px] font-medium text-slate-700">
                            {f.label}
                            {f.unit && <span className="font-normal text-slate-400"> ({f.unit})</span>}
                          </div>
                          <div className="flex items-center gap-2">
                            <RangeInput
                              full
                              value={draftRanges[f.key]?.min ?? ""}
                              label={`${f.label} từ`}
                              placeholder="Từ"
                              onChange={(v) => setDraftRange(f.key, "min", v)}
                            />
                            <span className="text-slate-300">–</span>
                            <RangeInput
                              full
                              value={draftRanges[f.key]?.max ?? ""}
                              label={`${f.label} đến`}
                              placeholder="Đến"
                              onChange={(v) => setDraftRange(f.key, "max", v)}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            ) : (
              <div className="grid items-start gap-4 lg:grid-cols-2">
            {/* Cách đếm: đổi ở đây thì cột Bán tốt / Mới nổi đếm lại cho từng ngách */}
            <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-4">
              <h3 className="mb-2 font-bold text-slate-800">Cách đếm</h3>
              <div className="grid grid-cols-[max-content_max-content] items-center gap-x-4 gap-y-1.5">
                <FieldLabel title="Bán chạy" hint="sales/tháng của SP" />
                <span className="flex items-center gap-1.5">
                  <RangeInput
                  highlight={false}
                    value={draftDef.winMin}
                    label="Bán tốt từ"
                    placeholder="từ"
                    onChange={(v) => setDraftDef({ ...draftDef, winMin: v })}
                  />
                  <span className="text-slate-400">–</span>
                  <RangeInput
                  highlight={false}
                    value={draftDef.winMax}
                    label="Bán tốt đến"
                    placeholder="∞"
                    onChange={(v) => setDraftDef({ ...draftDef, winMax: v })}
                  />
                </span>
                <FieldLabel title="SP mới" hint="lên kệ tối đa (ngày)" />
                <RangeInput
                  highlight={false}
                  value={draftDef.newDays}
                  label="Mới nổi số ngày lên kệ tối đa"
                  placeholder="ngày"
                  onChange={(v) => setDraftDef({ ...draftDef, newDays: v })}
                />
                <FieldLabel title="" hint="và sales tối thiểu/tháng" />
                <RangeInput
                  highlight={false}
                  value={draftDef.newMinSales}
                  label="Mới nổi sales tối thiểu"
                  placeholder="sales"
                  onChange={(v) => setDraftDef({ ...draftDef, newMinSales: v })}
                />
              </div>
            </section>

            {/* Cách chấm Đánh giá: ngưỡng Tốt / Trung bình từng tiêu chí + quy mô ngách */}
            <section className="min-w-0 overflow-x-auto rounded-xl border border-slate-200 bg-white p-4">
              <h3 className="mb-2 font-bold text-slate-800">
                Cách chấm Đánh giá
                {rulesChanged && <span className="ml-2 text-[12px] font-semibold text-amber-700">đã chỉnh</span>}
              </h3>
              <div className="grid grid-cols-[max-content_max-content_max-content] items-center gap-x-3 gap-y-1.5">
                <span />
                <span className="text-center text-[12px] font-semibold text-emerald-700">Tốt</span>
                <span className="text-center text-[12px] font-semibold text-amber-700">Trung bình</span>
                {(
                  [
                    { key: "top3", title: "Top 3 chiếm", hint: "% doanh số, ≤", unit: "%" },
                    { key: "reviews", title: "Review top 10", hint: "trung vị, ≤", unit: "" },
                    { key: "fresh", title: "Mới nổi", hint: "% ASIN, ≥", unit: "%" },
                    { key: "trend", title: "Xu hướng", hint: "% so lần trước, ≥", unit: "%" },
                  ] as const
                ).map((f) => (
                  <Fragment key={f.key}>
                    <FieldLabel title={f.title} hint={f.hint} />
                    {(["good", "ok"] as const).map((side) => (
                      <RangeInput
                        highlight={false}
                        key={side}
                        value={draftRules[f.key][side]}
                        label={`${f.title} ${side === "good" ? "Tốt" : "Trung bình"}`}
                        placeholder={f.unit}
                        onChange={(v) =>
                          setDraftRules((cur) => ({ ...cur, [f.key]: { ...cur[f.key], [side]: v } }))
                        }
                      />
                    ))}
                  </Fragment>
                ))}
                <FieldLabel title="Quy mô" hint="Lớn ≥ / Nhỏ <" />
                <RangeInput
                  highlight={false}
                  value={draftRules.sizeLarge}
                  label="Ngách lớn từ (bán/tháng POD)"
                  placeholder="Lớn"
                  onChange={(v) => setDraftRules((cur) => ({ ...cur, sizeLarge: v }))}
                />
                <RangeInput
                  highlight={false}
                  value={draftRules.sizeMid}
                  label="Ngách nhỏ dưới (bán/tháng POD)"
                  placeholder="Nhỏ"
                  onChange={(v) => setDraftRules((cur) => ({ ...cur, sizeMid: v }))}
                />
              </div>
              <label className="mt-2 flex cursor-pointer items-center gap-2 text-slate-700">
                <input
                  type="checkbox"
                  className="size-[15px] accent-[#2D8952]"
                  checked={draftRules.capSmall}
                  onChange={(e) => setDraftRules((cur) => ({ ...cur, capSmall: e.target.checked }))}
                />
                Ngách Nhỏ tối đa Trung bình
              </label>
              <p className="mt-1 text-[12px] text-slate-500">Lưu theo trình duyệt của bạn.</p>
            </section>

              </div>
            )}
          </div>

          <div className="flex items-center gap-2 border-t border-slate-100 px-4 py-3">
            <button
              type="button"
              onClick={() => {
                if (panelTab === "filter") {
                  setDraftRanges({});
                  setDraftAge(DEFAULT_AGE);
                }
                else {
                  setDraftDef(DEFAULT_DEF);
                  setDraftRules(toDraft(DEFAULT_SCORE_RULES));
                }
              }}
              className="min-h-[36px] rounded-lg px-2.5 font-semibold text-slate-600 hover:bg-slate-100"
            >
              {panelTab === "filter" ? "Xoá các ô lọc" : "Về mặc định"}
            </button>
            {draftDirty && <span className="text-[13px] text-amber-700">Có thay đổi chưa áp dụng</span>}
            <div className="ml-auto flex items-center gap-2">
              <button
                type="button"
                onClick={() => setFiltersOpen(false)}
                className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-3 font-semibold text-slate-700 hover:bg-slate-50"
              >
                Huỷ
              </button>
              {/* Nút ẩn để Enter trong ô nhập vẫn gửi form (giữ bảng lọc mở) */}
              <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
              <button
                type="button"
                onClick={() => applyFilters(true)}
                className="min-h-[36px] rounded-lg bg-[#2D8952] px-4 font-semibold text-white hover:bg-[#236E41]"
              >
                Áp dụng
              </button>
            </div>
          </div>
        </form>
      )}

      {error && (
        <p className="mx-4 mb-3 rounded-lg bg-rose-50 px-3 py-2 text-[14px] text-rose-700">
          {error}
        </p>
      )}

      {/*
        Tiêu đề bảng dính theo TRANG: cuộn trang tới khi tiêu đề chạm mép trên thì khoá lại.
        Khung cuộn ngang của bảng không cho <thead> dính theo trang, nên tiêu đề là một bảng riêng (cùng colgroup,
        table-layout fixed → cột thẳng hàng) đặt sticky ngoài khung, trượt ngang theo bảng (scrollLeft đồng bộ).
      */}
      <div
        ref={headScrollRef}
        data-tour="niche-table"
        aria-hidden="false"
        className="sticky top-0 z-20 overflow-hidden shadow-xs"
      >
        <table className="w-full table-fixed text-[14px]/[20px]" style={{ minWidth: tableMinWidth }}>
          <colgroup>
            <col style={{ width: NICHE_COL_WIDTH }} />
            {shownColumns.map((c) => (
              <col key={c.id} style={c.id === "top" || c.id === "materials" ? { width: COLUMN_WIDTH[c.id] } : undefined} />
            ))}
          </colgroup>
          <thead className="bg-[#2D8952] text-left align-middle text-[14px] font-semibold text-white">
            <tr>
              <th className="px-4 py-3.5" title={HELP.keyword}>
                <button
                  type="button"
                  onClick={() => sortBy("keyword")}
                  className="hover:text-[#D1FAE5]"
                >
                  Ngách
                  <SortArrow active={sortKey === "keyword"} asc={asc} />
                </button>
              </th>
              {shownColumns.map((c) => (
                <th
                  key={c.id}
                  data-tour={
                    c.id === "verdictScore"
                      ? "niche-col-verdict"
                      : c.id === "ownUnits"
                        ? "niche-col-sales"
                        : c.id === "newWinners"
                          ? "niche-col-new"
                          : undefined
                  }
                  title={[c.sub, HELP[c.id]].filter(Boolean).join(" — ")}
                  className={`whitespace-nowrap px-2.5 py-3.5 ${c.right ? "text-right" : ""}`}
                >
                  {c.sort ? (
                    <button
                      type="button"
                      onClick={() => sortBy(c.id as SortKey)}
                      className="whitespace-nowrap hover:text-[#D1FAE5]"
                    >
                      {c.right && <SortArrow active={sortKey === c.id} asc={asc} before />}
                      {c.label}
                      {!c.right && <SortArrow active={sortKey === c.id} asc={asc} />}
                    </button>
                  ) : (
                    c.label
                  )}
                </th>
              ))}
            </tr>
          </thead>
        </table>
      </div>
      <div
        ref={bodyScrollRef}
        role="region"
        aria-label="Bảng tổng quan thị trường"
        tabIndex={0}
        onScroll={(e) => {
          if (headScrollRef.current) headScrollRef.current.scrollLeft = e.currentTarget.scrollLeft;
        }}
        className="overflow-x-auto [scrollbar-width:auto] [&::-webkit-scrollbar]:h-[12px] [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:border-2 [&::-webkit-scrollbar-thumb]:border-solid [&::-webkit-scrollbar-thumb]:border-[#F1F5F9] [&::-webkit-scrollbar-thumb]:bg-[#94A3B8] [&::-webkit-scrollbar-track]:bg-[#F1F5F9]"
      >
        <table className="w-full table-fixed text-[14px]/[20px]" style={{ minWidth: tableMinWidth }}>
          <colgroup>
            <col style={{ width: NICHE_COL_WIDTH }} />
            {shownColumns.map((c) => (
              <col key={c.id} style={c.id === "top" || c.id === "materials" ? { width: COLUMN_WIDTH[c.id] } : undefined} />
            ))}
          </colgroup>
          <tbody className="divide-y divide-slate-100 text-slate-950">
            {!rows && !error && (
              <>
                <tr>
                  <td colSpan={shownColumns.length + 1} className="border-b border-slate-100 bg-slate-50/70 px-4 py-2.5">
                    <div className="inline-flex items-center gap-2 text-[13px] font-semibold text-slate-600">
                      <SpinnerGapIcon size={16} weight="bold" className="animate-spin text-[#2D8952]" />
                      <span>Đang tải danh sách ngách...</span>
                    </div>
                  </td>
                </tr>
                {Array.from({ length: 8 }, (_, i) => (
                  <tr key={`overview-skeleton-${i}`}>
                    <td className="px-3 py-3">
                      <div className="h-4 w-44 rounded bg-slate-200/75 acc-shimmer" />
                      <div className="mt-1.5 h-3 w-24 rounded bg-slate-200/55 acc-shimmer" />
                    </td>
                    {shownColumns.map((c) => (
                      <td key={c.id} className="px-2.5 py-3">
                        <div className={`h-4 rounded bg-slate-200/65 acc-shimmer ${c.right ? "ml-auto w-14" : "w-20"}`} />
                      </td>
                    ))}
                  </tr>
                ))}
              </>
            )}
            {pageRows.map((r, idx) => {
              const open = () => r.lastRunId && onOpenRun(r.lastRunId, fulfillment, asinQuery ?? undefined);
              return (
                <Fragment key={r.watchItemId}>
                  <tr
                    data-tour={idx === 0 && r.lastRunId ? "niche-first-row" : undefined}
                    onClick={open}
                    title={
                      r.lastRunId
                        ? "Bấm để mở chi tiết ngách"
                        : "Ngách chưa được quét"
                    }
                    className={`align-middle ${r.lastRunId ? "cursor-pointer" : ""} even:bg-slate-50/60 hover:bg-[#ECFDF5]`}
                  >
                    <td className="px-4 py-2">
                      {r.lastRunId ? (
                        <button
                          type="button"
                          aria-haspopup="dialog"
                          onClick={(e) => {
                            e.stopPropagation();
                            open();
                          }}
                          title={`Keyword quét: "${r.keyword}"${r.variants?.length ? ` + ${r.variants.map((v) => `"${v}"`).join(", ")}` : ""}`}
                          className="text-left font-bold text-slate-950 hover:text-[#236E41]"
                        >
                          {rowLabel(r)}
                        </button>
                      ) : (
                        <span className="font-bold text-slate-500">
                          {rowLabel(r)}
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
                    </td>
                    {shownColumns.map((c) => (
                      <td
                        key={c.id}
                        className={`px-2.5 py-2 ${c.right ? "text-right tabular-nums" : ""} ${
                          c.id === "podSales" ? "font-bold" : ""
                        }`}
                      >
                        {renderCell(c.id, r, rules)}
                      </td>
                    ))}
                  </tr>
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {shown.length === 0 && rows && (
        <p className="border-t border-slate-100 py-8 text-center text-[14px] text-slate-600">
          {rows.length === 0
            ? 'Chưa có ngách nào. Thêm ngách ở Ngách của tôi → Thêm yêu cầu quét.'
            : "Không có ngách khớp bộ lọc."}
        </p>
      )}
      {shown.length > 0 && (
        // Cùng kiểu thanh phân trang của trang chi tiết ngách: số dòng bên trái, chuyển trang bên phải
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-2.5 text-[14px]/[20px] text-slate-700">
          <div className="flex flex-wrap items-center gap-3">
            <span>
              Hiển thị{" "}
              <b className="tabular-nums text-slate-950">
                {fmt((page - 1) * pageSize + 1)}–{fmt(Math.min(page * pageSize, shown.length))}
              </b>{" "}
              / <b className="tabular-nums text-slate-950">{fmt(shown.length)}</b> ngách
            </span>
            <label className="flex items-center gap-2 border-l border-slate-200 pl-3 font-medium">
              Dòng/trang
              <select
                aria-label="Dòng mỗi trang"
                value={pageSize}
                onChange={(e) => setPageSize(Number(e.target.value))}
                className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2 tabular-nums"
              >
                {[25, 50, 100, 200].map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { label: "« Đầu", to: 1, disabled: page <= 1, title: "Trang đầu" },
                { label: "‹ Trước", to: page - 1, disabled: page <= 1, title: "Trang trước" },
              ] as const
            ).map((b) => (
              <button
                key={b.label}
                type="button"
                title={b.title}
                disabled={b.disabled}
                onClick={() => goToPage(b.to)}
                className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 font-semibold hover:bg-slate-50 disabled:opacity-40"
              >
                {b.label}
              </button>
            ))}
            <label className="flex items-center gap-1.5 font-medium">
              Trang
              <select
                aria-label="Trang"
                value={page}
                disabled={totalPages === 1}
                onChange={(e) => goToPage(Number(e.target.value))}
                className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2 tabular-nums"
              >
                {Array.from({ length: totalPages }, (_, i) => (
                  <option key={i + 1} value={i + 1}>{i + 1}</option>
                ))}
              </select>
              <span aria-hidden="true">/ {totalPages}</span>
            </label>
            {(
              [
                { label: "Sau ›", to: page + 1, disabled: page >= totalPages, title: "Trang sau" },
                { label: "Cuối »", to: totalPages, disabled: page >= totalPages, title: "Trang cuối" },
              ] as const
            ).map((b) => (
              <button
                key={b.label}
                type="button"
                title={b.title}
                disabled={b.disabled}
                onClick={() => goToPage(b.to)}
                className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 font-semibold hover:bg-slate-50 disabled:opacity-40"
              >
                {b.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

/** Nạp cả từ điển (hoặc vài nhóm) × phôi vào danh sách theo dõi. */
export function SeedPanel({
  onDone,
  initialProductType,
}: {
  onDone: () => void;
  initialProductType?: string;
}) {
  const [productType, setProductType] = useState(initialProductType ?? "ornament");
  const [frequency, setFrequency] = useState<"once" | "weekly" | "daily">(
    initialProductType ? "once" : "weekly",
  );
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
    if (initialProductType) setProductType(initialProductType);
  }, [initialProductType]);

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
          frequency,
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Không nạp được.");
      setMessage(
        `Đã nạp ${body.added.toLocaleString("en-US")} ngách, đưa ${(body.requested ?? 0).toLocaleString("en-US")} ngách chưa quét vào hàng chờ.`,
      );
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
      <div className="flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2 font-semibold text-slate-700">
          Phôi
          <ProductTypeInput
            value={productType}
            onChange={setProductType}
            className="min-h-[36px] w-52 rounded-lg border border-slate-300 bg-white px-2.5"
          />
        </label>
        <label className="flex items-center gap-2 font-semibold text-slate-700">
          Tần suất
          <select
            value={frequency}
            onChange={(e) => setFrequency(e.target.value as "once" | "weekly" | "daily")}
            className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-[14px] font-medium text-slate-800"
          >
            <option value="once">Quét 1 lần</option>
            <option value="weekly">Hàng tuần</option>
            <option value="daily">Hằng ngày</option>
          </select>
        </label>
      </div>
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
                className="size-[15px] accent-[#2D8952]"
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
          className="min-h-[40px] rounded-lg bg-[#2D8952] px-4 font-semibold text-white hover:bg-[#236E41] disabled:opacity-50"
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
