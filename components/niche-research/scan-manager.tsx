"use client";

// Trang "Quản lý quét" (mục con của Nghiên cứu ngách): trạng thái máy quét · thêm ngách (một / nhiều / cả từ điển) ·
// bảng ngách theo dõi có lọc, sắp xếp, chọn nhiều để quét lại / tạm dừng / bật lại / đổi tần suất / bỏ.
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowClockwiseIcon,
  MagnifyingGlassIcon,
  PauseIcon,
  PlayIcon,
  TrashIcon,
  XIcon,
} from "@phosphor-icons/react";
import { ProductTypeInput } from "./product-type-input";
import { SeedPanel } from "./market-overview";
import {
  WATCH_FREQUENCY_LABEL,
  buildWatchKeyword,
  normalizeWatchKeyword,
  type TaxonomyEntry,
  type WatchFrequency,
  type WatchItem,
} from "@/lib/niche-research/watch";
import type { ScanStatus } from "@/lib/niche-research/watch-store";

const TZ = "Asia/Ho_Chi_Minh";
/** Máy quét không báo quá 15 phút → coi là mất liên lạc. */
const STALE_MS = 15 * 60_000;
const PAGE_SIZES = [50, 100, 200] as const;
const FREQUENCIES = Object.keys(WATCH_FREQUENCY_LABEL) as WatchFrequency[];

// ---------- Trạng thái từng ngách ----------
type ItemState = "running" | "failed" | "paused" | "never" | "requeued" | "done";
const STATE: Record<ItemState, { label: string; tone: string; order: number }> = {
  running: { label: "Đang quét", tone: "bg-[#DBEAFE] text-[#1D4ED8]", order: 0 },
  failed: { label: "Lỗi", tone: "bg-rose-50 text-rose-700", order: 1 },
  requeued: { label: "Chờ quét lại", tone: "bg-amber-50 text-amber-800", order: 2 },
  never: { label: "Chưa quét", tone: "bg-amber-50 text-amber-800", order: 3 },
  done: { label: "Đã quét", tone: "bg-emerald-50 text-emerald-700", order: 4 },
  paused: { label: "Tạm dừng", tone: "bg-slate-100 text-slate-600", order: 5 },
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
  paused: "Tạm dừng",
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

// ---------- Định dạng ----------
const num = (n: number) => n.toLocaleString("en-US");
const usd = (n: number) => `$${n < 10 ? n.toFixed(2) : Math.round(n).toLocaleString("en-US")}`;
const dayKey = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: TZ });

/** Hôm nay → "14:32", ngày khác → "02/12 14:32" (giờ VN). */
function clock(iso: string | null) {
  if (!iso) return "–";
  const d = new Date(iso);
  const hm = d.toLocaleTimeString("vi-VN", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
  if (dayKey(d) === dayKey(new Date())) return hm;
  return `${d.toLocaleDateString("vi-VN", { timeZone: TZ, day: "2-digit", month: "2-digit" })} ${hm}`;
}

function ago(iso: string | null, now: number) {
  if (!iso) return "";
  const minutes = Math.round((now - new Date(iso).getTime()) / 60_000);
  if (minutes < 60) return `${Math.max(1, minutes)} phút trước`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} giờ trước` : `${Math.round(hours / 24)} ngày trước`;
}

function elapsed(fromIso: string | null, now: number) {
  if (!fromIso) return "";
  const minutes = Math.max(0, Math.round((now - new Date(fromIso).getTime()) / 60_000));
  return minutes < 60 ? `${minutes} phút` : `${Math.floor(minutes / 60)} giờ ${minutes % 60} phút`;
}

// ---------- Gọi API ----------
async function json<T>(res: Response, fallback: string): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error || fallback);
  return body as T;
}

const post = (body: unknown) =>
  fetch("/api/niche-research/watch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

// ---------- Ô nhỏ ----------
function Meter({ value, max }: { value: number; max: number }) {
  const pct = max ? Math.min(100, (100 * value) / max) : 0;
  return (
    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#DBEAFE]" aria-hidden="true">
      <div className="h-full rounded-full bg-[#2563EB]" style={{ width: `${value ? Math.max(pct, 1) : 0}%` }} />
    </div>
  );
}

function Tile({ label, children, title }: { label: string; children: React.ReactNode; title?: string }) {
  return (
    <div className="min-w-0 px-4 py-3" title={title}>
      <p className="text-[13px]/[18px] font-semibold text-slate-600">{label}</p>
      {children}
    </div>
  );
}

const inputCls =
  "h-10 rounded-lg border border-slate-300 bg-white px-3 text-[14px] text-slate-900 focus-visible:border-[#2563EB] focus-visible:outline-2 focus-visible:outline-[#2563EB]/30";
const selectCls =
  "h-9 rounded-lg border border-slate-300 bg-white px-2 text-[14px] text-slate-800 focus-visible:outline-2 focus-visible:outline-[#2563EB]/40";

type SortKey = "keyword" | "group" | "productType" | "frequency" | "lastRunAt" | "state";
const SORT_COLUMNS: Array<{ key: SortKey; label: string; className?: string }> = [
  { key: "keyword", label: "Ngách" },
  { key: "group", label: "Nhóm", className: "hidden lg:table-cell" },
  { key: "productType", label: "Phôi" },
  { key: "frequency", label: "Tần suất" },
  { key: "lastRunAt", label: "Quét gần nhất" },
  { key: "state", label: "Trạng thái" },
];

export function ScanManager({ onOpenRun }: { onOpenRun: (runId: string) => void }) {
  const [status, setStatus] = useState<ScanStatus | null>(null);
  const [items, setItems] = useState<WatchItem[] | null>(null);
  const [taxonomy, setTaxonomy] = useState<TaxonomyEntry[]>([]);
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const reload = () => setReloadKey((k) => k + 1);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const ok = (text: string) => setNotice({ tone: "ok", text });
  const fail = (e: unknown) => setNotice({ tone: "error", text: e instanceof Error ? e.message : String(e) });

  // Thêm ngách
  const [addMode, setAddMode] = useState<"one" | "many" | "seed">("one");
  const [text, setText] = useState("");
  const [bulkText, setBulkText] = useState("");
  const [productType, setProductType] = useState("ornament");
  const [frequency, setFrequency] = useState<WatchFrequency>("once");
  const [saving, setSaving] = useState(false);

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
        json<ScanStatus>(r, "Không tải được trạng thái máy quét."),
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

  // Tự cập nhật mỗi 30 giây khi tab đang hiện
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") setReloadKey((k) => k + 1);
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    fetch("/api/niche-research/watch?taxonomy=1", { cache: "no-store" })
      .then((r) => json<{ taxonomy: TaxonomyEntry[] }>(r, ""))
      .then((b) => setTaxonomy(b.taxonomy))
      .catch(() => {});
  }, []);

  const list = useMemo(() => items ?? [], [items]);
  const now = loadedAt ?? 0;
  const runningKeyword = status?.running?.keyword ?? null;
  const busy = Boolean(status?.running);

  // ---------- Thêm ----------
  const suggestions = useMemo(() => {
    const q = text.trim().toLowerCase();
    if (q.length < 2) return [];
    const seen = new Set<string>();
    return taxonomy
      .filter((t) => t.niche.toLowerCase().includes(q))
      .filter((t) => !seen.has(t.niche.toLowerCase()) && seen.add(t.niche.toLowerCase()))
      .slice(0, 8);
  }, [taxonomy, text]);
  const keyword = text.trim() ? buildWatchKeyword(text, productType) : "";
  const existing = list.find((i) => i.keyword === keyword);
  const bulkKeywords = useMemo(
    () =>
      Array.from(
        new Set(
          bulkText
            .split(/[\n,]/)
            .map((k) => normalizeWatchKeyword(k))
            .filter((k) => k.length >= 3),
        ),
      ),
    [bulkText],
  );

  async function refreshItems() {
    const body = await json<{ items: WatchItem[] }>(
      await fetch("/api/niche-research/watch", { cache: "no-store" }),
      "Không tải được danh sách ngách.",
    );
    setItems(body.items);
    return body.items;
  }

  async function addOne(runNow: boolean, niche?: TaxonomyEntry) {
    const value = niche ? niche.niche : text;
    if (!value.trim()) return;
    const kw = buildWatchKeyword(value, productType);
    setSaving(true);
    setNotice(null);
    try {
      const taxo =
        niche ?? taxonomy.find((t) => normalizeWatchKeyword(t.niche) === normalizeWatchKeyword(value));
      await json(
        await post(
          taxo
            ? { items: [{ niche: taxo.niche, group: taxo.group, productType }], frequency }
            : { keywords: [kw], frequency },
        ),
        "Không thêm được.",
      );
      const fresh = await refreshItems();
      setText("");
      const item = fresh.find((i) => i.keyword === kw);
      if (runNow && item) {
        const { runId } = await json<{ runId: string }>(await post({ runNow: item.id }), "Không quét được.");
        onOpenRun(runId);
        return;
      }
      ok(`Đã thêm "${kw}".`);
      reload();
    } catch (e) {
      fail(e);
    } finally {
      setSaving(false);
    }
  }

  async function addMany() {
    if (bulkKeywords.length === 0) return;
    setSaving(true);
    setNotice(null);
    try {
      let added = 0;
      for (let i = 0; i < bulkKeywords.length; i += 200) {
        const body = await json<{ added: number }>(
          await post({ keywords: bulkKeywords.slice(i, i + 200), frequency }),
          "Không thêm được.",
        );
        added += body.added;
      }
      setBulkText("");
      ok(`Đã thêm ${num(added)} keyword.`);
      reload();
    } catch (e) {
      fail(e);
    } finally {
      setSaving(false);
    }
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
        pause: "Đã tạm dừng",
        resume: "Đã bật lại",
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
          (!typeFilter || i.productType === typeFilter) &&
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

  // ---------- Máy quét ----------
  const scannerStale = status?.scanner && loadedAt ? loadedAt - Date.parse(status.scanner.at) > STALE_MS : false;
  const machine = !status
    ? null
    : scannerStale
      ? { label: "Mất liên lạc", dot: "bg-rose-500", tone: "bg-rose-50 text-rose-700 ring-rose-200" }
      : status.running
        ? { label: "Đang quét", dot: "bg-emerald-500 animate-pulse", tone: "bg-emerald-50 text-emerald-800 ring-emerald-200" }
        : { label: "Đang nghỉ", dot: "bg-slate-400", tone: "bg-slate-100 text-slate-700 ring-slate-200" };
  const eta = (() => {
    if (!status || !loadedAt || !status.neverRun || !status.dailyLimit) return null;
    const leftToday = Math.max(0, status.dailyLimit - status.todayDone);
    if (status.neverRun <= leftToday) return "xong hôm nay";
    const days = Math.ceil((status.neverRun - leftToday) / status.dailyLimit);
    const done = new Date(loadedAt + days * 86_400_000);
    return `xong ~${done.toLocaleDateString("vi-VN", { timeZone: TZ, day: "2-digit", month: "2-digit" })}`;
  })();

  return (
    <div className="mx-auto w-full min-w-0 max-w-[1680px] space-y-4 pb-8 text-[14px]/[20px] text-slate-800">
      {/* Tiêu đề + trạng thái máy */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 py-2.5 sm:py-3">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <h1 className="text-[22px]/[28px] font-bold tracking-tight text-slate-950 sm:text-[27px]/[34px]">Quản lý quét</h1>
          {machine && (
            <span
              className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-[13px] font-bold ring-1 ${machine.tone}`}
              title={status?.scanner?.note}
            >
              <span className={`size-2 rounded-full ${machine.dot}`} />
              {machine.label}
              {status?.scanner && (
                <span className="font-semibold opacity-80">
                  · {status.scanner.host} · {clock(status.scanner.at)}
                </span>
              )}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 text-[13px] text-slate-500">
          <span className="tabular-nums" title="Tự cập nhật mỗi 30 giây">
            Cập nhật {loadedAt ? clock(new Date(loadedAt).toISOString()) : "–"}
          </span>
          <button
            type="button"
            onClick={reload}
            aria-label="Tải lại"
            title="Tải lại"
            className="flex size-9 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900"
          >
            <ArrowClockwiseIcon size={17} />
          </button>
        </div>
      </header>

      {/* Số liệu máy quét */}
      {status && (
        <section
          aria-label="Tình trạng quét"
          className="grid grid-cols-2 divide-slate-100 rounded-lg border border-slate-200 bg-white sm:grid-cols-3 xl:grid-cols-6 xl:divide-x"
        >
          <Tile label="Hôm nay">
            <p className="mt-0.5 text-[22px]/[28px] font-bold tabular-nums text-slate-950">
              {num(status.todayDone)}
              <span className="text-[15px] font-semibold text-slate-400"> / {num(status.dailyLimit)}</span>
            </p>
            <Meter value={status.todayDone} max={status.dailyLimit} />
          </Tile>
          <Tile label="Có dữ liệu">
            <p className="mt-0.5 text-[22px]/[28px] font-bold tabular-nums text-slate-950">
              {num(status.crawled)}
              <span className="text-[15px] font-semibold text-slate-400"> / {num(status.active)}</span>
            </p>
            <Meter value={status.crawled} max={status.active} />
            {eta && <p className="mt-1 text-[12px] font-semibold text-[#1D4ED8]">{eta}</p>}
          </Tile>
          <Tile label="Đang quét" title={status.running?.progress}>
            {status.running ? (
              <>
                <p className="mt-0.5 truncate text-[16px]/[28px] font-bold text-slate-950">{status.running.keyword}</p>
                <p className="text-[12px] text-slate-500">
                  {clock(status.running.startedAt)} · {elapsed(status.running.startedAt, now)}
                </p>
              </>
            ) : (
              <p className="mt-0.5 text-[16px]/[28px] font-semibold text-slate-400">–</p>
            )}
          </Tile>
          <Tile label="Xong gần nhất">
            <p className="mt-0.5 text-[22px]/[28px] font-bold tabular-nums text-slate-950">{clock(status.lastFinishedAt)}</p>
            <p className="text-[12px] text-slate-500">{ago(status.lastFinishedAt, now)}</p>
          </Tile>
          <Tile label="Lỗi">
            <p className={`mt-0.5 text-[22px]/[28px] font-bold tabular-nums ${status.failed ? "text-rose-600" : "text-slate-950"}`}>
              {num(status.failed)}
            </p>
            {status.failed > 0 && (
              <div className="mt-1 flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setTab("failed")}
                  className="rounded-md px-2 py-0.5 text-[12px] font-bold text-rose-700 ring-1 ring-rose-200 hover:bg-rose-50"
                >
                  Xem
                </button>
                <button
                  type="button"
                  disabled={working}
                  onClick={retryAllFailed}
                  className="rounded-md px-2 py-0.5 text-[12px] font-bold text-[#1D4ED8] ring-1 ring-[#BFDBFE] hover:bg-[#DBEAFE] disabled:opacity-50"
                >
                  Quét lại hết
                </button>
              </div>
            )}
          </Tile>
          <Tile
            label="Chi phí AI"
            title="Ước tính theo bảng giá Gemini từ số token mỗi lượt quét. Codex trên máy quét không tính tiền."
          >
            {status.aiCost?.runs ? (
              <>
                <p className="mt-0.5 text-[22px]/[28px] font-bold tabular-nums text-slate-950">{usd(status.aiCost.totalUsd)}</p>
                <p className="text-[12px] text-slate-500">
                  hôm nay {usd(status.aiCost.todayUsd)} · ~{usd(status.aiCost.avgUsd)}/ngách
                </p>
              </>
            ) : (
              <p className="mt-0.5 text-[16px]/[28px] font-semibold text-slate-400">–</p>
            )}
          </Tile>
        </section>
      )}

      {notice && (
        <div
          role={notice.tone === "error" ? "alert" : "status"}
          className={`flex items-center justify-between gap-3 rounded-lg px-4 py-2.5 font-semibold ${
            notice.tone === "error" ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-800"
          }`}
        >
          {notice.text}
          <button type="button" onClick={() => setNotice(null)} aria-label="Đóng" className="rounded p-1 hover:bg-black/5">
            <XIcon size={14} weight="bold" />
          </button>
        </div>
      )}

      {/* Thêm ngách */}
      <section aria-label="Thêm ngách" className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 px-4 py-2.5">
          <h2 className="text-[15px] font-bold text-slate-900">Thêm ngách</h2>
          <div className="flex rounded-lg bg-[#F1F5F9] p-0.5 text-[13px] font-semibold" role="tablist">
            {(
              [
                ["one", "Một ngách"],
                ["many", "Nhiều keyword"],
                ["seed", "Nạp từ điển"],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                role="tab"
                aria-selected={addMode === mode}
                onClick={() => setAddMode(mode)}
                className={`rounded-md px-3 py-1.5 ${addMode === mode ? "bg-white text-[#1D4ED8] shadow-xs" : "text-slate-500 hover:text-slate-800"}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {addMode === "seed" ? (
          <SeedPanel onDone={reload} />
        ) : (
          <div className="flex flex-wrap items-end gap-3 px-4 py-3">
            {addMode === "one" ? (
              <label className="relative flex min-w-64 flex-1 flex-col gap-1">
                <span className="text-[13px] font-semibold text-slate-700">Ngách hoặc keyword</span>
                <input
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && !saving && keyword && addOne(false)}
                  placeholder="fishing, nurse, pug…"
                  className={`${inputCls} w-full`}
                />
                {suggestions.length > 0 && (
                  <ul className="absolute left-0 right-0 top-full z-20 mt-1 max-h-64 overflow-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
                    {suggestions.map((s) => (
                      <li key={`${s.group}|${s.niche}`}>
                        <button
                          type="button"
                          onClick={() => addOne(false, s)}
                          className="flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left hover:bg-[#EFF6FF]"
                        >
                          <span className="font-semibold">{buildWatchKeyword(s.niche, productType)}</span>
                          <span className="text-[12px] text-slate-400">{s.group}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </label>
            ) : (
              <label className="flex min-w-64 flex-1 flex-col gap-1">
                <span className="text-[13px] font-semibold text-slate-700">Mỗi dòng một keyword</span>
                <textarea
                  value={bulkText}
                  onChange={(e) => setBulkText(e.target.value)}
                  rows={4}
                  placeholder={"fishing ornament\nnurse mug\npug christmas ornament"}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-[14px] focus-visible:border-[#2563EB] focus-visible:outline-2 focus-visible:outline-[#2563EB]/30"
                />
              </label>
            )}
            {addMode === "one" && (
              <label className="flex flex-col gap-1">
                <span className="text-[13px] font-semibold text-slate-700">Phôi</span>
                <ProductTypeInput value={productType} onChange={setProductType} className={`${inputCls} w-44`} />
              </label>
            )}
            <label className="flex flex-col gap-1">
              <span className="text-[13px] font-semibold text-slate-700">Tần suất</span>
              <select
                value={frequency}
                onChange={(e) => setFrequency(e.target.value as WatchFrequency)}
                className={`${inputCls} w-36 px-2`}
              >
                {FREQUENCIES.map((f) => (
                  <option key={f} value={f}>
                    {WATCH_FREQUENCY_LABEL[f]}
                  </option>
                ))}
              </select>
            </label>
            {addMode === "one" ? (
              <>
                <button
                  type="button"
                  disabled={!keyword || saving}
                  onClick={() => addOne(false)}
                  className="h-10 rounded-lg border border-slate-300 bg-white px-4 font-semibold hover:bg-slate-50 disabled:opacity-40"
                >
                  Thêm
                </button>
                <button
                  type="button"
                  disabled={!keyword || saving || busy}
                  onClick={() => addOne(true)}
                  title={busy ? "Đang có ngách khác chạy" : undefined}
                  className="h-10 rounded-lg bg-[#2563EB] px-4 font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-40"
                >
                  Thêm & quét ngay
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={bulkKeywords.length === 0 || saving}
                onClick={addMany}
                className="h-10 rounded-lg bg-[#2563EB] px-4 font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-40"
              >
                {saving ? "Đang thêm…" : `Thêm ${num(bulkKeywords.length)} keyword`}
              </button>
            )}
            {addMode === "one" && keyword && (
              <p className="basis-full text-[13px] text-slate-500">
                → <b className="text-slate-800">{keyword}</b>
                {existing && <span className="text-amber-700"> · đã có</span>}
              </p>
            )}
          </div>
        )}
      </section>

      {/* Danh sách ngách */}
      <section aria-label="Danh sách ngách" className="overflow-clip rounded-lg border border-slate-200 bg-white">
        <div ref={toolbarRef} className="sticky -top-3 z-20 border-b border-slate-200 bg-white sm:-top-4 md:-top-6">
          <div className="flex flex-wrap items-center gap-2 px-4 py-2.5">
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
                          ? "bg-[#DBEAFE] text-[#1D4ED8]"
                          : "bg-white/70 text-slate-500"
                    }`}
                  >
                    {num(tabCounts[t])}
                  </span>
                </button>
              ))}
            </div>
            <label className="relative">
              <span className="sr-only">Tìm ngách</span>
              <MagnifyingGlassIcon size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Tìm ngách"
                className="h-9 w-48 rounded-lg border border-slate-300 pl-8 pr-2 text-[14px] focus-visible:outline-2 focus-visible:outline-[#2563EB]/40"
              />
            </label>
            <select
              aria-label="Nhóm"
              value={groupFilter}
              onChange={(e) => setGroupFilter(e.target.value)}
              className={`${selectCls} max-w-48 ${groupFilter ? "border-[#2563EB] bg-[#EFF6FF]" : ""}`}
            >
              <option value="">Mọi nhóm</option>
              {groups.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
            <select
              aria-label="Phôi"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className={`${selectCls} ${typeFilter ? "border-[#2563EB] bg-[#EFF6FF]" : ""}`}
            >
              <option value="">Mọi phôi</option>
              {productTypes.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <select
              aria-label="Tần suất"
              value={freqFilter}
              onChange={(e) => setFreqFilter(e.target.value)}
              className={`${selectCls} ${freqFilter ? "border-[#2563EB] bg-[#EFF6FF]" : ""}`}
            >
              <option value="">Mọi tần suất</option>
              {FREQUENCIES.map((f) => (
                <option key={f} value={f}>
                  {WATCH_FREQUENCY_LABEL[f]}
                </option>
              ))}
            </select>
            {filtersActive && (
              <button
                type="button"
                onClick={clearFilters}
                className="h-9 rounded-lg px-2.5 text-[13px] font-semibold text-[#2563EB] hover:bg-[#DBEAFE]"
              >
                Xóa lọc
              </button>
            )}
            <span className="ml-auto text-[13px] font-semibold tabular-nums text-slate-500">{num(filtered.length)} ngách</span>
          </div>

          {selectedIds.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 border-t border-[#BFDBFE] bg-[#EFF6FF] px-4 py-2">
              <span className="font-bold text-[#1E40AF]">Đã chọn {num(selectedIds.length)}</span>
              {!allFilteredSelected && filtered.length > selectedIds.length && (
                <button
                  type="button"
                  onClick={() => setSelected(new Set(filtered.map((i) => i.id)))}
                  className="text-[13px] font-semibold text-[#2563EB] underline-offset-2 hover:underline"
                >
                  Chọn cả {num(filtered.length)}
                </button>
              )}
              <span className="mx-1 h-5 w-px bg-[#BFDBFE]" aria-hidden />
              {(
                [
                  ["retry", "Quét lại", ArrowClockwiseIcon],
                  ["pause", "Tạm dừng", PauseIcon],
                  ["resume", "Bật lại", PlayIcon],
                ] as const
              ).map(([action, label, Icon]) => (
                <button
                  key={action}
                  type="button"
                  disabled={working}
                  onClick={() => bulk(selectedIds, action)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#BFDBFE] bg-white px-3 text-[13px] font-semibold text-slate-800 hover:border-[#2563EB] hover:text-[#1D4ED8] disabled:opacity-50"
                >
                  <Icon size={14} weight={action === "retry" ? "bold" : "fill"} />
                  {label}
                </button>
              ))}
              <select
                aria-label="Đổi tần suất"
                value=""
                disabled={working}
                onChange={(e) => e.target.value && bulk(selectedIds, "frequency", e.target.value as WatchFrequency)}
                className="h-8 rounded-lg border border-[#BFDBFE] bg-white px-2 text-[13px] font-semibold text-slate-800"
              >
                <option value="">Đổi tần suất…</option>
                {FREQUENCIES.map((f) => (
                  <option key={f} value={f}>
                    {WATCH_FREQUENCY_LABEL[f]}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={working}
                onClick={() => bulk(selectedIds, "remove")}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 text-[13px] font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
              >
                <TrashIcon size={14} />
                Bỏ khỏi danh sách
              </button>
              <button
                type="button"
                onClick={() => setSelected(new Set())}
                className="ml-auto h-8 rounded-lg px-2.5 text-[13px] font-semibold text-slate-600 hover:bg-white"
              >
                Bỏ chọn
              </button>
            </div>
          )}
        </div>

        <div className="max-lg:overflow-x-auto">
          <table className="w-full min-w-[860px] border-collapse text-left">
            <thead
              className="bg-[#2563EB] text-[13px]/[18px] font-semibold text-white lg:sticky lg:z-10"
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
                        className="inline-flex items-center gap-1 whitespace-nowrap hover:text-[#DBEAFE]"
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
                    className={`${isSelected ? "bg-[#EFF6FF]" : "hover:bg-[#F8FAFC]"} ${item.active ? "" : "text-slate-400"}`}
                  >
                    <td className="py-2.5 pl-4 pr-1 align-top">
                      <input
                        type="checkbox"
                        aria-label={`Chọn ${item.keyword}`}
                        checked={isSelected}
                        onChange={() => toggle(item.id)}
                        className="mt-0.5 size-4 cursor-pointer accent-[#2563EB]"
                      />
                    </td>
                    <td className="max-w-[360px] px-3 py-2.5 align-top">
                      {item.lastRunId ? (
                        <button
                          type="button"
                          onClick={() => onOpenRun(item.lastRunId!)}
                          className={`text-left font-semibold hover:text-[#2563EB] hover:underline ${item.active ? "text-slate-900" : ""}`}
                        >
                          {item.keyword}
                        </button>
                      ) : (
                        <span className={`font-semibold ${item.active ? "text-slate-800" : ""}`}>{item.keyword}</span>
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
                        className="h-8 rounded-md border border-transparent bg-transparent px-1.5 text-[13px] hover:border-slate-300 focus-visible:border-[#2563EB]"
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
                      title={item.lastRunAt ? new Date(item.lastRunAt).toLocaleString("vi-VN", { timeZone: TZ }) : undefined}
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
                      <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-[12px] font-bold ${STATE[state].tone}`}>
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
                          className="rounded-md p-2 text-slate-500 hover:bg-[#DBEAFE] hover:text-[#1D4ED8] disabled:opacity-30"
                        >
                          <PlayIcon size={16} weight="fill" />
                        </button>
                        <button
                          type="button"
                          disabled={working}
                          onClick={() => bulk([item.id], item.active ? "pause" : "resume")}
                          title={item.active ? "Tạm dừng" : "Bật lại"}
                          aria-label={`${item.active ? "Tạm dừng" : "Bật lại"} ${item.keyword}`}
                          className="rounded-md p-2 text-slate-500 hover:bg-amber-50 hover:text-amber-700"
                        >
                          {item.active ? <PauseIcon size={16} weight="fill" /> : <ArrowClockwiseIcon size={16} weight="bold" />}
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
