"use client";

// Trang "Lượt quét" (mục con của Nghiên cứu ngách): nhật ký mọi lượt quét, lọc theo thời gian / trạng thái / nguồn,
// chọn nhiều để quét lại (đưa ngách lên đầu hàng đợi) hoặc xoá lượt rác.
import { useEffect, useMemo, useState } from "react";
import { ArrowLineUpIcon, StopCircleIcon, TrashIcon } from "@phosphor-icons/react";
import type { RunLogEntry, RunLogRange, RunLogSource, RunLogStatus, RunLogTotals } from "@/lib/niche-research/run-log";
import {
  NoticeBar,
  FilterSelect,
  blueHeadCls,
  PageHeader,
  SearchBox,
  Tile,
  cardCls,
  clock,
  fullTime,
  json,
  num,
  pageCls,
  seconds,
  sendJson,
  theadCls,
  tileValue,
  useAutoReload,
  usd,
  type Notice,
} from "./scan-ui";

const RANGES = [
  ["today", "Hôm nay"],
  ["24h", "24 giờ"],
  ["7d", "7 ngày"],
  ["30d", "30 ngày"],
  ["all", "Tất cả"],
] as const;
const STATUSES = [
  ["all", "Mọi trạng thái"],
  ["completed", "Xong"],
  ["crawled", "Chờ SellerSprite"],
  ["failed", "Lỗi"],
  ["running", "Đang chạy"],
] as const;
const SOURCES = [
  ["all", "Mọi nguồn"],
  ["auto", "Máy tự quét"],
  ["manual", "Bấm tay"],
] as const;
const STATUS_BADGE: Record<RunLogEntry["status"], { label: string; tone: string }> = {
  completed: { label: "Xong", tone: "bg-emerald-50 text-emerald-700" },
  failed: { label: "Lỗi", tone: "bg-rose-50 text-rose-700" },
  crawled: { label: "Chờ SellerSprite", tone: "bg-amber-50 text-amber-800" },
  running: { label: "Đang chạy", tone: "bg-[#D1FAE5] text-[#236E41]" },
  queued: { label: "Đang chờ", tone: "bg-amber-50 text-amber-800" },
};
const PAGE_SIZE = 50;

export function RunLog({
  onOpenRun,
  embedded = false,
  compact = false,
}: {
  onOpenRun: (runId: string) => void;
  embedded?: boolean;
  /** Nằm trong tab "Theo dõi": không tiêu đề, không ô tổng hợp (tóm tắt một dòng trên bảng). */
  compact?: boolean;
}) {
  const [range, setRange] = useState<RunLogRange>("today");
  const [status, setStatus] = useState<RunLogStatus>("all");
  const [source, setSource] = useState<RunLogSource>("all");
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [pageState, setPageState] = useState({ key: "", page: 0 });
  const [data, setData] = useState<{ key: string; entries: RunLogEntry[]; totals: RunLogTotals; total: number } | null>(null);
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const [reloadKey, reload] = useAutoReload();
  const [notice, setNotice] = useState<Notice>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [working, setWorking] = useState(false);
  const fail = (e: unknown) => setNotice({ tone: "error", text: e instanceof Error ? e.message : String(e) });

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  const filterKey = `${range}|${status}|${source}|${debounced}`;
  const page = pageState.key === filterKey ? pageState.page : 0;

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams({
      range,
      status,
      source,
      q: debounced,
      limit: String(PAGE_SIZE),
      offset: String(page * PAGE_SIZE),
    });
    fetch(`/api/niche-research/runs?${params}`, { cache: "no-store" })
      .then((r) => json<{ entries: RunLogEntry[]; totals: RunLogTotals; total: number }>(r, "Không tải được nhật ký."))
      .then((body) => {
        if (cancelled) return;
        setData({ key: `${filterKey}|${page}`, ...body });
        setLoadedAt(Date.now());
      })
      .catch((e) => !cancelled && fail(e));
    return () => {
      cancelled = true;
    };
  }, [range, status, source, debounced, page, filterKey, reloadKey]);

  const entries = useMemo(() => data?.entries ?? [], [data]);
  const totals = data?.totals;
  const pageCount = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE));
  const selectedIds = entries.filter((e) => selected.has(e.id)).map((e) => e.id);
  const allSelected = entries.length > 0 && entries.every((e) => selected.has(e.id));
  const someSelected = entries.some((e) => selected.has(e.id));
  const toggle = (id: string) =>
    setSelected((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  async function act(ids: string[], action: "rescan" | "delete" | "cancel") {
    if (ids.length === 0) return;
    if (action === "delete" && !window.confirm(`Xoá ${num(ids.length)} lượt quét? Kết quả của các lượt này sẽ mất.`)) return;
    setWorking(true);
    setNotice(null);
    try {
      const body = await json<{ changed: number; skipped?: number }>(
        await sendJson("/api/niche-research/runs", { [action]: ids }),
        "Không thực hiện được.",
      );
      setNotice({
        tone: "ok",
        text:
          action === "delete"
            ? `Đã xoá ${num(body.changed)} lượt.`
            : action === "cancel"
              ? `Đã dừng ${num(body.changed)} lượt đang chạy.`
              : `Đã đưa ${num(body.changed)} ngách lên đầu hàng đợi${body.skipped ? ` · ${num(body.skipped)} lượt bấm tay bỏ qua` : ""}.`,
      });
      setSelected(new Set());
      reload();
    } catch (e) {
      fail(e);
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className={compact ? "min-w-0 space-y-3 text-[14px]/[20px] text-slate-800" : pageCls}>
      {!compact && <PageHeader title={embedded ? undefined : "Lượt quét"} loadedAt={loadedAt} onReload={reload} />}
      <NoticeBar notice={notice} onClose={() => setNotice(null)} />

      {/* Tổng hợp khoảng đang lọc */}
      {!compact && (
        <section aria-label="Tổng hợp" className={`grid grid-cols-2 divide-slate-100 sm:grid-cols-4 xl:grid-cols-7 xl:divide-x ${cardCls}`}>
          <Tile label="Lượt">
            <p className={tileValue}>{totals ? num(totals.count) : "–"}</p>
          </Tile>
          <Tile label="Xong">
            <p className={`${tileValue} !text-emerald-700`}>{totals ? num(totals.completed) : "–"}</p>
          </Tile>
          <Tile label="Chờ SellerSprite">
            <p className={`${tileValue} ${totals?.crawled ? "!text-amber-700" : ""}`}>{totals ? num(totals.crawled) : "–"}</p>
          </Tile>
          <Tile label="Lỗi">
            <p className={`${tileValue} ${totals?.failed ? "!text-rose-600" : ""}`}>{totals ? num(totals.failed) : "–"}</p>
          </Tile>
          <Tile label="ASIN thu được">
            <p className={tileValue}>{totals ? num(totals.asins) : "–"}</p>
          </Tile>
          <Tile label="TB mỗi lượt">
            <p className={tileValue}>{totals ? seconds(totals.avgDurationSec) : "–"}</p>
          </Tile>
          <Tile label="Chi phí AI">
            <p className={tileValue}>{totals ? usd(totals.aiCostUsd) : "–"}</p>
          </Tile>
        </section>
      )}

      <section aria-label="Lịch sử quét" className={`overflow-clip ${cardCls}`}>
        {compact && (
          <div className={blueHeadCls}>
            <h2 className="text-[15px] font-bold">Lịch sử quét</h2>
            {totals && (
              <p className="text-[13px] text-white/80">
                <b className="text-white">{num(totals.completed)} xong</b>
                {" · "}
                <b className={totals.failed ? "rounded bg-rose-500 px-1.5 text-white" : "text-white"}>{num(totals.failed)} lỗi</b>
                {totals.crawled ? ` · ${num(totals.crawled)} chờ SellerSprite` : ""}
                {` · ${num(totals.asins)} ASIN · TB ${seconds(totals.avgDurationSec)}/lượt · AI ${usd(totals.aiCostUsd)}`}
              </p>
            )}
          </div>
        )}
        <div className="sticky -top-3 z-20 border-b border-slate-200 bg-white sm:-top-4 md:-top-6">
          <div className="flex flex-wrap items-center gap-2 px-4 py-2.5">
            <SearchBox value={query} onChange={setQuery} className="w-full sm:w-64" />
            <FilterSelect label="Thời gian" value={range} options={RANGES} onChange={setRange} />
            <FilterSelect label="Trạng thái" value={status} options={STATUSES} onChange={setStatus} />
            <FilterSelect label="Nguồn" value={source} options={SOURCES} onChange={setSource} />
            {(status !== "all" || source !== "all" || range !== "today" || query) && (
              <button
                type="button"
                onClick={() => {
                  setRange("today");
                  setStatus("all");
                  setSource("all");
                  setQuery("");
                }}
                className="h-9 rounded-lg px-2.5 text-[13px] font-semibold text-[#2D8952] hover:bg-[#D1FAE5]"
              >
                Xóa lọc
              </button>
            )}
            <span className="ml-auto text-[13px] font-semibold tabular-nums text-slate-500">{num(data?.total ?? 0)} lượt</span>
          </div>
          {selectedIds.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 border-t border-[#BFDBFE] bg-[#ECFDF5] px-4 py-2">
              <span className="font-bold text-[#1E40AF]">Đã chọn {num(selectedIds.length)}</span>
              <span className="mx-1 h-5 w-px bg-[#BFDBFE]" aria-hidden />
              <button
                type="button"
                disabled={working}
                onClick={() => act(selectedIds, "rescan")}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2D8952] px-3 text-[13px] font-semibold text-white hover:bg-[#236E41] disabled:opacity-50"
              >
                <ArrowLineUpIcon size={14} weight="bold" />
                Quét lại
              </button>
              <button
                type="button"
                disabled={working}
                onClick={() => act(selectedIds, "cancel")}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-amber-200 bg-white px-3 text-[13px] font-semibold text-amber-800 hover:bg-amber-50 disabled:opacity-50"
              >
                <StopCircleIcon size={14} weight="bold" />
                Dừng chạy
              </button>
              <button
                type="button"
                disabled={working}
                onClick={() => act(selectedIds, "delete")}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 text-[13px] font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
              >
                <TrashIcon size={14} />
                Xoá lượt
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

        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] border-collapse text-left">
            <thead className={theadCls}>
              <tr>
                <th className="w-11 py-3 pl-4 pr-1">
                  <input
                    type="checkbox"
                    aria-label="Chọn cả trang"
                    checked={allSelected}
                    ref={(el) => {
                      if (el) el.indeterminate = someSelected && !allSelected;
                    }}
                    onChange={() =>
                      setSelected((cur) => {
                        const next = new Set(cur);
                        for (const e of entries) {
                          if (allSelected) next.delete(e.id);
                          else next.add(e.id);
                        }
                        return next;
                      })
                    }
                    className="size-4 cursor-pointer accent-white"
                  />
                </th>
                <th className="px-3 py-3">Bắt đầu</th>
                <th className="px-3 py-3">Ngách</th>
                <th className="px-3 py-3">Nguồn</th>
                <th className="px-3 py-3">Trạng thái</th>
                <th className="px-3 py-3 text-right">ASIN</th>
                <th className="px-3 py-3 text-right">Thời gian</th>
                <th className="px-3 py-3 text-right">Chi phí AI</th>
                <th className="w-24 px-3 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {entries.map((entry) => {
                const badge = STATUS_BADGE[entry.status];
                const isSelected = selected.has(entry.id);
                return (
                  <tr key={entry.id} className={isSelected ? "bg-[#ECFDF5]" : "hover:bg-[#F8FAFC]"}>
                    <td className="py-2.5 pl-4 pr-1 align-top">
                      <input
                        type="checkbox"
                        aria-label={`Chọn ${entry.seedKeyword}`}
                        checked={isSelected}
                        onChange={() => toggle(entry.id)}
                        className="mt-0.5 size-4 cursor-pointer accent-[#2D8952]"
                      />
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 align-top font-semibold tabular-nums text-slate-900" title={fullTime(entry.createdAt)}>
                      {clock(entry.createdAt)}
                    </td>
                    <td className="max-w-[420px] px-3 py-2.5 align-top">
                      {entry.status === "completed" ? (
                        <button
                          type="button"
                          onClick={() => onOpenRun(entry.id)}
                          className="text-left font-semibold text-slate-900 hover:text-[#2D8952] hover:underline"
                        >
                          {entry.seedKeyword}
                        </button>
                      ) : (
                        <span className="font-semibold text-slate-900">{entry.seedKeyword}</span>
                      )}
                      {entry.error ? (
                        <p className="truncate text-[12px]/[16px] text-rose-600" title={entry.error}>
                          {entry.error}
                        </p>
                      ) : entry.status !== "completed" && entry.progress ? (
                        <p className="truncate text-[12px]/[16px] text-slate-500">{entry.progress}</p>
                      ) : null}
                    </td>
                    <td className="px-3 py-2.5 align-top text-[13px] text-slate-600">
                      {entry.sourceName ?? (entry.source === "auto" ? "Máy tự quét" : "Bấm tay")}
                    </td>
                    <td className="px-3 py-2.5 align-top">
                      <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-[12px] font-bold ${badge.tone}`}>
                        {badge.label}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right align-top tabular-nums">{entry.asinCount ? num(entry.asinCount) : <span className="text-slate-400">–</span>}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right align-top tabular-nums text-slate-700">{seconds(entry.durationSec)}</td>
                    <td className="px-3 py-2.5 text-right align-top tabular-nums text-slate-700">
                      {entry.aiCostUsd ? usd(entry.aiCostUsd) : <span className="text-slate-400">–</span>}
                    </td>
                    <td className="px-3 py-1.5 text-right align-top">
                      <div className="inline-flex">
                        <button
                          type="button"
                          disabled={working || !entry.watchItemId}
                          onClick={() => act([entry.id], "rescan")}
                          title={entry.watchItemId ? "Quét lại (đưa lên đầu hàng đợi)" : "Lượt bấm tay — quét lại ở Khám phá ngách"}
                          aria-label={`Quét lại ${entry.seedKeyword}`}
                          className="rounded-md p-2 text-slate-500 hover:bg-[#D1FAE5] hover:text-[#236E41] disabled:opacity-30"
                        >
                          <ArrowLineUpIcon size={16} weight="bold" />
                        </button>
                        {entry.status === "running" || entry.status === "queued" ? (
                          <button
                            type="button"
                            disabled={working}
                            onClick={() => act([entry.id], "cancel")}
                            title="Dừng lượt đang chạy"
                            aria-label={`Dừng ${entry.seedKeyword}`}
                            className="rounded-md p-2 text-amber-600 hover:bg-amber-50 hover:text-amber-800 disabled:opacity-30"
                          >
                            <StopCircleIcon size={16} weight="bold" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={working}
                            onClick={() => act([entry.id], "delete")}
                            title="Xoá lượt"
                            aria-label={`Xoá lượt ${entry.seedKeyword}`}
                            className="rounded-md p-2 text-slate-500 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-30"
                          >
                            <TrashIcon size={16} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {entries.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-slate-500">
                    {data ? "Không có lượt nào." : "Đang tải…"}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {pageCount > 1 && (
          <div className="flex items-center justify-end gap-3 border-t border-slate-200 px-4 py-2.5 text-[13px] font-semibold text-slate-600">
            <span className="tabular-nums">
              {page + 1}/{pageCount}
            </span>
            <div className="flex gap-1">
              <button
                type="button"
                disabled={page === 0}
                onClick={() => setPageState({ key: filterKey, page: page - 1 })}
                className="h-8 rounded-md px-3 ring-1 ring-slate-200 hover:bg-slate-50 disabled:opacity-40"
              >
                Trước
              </button>
              <button
                type="button"
                disabled={page + 1 >= pageCount}
                onClick={() => setPageState({ key: filterKey, page: page + 1 })}
                className="h-8 rounded-md px-3 ring-1 ring-slate-200 hover:bg-slate-50 disabled:opacity-40"
              >
                Sau
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
