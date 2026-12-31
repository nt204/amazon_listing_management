"use client";

// Trang "Yêu cầu quét" — chỉ yêu cầu của tài khoản đang đăng nhập (xem chung thì vào Khám phá ngách / Quản lý quét).
// Nút "Thêm yêu cầu quét" (góc phải) mở hộp nhập một cụm từ hoặc cả danh sách → máy quét crawl, kết quả lưu như mọi
// lượt quét. Danh sách: phần "Đang chờ & đang quét" (sửa cụm, xếp lại thứ tự, huỷ khi chưa bắt đầu) rồi các yêu cầu đã
// quét gom theo ngày gửi. Báo: toast khi một cụm vừa xong, số ở menu, Lark khi cả lần gửi xong (scan-requests.ts).
import { Fragment, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowClockwiseIcon,
  ArrowDownIcon,
  ArrowLineUpIcon,
  ArrowUpIcon,
  BellIcon,
  CheckCircleIcon,
  CheckIcon,
  ClockIcon,
  CpuIcon,
  EyeIcon,
  FunnelIcon,
  GearIcon,
  HourglassMediumIcon,
  PaperPlaneTiltIcon,
  PencilSimpleIcon,
  PlusIcon,
  ProhibitIcon,
  PushPinIcon,
  SpinnerGapIcon,
  WarningCircleIcon,
  XIcon,
} from "@phosphor-icons/react";
import { fbmKeyword } from "@/lib/niche-research/fbm-keyword";
import { latestPerKeyword, periodStart, statsByPerson, type RequestPeriod, type RequestPersonStat } from "@/lib/niche-research/request-people";
import { knownParam, mergeParts, type HeldParts, type RequestPartsPayload } from "@/lib/niche-research/request-parts";
import type { LiveScanRun, ScanQueueInfo, ScanRequestView } from "@/lib/niche-research/scan-requests";
import type { TaxonomyEntry, WatchItem } from "@/lib/niche-research/watch";
import { AddNichePanel } from "./add-niche-panel";
import { OtherQueueList, QueueKindTabs, type QueueKind } from "./other-queue-list";
import { loadTaxonomyOnce } from "./scan-manager";
import { useNichePref } from "./use-niche-pref";
import { PICK_ALL, PICK_MINE, PICK_TABLE, PersonPicker } from "./person-picker";
import { elapsed, NicheChristmasShell, NoticeBar, PageHeader, SearchBox, TZ, clock, json, num, pageCls, sendJson, theadCls, type Notice } from "./scan-ui";

const STEPS = ["Search Amazon", "SellerSprite", "AI phân loại", "Keyword rank"];
const MAX_KEYWORDS = 1000;
const DEFAULT_PAGE_SIZE = 50;
const FAST_MS = 5_000;
const SLOW_MS = 30_000;
const API = "/api/niche-research/scan-requests";

type Payload = { requests: ScanRequestView[]; queue: ScanQueueInfo; unseen: number; liveRuns?: LiveScanRun[]; lark?: { linked: boolean; enabled: boolean } };
type Filter = "all" | "done" | "failed";
type RangeKey = "podSales" | "asinCount" | "avgReviews" | "newWinners" | "medianPrice";
type Ranges = Partial<Record<RangeKey, { min: string; max: string }>>;
type SortKey = "date" | "keyword" | RangeKey;

const RANGE_FIELDS: ReadonlyArray<{ key: RangeKey; label: string; prefix?: string }> = [
  { key: "podSales", label: "Bán/tháng" },
  { key: "asinCount", label: "ASIN" },
  { key: "avgReviews", label: "Review TB" },
  { key: "newWinners", label: "Mới nổi" },
  { key: "medianPrice", label: "Giá phổ biến", prefix: "$" },
];

function metricValue(r: ScanRequestView, key: RangeKey): number | null {
  const s = r.summary;
  if (!s) return key === "asinCount" ? r.asinCount : null;
  if (key === "podSales") return s.podSales;
  if (key === "asinCount") return s.asinCount;
  if (key === "avgReviews") return s.avgReviews ?? s.top10MedianReviews ?? null;
  if (key === "newWinners") return s.newWinners;
  return s.medianPrice ?? null;
}

function matchesRanges(r: ScanRequestView, ranges: Ranges): boolean {
  for (const { key } of RANGE_FIELDS) {
    const range = ranges[key];
    const min = range?.min.trim() ? Number(range.min) : null;
    const max = range?.max.trim() ? Number(range.max) : null;
    if (min == null && max == null) continue;
    const v = metricValue(r, key);
    if (v == null) return false;
    if (min != null && Number.isFinite(min) && v < min) return false;
    if (max != null && Number.isFinite(max) && v > max) return false;
  }
  return true;
}

/** Cùng cách tách với API: mỗi dòng / dấu phẩy / chấm phẩy một cụm, chữ thường, bỏ trùng. */
function parseKeywords(text: string, fbm = false) {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of text.split(/[\n,;]/)) {
    const typed = part.toLowerCase().replace(/\s+/g, " ").trim();
    if (typed.length < 3) continue;
    const k = fbm ? fbmKeyword(typed) : typed;
    if (k.length < 3 || k.length > 120 || seen.has(k)) continue;
    seen.add(k);
    out.push(k);
  }
  return out;
}

const shortEta = (minutes: number | null) =>
  minutes == null ? "" : minutes < 60 ? `${minutes}p` : `${Math.floor(minutes / 60)}g${minutes % 60 ? `${minutes % 60}p` : ""}`;

const isOpen = (r: ScanRequestView) => r.stage === "waiting" || r.stage === "running" || r.stage === "crawled";
const iconBtn =
  "flex size-8 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-[#D1FAE5] hover:text-[#236E41] disabled:pointer-events-none disabled:opacity-30";

export function ScanRequestsPage({
  active = true,
  onOpenRun,
  onUnseenChange,
}: {
  /** Chỉ poll nền khi tab Ngách của tôi đang hiển thị. */
  active?: boolean;
  onOpenRun: (runId: string) => void;
  /** Báo số yêu cầu xong mà chưa xem cho menu bên trái. */
  onUnseenChange?: (n: number) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [tick, setTick] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [filter, setFilter] = useState<Filter>("all");
  const [fulfillment, setFulfillment] = useState<"" | "fba" | "fbm">("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [ranges, setRanges] = useState<Ranges>({});
  const [sortKey, setSortKey] = useState<SortKey>("date");
  const [asc, setAsc] = useState(false);
  // Của tôi / Mọi người (yêu cầu quét của cả team 30 ngày, kèm tên người gửi)
  const [who, setWho] = useState<"mine" | "all">("mine");
  // Chỉ khi xem Mọi người: danh sách ngách / bảng thống kê theo người; personId = chỉ xem ngách của một người
  const [byPerson, setByPerson] = useState(false);
  const [personId, setPersonId] = useState("");
  const [period, setPeriod] = useState<RequestPeriod>("30d");
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const sectionRef = useRef<HTMLElement>(null);
  // Dòng "mới" của lần mở trang này: giữ chấm xanh tới khi rời trang dù đã báo server là đã xem
  const [freshIds, setFreshIds] = useState<Set<string>>(() => new Set());
  // Các phần danh sách đang giữ: server chỉ gửi lại phần đã đổi
  const held = useRef<HeldParts>({});
  const lastStage = useRef<Map<string, ScanRequestView["stage"]> | null>(null);
  const unseenRef = useRef(onUnseenChange);
  useEffect(() => {
    unseenRef.current = onUnseenChange;
  }, [onUnseenChange]);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = (ms: number) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (!cancelled && document.visibilityState !== "hidden") void load();
      }, ms);
    };
    const load = async () => {
      if (cancelled || document.visibilityState === "hidden") return;
      try {
        // Giữ đúng bản đã khai với server: lượt tải khác có thể đổi held.current trong lúc chờ
        const base = held.current;
        const { parts, ...rest } = await json<Omit<Payload, "requests"> & { parts: RequestPartsPayload }>(
          await fetch(`${API}?mine=1&others=1&known=${encodeURIComponent(knownParam(base))}`, { cache: "no-store" }),
          "Không tải được yêu cầu quét.",
        );
        if (cancelled) return;
        const merged = mergeParts(base, parts);
        held.current = merged.held;
        const body: Payload = { ...rest, requests: merged.requests };
        const prev = lastStage.current;
        const justFinished = prev
          ? body.requests.filter((r) => r.mine && (r.stage === "done" || r.stage === "failed") && prev.has(r.id) && prev.get(r.id) !== r.stage)
          : [];
        if (justFinished.length) {
          const done = justFinished.filter((r) => r.stage === "done");
          const failed = justFinished.filter((r) => r.stage === "failed");
          const parts = [
            done.length === 1 ? `✓ ${done[0].keyword} · ${num(done[0].asinCount ?? 0)} ASIN` : done.length ? `✓ ${done.length} cụm xong` : "",
            failed.length ? `✗ ${failed.map((r) => r.keyword).join(", ")}` : "",
          ].filter(Boolean);
          setNotice({ tone: failed.length && !done.length ? "error" : "ok", text: parts.join("  ·  ") });
        }
        lastStage.current = new Map(body.requests.map((r) => [r.id, r.stage]));
        const unseenIds = body.requests.filter((r) => r.unseen).map((r) => r.id);
        if (unseenIds.length) {
          setFreshIds((cur) => new Set([...cur, ...unseenIds]));
          // Đang mở trang = đã xem → bỏ số ở menu
          void sendJson(API, { seen: true }).catch(() => { });
        }
        unseenRef.current?.(0);
        setData(body);
        setError(null);
        setLoadedAt(Date.now());
        setNow(Date.now());
        const hasActiveWork = body.requests.some((r) => r.stage === "running" || (r.mine && isOpen(r)));
        schedule(hasActiveWork ? FAST_MS : SLOW_MS);
      } catch (e) {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : String(e));
        schedule(SLOW_MS);
      }
    };
    const onVis = () => {
      if (document.visibilityState === "visible" && !cancelled) void load();
    };
    document.addEventListener("visibilitychange", onVis);
    void load();
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVis);
      if (timer) clearTimeout(timer);
    };
  }, [active, tick]);

  const mine = useMemo(() => (data?.requests ?? []).filter((r) => r.mine), [data]);
  const since = periodStart(period, now);
  const people = useMemo(() => statsByPerson(data?.requests ?? [], since), [data, since]);
  // Ô chọn người: ai gửi trong 30 ngày cũng có tên (kể cả 0 ngách trong khoảng đang chọn), số theo khoảng ngày
  const myId = mine[0]?.requestedById;
  const pickPeople = useMemo(() => {
    const counts = new Map(people.map((p) => [p.id, p.done + p.failed]));
    return statsByPerson(data?.requests ?? [], 0)
      .filter((p) => p.id !== myId)
      .map((p) => ({ id: p.id, name: p.name, count: counts.get(p.id) ?? 0 }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [data, people, myId]);
  const pickCounts = useMemo(() => {
    const scanned = (rows: ScanRequestView[]) =>
      rows.filter((r) => (r.stage === "done" || r.stage === "failed") && Date.parse(r.createdAt) >= since).length;
    return { mine: scanned(mine), all: scanned(latestPerKeyword(data?.requests ?? [])) };
  }, [data, mine, since]);
  const pickPerson = (value: string) => {
    const isMine = value === PICK_MINE || value === myId;
    setWho(isMine ? "mine" : "all");
    setByPerson(value === PICK_TABLE);
    setPersonId(isMine || value === PICK_ALL || value === PICK_TABLE ? "" : value);
    setQuery("");
  };
  const showPeople = who === "all" && byPerson;
  const listed = useMemo(() => {
    const all = data?.requests ?? [];
    const rows = who === "mine" ? mine : personId ? all.filter((r) => r.requestedById === personId) : latestPerKeyword(all);
    return since ? rows.filter((r) => Date.parse(r.createdAt) >= since) : rows;
  }, [who, data, mine, personId, since]);
  const allOpenRows = useMemo(
    () =>
      (data?.requests ?? [])
        .filter(isOpen)
        .sort((a, b) => (a.stage === "waiting" ? 1 : 0) - (b.stage === "waiting" ? 1 : 0) || (a.position ?? 0) - (b.position ?? 0)),
    [data],
  );
  const openRows = useMemo(
    () =>
      mine
        .filter(isOpen)
        .sort((a, b) => (a.stage === "waiting" ? 1 : 0) - (b.stage === "waiting" ? 1 : 0) || (a.position ?? 0) - (b.position ?? 0)),
    [mine],
  );
  const queueRows = who === "all" ? allOpenRows : openRows;
  const liveRuns = useMemo(() => data?.liveRuns ?? [], [data]);
  const anyRunning = liveRuns.length > 0 || queueRows.some((r) => r.stage === "running");
  useEffect(() => {
    if (!anyRunning || !queueOpen) return;
    const id = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(id);
  }, [anyRunning, queueOpen]);
  const counts = useMemo(
    () => ({
      all: listed.filter((r) => r.stage === "done" || r.stage === "failed").length,
      open: queueRows.length,
      done: listed.filter((r) => r.stage === "done").length,
      failed: listed.filter((r) => r.stage === "failed").length,
    }),
    [listed, queueRows],
  );

  const activeRangeCount = RANGE_FIELDS.filter(({ key }) => ranges[key]?.min.trim() || ranges[key]?.max.trim()).length;
  const filterCount = activeRangeCount + (fulfillment ? 1 : 0);

  const q = deferredQuery.trim().toLowerCase();
  const shown = listed.filter((r) => {
    if (isOpen(r)) return false;
    if (q && !r.keyword.includes(q) && !(who === "all" && (r.requestedByName ?? "").toLowerCase().includes(q))) return false;
    if (filter === "all" ? r.stage !== "done" && r.stage !== "failed" : r.stage !== filter) return false;
    if (fulfillment) {
      const fba = r.summary?.fbaPct;
      if (fba == null) return false;
      if (fulfillment === "fba" && fba < 60) return false;
      if (fulfillment === "fbm" && fba > 40) return false;
    }
    return matchesRanges(r, ranges);
  });
  const waitingIds = openRows.filter((r) => r.stage === "waiting").map((r) => r.id);
  const queueWaitingIds = queueRows.filter((r) => r.stage === "waiting").map((r) => r.id);
  const sortBy = (key: SortKey) => {
    if (sortKey === key) setAsc((v) => !v);
    else {
      setSortKey(key);
      setAsc(key === "keyword");
    }
  };
  // Đã quét: xếp các ngách xong lên trước, lỗi xuống dưới, rồi theo cột đang sắp xếp
  const sortedShown = [...shown].sort((a, b) => {
    const stageDiff = (a.stage === "failed" ? 1 : 0) - (b.stage === "failed" ? 1 : 0);
    if (stageDiff !== 0) return stageDiff;
    const dir = asc ? 1 : -1;
    if (sortKey === "keyword") return a.keyword.localeCompare(b.keyword) * dir;
    if (sortKey === "date") {
      return (Date.parse(a.reusedRunAt ?? a.finishedAt ?? a.createdAt) - Date.parse(b.reusedRunAt ?? b.finishedAt ?? b.createdAt)) * dir;
    }
    const va = metricValue(a, sortKey);
    const vb = metricValue(b, sortKey);
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    return (va - vb) * dir;
  });
  const pageKey = useMemo(
    () => JSON.stringify([who, personId, period, filter, fulfillment, q, ranges, sortKey, asc, pageSize]),
    [who, personId, period, filter, fulfillment, q, ranges, sortKey, asc, pageSize],
  );
  const [pageState, setPageState] = useState({ key: pageKey, page: 1 });
  const totalPages = Math.max(1, Math.ceil(sortedShown.length / pageSize));
  const page = Math.min(pageState.key === pageKey ? pageState.page : 1, totalPages);
  const setPage = (p: number) => setPageState({ key: pageKey, page: p });
  const goToPage = (p: number) => {
    setPage(p);
    sectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const pageRows = sortedShown.slice((page - 1) * pageSize, page * pageSize);

  async function act(id: string, run: () => Promise<unknown>, ok?: string) {
    setBusyId(id);
    try {
      await run();
      if (ok) setNotice({ tone: "ok", text: ok });
      setTick((t) => t + 1);
    } catch (e) {
      setNotice({ tone: "error", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusyId(null);
    }
  }
  const patch = (body: Record<string, unknown>) => async () => json(await sendJson(API, body, "PATCH"), "Không cập nhật được.");

  const queue = data?.queue;
  const FILTERS: ReadonlyArray<readonly [Filter, string, string]> = [
    ["all", "Tất cả", "bg-[#D1FAE5] text-[#236E41]"],
    ["done", "Xong", "bg-emerald-100 text-emerald-700"],
    ["failed", "Lỗi", "bg-rose-100 text-rose-700"],
  ];

  return (
    <NicheChristmasShell>
      <div className={pageCls}>
        <PageHeader title="Ngách của tôi" loadedAt={loadedAt} onReload={() => setTick((t) => t + 1)}>
          <button
            type="button"
            onClick={() => setQueueOpen(true)}
            className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 text-[14px]/[20px] font-semibold text-slate-800 shadow-xs transition-colors hover:border-slate-400 hover:bg-slate-50"
          >
            <GearIcon size={17} weight="bold" className="text-slate-600" />
            <span>Tiến độ &amp; hàng chờ</span>
            {counts.open + liveRuns.length > 0 && (
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-bold tabular-nums ${anyRunning ? "bg-[#2D8952] text-white" : "bg-amber-100 text-amber-800"
                  }`}
              >
                {anyRunning && <span aria-hidden="true" className="size-1.5 animate-pulse rounded-full bg-white" />}
                {num(counts.open + liveRuns.length)}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-[#2D8952] px-3.5 text-[14px]/[20px] font-semibold text-white shadow-xs transition-colors hover:bg-[#236E41]"
          >
            <PlusIcon size={17} weight="bold" />
            Thêm yêu cầu quét
          </button>
        </PageHeader>
        <NoticeBar notice={notice} onClose={() => setNotice(null)} />
        {error && (
          <p role="alert" className="rounded-lg bg-rose-50 px-4 py-2 text-[13px] text-rose-700">
            {error}
          </p>
        )}

        <section ref={sectionRef} aria-label="Ngách của tôi" className="overflow-clip rounded-lg border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-2.5">
            <SearchBox value={query} onChange={setQuery} placeholder={showPeople ? "Tìm người gửi" : who === "all" && !personId ? "Tìm cụm từ hoặc người gửi" : "Tìm cụm từ"} className="w-full sm:w-64" />
            <PersonPicker
              value={who === "mine" ? PICK_MINE : byPerson ? PICK_TABLE : personId || PICK_ALL}
              people={pickPeople}
              mineCount={pickCounts.mine}
              allCount={pickCounts.all}
              onChange={pickPerson}
            />
            <select
              aria-label="Khoảng ngày gửi"
              value={period}
              onChange={(e) => setPeriod(e.target.value as RequestPeriod)}
              className={`h-9 cursor-pointer rounded-lg border px-2.5 text-[13px] font-semibold ${period !== "30d" ? "border-[#2D8952] bg-[#D1FAE5] text-[#236E41]" : "border-slate-300 bg-white text-slate-800"}`}
            >
              <option value="today">Gửi hôm nay</option>
              <option value="7d">Gửi 7 ngày qua</option>
              <option value="30d">Gửi 30 ngày qua</option>
            </select>
            {!showPeople && (<>
            <div className="flex rounded-lg bg-[#F1F5F9] p-0.5 text-[13px] font-semibold">
              {FILTERS.map(([key, label, tone]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={filter === key}
                  onClick={() => setFilter(key)}
                  className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 ${filter === key ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-800"}`}
                >
                  {label}
                  <span className={`rounded-full px-1.5 text-[12px] tabular-nums ${counts[key] ? tone : "bg-white/70 text-slate-400"}`}>
                    {num(counts[key])}
                  </span>
                </button>
              ))}
            </div>
            <select
              aria-label="Lọc FBA/FBM"
              value={fulfillment}
              onChange={(e) => setFulfillment(e.target.value as "" | "fba" | "fbm")}
              className={`h-9 cursor-pointer rounded-lg border px-2.5 text-[13px] font-semibold ${fulfillment === "fba"
                  ? "border-amber-400 bg-amber-50 text-amber-800"
                  : fulfillment === "fbm"
                    ? "border-violet-400 bg-violet-50 text-violet-800"
                    : "border-slate-300 bg-white text-slate-800"
                }`}
            >
              <option value="">Mọi FBA/FBM</option>
              <option value="fba">Chủ yếu FBA</option>
              <option value="fbm">Chủ yếu FBM</option>
            </select>
            <button
              type="button"
              aria-expanded={filtersOpen}
              aria-label={filterCount ? `Bộ lọc (${filterCount} đang bật)` : "Bộ lọc"}
              title="Bộ lọc"
              onClick={() => setFiltersOpen((o) => !o)}
              className={`relative flex size-9 shrink-0 items-center justify-center rounded-lg border transition-colors ${filtersOpen || filterCount
                  ? "border-[#2D8952] bg-[#D1FAE5] text-[#236E41]"
                  : "border-slate-300 bg-white text-slate-700 hover:border-[#2D8952] hover:text-[#2D8952]"
                }`}
            >
              <FunnelIcon size={16} weight="bold" />
              {filterCount > 0 && (
                <span className="absolute -right-1.5 -top-1.5 flex min-w-4 items-center justify-center rounded-full bg-[#2D8952] px-1 text-[10px] font-bold text-white">
                  {filterCount}
                </span>
              )}
            </button>
            </>)}
            <QueueStatus queue={queue} />
          </div>

          {filtersOpen && !showPeople && (
            <div className="flex flex-wrap items-end gap-3 border-b border-slate-200 bg-slate-50/70 px-4 py-3 text-[12px]">
              {RANGE_FIELDS.map(({ key, label, prefix }) => (
                <div key={key} className="space-y-1">
                  <span className="block font-semibold text-slate-600">{label}</span>
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      inputMode="decimal"
                      placeholder={prefix ? `${prefix} từ` : "Từ"}
                      value={ranges[key]?.min ?? ""}
                      onChange={(e) => setRanges((r) => ({ ...r, [key]: { min: e.target.value, max: r[key]?.max ?? "" } }))}
                      className="h-8 w-20 rounded-md border border-slate-300 bg-white px-2 text-[12px] tabular-nums text-slate-900 focus:border-[#2D8952] focus:outline-none"
                    />
                    <span className="text-slate-400">–</span>
                    <input
                      type="number"
                      inputMode="decimal"
                      placeholder={prefix ? `${prefix} đến` : "Đến"}
                      value={ranges[key]?.max ?? ""}
                      onChange={(e) => setRanges((r) => ({ ...r, [key]: { min: r[key]?.min ?? "", max: e.target.value } }))}
                      className="h-8 w-20 rounded-md border border-slate-300 bg-white px-2 text-[12px] tabular-nums text-slate-900 focus:border-[#2D8952] focus:outline-none"
                    />
                  </div>
                </div>
              ))}
              {filterCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setRanges({});
                    setFulfillment("");
                  }}
                  className="h-8 rounded-md px-2.5 font-semibold text-rose-700 hover:bg-rose-50"
                >
                  Xoá lọc
                </button>
              )}
              <span className="ml-auto self-center font-semibold tabular-nums text-slate-500">
                {num(sortedShown.length)} ngách khớp
              </span>
            </div>
          )}

          {showPeople && data && (
            <PeopleTable
              people={people.filter((p) => !q || p.name.toLowerCase().includes(q))}
              onPick={pickPerson}
            />
          )}
          <div className={`thin-scrollbar overflow-x-auto ${showPeople && data ? "hidden" : ""}`}>
            <table className="w-full min-w-[980px] border-collapse text-left">
              <thead className={theadCls}>
                <tr>
                  <th className="px-4 py-3">
                    <button type="button" onClick={() => sortBy("keyword")} className="hover:text-[#D1FAE5]">
                      Cụm từ{sortKey === "keyword" ? (asc ? " ▲" : " ▼") : ""}
                    </button>
                  </th>
                  <th className="w-28 px-3 py-3 text-right">
                    <button type="button" onClick={() => sortBy("podSales")} className="hover:text-[#D1FAE5]">
                      Bán/tháng{sortKey === "podSales" ? (asc ? " ▲" : " ▼") : ""}
                    </button>
                  </th>
                  <th className="w-24 px-3 py-3 text-right">
                    <button type="button" onClick={() => sortBy("asinCount")} className="hover:text-[#D1FAE5]">
                      ASIN{sortKey === "asinCount" ? (asc ? " ▲" : " ▼") : ""}
                    </button>
                  </th>
                  <th className="w-24 px-3 py-3 text-right">
                    <button type="button" onClick={() => sortBy("avgReviews")} className="hover:text-[#D1FAE5]">
                      Review TB{sortKey === "avgReviews" ? (asc ? " ▲" : " ▼") : ""}
                    </button>
                  </th>
                  <th className="w-24 px-3 py-3 text-right">
                    <button type="button" onClick={() => sortBy("newWinners")} className="hover:text-[#D1FAE5]">
                      Mới nổi{sortKey === "newWinners" ? (asc ? " ▲" : " ▼") : ""}
                    </button>
                  </th>
                  <th className="w-28 px-3 py-3 text-right">
                    <button type="button" onClick={() => sortBy("medianPrice")} className="hover:text-[#D1FAE5]">
                      Giá phổ biến{sortKey === "medianPrice" ? (asc ? " ▲" : " ▼") : ""}
                    </button>
                  </th>
                  <th className="w-48 px-3 py-3">Top bán chạy</th>
                  <th className="w-28 px-3 py-3 text-right">
                    <button type="button" onClick={() => sortBy("date")} className="hover:text-[#D1FAE5]">
                      Ngày quét{sortKey === "date" ? (asc ? " ▲" : " ▼") : ""}
                    </button>
                  </th>
                  <th className="w-24 px-3 py-3 text-right" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {!data && !error && (
                  <>
                    <tr>
                      <td colSpan={9} className="border-b border-slate-100 bg-slate-50/70 px-4 py-2.5">
                        <div className="inline-flex items-center gap-2 text-[13px] font-semibold text-slate-600">
                          <SpinnerGapIcon size={16} weight="bold" className="animate-spin text-[#2D8952]" />
                          <span>Đang tải danh sách ngách của tôi...</span>
                        </div>
                      </td>
                    </tr>
                    {Array.from({ length: 6 }, (_, i) => (
                      <tr key={`skeleton-${i}`}>
                        <td className="px-4 py-3">
                          <div className="h-4 w-44 rounded bg-slate-200/75 acc-shimmer" />
                          <div className="mt-1.5 h-3 w-24 rounded bg-slate-200/55 acc-shimmer" />
                        </td>
                        <td className="px-3 py-3 text-right"><div className="ml-auto h-4 w-14 rounded bg-slate-200/65 acc-shimmer" /></td>
                        <td className="px-3 py-3 text-right"><div className="ml-auto h-4 w-10 rounded bg-slate-200/65 acc-shimmer" /></td>
                        <td className="px-3 py-3 text-right"><div className="ml-auto h-4 w-10 rounded bg-slate-200/65 acc-shimmer" /></td>
                        <td className="px-3 py-3 text-right"><div className="ml-auto h-4 w-10 rounded bg-slate-200/65 acc-shimmer" /></td>
                        <td className="px-3 py-3 text-right"><div className="ml-auto h-4 w-14 rounded bg-slate-200/65 acc-shimmer" /></td>
                        <td className="px-3 py-3"><div className="h-4 w-28 rounded bg-slate-200/65 acc-shimmer" /></td>
                        <td className="px-3 py-3 text-right"><div className="ml-auto h-4 w-16 rounded bg-slate-200/65 acc-shimmer" /></td>
                      </tr>
                    ))}
                  </>
                )}
                {data && shown.length === 0 && (
                  <tr>
                    <td colSpan={9} className="px-4 py-10 text-center text-slate-500">
                      {counts.all === 0 && period === "30d" && !(who === "all" && personId) ? (
                        counts.open > 0 ? (
                          <button type="button" onClick={() => setQueueOpen(true)} className="inline-flex items-center gap-1.5 font-semibold text-[#2D8952] hover:underline">
                            <GearIcon size={15} weight="bold" /> Đang có {num(counts.open)} yêu cầu trong hàng chờ — xem tiến độ
                          </button>
                        ) : (
                          <button type="button" onClick={() => setAdding(true)} className="inline-flex items-center gap-1.5 font-semibold text-[#2D8952] hover:underline">
                            <PlusIcon size={15} weight="bold" /> Thêm yêu cầu quét đầu tiên
                          </button>
                        )
                      ) : (
                        "Không có yêu cầu khớp bộ lọc."
                      )}
                    </td>
                  </tr>
                )}

                {pageRows.map((r) => (
                  <ScannedRow
                    key={r.id}
                    r={r}
                    showWho={who === "all" && !personId}
                    fresh={freshIds.has(r.id)}
                    busy={busyId === r.id}
                    onRetry={() =>
                      act(r.id, async () => json(await sendJson(API, { ids: [r.watchItemId] }), "Không đưa lại vào hàng chờ được."), `↻ ${r.keyword}`)
                    }
                    onOpenRun={onOpenRun}
                  />
                ))}
              </tbody>
            </table>
          </div>
          {sortedShown.length > 0 && !showPeople && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-2.5 text-[14px]/[20px] text-slate-700">
              <div className="flex flex-wrap items-center gap-3">
                <span>
                  Hiển thị{" "}
                  <b className="tabular-nums text-slate-950">
                    {num((page - 1) * pageSize + 1)}–{num(Math.min(page * pageSize, sortedShown.length))}
                  </b>{" "}
                  / <b className="tabular-nums text-slate-950">{num(sortedShown.length)}</b> ngách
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

        {queueOpen && (
          <QueueDialog
            who={who}
            openRows={queueRows}
            liveRuns={liveRuns}
            waitingIds={queueWaitingIds}
            mineWaitingCount={waitingIds.length}
            now={now}
            busyId={busyId}
            queue={queue}
            lark={data?.lark}
            onToggleLark={(enabled) =>
              void act("lark", async () => json(await sendJson(API, { larkNotify: enabled }), "Không lưu được cài đặt Lark."), enabled ? "Đã bật thông báo Lark khi hoàn tất." : "Đã tắt thông báo Lark.")
            }
            onCancelAll={() => {
              if (!waitingIds.length || !window.confirm(`Huỷ tất cả ${num(waitingIds.length)} yêu cầu đang chờ?`)) return;
              void act("cancel-all", async () => json(await fetch(`${API}?allWaiting=1`, { method: "DELETE" }), "Không huỷ được."), "Đã huỷ tất cả yêu cầu đang chờ.");
            }}
            onClose={() => setQueueOpen(false)}
            onMove={(id, move) => void act(id, patch({ id, move }))}
            onPin={(id, keyword, pin) => void act(id, patch({ id, pin }), pin ? `Đã đưa "${keyword}" lên đầu hàng chờ.` : `Bỏ ưu tiên "${keyword}".`)}
            onEdit={(id, keyword) => void act(id, patch({ id, keyword }), `Đã sửa thành “${keyword.trim().toLowerCase()}”.`)}
            onCancel={(id) => void act(id, async () => json(await fetch(`${API}?id=${id}`, { method: "DELETE" }), "Không huỷ được."))}
          />
        )}

        {adding && (
          <AddRequestDialog
            queue={queue}
            onClose={() => setAdding(false)}
            onSent={(text) => {
              setAdding(false);
              setFilter("all");
              setNotice({ tone: "ok", text });
              setTick((t) => t + 1);
            }}
          />
        )}
      </div>
    </NicheChristmasShell>
  );
}

/** Thống kê theo người gửi; bấm một dòng → danh sách ngách của người đó. */
function PeopleTable({ people, onPick }: { people: RequestPersonStat[]; onPick: (id: string) => void }) {
  const [sort, setSort] = useState<{ key: Exclude<keyof RequestPersonStat, "id">; asc: boolean }>({ key: "sent", asc: false });
  const cols: ReadonlyArray<{ key: typeof sort.key; label: string; title?: string }> = [
    { key: "name", label: "Người gửi" },
    { key: "sent", label: "Yêu cầu", title: "Xong + lỗi + đang chờ. Một người gửi lại cùng keyword thì chỉ tính lần xong mới nhất; yêu cầu đã huỷ không tính" },
    { key: "done", label: "Xong", title: "Ngách hai người cùng gửi được tính cho cả hai" },
    { key: "failed", label: "Lỗi" },
    { key: "open", label: "Đang chờ", title: "Đang chờ hoặc đang quét lúc này, không phụ thuộc khoảng ngày" },
    { key: "avgSales", label: "Bán/tháng TB", title: "Trung bình bán/tháng mỗi ngách đã xong" },
    { key: "avgAsins", label: "ASIN TB", title: "Trung bình số ASIN mỗi ngách đã xong" },
    { key: "lastSentAt", label: "Gửi gần nhất" },
  ];
  const rows = [...people].sort((a, b) => {
    const va = a[sort.key];
    const vb = b[sort.key];
    if (va == null || vb == null) return va == null && vb == null ? 0 : va == null ? 1 : -1;
    const d = typeof va === "number" && typeof vb === "number" ? va - vb : String(va).localeCompare(String(vb));
    return sort.asc ? d : -d;
  });
  const cell = "px-3 py-2.5 text-right tabular-nums text-slate-700";
  return (
    <div className="thin-scrollbar overflow-x-auto">
      <table className="w-full min-w-[820px] border-collapse text-left">
        <thead className={theadCls}>
          <tr>
            {cols.map((c) => (
              <th key={c.key} title={c.title} className={c.key === "name" ? "px-4 py-3" : "px-3 py-3 text-right"}>
                <button
                  type="button"
                  onClick={() => setSort((s) => ({ key: c.key, asc: s.key === c.key ? !s.asc : c.key === "name" }))}
                  className="hover:text-[#D1FAE5]"
                >
                  {c.label}{sort.key === c.key ? (sort.asc ? " ▲" : " ▼") : ""}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.length === 0 && (
            <tr>
              <td colSpan={cols.length} className="px-4 py-10 text-center text-slate-500">Không có ai gửi yêu cầu trong khoảng này.</td>
            </tr>
          )}
          {rows.map((p) => (
            <tr key={p.id} onClick={() => onPick(p.id)} className="cursor-pointer hover:bg-[#F8FAFC]">
              <td className="px-4 py-2.5">
                <button type="button" title="Xem ngách của người này" className="text-left font-semibold text-slate-900 hover:text-[#2D8952] hover:underline">
                  {p.name}
                </button>
              </td>
              <td className={`${cell} font-bold text-slate-900`}>{num(p.sent)}</td>
              <td className={cell}>{num(p.done)}</td>
              <td className={`${cell} ${p.failed ? "font-semibold text-rose-700" : ""}`}>{num(p.failed)}</td>
              <td className={cell}>{num(p.open)}</td>
              <td className={cell}>{p.avgSales != null ? num(Math.round(p.avgSales)) : "–"}</td>
              <td className={cell}>{p.avgAsins != null ? num(Math.round(p.avgAsins)) : "–"}</td>
              <td className={`${cell} whitespace-nowrap text-[12px]`}>{clock(p.lastSentAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Luồng máy quét đang chạy + phút / cụm; rê chuột xem cách chia lượt. */
function QueueStatus({ queue }: { queue: ScanQueueInfo | undefined }) {
  if (!queue) return null;
  const warn = queue.paused || queue.lanes === 0;
  return (
    <span
      className={`ml-auto inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-semibold tabular-nums ${warn ? "bg-amber-50 text-amber-800" : "bg-[#ECFDF5] text-[#236E41]"
        }`}
      title={[
        queue.note ?? "",
        `Máy quét chạy ${queue.lanes} luồng song song, mỗi cụm ~${queue.runMinutes} phút.`,
        "Chia lượt công bằng: mỗi người lần lượt một cụm — gửi nhiều không chặn người gửi ít. Cụm được “Đưa lên đầu” ở hàng chờ chung đi trước.",
      ]
        .filter(Boolean)
        .join("\n")}
    >
      <CpuIcon size={14} weight="bold" aria-hidden="true" />
      {queue.paused ? "Tạm dừng" : `${queue.lanes} luồng`}
      <span className="opacity-50">·</span>
      <ClockIcon size={13} weight="bold" aria-hidden="true" />~{queue.runMinutes}p/cụm
    </span>
  );
}

function GroupRow({ label, rows, tone, colSpan = 6 }: { label: string; rows: ScanRequestView[]; tone: "blue" | "slate"; colSpan?: number }) {
  const done = rows.filter((r) => r.stage === "done").length;
  const failed = rows.filter((r) => r.stage === "failed").length;
  const running = rows.filter((r) => r.stage === "running").length;
  const waiting = rows.filter((r) => r.stage === "waiting" || r.stage === "crawled").length;
  const asins = rows.reduce((s, r) => s + (r.stage === "done" ? (r.asinCount ?? 0) : 0), 0);
  return (
    <tr className={tone === "blue" ? "bg-[#ECFDF5]" : "border-y border-blue-100 bg-blue-50/80"}>
      <td colSpan={colSpan} className={`px-4 py-2 ${tone === "slate" ? "border-l-[3px] border-l-[#2D8952] pl-[13px]" : ""}`}>
        <div className="flex flex-wrap items-center gap-2 text-[13px] font-semibold tabular-nums">
          <span className={tone === "blue" ? "text-[#1E40AF]" : "text-[#1E3A8A]"}>{label}</span>
          {running > 0 && <Chip cls="bg-[#D1FAE5] text-[#236E41]" icon={<CpuIcon size={12} weight="bold" />} value={running} title="Đang quét" />}
          {waiting > 0 && <Chip cls="bg-white text-slate-600 ring-1 ring-slate-200" icon={<ClockIcon size={12} weight="bold" />} value={waiting} title="Đang chờ" />}
          {done > 0 && <Chip cls="bg-emerald-100 text-emerald-700" icon={<CheckIcon size={12} weight="bold" />} value={done} title="Xong" />}
          {failed > 0 && <Chip cls="bg-rose-100 text-rose-700" icon={<XIcon size={12} weight="bold" />} value={failed} title="Lỗi" />}
          {asins > 0 && <span className="text-[12px] font-medium text-slate-500">{num(asins)} ASIN</span>}
        </div>
      </td>
    </tr>
  );
}

function Chip({ cls, icon, value, title }: { cls: string; icon: ReactNode; value: number; title: string }) {
  return (
    <span title={title} aria-label={`${title} ${value}`} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] ${cls}`}>
      {icon}
      {num(value)}
    </span>
  );
}

function StagePill({ r, paused }: { r: ScanRequestView; paused: boolean }) {
  const base = "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-semibold tabular-nums";
  switch (r.stage) {
    case "running":
      return (
        <span className={`${base} bg-[#2D8952] text-white`}>
          <span aria-hidden="true" className="size-1.5 animate-pulse rounded-full bg-white motion-reduce:animate-none" />
          Đang quét
        </span>
      );
    case "crawled":
      return (
        <span className={`${base} bg-amber-100 text-amber-800`} title="Đã quét Amazon, chờ SellerSprite hết chặn">
          <HourglassMediumIcon size={13} weight="bold" aria-hidden="true" />
          Chờ SellerSprite
        </span>
      );
    case "waiting":
      return (
        <span className={`${base} ${paused ? "bg-amber-50 text-amber-800" : "bg-slate-100 text-slate-700"}`} title="Vị trí trong hàng chờ chung">
          <ClockIcon size={13} weight="bold" aria-hidden="true" />
          Chờ #{r.position ?? "?"}
          {r.pinned && <PushPinIcon size={12} weight="fill" className="text-[#2D8952]" aria-label="Được đưa lên đầu" />}
        </span>
      );
    case "done":
      return (
        <span className={`${base} bg-emerald-100 text-emerald-700`}>
          <CheckCircleIcon size={13} weight="bold" aria-hidden="true" />
          Xong
        </span>
      );
    case "failed":
      return (
        <span className={`${base} bg-rose-100 text-rose-700`}>
          <WarningCircleIcon size={13} weight="bold" aria-hidden="true" />
          Lỗi
        </span>
      );
    default:
      return (
        <span className={`${base} bg-slate-100 text-slate-500`}>
          <ProhibitIcon size={13} weight="bold" aria-hidden="true" />
          Đã huỷ
        </span>
      );
  }
}

function Progress({ r, now }: { r: ScanRequestView; now: number }) {
  if (r.stage === "running" || r.stage === "crawled") {
    const step = r.stage === "crawled" ? 1 : (r.step ?? 0);
    const mins = r.startedAt ? Math.max(0, Math.floor((now - Date.parse(r.startedAt)) / 60_000)) : null;
    return (
      <div className="flex items-center gap-2" title={r.progress ?? undefined}>
        <ol className="flex flex-1 gap-1" aria-label={`Bước ${step}/4`}>
          {STEPS.map((label, i) => (
            <li
              key={label}
              title={`${i + 1}. ${label}`}
              className={`h-2 flex-1 rounded-full ${i + 1 < step ? "bg-[#2D8952]" : i + 1 === step ? "animate-pulse bg-[#60A5FA] motion-reduce:animate-none" : "bg-slate-200"}`}
            />
          ))}
        </ol>
        <span className="w-9 text-right text-[12px] font-bold tabular-nums text-[#236E41]">{step}/4</span>
        {r.lane && (
          <span title={`Luồng ${r.lane}`} className="inline-flex items-center gap-0.5 rounded bg-slate-800 px-1.5 text-[11px] font-bold text-white">
            <CpuIcon size={11} weight="bold" aria-hidden="true" />
            {r.lane}
          </span>
        )}
        {mins != null && <span className="text-[12px] tabular-nums text-slate-400">{mins}p</span>}
      </div>
    );
  }
  if (r.stage === "waiting") {
    return r.etaMinutes != null ? (
      <span className="inline-flex items-center gap-1 text-[13px] tabular-nums text-slate-500" title="Ước tính bắt đầu sau">
        <HourglassMediumIcon size={14} aria-hidden="true" />~{shortEta(r.etaMinutes)}
        {r.attempts > 0 && <span className="ml-1 rounded bg-amber-100 px-1 text-[11px] font-bold text-amber-800" title={r.error ?? ""}>↻{r.attempts}</span>}
      </span>
    ) : (
      <span className="text-[13px] text-slate-400">–</span>
    );
  }
  if (r.stage === "done") {
    const n = r.asinCount ?? 0;
    return (
      <span className="inline-flex items-baseline gap-1 tabular-nums">
        <span className={`text-[15px] font-bold ${n ? "text-emerald-700" : "text-slate-400"}`}>{num(n)}</span>
        <span className="text-[12px] text-slate-500">ASIN</span>
        <span className="ml-2 text-[12px] text-slate-400">✓ {clock(r.finishedAt)}</span>
      </span>
    );
  }
  if (r.stage === "failed") {
    return (
      <span className="block max-w-[300px] truncate text-[12px] text-rose-700" title={r.error ?? ""}>
        {r.error ?? "Lỗi"} · {r.attempts}×
      </span>
    );
  }
  return <span className="text-[13px] text-slate-400">–</span>;
}

function SummaryCells({ summary: s, asinCount }: { summary: ScanRequestView["summary"]; asinCount: number | null }) {
  const reviews = s?.avgReviews ?? s?.top10MedianReviews ?? null;
  return (
    <>
      <td className="px-3 py-2.5 text-right align-middle font-bold tabular-nums text-slate-900">
        {s ? num(Math.round(s.podSales)) : "–"}
      </td>
      <td className="px-3 py-2.5 text-right align-middle tabular-nums text-slate-700">
        {s ? num(s.asinCount) : asinCount != null ? num(asinCount) : "–"}
      </td>
      <td className="px-3 py-2.5 text-right align-middle tabular-nums text-slate-700">
        {reviews != null ? num(Math.round(reviews)) : "–"}
      </td>
      <td className="px-3 py-2.5 text-right align-middle tabular-nums text-slate-700">
        {s ? num(s.newWinners) : "–"}
      </td>
      <td className="px-3 py-2.5 text-right align-middle tabular-nums text-slate-700">
        {s?.medianPrice != null ? `$${s.medianPrice.toFixed(2)}` : "–"}
      </td>
      <td className="px-3 py-2 align-middle">
        {s?.top?.length ? (
          <div className="flex gap-1.5" onClick={(e) => e.stopPropagation()}>
            {s.top.slice(0, 3).map((t) => (
              <a
                key={t.asin}
                href={`https://www.amazon.com/dp/${t.asin}`}
                target="_blank"
                rel="noreferrer"
                title={`${t.title || t.asin}\n${t.asin}${t.sales != null ? ` · ${num(t.sales)}/tháng` : ""}${t.reviews != null ? ` · ${num(t.reviews)} review` : ""}`}
                className="block w-[52px] text-center text-[11px]/[14px] tabular-nums text-slate-600 hover:text-[#236E41]"
              >
                {t.image ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={t.image} alt="" loading="lazy" className="mx-auto size-11 rounded border border-slate-200 bg-white object-contain" />
                ) : (
                  <div className="mx-auto size-11 rounded bg-slate-100" />
                )}
                {t.sales != null ? num(t.sales) : "–"}
              </a>
            ))}
          </div>
        ) : (
          <span className="text-[12px] text-slate-400">–</span>
        )}
      </td>
    </>
  );
}

function ScannedRow({
  r,
  showWho,
  fresh,
  busy,
  onRetry,
  onOpenRun,
}: {
  r: ScanRequestView;
  showWho: boolean;
  fresh: boolean;
  busy: boolean;
  onRetry: () => void;
  onOpenRun: (runId: string) => void;
}) {
  const canOpen = r.stage === "done" && !!r.runId;

  return (
    <tr
      onClick={canOpen ? () => onOpenRun(r.runId!) : undefined}
      className={`${fresh ? "bg-[#F0F7FF]" : "hover:bg-[#F8FAFC]"} ${canOpen ? "cursor-pointer" : ""} ${busy ? "opacity-60" : ""}`}
    >
      <td className="px-4 py-2.5 align-middle">
        <div className="flex items-center gap-2">
          {fresh && <span className="size-2 shrink-0 rounded-full bg-[#2D8952]" aria-label="Mới" title="Mới xong" />}
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              {canOpen ? (
                <button type="button" onClick={() => onOpenRun(r.runId!)} className="text-left font-semibold text-slate-900 hover:text-[#2D8952] hover:underline">
                  {r.keyword}
                </button>
              ) : (
                <span className="font-semibold text-slate-900">{r.keyword}</span>
              )}
              {r.stage === "failed" && (
                <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-700" title={r.error ?? ""}>
                  <WarningCircleIcon size={12} weight="bold" aria-hidden="true" />
                  Lỗi
                </span>
              )}
            </div>
            {((showWho && r.requestedByName) || (r.stage === "failed" && r.error)) && (
              <span className="block text-[11px] tabular-nums text-slate-400">
                {[showWho && r.requestedByName ? r.requestedByName : null, r.stage === "failed" && r.error ? r.error : null]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            )}
          </div>
        </div>
      </td>
      <SummaryCells summary={r.summary} asinCount={r.asinCount} />
      <td className="px-3 py-2 align-middle text-right whitespace-nowrap text-[12px] tabular-nums text-slate-600">
        {clock(r.reusedRunAt ?? r.finishedAt ?? r.createdAt)}
      </td>
      <td className="px-3 py-2 align-middle text-right">
        <div className="inline-flex justify-end" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            disabled={busy}
            onClick={onRetry}
            title="Quét lại"
            className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-slate-200 bg-white px-2.5 text-[12px] font-semibold text-slate-700 hover:border-[#2D8952] hover:text-[#236E41] disabled:opacity-40"
          >
            <ArrowClockwiseIcon size={13} weight="bold" aria-hidden="true" />
            Quét lại
          </button>
        </div>
      </td>
    </tr>
  );
}

function RequestRow({
  r,
  showWho,
  now,
  fresh,
  order,
  busy,
  paused,
  canUp,
  canDown,
  onMove,
  onPin,
  onEdit,
  onCancel,
  onRetry,
  onOpenRun,
}: {
  r: ScanRequestView;
  showWho?: boolean;
  now: number;
  fresh: boolean;
  /** Thứ tự trong hàng riêng của tôi (cụm của tôi đi trước / sau); nhãn "Chờ #" là vị trí trong hàng chung. */
  order: number | null;
  busy: boolean;
  paused: boolean;
  canUp: boolean;
  canDown: boolean;
  onMove: (move: "up" | "down" | "first") => void;
  onPin?: (pin: boolean) => void;
  onEdit: (keyword: string) => void;
  onCancel: () => void;
  onRetry: () => void;
  onOpenRun: (runId: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(r.keyword);
  const waiting = r.stage === "waiting";
  const save = () => {
    setEditing(false);
    if (draft.trim() && draft.trim().toLowerCase() !== r.keyword) onEdit(draft);
  };

  const canOpen = r.stage === "done" && !!r.runId && !editing;
  return (
    <tr
      onClick={canOpen ? () => onOpenRun(r.runId!) : undefined}
      className={`${fresh ? "bg-[#F0F7FF]" : "hover:bg-[#F8FAFC]"} ${canOpen ? "cursor-pointer" : ""} ${busy ? "opacity-60" : ""}`}
    >
      <td className="py-2.5 pl-4 pr-1 align-middle text-[13px] font-semibold tabular-nums text-slate-400">
        {fresh ? <span className="inline-block size-2 rounded-full bg-[#2D8952]" aria-label="Mới" title="Mới xong" /> : order ?? (r.stage === "running" ? <CpuIcon size={15} weight="bold" className="text-[#2D8952]" aria-label="Đang quét" /> : "")}
      </td>
      <td className="px-3 py-2 align-middle">
        {editing ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              save();
            }}
            className="flex items-center gap-1"
          >
            <input
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setDraft(r.keyword);
                  setEditing(false);
                }
              }}
              aria-label="Sửa cụm từ"
              className="h-8 w-full max-w-sm rounded-md border border-[#2D8952] px-2 text-[14px] font-semibold text-slate-900 outline-3 outline-[#2D8952]/20"
            />
            <button type="submit" aria-label="Lưu" title="Lưu (Enter)" className={iconBtn}>
              <CheckIcon size={16} weight="bold" />
            </button>
            <button
              type="button"
              aria-label="Thôi"
              title="Thôi (Esc)"
              onClick={() => {
                setDraft(r.keyword);
                setEditing(false);
              }}
              className={iconBtn}
            >
              <XIcon size={15} weight="bold" />
            </button>
          </form>
        ) : r.stage === "done" && r.runId ? (
          <button type="button" onClick={() => onOpenRun(r.runId!)} className="text-left font-semibold text-slate-900 hover:text-[#2D8952] hover:underline">
            {r.keyword}
          </button>
        ) : (
          <div>
            <span className={`font-semibold ${r.stage === "cancelled" ? "text-slate-400 line-through" : "text-slate-900"}`}>{r.keyword}</span>
            {showWho && r.requestedByName && <span className="block text-[11px] text-slate-400">{r.requestedByName}</span>}
          </div>
        )}
      </td>
      <td className="px-3 py-2 align-middle">
        <StagePill r={r} paused={paused} />
      </td>
      <td className="px-3 py-2 align-middle">
        <Progress r={r} now={now} />
      </td>
      <td className="px-3 py-2 align-middle text-[13px] tabular-nums text-slate-500" title={new Date(r.createdAt).toLocaleString("vi-VN", { timeZone: TZ })}>
        {clock(r.createdAt)}
      </td>
      <td className="px-3 py-1.5 align-middle">
        <div className="flex items-center justify-end gap-0.5">
          {waiting && !editing && (
            <>
              {r.mine ? (
                <>
                  <button type="button" disabled={busy || !canUp} onClick={() => onMove("first")} aria-label="Lên đầu hàng của tôi" title="Lên đầu hàng của tôi" className={iconBtn}>
                    <ArrowLineUpIcon size={16} weight="bold" />
                  </button>
                  <button type="button" disabled={busy || !canUp} onClick={() => onMove("up")} aria-label="Lên một bậc" title="Lên một bậc" className={iconBtn}>
                    <ArrowUpIcon size={16} weight="bold" />
                  </button>
                  <button type="button" disabled={busy || !canDown} onClick={() => onMove("down")} aria-label="Xuống một bậc" title="Xuống một bậc" className={iconBtn}>
                    <ArrowDownIcon size={16} weight="bold" />
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setDraft(r.keyword);
                      setEditing(true);
                    }}
                    aria-label="Sửa cụm từ"
                    title="Sửa cụm từ"
                    className={iconBtn}
                  >
                    <PencilSimpleIcon size={16} weight="bold" />
                  </button>
                </>
              ) : (
                onPin && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onPin(!r.pinned)}
                    title={r.pinned ? "Bỏ ưu tiên" : "Lên đầu hàng chờ"}
                    aria-label={r.pinned ? `Bỏ ưu tiên ${r.keyword}` : `Đưa ${r.keyword} lên đầu`}
                    className={`flex size-8 items-center justify-center rounded-md disabled:opacity-40 ${r.pinned ? "bg-amber-100 text-amber-700 hover:bg-amber-200" : "text-slate-500 hover:bg-[#D1FAE5] hover:text-[#236E41]"}`}
                  >
                    <ArrowLineUpIcon size={16} weight="bold" />
                  </button>
                )
              )}
              <button
                type="button"
                disabled={busy}
                onClick={onCancel}
                aria-label={`Huỷ ${r.keyword}`}
                title="Huỷ"
                className={`${iconBtn} hover:bg-rose-50! hover:text-rose-700!`}
              >
                <XIcon size={16} weight="bold" />
              </button>
            </>
          )}
          {r.stage === "done" && r.runId && (
            <button
              type="button"
              onClick={() => onOpenRun(r.runId!)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2D8952] px-2.5 text-[13px] font-semibold text-white hover:bg-[#236E41]"
            >
              <EyeIcon size={15} weight="bold" aria-hidden="true" />
              Xem
            </button>
          )}
          {r.stage === "failed" && (
            <button
              type="button"
              disabled={busy}
              onClick={onRetry}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-2.5 text-[13px] font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
            >
              <ArrowClockwiseIcon size={14} weight="bold" aria-hidden="true" />
              Quét lại
            </button>
          )}
        </div>
      </td>
    </tr>
  );
}

/** Lượt máy đang chạy ngoài hàng chờ yêu cầu: chỉ xem, không có nút sửa / huỷ. */
function LiveRuns({ runs, now }: { runs: LiveScanRun[]; now: number }) {
  return (
    <section aria-label="Máy đang quét" className="border-b border-slate-200 bg-[#F8FAFC] px-4 py-3">
      <h3 className="mb-1.5 text-[13px] font-bold text-slate-700">Máy đang quét ({num(runs.length)})</h3>
      <ul className="divide-y divide-slate-200">
        {runs.map((r) => (
          <li key={r.runId} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-2">
            <CpuIcon size={15} weight="bold" className="shrink-0 text-[#2D8952]" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold text-slate-900">{r.keyword}</p>
              {r.progress && <p className="truncate text-[12px] text-slate-500">{r.progress}</p>}
            </div>
            {r.ownerNames.length > 0 && <span className="text-[13px] text-slate-600">{r.ownerNames.join(", ")}</span>}
            <span className="rounded-full bg-[#D1FAE5] px-2 py-0.5 text-[12px] font-semibold text-[#236E41]">
              Đang quét{r.step ? ` · bước ${r.step}/4` : ""}
            </span>
            <span className="w-16 text-right text-[12px] tabular-nums text-slate-500">{elapsed(r.startedAt, now)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function QueueDialog({
  who,
  openRows,
  liveRuns,
  waitingIds,
  mineWaitingCount,
  now,
  busyId,
  queue,
  lark,
  onToggleLark,
  onCancelAll,
  onClose,
  onMove,
  onPin,
  onEdit,
  onCancel,
}: {
  who: "mine" | "all";
  openRows: ScanRequestView[];
  liveRuns: LiveScanRun[];
  waitingIds: string[];
  mineWaitingCount: number;
  now: number;
  busyId: string | null;
  queue: ScanQueueInfo | undefined;
  lark?: { linked: boolean; enabled: boolean };
  onToggleLark: (enabled: boolean) => void;
  onCancelAll: () => void;
  onClose: () => void;
  onMove: (id: string, move: "up" | "down" | "first") => void;
  onPin: (id: string, keyword: string, pin: boolean) => void;
  onEdit: (id: string, keyword: string) => void;
  onCancel: (id: string) => void;
}) {
  const [view, setView] = useState<QueueKind>("niche");
  const [limit, setLimit] = useState(50);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/40 p-4 pt-[7vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="queue-dialog-title" className="flex max-h-[85vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl">
        <div className="flex flex-wrap items-center gap-3 bg-[#2D8952] px-4 py-3 text-white">
          <GearIcon size={18} weight="bold" aria-hidden="true" />
          <h2 id="queue-dialog-title" className="text-[15px] font-bold">
            {who === "all" ? `Tiến độ & hàng chờ — Mọi người (${num(openRows.length)})` : `Tiến độ & hàng chờ của tôi (${num(openRows.length)})`}
          </h2>
          {queue && (
            <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-[12px] font-semibold">
              {queue.paused ? "Tạm dừng" : `${queue.lanes} luồng · ~${queue.runMinutes}p/cụm`}
            </span>
          )}
          <button type="button" onClick={onClose} aria-label="Đóng" className="ml-auto rounded-md p-1 hover:bg-white/15">
            <XIcon size={16} weight="bold" />
          </button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-[13px]">
          <div className="flex flex-wrap items-center gap-2.5">
            <BellIcon size={16} weight="duotone" className="text-[#2D8952]" aria-hidden="true" />
            {lark?.linked ? (
              <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-800 select-none">
                <input
                  type="checkbox"
                  checked={lark.enabled}
                  disabled={busyId === "lark"}
                  onChange={(e) => onToggleLark(e.target.checked)}
                  className="size-4 cursor-pointer accent-[#2D8952]"
                />
                <span>Nhận thông báo Lark khi tất cả yêu cầu hoàn tất</span>
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${lark.enabled ? "bg-emerald-100 text-emerald-700" : "bg-slate-200 text-slate-600"}`}>
                  {lark.enabled ? "Đang bật" : "Đang tắt"}
                </span>
              </label>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-slate-600">Chưa nối tài khoản Lark để nhận thông báo khi hoàn tất.</span>
                <a
                  href="/lark/connect"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center rounded-md bg-[#2D8952] px-2.5 py-1 text-[12px] font-semibold text-white hover:bg-[#236E41]"
                >
                  Nối Lark ngay
                </a>
              </div>
            )}
          </div>
          {view === "niche" && mineWaitingCount > 0 && (
            <button
              type="button"
              disabled={busyId === "cancel-all"}
              onClick={onCancelAll}
              className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-white px-2.5 py-1 text-[12px] font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
            >
              <XIcon size={13} weight="bold" />
              Huỷ tất cả đang chờ của tôi ({num(mineWaitingCount)})
            </button>
          )}
        </div>
        <QueueKindTabs value={view} ownKind="niche" ownCount={openRows.length} onChange={setView} />
        {view === "store" ? (
          <OtherQueueList kind="store" />
        ) : (
          <>
            <div className="thin-scrollbar flex-1 overflow-auto">
              {liveRuns.length > 0 && <LiveRuns runs={liveRuns} now={now} />}
              {openRows.length === 0 ? (
                <p className="px-4 py-12 text-center text-slate-500">{who === "all" ? "Không có yêu cầu nào đang chờ hoặc đang quét." : "Bạn không có yêu cầu nào đang chờ hoặc đang quét."}</p>
              ) : (
                <table className="w-full border-collapse text-left">
                  <thead className={theadCls}>
                    <tr>
                      <th className="w-10 py-2.5 pl-4 pr-1">#</th>
                      <th className="px-2.5 py-2.5">Cụm từ</th>
                      <th className="w-32 px-2.5 py-2.5">Trạng thái</th>
                      <th className="w-48 px-2.5 py-2.5">Tiến độ</th>
                      <th className="w-16 px-2.5 py-2.5">Gửi lúc</th>
                      <th className="w-44 px-3 py-2.5 text-right">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {openRows.slice(0, limit).map((r) => {
                      const wi = waitingIds.indexOf(r.id);
                      return (
                        <RequestRow
                          key={r.id}
                          r={r}
                          showWho={who === "all"}
                          now={now}
                          fresh={false}
                          order={wi >= 0 ? wi + 1 : null}
                          busy={busyId === r.id}
                          paused={queue?.paused ?? false}
                          canUp={wi > 0}
                          canDown={wi >= 0 && wi < waitingIds.length - 1}
                          onMove={(move) => onMove(r.id, move)}
                          onPin={(pin) => onPin(r.id, r.keyword, pin)}
                          onEdit={(keyword) => onEdit(r.id, keyword)}
                          onCancel={() => onCancel(r.id)}
                          onRetry={() => { }}
                          onOpenRun={onClose}
                        />
                      );
                    })}
                    {openRows.length > limit && (
                      <tr className="bg-slate-50/80">
                        <td colSpan={6} className="px-4 py-2.5 text-center text-[13px] text-slate-600">
                          <span>Đang hiện {num(limit)} / {num(openRows.length)} yêu cầu đang chờ · </span>
                          <button type="button" onClick={() => setLimit((n) => n + 100)} className="font-semibold text-[#2D8952] hover:underline">
                            Xem thêm 100
                          </button>
                          <span className="mx-1.5 text-slate-300">|</span>
                          <button type="button" onClick={() => setLimit(openRows.length)} className="font-semibold text-slate-700 hover:underline">
                            Hiện tất cả
                          </button>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

type ExistingPreview = {
  keyword: string;
  watchItemId: string;
  existingKeyword: string;
  lastRunId: string | null;
  lastFinishedAt: string | null;
  asinCount: number | null;
  isFresh: boolean;
  openBy: string | null;
};

type KeywordPreviewResult = {
  freshKeywords: string[];
  existingKeywords: ExistingPreview[];
  mergedInBatch: Array<{ keyword: string; into: string }>;
};

function AddRequestDialog({
  queue,
  onClose,
  onSent,
}: {
  queue: ScanQueueInfo | undefined;
  onClose: () => void;
  onSent: (text: string) => void;
}) {
  const [mode, setMode] = useState<"combo" | "text">("text");
  const [taxonomy, setTaxonomy] = useState<TaxonomyEntry[] | null>(null);
  const [watchItems, setWatchItems] = useState<WatchItem[] | null>(null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<KeywordPreviewResult | null>(null);
  // "history" = load kết quả cũ; "recrawl" = đưa vào hàng chờ quét lại
  const [choices, setChoices] = useState<Record<string, "history" | "recrawl">>({});
  const [checked, setChecked] = useState<Set<string>>(() => new Set());
  const [fbm, setFbm] = useNichePref("nicheScanFbm", false);
  const keywords = useMemo(() => parseKeywords(text, fbm), [text, fbm]);
  const tooMany = keywords.length > MAX_KEYWORDS;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function loadWatchItems(): Promise<WatchItem[]> {
    const body = await json<{ items: WatchItem[] }>(
      await fetch("/api/niche-research/watch", { cache: "no-store" }),
      "Không tải được danh sách ngách.",
    );
    setWatchItems(body.items);
    return body.items;
  }

  useEffect(() => {
    if (mode !== "combo" || (taxonomy && watchItems)) return;
    let cancelled = false;
    Promise.all([
      loadTaxonomyOnce(),
      fetch("/api/niche-research/watch", { cache: "no-store" }).then((r) =>
        json<{ items: WatchItem[] }>(r, "Không tải được danh sách ngách."),
      ),
    ])
      .then(([t, w]) => {
        if (cancelled) return;
        setTaxonomy(t);
        setWatchItems(w.items);
      })
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [mode, taxonomy, watchItems]);

  async function finalSubmit(historyIds: string[] = [], recrawlIds: string[] = []) {
    const res = await json<{
      created: number;
      reused?: number;
      already: number;
      mergedInBatch?: Array<{ keyword: string; into: string }>;
      alreadyOpen?: Array<{ keyword: string; existingKeyword: string; requestedByName: string }>;
    }>(
      await sendJson(API, { keywords, historyIds, recrawlIds }),
      "Không gửi được yêu cầu quét.",
    );
    const parts = [`+${num(res.created)} cụm vào hàng chờ`];
    if (res.reused) parts.push(`${num(res.reused)} cụm load lịch sử`);
    if (res.mergedInBatch?.length) {
      const sample = res.mergedInBatch.slice(0, 2).map((m) => `“${m.keyword}” → “${m.into}”`).join(", ");
      const more = res.mergedInBatch.length > 2 ? ` (+${res.mergedInBatch.length - 2})` : "";
      parts.push(`gộp trùng trong đợt: ${sample}${more}`);
    }
    if (res.alreadyOpen?.length) {
      const sample = res.alreadyOpen
        .slice(0, 2)
        .map((a) => (a.keyword === a.existingKeyword ? `“${a.keyword}” (${a.requestedByName})` : `“${a.keyword}” → “${a.existingKeyword}” (${a.requestedByName})`))
        .join(", ");
      const more = res.alreadyOpen.length > 2 ? ` (+${res.alreadyOpen.length - 2})` : "";
      parts.push(`đang chờ trong hàng: ${sample}${more}`);
    } else if (res.already && !res.mergedInBatch?.length) {
      parts.push(`${num(res.already)} đã có sẵn`);
    }
    if (res.created > 0) parts.push("xong cả lần gửi sẽ nhắn Lark");
    onSent(parts.join(" · "));
  }

  async function submit() {
    if (!keywords.length || tooMany || sending) return;
    setSending(true);
    setError(null);
    try {
      if (!preview) {
        const check = await json<KeywordPreviewResult>(
          await sendJson(API, { keywords, preview: true }),
          "Không kiểm tra được danh sách cụm từ.",
        );
        if (check.existingKeywords.length > 0) {
          const initial: Record<string, "history" | "recrawl"> = {};
          for (const item of check.existingKeywords) {
            // Có lịch sử thì mặc định chọn Load lịch sử để tránh quét lại trùng lặp
            initial[item.watchItemId] = item.lastRunId ? "history" : "recrawl";
          }
          setChoices(initial);
          setChecked(new Set());
          setPreview(check);
          setSending(false);
          return;
        }
        await finalSubmit();
        return;
      }
      const historyIds: string[] = [];
      const recrawlIds: string[] = [];
      for (const item of preview.existingKeywords) {
        if (!item.lastRunId || item.openBy) continue;
        if (choices[item.watchItemId] === "recrawl") recrawlIds.push(item.watchItemId);
        else historyIds.push(item.watchItemId);
      }
      await finalSubmit(historyIds, recrawlIds);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSending(false);
    }
  }

  const minutes = queue && queue.lanes > 0 ? Math.ceil((keywords.length * queue.runMinutes) / queue.lanes) : null;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/40 p-4 pt-[7vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="add-request-title" className={`w-full rounded-xl bg-white shadow-2xl ${mode === "combo" ? "max-w-4xl" : preview && preview.existingKeywords.length > 1 ? "max-w-3xl" : "max-w-2xl"}`}>
        <div className="flex items-center gap-2 rounded-t-xl bg-[#2D8952] px-4 py-3 text-white">
          <PaperPlaneTiltIcon size={18} weight="bold" aria-hidden="true" />
          <h2 id="add-request-title" className="text-[15px] font-bold">
            Thêm yêu cầu quét
          </h2>
          <button type="button" onClick={onClose} aria-label="Đóng" className="ml-auto rounded-md p-1 hover:bg-white/15">
            <XIcon size={16} weight="bold" />
          </button>
        </div>
        <div className="flex gap-1 border-b border-slate-200 px-4 pt-3" role="tablist">
          {([
            ["text", "Gõ cụm từ"],
            ["combo", "Ghép ngách × phôi"],
          ] as const).map(([m, label]) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              onClick={() => {
                setMode(m);
                setError(null);
              }}
              className={`-mb-px rounded-t-md border-b-2 px-3 py-1.5 text-[13px] font-semibold ${mode === m ? "border-[#2D8952] text-[#2D8952]" : "border-transparent text-slate-500 hover:text-slate-800"}`}
            >
              {label}
            </button>
          ))}
          {(mode === "combo" || !preview) && (
            <div className="mb-1.5 ml-auto inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-[13px]" role="group" aria-label="Kiểu quét">
              {([
                [false, "Thường", "Tìm đúng cụm đã nhập"],
                [true, "FBM", "Tự thêm personalized vào đầu mỗi cụm"],
              ] as const).map(([value, label, title]) => (
                <button
                  key={label}
                  type="button"
                  title={title}
                  aria-pressed={fbm === value}
                  disabled={sending}
                  onClick={() => setFbm(value)}
                  className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${fbm === value ? "bg-[#2D8952] text-white" : "text-slate-700 hover:text-slate-900"}`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
        {mode === "combo" ? (
          <div className="p-4">
            {error && <p role="alert" className="mb-2 text-[13px] font-semibold text-rose-700">{error}</p>}
            {taxonomy && watchItems ? (
              <AddNichePanel
                modes={["combo"]}
                fbm={fbm}
                taxonomy={taxonomy}
                items={watchItems}
                onAdded={loadWatchItems}
                onNotice={(tone, msg) => (tone === "ok" ? onSent(msg) : setError(msg))}
              />
            ) : (
              !error && <p className="py-6 text-center text-[13px] text-slate-500">Đang tải danh sách ngách…</p>
            )}
          </div>
        ) : preview && preview.existingKeywords.length === 1 && preview.freshKeywords.length === 0 ? (() => {
          const item = preview.existingKeywords[0];
          const dtLabel = item.lastFinishedAt
            ? new Date(item.lastFinishedAt).toLocaleString("vi-VN", {
              dateStyle: "short",
              timeStyle: "short",
              timeZone: "Asia/Ho_Chi_Minh",
            })
            : null;
          const runSingle = async (action: "history" | "recrawl") => {
            if (sending) return;
            setSending(true);
            setError(null);
            try {
              if (action === "history" && item.lastRunId) await finalSubmit([item.watchItemId], []);
              else await finalSubmit([], [item.watchItemId]);
            } catch (e) {
              setError(e instanceof Error ? e.message : String(e));
              setSending(false);
            }
          };
          return (
            <div className="rounded-b-xl p-4">
              <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
                <div className="min-w-0">
                  <div className="truncate text-[14px] font-bold text-slate-900">
                    {item.keyword}
                    {item.existingKeyword !== item.keyword && (
                      <span className="ml-1.5 text-[12px] font-normal text-slate-500">→ {item.existingKeyword}</span>
                    )}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[12px] tabular-nums text-slate-500">
                    {dtLabel ? (
                      <span>
                        Quét {dtLabel}
                        {item.asinCount != null ? ` · ${num(item.asinCount)} ASIN` : ""}
                      </span>
                    ) : (
                      <span>Chưa có kết quả hoàn tất</span>
                    )}
                    {item.openBy && (
                      <span className="font-semibold text-amber-700">· Đang chờ ({item.openBy})</span>
                    )}
                  </div>
                </div>
                {item.lastRunId && (
                  <a
                    href={`/niche-research?run=${item.lastRunId}`}
                    target="_blank"
                    rel="noreferrer"
                    className="shrink-0 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[12px] font-semibold text-[#2D8952] hover:border-[#2D8952]"
                  >
                    Xem ↗
                  </a>
                )}
              </div>
              {error && <p role="alert" className="mt-2 text-[13px] font-semibold text-rose-700">{error}</p>}
              <div className="mt-3 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPreview(null);
                    setError(null);
                  }}
                  disabled={sending}
                  className="inline-flex min-h-9 items-center rounded-lg border border-slate-300 bg-white px-3 text-[13px] font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Quay lại
                </button>
                <div className="ml-auto flex items-center gap-2">
                  {item.lastRunId && !item.openBy && (
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => void runSingle("history")}
                      className="inline-flex min-h-9 items-center rounded-lg bg-[#2D8952] px-3.5 text-[13px] font-semibold text-white hover:bg-[#236E41] disabled:opacity-50"
                    >
                      {sending ? "Đang xử lý…" : "Load lịch sử"}
                    </button>
                  )}
                  {!item.openBy && (
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => void runSingle("recrawl")}
                      className="inline-flex min-h-9 items-center rounded-lg bg-sky-600 px-3.5 text-[13px] font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
                    >
                      Quét lại
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })() : preview ? (
          <div className="rounded-b-xl p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-[13px] text-amber-950">
              <span>
                <b>{num(preview.existingKeywords.length)} cụm đã có</b>
                {preview.freshKeywords.length > 0 && ` · ${num(preview.freshKeywords.length)} cụm mới`}
              </span>
              <span className="text-[12px] text-amber-800">Chọn Load lịch sử hoặc Quét lại</span>
            </div>
            {preview.existingKeywords.length > 1 && (() => {
              const selectableIds = preview.existingKeywords
                .filter((item) => Boolean(item.lastRunId && !item.openBy))
                .map((item) => item.watchItemId);
              const allChecked = selectableIds.length > 0 && selectableIds.every((id) => checked.has(id));
              const targetIds = checked.size > 0 ? selectableIds.filter((id) => checked.has(id)) : selectableIds;
              const applyBulk = (nextMode: "history" | "recrawl") => {
                const next = { ...choices };
                for (const id of targetIds) next[id] = nextMode;
                setChoices(next);
              };
              return (
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[12px]">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-slate-700">
                    <input
                      type="checkbox"
                      checked={allChecked}
                      disabled={selectableIds.length === 0}
                      onChange={(e) => setChecked(e.target.checked ? new Set(selectableIds) : new Set())}
                      className="size-4 rounded border-slate-300 accent-[#2D8952]"
                    />
                    <span>
                      {checked.size > 0 ? `Đã chọn ${num(checked.size)}/${num(selectableIds.length)}` : `Chọn tất cả (${num(selectableIds.length)})`}
                    </span>
                  </label>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      disabled={targetIds.length === 0}
                      onClick={() => applyBulk("history")}
                      className="rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                    >
                      {checked.size > 0 ? `Load lịch sử (${num(targetIds.length)})` : "Tất cả: Load lịch sử"}
                    </button>
                    <button
                      type="button"
                      disabled={targetIds.length === 0}
                      onClick={() => applyBulk("recrawl")}
                      className="rounded-md border border-sky-300 bg-sky-50 px-2.5 py-1 font-semibold text-sky-800 hover:bg-sky-100 disabled:opacity-50"
                    >
                      {checked.size > 0 ? `Quét lại (${num(targetIds.length)})` : "Tất cả: Quét lại"}
                    </button>
                  </div>
                </div>
              );
            })()}
            <ul className="mt-2 max-h-[55vh] divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
              {preview.existingKeywords.map((item) => {
                const modeChoice = choices[item.watchItemId] ?? "history";
                const showCheckbox = preview.existingKeywords.length > 1 && Boolean(item.lastRunId && !item.openBy);
                const isChecked = checked.has(item.watchItemId);
                const dateLabel = item.lastFinishedAt
                  ? new Date(item.lastFinishedAt).toLocaleString("vi-VN", {
                    dateStyle: "short",
                    timeStyle: "short",
                    timeZone: "Asia/Ho_Chi_Minh",
                  })
                  : null;
                return (
                  <li key={item.watchItemId} className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[13px] ${isChecked ? "bg-emerald-50/40" : ""}`}>
                    <div className="flex min-w-0 flex-1 items-start gap-2.5">
                      {showCheckbox && (
                        <input
                          type="checkbox"
                          checked={isChecked}
                          aria-label={`Chọn ${item.keyword}`}
                          onChange={(e) =>
                            setChecked((cur) => {
                              const next = new Set(cur);
                              if (e.target.checked) next.add(item.watchItemId);
                              else next.delete(item.watchItemId);
                              return next;
                            })
                          }
                          className="mt-0.5 size-4 shrink-0 cursor-pointer rounded border-slate-300 accent-[#2D8952]"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5 font-semibold text-slate-900">
                          <span>{item.keyword}</span>
                          {item.existingKeyword !== item.keyword && (
                            <span className="text-[12px] font-normal text-slate-500">→ {item.existingKeyword}</span>
                          )}
                          {item.isFresh && (
                            <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                              Mới (≤ 3 ngày)
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[12px] text-slate-500">
                          {dateLabel ? (
                            <span>
                              Quét {dateLabel}
                              {item.asinCount != null ? ` · ${num(item.asinCount)} ASIN` : ""}
                            </span>
                          ) : (
                            <span>Chưa có kết quả hoàn tất</span>
                          )}
                          {item.lastRunId && (
                            <a
                              href={`/niche-research?run=${item.lastRunId}`}
                              target="_blank"
                              rel="noreferrer"
                              className="font-semibold text-[#2D8952] hover:underline"
                            >
                              Xem
                            </a>
                          )}
                        </div>
                      </div>
                    </div>
                    {item.openBy ? (
                      <span className="rounded-md bg-amber-100 px-2 py-1 text-[12px] font-semibold text-amber-800">
                        Đang chờ ({item.openBy})
                      </span>
                    ) : item.lastRunId ? (
                      <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[12px]" role="group">
                        <button
                          type="button"
                          onClick={() => setChoices((c) => ({ ...c, [item.watchItemId]: "history" }))}
                          className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${modeChoice === "history"
                              ? "bg-[#2D8952] text-white"
                              : "text-slate-600 hover:text-slate-900"
                            }`}
                        >
                          Load lịch sử
                        </button>
                        <button
                          type="button"
                          onClick={() => setChoices((c) => ({ ...c, [item.watchItemId]: "recrawl" }))}
                          className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${modeChoice === "recrawl"
                              ? "bg-sky-600 text-white"
                              : "text-slate-600 hover:text-slate-900"
                            }`}
                        >
                          Quét lại
                        </button>
                      </div>
                    ) : (
                      <span className="rounded-md bg-slate-100 px-2 py-1 text-[12px] font-medium text-slate-600">
                        Sẽ quét mới
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
            {error && <p role="alert" className="mt-2 text-[13px] font-semibold text-rose-700">{error}</p>}
            <div className="mt-3 flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setPreview(null);
                  setError(null);
                }}
                disabled={sending}
                className="inline-flex min-h-10 items-center rounded-lg border border-slate-300 bg-white px-3 text-[13px] font-semibold text-slate-700 hover:bg-slate-50"
              >
                Quay lại sửa
              </button>
              <button
                type="button"
                onClick={() => void submit()}
                disabled={sending}
                className="ml-auto inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-[#2D8952] px-4 text-[14px] font-semibold text-white hover:bg-[#236E41] disabled:cursor-not-allowed disabled:bg-slate-300"
              >
                <PaperPlaneTiltIcon size={16} weight="bold" aria-hidden="true" />
                {sending ? "Đang gửi…" : "Xác nhận gửi"}
              </button>
            </div>
          </div>
        ) : (
          <div className="rounded-b-xl p-4">
            <textarea
              autoFocus
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void submit();
              }}
              rows={8}
              aria-label="Cụm từ cần quét, mỗi dòng một cụm"
              placeholder={"fishing dad shirt\nnurse christmas ornament\nhummingbird mug"}
              className="block w-full resize-y rounded-lg border border-slate-300 px-3 py-2 font-mono text-[13px] text-slate-900 placeholder:text-slate-400 focus:border-[#2D8952] focus:outline-none focus:ring-2 focus:ring-[#BFDBFE]"
            />
            {keywords.length > 0 && (
              <div className="mt-2 flex max-h-24 flex-wrap gap-1 overflow-y-auto" aria-label="Cụm sẽ gửi">
                {keywords.slice(0, 60).map((k) => (
                  <span key={k} className="rounded-full bg-[#ECFDF5] px-2 py-0.5 text-[12px] font-medium text-[#1E40AF]">
                    {k}
                  </span>
                ))}
                {keywords.length > 60 && <span className="px-1 text-[12px] text-slate-500">+{num(keywords.length - 60)}</span>}
              </div>
            )}
            {error && <p role="alert" className="mt-2 text-[13px] font-semibold text-rose-700">{error}</p>}
            <div className="mt-3 flex items-center gap-3">
              <span className={`text-[13px] tabular-nums ${tooMany ? "font-semibold text-rose-700" : "text-slate-500"}`}>
                {tooMany ? `${num(keywords.length)}/${MAX_KEYWORDS} — quá nhiều` : keywords.length ? `${num(keywords.length)} cụm${minutes ? ` · ~${shortEta(minutes)}` : ""}` : "Mỗi dòng một cụm · ⌘/Ctrl+Enter"}
              </span>
              <button
                type="button"
                onClick={() => void submit()}
                disabled={sending || !keywords.length || tooMany}
                className="ml-auto inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-[#2D8952] px-4 text-[14px] font-semibold text-white hover:bg-[#236E41] disabled:cursor-not-allowed disabled:bg-slate-300"
              >
                <PaperPlaneTiltIcon size={16} weight="bold" aria-hidden="true" />
                {sending ? "Đang gửi…" : `Gửi${keywords.length ? ` (${num(keywords.length)})` : ""}`}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
