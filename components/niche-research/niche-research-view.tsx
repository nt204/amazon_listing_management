"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeftIcon, CircleNotchIcon, GearSixIcon } from "@phosphor-icons/react";
import {
  businessModelLabel,
  rowProductType,
  summarizeBlanks,
  summarizeKeywords,
  summarizeNiches,
  type NicheSummary,
} from "@/lib/niche-research/aggregate";
import type { NicheResearchRow } from "@/lib/niche-research/types";
import { excludeReason } from "@/lib/niche-research/filters";
import { WATCH_DAILY_LIMIT, WATCH_RUN_OPTIONS } from "@/lib/niche-research/watch";
import type { NicheRun } from "@/lib/niche-research/store";
import type { AsinNoteImage } from "@/lib/niche-research/note-images-store";
import type { AsinSnapshot } from "@/lib/niche-research/snapshot-store";
import { AsinDetailsDialog } from "./asin-details-dialog";
import { MarketOverview, MetricsHelp, type Def } from "./market-overview";
import { ScanManager } from "./scan-manager";
import { SidePanel } from "./side-panel";
import { AsinKeywordsDialog } from "./asin-keywords-dialog";
import { ColumnPicker, decodeEntities, MATERIAL_LABELS, PRODUCT_COLUMNS, renderProductCell, useVisibleColumns, type ProductColumnId } from "./product-columns";
import { ScrollableResultsTable } from "./scrollable-results-table";
import { ActiveFilterChips, BlankTable, blankLabel, KeywordTable } from "./summary-tabs";

const MODEL_FILTERS = [
  { id: "all", label: "Tất cả" },
  { id: "pod", label: "POD" },
  { id: "POD-FBA", label: "POD-FBA" },
  { id: "POD-FBM", label: "POD-FBM" },
  { id: "brand", label: "Hãng/xưởng" },
] as const;
type ModelFilter = (typeof MODEL_FILTERS)[number]["id"];

const SHORT_COLUMN_LABELS: Partial<Record<ProductColumnId, string>> = {
  date: "Ngày quét",
  material: "Phôi",
  sales: "Sales/tháng",
  topKw: "Top keyword",
  seller: "Seller",
  competitors: "Đối thủ",
  note: "Ghi chú",
};


const PAGE_SIZES = [25, 50, 100] as const;
type PageSize = (typeof PAGE_SIZES)[number];
const POLL_MS = 4000;

type SortKey = "sales" | "price" | "reviews" | "age";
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
};

function matchesModel(label: string, filter: ModelFilter) {
  if (filter === "all") return true;
  if (filter === "pod") return label.startsWith("POD");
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
type Panel = "detail" | "manage" | null;

export function NicheResearchView() {
  const [runs, setRuns] = useState<NicheRun[]>([]);
  const [runsLoading, setRunsLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Kết quả gắn với runId đã tải, để chuyển lượt không hiện nhầm dữ liệu lượt cũ
  const [loaded, setLoaded] = useState<{ runId: string; items: NicheResearchRow[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resultsError, setResultsError] = useState<{ runId: string; message: string } | null>(null);
  const [resultsAttempt, setResultsAttempt] = useState(0);
  const [preview, setPreview] = useState<ImagePreview | null>(null);
  const previewDialog = useRef<HTMLDialogElement>(null);
  const [asinDetails, setAsinDetails] = useState<NicheResearchRow | null>(null);
  const [keywordRow, setKeywordRow] = useState<NicheResearchRow | null>(null);
  const asinDialog = useRef<HTMLDialogElement>(null);

  const [panel, setPanel] = useState<Panel>(null);
  // Cách đếm Bán tốt / Mới nổi đang áp dụng ở bảng Thị trường (để bảng giải thích "?" ghi đúng mức)
  const [helpDef, setHelpDef] = useState<Def | undefined>(undefined);
  const [runPanel, setRunPanel] = useState<"history" | "summary" | null>(null);
  const historyOpen = runPanel === "history";
  const summaryOpen = runPanel === "summary";
  const historyButton = useRef<HTMLButtonElement>(null);

  // Bộ lọc kết quả
  const [tab, setTab] = useState<"products" | "niches" | "keywords" | "blanks">("products");
  const [modelFilter, setModelFilter] = useState<ModelFilter>("all");
  const [nicheFilter, setNicheFilter] = useState("");
  // Lọc từ tab Keyword / Phôi
  const [keywordFilter, setKeywordFilter] = useState("");
  const [productTypeFilter, setProductTypeFilter] = useState("");
  const [materialFilter, setMaterialFilter] = useState("");
  const [minSales, setMinSales] = useState("");
  const [newOnly, setNewOnly] = useState(false);
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("sales");
  const [pageSize, setPageSize] = useState<PageSize>(25);
  const [pageState, setPageState] = useState({ key: "", page: 0 });
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [visibleColumns, setVisibleColumns] = useVisibleColumns();
  const shownColumns = PRODUCT_COLUMNS.filter((col) => visibleColumns.includes(col.id));
  // Cột "lead" (Ngày làm dữ liệu) đứng trước cột ASIN như sheet team
  const leadColumns = shownColumns.filter((col) => "lead" in col && col.lead);
  const restColumns = shownColumns.filter((col) => !("lead" in col && col.lead));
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
  const otherRuns = runs.filter((run) => run.id !== selectedId);
  const activeRun = runs.find((r) => r.status === "queued" || r.status === "running") ?? null;

  const loadRuns = useCallback(async () => {
    const list = await fetchRuns();
    setRuns(list);
    return list;
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchRuns()
      .then((list) => {
        if (cancelled) return;
        setRuns(list);
        const firstDone = list.find((r) => r.status === "completed");
        setSelectedId((current) => current ?? firstDone?.id ?? list[0]?.id ?? null);
        // Link có ?run=… (chia sẻ / tải lại trang) → mở thẳng trang chi tiết ngách đó
        const urlRun = runFromUrl();
        if (urlRun) {
          void ensureRun(urlRun, list).then((run) => {
            if (cancelled || !run) return;
            setRuns((cur) => (cur.some((r) => r.id === run.id) ? cur : [run, ...cur]));
            setSelectedId(run.id);
            setPanel("detail");
          });
        }
      })
      .catch((e) => !cancelled && setError(e.message))
      .finally(() => { if (!cancelled) setRunsLoading(false); });
    return () => {
      cancelled = true;
    };
  }, []);

  // Có lượt đang chạy → hỏi lại tiến độ định kỳ
  useEffect(() => {
    if (!activeRun) return;
    const timer = setInterval(() => {
      loadRuns().catch(() => {});
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [activeRun, loadRuns]);

  // Tải kết quả khi chọn lượt đã xong (kể cả khi lượt vừa chạy xong lúc đang xem)
  const selectedDone = selectedRun?.status === "completed";
  useEffect(() => {
    if (!selectedId || !selectedDone) return;
    let cancelled = false;
    fetchItems(selectedId)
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
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [selectedId, selectedDone]);

  // Lượt quét tự động: chỉ hiện ASIN đạt bộ lọc hiện tại (POD, có design, có doanh thu) — lượt cũ quét trước khi
  // có bộ lọc vẫn hiển thị đúng trong lúc chờ quét lại
  const items = useMemo(() => {
    const raw = selectedDone && loaded?.runId === selectedId ? loaded.items : null;
    const run = runs.find((r) => r.id === selectedId);
    if (!raw || !run?.watchItemId) return raw;
    return raw.filter((row) => excludeReason(row, WATCH_RUN_OPTIONS.filters) === null);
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
            title: decodeEntities(other.metrics?.title || other.hit.title || other.hit.asin),
          })),
      );
    }
    return result;
  }, [items]);
  const currentResultsError = resultsError?.runId === selectedId ? resultsError.message : null;
  const loadingItems = selectedDone && !items && !currentResultsError;
  const showManage = panel === "manage";
  const isDetail = panel === "detail" && Boolean(selectedRun);

  // Đổi bộ lọc / lượt → về trang 1
  const filterKey = JSON.stringify([selectedId, modelFilter, nicheFilter, materialFilter, keywordFilter, productTypeFilter, minSales, newOnly, search, sortKey, pageSize]);
  const page = pageState.key === filterKey ? pageState.page : 0;
  const setPage = (next: number) => setPageState({ key: filterKey, page: next });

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
    if (!(await openRun(runId))) return;
    const scroller = scrollParent(rootRef.current);
    if (panel !== "detail") {
      marketScroll.current = scroller?.scrollTop ?? 0;
      const url = new URL(window.location.href);
      url.searchParams.set("run", runId);
      window.history.pushState({ nicheRun: runId }, "", url);
    }
    setPanel("detail");
    scroller?.scrollTo({ top: 0 });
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
      void ensureRun(run, []).then((found) => {
        if (!found) return;
        setRuns((cur) => (cur.some((r) => r.id === found.id) ? cur : [found, ...cur]));
        setSelectedId(found.id);
        setPanel("detail");
      });
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  async function removeRun(run: NicheRun) {
    if (!window.confirm(`Xoá lượt "${run.seedKeyword}" và toàn bộ kết quả?`)) return;
    const res = await fetch(`/api/niche-research?runId=${run.id}`, { method: "DELETE" });
    if (!res.ok) {
      setError((await res.json().catch(() => ({}))).error || "Không xoá được.");
      return;
    }
    const list = await loadRuns();
    if (selectedId === run.id) setSelectedId(list[0]?.id ?? null);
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
    const q = search.trim().toLowerCase();
    const min = Number(minSales) || 0;
    const list = modelFiltered.filter(({ row }) => {
      const c = row.classification;
      const m = row.metrics;
      if (nicheFilter && c?.niche !== nicheFilter) return false;
      if (materialFilter && (c?.material ?? "unknown") !== materialFilter) return false;
      if (productTypeFilter && rowProductType(row, runProductType) !== productTypeFilter) return false;
      if (keywordFilter && !row.keywords.some((k) => k.keyword.toLowerCase() === keywordFilter)) return false;
      if (min && (m?.monthlySales ?? 0) < min) return false;
      if (newOnly && (m?.availableDays ?? 9999) > 120) return false;
      if (q) {
        const hay = `${row.hit.asin} ${m?.title || row.hit.title} ${m?.brand ?? ""} ${c?.niche ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const value = ({ row }: (typeof list)[number]) => {
      const m = row.metrics;
      if (sortKey === "price") return m?.price ?? -1;
      if (sortKey === "reviews") return m?.reviews ?? -1;
      if (sortKey === "age") return -(m?.availableDays ?? 99999);
      return m?.monthlySales ?? -1;
    };
    return [...list].sort((a, b) => value(b) - value(a));
  }, [modelFiltered, nicheFilter, materialFilter, productTypeFilter, keywordFilter, runProductType, minSales, newOnly, search, sortKey]);

  const nicheSummaries = useMemo(() => summarizeNiches(modelFiltered.map((x) => x.row)), [modelFiltered]);
  const keywordSummaries = useMemo(() => summarizeKeywords(modelFiltered.map((x) => x.row)), [modelFiltered]);
  const blankSummaries = useMemo(
    () => summarizeBlanks(modelFiltered.map((x) => x.row), runProductType),
    [modelFiltered, runProductType],
  );

  const stats = useMemo(() => {
    const count = (label: string) => labeled.filter((x) => x.model === label).length;
    return {
      total: labeled.length,
      podFba: count("POD-FBA"),
      podFbm: count("POD-FBM"),
      sales: modelFiltered.reduce((sum, x) => sum + (x.row.metrics?.monthlySales ?? 0), 0),
      niches: nicheSummaries.length,
    };
  }, [labeled, modelFiltered, nicheSummaries]);

  const advancedFilterCount = [modelFilter !== "all", nicheFilter, materialFilter, minSales, newOnly].filter(Boolean).length;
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
    setMinSales("");
    setNewOnly(false);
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
    const title = decodeEntities(row.metrics?.title || row.hit.title || row.hit.asin);
    setPreview({ url, fallbackUrl: url === row.hit.image ? "" : row.hit.image, title });
    previewDialog.current?.showModal();
  }

  return (
    <div ref={rootRef} className="mx-auto w-full min-w-0 max-w-[1680px] space-y-3.5 pb-8 text-[16px]/[24px] text-slate-800">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-1 py-2.5 text-slate-950 sm:px-0 sm:py-3">
        {isDetail ? (
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={backToMarket}
              aria-label="Quay lại"
              title="Quay lại"
              className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
            >
              <ArrowLeftIcon size={18} weight="bold" />
            </button>
            <h1 className="min-w-0 truncate text-[22px]/[28px] font-bold tracking-tight sm:text-[27px]/[34px]">
              <span className="font-normal text-slate-400">Nghiên cứu ngách / </span>
              {selectedRun?.seedKeyword}
            </h1>
          </div>
        ) : (
          <h1 className="text-[22px]/[28px] font-bold tracking-tight sm:text-[27px]/[34px]">Nghiên cứu ngách</h1>
        )}
        <div className="flex items-center gap-2">
        {!isDetail && <MetricsHelp def={helpDef} />}
        <button
          type="button"
          onClick={() => setPanel("manage")}
          aria-label="Quản lý quét"
          title="Quản lý quét: máy quét, danh sách ngách, quét tay"
          className="flex size-10 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900"
        >
          <GearSixIcon size={20} />
        </button>
        </div>
      </header>

      <div hidden={isDetail}>
      <MarketOverview
        refreshKey={runs.filter((r) => r.status === "completed").length}
        onDefChange={setHelpDef}
        onOpenRun={async (runId) => {
          await goToDetail(runId);
        }}
      />
      </div>

      <SidePanel
        open={showManage}
        title="Quản lý quét"
        subtitle={`Máy tự quét tối đa ${WATCH_DAILY_LIMIT} ngách mỗi ngày`}
        onClose={() => setPanel(null)}
      >
        <ScanManager
          busy={Boolean(activeRun)}
          onOpenRun={async (runId) => {
            await goToDetail(runId);
          }}
          onRunStarted={async (runId) => {
            await loadRuns().catch(() => {});
            await goToDetail(runId);
          }}
        />
      </SidePanel>

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[14px]/[20px] font-semibold text-rose-700">
          {error}
        </div>
      )}
      {panel === "detail" && runsLoading && (
        <p role="status" className="rounded-xl border border-slate-200 bg-white px-4 py-5 text-[14px] text-slate-600">Đang tải lượt nghiên cứu…</p>
      )}

      {isDetail && selectedRun && (
        <section aria-label="Lượt nghiên cứu" className="rounded-xl border border-slate-200 border-l-[3px] border-l-indigo-500 bg-white">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5 sm:px-4">
            <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3">
              <h2 className="break-words text-[16px]/[22px] font-bold text-slate-950">{selectedRun.seedKeyword}</h2>
              <time dateTime={selectedRun.createdAt} className="text-[14px]/[20px] text-slate-600">
                {new Date(selectedRun.createdAt).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Ho_Chi_Minh" })}
              </time>
            </div>
            <span className={`rounded-full px-2.5 py-1 text-[14px]/[20px] font-semibold ring-1 ${statusBadge(selectedRun.status)}`}>
              {STATUS_LABEL[selectedRun.status]}
            </span>
            {selectedDone && (
              <button
                type="button"
                aria-expanded={summaryOpen}
                aria-controls="niche-run-summary"
                onClick={() => setRunPanel(summaryOpen ? null : "summary")}
                className="min-h-[36px] rounded-lg px-2.5 text-[13px] font-semibold text-slate-700 hover:bg-slate-100 aria-expanded:bg-indigo-50 aria-expanded:text-indigo-800"
              >
                Tổng quan
              </button>
            )}
            {runs.length > 0 && (
              <button
                ref={historyButton}
                type="button"
                aria-expanded={historyOpen}
                aria-controls="niche-run-history"
                onClick={() => setRunPanel(historyOpen ? null : "history")}
                className="min-h-[36px] rounded-lg border border-slate-200 px-3 text-[13px]/[18px] font-semibold text-slate-700 hover:bg-slate-50"
              >
                Lịch sử
              </button>
            )}
          </div>
          {activeRun && activeRun.id !== selectedId && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-amber-100 bg-amber-50/70 px-4 py-2 text-[14px]/[20px] text-amber-950 sm:px-6">
              <p><span className="font-semibold">{STATUS_LABEL[activeRun.status]}</span> · {activeRun.seedKeyword}</p>
              <button
                type="button"
                onClick={() => setSelectedId(activeRun.id)}
                className="min-h-[40px] rounded-lg px-2 font-semibold text-amber-950 hover:bg-amber-100"
              >
                Xem tiến độ
              </button>
            </div>
          )}
          <div id="niche-run-history" hidden={!historyOpen || runs.length === 0}>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2 text-[14px]/[20px] sm:px-6">
              <p className="font-semibold text-slate-700">{fmt(runs.length)} lượt quét</p>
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
            <div id="niche-run-summary" hidden={!summaryOpen}>
              <dl className="grid grid-cols-6 gap-px overflow-hidden rounded-b-lg border-t border-slate-200 bg-slate-200 sm:grid-cols-5">
                {[
                  { label: "Tổng ASIN", value: stats.total, tone: "text-slate-950" },
                  { label: "POD-FBA", value: stats.podFba, tone: "text-indigo-800" },
                  { label: "POD-FBM", value: stats.podFbm, tone: "text-indigo-800" },
                  { label: "Ngách", value: stats.niches, tone: "text-slate-950" },
                  { label: "Sales/tháng", value: stats.sales, tone: "text-emerald-800", primary: true },
                ].map(({ label, value, tone, primary }) => (
                  <div key={label} className={`min-w-0 px-3 py-2.5 sm:col-span-1 sm:px-5 ${primary ? "col-span-4 bg-emerald-50" : "col-span-2 bg-white"}`}>
                    <dt className="text-[13px]/[18px] font-medium text-slate-600">{label}</dt>
                    <dd className={`text-[22px]/[30px] font-bold tabular-nums ${tone}`}>{fmt(items ? value : null)}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </section>
      )}

      {isDetail && selectedRun?.status === "completed" && (
        <section className="min-w-0" aria-label="Kết quả nghiên cứu">
          <div className="mb-2 flex border-b border-slate-200 pb-2">
            <div className="grid w-full grid-cols-2 gap-1 min-[380px]:grid-cols-4 sm:flex sm:w-auto sm:gap-2" role="group" aria-label="Xem kết quả">
              {([
                { id: "products", label: "ASIN" },
                { id: "niches", label: "Ngách" },
                { id: "keywords", label: "Keyword" },
                { id: "blanks", label: "Phôi" },
              ] as const).map(({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id)}
                  aria-pressed={tab === id}
                  className={`flex min-h-[35px] flex-wrap items-center justify-center gap-x-0.5 rounded-lg px-1 py-1 text-[13px]/[18px] font-bold sm:gap-x-1.5 sm:px-4 sm:text-[14px] ${
                    tab === id ? "bg-indigo-100 text-indigo-950" : "text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="rounded-xl border border-slate-300 bg-white">
            <div className="border-b border-slate-200">
              <div className="flex flex-wrap items-center gap-2 rounded-t-xl bg-white px-3 py-2 text-[13px]/[18px] sm:px-4">
                {tab === "products" && (
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    aria-label="Tìm ASIN, tiêu đề hoặc thương hiệu"
                    placeholder="Tìm ASIN, tên…"
                    className="min-h-[36px] min-w-0 basis-full rounded-lg border border-slate-300 bg-white px-3 font-medium focus-visible:outline-2 focus-visible:outline-indigo-500 sm:max-w-sm sm:basis-56 sm:grow"
                  />
                )}
                {tab !== "products" && (
                  <select
                    aria-label="Lọc theo mô hình bán"
                    value={modelFilter}
                    onChange={(e) => setModelFilter(e.target.value as ModelFilter)}
                    className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 font-semibold focus-visible:outline-2 focus-visible:outline-indigo-500"
                  >
                    {MODEL_FILTERS.map(({ id, label }) => (
                      <option key={id} value={id}>{id === "all" ? "Mọi mô hình" : label}</option>
                    ))}
                  </select>
                )}
                {tab === "products" && (
                  <>
                    <select
                      aria-label="Sắp xếp sản phẩm"
                      value={sortKey}
                      onChange={(e) => setSortKey(e.target.value as SortKey)}
                      className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 font-semibold focus-visible:outline-2 focus-visible:outline-indigo-500"
                    >
                      <option value="sales">Doanh số</option>
                      <option value="reviews">Lượt review</option>
                      <option value="price">Giá</option>
                      <option value="age">Listing mới</option>
                    </select>
                    <button
                      type="button"
                      aria-expanded={filtersOpen}
                      aria-controls="niche-product-filters"
                      onClick={() => setFiltersOpen((value) => !value)}
                      className={`min-h-[36px] rounded-lg border px-3 font-semibold ${
                        filtersOpen || advancedFilterCount ? "border-indigo-200 bg-indigo-50 text-indigo-800" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      Lọc{advancedFilterCount > 0 ? ` (${advancedFilterCount})` : ""}
                    </button>
                  </>
                )}
                {(tab === "products" ? hasFilters : modelFilter !== "all") && (
                  <button
                    type="button"
                    onClick={tab === "products" ? clearFilters : () => setModelFilter("all")}
                    className="min-h-[36px] rounded-lg px-2 font-semibold text-indigo-700 hover:bg-indigo-50"
                  >
                    Xóa lọc
                  </button>
                )}
                <div className="ml-auto flex flex-wrap items-center gap-2">
                  {tab === "products" && <ColumnPicker visible={visibleColumns} onChange={setVisibleColumns} />}
                  <a
                    href={`/api/niche-research/export?runId=${selectedRun.id}`}
                    aria-label="Tải Excel"
                    className="inline-flex min-h-[36px] items-center rounded-lg border border-emerald-200 bg-emerald-50 px-3 font-semibold text-emerald-800 hover:bg-emerald-100"
                  >
                    Excel
                  </a>
                </div>
              </div>
              {tab === "products" && (
                <div id="niche-product-filters" hidden={!filtersOpen}>
                  <div className="flex flex-wrap items-end gap-3 border-t border-slate-100 bg-slate-50/60 px-4 pt-3 pb-4 text-[14px]/[20px]">
                    <label className="flex flex-col gap-1 font-semibold text-slate-700">
                      Mô hình
                      <select
                        aria-label="Lọc theo mô hình bán"
                        value={modelFilter}
                        onChange={(e) => setModelFilter(e.target.value as ModelFilter)}
                        className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 font-semibold focus-visible:outline-2 focus-visible:outline-indigo-500"
                      >
                        {MODEL_FILTERS.map(({ id, label }) => (
                          <option key={id} value={id}>{id === "all" ? "Mọi mô hình" : label}</option>
                        ))}
                      </select>
                    </label>
                    <label className="flex min-w-0 flex-col gap-1 font-semibold text-slate-700">
                      Ngách
                      <select
                        aria-label="Lọc theo ngách"
                        value={nicheFilter}
                        onChange={(e) => setNicheFilter(e.target.value)}
                        className="min-h-[40px] max-w-52 rounded-lg border border-slate-300 bg-white px-2.5 focus-visible:outline-2 focus-visible:outline-indigo-500"
                      >
                        <option value="">Mọi ngách</option>
                        {nicheOptions.map((n) => <option key={n} value={n}>{n}</option>)}
                      </select>
                    </label>
                    <label className="flex flex-col gap-1 font-semibold text-slate-700">
                      Phôi
                      <select
                        aria-label="Lọc theo phôi"
                        value={materialFilter}
                        onChange={(e) => setMaterialFilter(e.target.value)}
                        className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 focus-visible:outline-2 focus-visible:outline-indigo-500"
                      >
                        <option value="">Mọi phôi</option>
                        {Object.entries(MATERIAL_LABELS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                      </select>
                    </label>
                    <label className="flex flex-col gap-1 font-semibold text-slate-700">
                      Sales tối thiểu
                      <input
                        type="number"
                        min={0}
                        value={minSales}
                        onChange={(e) => setMinSales(e.target.value)}
                        placeholder="0"
                        className="min-h-[40px] w-28 rounded-lg border border-slate-300 bg-white px-2.5 focus-visible:outline-2 focus-visible:outline-indigo-500"
                      />
                    </label>
                    <label className="flex min-h-[40px] cursor-pointer items-center gap-2 font-semibold text-slate-700">
                      <input type="checkbox" className="size-[16px] accent-indigo-600" checked={newOnly} onChange={(e) => setNewOnly(e.target.checked)} />
                      Listing mới (≤ 120 ngày)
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
              <div className="flex items-center justify-center gap-2 py-16 text-[14px]/[20px] font-semibold text-slate-600">
                <CircleNotchIcon aria-hidden="true" size={16} className="animate-spin" /> Đang tải kết quả…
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
                  ]}
                />
                <ScrollableResultsTable label="Bảng sản phẩm" summary={productRange} resetVerticalOn={`${filterKey}:${page}`}>
                  <table className="w-full text-[14px]/[19px] sm:text-[13.5px]/[18px]">
                    <thead className="bg-slate-800 text-left text-[13px]/[18px] font-bold text-white">
                      <tr>
                        <th className="px-3 py-3 text-right">STT</th>
                        {leadColumns.map((col) => (
                          <th key={col.id} title={col.label} className="whitespace-nowrap px-2.5 py-3">
                            {SHORT_COLUMN_LABELS[col.id] ?? col.label}
                          </th>
                        ))}
                        <th className="sticky left-0 z-10 min-w-[175px] bg-slate-800 px-3 py-2.5 shadow-[2px_0_0_#475569] sm:min-w-[300px]">Sản phẩm</th>
                        {restColumns.map((col) => (
                          <th
                            key={col.id}
                            title={col.label}
                            className={`whitespace-nowrap px-2.5 py-3 ${"right" in col && col.right ? "text-right" : ""}`}
                          >
                            {SHORT_COLUMN_LABELS[col.id] ?? col.label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-slate-950">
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
                          onShowKeywords: setKeywordRow,
                        };
                        const image = row.hit.image || m?.image || "";
                        const title = decodeEntities(m?.title || row.hit.title || row.hit.asin);
                        return (
                          <tr key={row.hit.asin} className="group align-middle even:bg-slate-50/50 hover:bg-indigo-50/70">
                            <td className="px-3 py-3 text-right tabular-nums">{page * pageSize + index + 1}</td>
                            {leadColumns.map((col) => (
                              <td key={col.id} className="whitespace-nowrap px-2.5 py-3">
                                {renderProductCell(col.id, row, cellContext)}
                              </td>
                            ))}
                            {/* Ghim cột Sản phẩm khi cuộn ngang qua nhiều cột */}
                            <td className="sticky left-0 z-[1] bg-white px-3 py-1.5 shadow-[2px_0_0_#cbd5e1] group-even:bg-slate-50 group-hover:bg-indigo-50">
                              <div className="flex max-w-[150px] items-center gap-2.5 sm:max-w-[310px]">
                                {image ? (
                                  <button
                                    type="button"
                                    aria-label={`Phóng to ảnh ${row.hit.asin}`}
                                    aria-haspopup="dialog"
                                    onClick={() => openProductImage(row)}
                                    className="size-[46px] shrink-0 cursor-zoom-in rounded-lg border border-slate-200 bg-white hover:border-indigo-500 focus-visible:outline-2 focus-visible:outline-indigo-500 sm:size-[48px]"
                                  >
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img src={image} alt="" loading="lazy" className="size-full rounded-lg object-contain" />
                                  </button>
                                ) : (
                                  <div className="size-[46px] shrink-0 rounded-lg bg-slate-100 sm:size-[48px]" />
                                )}
                                <div className="min-w-0 max-w-[250px]">
                                  <p className="line-clamp-2 font-semibold text-slate-950" title={title}>{title}</p>
                                  <button
                                    type="button"
                                    aria-haspopup="dialog"
                                    onClick={() => openAsinDetails(row.hit.asin)}
                                    className="text-left font-bold text-indigo-700 hover:underline"
                                  >
                                    {row.hit.asin}
                                  </button>
                                </div>
                              </div>
                            </td>
                            {restColumns.map((col) => (
                              <td
                                key={col.id}
                                className={`px-2.5 py-2 ${"right" in col && col.right ? "text-right tabular-nums" : ""}`}
                              >
                                {renderProductCell(col.id, row, cellContext)}
                              </td>
                            ))}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </ScrollableResultsTable>
                {pageRows.length === 0 && (
                  <p className="border-t border-slate-100 py-8 text-center text-[14px]/[20px] text-slate-600">
                    Không có sản phẩm nào khớp bộ lọc.
                  </p>
                )}
                {filtered.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-3 py-3 text-[14px]/[20px] text-slate-700 sm:px-4">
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
                      <th className="px-2.5 py-3 text-right">POD-FBA</th>
                      <th className="px-2.5 py-3 text-right">POD-FBM</th>
                      <th className="px-2.5 py-3">Phôi</th>
                      <th className="px-4 py-3">ASIN tốt nhất</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-950">
                    {nicheSummaries.map((n) => (
                      <tr key={n.niche} className="even:bg-slate-50/60 hover:bg-indigo-50/70">
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => openNiche(n)}
                            className="text-left font-bold text-slate-900 hover:text-indigo-700"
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
                            className="font-semibold text-indigo-700 hover:underline"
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
      {keywordRow && <AsinKeywordsDialog key={keywordRow.hit.asin} row={keywordRow} onClose={() => setKeywordRow(null)} />}
      <AsinDetailsDialog
        dialogRef={asinDialog}
        row={asinDetails}
        scannedAt={selectedRun?.startedAt ?? selectedRun?.createdAt ?? ""}
        onClose={() => setAsinDetails(null)}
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
  );
}
