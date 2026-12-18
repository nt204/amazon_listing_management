"use client";

// Trang "Danh sách ngách" (mục con của Nghiên cứu ngách): thêm ngách (một / nhiều / cả từ điển) · bảng ngách theo dõi
// có lọc, sắp xếp, chọn nhiều để đưa lên đầu / quét lại / ẩn (mờ đi, không quét) / hiện lại / đổi tần suất / bỏ.
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowClockwiseIcon,
  ArrowLineUpIcon,
  EyeIcon,
  EyeSlashIcon,
  PlayIcon,
  TrashIcon,
  XIcon,
} from "@phosphor-icons/react";
import { AddNichePanel } from "./add-niche-panel";
import {
  WATCH_FREQUENCY_LABEL,
  normalizeWatchKeyword,
  type TaxonomyEntry,
  type WatchFrequency,
  type WatchItem,
} from "@/lib/niche-research/watch";
import {
  FilterSelect,
  MachinePill,
  NoticeBar,
  PageHeader,
  SearchBox,
  ago,
  clock,
  fullTime,
  json,
  num,
  pageCls,
  sendJson,
  theadCls,
  useAutoReload,
  type Notice,
  type ScanStatusWithPause,
} from "./scan-ui";
const PAGE_SIZES = [50, 100, 200] as const;
const FREQUENCIES = Object.keys(WATCH_FREQUENCY_LABEL) as WatchFrequency[];

// ---------- Trạng thái từng ngách ----------
type ItemState = "running" | "failed" | "paused" | "never" | "requeued" | "done";
const STATE: Record<ItemState, { label: string; tone: string; order: number }> = {
  running: { label: "Đang quét", tone: "bg-[#D1FAE5] text-[#236E41]", order: 0 },
  failed: { label: "Lỗi", tone: "bg-rose-50 text-rose-700", order: 1 },
  requeued: { label: "Chờ quét lại", tone: "bg-amber-50 text-amber-800", order: 2 },
  never: { label: "Chưa quét", tone: "bg-amber-50 text-amber-800", order: 3 },
  done: { label: "Đã quét", tone: "bg-emerald-50 text-emerald-700", order: 4 },
  paused: { label: "Đã ẩn", tone: "bg-slate-100 text-slate-500", order: 5 },
};

function itemState(item: WatchItem, runningKeyword: string | null): ItemState {
  if (!item.active) return "paused";
  if (runningKeyword && item.keyword === runningKeyword) return "running";
  if (item.lastStatus === "failed") return "failed";
  if (!item.lastRunId) return "never";
  if (!item.lastRunAt) return "requeued";
  return "done";
}

const TABS = {
  all: "Tất cả",
  never: "Chưa quét",
  done: "Đã quét",
  failed: "Lỗi",
  paused: "Đã ẩn",
} as const;
type Tab = keyof typeof TABS;

function inTab(item: WatchItem, tab: Tab) {
  // Theo lastRunId: ngách lỗi được đưa lại hàng đợi (lastRunAt = null) không bị tính là "chưa quét"
  if (tab === "never") return item.active && !item.lastRunId;
  if (tab === "done") return Boolean(item.lastRunId) && item.lastStatus !== "failed";
  if (tab === "failed") return item.lastStatus === "failed";
  if (tab === "paused") return !item.active;
  return true;
}

const post = (body: unknown) => sendJson("/api/niche-research/watch", body);

type SortKey = "keyword" | "group" | "productType" | "frequency" | "lastRunAt" | "state";
const SORT_COLUMNS: Array<{ key: SortKey; label: string; className?: string }> = [
  { key: "keyword", label: "Ngách" },
  { key: "group", label: "Nhóm", className: "hidden lg:table-cell" },
  { key: "productType", label: "Phôi" },
  { key: "frequency", label: "Tần suất" },
  { key: "lastRunAt", label: "Quét gần nhất" },
  { key: "state", label: "Trạng thái" },
];

let cachedTaxonomy: TaxonomyEntry[] | null = null;
let taxonomyPromise: Promise<TaxonomyEntry[]> | null = null;

export function loadTaxonomyOnce(): Promise<TaxonomyEntry[]> {
  if (cachedTaxonomy) return Promise.resolve(cachedTaxonomy);
  if (!taxonomyPromise) {
    taxonomyPromise = fetch("/api/niche-research/watch?taxonomy=1", { cache: "no-store" })
      .then((r) => json<{ taxonomy: TaxonomyEntry[] }>(r, ""))
      .then((b) => {
        cachedTaxonomy = b.taxonomy;
        return b.taxonomy;
      })
      .catch((err) => {
        taxonomyPromise = null;
        throw err;
      });
  }
  return taxonomyPromise;
}

/**
 * Danh sách ngách (Quản lý quét → tab Danh sách ngách): nhóm theo phôi, bảng ngách theo dõi, Phủ 1 phôi. Thêm ngách lẻ và
 * hàng chờ quét nằm ở Ngách của tôi.
 */
export function ScanManager({ onOpenRun, embedded = false }: { onOpenRun: (runId: string) => void; embedded?: boolean }) {
  const [status, setStatus] = useState<ScanStatusWithPause | null>(null);
  const [items, setItems] = useState<WatchItem[] | null>(null);
  const [taxonomy, setTaxonomy] = useState<TaxonomyEntry[]>(() => cachedTaxonomy ?? []);
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const [reloadKey, reload] = useAutoReload();
  const [notice, setNotice] = useState<Notice>(null);
  const ok = (text: string) => setNotice({ tone: "ok", text });
  const fail = (e: unknown) => setNotice({ tone: "error", text: e instanceof Error ? e.message : String(e) });

  // Bảng
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<Tab>("all");
  const [groupFilter, setGroupFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [freqFilter, setFreqFilter] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; asc: boolean }>({ key: "lastRunAt", asc: false });
  const [pageSize, setPageSize] = useState<number>(50);
  const [pageState, setPageState] = useState({ key: "", page: 0 });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [working, setWorking] = useState(false);
  // Hàng tiêu đề cột dính ngay dưới thanh lọc (thanh lọc cao thấp tuỳ có thanh "Đã chọn" hay không)
  const toolbarRef = useRef<HTMLDivElement>(null);
  const [headTop, setHeadTop] = useState(0);
  useEffect(() => {
    const el = toolbarRef.current;
    if (!el) return;
    const measure = () => setHeadTop((parseFloat(getComputedStyle(el).top) || 0) + el.offsetHeight);
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch("/api/niche-research/scan-status", { cache: "no-store" }).then((r) =>
        json<ScanStatusWithPause>(r, "Không tải được trạng thái máy quét."),
      ),
      fetch("/api/niche-research/watch", { cache: "no-store" }).then((r) =>
        json<{ items: WatchItem[] }>(r, "Không tải được danh sách ngách."),
      ),
    ])
      .then(([s, w]) => {
        if (cancelled) return;
        setStatus(s);
        setItems(w.items);
        setLoadedAt(Date.now());
      })
      .catch((e) => !cancelled && fail(e));
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  useEffect(() => {
    if (cachedTaxonomy) return;
    let cancelled = false;
    loadTaxonomyOnce()
      .then((list) => !cancelled && setTaxonomy(list))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const list = useMemo(() => items ?? [], [items]);
  const now = loadedAt ?? 0;
  const runningKeyword = status?.running?.keyword ?? null;
  const busy = Boolean(status?.running);

  async function refreshItems() {
    const body = await json<{ items: WatchItem[] }>(
      await fetch("/api/niche-research/watch", { cache: "no-store" }),
      "Không tải được danh sách ngách.",
    );
    setItems(body.items);
    return body.items;
  }

  // ---------- Thao tác ----------
  async function runNow(item: WatchItem) {
    setNotice(null);
    try {
      const { runId } = await json<{ runId: string }>(await post({ runNow: item.id }), "Không quét được.");
      onOpenRun(runId);
    } catch (e) {
      fail(e);
    }
  }

  async function prioritize(ids: string[], on: boolean) {
    if (ids.length === 0) return;
    setWorking(true);
    setNotice(null);
    try {
      const { changed } = await json<{ changed: number }>(
        await sendJson("/api/niche-research/scanner", { prioritize: ids, on }),
        "Không cập nhật được hàng đợi.",
      );
      ok(on ? `Đã đưa ${num(changed)} ngách lên đầu hàng đợi.` : `Đã bỏ ưu tiên ${num(changed)} ngách.`);
      setSelected(new Set());
      await refreshItems();
    } catch (e) {
      fail(e);
    } finally {
      setWorking(false);
    }
  }

  async function bulk(ids: string[], action: "pause" | "resume" | "retry" | "frequency" | "remove", freq?: WatchFrequency) {
    if (ids.length === 0) return;
    if (
      action === "remove" &&
      !window.confirm(`Bỏ ${num(ids.length)} ngách khỏi danh sách quét? Dữ liệu đã quét vẫn giữ.`)
    )
      return;
    setWorking(true);
    setNotice(null);
    try {
      const { changed } = await json<{ changed: number }>(
        await post({ bulk: { ids, action, frequency: freq } }),
        "Không thực hiện được.",
      );
      const verb = {
        pause: "Đã ẩn (không quét cho tới khi hiện lại)",
        resume: "Đã hiện lại",
        retry: "Đã đưa vào hàng đợi",
        frequency: `Đã đổi sang "${freq ? WATCH_FREQUENCY_LABEL[freq] : ""}"`,
        remove: "Đã bỏ",
      }[action];
      ok(`${verb} ${num(changed)} ngách.`);
      setSelected(new Set());
      await refreshItems();
      reload();
    } catch (e) {
      fail(e);
    } finally {
      setWorking(false);
    }
  }

  async function retryAllFailed() {
    setWorking(true);
    setNotice(null);
    try {
      const { retried } = await json<{ retried: number }>(
        await post({ retryFailed: true }),
        "Không đưa được ngách lỗi vào hàng đợi.",
      );
      ok(`Đã đưa ${num(retried)} ngách lỗi lên đầu hàng đợi.`);
      reload();
    } catch (e) {
      fail(e);
    } finally {
      setWorking(false);
    }
  }

  async function changeFrequency(item: WatchItem, value: WatchFrequency) {
    setItems((cur) => cur?.map((i) => (i.id === item.id ? { ...i, frequency: value } : i)) ?? cur);
    try {
      await json(
        await fetch("/api/niche-research/watch", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: item.id, frequency: value }),
        }),
        "Không đổi được tần suất.",
      );
    } catch (e) {
      fail(e);
      reload();
    }
  }

  // ---------- Lọc + sắp xếp ----------
  const tabCounts = useMemo(() => {
    const counts = { all: 0, never: 0, done: 0, failed: 0, paused: 0 } as Record<Tab, number>;
    for (const item of list) for (const t of Object.keys(TABS) as Tab[]) if (inTab(item, t)) counts[t] += 1;
    return counts;
  }, [list]);
  const groups = useMemo(
    () => Array.from(new Set(list.map((i) => i.nicheGroup ?? "Tự thêm"))).sort((a, b) => a.localeCompare(b)),
    [list],
  );
  const productTypes = useMemo(
    () => Array.from(new Set(list.map((i) => i.productType ?? "").filter(Boolean))).sort(),
    [list],
  );

  const typeBuckets = useMemo(() => {
    type Bucket = {
      key: string;
      label: string;
      ids: string[];
      activeIds: string[];
      pausedIds: string[];
      never: number;
      done: number;
      failed: number;
      runningKeywords: string[];
      latestRunAt: number | null;
      frequencies: Set<WatchFrequency>;
    };
    const map = new Map<string, Bucket>();
    for (const item of list) {
      const key = item.productType?.trim() || "__free__";
      let b = map.get(key);
      if (!b) {
        b = {
          key,
          label: key === "__free__" ? "Keyword tự do" : key,
          ids: [],
          activeIds: [],
          pausedIds: [],
          never: 0,
          done: 0,
          failed: 0,
          runningKeywords: [],
          latestRunAt: null,
          frequencies: new Set(),
        };
        map.set(key, b);
      }
      b.ids.push(item.id);
      b.frequencies.add(item.frequency);
      if (itemState(item, runningKeyword) === "running") b.runningKeywords.push(item.keyword);
      if (item.lastRunAt) {
        const ts = Date.parse(item.lastRunAt);
        if (!Number.isNaN(ts) && (b.latestRunAt == null || ts > b.latestRunAt)) b.latestRunAt = ts;
      }
      if (item.lastStatus === "failed") b.failed += 1;
      else if (!item.lastRunId) b.never += 1;
      else b.done += 1;
      if (item.active) b.activeIds.push(item.id);
      else b.pausedIds.push(item.id);
    }
    return Array.from(map.values()).sort((a, b) => {
      if (a.key === "__free__" && b.key !== "__free__") return 1;
      if (b.key === "__free__" && a.key !== "__free__") return -1;
      return b.ids.length - a.ids.length || a.label.localeCompare(b.label);
    });
  }, [list, runningKeyword]);

  const filtered = useMemo(() => {
    const q = normalizeWatchKeyword(query);
    const value = (item: WatchItem): string | number => {
      switch (sort.key) {
        case "keyword":
          return item.keyword;
        case "group":
          return item.nicheGroup ?? "~";
        case "productType":
          return item.productType ?? "~";
        case "frequency":
          return FREQUENCIES.indexOf(item.frequency);
        case "state":
          return STATE[itemState(item, runningKeyword)].order;
        default:
          return item.lastRunAt ? Date.parse(item.lastRunAt) : Number.NaN;
      }
    };
    return list
      .filter(
        (i) =>
          inTab(i, tab) &&
          (!q || i.keyword.includes(q)) &&
          (!groupFilter || (i.nicheGroup ?? "Tự thêm") === groupFilter) &&
          (!typeFilter || (typeFilter === "__free__" ? !i.productType : i.productType === typeFilter)) &&
          (!freqFilter || i.frequency === freqFilter),
      )
      .sort((a, b) => {
        const va = value(a);
        const vb = value(b);
        // Chưa quét luôn nằm cuối khi xếp theo giờ quét
        const na = typeof va === "number" && Number.isNaN(va);
        const nb = typeof vb === "number" && Number.isNaN(vb);
        if (na || nb) return na === nb ? a.keyword.localeCompare(b.keyword) : na ? 1 : -1;
        const diff = typeof va === "number" ? va - (vb as number) : va.localeCompare(vb as string);
        return (sort.asc ? diff : -diff) || a.keyword.localeCompare(b.keyword);
      });
  }, [list, tab, query, groupFilter, typeFilter, freqFilter, sort, runningKeyword]);

  const listKey = `${tab}|${query}|${groupFilter}|${typeFilter}|${freqFilter}|${pageSize}|${sort.key}${sort.asc}`;
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.min(pageState.key === listKey ? pageState.page : 0, pageCount - 1);
  const pageItems = filtered.slice(page * pageSize, (page + 1) * pageSize);
  const goPage = (p: number) => setPageState({ key: listKey, page: p });

  // Chỉ tính ngách còn trong danh sách (sau khi tải lại có thể đã bị người khác xoá)
  const selectedIds = useMemo(() => list.filter((i) => selected.has(i.id)).map((i) => i.id), [list, selected]);
  // Tách ngách đang hiện / đã ẩn trong lựa chọn: chỉ hiện nút Ẩn / Hiện lại khi có ngách tương ứng
  const selectedVisible = useMemo(() => list.filter((i) => selected.has(i.id) && i.active).map((i) => i.id), [list, selected]);
  const selectedHidden = useMemo(() => list.filter((i) => selected.has(i.id) && !i.active).map((i) => i.id), [list, selected]);
  const pageAllSelected = pageItems.length > 0 && pageItems.every((i) => selected.has(i.id));
  const pageSomeSelected = pageItems.some((i) => selected.has(i.id));
  const allFilteredSelected = filtered.length > 0 && filtered.every((i) => selected.has(i.id));
  const toggle = (id: string) =>
    setSelected((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const togglePage = () =>
    setSelected((cur) => {
      const next = new Set(cur);
      for (const i of pageItems) {
        if (pageAllSelected) next.delete(i.id);
        else next.add(i.id);
      }
      return next;
    });

  const filtersActive = Boolean(query || groupFilter || typeFilter || freqFilter || tab !== "all");
  const clearFilters = () => {
    setQuery("");
    setGroupFilter("");
    setTypeFilter("");
    setFreqFilter("");
    setTab("all");
  };

  return (
    <div className={pageCls}>
      <PageHeader
        title={embedded ? undefined : "Danh sách ngách"}
        badge={<MachinePill status={status} loadedAt={loadedAt} />}
        loadedAt={loadedAt}
        onReload={reload}
      />

      <NoticeBar notice={notice} onClose={() => setNotice(null)} />

      {/* Phủ 1 phôi (cả từ điển × một phôi). Thêm ngách lẻ + hàng chờ quét ở Ngách của tôi */}
      <AddNichePanel
        modes={["seed"]}
        taxonomy={taxonomy}
        items={list}
        onAdded={async () => {
          const fresh = await refreshItems();
          reload();
          return fresh;
        }}
        onNotice={(tone, text) => setNotice({ tone, text })}
      />

      {/* Gom theo phôi & Keyword tự do */}
      {typeBuckets.length > 0 && (
        <section aria-label="Quản lý nhanh theo phôi và keyword" className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-2">
            <h2 className="text-[14px] font-bold text-slate-900">
              Nhóm theo phôi &amp; keyword ({num(typeBuckets.length)})
            </h2>
            <select
              aria-label="Đổi tần suất tất cả nhóm"
              disabled={working || list.length === 0}
              value=""
              onChange={(e) => {
                const v = e.target.value as WatchFrequency | "";
                if (v) void bulk(list.map((i) => i.id), "frequency", v);
              }}
              className="h-7 cursor-pointer rounded-md border border-slate-200 bg-white px-2 text-[12px] font-semibold text-slate-700 hover:border-[#2D8952] disabled:opacity-40"
            >
              <option value="">Đổi tần suất tất cả…</option>
              {FREQUENCIES.map((f) => (
                <option key={f} value={f}>
                  {WATCH_FREQUENCY_LABEL[f]}
                </option>
              ))}
            </select>
          </div>
          <div className="divide-y divide-slate-100">
            {typeBuckets.map((g) => {
              const activeFilter = typeFilter === g.key;
              const allPaused = g.activeIds.length === 0 && g.pausedIds.length > 0;
              const singleFreq = g.frequencies.size === 1 ? Array.from(g.frequencies)[0] : "";
              const latestIso = g.latestRunAt ? new Date(g.latestRunAt).toISOString() : null;
              return (
                <div
                  key={g.key}
                  className={`flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2 text-[13px] ${
                    activeFilter ? "bg-[#ECFDF5]" : "hover:bg-[#F8FAFC]"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setTypeFilter(activeFilter ? "" : g.key)}
                    className={`min-w-32 text-left font-bold hover:text-[#2D8952] ${
                      activeFilter ? "text-[#236E41] underline" : "text-slate-900"
                    }`}
                  >
                    {g.label}
                  </button>
                  <div className="flex flex-wrap items-center gap-2 text-[12px] tabular-nums text-slate-600">
                    <span className="font-semibold text-slate-800">{num(g.done)}/{num(g.ids.length)} đã quét</span>
                    {g.runningKeywords.length > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#D1FAE5] px-2 py-0.5 font-semibold text-[#236E41]">
                        <span aria-hidden="true" className="size-1.5 animate-pulse rounded-full bg-[#2D8952]" />
                        Đang quét: {g.runningKeywords[0]}
                        {g.runningKeywords.length > 1 ? ` (+${g.runningKeywords.length - 1})` : ""}
                      </span>
                    )}
                    {g.failed > 0 && <span className="font-semibold text-rose-600">· {num(g.failed)} lỗi</span>}
                    {allPaused ? (
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-500">Tạm dừng</span>
                    ) : g.pausedIds.length > 0 ? (
                      <span className="text-slate-400">· {num(g.pausedIds.length)} dừng</span>
                    ) : null}
                    {latestIso && (
                      <span className="text-slate-400" title={`${fullTime(latestIso)} (${ago(latestIso, now)})`}>
                        · {clock(latestIso)}
                      </span>
                    )}
                  </div>
                  <div className="ml-auto flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={working}
                      onClick={async () => {
                        if (g.pausedIds.length > 0) await bulk(g.pausedIds, "resume");
                        await bulk(g.ids, "retry");
                      }}
                      title="Khởi động lại và quét lại cả nhóm"
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-[#2D8952]/30 bg-[#ECFDF5] px-2 text-[12px] font-semibold text-[#236E41] hover:bg-[#D1FAE5] disabled:opacity-40"
                    >
                      <ArrowClockwiseIcon size={13} weight="bold" />
                      Quét lại
                    </button>
                    {!allPaused && (
                      <button
                        type="button"
                        disabled={working}
                        onClick={() => prioritize(g.activeIds, true)}
                        title="Đưa cả nhóm lên đầu hàng đợi"
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[12px] font-semibold text-slate-700 hover:border-[#2D8952] hover:text-[#236E41] disabled:opacity-40"
                      >
                        <ArrowLineUpIcon size={13} weight="bold" />
                        Lên đầu
                      </button>
                    )}
                    {allPaused ? (
                      <button
                        type="button"
                        disabled={working}
                        onClick={() => bulk(g.pausedIds, "resume")}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 text-[12px] font-semibold text-[#236E41] hover:bg-emerald-100 disabled:opacity-40"
                      >
                        <EyeIcon size={13} />
                        Bật lại
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={working || g.activeIds.length === 0}
                        onClick={() => bulk(g.activeIds, "pause")}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[12px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                      >
                        <EyeSlashIcon size={13} />
                        Tạm dừng
                      </button>
                    )}
                    <select
                      aria-label={`Đổi tần suất ${g.label}`}
                      disabled={working}
                      value={singleFreq}
                      onChange={(e) => {
                        const v = e.target.value as WatchFrequency | "";
                        if (v) void bulk(g.ids, "frequency", v);
                      }}
                      className="h-7 cursor-pointer rounded-md border border-slate-200 bg-white px-1.5 text-[12px] font-semibold text-slate-700 hover:border-slate-300 disabled:opacity-40"
                    >
                      {!singleFreq && (
                        <option value="" disabled>
                          Tần suất…
                        </option>
                      )}
                      {FREQUENCIES.map((f) => (
                        <option key={f} value={f}>
                          {WATCH_FREQUENCY_LABEL[f]}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={working}
                      onClick={() => bulk(g.ids, "remove")}
                      title="Xoá cả nhóm khỏi danh sách quét"
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-rose-200 bg-white px-2 text-[12px] font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-40"
                    >
                      <TrashIcon size={13} />
                      Xoá
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Danh sách ngách */}
      <section aria-label="Danh sách ngách" className="overflow-clip rounded-lg border border-slate-200 bg-white">
        <div ref={toolbarRef} className="sticky -top-3 z-20 border-b border-slate-200 bg-white sm:-top-4 md:-top-6">
          <div className="flex flex-wrap items-center gap-2 px-4 py-2.5">
            <SearchBox value={query} onChange={setQuery} className="w-full sm:w-64" />
            <div className="flex rounded-lg bg-[#F1F5F9] p-0.5 text-[13px] font-semibold">
              {(Object.keys(TABS) as Tab[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTab(t)}
                  aria-pressed={tab === t}
                  className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 ${tab === t ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-800"}`}
                >
                  {TABS[t]}
                  <span
                    className={`rounded-full px-1.5 text-[12px] tabular-nums ${
                      t === "failed" && tabCounts.failed
                        ? "bg-rose-100 text-rose-700"
                        : tab === t
                          ? "bg-[#D1FAE5] text-[#236E41]"
                          : "bg-white/70 text-slate-500"
                    }`}
                  >
                    {num(tabCounts[t])}
                  </span>
                </button>
              ))}
            </div>
            <FilterSelect
              label="Nhóm"
              value={groupFilter}
              options={[["", "Mọi nhóm"], ...groups.map((g) => [g, g] as const)]}
              onChange={setGroupFilter}
              className="max-w-52"
            />
            <FilterSelect
              label="Phôi"
              value={typeFilter}
              options={[
                ["", "Mọi phôi"],
                ...productTypes.map((t) => [t, t] as const),
                ...(list.some((i) => !i.productType) ? ([["__free__", "Keyword tự do"]] as const) : []),
              ]}
              onChange={setTypeFilter}
            />
            <FilterSelect
              label="Tần suất"
              value={freqFilter}
              options={[["", "Mọi tần suất"], ...FREQUENCIES.map((f) => [f, WATCH_FREQUENCY_LABEL[f]] as const)]}
              onChange={setFreqFilter}
            />
            {filtersActive && (
              <button
                type="button"
                onClick={clearFilters}
                className="h-9 rounded-lg px-2.5 text-[13px] font-semibold text-[#2D8952] hover:bg-[#D1FAE5]"
              >
                Xóa lọc
              </button>
            )}
            <span className="ml-auto text-[13px] font-semibold tabular-nums text-slate-500">{num(filtered.length)} ngách</span>
            {tab === "failed" && filtered.length > 0 && (
              <button
                type="button"
                disabled={working}
                onClick={retryAllFailed}
                className="h-9 rounded-lg bg-[#2D8952] px-3 text-[13px] font-semibold text-white hover:bg-[#236E41] disabled:opacity-50"
              >
                Quét lại tất cả lỗi
              </button>
            )}
          </div>

          {selectedIds.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 border-t border-[#BFDBFE] bg-[#ECFDF5] px-4 py-2">
              <button
                type="button"
                onClick={() => setSelected(new Set())}
                aria-label="Bỏ chọn"
                title="Bỏ chọn"
                className="flex size-7 items-center justify-center rounded-md text-[#1E40AF] hover:bg-white"
              >
                <XIcon size={14} weight="bold" />
              </button>
              <span className="font-bold text-[#1E40AF]">Đã chọn {num(selectedIds.length)}</span>
              {!allFilteredSelected && filtered.length > selectedIds.length && (
                <button
                  type="button"
                  onClick={() => setSelected(new Set(filtered.map((i) => i.id)))}
                  className="text-[13px] font-semibold text-[#2D8952] underline-offset-2 hover:underline"
                >
                  Chọn cả {num(filtered.length)}
                </button>
              )}
              <span className="mx-1 h-5 w-px bg-[#BFDBFE]" aria-hidden />

              {/* Quét */}
              <button
                type="button"
                disabled={working || selectedVisible.length === 0}
                onClick={() => prioritize(selectedVisible, true)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2D8952] px-3 text-[13px] font-semibold text-white hover:bg-[#236E41] disabled:opacity-50"
              >
                <ArrowLineUpIcon size={14} weight="bold" />
                Đưa lên đầu
              </button>
              <button
                type="button"
                disabled={working || selectedVisible.length === 0}
                onClick={() => bulk(selectedVisible, "retry")}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#BFDBFE] bg-white px-3 text-[13px] font-semibold text-slate-800 hover:border-[#2D8952] hover:text-[#236E41] disabled:opacity-50"
              >
                <ArrowClockwiseIcon size={14} weight="bold" />
                Quét lại
              </button>
              <select
                aria-label="Đổi tần suất"
                value=""
                disabled={working}
                onChange={(e) => e.target.value && bulk(selectedIds, "frequency", e.target.value as WatchFrequency)}
                className="h-8 cursor-pointer rounded-lg border border-[#BFDBFE] bg-white px-2 text-[13px] font-semibold text-slate-800 hover:border-[#2D8952]"
              >
                <option value="">Đổi tần suất…</option>
                {FREQUENCIES.map((f) => (
                  <option key={f} value={f}>
                    {WATCH_FREQUENCY_LABEL[f]}
                  </option>
                ))}
              </select>

              <span className="mx-1 h-5 w-px bg-[#BFDBFE]" aria-hidden />

              {/* Ẩn / hiện: ẩn = mờ đi, không quét cho tới khi hiện lại (không xoá) */}
              {selectedVisible.length > 0 && (
                <button
                  type="button"
                  disabled={working}
                  onClick={() => bulk(selectedVisible, "pause")}
                  title="Ngách mờ đi và không được quét cho tới khi hiện lại. Không xoá dữ liệu."
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#BFDBFE] bg-white px-3 text-[13px] font-semibold text-slate-800 hover:border-[#2D8952] hover:text-[#236E41] disabled:opacity-50"
                >
                  <EyeSlashIcon size={14} weight="bold" />
                  Ẩn khỏi lượt quét
                  {selectedHidden.length > 0 && <span className="tabular-nums text-slate-500">({num(selectedVisible.length)})</span>}
                </button>
              )}
              {selectedHidden.length > 0 && (
                <button
                  type="button"
                  disabled={working}
                  onClick={() => bulk(selectedHidden, "resume")}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#BFDBFE] bg-white px-3 text-[13px] font-semibold text-slate-800 hover:border-[#2D8952] hover:text-[#236E41] disabled:opacity-50"
                >
                  <EyeIcon size={14} weight="bold" />
                  Hiện lại
                  {selectedVisible.length > 0 && <span className="tabular-nums text-slate-500">({num(selectedHidden.length)})</span>}
                </button>
              )}

              <button
                type="button"
                disabled={working}
                onClick={() => bulk(selectedIds, "remove")}
                className="ml-auto inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[13px] font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
              >
                <TrashIcon size={14} />
                Bỏ khỏi danh sách
              </button>
            </div>
          )}
        </div>

        <div className="max-lg:overflow-x-auto">
          <table className="w-full min-w-[860px] border-collapse text-left">
            <thead
              className={`${theadCls} lg:sticky lg:z-10`}
              style={{ top: headTop }}
            >
              <tr>
                <th className="w-11 py-3 pl-4 pr-1">
                  <input
                    type="checkbox"
                    aria-label="Chọn cả trang"
                    checked={pageAllSelected}
                    ref={(el) => {
                      if (el) el.indeterminate = pageSomeSelected && !pageAllSelected;
                    }}
                    onChange={togglePage}
                    className="size-4 cursor-pointer accent-white"
                  />
                </th>
                {SORT_COLUMNS.map((col) => {
                  const active = sort.key === col.key;
                  return (
                    <th
                      key={col.key}
                      aria-sort={active ? (sort.asc ? "ascending" : "descending") : "none"}
                      className={`px-3 py-3 ${col.className ?? ""}`}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setSort((cur) =>
                            cur.key === col.key
                              ? { key: col.key, asc: !cur.asc }
                              : { key: col.key, asc: col.key !== "lastRunAt" },
                          )
                        }
                        className="inline-flex items-center gap-1 whitespace-nowrap hover:text-[#D1FAE5]"
                      >
                        {col.label}
                        <span aria-hidden className={active ? "text-white" : "text-white/40"}>
                          {active ? (sort.asc ? "▲" : "▼") : "↕"}
                        </span>
                      </button>
                    </th>
                  );
                })}
                <th className="hidden px-3 py-3 xl:table-cell">Người thêm</th>
                <th className="w-32 px-3 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pageItems.map((item) => {
                const state = itemState(item, runningKeyword);
                const isSelected = selected.has(item.id);
                return (
                  <tr
                    key={item.id}
                    className={`${isSelected ? "bg-[#ECFDF5]" : "hover:bg-[#F8FAFC]"} ${item.active ? "" : "opacity-50 transition-opacity hover:opacity-90"}`}
                  >
                    <td className="py-2.5 pl-4 pr-1 align-top">
                      <input
                        type="checkbox"
                        aria-label={`Chọn ${item.keyword}`}
                        checked={isSelected}
                        onChange={() => toggle(item.id)}
                        className="mt-0.5 size-4 cursor-pointer accent-[#2D8952]"
                      />
                    </td>
                    <td className="max-w-[360px] px-3 py-2.5 align-top">
                      {item.lastRunId ? (
                        <button
                          type="button"
                          onClick={() => onOpenRun(item.lastRunId!)}
                          className={`text-left font-semibold hover:text-[#2D8952] hover:underline ${item.active ? "text-slate-900" : ""}`}
                        >
                          {item.keyword}
                        </button>
                      ) : (
                        <span className={`font-semibold ${item.active ? "text-slate-800" : ""}`}>{item.keyword}</span>
                      )}
                      {item.priorityAt && (
                        <button
                          type="button"
                          onClick={() => prioritize([item.id], false)}
                          title="Bỏ ưu tiên"
                          className="ml-2 inline-flex items-center gap-1 rounded-full bg-[#D1FAE5] px-2 py-0.5 align-middle text-[11px] font-bold text-[#236E41] hover:bg-[#BFDBFE]"
                        >
                          <ArrowLineUpIcon size={11} weight="bold" />
                          Ưu tiên
                        </button>
                      )}
                      {state === "failed" && item.lastError && (
                        <p className="truncate text-[12px]/[16px] text-rose-600" title={item.lastError}>
                          {item.lastError}
                        </p>
                      )}
                    </td>
                    <td className="hidden px-3 py-2.5 align-top text-[13px] text-slate-500 lg:table-cell">
                      {item.nicheGroup ?? "Tự thêm"}
                    </td>
                    <td className="px-3 py-2.5 align-top text-[13px]">{item.productType ?? "–"}</td>
                    <td className="px-3 py-2 align-top">
                      <select
                        aria-label={`Tần suất ${item.keyword}`}
                        value={item.frequency}
                        onChange={(e) => changeFrequency(item, e.target.value as WatchFrequency)}
                        className="h-8 rounded-md border border-transparent bg-transparent px-1.5 text-[13px] hover:border-slate-300 focus-visible:border-[#2D8952]"
                      >
                        {FREQUENCIES.map((f) => (
                          <option key={f} value={f}>
                            {WATCH_FREQUENCY_LABEL[f]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td
                      className="whitespace-nowrap px-3 py-2.5 align-top"
                      title={fullTime(item.lastRunAt)}
                    >
                      {item.lastRunAt ? (
                        <>
                          <span className={`font-semibold tabular-nums ${item.active ? "text-slate-900" : ""}`}>{clock(item.lastRunAt)}</span>
                          <span className="block text-[12px] text-slate-400">{ago(item.lastRunAt, now)}</span>
                        </>
                      ) : (
                        <span className="text-slate-400">–</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 align-top">
                      <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[12px] font-bold ${STATE[state].tone}`}>
                        {state === "paused" && <EyeSlashIcon size={12} weight="bold" />}
                        {STATE[state].label}
                      </span>
                    </td>
                    <td className="hidden max-w-40 truncate px-3 py-2.5 align-top text-[13px] text-slate-500 xl:table-cell" title={item.ownerNames.join(", ")}>
                      {item.ownerNames.join(", ") || "–"}
                    </td>
                    <td className="px-3 py-1.5 text-right align-top">
                      <div className="inline-flex">
                        <button
                          type="button"
                          disabled={busy || !item.active}
                          onClick={() => runNow(item)}
                          title="Quét ngay"
                          aria-label={`Quét ngay ${item.keyword}`}
                          className="rounded-md p-2 text-slate-500 hover:bg-[#D1FAE5] hover:text-[#236E41] disabled:opacity-30"
                        >
                          <PlayIcon size={16} weight="fill" />
                        </button>
                        <button
                          type="button"
                          disabled={working}
                          onClick={() => bulk([item.id], item.active ? "pause" : "resume")}
                          title={item.active ? "Ẩn khỏi lượt quét" : "Hiện lại"}
                          aria-label={`${item.active ? "Ẩn" : "Hiện lại"} ${item.keyword}`}
                          className={`rounded-md p-2 hover:bg-[#D1FAE5] hover:text-[#236E41] ${item.active ? "text-slate-500" : "text-[#2D8952]"}`}
                        >
                          {item.active ? <EyeSlashIcon size={16} weight="bold" /> : <EyeIcon size={16} weight="bold" />}
                        </button>
                        <button
                          type="button"
                          disabled={working}
                          onClick={() => bulk([item.id], "remove")}
                          title="Bỏ khỏi danh sách"
                          aria-label={`Bỏ ${item.keyword}`}
                          className="rounded-md p-2 text-slate-500 hover:bg-rose-50 hover:text-rose-700"
                        >
                          <TrashIcon size={16} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {pageItems.length === 0 && (
                <tr>
                  <td colSpan={SORT_COLUMNS.length + 3} className="px-4 py-10 text-center text-slate-500">
                    {items === null ? "Đang tải…" : "Không có ngách nào."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-200 px-4 py-2.5 text-[13px] font-semibold text-slate-600">
          <label className="flex items-center gap-2">
            Mỗi trang
            <select
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value))}
              className="h-8 rounded-md border border-slate-300 bg-white px-1.5"
            >
              {PAGE_SIZES.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <span className="tabular-nums">
            {filtered.length ? `${num(page * pageSize + 1)}–${num(Math.min(filtered.length, (page + 1) * pageSize))}` : 0} / {num(filtered.length)}
          </span>
          <div className="flex gap-1">
            <button
              type="button"
              disabled={page === 0}
              onClick={() => goPage(page - 1)}
              className="h-8 rounded-md px-3 ring-1 ring-slate-200 hover:bg-slate-50 disabled:opacity-40"
            >
              Trước
            </button>
            <button
              type="button"
              disabled={page + 1 >= pageCount}
              onClick={() => goPage(page + 1)}
              className="h-8 rounded-md px-3 ring-1 ring-slate-200 hover:bg-slate-50 disabled:opacity-40"
            >
              Sau
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
