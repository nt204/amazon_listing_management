"use client";

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowClockwiseIcon,
  ArrowLeftIcon,
  ChartBarIcon,
  ChartLineUpIcon,
  CurrencyDollarIcon,
  FunnelIcon,
  SpinnerGapIcon,
  SquaresFourIcon,
  StorefrontIcon,
  TagIcon,
  TruckIcon,
} from "@phosphor-icons/react";
import {
  businessModelLabel,
  rowProductType,
  summarizeBlanks,
  summarizeKeywords,
  summarizeNiches,
  type NicheSummary,
} from "@/lib/niche-research/aggregate";
import { rowTitle, type NicheResearchRow } from "@/lib/niche-research/types";
import { rowListingDays } from "@/lib/niche-research/asin-age";
import { shownRevenue, shownSales } from "@/lib/niche-research/sales-basis";
import { excludeReason } from "@/lib/niche-research/filters";
import { WATCH_RUN_OPTIONS } from "@/lib/niche-research/watch";
import type { NicheRun } from "@/lib/niche-research/store";
import type { AsinNoteImage } from "@/lib/niche-research/note-images-store";
import type { AsinSnapshot } from "@/lib/niche-research/snapshot-store";
import { NicheHeaderBanner, ThemeImage } from "@/components/ui-theme";
import { AsinDetailsDialog } from "./asin-details-dialog";
import { isPersonalizedOrFbm } from "@/lib/niche-research/fbm-keyword";
import { useNichePref } from "./use-niche-pref";
import { MarketOverview, MetricsHelp, type Def } from "./market-overview";
import { SnapshotMonthPicker } from "./snapshot-month-picker";
import { AsinKeywordsDialog } from "./asin-keywords-dialog";
import {
  ColumnPicker,
  decodeEntities,
  MATERIAL_LABELS,
  PRODUCT_COLUMNS,
  defaultSortAsc,
  isSortableColumn,
  productSortValue,
  renderBlankNiche,
  renderProductCell,
  renderSellerInline,
  useVisibleColumns,
  type ProductColumnId,
} from "./product-columns";
import { ScrollableResultsTable } from "./scrollable-results-table";
import { StatCard } from "./stat-card";
import { ProductGrid, QUICK_SORTS, useProductView } from "./product-grid";
import { fetchRemovedAsins, RemovedAsinsDialog, sendRelevanceFeedback, type RemovedAsin } from "./removed-asins";
import { ActiveFilterChips, BlankTable, blankLabel, KeywordTable } from "./summary-tabs";

const MODEL_FILTERS = [
  { id: "all", label: "Tất cả" },
  { id: "POD-FBA", label: "FBA" },
  { id: "POD-FBM", label: "FBM" },
  { id: "brand", label: "Hãng/xưởng" },
] as const;
type ModelFilter = (typeof MODEL_FILTERS)[number]["id"];

const SHORT_COLUMN_LABELS: Partial<Record<ProductColumnId, string>> = {
  date: "Ngày quét",
  material: "Phôi",
  sales: "Sales/tháng",
  listing: "Lên kệ",
  rating: "Rating · review",
  topKw: "Top keyword",
  seller: "Seller",
  competitors: "Đối thủ",
  note: "Ghi chú",
};


const SORT_LABELS: Record<string, string> = {
  relevance: "Liên quan",
  newest: "Mới nhất",
  bestsellers: "Bán chạy",
  featured: "Nổi bật",
  price_asc: "Giá thấp→cao",
  price_desc: "Giá cao→thấp",
  reviews: "Đánh giá cao",
};

function buildCrawlSummaryTooltip(run: NicheRun, currentCount: number): string {
  const opts = run.options as NicheRun["options"] & { pagesBySort?: Record<string, number> };
  const sortList = opts.sorts?.length ? opts.sorts : [];
  const pageDesc = opts.pagesBySort
    ? Object.entries(opts.pagesBySort)
        .filter(([, n]) => n > 0)
        .map(([k, n]) => `${SORT_LABELS[k] ?? k} ${n} trang`)
        .join(", ")
    : sortList.length
      ? `${opts.maxPages} trang × ${sortList.map((s) => SORT_LABELS[s] ?? s).join(", ")}`
      : `${opts.maxPages} trang`;

  const lines: string[] = [`• Crawl: ${pageDesc}`];
  let collected: number | null = null;
  let keptAfterFilter: number | null = null;
  let excludedDetail = "";
  let childAdded = 0;

  for (const entry of run.log ?? []) {
    const mHits = entry.match(/(\d+)\s+lượt hiển thị,\s+(\d+)\s+ASIN khác nhau/);
    if (mHits) collected = Number(mHits[2]);
    const mChild = entry.match(/Tìm thêm\s+(\d+)\s+child ASIN/);
    if (mChild) childAdded += Number(mChild[1]);
    const mKept = entry.match(/giữ\s+(\d+)\/(\d+)\s+ASIN,\s*(.+)$/);
    if (mKept) {
      keptAfterFilter = Number(mKept[1]);
      if (collected == null) collected = Number(mKept[2]);
      excludedDetail = mKept[3];
    }
  }

  if (collected != null) {
    lines.push(`• Thu được: ${collected.toLocaleString("en-US")} ASIN${childAdded ? ` (+${childAdded} biến thể con)` : ""}`);
  }
  if (keptAfterFilter != null && collected != null) {
    const totalBeforeFilter = Math.max(collected + childAdded, keptAfterFilter);
    const removed = Math.max(0, totalBeforeFilter - keptAfterFilter);
    lines.push(`• Loại: ${removed.toLocaleString("en-US")} ASIN${excludedDetail && excludedDetail !== "không bỏ ASIN nào" ? ` (${excludedDetail.replace(/^đã bỏ\s+/, "")})` : ""}`);
  }
  lines.push(`• Còn lại: ${currentCount.toLocaleString("en-US")} ASIN`);
  lines.push("Bấm để xem tất cả mô hình.");
  return lines.join("\n");
}

/**
 * Độ rộng cố định từng cột bảng ASIN (px). Bảng dùng table-layout: fixed — để trình duyệt tự co giãn theo nội dung thì
 * mỗi lần sắp xếp / sang trang các cột đổi độ rộng và bảng "nhảy" (đo 08/12/2026: lệch tới 36px). Cột Sản phẩm lấy phần còn lại.
 */
const ASIN_COL_WIDTH: Partial<Record<ProductColumnId, number>> = {
  sales: 150,
  price: 90,
  listing: 100,
  rating: 130,
  revenue: 130,
  growth: 120,
  bsr: 170,
  reviewsDelta: 120,
  material: 190,
  design: 110,
  model: 130,
  niche: 200,
  nicheGroup: 150,
  competitors: 320,
  topKw: 140,
  adKw: 170,
  kwCount: 100,
  brand: 150,
  fulfillment: 100,
  sellerCountry: 110,
  age: 110,
  variations: 90,
  badges: 150,
  seenAt: 160,
  sponsored: 110,
  note: 230,
  date: 110,
};
const ASIN_COL_DEFAULT = 140;
const PRODUCT_COL_MIN = 360;

// Bội của 2–6 cột để lưới không hụt hàng cuối
const PAGE_SIZES = [24, 48, 96] as const;
type PageSize = (typeof PAGE_SIZES)[number];

type RangeKey = "sales" | "price" | "rating" | "reviews";
const RANGE_FIELDS: Array<{ key: RangeKey; label: string; step?: string }> = [
  { key: "sales", label: "Sales/tháng" },
  { key: "price", label: "Giá ($)", step: "0.01" },
  { key: "rating", label: "Rating", step: "0.1" },
  { key: "reviews", label: "Review" },
];
type ListingMonthsFilter = "" | "3" | "6" | "12";
const LISTING_MONTH_OPTIONS: Array<{ id: Exclude<ListingMonthsFilter, "">; label: string; maxDays: number }> = [
  { id: "3", label: "< 3 tháng", maxDays: 90 },
  { id: "6", label: "< 6 tháng", maxDays: 180 },
  { id: "12", label: "< 12 tháng", maxDays: 365 },
];
type Ranges = Partial<Record<RangeKey, { min: string; max: string }>>;
function rangeValue(key: RangeKey, row: NicheResearchRow): number | null | undefined {
  const m = row.metrics;
  // Sales: chỉ số riêng ASIN (chuẩn / tối thiểu theo nhãn bought) — số cả nhóm biến thể không lọc theo được
  if (key === "sales") return shownSales(row).value;
  if (key === "price") return m?.price;
  if (key === "rating") return m?.rating;
  return m?.reviews;
}
const toNum = (v: string | undefined) => (v == null || v.trim() === "" || Number.isNaN(Number(v)) ? null : Number(v));
type ImagePreview = { url: string; fallbackUrl: string; title: string };

const fmt = (n: number | null | undefined) => (n == null ? "–" : n.toLocaleString("en-US"));

function statusBadge(status: NicheRun["status"]) {
  switch (status) {
    case "completed":
      return "bg-emerald-50 text-emerald-700 ring-emerald-200";
    case "failed":
      return "bg-rose-50 text-rose-700 ring-rose-200";
    default:
      return "bg-amber-50 text-amber-700 ring-amber-200";
  }
}
const STATUS_LABEL: Record<NicheRun["status"], string> = {
  queued: "Đang chờ",
  running: "Đang chạy",
  completed: "Xong",
  failed: "Lỗi",
  crawled: "Chờ SellerSprite",
};

function matchesModel(label: string, filter: ModelFilter) {
  if (filter === "all") return true;
  if (filter === "brand") return label.startsWith("Hãng");
  return label === filter;
}

async function fetchRuns(): Promise<NicheRun[]> {
  const res = await fetch("/api/niche-research", { cache: "no-store" });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || "Không tải được danh sách lượt.");
  return body.runs;
}

async function fetchItems(runId: string): Promise<NicheResearchRow[]> {
  const res = await fetch(`/api/niche-research?runId=${runId}&items=1`, { cache: "no-store" });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || "Không tải được kết quả.");
  return body.items ?? [];
}

/** Khung chờ cùng dáng bảng kết quả — trang không nhảy khi dữ liệu về. */
function ResultsSkeleton({ rows = 8, label = "Đang tải dữ liệu ngách..." }: { rows?: number; label?: string }) {
  return (
    <div aria-hidden="true">
      <div className="flex items-center gap-2.5 border-b border-slate-200 bg-slate-50/80 px-4 py-3 sm:px-6">
        <SpinnerGapIcon size={18} weight="bold" className="animate-spin text-[#2D8952]" />
        <span className="text-[14px]/[20px] font-semibold text-slate-600">{label}</span>
      </div>
      <div className="flex gap-2 border-b border-slate-200 px-4 py-3 sm:px-6">
        {[96, 72, 88, 64].map((w, i) => (
          <div key={i} className="h-8 rounded-md bg-slate-200/70 acc-shimmer" style={{ width: w }} />
        ))}
      </div>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-4 border-b border-slate-100 px-4 py-3 sm:px-6">
          <div className="size-14 shrink-0 rounded-md bg-slate-200/70 acc-shimmer" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="h-3.5 w-3/4 rounded bg-slate-200/75 acc-shimmer" />
            <div className="h-3 w-1/3 rounded bg-slate-200/60 acc-shimmer" />
          </div>
          <div className="hidden h-3.5 w-16 rounded bg-slate-200/60 acc-shimmer sm:block" />
          <div className="hidden h-3.5 w-12 rounded bg-slate-200/60 acc-shimmer sm:block" />
        </div>
      ))}
    </div>
  );
}

// Kết quả lượt đã mở giữ lại trong phiên: mở lại ngách hiện ngay, không quay vòng tải lại (lượt lớn ~1 MB).
// Giữ tối đa ITEMS_CACHE_MAX lượt; quá ITEMS_FRESH_MS thì vẫn hiện bản cũ rồi tải ngầm bản mới (H10 bù số liệu sau).
const ITEMS_CACHE_MAX = 8;
const ITEMS_FRESH_MS = 60_000;
const itemsCache = new Map<string, { items: NicheResearchRow[]; at: number }>();
const itemsInflight = new Map<string, Promise<NicheResearchRow[]>>();

function cacheItems(runId: string, items: NicheResearchRow[]) {
  itemsCache.delete(runId);
  // Rỗng (vd tải trước lúc lượt chưa xong) thì không giữ — kẻo lượt vừa xong vẫn hiện trống
  if (!items.length) return;
  itemsCache.set(runId, { items, at: Date.now() });
  while (itemsCache.size > ITEMS_CACHE_MAX) itemsCache.delete(itemsCache.keys().next().value as string);
}

/** Tải kết quả lượt, dùng chung 1 request nếu đang tải dở (vd đã tải trước lúc bấm). */
function loadItems(runId: string): Promise<NicheResearchRow[]> {
  const pending = itemsInflight.get(runId);
  if (pending) return pending;
  const request = fetchItems(runId)
    .then((items) => {
      cacheItems(runId, items);
      return items;
    })
    .finally(() => itemsInflight.delete(runId));
  itemsInflight.set(runId, request);
  return request;
}

/** Tải trước kết quả (bấm mở ngách / link ?run=) — chạy song song với việc tải thông tin lượt. */
function prefetchItems(runId: string) {
  const hit = itemsCache.get(runId);
  if (hit && Date.now() - hit.at < ITEMS_FRESH_MS) return;
  void loadItems(runId).catch(() => {});
}

/** ?run=… trên URL = đang ở trang chi tiết của lượt quét đó. */
function runFromUrl(): string | null {
  return new URLSearchParams(window.location.search).get("run");
}

/** Lấy lượt theo id: có sẵn trong danh sách thì dùng, không thì tải riêng (lượt cũ ngoài 150 lượt gần nhất). */
async function ensureRun(runId: string, list: NicheRun[]): Promise<NicheRun | null> {
  const found = list.find((r) => r.id === runId);
  if (found) return found;
  const res = await fetch(`/api/niche-research?runId=${encodeURIComponent(runId)}`, { cache: "no-store" });
  return res.ok ? ((await res.json()) as { run: NicheRun }).run : null;
}

/** Khung cuộn gần nhất (trang nằm trong khung cuộn của workspace, không phải window). */
function scrollParent(el: HTMLElement | null): HTMLElement | null {
  for (let node = el?.parentElement ?? null; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (/(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight) return node;
  }
  return null;
}

/** Cửa sổ đang mở trên trang Thị trường: chi tiết một ngách, hoặc quản lý quét (nút bánh răng). */
type Panel = "detail" | null;

export type ExploreTab = "market" | "list";

export function NicheResearchView({
  tab: exploreTab = "market",
  onTabChange,
  origin = "explore",
}: {
  /** Tab của trang Khám phá: Thị trường (ngách đã có dữ liệu) / Danh sách ngách (thêm + quản lý ngách theo dõi). */
  tab?: ExploreTab;
  onTabChange?: (tab: ExploreTab) => void;
  /** Trang chi tiết đang mở từ đâu — chỉ đổi tiêu đề "Khám phá ngách / …" ↔ "Quản lý quét / …". */
  origin?: "explore" | "scanner" | "requests" | "stores";
} = {}) {
  const [runs, setRuns] = useState<NicheRun[]>([]);
  const [runsLoading, setRunsLoading] = useState(false);
  // Thị trường chỉ tải lại khi có lượt bị xoá. Trước đây đếm số lượt đã xong → mỗi lần mở ngách (tải danh sách lượt)
  // bảng Thị trường đang ẩn tải lại 2 lần, làm khựng lúc vào trang chi tiết
  const [overviewVersion, setOverviewVersion] = useState(0);
  const runsFetchedRef = useRef(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Kết quả gắn với runId đã tải, để chuyển lượt không hiện nhầm dữ liệu lượt cũ
  const [loaded, setLoaded] = useState<{ runId: string; items: NicheResearchRow[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resultsError, setResultsError] = useState<{ runId: string; message: string } | null>(null);
  const [resultsAttempt, setResultsAttempt] = useState(0);
  // Kho "Đã loại": ASIN người dùng bấm X "Lạc đề" trong keyword của lượt đang xem
  const [removed, setRemoved] = useState<{ runId: string; items: RemovedAsin[] } | null>(null);
  const [removedOpen, setRemovedOpen] = useState(false);
  // Lần cuối người dùng bấm X / hoàn tác — kết quả tải kho bắt đầu trước mốc này là cũ, bỏ qua (kẻo ghi đè thẻ vừa loại)
  const removedTouchedAt = useRef(0);
  const [preview, setPreview] = useState<ImagePreview | null>(null);
  const previewDialog = useRef<HTMLDialogElement>(null);
  const [asinDetails, setAsinDetails] = useState<NicheResearchRow | null>(null);
  const [keywordRow, setKeywordRow] = useState<{ row: NicheResearchRow; adOnly: boolean } | null>(null);
  const asinDialog = useRef<HTMLDialogElement>(null);

  const [panel, setPanel] = useState<Panel>(null);
  // Cách đếm Bán tốt / Mới nổi đang áp dụng ở bảng Thị trường (để bảng giải thích "?" ghi đúng mức)
  const [helpDef, setHelpDef] = useState<Def | undefined>(undefined);
  // Ô lịch góc trên: tháng đang xem lại ở bảng Khám phá ngách (null = mới nhất) và tháng đầu tiên có dữ liệu
  const [overviewMonth, setOverviewMonth] = useState<string | null>(null);
  const [firstMonth, setFirstMonth] = useState<string | null>(null);
  const [runPanel, setRunPanel] = useState<"history" | null>(null);
  const historyOpen = runPanel === "history";
  const historyButton = useRef<HTMLButtonElement>(null);
  // Nút quét lại ở tiêu đề trang chi tiết: ngách đang gửi, và kết quả gửi (gắn với ngách để đổi ngách không hiện nhầm)
  const [rescanBusy, setRescanBusy] = useState<string | null>(null);
  const [rescanNotice, setRescanNotice] = useState<{ watchItemId: string; ok: boolean; text: string } | null>(null);

  // Bộ lọc kết quả
  const [tab, setTab] = useState<"products" | "niches" | "keywords" | "blanks">("products");
  const [modelFilter, setModelFilter] = useState<ModelFilter>("all");
  const [nicheFilter, setNicheFilter] = useState("");
  // Lọc từ tab Keyword / Phôi
  const [keywordFilter, setKeywordFilter] = useState("");
  const [productTypeFilter, setProductTypeFilter] = useState("");
  const [materialFilter, setMaterialFilter] = useState("");
  // Mặc định chỉ listing lên kệ ≤ 1 năm (11/12/2026 — listing lâu hơn team không cạnh tranh); bỏ được ở chip lọc
  const [listingMonthsFilter, setListingMonthsFilter] = useState<ListingMonthsFilter>("12");
  // Nút tích "Chỉ hiện có số bán" (ẩn thẻ hiện "–"), mặc định tích, nhớ theo tài khoản
  const [salesOnly, setSalesOnly] = useNichePref("nicheWithSalesOnly", true);
  // Nút tích "Chỉ hiện FBM / cá nhân hoá" (ẩn hàng in sẵn), mặc định tắt, nhớ theo tài khoản
  const [personalizedOnly, setPersonalizedOnly] = useNichePref("nichePersonalizedOnly", false);
  const [ranges, setRanges] = useState<Ranges>({});
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  // Bấm tiêu đề cột để sắp xếp; bấm lại đảo chiều
  const [sort, setSort] = useState<{ id: ProductColumnId; asc: boolean }>({ id: "sales", asc: false });
  const [pageSize, setPageSize] = useState<PageSize>(24);
  const [pageState, setPageState] = useState({ key: "", page: 0 });
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [visibleColumns, setVisibleColumns] = useVisibleColumns();
  // Lưới (thẻ ảnh lớn, mặc định) / Bảng — nhớ theo trình duyệt
  const [productView, setProductView] = useProductView();
  const shownColumns = PRODUCT_COLUMNS.filter((col) => visibleColumns.includes(col.id));
  // Cột "lead" (Ngày làm dữ liệu) đứng trước cột ASIN như sheet team
  const leadColumns = shownColumns.filter((col) => "lead" in col && col.lead);
  const restColumns = shownColumns.filter((col) => !("lead" in col && col.lead));
  // Ảnh chụp hiện ngay trong ô Sản phẩm (bấm để xem nhanh); Phôi + Ngách gộp thành một ô khi cùng bật
  const showShots = visibleColumns.includes("shots");
  const mergeBlankNiche = visibleColumns.includes("material") && visibleColumns.includes("niche");
  // Ô "Mẫu": phôi · chủ đề · design trong một ô khi cả ba cùng bật
  const mergeDesign = mergeBlankNiche && visibleColumns.includes("design");
  // Seller nằm dưới ASIN trong ô Sản phẩm; nút keyword đứng trên ô ghi chú (một vùng "ghi chép")
  const showSellerInline = visibleColumns.includes("seller");
  const mergeKwNote = visibleColumns.includes("topKw") && visibleColumns.includes("note");
  const colWidth = (id: ProductColumnId) =>
    id === "material" && mergeDesign
      ? 260
      : id === "material" && mergeBlankNiche
        ? 230
        : id === "note" && mergeKwNote
          ? 250
          : ASIN_COL_WIDTH[id] ?? ASIN_COL_DEFAULT;
  const tableColumns = restColumns.filter(
    (col) =>
      col.id !== "shots" &&
      col.id !== "seller" &&
      !(mergeBlankNiche && col.id === "niche") &&
      !(mergeDesign && col.id === "design") &&
      !(mergeKwNote && col.id === "topKw"),
  );
  // Note theo ASIN (dùng chung cả team), tải riêng sau khi có kết quả lượt
  const [notes, setNotes] = useState<{
    runId: string;
    byAsin: Record<string, { note: string }>;
    /** Ảnh chụp đính kèm note (minh chứng bán tốt), theo ASIN. */
    images: Record<string, AsinNoteImage[]>;
    /** Ảnh máy quét tự chụp, theo ASIN. */
    snapshots: Record<string, AsinSnapshot[]>;
  } | null>(null);

  const selectedRun = runs.find((r) => r.id === selectedId) ?? null;
  /** Phôi của lượt (lượt cũ / bấm tay = ornament) — dùng khi AI chưa gắn loại sản phẩm cho từng ASIN. */
  const runProductType = useMemo(
    () => runs.find((r) => r.id === selectedId)?.options.productType || "ornament",
    [runs, selectedId],
  );
  // Lịch sử trong trang chi tiết: chỉ lượt đã quét xong (lượt đang chạy / lỗi xem ở Quản lý quét)
  const doneRuns = runs.filter((run) => run.status === "completed");
  const otherRuns = doneRuns.filter((run) => run.id !== selectedId);

  const loadRuns = useCallback(async () => {
    const list = await fetchRuns();
    // Giữ các lượt cũ đã mở riêng (ngoài ~30 lượt mới nhất API trả về). Trước 04/12/2026 thay hẳn danh sách:
    // máy quét chạy liên tục → hỏi lại mỗi 4 giây → lượt đang xem rơi khỏi danh sách → trang chi tiết tự đóng
    // ("bấm vào ngách cứ out ra").
    setRuns((cur) => {
      const ids = new Set(list.map((r) => r.id));
      return [...list, ...cur.filter((r) => !ids.has(r.id))];
    });
    return list;
  }, []);

  useEffect(() => {
    const urlRun = runFromUrl();
    const needsRuns = Boolean(urlRun) || panel === "detail" || exploreTab === "list";
    if (!needsRuns || runsFetchedRef.current) return;
    runsFetchedRef.current = true;
    // Chỉ tải một lần (runsFetchedRef) nên không huỷ khi effect chạy lại: setPanel ngay dưới đây đổi `panel`, trước
    // 31/12/2026 effect tự huỷ lượt tải của chính nó → trang chi tiết đứng ở khung chờ.
    setRunsLoading(true);
    if (urlRun) {
      setSelectedId(urlRun);
      setPanel("detail");
    }
    // Link ?run=…: tải kết quả + thông tin lượt ngay, song song với danh sách lượt (trước đây chờ nối đuôi nhau)
    const urlRunInfo = urlRun ? (prefetchItems(urlRun), ensureRun(urlRun, []).catch(() => null)) : null;
    const listPromise = fetchRuns().then((list) => {
      // Lượt mở trước khi danh sách tải xong (bấm từ Quản lý quét) vẫn giữ
      setRuns((cur) => {
        const ids = new Set(list.map((r) => r.id));
        return [...list, ...cur.filter((r) => !ids.has(r.id))];
      });
      if (urlRun) return;
      const firstDone = list.find((r) => r.status === "completed");
      setSelectedId((current) => current ?? firstDone?.id ?? list[0]?.id ?? null);
    });
    const urlRunPromise =
      urlRun && urlRunInfo
        ? urlRunInfo.then((run) => {
            if (!run) return;
            setRuns((cur) => (cur.some((r) => r.id === run.id) ? cur : [run, ...cur]));
          })
        : Promise.resolve();
    Promise.all([listPromise, urlRunPromise])
      .catch((e) => setError(e.message))
      .finally(() => setRunsLoading(false));
  }, [panel, exploreTab]);

  // Không tự hỏi lại danh sách lượt theo máy quét: tiến độ quét xem ở Quản lý quét. Trước 04/12/2026 trang này hỏi lại
  // 4 giây/lần khi có lượt đang chạy (máy quét chạy cả ngày → hỏi liên tục, trang chi tiết ngách tự thoát).

  // Tải kết quả khi chọn lượt đã xong (kể cả khi lượt vừa chạy xong lúc đang xem)
  const selectedDone = selectedRun?.status === "completed";
  useEffect(() => {
    if (!selectedId || !selectedDone) return;
    let cancelled = false;
    const hit = itemsCache.get(selectedId);
    // Bản trong bộ nhớ còn mới và không phải bấm "Thử tải lại" → dùng luôn, không tải lại. Phải đưa vào state: bản tải trước có
    // thể về sau khi bảng đã vẽ (lúc đó bộ nhớ còn trống), không vẽ lại thì đứng ở 0 ASIN.
    if (hit && resultsAttempt === 0 && Date.now() - hit.at < ITEMS_FRESH_MS) {
      setLoaded((cur) => (cur?.runId === selectedId ? cur : { runId: selectedId, items: hit.items }));
      return;
    }
    loadItems(selectedId)
      .then((items) => {
        if (cancelled) return;
        setLoaded({ runId: selectedId, items });
        setResultsError(null);
      })
      .catch((e) => !cancelled && setResultsError({ runId: selectedId, message: e.message }));
    return () => {
      cancelled = true;
    };
  }, [selectedId, selectedDone, resultsAttempt]);

  useEffect(() => {
    if (!selectedId || !selectedDone) return;
    let cancelled = false;
    fetch(`/api/niche-research/notes?runId=${selectedId}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : { notes: {} }))
      .then(
        (body: {
          notes: Record<string, { note: string }>;
          images?: Record<string, AsinNoteImage[]>;
          snapshots?: Record<string, AsinSnapshot[]>;
        }) =>
          !cancelled &&
          setNotes({ runId: selectedId, byAsin: body.notes, images: body.images ?? {}, snapshots: body.snapshots ?? {} }),
      )
      .catch(() => { });
    return () => {
      cancelled = true;
    };
  }, [selectedId, selectedDone]);

  useEffect(() => {
    if (!selectedId || !selectedDone) return;
    let cancelled = false;
    const startedAt = Date.now();
    fetchRemovedAsins(selectedId)
      .then((items) => !cancelled && removedTouchedAt.current < startedAt && setRemoved({ runId: selectedId, items }))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [selectedId, selectedDone]);
  const removedItems = removed?.runId === selectedId ? removed.items : [];

  /** Bấm X "Lạc đề": bỏ thẻ ngay, lưu vào kho; lỗi thì trả thẻ về chỗ cũ. */
  async function removeFromNiche(row: NicheResearchRow) {
    if (!selectedId) return;
    const runId = selectedId;
    const asin = row.hit.asin;
    const before = loaded?.runId === runId ? loaded.items : itemsCache.get(runId)?.items;
    if (!before) return;
    removedTouchedAt.current = Date.now();
    const after = before.filter((r) => r.hit.asin !== asin);
    setLoaded({ runId, items: after });
    cacheItems(runId, after);
    const entry: RemovedAsin = {
      asin,
      title: decodeEntities(rowTitle(row) || asin),
      niche: row.classification?.niche ?? null,
      image: row.metrics?.image || row.hit.image || null,
      createdAt: new Date().toISOString(),
    };
    setRemoved((cur) => ({ runId, items: [entry, ...(cur?.runId === runId ? cur.items.filter((i) => i.asin !== asin) : [])] }));
    try {
      await sendRelevanceFeedback("POST", runId, asin);
    } catch (e) {
      setLoaded({ runId, items: before });
      cacheItems(runId, before);
      setRemoved((cur) => (cur?.runId === runId ? { runId, items: cur.items.filter((i) => i.asin !== asin) } : cur));
      setError(e instanceof Error ? e.message : "Không loại được ASIN.");
    }
  }

  /** Hoàn tác trong kho: trả ASIN về ngách rồi tải lại kết quả lượt (ASIN hiện lại đúng chỗ, số liệu đủ). */
  async function restoreToNiche(asin: string) {
    if (!selectedId) return;
    const runId = selectedId;
    removedTouchedAt.current = Date.now();
    await sendRelevanceFeedback("DELETE", runId, asin);
    setRemoved((cur) => (cur?.runId === runId ? { runId, items: cur.items.filter((i) => i.asin !== asin) } : cur));
    const items = await fetchItems(runId);
    cacheItems(runId, items);
    setLoaded({ runId, items });
  }

  // Lượt quét tự động: chỉ hiện ASIN đạt bộ lọc hiện tại (POD, có design, có doanh thu) — lượt cũ quét trước khi
  // có bộ lọc vẫn hiển thị đúng trong lúc chờ quét lại
  const items = useMemo(() => {
    // Chưa vào state nhưng đã có trong bộ nhớ → hiện ngay, không chớp khung "Đang tải"
    const raw = !selectedDone || !selectedId
      ? null
      : loaded?.runId === selectedId
        ? loaded.items
        : itemsCache.get(selectedId)?.items ?? null;
    const run = runs.find((r) => r.id === selectedId);
    if (!raw || !run?.watchItemId) return raw;
    // Lượt quét giữ cả hàng chưa có số bán thì màn này cũng phải hiện (lượt cũ không có cờ → như trước)
    const filters = { ...WATCH_RUN_OPTIONS.filters, allowNoSales: run.options?.filters?.allowNoSales };
    return raw.filter((row) => excludeReason(row, filters) === null);
  }, [selectedDone, loaded, selectedId, runs]);
  const noteByAsin = notes?.runId === selectedId ? notes.byAsin : {};
  const noteImagesByAsin = notes?.runId === selectedId ? notes.images : {};
  const snapshotsByAsin = notes?.runId === selectedId ? notes.snapshots : {};

  function setNoteImages(asin: string, images: AsinNoteImage[]) {
    setNotes((cur) => (cur ? { ...cur, images: { ...cur.images, [asin]: images } } : cur));
  }

  async function saveNote(asin: string, note: string) {
    const res = await fetch("/api/niche-research/notes", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ asin, note }),
    });
    if (!res.ok) throw new Error("save failed");
    setNotes((cur) =>
      cur ? { ...cur, byAsin: { ...cur.byAsin, [asin]: { note: note.trim() } } } : cur,
    );
  }

  // "Đối thủ cùng ngách khác": 3 ASIN khác cùng ngách trong lượt, sales cao nhất
  const competitorsByAsin = useMemo(() => {
    const byNiche = new Map<string, NicheResearchRow[]>();
    for (const row of items ?? []) {
      const niche = row.classification?.niche;
      if (niche) byNiche.set(niche, [...(byNiche.get(niche) ?? []), row]);
    }
    for (const list of byNiche.values()) {
      list.sort((a, b) => (b.metrics?.monthlySales ?? -1) - (a.metrics?.monthlySales ?? -1));
    }
    const result = new Map<string, Array<{ asin: string; sales: number | null; image: string; title: string }>>();
    for (const row of items ?? []) {
      const list = byNiche.get(row.classification?.niche ?? "") ?? [];
      result.set(
        row.hit.asin,
        list
          .filter((other) => other.hit.asin !== row.hit.asin)
          .slice(0, 3)
          .map((other) => ({
            asin: other.hit.asin,
            sales: other.metrics?.monthlySales ?? null,
            image: other.hit.image || other.metrics?.image || "",
            title: decodeEntities(rowTitle(other) || other.hit.asin),
          })),
      );
    }
    return result;
  }, [items]);
  const currentResultsError = resultsError?.runId === selectedId ? resultsError.message : null;
  const loadingItems = selectedDone && !items && !currentResultsError;
  const isDetail = panel === "detail" && Boolean(selectedRun);

  // Đổi bộ lọc / lượt → về trang 1
  const filterKey = JSON.stringify([selectedId, modelFilter, nicheFilter, materialFilter, keywordFilter, productTypeFilter, listingMonthsFilter, salesOnly, personalizedOnly, ranges, search, sort, pageSize]);
  const page = pageState.key === filterKey ? pageState.page : 0;
  // Đổi trang → cuộn lên đầu phần kết quả (Lưới lẫn Bảng), để khỏi đứng ở cuối trang mới
  const resultsRef = useRef<HTMLElement>(null);
  const setPage = (next: number) => {
    setPageState({ key: filterKey, page: next });
    resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  /** Mở một lượt (vd từ danh sách theo dõi); lượt cũ ngoài danh sách đang tải thì tải riêng. */
  async function openRun(runId: string) {
    setError(null);
    if (!runs.some((r) => r.id === runId)) {
      const res = await fetch(`/api/niche-research?runId=${runId}`, { cache: "no-store" });
      if (!res.ok) {
        setError("Không tìm thấy lượt này (có thể đã bị xoá).");
        return false;
      }
      const body = (await res.json()) as { run: NicheRun };
      setRuns((cur) => (cur.some((r) => r.id === runId) ? cur : [body.run, ...cur]));
    }
    setSelectedId(runId);
    return true;
  }

  // --- Chuyển trang Thị trường ⇄ Chi tiết ngách (giữ được nút Back của trình duyệt và link chia sẻ) ---
  const marketScroll = useRef(0);
  const rootRef = useRef<HTMLDivElement>(null);

  async function goToDetail(runId: string) {
    // Bấm là chuyển trang ngay + tải kết quả song song; lượt ngoài danh sách thì hiện khung chờ trong lúc tải
    prefetchItems(runId);
    const known = runs.some((r) => r.id === runId);
    const scroller = scrollParent(rootRef.current);
    const pushed = panel !== "detail";
    if (pushed) {
      marketScroll.current = scroller?.scrollTop ?? 0;
      const url = new URL(window.location.href);
      url.searchParams.set("run", runId);
      window.history.pushState({ nicheRun: runId }, "", url);
    }
    if (!known) setRunsLoading(true);
    setPanel("detail");
    scroller?.scrollTo({ top: 0 });
    const ok = await openRun(runId).catch(() => false);
    if (!known) setRunsLoading(false);
    if (!ok && pushed) window.history.back();
  }

  function backToMarket() {
    // Vào trang chi tiết từ bảng Thị trường → lùi lịch sử (nút Back trình duyệt cũng đi đường này)
    if ((window.history.state as { nicheRun?: string } | null)?.nicheRun) {
      window.history.back();
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.delete("run");
    window.history.replaceState(null, "", url);
    showMarket();
  }

  function showMarket() {
    setPanel(null);
    const scroller = scrollParent(rootRef.current);
    requestAnimationFrame(() => scroller?.scrollTo({ top: marketScroll.current }));
  }

  // Nút Back / Forward của trình duyệt
  useEffect(() => {
    const onPop = () => {
      const run = runFromUrl();
      if (!run) {
        showMarket();
        return;
      }
      setError(null);
      prefetchItems(run);
      setSelectedId(run);
      setRunsLoading(true);
      setPanel("detail");
      void ensureRun(run, [])
        .then((found) => {
          if (!found) {
            setError("Không tìm thấy lượt nghiên cứu.");
            return;
          }
          setRuns((cur) => (cur.some((r) => r.id === found.id) ? cur : [found, ...cur]));
          setSelectedId(found.id);
          setPanel("detail");
        })
        .catch((e) => {
          setError(e instanceof Error ? e.message : "Không tải được lượt nghiên cứu.");
        })
        .finally(() => {
          setRunsLoading(false);
        });
    };
    // Quản lý quét bấm vào ngách: URL đã có ?run=… (pushState bên workspace), chỉ cần mở trang chi tiết
    window.addEventListener("popstate", onPop);
    window.addEventListener("nce:niche-open-run", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("nce:niche-open-run", onPop);
    };
  }, []);

  async function removeRun(run: NicheRun) {
    if (!window.confirm(`Xoá lượt "${run.seedKeyword}" và toàn bộ kết quả?`)) return;
    itemsCache.delete(run.id);
    const res = await fetch(`/api/niche-research?runId=${run.id}`, { method: "DELETE" });
    if (!res.ok) {
      setError((await res.json().catch(() => ({}))).error || "Không xoá được.");
      return;
    }
    const list = await loadRuns();
    // loadRuns giữ lượt mở riêng ngoài danh sách → bỏ hẳn lượt vừa xoá
    setRuns((cur) => cur.filter((r) => r.id !== run.id));
    if (selectedId === run.id) setSelectedId(list.find((r) => r.id !== run.id)?.id ?? null);
    setOverviewVersion((v) => v + 1);
  }

  /** Đưa ngách đang xem lên đầu hàng chờ quét (như thêm keyword ở Ngách của tôi, nhưng luôn quét thật). */
  async function rescan(run: NicheRun) {
    const watchItemId = run.watchItemId;
    if (!watchItemId || rescanBusy) return;
    if (!window.confirm(`Quét lại "${run.seedKeyword}"?\n\nNgách sẽ lên đầu hàng chờ quét, theo dõi tiến độ ở Ngách của tôi.`)) return;
    setRescanBusy(watchItemId);
    setRescanNotice(null);
    try {
      const res = await fetch("/api/niche-research/scan-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: [watchItemId], pin: true }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        created?: number;
        alreadyOpen?: Array<{ requestedByName: string }>;
      };
      if (!res.ok) throw new Error(data.error || "Không đưa vào hàng chờ quét được.");
      const open = data.alreadyOpen?.[0];
      if (!data.created && !open) throw new Error("Ngách này không còn trong danh sách quét.");
      setRescanNotice({
        watchItemId,
        ok: true,
        text: open
          ? `"${run.seedKeyword}" đã có trong hàng chờ${open.requestedByName ? ` (${open.requestedByName} yêu cầu)` : ""}, vừa được đưa lên đầu.`
          : `Đã đưa "${run.seedKeyword}" lên đầu hàng chờ quét. Theo dõi tiến độ ở Ngách của tôi.`,
      });
    } catch (e) {
      setRescanNotice({ watchItemId, ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setRescanBusy(null);
    }
  }

  // Dữ liệu đã tính sẵn nhãn mô hình
  const labeled = useMemo(
    () => (items ?? []).map((row) => ({ row, model: businessModelLabel(row) })),
    [items],
  );
  const nicheOptions = useMemo(
    () => Array.from(new Set(labeled.map((x) => x.row.classification?.niche ?? ""))).filter(Boolean).sort(),
    [labeled],
  );

  const modelFiltered = useMemo(
    () => labeled.filter((x) => matchesModel(x.model, modelFilter)),
    [labeled, modelFilter],
  );

  const filtered = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    const activeRanges = RANGE_FIELDS.map(({ key }) => ({ key, min: toNum(ranges[key]?.min), max: toNum(ranges[key]?.max) })).filter(
      (r) => r.min != null || r.max != null,
    );
    const maxListingDays = LISTING_MONTH_OPTIONS.find((o) => o.id === listingMonthsFilter)?.maxDays;
    const list = modelFiltered.filter(({ row, model }) => {
      const c = row.classification;
      const m = row.metrics;
      if (salesOnly && shownSales(row).value == null) return false;
      if (personalizedOnly && !isPersonalizedOrFbm(row, model)) return false;
      if (nicheFilter && c?.niche !== nicheFilter) return false;
      if (materialFilter && (c?.material ?? "unknown") !== materialFilter) return false;
      if (productTypeFilter && rowProductType(row, runProductType) !== productTypeFilter) return false;
      if (keywordFilter && !row.keywords.some((k) => k.keyword.toLowerCase() === keywordFilter)) return false;
      if (maxListingDays != null) {
        const days = rowListingDays(row).days;
        if (days == null || days >= maxListingDays) return false;
      }
      for (const r of activeRanges) {
        const v = rangeValue(r.key, row);
        if (v == null) return false;
        if (r.min != null && v < r.min) return false;
        if (r.max != null && v > r.max) return false;
      }
      if (q) {
        const hay = `${row.hit.asin} ${m?.title || row.hit.title} ${m?.brand ?? ""} ${c?.niche ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const reviewsOf = (row: NicheResearchRow) => row.metrics?.reviews ?? row.hit.ratingCount ?? 0;
    const keyed = list.map((x) => ({ x, v: productSortValue(sort.id, x.row) }));
    keyed.sort((a, b) => {
      // Cùng không có số (vd hàng chưa có số bán) → nhiều đánh giá lên trước, dấu hiệu tiềm năng rõ nhất còn lại
      if (a.v == null && b.v == null) return reviewsOf(b.x.row) - reviewsOf(a.x.row);
      if (a.v == null) return 1;
      if (b.v == null) return -1;
      return sort.asc ? a.v - b.v : b.v - a.v;
    });
    return keyed.map(({ x }) => x);
  }, [modelFiltered, nicheFilter, materialFilter, productTypeFilter, keywordFilter, runProductType, listingMonthsFilter, salesOnly, personalizedOnly, ranges, deferredSearch, sort]);

  const nicheSummaries = useMemo(() => summarizeNiches(modelFiltered.map((x) => x.row)), [modelFiltered]);
  const keywordSummaries = useMemo(() => summarizeKeywords(modelFiltered.map((x) => x.row)), [modelFiltered]);
  const blankSummaries = useMemo(
    () => summarizeBlanks(modelFiltered.map((x) => x.row), runProductType),
    [modelFiltered, runProductType],
  );

  // Chỉ số tổng quan của lượt: chỉ cộng các ASIN đã có số riêng (hoặc nhãn "bought" Amazon),
  // ASIN chỉ có số cả nhóm biến thể thì bỏ qua để không đội số. Theo bộ lọc FBA / FBM đang chọn.
  const stats = useMemo(() => {
    const count = (label: string) => labeled.filter((x) => x.model === label).length;
    const rows = modelFiltered.map((x) => x.row);
    const prices = rows.map((r) => r.metrics?.price).filter((v): v is number => v != null && v > 0);
    const sortedPrices = [...prices].sort((a, b) => a - b);
    const unitList = rows.map((r) => shownSales(r).value).filter((v): v is number => v != null);
    const revList = rows.map((r) => shownRevenue(r).value).filter((v): v is number => v != null);
    const units = unitList.length ? unitList.reduce((sum, v) => sum + v, 0) : null;
    const sales = revList.length ? revList.reduce((sum, v) => sum + v, 0) : null;
    return {
      total: labeled.length,
      pod: labeled.filter((x) => x.model.startsWith("POD")).length,
      podFba: count("POD-FBA"),
      podFbm: count("POD-FBM"),
      units,
      sales,
      avgSales: revList.length && sales != null ? Math.round(sales / revList.length) : null,
      avgUnits: unitList.length && units != null ? Math.round(units / unitList.length) : null,
      unitsAsinCount: unitList.length,
      salesAsinCount: revList.length,
      avgPrice: prices.length ? prices.reduce((a, b) => a + b, 0) / prices.length : null,
      priceMin: sortedPrices[0] ?? null,
      priceMax: sortedPrices[sortedPrices.length - 1] ?? null,
    };
  }, [labeled, modelFiltered]);

  const rangeCount = RANGE_FIELDS.filter(({ key }) => toNum(ranges[key]?.min) != null || toNum(ranges[key]?.max) != null).length;
  const advancedFilterCount = [modelFilter !== "all", nicheFilter, materialFilter, Boolean(listingMonthsFilter)].filter(Boolean).length + rangeCount;
  const hasFilters = Boolean(search || advancedFilterCount || keywordFilter || productTypeFilter);
  const pageRows = filtered.slice(page * pageSize, (page + 1) * pageSize);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const productRange = filtered.length
    ? `${fmt(page * pageSize + 1)}–${fmt(Math.min((page + 1) * pageSize, filtered.length))} / ${fmt(filtered.length)} ASIN`
    : "0 ASIN";

  function clearFilters() {
    setSearch("");
    setModelFilter("all");
    setNicheFilter("");
    setMaterialFilter("");
    setKeywordFilter("");
    setProductTypeFilter("");
    setListingMonthsFilter("");
    setRanges({});
  }

  function openKeyword(keyword: string) {
    setKeywordFilter(keyword.toLowerCase());
    setTab("products");
  }

  function openBlank(productType: string, material: string) {
    setProductTypeFilter(productType);
    setMaterialFilter(material);
    setTab("products");
  }

  function openNiche(summary: NicheSummary) {
    setNicheFilter(summary.niche);
    setTab("products");
  }

  function openAsinDetails(asin: string) {
    const row = items?.find((item) => item.hit.asin === asin);
    if (!row) return;
    setAsinDetails(row);
    asinDialog.current?.showModal();
  }

  function openProductImage(row: NicheResearchRow) {
    const url = row.metrics?.image || row.hit.image;
    if (!url) return;
    const title = decodeEntities(rowTitle(row) || row.hit.asin);
    setPreview({ url, fallbackUrl: url === row.hit.image ? "" : row.hit.image, title });
    previewDialog.current?.showModal();
  }

  return (
    <div className="relative">
      <NicheHeaderBanner />

      <div ref={rootRef} className="relative mx-auto w-full min-w-0 max-w-[1680px] space-y-3.5 px-3 pb-8 pt-2 text-[16px]/[24px] text-slate-800 sm:px-4 sm:pt-2.5 md:px-6">
        <header
          className="flex flex-wrap items-center justify-between gap-3 px-1 pb-7 pt-0 text-white plain:pb-3! ink:text-slate-900 sm:px-0 sm:pb-12 sm:pt-0 min-[1500px]:pb-[82px]"
        >
          {isDetail ? (
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={backToMarket}
                aria-label="Quay lại"
                title="Quay lại"
                data-tour="niche-detail-back"
                className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-white/60 bg-white/95 text-slate-700 shadow-xs hover:bg-white"
              >
                <ArrowLeftIcon size={18} weight="bold" />
              </button>
              <h1 className="min-w-0 truncate text-[22px]/[28px] font-bold tracking-tight text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.65)] ink:text-slate-900 ink:drop-shadow-none sm:text-[27px]/[34px]">
                <span className="font-normal text-white plain:text-slate-500 tet:text-slate-700">{origin === "scanner" ? "Quản lý quét" : origin === "requests" ? "Ngách của tôi" : origin === "stores" ? "Khám phá store" : "Khám phá ngách"} / </span>
                {selectedRun?.seedKeyword}
              </h1>
              {selectedRun && (
                <time dateTime={selectedRun.createdAt} className="shrink-0 self-end pb-0.5 text-[14px]/[20px] text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.6)] plain:text-slate-500 tet:text-slate-700 ink:drop-shadow-none sm:pb-1">
                  {new Date(selectedRun.createdAt).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Ho_Chi_Minh" })}
                </time>
              )}
              {/* Lượt xong thì không cần nhãn; đang chạy / lỗi thì hiện */}
              {selectedRun && selectedRun.status !== "completed" && (
                <span className={`shrink-0 rounded-full px-2.5 py-1 text-[14px]/[20px] font-semibold ring-1 ${statusBadge(selectedRun.status)}`}>
                  {STATUS_LABEL[selectedRun.status]}
                </span>
              )}
            </div>
          ) : exploreTab === "list" ? (
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => onTabChange?.("market")}
                aria-label="Quay lại"
                title="Quay lại"
                data-tour="niche-detail-back"
                className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-white/60 bg-white/95 text-slate-700 shadow-xs hover:bg-white"
              >
                <ArrowLeftIcon size={18} weight="bold" />
              </button>
              <h1 className="min-w-0 truncate text-[22px]/[28px] font-bold tracking-tight text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.65)] ink:text-slate-900 ink:drop-shadow-none sm:text-[27px]/[34px]">
                <span className="font-normal text-white plain:text-slate-500 tet:text-slate-700">Khám phá ngách / </span>
                Thêm &amp; quản lý ngách
              </h1>
            </div>
          ) : origin !== "explore" ? (
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={backToMarket}
                aria-label="Quay lại"
                title="Quay lại"
                data-tour="niche-detail-back"
                className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-white/60 bg-white/95 text-slate-700 shadow-xs hover:bg-white"
              >
                <ArrowLeftIcon size={18} weight="bold" />
              </button>
              <h1 className="min-w-0 truncate text-[22px]/[28px] font-bold tracking-tight text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.65)] ink:text-slate-900 ink:drop-shadow-none sm:text-[27px]/[34px]">
                {origin === "scanner" ? "Quản lý quét" : origin === "requests" ? "Ngách của tôi" : "Khám phá store"}
              </h1>
            </div>
          ) : (
            <h1 className="text-[22px]/[28px] font-bold tracking-tight text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.65)] ink:text-slate-900 ink:drop-shadow-none sm:text-[27px]/[34px]">Khám phá ngách</h1>
          )}
          <div className="flex items-center gap-2">
            {!isDetail && origin === "explore" && exploreTab === "market" && (
              <>
                <SnapshotMonthPicker value={overviewMonth} firstMonth={firstMonth} onChange={setOverviewMonth} />
                <MetricsHelp def={helpDef} />
              </>
            )}
            {isDetail && doneRuns.length > 1 && (
              <button
                ref={historyButton}
                type="button"
                aria-expanded={historyOpen}
                aria-controls="niche-run-history"
                onClick={() => setRunPanel(historyOpen ? null : "history")}
                className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-[14px]/[20px] font-semibold text-slate-700 hover:bg-slate-100"
              >
                Lịch sử
              </button>
            )}
            {/* Lượt quét store không gắn ngách theo dõi → không có nút */}
            {isDetail && selectedRun?.watchItemId && (
              <button
                type="button"
                onClick={() => rescan(selectedRun)}
                disabled={rescanBusy != null}
                aria-label={`Quét lại ${selectedRun.seedKeyword}`}
                title="Quét lại ngách này"
                className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:cursor-wait disabled:opacity-70"
              >
                <ArrowClockwiseIcon size={18} weight="bold" className={rescanBusy ? "animate-spin" : ""} />
              </button>
            )}
          </div>
        </header>

        <div hidden={isDetail || origin !== "explore" || exploreTab !== "market"}>
          <MarketOverview
            refreshKey={overviewVersion}
            month={overviewMonth}
            onMonthChange={setOverviewMonth}
            onFirstMonth={setFirstMonth}
            onDefChange={setHelpDef}
            onOpenRun={async (runId, fulfillment, searchAsin) => {
              setModelFilter(
                fulfillment === "fba" ? "POD-FBA" : fulfillment === "fbm" ? "POD-FBM" : "all",
              );
              setSearch(searchAsin ?? "");
              if (searchAsin) {
                setTab("products");
                setListingMonthsFilter("");
              }
              await goToDetail(runId);
            }}
          />
        </div>


        {isDetail && rescanNotice && rescanNotice.watchItemId === selectedRun?.watchItemId && (
          <div
            role={rescanNotice.ok ? "status" : "alert"}
            className={`rounded-xl border px-4 py-3 text-[14px]/[20px] font-semibold ${rescanNotice.ok ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-rose-200 bg-rose-50 text-rose-700"}`}
          >
            {rescanNotice.text}
          </div>
        )}
        {error && (
          <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[14px]/[20px] font-semibold text-rose-700">
            {error}
          </div>
        )}
        {((panel === "detail" && runsLoading && !selectedRun) || (!isDetail && !error && origin !== "explore")) && (
          <div role="status" aria-label="Đang tải lượt nghiên cứu" className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            <ResultsSkeleton />
          </div>
        )}

        {isDetail && selectedRun && (
          // Tên ngách, thời gian, trạng thái, nút Lịch sử nằm ở tiêu đề trang. Các khối con có border-t làm vạch ngăn:
          // -mt-px để vạch của khối đầu tiên trùng viền trên của khung (không thành 2 vạch)
          <section
            aria-label="Lượt nghiên cứu"
            className="overflow-hidden rounded-lg border border-slate-200 border-l-[3px] border-l-[#2D8952] bg-white [&>*]:-mt-px"
          >
            {/* Không hiện lượt đang chạy / tiến độ ở đây — xem tiến độ ở Quản lý quét (yêu cầu 04/12/2026) */}
            <div id="niche-run-history" hidden={!historyOpen || doneRuns.length === 0}>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2 text-[14px]/[20px] sm:px-6">
                <p className="font-semibold text-slate-700">{fmt(doneRuns.length)} lượt quét</p>
                {(selectedRun.status === "completed" || selectedRun.status === "failed") && (
                  <button
                    type="button"
                    aria-label={`Xoá lượt ${selectedRun.seedKeyword}`}
                    onClick={() => removeRun(selectedRun)}
                    className="min-h-[40px] rounded-md px-3 font-semibold text-rose-700 hover:bg-rose-50"
                  >
                    Xoá lượt đang xem
                  </button>
                )}
              </div>
              <ul className="max-h-56 overflow-y-auto thin-scrollbar">
                {otherRuns.map((run) => (
                  <li key={run.id} className="flex items-center gap-2 border-t border-slate-100 px-4 hover:bg-slate-50 sm:px-6">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedId(run.id);
                        setRunPanel(null);
                        historyButton.current?.focus();
                      }}
                      className="flex min-h-[48px] min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 py-2 text-left text-[14px]/[20px]"
                    >
                      <span className="min-w-0 basis-full break-words font-bold text-slate-900 sm:flex-1">{run.seedKeyword}</span>
                      <span className={`rounded-md px-2 py-1 font-semibold ring-1 ${statusBadge(run.status)}`}>
                        {STATUS_LABEL[run.status]}
                      </span>
                      {run.status === "completed" && (
                        <span className="whitespace-nowrap text-slate-700">{fmt(run.asinCount)} ASIN</span>
                      )}
                      <time dateTime={run.createdAt} className="text-slate-600">
                        {new Date(run.createdAt).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" })}
                      </time>
                    </button>
                    {(run.status === "completed" || run.status === "failed") && (
                      <button
                        type="button"
                        aria-label={`Xoá lượt ${run.seedKeyword}`}
                        onClick={() => removeRun(run)}
                        className="min-h-[40px] rounded-md px-3 text-[14px]/[20px] font-semibold text-rose-700 hover:bg-rose-50"
                      >
                        Xoá
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
            {selectedRun.status !== "completed" && (
              <div className="border-t border-slate-100 px-4 py-3 text-[14px]/[20px] sm:px-6">
                <p role="status" className={selectedRun.error ? "font-semibold text-rose-700" : "text-slate-700"}>
                  {selectedRun.error || selectedRun.progress || "Đang chuẩn bị…"}
                </p>
                {selectedRun.log.length > 0 && (
                  <details className="mt-2">
                    <summary className="w-fit cursor-pointer rounded-md py-1 font-semibold text-slate-600">Nhật ký chạy</summary>
                    <pre className="mt-2 max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-slate-50 p-3 text-slate-600">
                      {selectedRun.log.slice(-12).join("\n")}
                    </pre>
                  </details>
                )}
              </div>
            )}
            {selectedDone && (
              <div
                id="niche-run-summary"
                className="grid grid-cols-2 gap-3 border-t border-slate-200 bg-slate-50/60 p-4 md:grid-cols-4 xl:grid-cols-7"
              >
                {(() => {
                  const money = (v: number | null) => (items && v != null ? `$${v.toFixed(2)}` : "–");
                  const moneyInt = (v: number | null) => (items && v != null ? `$${fmt(Math.round(v))}` : "–");
                  const num = (v: number | null) => fmt(items ? v : null);
                  const pctOf = (n: number) => (stats.total ? `${Math.round((100 * n) / stats.total)}% tổng ASIN` : undefined);
                  const filterBy = (filter: ModelFilter) => () => {
                    setModelFilter(modelFilter === filter ? "all" : filter);
                    setTab("products");
                  };
                  const scope = modelFilter === "all" ? "" : ` · đang lọc ${modelFilter}`;
                  return (
                    <>
                      <StatCard
                        tone="blue"
                        icon={<SquaresFourIcon weight="bold" />}
                        label="Tổng ASIN"
                        value={num(stats.total)}
                        hint={`${fmt(stats.pod)} ASIN POD`}
                        active={false}
                        onClick={() => {
                          setModelFilter("all");
                          setTab("products");
                        }}
                        title={buildCrawlSummaryTooltip(selectedRun, stats.total)}
                      />
                      <StatCard
                        tone="sky"
                        icon={<TruckIcon weight="bold" />}
                        label="POD · FBA"
                        value={num(stats.podFba)}
                        hint={pctOf(stats.podFba)}
                        active={modelFilter === "POD-FBA"}
                        onClick={filterBy("POD-FBA")}
                        title={`Số ASIN thuộc mô hình POD giao qua kho Amazon (FBA) ÷ Tổng ASIN (${fmt(stats.podFba)}/${fmt(stats.total)}). Bấm để chỉ xem ASIN POD giao FBA (bấm lại để bỏ).`}
                      />
                      <StatCard
                        tone="orange"
                        icon={<StorefrontIcon weight="bold" />}
                        label="POD · FBM"
                        value={num(stats.podFbm)}
                        hint={pctOf(stats.podFbm)}
                        active={modelFilter === "POD-FBM"}
                        onClick={filterBy("POD-FBM")}
                        title={`Số ASIN thuộc mô hình POD tự giao (FBM) ÷ Tổng ASIN (${fmt(stats.podFbm)}/${fmt(stats.total)}). Bấm để chỉ xem ASIN POD tự giao FBM (bấm lại để bỏ).`}
                      />
                      <StatCard
                        tone="blue"
                        icon={<ChartLineUpIcon weight="bold" />}
                        label="Units/tháng"
                        value={num(stats.units)}
                        hint={stats.unitsAsinCount ? `${fmt(stats.unitsAsinCount)} ASIN có số${scope}` : `chưa có số riêng${scope}`}
                        title="Cách tính: Tổng số lượng bán được/tháng của các ASIN có số riêng (H10 Xray, số con tra bù, SellerSprite 1 biến thể) hoặc nhãn 'X+ bought' Amazon. ASIN nhiều biến thể chưa có số riêng được bỏ qua."
                      />
                      <StatCard
                        tone="violet"
                        icon={<CurrencyDollarIcon weight="bold" />}
                        label="Sales/tháng"
                        value={moneyInt(stats.sales)}
                        hint={stats.salesAsinCount ? `tiền bán được · ${fmt(stats.salesAsinCount)} ASIN${scope}` : `chưa có số riêng${scope}`}
                        title="Cách tính: Tổng (Units × Giá) của các ASIN đã có số riêng (hoặc monthlyRevenue từ SellerSprite 1 biến thể). ASIN chưa có số riêng hoặc chưa có giá được bỏ qua."
                      />
                      <StatCard
                        tone="amber"
                        icon={<ChartBarIcon weight="bold" />}
                        label="Trung bình sales"
                        value={moneyInt(stats.avgSales)}
                        hint={
                          stats.avgUnits != null
                            ? `TB ${fmt(stats.avgUnits)} units/ASIN`
                            : undefined
                        }
                        title={`Cách tính: Tổng Sales/tháng ÷ Số ASIN có doanh thu (${fmt(stats.salesAsinCount)} ASIN). Dòng phụ là Tổng Units/tháng ÷ Số ASIN có số bán (${fmt(stats.unitsAsinCount)} ASIN).`}
                      />
                      <StatCard
                        tone="emerald"
                        icon={<TagIcon weight="bold" />}
                        label="Giá trung bình"
                        value={money(stats.avgPrice)}
                        hint={
                          stats.priceMin != null && stats.priceMax != null
                            ? `từ $${stats.priceMin.toFixed(2)} đến $${stats.priceMax.toFixed(2)}`
                            : undefined
                        }
                        title="Cách tính: Trung bình cộng giá bán ($) của các ASIN có giá > 0 trong phạm vi đang lọc."
                      />
                    </>
                  );
                })()}
              </div>
            )}
          </section>
        )}

        {isDetail && selectedRun?.status === "completed" && (
          <section ref={resultsRef} data-tour="niche-detail-results" className="min-w-0 scroll-mt-4" aria-label="Kết quả nghiên cứu">
            <div className="overflow-clip rounded-lg border border-slate-200 bg-white">
              {/* Một thanh duy nhất: tab · tìm · sắp xếp · lọc · (khoảng kết quả) · cột · Excel */}
              <div className="sticky -top-3 z-30 border-b border-slate-200 bg-white sm:-top-4 md:-top-6">
                <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-[13px]/[18px]">
                  <div className="flex shrink-0 rounded-lg bg-[#F1F5F9] p-0.5" role="group" aria-label="Xem kết quả">
                    {([
                      { id: "products", label: "ASIN" },
                      { id: "blanks", label: "Phôi" },
                    ] as const).map(({ id, label }) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setTab(id)}
                        aria-pressed={tab === id}
                        className={`min-h-[32px] rounded-md px-3 text-[13px] font-semibold transition-colors duration-150 ${tab === id ? "bg-[#2D8952] text-white" : "text-slate-600 hover:text-[#0F172A]"
                          }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {tab === "products" && (
                    <div className="relative w-full min-w-0 overflow-hidden rounded-lg bg-white sm:w-64">
                      <ThemeImage slot="searchAccent" className="pointer-events-none absolute bottom-0 right-1 z-0 h-[30px] w-auto object-contain opacity-65" />
                      <input
                        data-tour="niche-detail-search"
                        type="search"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        aria-label="Tìm ASIN, tiêu đề hoặc thương hiệu"
                        placeholder="Tìm ASIN, tên…"
                        className="relative z-10 min-h-[36px] w-full min-w-0 rounded-lg border border-slate-300 bg-transparent pl-3 pr-14 font-medium focus-visible:outline-2 focus-visible:outline-[#2D8952]"
                      />
                    </div>
                  )}
                  {tab !== "products" && (
                    <select
                      aria-label="Lọc theo mô hình bán"
                      value={modelFilter}
                      onChange={(e) => setModelFilter(e.target.value as ModelFilter)}
                      className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 font-semibold focus-visible:outline-2 focus-visible:outline-blue-500"
                    >
                      {MODEL_FILTERS.map(({ id, label }) => (
                        <option key={id} value={id}>{id === "all" ? "Mọi mô hình" : label}</option>
                      ))}
                    </select>
                  )}
                  {(tab === "products" ? hasFilters : modelFilter !== "all") && (
                    <button
                      type="button"
                      onClick={tab === "products" ? clearFilters : () => setModelFilter("all")}
                      className="min-h-[36px] rounded-lg px-2 font-semibold text-[#2D8952] transition-colors duration-150 hover:bg-[#D1FAE5]"
                    >
                      Xóa lọc
                    </button>
                  )}
                  <div className="ml-auto flex flex-wrap items-center gap-2">
                    {tab === "products" && (
                      <div data-tour="niche-detail-view-toggle" role="group" aria-label="Kiểu hiển thị" className="flex rounded-lg bg-[#F1F5F9] p-0.5">
                        {([
                          { id: "grid", label: "Lưới" },
                          { id: "table", label: "Bảng" },
                        ] as const).map(({ id, label }) => (
                          <button
                            key={id}
                            type="button"
                            aria-pressed={productView === id}
                            onClick={() => setProductView(id)}
                            className={`min-h-[32px] rounded-md px-3 text-[13px] font-semibold transition-colors duration-150 ${productView === id ? "bg-white text-[#236E41] shadow-sm" : "text-slate-600 hover:text-[#0F172A]"
                              }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    )}
                    {tab === "products" && productRange && (
                      <span aria-live="polite" className="mr-1 whitespace-nowrap font-medium tabular-nums text-slate-600">
                        {productRange}
                      </span>
                    )}
                    {tab === "products" && (
                      <button
                        type="button"
                        data-tour="niche-detail-filter-btn"
                        data-tour-safe
                        aria-expanded={filtersOpen}
                        aria-controls="niche-product-filters"
                        aria-label={advancedFilterCount ? `Lọc (${advancedFilterCount} đang bật)` : "Lọc"}
                        title="Lọc"
                        onClick={() => setFiltersOpen((value) => !value)}
                        className={`relative flex size-9 items-center justify-center rounded-md border transition-colors duration-150 ${filtersOpen || advancedFilterCount ? "border-[#2D8952] bg-[#D1FAE5] text-[#236E41]" : "border-slate-300 bg-white text-slate-700 hover:border-[#2D8952] hover:text-[#2D8952]"
                          }`}
                      >
                        <FunnelIcon aria-hidden="true" size={18} weight={advancedFilterCount ? "fill" : "regular"} />
                        {advancedFilterCount > 0 && (
                          <span className="absolute -right-1.5 -top-1.5 flex size-[18px] items-center justify-center rounded-full bg-[#2D8952] text-[11px] font-bold tabular-nums text-white">
                            {advancedFilterCount}
                          </span>
                        )}
                      </button>
                    )}
                    {tab === "products" && productView === "table" && <ColumnPicker visible={visibleColumns} onChange={setVisibleColumns} />}
                    {removedItems.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setRemovedOpen(true)}
                        aria-haspopup="dialog"
                        title="ASIN đã bấm X Lạc đề — hoàn tác ở đây"
                        className="inline-flex min-h-[36px] items-center rounded-lg border border-slate-300 bg-white px-3 font-semibold text-slate-700 transition-colors duration-150 hover:border-[#2D8952] hover:text-[#2D8952]"
                      >
                        Đã loại ({removedItems.length})
                      </button>
                    )}
                    <a
                      href={`/api/niche-research/export?runId=${selectedRun.id}`}
                      aria-label="Tải Excel"
                      className="inline-flex min-h-[36px] items-center rounded-lg border border-slate-300 bg-white px-3 font-semibold text-[#0F172A] transition-colors duration-150 hover:border-[#2D8952] hover:text-[#2D8952]"
                    >
                      Excel
                    </a>
                  </div>
                </div>
                {tab === "products" && (
                  <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 px-3 py-1.5 text-[13px]">
                    <span className="mr-1 font-semibold text-slate-500">Sắp xếp</span>
                    {QUICK_SORTS.map((q) => {
                      const active = sort.id === q.id && sort.asc === q.asc;
                      return (
                        <button
                          key={q.id}
                          type="button"
                          aria-pressed={active}
                          title={q.hint}
                          onClick={() => setSort({ id: q.id, asc: q.asc })}
                          className={`min-h-[30px] rounded-md border px-2.5 font-semibold transition-colors duration-150 ${active ? "border-[#2D8952] bg-[#2D8952] text-white" : "border-slate-200 bg-white text-slate-700 hover:border-[#2D8952] hover:text-[#2D8952]"
                            }`}
                        >
                          {q.label}
                        </button>
                      );
                    })}
                    <label className="ml-auto inline-flex min-h-[30px] cursor-pointer items-center gap-2 font-semibold text-slate-900">
                      <input
                        type="checkbox"
                        checked={personalizedOnly}
                        onChange={(e) => setPersonalizedOnly(e.target.checked)}
                        className="size-4 cursor-pointer accent-[#2D8952]"
                      />
                      Chỉ hiện FBM / cá nhân hoá
                    </label>
                    <label className="ml-3 inline-flex min-h-[30px] cursor-pointer items-center gap-2 font-semibold text-slate-900">
                      <input
                        type="checkbox"
                        checked={salesOnly}
                        onChange={(e) => setSalesOnly(e.target.checked)}
                        className="size-4 cursor-pointer accent-[#2D8952]"
                      />
                      Chỉ hiện có số bán
                    </label>
                  </div>
                )}
                {tab === "products" && (
                  <div id="niche-product-filters" hidden={!filtersOpen}>
                    {/* Lưới bộ lọc: nhãn ở trên, ô nhập ở dưới (như form). Khoảng dữ liệu của lượt ghi nhỏ cạnh nhãn. */}
                    <div className="flex flex-wrap items-end gap-x-5 gap-y-3 border-t border-slate-200 bg-[#F8FAFC] px-4 py-3">
                      {(
                        [
                          {
                            label: "Mô hình",
                            value: modelFilter,
                            active: modelFilter !== "all",
                            onChange: (v: string) => setModelFilter(v as ModelFilter),
                            options: MODEL_FILTERS.map(({ id, label }) => ({ id: id as string, label: id === "all" ? "Tất cả" : label })),
                          },
                          {
                            label: "Ngách",
                            value: nicheFilter,
                            active: Boolean(nicheFilter),
                            onChange: setNicheFilter,
                            options: [{ id: "", label: "Tất cả" }, ...nicheOptions.map((n) => ({ id: n, label: n }))],
                          },
                          {
                            label: "Phôi",
                            value: materialFilter,
                            active: Boolean(materialFilter),
                            onChange: setMaterialFilter,
                            options: [{ id: "", label: "Tất cả" }, ...Object.entries(MATERIAL_LABELS).map(([id, label]) => ({ id, label }))],
                          },
                        ]
                      ).map((f) => (
                        <label key={f.label} className="flex w-32 min-w-0 flex-col gap-1">
                          <span className="text-[13px]/[18px] font-semibold text-slate-800">{f.label}</span>
                          <select
                            value={f.value}
                            onChange={(e) => f.onChange(e.target.value)}
                            className={`h-9 w-full min-w-0 rounded-md border bg-white px-2.5 text-[14px] font-semibold tabular-nums text-[#0F172A] transition-colors duration-150 placeholder:font-normal placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#2D8952] cursor-pointer ${f.active ? "border-[#2D8952] bg-[#ECFDF5]" : "border-slate-300 hover:border-slate-400"}`}
                          >
                            {f.options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                          </select>
                        </label>
                      ))}
                      {RANGE_FIELDS.map(({ key, label, step }) => {
                        const r = ranges[key] ?? { min: "", max: "" };
                        const set = (patch: Partial<{ min: string; max: string }>) =>
                          setRanges((prev) => ({ ...prev, [key]: { ...r, ...patch } }));
                        const cls = (on: boolean) =>
                          `h-9 w-16 rounded-md border bg-white px-2 text-[14px] font-semibold tabular-nums text-[#0F172A] transition-colors duration-150 placeholder:font-normal placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#2D8952] text-right [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none ${on ? "border-[#2D8952] bg-[#ECFDF5]" : "border-slate-300 hover:border-slate-400"}`;
                        return (
                          <fieldset key={key} className="flex flex-col gap-1">
                            <legend className="contents">
                              <span className="text-[13px]/[18px] font-semibold text-slate-800">{label}</span>
                            </legend>
                            <div className="flex items-center gap-1">
                              <input type="number" min={0} step={step} value={r.min} onChange={(e) => set({ min: e.target.value })} placeholder="Từ" aria-label={`${label} từ`} className={cls(toNum(r.min) != null)} />
                              <span aria-hidden="true" className="text-slate-400">–</span>
                              <input type="number" min={0} step={step} value={r.max} onChange={(e) => set({ max: e.target.value })} placeholder="Đến" aria-label={`${label} đến`} className={cls(toNum(r.max) != null)} />
                            </div>
                          </fieldset>
                        );
                      })}
                      <label className="flex w-32 min-w-0 flex-col gap-1">
                        <span className="text-[13px]/[18px] font-semibold text-slate-800">Tháng listing</span>
                        <select
                          value={listingMonthsFilter}
                          onChange={(e) => setListingMonthsFilter(e.target.value as ListingMonthsFilter)}
                          className={`h-9 w-full min-w-0 cursor-pointer rounded-md border bg-white px-2.5 text-[14px] font-semibold tabular-nums text-[#0F172A] transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#2D8952] ${listingMonthsFilter ? "border-[#2D8952] bg-[#ECFDF5]" : "border-slate-300 hover:border-slate-400"}`}
                        >
                          <option value="">Tất cả</option>
                          {LISTING_MONTH_OPTIONS.map((o) => (
                            <option key={o.id} value={o.id}>{o.label}</option>
                          ))}
                        </select>
                      </label>
                    </div>
                  </div>
                )}
              </div>

              {currentResultsError ? (
                <div role="alert" className="flex flex-wrap items-center justify-center gap-3 px-4 py-8 text-[14px] text-rose-800">
                  <p>{currentResultsError}</p>
                  <button
                    type="button"
                    onClick={() => {
                      setResultsError(null);
                      setResultsAttempt((attempt) => attempt + 1);
                    }}
                    className="min-h-[40px] rounded-lg border border-rose-200 bg-rose-50 px-3 font-semibold hover:bg-rose-100"
                  >
                    Thử tải lại
                  </button>
                </div>
              ) : loadingItems ? (
                <div role="status" aria-label="Đang tải kết quả">
                  <ResultsSkeleton />
                </div>
              ) : tab === "products" ? (
                <>
                  <ActiveFilterChips
                    chips={[
                      ...(keywordFilter ? [{ label: `Keyword: ${keywordFilter}`, onClear: () => setKeywordFilter("") }] : []),
                      ...(productTypeFilter
                        ? [
                          {
                            label: `Phôi: ${materialFilter ? blankLabel(productTypeFilter, materialFilter) : productTypeFilter}`,
                            onClear: () => {
                              setProductTypeFilter("");
                              setMaterialFilter("");
                            },
                          },
                        ]
                        : []),
                      ...(nicheFilter ? [{ label: `Ngách: ${nicheFilter}`, onClear: () => setNicheFilter("") }] : []),
                      ...(modelFilter !== "all"
                        ? [{ label: MODEL_FILTERS.find((f) => f.id === modelFilter)?.label ?? modelFilter, onClear: () => setModelFilter("all") }]
                        : []),
                      ...(listingMonthsFilter
                        ? [
                          {
                            label: `Tháng listing ${LISTING_MONTH_OPTIONS.find((o) => o.id === listingMonthsFilter)?.label ?? ""}`,
                            onClear: () => setListingMonthsFilter(""),
                          },
                        ]
                        : []),
                      ...RANGE_FIELDS.flatMap(({ key, label }) => {
                        const min = toNum(ranges[key]?.min);
                        const max = toNum(ranges[key]?.max);
                        if (min == null && max == null) return [];
                        const text = min != null && max != null ? `${fmt(min)}–${fmt(max)}` : min != null ? `≥ ${fmt(min)}` : `≤ ${fmt(max)}`;
                        return [{ label: `${label} ${text}`, onClear: () => setRanges((prev) => ({ ...prev, [key]: { min: "", max: "" } })) }];
                      }),
                    ]}
                  />
                  {productView === "grid" ? (
                    <ProductGrid
                      rows={pageRows.map((x) => x.row)}
                      scannedAt={selectedRun.startedAt ?? selectedRun.createdAt}
                      onOpen={openAsinDetails}
                      onRemove={selectedDone ? (row) => void removeFromNiche(row) : undefined}
                    />
                  ) : (
                    <ScrollableResultsTable label="Bảng sản phẩm" resetVerticalOn={`${filterKey}:${page}`} fitViewport={84}>
                      {/* Mỗi dòng là một phiếu nghiên cứu: mockup lớn · sản phẩm · sales · phôi/ngách · đối thủ · keyword · ghi chú */}
                      <table
                        className="w-full table-fixed text-[14px]/[20px] text-[#0F172A] [--comp-thumb:64px] 2xl:[--comp-thumb:76px]"
                        style={{ minWidth: 40 + PRODUCT_COL_MIN + [...leadColumns, ...tableColumns].reduce((sum, col) => sum + colWidth(col.id), 0) }}
                      >
                        <colgroup>
                          <col style={{ width: 40 }} />
                          {leadColumns.map((col) => (
                            <col key={col.id} style={{ width: colWidth(col.id) }} />
                          ))}
                          <col style={{ minWidth: PRODUCT_COL_MIN }} />
                          {tableColumns.map((col) => (
                            <col key={col.id} style={{ width: colWidth(col.id) }} />
                          ))}
                        </colgroup>
                        <thead className="bg-[#2D8952] text-left text-[13px]/[18px] font-semibold text-white">
                          <tr>
                            <th className="w-10 py-3 pl-3 pr-1 text-right font-semibold text-[#D1FAE5]">#</th>
                            {leadColumns.map((col) => (
                              <th key={col.id} title={col.label} className="whitespace-nowrap px-3 py-3">
                                {SHORT_COLUMN_LABELS[col.id] ?? col.label}
                              </th>
                            ))}
                            <th className="sticky left-0 z-10 min-w-[260px] bg-[#2D8952] px-3 py-3 sm:min-w-[320px] 2xl:min-w-[420px]">Sản phẩm</th>
                            {tableColumns.map((col) => {
                              const label =
                                col.id === "material" && mergeBlankNiche
                                  ? mergeDesign
                                    ? "Mẫu (phôi · chủ đề · design)"
                                    : "Phôi · Chủ đề"
                                  : col.id === "note" && mergeKwNote
                                    ? "Keyword · Ghi chú"
                                    : SHORT_COLUMN_LABELS[col.id] ?? col.label;
                              const right = "right" in col && col.right;
                              // Ô gộp "Keyword · Ghi chú" sắp xếp theo số keyword
                              const sortId: ProductColumnId | null = isSortableColumn(col.id)
                                ? col.id
                                : col.id === "note" && mergeKwNote
                                  ? "topKw"
                                  : null;
                              const active = sortId != null && sort.id === sortId;
                              return (
                                <th
                                  key={col.id}
                                  title={col.label}
                                  aria-sort={active ? (sort.asc ? "ascending" : "descending") : undefined}
                                  className={`whitespace-nowrap px-3 py-3 ${right ? "text-right" : ""}`}
                                >
                                  {sortId ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setSort((prev) => (prev.id === sortId ? { id: sortId, asc: !prev.asc } : { id: sortId, asc: defaultSortAsc(sortId) }))
                                      }
                                      className={`-mx-1 inline-flex items-center gap-1 rounded px-1 py-0.5 font-semibold transition-colors duration-150 hover:bg-white/15 ${active ? "text-white" : "text-white/90"}`}
                                    >
                                      {label}
                                      <span aria-hidden="true" className={`text-[10px] ${active ? "opacity-100" : "opacity-40"}`}>
                                        {active ? (sort.asc ? "▲" : "▼") : "↕"}
                                      </span>
                                    </button>
                                  ) : (
                                    label
                                  )}
                                </th>
                              );
                            })}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/80">
                          {pageRows.map(({ row, model }, index) => {
                            const m = row.metrics;
                            const cellContext = {
                              model,
                              scannedAt: selectedRun.startedAt ?? selectedRun.createdAt,
                              productType: rowProductType(row, runProductType),
                              onNiche: setNicheFilter,
                              competitors: competitorsByAsin.get(row.hit.asin) ?? [],
                              onOpenAsin: openAsinDetails,
                              note: noteByAsin[row.hit.asin]?.note ?? "",
                              onSaveNote: saveNote,
                              noteImages: noteImagesByAsin[row.hit.asin] ?? [],
                              onNoteImagesChange: setNoteImages,
                              snapshots: snapshotsByAsin[row.hit.asin] ?? [],
                              onShowKeywords: (target: NicheResearchRow, adOnly?: boolean) => setKeywordRow({ row: target, adOnly: Boolean(adOnly) }),
                            };
                            const image = row.hit.image || m?.image || "";
                            const title = decodeEntities(m?.title || row.hit.title || row.hit.asin);
                            const shots = showShots && (snapshotsByAsin[row.hit.asin]?.length ?? 0) > 0;
                            return (
                              <tr key={row.hit.asin} className="group align-middle transition-colors duration-150 hover:bg-[#F6F8FB]">
                                <td className="py-3 pl-3 pr-1 text-right text-[12.5px] tabular-nums text-slate-500">{page * pageSize + index + 1}</td>
                                {leadColumns.map((col) => (
                                  <td key={col.id} className="whitespace-nowrap px-3 py-3">
                                    {renderProductCell(col.id, row, cellContext)}
                                  </td>
                                ))}
                                {/* Ghim cột Sản phẩm khi cuộn ngang qua nhiều cột */}
                                <td className="sticky left-0 z-[1] bg-white px-3 py-3 transition-colors duration-150 group-hover:bg-[#F6F8FB]">
                                  <div className="flex max-w-[240px] items-center gap-3 sm:max-w-[320px] 2xl:max-w-[430px] 2xl:gap-3.5">
                                    {image ? (
                                      <button
                                        type="button"
                                        aria-label={`Phóng to ảnh ${row.hit.asin}`}
                                        aria-haspopup="dialog"
                                        onClick={() => openProductImage(row)}
                                        className="size-[88px] shrink-0 cursor-zoom-in overflow-hidden rounded-lg border border-slate-200 bg-white transition-colors duration-150 hover:border-blue-500 focus-visible:outline-2 focus-visible:outline-blue-600 sm:size-[100px] 2xl:size-[112px]"
                                      >
                                        {/* eslint-disable-next-line @next/next/no-img-element */}
                                        <img src={image} alt="" loading="lazy" className="size-full object-contain" />
                                      </button>
                                    ) : (
                                      <div className="size-[88px] shrink-0 rounded-lg bg-slate-100 sm:size-[100px] 2xl:size-[112px]" />
                                    )}
                                    <div className="min-w-0 flex-1">
                                      <p className="line-clamp-2 text-[14.5px]/[20px] font-semibold text-slate-950" title={title}>{title}</p>
                                      <div className="mt-1 flex min-w-0 items-baseline gap-1.5">
                                        <button
                                          type="button"
                                          aria-haspopup="dialog"
                                          onClick={() => openAsinDetails(row.hit.asin)}
                                          className="shrink-0 text-left text-[13px] font-semibold tabular-nums text-blue-600 hover:underline"
                                        >
                                          {row.hit.asin}
                                        </button>
                                        {showSellerInline && renderSellerInline(row) && (
                                          <>
                                            <span aria-hidden="true" className="text-slate-300">·</span>
                                            {renderSellerInline(row)}
                                          </>
                                        )}
                                      </div>
                                      {shots && <div className="mt-2">{renderProductCell("shots", row, cellContext)}</div>}
                                    </div>
                                  </div>
                                </td>
                                {tableColumns.map((col) => (
                                  <td
                                    key={col.id}
                                    className={`px-3 py-3 ${"right" in col && col.right ? "text-right tabular-nums" : ""}`}
                                  >
                                    {col.id === "material" && mergeBlankNiche ? (
                                      renderBlankNiche(row, { ...cellContext, showDesign: mergeDesign })
                                    ) : col.id === "note" && mergeKwNote ? (
                                      <div className="space-y-2">
                                        {renderProductCell("topKw", row, cellContext)}
                                        {renderProductCell("note", row, cellContext)}
                                      </div>
                                    ) : (
                                      renderProductCell(col.id, row, cellContext)
                                    )}
                                  </td>
                                ))}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </ScrollableResultsTable>
                  )}
                  {pageRows.length === 0 && (
                    <p className="border-t border-slate-100 py-8 text-center text-[14px]/[20px] text-slate-600">
                      {salesOnly || personalizedOnly
                        ? `Không có sản phẩm nào khớp. Bỏ tích ${[personalizedOnly && "“Chỉ hiện FBM / cá nhân hoá”", salesOnly && "“Chỉ hiện có số bán”"].filter(Boolean).join(" hoặc ")} để xem thêm.`
                        : "Không có sản phẩm nào khớp bộ lọc."}
                    </p>
                  )}
                  {filtered.length > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-3 py-2 text-[13px]/[18px] text-slate-700">
                      <label className="flex items-center gap-2 font-medium">
                        Dòng/trang
                        <select
                          aria-label="Dòng mỗi trang"
                          value={pageSize}
                          onChange={(e) => setPageSize(Number(e.target.value) as PageSize)}
                          className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2 tabular-nums"
                        >
                          {PAGE_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
                        </select>
                      </label>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={page === 0}
                          onClick={() => setPage(page - 1)}
                          className="min-h-[36px] rounded-lg border border-slate-300 px-2.5 font-semibold hover:bg-slate-50 disabled:opacity-40"
                        >
                          Trước
                        </button>
                        <label className="flex items-center gap-1.5 font-medium">
                          Trang
                          <select
                            aria-label="Trang kết quả"
                            value={page}
                            disabled={pageCount === 1}
                            onChange={(e) => setPage(Number(e.target.value))}
                            className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2 tabular-nums"
                          >
                            {Array.from({ length: pageCount }, (_, index) => (
                              <option key={index} value={index}>{index + 1}</option>
                            ))}
                          </select>
                          <span aria-hidden="true">/ {pageCount}</span>
                        </label>
                        <button
                          type="button"
                          disabled={page + 1 >= pageCount}
                          onClick={() => setPage(page + 1)}
                          className="min-h-[36px] rounded-lg border border-slate-300 px-2.5 font-semibold hover:bg-slate-50 disabled:opacity-40"
                        >
                          Sau
                        </button>
                      </div>
                    </div>
                  )}
                </>
              ) : tab === "keywords" ? (
                <KeywordTable summaries={keywordSummaries} onOpenKeyword={openKeyword} onOpenAsin={openAsinDetails} />
              ) : tab === "blanks" ? (
                <BlankTable summaries={blankSummaries} onOpenBlank={openBlank} onOpenAsin={openAsinDetails} />
              ) : nicheSummaries.length === 0 ? (
                <p className="px-4 py-8 text-center text-[14px]/[20px] text-slate-600">Không có ngách nào trong kết quả này.</p>
              ) : (
                <ScrollableResultsTable label="Bảng ngách">
                  <table className="w-full min-w-[1050px] text-[14px]/[20px]">
                    <thead className="bg-slate-800 text-left text-[13px]/[18px] font-bold text-white">
                      <tr>
                        <th className="px-4 py-3">Ngách</th>
                        <th className="px-2.5 py-3 text-right">ASIN</th>
                        <th className="px-2.5 py-3 text-right">Sales/tháng</th>
                        <th className="px-2.5 py-3 text-right">TB/ASIN</th>
                        <th className="px-2.5 py-3 text-right" title="ASIN có sales ≥ 100/tháng">Bán tốt</th>
                        <th className="px-2.5 py-3 text-right" title="Lên kệ ≤ 120 ngày, sales ≥ 50/tháng">Mới nổi</th>
                        <th className="px-2.5 py-3 text-right">Giá TB</th>
                        <th className="px-2.5 py-3 text-right">FBA</th>
                        <th className="px-2.5 py-3 text-right">FBM</th>
                        <th className="px-2.5 py-3">Phôi</th>
                        <th className="px-4 py-3">ASIN tốt nhất</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-slate-950">
                      {nicheSummaries.map((n) => (
                        <tr key={n.niche} className="even:bg-slate-50/60 hover:bg-blue-50/70">
                          <td className="px-4 py-3">
                            <button
                              type="button"
                              onClick={() => openNiche(n)}
                              className="text-left font-bold text-slate-900 hover:text-blue-700"
                            >
                              {n.niche}
                            </button>
                            <div className="text-[14px]/[20px] text-slate-700">{n.group}</div>
                          </td>
                          <td className="px-2.5 py-3 text-right tabular-nums">{n.count}</td>
                          <td className="px-2.5 py-3 text-right font-bold tabular-nums text-slate-900">{fmt(n.sales)}</td>
                          <td className="px-2.5 py-3 text-right tabular-nums">{fmt(n.avgSales)}</td>
                          <td className="px-2.5 py-3 text-right tabular-nums">{n.winners}</td>
                          <td className="px-2.5 py-3 text-right tabular-nums">{n.newWinners}</td>
                          <td className="px-2.5 py-3 text-right tabular-nums">{n.avgPrice != null ? `$${n.avgPrice}` : "–"}</td>
                          <td className="px-2.5 py-3 text-right tabular-nums">{n.podFba}</td>
                          <td className="px-2.5 py-3 text-right tabular-nums">{n.podFbm}</td>
                          <td className="max-w-[220px] px-2.5 py-3">{n.materials}</td>
                          <td className="px-4 py-3">
                            <button
                              type="button"
                              aria-haspopup="dialog"
                              onClick={() => openAsinDetails(n.topAsin)}
                              className="font-semibold text-blue-700 hover:underline"
                            >
                              {n.topAsin}
                            </button>
                            <span className="ml-1">{fmt(n.topSales)}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </ScrollableResultsTable>
              )}
            </div>
          </section>
        )}
        {keywordRow && (
          <AsinKeywordsDialog
            key={`${keywordRow.row.hit.asin}:${keywordRow.adOnly}`}
            row={keywordRow.row}
            adOnly={keywordRow.adOnly}
            onClose={() => setKeywordRow(null)}
          />
        )}
        <RemovedAsinsDialog
          open={removedOpen}
          items={removedItems}
          onClose={() => setRemovedOpen(false)}
          onRestore={restoreToNiche}
        />
        <AsinDetailsDialog
          dialogRef={asinDialog}
          row={asinDetails}
          runId={selectedDone ? selectedId ?? undefined : undefined}
          scannedAt={selectedRun?.startedAt ?? selectedRun?.createdAt ?? ""}
          snapshots={asinDetails ? snapshotsByAsin[asinDetails.hit.asin] ?? [] : []}
          onRowUpdated={(updated) => {
            // Crawl lại xong: thay dòng của ASIN trong bảng đang xem (sales, keyword… là số mới nhất)
            setAsinDetails(updated);
            setLoaded((prev) => {
              if (!selectedId) return prev;
              const base = prev?.runId === selectedId ? prev.items : itemsCache.get(selectedId)?.items;
              if (!base) return prev;
              const next = base.map((item) => (item.hit.asin === updated.hit.asin ? updated : item));
              cacheItems(selectedId, next);
              return { runId: selectedId, items: next };
            });
          }}
          onClose={() => setAsinDetails(null)}
          {...(() => {
            // Lướt ‹ › theo đúng danh sách đang lọc / sắp xếp của bảng ASIN
            const list = filtered.map((x) => x.row);
            const index = asinDetails ? list.findIndex((r) => r.hit.asin === asinDetails.hit.asin) : -1;
            if (index < 0) return {};
            return {
              position: index + 1,
              total: list.length,
              onPrev: index > 0 ? () => setAsinDetails(list[index - 1]) : undefined,
              onNext: index < list.length - 1 ? () => setAsinDetails(list[index + 1]) : undefined,
            };
          })()}
          onImage={openProductImage}
        />
        <dialog
          ref={previewDialog}
          aria-labelledby="niche-preview-title"
          onClose={() => setPreview(null)}
          onClick={(event) => {
            if (event.target === event.currentTarget) previewDialog.current?.close();
          }}
          className="m-auto max-h-[92dvh] w-[min(92vw,880px)] max-w-none overflow-y-auto rounded-2xl bg-white text-slate-900 shadow-xl backdrop:bg-slate-950/65"
        >
          <div className="p-3 sm:p-4">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 id="niche-preview-title" className="text-[16px]/[24px] font-bold">Ảnh sản phẩm</h2>
              <button
                type="button"
                onClick={() => previewDialog.current?.close()}
                className="min-h-[40px] rounded-lg border border-slate-200 px-3 text-[14px]/[20px] font-semibold hover:bg-slate-50"
              >
                Đóng
              </button>
            </div>
            {preview?.url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={preview.url}
                alt={preview.title}
                onError={() => setPreview({ ...preview, url: preview.fallbackUrl, fallbackUrl: "" })}
                className="mx-auto max-h-[calc(92dvh-75px)] w-full rounded-lg object-contain"
              />
            ) : preview && (
              <p className="rounded-lg bg-slate-50 p-6 text-center text-slate-600">Không tải được ảnh.</p>
            )}
          </div>
        </dialog>
      </div>
    </div>
  );
}
