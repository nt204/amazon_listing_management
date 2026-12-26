"use client";

// Trang "New Releases" (mục con của Nghiên cứu ngách): máy quét lấy top 100 Amazon Hot New Releases của từng danh mục
// mỗi tuần, chỉ giữ ASIN POD có design quote/text/art (lib/niche-research/new-releases-store.ts). Trái: danh sách danh
// mục; phải: ASIN POD của lượt gần nhất (lưới ảnh / bảng), đánh dấu ASIN mới vào top so với tuần trước.
import { Fragment, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowClockwiseIcon,
  ArrowSquareOutIcon,
  CalendarBlankIcon,
  CaretDownIcon,
  CaretLeftIcon,
  CaretRightIcon,
  CheckCircleIcon,
  CircleNotchIcon,
  ClockIcon,
  HeartIcon,
  PlusIcon,
  SparkleIcon,
  SquaresFourIcon,
} from "@phosphor-icons/react";
import type { NrCategory, NrRunView } from "@/lib/niche-research/new-releases-store";
import { normalizeFulfillment, type NicheResearchRow } from "@/lib/niche-research/types";
import { rowListingDays } from "@/lib/niche-research/asin-age";
import { parentSales } from "@/lib/niche-research/sales-basis";
import { useFavoriteAsins } from "@/lib/niche-research/use-favorite-asins";
import { AsinDetailsDialog } from "./asin-details-dialog";
import { decodeEntities, DESIGN_LABELS, GROUP_HELP, listingMonth, salesDisplay } from "./product-columns";
import { useProductView } from "./product-grid";
import {
  ago,
  cardCls,
  clock,
  fullTime,
  json,
  NoticeBar,
  num,
  NicheChristmasShell,
  pageCls,
  SearchBox,
  Segmented,
  sendJson,
  theadCls,
  TZ,
  useAutoReload,
  type Notice,
} from "./scan-ui";

const API = "/api/niche-research/new-releases";
const NEW_LISTING_DAYS = 120;
const fmt = (n: number | null | undefined) => (n == null ? "–" : Math.round(n).toLocaleString("en-US"));

function categoryStatus(c: NrCategory, now: number): { text: string; tone: string } {
  if (c.running) return { text: "Đang quét", tone: "bg-blue-100 text-blue-700" };
  if (c.priorityAt) return { text: "Chờ quét lại", tone: "bg-amber-100 text-amber-800" };
  if (!c.lastRunAt) return { text: c.active ? "Chưa quét" : "Đã tắt", tone: "bg-slate-100 text-slate-500" };
  if (c.lastStatus === "failed") return { text: `Lỗi ${ago(c.lastRunAt, now)}`, tone: "bg-rose-100 text-rose-700" };
  return { text: ago(c.lastRunAt, now), tone: "bg-emerald-50 text-emerald-700" };
}

const amazonDp = (asin: string) => `https://www.amazon.com/dp/${asin}`;

/** Màu theo cấp độ cây danh mục: giúp nhìn lướt là phân biệt ngay mục cha / con / cháu. */
const DEPTH_STYLES = [
  { line: "bg-emerald-400", branch: "bg-emerald-400", dot: "bg-emerald-500", rowBg: "bg-white", title: "text-slate-900" },
  { line: "bg-sky-400", branch: "bg-sky-400", dot: "bg-sky-500", rowBg: "bg-sky-50/35", title: "text-sky-950" },
  { line: "bg-violet-400", branch: "bg-violet-400", dot: "bg-violet-500", rowBg: "bg-violet-50/35", title: "text-violet-950" },
  { line: "bg-amber-400", branch: "bg-amber-400", dot: "bg-amber-500", rowBg: "bg-amber-50/35", title: "text-amber-950" },
  { line: "bg-rose-400", branch: "bg-rose-400", dot: "bg-rose-500", rowBg: "bg-rose-50/35", title: "text-rose-950" },
] as const;

/** Dòng phụ dưới tên danh mục con: chỉ hiện danh mục cha trung gian (vì tổng department đã làm tiêu đề nhóm). */
function subCategoryParent(c: NrCategory): string {
  const parts = c.path.split(" > ");
  const mid = parts.slice(1, -1).join(" › ");
  return mid;
}

export function NewReleasesView() {
  const [categories, setCategories] = useState<NrCategory[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [run, setRun] = useState<NrRunView | null>(null);
  /** Khoá "danh mục:lượt" của dữ liệu đã tải xong — khác khoá đang chọn = đang tải. */
  const [loadedKey, setLoadedKey] = useState("");
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  const [checkedNodes, setCheckedNodes] = useState<Set<string>>(() => new Set());
  const [expandedDepts, setExpandedDepts] = useState<Set<string>>(() => new Set());
  const [addOpen, setAddOpen] = useState(false);
  const [addName, setAddName] = useState("");
  const [addUrl, setAddUrl] = useState("");
  const [addBusy, setAddBusy] = useState(false);
  const [asinDetails, setAsinDetails] = useState<NicheResearchRow | null>(null);
  const asinDialog = useRef<HTMLDialogElement>(null);
  const [view, setView] = useProductView();
  const [fulfillmentFilter, setFulfillmentFilter] = useState<"all" | "FBA" | "FBM">("all");
  const [reloadKey, reload] = useAutoReload(60_000);
  const [now, setNow] = useState(0);
  const [selectedDate, setSelectedDate] = useState("");
  const [availableDates, setAvailableDates] = useState<string[]>([]);
  const todayIso = useMemo(() => new Date().toLocaleDateString("en-CA", { timeZone: TZ }), []);

  useEffect(() => {
    let cancelled = false;
    const qs = selectedDate ? `?date=${selectedDate}` : "";
    fetch(`${API}${qs}`)
      .then((res) =>
        json<{
          categories: NrCategory[];
          dates?: string[];
          defaultNodeId?: string | null;
          defaultRun?: NrRunView | null;
        }>(res, "Không tải được danh mục New Releases."),
      )
      .then(({ categories: list, dates, defaultNodeId, defaultRun }) => {
        if (cancelled) return;
        setCategories(list);
        if (dates) setAvailableDates(dates);
        setNow(Date.now());
        const fallbackId = defaultNodeId ?? list.find((c) => c.kept != null)?.nodeId ?? list[0]?.nodeId ?? null;
        setSelected((current) => {
          const next = current ?? fallbackId;
          if (!current && next && next === defaultNodeId && defaultRun !== undefined) {
            const cat = list.find((c) => c.nodeId === next);
            setRun(defaultRun);
            setLoadedKey(`${next}:${selectedDate}:${cat?.lastRunId ?? ""}`);
          }
          return next;
        });
      })
      .catch((error) => !cancelled && setNotice({ tone: "error", text: error.message }));
    return () => {
      cancelled = true;
    };
  }, [reloadKey, selectedDate]);

  const current = categories?.find((c) => c.nodeId === selected) ?? null;
  const lastRunId = current?.lastRunId ?? null;

  const runKey = selected ? `${selected}:${selectedDate}:${lastRunId ?? ""}` : "";
  const runLoading = !!runKey && runKey !== loadedKey;
  useEffect(() => {
    if (!selected) return;
    let cancelled = false;
    const key = `${selected}:${selectedDate}:${lastRunId ?? ""}`;
    const qs = selectedDate ? `&date=${selectedDate}` : "";
    fetch(`${API}?node=${selected}${qs}`)
      .then((res) => json<{ run: NrRunView | null }>(res, "Không tải được ASIN của danh mục."))
      .then(({ run: data }) => !cancelled && setRun(data))
      .catch((error) => !cancelled && setNotice({ tone: "error", text: error.message }))
      .finally(() => !cancelled && setLoadedKey(key));
    return () => {
      cancelled = true;
    };
    // lastRunId: lượt mới xong thì tải lại ASIN
  }, [selected, selectedDate, lastRunId]);

  const filteredCategories = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return (categories ?? []).filter((c) => !q || c.name.toLowerCase().includes(q) || c.path.toLowerCase().includes(q));
  }, [categories, deferredQuery]);

  const groupedCategories = useMemo(() => {
    const map = new Map<string, NrCategory[]>();
    for (const c of filteredCategories) {
      const dept = c.department || "Tuỳ chỉnh";
      const list = map.get(dept);
      if (list) list.push(c);
      else map.set(dept, [c]);
    }
    return Array.from(map.entries()).map(([department, items]) => ({
      department,
      items: [...items].sort((a, b) => {
        const ap = a.path.split(" > ");
        const bp = b.path.split(" > ");
        const len = Math.min(ap.length, bp.length);
        for (let i = 0; i < len; i++) {
          const cmp = ap[i].localeCompare(bp[i]);
          if (cmp !== 0) return cmp;
        }
        return ap.length - bp.length;
      }),
      podTotal: items.reduce((s, c) => s + (c.kept ?? 0), 0),
    }));
  }, [filteredCategories]);

  const toggleDeptCollapse = useCallback((dept: string) => {
    setExpandedDepts((prev) => {
      const next = new Set(prev);
      if (next.has(dept)) next.delete(dept);
      else next.add(dept);
      return next;
    });
  }, []);

  const toggleDeptCheck = useCallback((items: NrCategory[]) => {
    setCheckedNodes((prev) => {
      const next = new Set(prev);
      const allChecked = items.length > 0 && items.every((c) => next.has(c.nodeId));
      for (const c of items) {
        if (allChecked) next.delete(c.nodeId);
        else next.add(c.nodeId);
      }
      return next;
    });
  }, []);

  const summary = useMemo(() => {
    const list = categories ?? [];
    return {
      total: list.length,
      scanned: list.filter((c) => c.kept != null).length,
      waiting: list.filter((c) => c.active && (c.kept == null || c.priorityAt)).length,
      pod: list.reduce((sum, c) => sum + (c.kept ?? 0), 0),
    };
  }, [categories]);

  const newSet = useMemo(() => new Set(run?.newAsins ?? []), [run]);
  const rows = useMemo(() => {
    if (!run || run.nodeId !== selected) return [];
    return [...run.rows].sort((a, b) => a.hit.position - b.hit.position);
  }, [run, selected]);

  const filteredRows = useMemo(() => {
    if (fulfillmentFilter === "all") return rows;
    return rows.filter((r) => normalizeFulfillment(r.metrics?.fulfillment ?? "") === fulfillmentFilter);
  }, [rows, fulfillmentFilter]);

  const scanNodes = useCallback(
    async (nodeIds: string[], opts?: { clearChecked?: boolean; label?: string }) => {
      if (!nodeIds.length) return;
      setBusy(true);
      try {
        await json(await sendJson(API, { nodes: nodeIds, scanNow: true }, "PATCH"), "Không đưa được danh mục lên đầu hàng chờ.");
        const text =
          nodeIds.length === 1 && opts?.label
            ? `Đã đưa "${opts.label}" lên đầu hàng chờ.`
            : `Đã đưa ${nodeIds.length} danh mục lên đầu hàng chờ.`;
        setNotice({ tone: "ok", text });
        if (opts?.clearChecked) setCheckedNodes(new Set());
        reload();
      } catch (error) {
        setNotice({ tone: "error", text: error instanceof Error ? error.message : String(error) });
      } finally {
        setBusy(false);
      }
    },
    [reload],
  );

  const scanNow = useCallback(() => {
    if (!current) return;
    return scanNodes([current.nodeId], { label: current.name });
  }, [current, scanNodes]);

  const toggleNode = useCallback((nodeId: string) => {
    setCheckedNodes((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  }, []);

  const allFilteredChecked =
    filteredCategories.length > 0 && filteredCategories.every((c) => checkedNodes.has(c.nodeId));

  const toggleAllFiltered = useCallback(() => {
    setCheckedNodes((prev) => {
      const next = new Set(prev);
      if (filteredCategories.length > 0 && filteredCategories.every((c) => next.has(c.nodeId))) {
        for (const c of filteredCategories) next.delete(c.nodeId);
      } else {
        for (const c of filteredCategories) next.add(c.nodeId);
      }
      return next;
    });
  }, [filteredCategories]);

  const handleAddCategory = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!addName.trim() || !addUrl.trim()) return;
      setAddBusy(true);
      try {
        const res = await json<{ category: NrCategory; created: boolean }>(
          await sendJson(API, { name: addName.trim(), url: addUrl.trim(), scanNow: true }, "POST"),
          "Không thêm được danh mục.",
        );
        setSelected(res.category.nodeId);
        setAddName("");
        setAddUrl("");
        setAddOpen(false);
        setNotice({
          tone: "ok",
          text: res.created
            ? `Đã thêm "${res.category.name}" và đưa vào hàng chờ quét.`
            : `Danh mục "${res.category.name}" đã có — đã đưa lên đầu hàng chờ quét.`,
        });
        reload();
      } catch (error) {
        setNotice({ tone: "error", text: error instanceof Error ? error.message : String(error) });
      } finally {
        setAddBusy(false);
      }
    },
    [addName, addUrl, reload],
  );

  const openAsinDetails = useCallback((row: NicheResearchRow) => {
    setAsinDetails(row);
    asinDialog.current?.showModal();
  }, []);

  const showRun = run && run.nodeId === selected ? run : null;

  return (
    <NicheChristmasShell>
    <div className={pageCls}>
      <div className="flex flex-wrap items-center justify-between gap-3 px-1 pb-7 pt-0 text-white plain:pb-3! plain:text-slate-900 sm:px-0 sm:pb-12 sm:pt-0 min-[1500px]:pb-[82px]">
        <h1 className="text-[22px]/[28px] font-bold tracking-tight text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.65)] plain:text-slate-900 plain:drop-shadow-none sm:text-[27px]/[34px]">New Releases</h1>
        <div className="flex flex-wrap items-center gap-2">
          <div
            data-tour="nr-fulfillment-filter"
            role="group"
            aria-label="Lọc theo FBA hoặc FBM"
            className="inline-flex h-9 items-center gap-0.5 rounded-lg border border-slate-200 bg-white p-0.5 text-[13px] font-semibold shadow-2xs"
          >
            {(
              [
                {
                  id: "all",
                  label: "Tất cả",
                  activeCls: "bg-slate-800 text-white shadow-xs",
                  idleCls: "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
                },
                {
                  id: "FBA",
                  label: "FBA",
                  activeCls: "bg-sky-600 text-white shadow-xs",
                  idleCls: "text-sky-700 hover:bg-sky-50",
                },
                {
                  id: "FBM",
                  label: "FBM",
                  activeCls: "bg-violet-600 text-white shadow-xs",
                  idleCls: "text-violet-700 hover:bg-violet-50",
                },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={fulfillmentFilter === opt.id}
                onClick={() => setFulfillmentFilter(opt.id)}
                className={`h-full rounded-md px-3 transition-colors ${
                  fulfillmentFilter === opt.id ? opt.activeCls : opt.idleCls
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <div data-tour="nr-date-picker">
            <DatePickerPopover
              value={selectedDate}
              maxDate={todayIso}
              availableDates={availableDates}
              onChange={setSelectedDate}
            />
          </div>
          <button
            type="button"
            onClick={() => setAddOpen((v) => !v)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#2D8952] to-indigo-600 px-3.5 font-semibold text-white shadow-xs hover:from-[#236E41] hover:to-indigo-700"
          >
            <PlusIcon size={16} weight="bold" /> Thêm danh mục
          </button>
        </div>
      </div>

      {addOpen && (
        <form onSubmit={handleAddCategory} className={`${cardCls} flex flex-wrap items-end gap-3 p-4`}>
          <label className="min-w-[200px] flex-1 space-y-1">
            <span className="block text-[12px] font-semibold text-slate-600">Tên danh mục</span>
            <input
              type="text"
              required
              value={addName}
              onChange={(e) => setAddName(e.target.value)}
              placeholder="vd: Graphic Tees"
              className="h-9 w-full rounded-lg border border-slate-300 px-3 text-[14px] focus-visible:outline-2 focus-visible:outline-[#2D8952]"
            />
          </label>
          <label className="min-w-[280px] flex-[2] space-y-1">
            <span className="block text-[12px] font-semibold text-slate-600">Link Amazon New Releases</span>
            <input
              type="url"
              required
              value={addUrl}
              onChange={(e) => setAddUrl(e.target.value)}
              placeholder="https://www.amazon.com/gp/new-releases/fashion/9056985011"
              className="h-9 w-full rounded-lg border border-slate-300 px-3 text-[14px] focus-visible:outline-2 focus-visible:outline-[#2D8952]"
            />
          </label>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={addBusy || !addName.trim() || !addUrl.trim()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2D8952] px-3.5 font-semibold text-white hover:bg-[#236E41] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {addBusy ? "Đang thêm…" : "Thêm & quét"}
            </button>
            <button
              type="button"
              onClick={() => setAddOpen(false)}
              className="inline-flex h-9 items-center rounded-lg border border-slate-300 bg-white px-3 font-semibold text-slate-700 hover:bg-slate-50"
            >
              Huỷ
            </button>
          </div>
        </form>
      )}

      <NoticeBar notice={notice} onClose={() => setNotice(null)} />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="flex items-center justify-between rounded-xl border border-slate-200/90 bg-white px-4 py-3.5 shadow-2xs">
          <div>
            <p className="text-[12px] font-medium text-slate-500">Danh mục</p>
            <p className="mt-0.5 text-[24px]/[30px] font-bold tracking-tight tabular-nums text-slate-900">{num(summary.total)}</p>
          </div>
          <span className="flex size-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600 ring-1 ring-blue-100">
            <SquaresFourIcon size={20} weight="duotone" aria-hidden="true" />
          </span>
        </div>
        <div className="flex items-center justify-between rounded-xl border border-slate-200/90 bg-white px-4 py-3.5 shadow-2xs">
          <div>
            <p className="text-[12px] font-medium text-slate-500">Đã quét</p>
            <p className="mt-0.5 text-[24px]/[30px] font-bold tracking-tight tabular-nums text-slate-900">{num(summary.scanned)}</p>
          </div>
          <span className="flex size-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 ring-1 ring-emerald-100">
            <CheckCircleIcon size={20} weight="duotone" aria-hidden="true" />
          </span>
        </div>
        <div className="flex items-center justify-between rounded-xl border border-slate-200/90 bg-white px-4 py-3.5 shadow-2xs">
          <div>
            <p className="text-[12px] font-medium text-slate-500">Chờ quét</p>
            <p className="mt-0.5 text-[24px]/[30px] font-bold tracking-tight tabular-nums text-slate-900">{num(summary.waiting)}</p>
          </div>
          <span className="flex size-10 items-center justify-center rounded-xl bg-amber-50 text-amber-600 ring-1 ring-amber-100">
            <ClockIcon size={20} weight="duotone" aria-hidden="true" />
          </span>
        </div>
        <div className="flex items-center justify-between rounded-xl border border-slate-200/90 bg-white px-4 py-3.5 shadow-2xs">
          <div>
            <p className="text-[12px] font-medium text-slate-500">ASIN POD</p>
            <p className="mt-0.5 text-[24px]/[30px] font-bold tracking-tight tabular-nums text-slate-900">{num(summary.pod)}</p>
          </div>
          <span className="flex size-10 items-center justify-center rounded-xl bg-violet-50 text-violet-600 ring-1 ring-violet-100">
            <SparkleIcon size={20} weight="duotone" aria-hidden="true" />
          </span>
        </div>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
        <aside data-tour="nr-categories" className={`${cardCls} flex max-h-[calc(100vh-80px)] min-h-[320px] flex-col overflow-hidden lg:sticky lg:top-4`}>
          <div className="space-y-2 border-b border-slate-200 bg-slate-50/80 p-3">
            <SearchBox value={query} onChange={setQuery} placeholder="Tìm danh mục" className="w-full" />
            {categories && categories.length > 0 && (
              <div className="flex items-center justify-between gap-2 text-[13px]">
                <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-700 select-none">
                  <input
                    type="checkbox"
                    checked={allFilteredChecked}
                    onChange={toggleAllFiltered}
                    className="size-4 cursor-pointer accent-[#2D8952]"
                  />
                  <span>
                    {checkedNodes.size > 0
                      ? `Đã chọn ${checkedNodes.size}/${categories.length}`
                      : `Chọn tất cả (${filteredCategories.length})`}
                  </span>
                </label>
                {checkedNodes.size > 0 && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => scanNodes(Array.from(checkedNodes), { clearChecked: true })}
                    className="inline-flex h-7 items-center gap-1 rounded-md bg-[#2D8952] px-2.5 text-[12px] font-semibold text-white hover:bg-[#236E41] disabled:opacity-50"
                  >
                    <ArrowClockwiseIcon size={13} weight="bold" />
                    Quét lại ({checkedNodes.size})
                  </button>
                )}
              </div>
            )}
          </div>
          {!categories ? (
            <p className="flex items-center gap-2 p-4 text-slate-500">
              <CircleNotchIcon size={16} className="animate-spin" /> Đang tải…
            </p>
          ) : (
            <ul className="thin-scrollbar flex-1 overflow-y-auto">
              {groupedCategories.map((group) => {
                const isSearching = query.trim().length > 0;
                const open = isSearching || expandedDepts.has(group.department);
                const allDeptChecked = group.items.length > 0 && group.items.every((c) => checkedNodes.has(c.nodeId));
                const someDeptChecked = !allDeptChecked && group.items.some((c) => checkedNodes.has(c.nodeId));
                return (
                  <Fragment key={group.department}>
                    <li
                      className={`sticky top-0 z-10 flex items-center gap-2 border-b px-3 py-2.5 transition-colors ${
                        open
                          ? "border-blue-100 border-l-[3px] border-l-[#2D8952] bg-blue-50 pl-[9px] text-[#1E40AF]"
                          : "border-slate-100 bg-white text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={allDeptChecked}
                        ref={(el) => {
                          if (el) el.indeterminate = someDeptChecked;
                        }}
                        onChange={() => toggleDeptCheck(group.items)}
                        aria-label={`Chọn tất cả ${group.department}`}
                        className="size-4 shrink-0 cursor-pointer accent-[#2D8952]"
                      />
                      <button
                        type="button"
                        onClick={() => toggleDeptCollapse(group.department)}
                        className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
                      >
                        <span className="flex min-w-0 items-center gap-1.5 font-semibold">
                          {open ? (
                            <CaretDownIcon size={13} weight="bold" className="shrink-0 text-[#2D8952]" />
                          ) : (
                            <CaretRightIcon size={13} weight="bold" className="shrink-0 text-slate-400" />
                          )}
                          <span className="truncate text-[13px]">{group.department}</span>
                        </span>
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                            open ? "bg-blue-100 text-[#236E41]" : "bg-slate-100 text-slate-600"
                          }`}
                        >
                          {group.items.length}
                        </span>
                      </button>
                    </li>
                    {open &&
                      group.items.map((c, idx) => {
                        const status = categoryStatus(c, now);
                        const active = c.nodeId === selected;
                        const checked = checkedNodes.has(c.nodeId);
                        const subParent = subCategoryParent(c);
                        const depth = c.path.split(" > ").length > 2 ? 1 : 0;
                        const depthStyle = DEPTH_STYLES[depth];
                        const nextDepth = idx + 1 < group.items.length
                          ? (group.items[idx + 1].path.split(" > ").length > 2 ? 1 : 0)
                          : 0;
                        const isLastAtLevel = nextDepth < depth;
                        return (
                          <li
                            key={c.nodeId}
                            className={`relative flex items-start gap-2 border-b border-slate-100 py-2.5 pr-3 transition-colors duration-150 ${
                              active ? "bg-blue-50/90 shadow-[inset_3px_0_0_#2D8952]" : `${depthStyle.rowBg} hover:bg-slate-50`
                            }`}
                            style={{ paddingLeft: `${16 + depth * 16}px` }}
                          >
                            {/* Đường kẻ cây phân cấp nhiều màu theo cấp cha / con / cháu */}
                            {depth > 0 && (
                              <span aria-hidden className="pointer-events-none absolute inset-y-0 left-0">
                                {Array.from({ length: depth }).map((_, level) => {
                                  const x = 14 + level * 16;
                                  const isOwnBranch = level === depth - 1;
                                  const levelColor = DEPTH_STYLES[Math.min(DEPTH_STYLES.length - 1, level + 1)];
                                  return (
                                    <span key={level}>
                                      <span
                                        className={`absolute top-0 w-[1.5px] ${levelColor.line}`}
                                        style={{
                                          left: `${x}px`,
                                          height: isOwnBranch && isLastAtLevel ? "18px" : "100%",
                                        }}
                                      />
                                      {isOwnBranch && (
                                        <>
                                          <span
                                            className={`absolute top-[18px] h-[1.5px] w-2.5 ${levelColor.branch}`}
                                            style={{ left: `${x}px` }}
                                          />
                                          <span
                                            className={`absolute top-[15.5px] size-1.5 rounded-full ${levelColor.dot}`}
                                            style={{ left: `${x + 7}px` }}
                                          />
                                        </>
                                      )}
                                    </span>
                                  );
                                })}
                              </span>
                            )}
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleNode(c.nodeId)}
                              aria-label={`Chọn ${c.name}`}
                              className="mt-1 size-4 shrink-0 cursor-pointer accent-[#2D8952]"
                            />
                            <button
                              type="button"
                              aria-current={active ? "true" : undefined}
                              onClick={() => setSelected(c.nodeId)}
                              title={c.path}
                              className="flex min-w-0 flex-1 items-start justify-between gap-2 text-left"
                            >
                              <span className="min-w-0">
                                <span className={`flex items-center gap-1.5 truncate font-semibold ${active ? "text-[#236E41]" : depthStyle.title}`}>
                                  {depth === 0 && <span className={`size-1.5 shrink-0 rounded-full ${depthStyle.dot}`} />}
                                  <span className="truncate">{c.name}</span>
                                </span>
                                {subParent && <span className="block truncate text-[11px] text-slate-400">{subParent}</span>}
                              </span>
                              <span className="shrink-0 text-right text-[12px]">
                                {c.kept != null && (
                                  <span className="block font-bold tabular-nums text-slate-900">
                                    {c.kept}
                                    <span className="font-medium text-slate-400"> / {c.totalFound}</span>
                                  </span>
                                )}
                                <span className={`mt-0.5 inline-block rounded-full px-1.5 py-0.5 text-[11px] font-medium ${status.tone}`}>
                                  {status.text}
                                </span>
                              </span>
                            </button>
                          </li>
                        );
                      })}
                  </Fragment>
                );
              })}
              {!filteredCategories.length && <li className="p-4 text-slate-500">Không có danh mục khớp “{query}”.</li>}
            </ul>
          )}
        </aside>

        <section className="min-w-0 space-y-3">
          {current && (
            <div className="space-y-3 rounded-xl border border-slate-200/90 bg-white p-4 shadow-2xs">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-[18px]/[24px] font-bold tracking-tight text-slate-900">{current.name}</h2>
                  <p className="text-[13px] text-slate-500">{current.path}</p>
                </div>
                <div className="flex shrink-0 max-sm:shrink flex-wrap items-center gap-2">
                  {showRun && (
                    <span
                      title={fullTime(showRun.finishedAt)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-slate-100 px-3 text-[13px] font-medium tabular-nums text-slate-700"
                    >
                      <span aria-hidden="true" className="size-1.5 rounded-full bg-emerald-500" />
                      Quét lúc {clock(showRun.finishedAt)}
                    </span>
                  )}
                  <a
                    href={current.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 font-semibold text-slate-700 hover:border-slate-300 hover:bg-slate-50"
                  >
                    <ArrowSquareOutIcon size={16} /> Mở trên Amazon
                  </a>
                  <button
                    type="button"
                    onClick={scanNow}
                    disabled={busy || current.running || !!current.priorityAt}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2D8952] px-3 font-semibold text-white shadow-2xs hover:bg-[#236E41] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <ArrowClockwiseIcon size={16} weight="bold" />
                    {current.running ? "Đang quét" : current.priorityAt ? "Đã xếp hàng" : "Quét lại ngay"}
                  </button>
                </div>
              </div>
              {!showRun && !runLoading && (
                <p className="rounded-lg bg-slate-50 px-3 py-2.5 text-slate-600">
                  {selectedDate
                    ? `Không có bản ghi quét nào trong ngày ${selectedDate.split("-").reverse().join("/")}.`
                    : current.lastStatus === "failed"
                      ? `Lỗi: ${current.lastError ?? "không rõ"}`
                      : current.running
                        ? "Đang quét danh mục này."
                        : "Chưa có dữ liệu — đang chờ quét."}
                </p>
              )}
            </div>
          )}

          {showRun && (
            <div className={`${cardCls} overflow-hidden`}>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/60 px-3 py-2.5">
                <span className="inline-flex items-center rounded-full bg-blue-50 px-2.5 py-0.5 text-[13px] font-semibold tabular-nums text-[#236E41] ring-1 ring-blue-100">
                  {num(filteredRows.length)} ASIN POD
                </span>
                <div data-tour="nr-view-toggle">
                  <Segmented
                    value={view}
                    onChange={setView}
                    options={[
                      ["grid", "Lưới"],
                      ["table", "Bảng"],
                    ]}
                  />
                </div>
              </div>
              {runLoading ? (
                <p className="flex items-center gap-2 p-4 text-slate-500">
                  <CircleNotchIcon size={16} className="animate-spin" /> Đang tải ASIN…
                </p>
              ) : !rows.length ? (
                <p className="p-4 text-slate-500">Lượt này không có ASIN POD nào trên top list.</p>
              ) : !filteredRows.length ? (
                <p className="p-4 text-slate-500">Không có ASIN {fulfillmentFilter} nào trong lượt này.</p>
              ) : view === "grid" ? (
                <ReleaseGrid rows={filteredRows} scannedAt={showRun.finishedAt} newSet={newSet} onOpen={openAsinDetails} />
              ) : (
                <ReleaseTable rows={filteredRows} scannedAt={showRun.finishedAt} newSet={newSet} onOpen={openAsinDetails} />
              )}
            </div>
          )}
        </section>
      </div>

      <AsinDetailsDialog
        dialogRef={asinDialog}
        row={asinDetails}
        scannedAt={showRun?.finishedAt ?? ""}
        onClose={() => setAsinDetails(null)}
        onImage={(row) => window.open(amazonDp(row.hit.asin), "_blank", "noopener,noreferrer")}
        {...(() => {
          const index = asinDetails ? filteredRows.findIndex((r) => r.hit.asin === asinDetails.hit.asin) : -1;
          if (index < 0) return {};
          return {
            position: index + 1,
            total: filteredRows.length,
            onPrev: index > 0 ? () => setAsinDetails(filteredRows[index - 1]) : undefined,
            onNext: index < filteredRows.length - 1 ? () => setAsinDetails(filteredRows[index + 1]) : undefined,
          };
        })()}
      />
    </div>
    </NicheChristmasShell>
  );
}

function DatePickerPopover({
  value,
  maxDate,
  availableDates,
  onChange,
}: {
  value: string;
  maxDate: string;
  availableDates: string[];
  onChange: (next: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const availSet = useMemo(() => new Set(availableDates), [availableDates]);
  const [viewYm, setViewYm] = useState(() => (value || maxDate).slice(0, 7));

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const [year, month] = viewYm.split("-").map(Number);
  const firstDay = new Date(Date.UTC(year, month - 1, 1));
  // Thứ 2 = 0 .. CN = 6
  const startOffset = (firstDay.getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: Array<{ iso: string; day: number; inMonth: boolean }> = [];

  const prevDays = new Date(Date.UTC(year, month - 1, 0)).getUTCDate();
  for (let i = startOffset - 1; i >= 0; i--) {
    const d = prevDays - i;
    const pm = month === 1 ? 12 : month - 1;
    const py = month === 1 ? year - 1 : year;
    cells.push({ iso: `${py}-${String(pm).padStart(2, "0")}-${String(d).padStart(2, "0")}`, day: d, inMonth: false });
  }
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push({ iso: `${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`, day: d, inMonth: true });
  }
  const trailing = (7 - (cells.length % 7)) % 7;
  for (let d = 1; d <= trailing; d++) {
    const nm = month === 12 ? 1 : month + 1;
    const ny = month === 12 ? year + 1 : year;
    cells.push({ iso: `${ny}-${String(nm).padStart(2, "0")}-${String(d).padStart(2, "0")}`, day: d, inMonth: false });
  }

  const shiftMonth = (delta: number) => {
    const d = new Date(Date.UTC(year, month - 1 + delta, 1));
    setViewYm(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  };

  const label = !value
    ? "Mới nhất"
    : value === maxDate
      ? `Hôm nay · ${value.slice(8, 10)}/${value.slice(5, 7)}`
      : `${value.slice(8, 10)}/${value.slice(5, 7)}/${value.slice(0, 4)}`;

  const todayHasData = availSet.has(maxDate);

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={() => {
          setViewYm((value || availableDates[0] || maxDate).slice(0, 7));
          setOpen((v) => !v);
        }}
        className={`inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-[13px] font-semibold shadow-2xs transition-colors ${
          value
            ? "border-[#2D8952] bg-blue-50 text-[#236E41]"
            : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50"
        }`}
      >
        <CalendarBlankIcon size={16} weight="duotone" className={value ? "text-[#2D8952]" : "text-slate-500"} />
        <span>{label}</span>
        <CaretDownIcon size={12} weight="bold" className="opacity-60" />
      </button>

      {open && (
        <div className="absolute right-0 top-11 z-40 w-[296px] rounded-xl border border-slate-200 bg-white p-3 shadow-xl">
          <div className="mb-2 flex items-center justify-between">
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              aria-label="Tháng trước"
              className="flex size-7 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100"
            >
              <CaretLeftIcon size={14} weight="bold" />
            </button>
            <span className="text-[13px] font-bold text-slate-900">
              Tháng {month}/{year}
            </span>
            <button
              type="button"
              onClick={() => shiftMonth(1)}
              aria-label="Tháng sau"
              className="flex size-7 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100"
            >
              <CaretRightIcon size={14} weight="bold" />
            </button>
          </div>

          <div className="mb-1 grid grid-cols-7 text-center text-[11px] font-semibold text-slate-400">
            {["T2", "T3", "T4", "T5", "T6", "T7", "CN"].map((w) => (
              <span key={w} className="py-1">
                {w}
              </span>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-0.5 text-center text-[12px]">
            {cells.map((cell) => {
              const hasData = availSet.has(cell.iso);
              const disabled = !hasData || cell.iso > maxDate;
              const selected = value === cell.iso;
              const isToday = cell.iso === maxDate;
              return (
                <button
                  key={cell.iso}
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    onChange(cell.iso);
                    setOpen(false);
                  }}
                  className={`relative flex h-9 flex-col items-center justify-center rounded-lg font-medium tabular-nums transition-colors ${
                    selected
                      ? "bg-[#2D8952] font-bold text-white"
                      : disabled
                        ? "cursor-not-allowed text-slate-300"
                        : cell.inMonth
                          ? "font-semibold text-slate-800 hover:bg-emerald-50 hover:text-[#236E41]"
                          : "font-semibold text-slate-500 hover:bg-slate-50"
                  } ${isToday && !selected ? "ring-1 ring-[#2D8952]/60" : ""}`}
                >
                  <span>{cell.day}</span>
                  {hasData && (
                    <span
                      aria-hidden="true"
                      className={`mt-0.5 size-1 rounded-full ${selected ? "bg-white" : "bg-emerald-500"}`}
                    />
                  )}
                </button>
              );
            })}
          </div>

          <div className="mt-2.5 flex items-center justify-between border-t border-slate-100 pt-2 text-[12px]">
            <button
              type="button"
              onClick={() => {
                onChange("");
                setOpen(false);
              }}
              className="rounded-md px-2 py-1 font-semibold text-slate-600 hover:bg-slate-100"
            >
              Mới nhất
            </button>
            <button
              type="button"
              disabled={!todayHasData}
              onClick={() => {
                onChange(maxDate);
                setOpen(false);
              }}
              className="rounded-md bg-blue-50 px-2.5 py-1 font-semibold text-[#236E41] hover:bg-blue-100 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400"
            >
              Hôm nay
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function RankBadge({ rank }: { rank: number }) {
  return (
    <span className="rounded-md bg-gradient-to-r from-orange-500 to-amber-500 px-1.5 py-0.5 text-[12px] font-bold tabular-nums text-white shadow-xs">
      #{rank}
    </span>
  );
}

function ReleaseGrid({
  rows,
  scannedAt,
  newSet,
  onOpen,
}: {
  rows: NicheResearchRow[];
  scannedAt: string;
  newSet: Set<string>;
  onOpen: (row: NicheResearchRow) => void;
}) {
  const { favSet, toggleFavorite } = useFavoriteAsins();
  return (
    <ul className="grid grid-cols-2 gap-3 p-3 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
      {rows.map((row) => {
        const m = row.metrics;
        const c = row.classification;
        const image = m?.image || row.hit.image;
        const title = decodeEntities(m?.title || row.hit.title || row.hit.asin);
        const age = rowListingDays(row, scannedAt);
        const sales = salesDisplay(row);
        const groupSales = sales.value === "–" ? parentSales(row) : null;
        const price = m?.price ?? null;
        const rating = m?.rating ?? row.hit.rating ?? null;
        const reviews = m?.reviews ?? row.hit.ratingCount ?? null;
        const design = DESIGN_LABELS[c?.designType ?? "unknown"];
        const isFav = favSet.has(row.hit.asin);
        return (
          <li key={row.hit.asin} className="relative">
            <button
              type="button"
              onClick={() => onOpen(row)}
              title={title}
              className="flex h-full w-full cursor-pointer flex-col overflow-hidden rounded-xl border border-slate-200 bg-white text-left transition-colors duration-150 hover:border-[#2D8952]"
            >
              <div className="relative aspect-square w-full bg-white">
                {image ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={image} alt="" loading="lazy" className="size-full object-contain p-1" />
                ) : (
                  <div className="size-full bg-slate-100" />
                )}
                <span className="absolute left-1.5 top-1.5">
                  <RankBadge rank={row.hit.position} />
                </span>
                {newSet.has(row.hit.asin) && (
                  <span className="absolute bottom-1.5 right-1.5 inline-flex items-center gap-0.5 rounded-md bg-violet-600 px-1.5 py-0.5 text-[11px] font-bold text-white">
                    <SparkleIcon size={11} weight="fill" /> Mới vào top
                  </span>
                )}
                {price != null && (
                  <span className="absolute bottom-1.5 left-1.5 rounded-md bg-slate-900/85 px-1.5 py-0.5 text-[13px] font-bold tabular-nums text-white">
                    ${price.toFixed(2)}
                  </span>
                )}
              </div>
              <div className="flex flex-1 flex-col gap-1 border-t border-slate-100 p-2.5 text-[13px]/[18px]">
                <span
                  title={
                    sales.floor
                      ? row.hit.boughtText || "bought in past month"
                      : groupSales != null
                        ? GROUP_HELP
                        : undefined
                  }
                  className="text-[16px]/[22px] font-bold tabular-nums text-[#236E41]"
                >
                  {groupSales != null ? fmt(groupSales) : sales.value}
                  {groupSales != null ? (
                    <span className="ml-1 text-[11px] font-medium text-slate-500">cả nhóm</span>
                  ) : (
                    sales.unit && <span className="ml-1 text-[11px] font-medium text-slate-500">{sales.unit}</span>
                  )}
                </span>
                <p className="line-clamp-2 font-medium text-slate-900">{title}</p>
                {rating != null && (
                  <p className="tabular-nums text-slate-600">
                    <span aria-hidden="true" className="text-amber-400">★</span> {rating.toFixed(1)} · {fmt(reviews)} review
                  </p>
                )}
                <p className="flex flex-wrap gap-1">
                  {c?.niche && <span className="rounded bg-slate-100 px-1.5 text-[12px] font-medium text-slate-700">{c.niche}</span>}
                  {design && <span className="rounded bg-violet-50 px-1.5 text-[12px] font-semibold text-violet-700">{design}</span>}
                  {m?.fulfillment && (
                    <span
                      className={`rounded px-1.5 text-[12px] font-semibold ${
                        normalizeFulfillment(m.fulfillment) === "FBM"
                          ? "bg-violet-50 text-violet-700"
                          : "bg-sky-50 text-sky-700"
                      }`}
                    >
                      {m.fulfillment}
                    </span>
                  )}
                </p>
                <p className="mt-auto flex items-center justify-between gap-2 pt-1 text-[12px] text-slate-500">
                  <span className="font-mono">{row.hit.asin}</span>
                  {age.days != null && (
                    <span className={age.days <= NEW_LISTING_DAYS ? "font-semibold text-emerald-700" : undefined}>
                      Lên kệ {age.estimated ? "≈ " : ""}
                      {listingMonth(age.days, scannedAt)}
                    </span>
                  )}
                </p>
              </div>
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void toggleFavorite(row);
              }}
              aria-pressed={isFav}
              aria-label={isFav ? "Bỏ yêu thích" : "Thêm vào yêu thích"}
              title={isFav ? "Bỏ yêu thích" : "Lưu vào Yêu thích"}
              className={`absolute right-1.5 top-1.5 flex size-8 items-center justify-center rounded-full shadow-xs ring-1 transition-colors ${
                isFav
                  ? "bg-rose-500 text-white ring-rose-500 hover:bg-rose-600"
                  : "bg-white/90 text-slate-500 ring-slate-200 hover:bg-rose-50 hover:text-rose-500"
              }`}
            >
              <HeartIcon size={16} weight={isFav ? "fill" : "bold"} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function ReleaseTable({
  rows,
  scannedAt,
  newSet,
  onOpen,
}: {
  rows: NicheResearchRow[];
  scannedAt: string;
  newSet: Set<string>;
  onOpen: (row: NicheResearchRow) => void;
}) {
  return (
    <div className="thin-scrollbar overflow-x-auto">
      <table className="w-full min-w-[980px] text-[13px]/[18px]">
        <thead className={theadCls}>
          <tr>
            {["Hạng", "Sản phẩm", "Giá", "Sales ASIN", "Sales cả nhóm", "BSR", "Rating · review", "Lên kệ", "Ngách · design", "Seller"].map((h) => (
              <th key={h} scope="col" className="px-3 py-2.5 font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((row) => {
            const m = row.metrics;
            const c = row.classification;
            const image = m?.image || row.hit.image;
            const title = decodeEntities(m?.title || row.hit.title || row.hit.asin);
            const age = rowListingDays(row, scannedAt);
            const rating = m?.rating ?? row.hit.rating ?? null;
            const reviews = m?.reviews ?? row.hit.ratingCount ?? null;
            return (
              <tr key={row.hit.asin} className="align-top hover:bg-slate-50">
                <td className="px-3 py-2">
                  <RankBadge rank={row.hit.position} />
                  {newSet.has(row.hit.asin) && <span className="mt-1 block text-[11px] font-bold text-violet-700">Mới vào top</span>}
                </td>
                <td className="px-3 py-2">
                  <button type="button" onClick={() => onOpen(row)} className="flex cursor-pointer gap-2.5 text-left hover:text-[#236E41]">
                    {image ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={image} alt="" loading="lazy" className="size-14 shrink-0 rounded border border-slate-200 object-contain" />
                    ) : (
                      <span className="size-14 shrink-0 rounded bg-slate-100" />
                    )}
                    <span className="min-w-0">
                      <span className="line-clamp-2 font-medium text-slate-900">{title}</span>
                      <span className="font-mono text-[12px] text-slate-500">{row.hit.asin}</span>
                    </span>
                  </button>
                </td>
                <td className="px-3 py-2 tabular-nums">{m?.price != null ? `$${m.price.toFixed(2)}` : row.hit.priceText || "–"}</td>
                <td className="px-3 py-2 font-bold tabular-nums text-slate-950">{salesDisplay(row).value}</td>
                <td className="px-3 py-2 tabular-nums text-slate-600">{fmt(parentSales(row))}</td>
                <td className="px-3 py-2 tabular-nums">{fmt(m?.bsr)}</td>
                <td className="px-3 py-2 tabular-nums">{rating != null ? `${rating.toFixed(1)} · ${fmt(reviews)}` : "–"}</td>
                <td className="px-3 py-2 whitespace-nowrap">
                  {age.days != null ? `${age.estimated ? "≈ " : ""}${listingMonth(age.days, scannedAt)}` : "–"}
                </td>
                <td className="px-3 py-2">
                  {c?.niche ?? "–"}
                  {DESIGN_LABELS[c?.designType ?? "unknown"] && (
                    <span className="ml-1 rounded bg-violet-50 px-1.5 text-[12px] font-semibold text-violet-700">
                      {DESIGN_LABELS[c?.designType ?? "unknown"]}
                    </span>
                  )}
                </td>
                <td className="px-3 py-2">
                  <span className="block">{m?.fulfillment || "–"}</span>
                  {m?.sellerName && <span className="block max-w-[160px] truncate text-[12px] text-slate-500">{m.sellerName}</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
