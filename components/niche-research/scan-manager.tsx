"use client";

// Cửa sổ "Quản lý quét" bản đơn giản: 1 dòng trạng thái máy quét · 1 ô thêm ngách (gợi ý từ từ điển) · danh sách ngách.
// Mọi keyword đều nằm trong danh sách theo dõi: "Quét ngay" = thêm (nếu chưa có) rồi chạy luôn.
import { useEffect, useMemo, useState } from "react";
import { ProductTypeInput } from "./product-type-input";
import {
  ArrowClockwiseIcon,
  PauseIcon,
  PlayIcon,
  TrashIcon,
} from "@phosphor-icons/react";
import {
  buildWatchKeyword,
  normalizeWatchKeyword,
  type TaxonomyEntry,
  type WatchItem,
} from "@/lib/niche-research/watch";
import type { ScanStatus } from "@/lib/niche-research/watch-store";
import { SeedPanel } from "./market-overview";

const PAGE = 30;
const STATUS = {
  all: "Tất cả",
  never: "Chưa quét",
  done: "Đã quét",
  failed: "Lỗi",
  paused: "Tạm dừng",
} as const;
type StatusFilter = keyof typeof STATUS;

function matches(item: WatchItem, status: StatusFilter) {
  // Theo lastRunId: ngách lỗi được đưa lại hàng đợi (lastRunAt = null) không bị tính là "chưa quét"
  if (status === "never") return item.active && !item.lastRunId;
  if (status === "done")
    return Boolean(item.lastRunId) && item.lastStatus !== "failed";
  if (status === "failed") return item.lastStatus === "failed";
  if (status === "paused") return !item.active;
  return true;
}

function ago(iso: string | null) {
  if (!iso) return "chưa quét";
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 60) return `${Math.max(1, minutes)} phút trước`;
  const hours = Math.round(minutes / 60);
  return hours < 48
    ? `${hours} giờ trước`
    : `${Math.round(hours / 24)} ngày trước`;
}

const TZ = "Asia/Ho_Chi_Minh";
const dayKey = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: TZ });
/** Giờ cụ thể: hôm nay → "14:32", ngày khác → "02/12 14:32" (giờ VN). */
function clock(iso: string | null) {
  if (!iso) return "–";
  const d = new Date(iso);
  const hm = d.toLocaleTimeString("vi-VN", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
  if (dayKey(d) === dayKey(new Date())) return hm;
  const dm = d.toLocaleDateString("vi-VN", { timeZone: TZ, day: "2-digit", month: "2-digit" });
  return `${dm} ${hm}`;
}
function duration(fromIso: string | null) {
  if (!fromIso) return "";
  const minutes = Math.max(0, Math.round((Date.now() - new Date(fromIso).getTime()) / 60_000));
  return minutes < 60 ? `${minutes} phút` : `${Math.floor(minutes / 60)} giờ ${minutes % 60} phút`;
}
/** Máy quét không báo quá 15 phút → coi là mất liên lạc. */
const STALE_MS = 15 * 60_000;

function Meter({ value, max, tone }: { value: number; max: number; tone: string }) {
  const pct = max ? Math.min(100, (100 * value) / max) : 0;
  return (
    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
      <div className={`h-full rounded-full ${tone}`} style={{ width: `${value ? Math.max(pct, 1) : 0}%` }} />
    </div>
  );
}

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

export function ScanManager({
  busy,
  onOpenRun,
  onRunStarted,
}: {
  busy: boolean;
  onOpenRun: (runId: string) => void;
  onRunStarted: (runId: string) => void;
}) {
  const [status, setStatus] = useState<ScanStatus | null>(null);
  const [items, setItems] = useState<WatchItem[]>([]);
  const [taxonomy, setTaxonomy] = useState<TaxonomyEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [loadedAt, setLoadedAt] = useState<string | null>(null);
  const reload = () => setReloadKey((k) => k + 1);

  // Ô thêm ngách
  const [text, setText] = useState("");
  const [productType, setProductType] = useState("ornament");
  const [saving, setSaving] = useState(false);
  const [seedOpen, setSeedOpen] = useState(false);

  // Danh sách
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [pageState, setPageState] = useState({ key: "", page: 0 });

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch("/api/niche-research/scan-status", { cache: "no-store" }).then(
        (r) => json<ScanStatus>(r, "Không tải được trạng thái."),
      ),
      fetch("/api/niche-research/watch", { cache: "no-store" }).then((r) =>
        json<{ items: WatchItem[] }>(r, "Không tải được danh sách."),
      ),
    ])
      .then(([s, w]) => {
        if (cancelled) return;
        setStatus(s);
        setItems(w.items);
        setLoadedAt(new Date().toISOString());
      })
      .catch((e) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [reloadKey, busy]);

  // Tự cập nhật trạng thái + danh sách mỗi 30 giây khi đang mở bảng (tab bị ẩn thì thôi, đỡ gọi server)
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

  // Gợi ý ngách trong từ điển khớp chữ đang gõ
  const suggestions = useMemo(() => {
    const q = text.trim().toLowerCase();
    if (q.length < 2) return [];
    const seen = new Set<string>();
    return taxonomy
      .filter((t) => t.niche.toLowerCase().includes(q))
      .filter(
        (t) =>
          !seen.has(t.niche.toLowerCase()) && seen.add(t.niche.toLowerCase()),
      )
      .slice(0, 8);
  }, [taxonomy, text]);

  const keyword = text.trim() ? buildWatchKeyword(text, productType) : "";
  const existing = items.find((i) => i.keyword === keyword);

  async function add(runNow: boolean, niche?: TaxonomyEntry) {
    const value = niche ? niche.niche : text;
    if (!value.trim()) return;
    const kw = buildWatchKeyword(value, productType);
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const taxo =
        niche ??
        taxonomy.find(
          (t) =>
            normalizeWatchKeyword(t.niche) === normalizeWatchKeyword(value),
        );
      await json(
        await post(
          taxo
            ? {
                items: [{ niche: taxo.niche, group: taxo.group, productType }],
                frequency: "once",
              }
            : { keywords: [kw], frequency: "once" },
        ),
        "Không thêm được.",
      );
      const list = await json<{ items: WatchItem[] }>(
        await fetch("/api/niche-research/watch", { cache: "no-store" }),
        "",
      );
      setItems(list.items);
      setText("");
      if (runNow) {
        const item = list.items.find((i) => i.keyword === kw);
        if (item) {
          const { runId } = await json<{ runId: string }>(
            await post({ runNow: item.id }),
            "Không quét được.",
          );
          onRunStarted(runId);
          return;
        }
      }
      setMessage(`Đã thêm "${kw}" — máy sẽ quét trong lượt tới.`);
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  const [retrying, setRetrying] = useState(false);
  async function retryFailed() {
    setRetrying(true);
    setError(null);
    setMessage(null);
    try {
      const { retried } = await json<{ retried: number }>(
        await post({ retryFailed: true }),
        "Không đưa được ngách lỗi vào hàng đợi.",
      );
      setMessage(`Đã đưa ${retried} ngách lỗi lên đầu hàng đợi — máy quét sẽ chạy lại ở lượt tới.`);
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRetrying(false);
    }
  }

  async function act(item: WatchItem, action: "run" | "toggle" | "remove") {
    setError(null);
    try {
      if (action === "run") {
        const { runId } = await json<{ runId: string }>(
          await post({ runNow: item.id }),
          "Không quét được.",
        );
        onRunStarted(runId);
        return;
      }
      if (action === "toggle") {
        await json(
          await fetch("/api/niche-research/watch", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: item.id, active: !item.active }),
          }),
          "Không cập nhật được.",
        );
      } else {
        if (
          !window.confirm(
            `Bỏ "${item.keyword}" khỏi danh sách quét? Dữ liệu đã quét vẫn giữ.`,
          )
        )
          return;
        await json(
          await fetch(`/api/niche-research/watch?id=${item.id}`, {
            method: "DELETE",
          }),
          "Không bỏ được.",
        );
      }
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items
      .filter((i) => matches(i, filter) && (!q || i.keyword.includes(q)))
      .sort(
        (a, b) =>
          (b.lastRunAt ?? "").localeCompare(a.lastRunAt ?? "") ||
          a.keyword.localeCompare(b.keyword),
      );
  }, [items, filter, query]);
  const listKey = `${filter}|${query}`;
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE));
  const page = Math.min(
    pageState.key === listKey ? pageState.page : 0,
    pageCount - 1,
  );
  const pageItems = filtered.slice(page * PAGE, (page + 1) * PAGE);
  const usd = (n: number) => `$${n < 10 ? n.toFixed(2) : Math.round(n).toLocaleString("en-US")}`;
  const pct = status?.active
    ? Math.round((100 * status.crawled) / status.active)
    : 0;
  // Ước tính ngày quét xong số ngách chưa quét, theo hạn mức mỗi ngày
  const eta = (() => {
    if (!status || !loadedAt || !status.neverRun || !status.dailyLimit) return null;
    const leftToday = Math.max(0, status.dailyLimit - status.todayDone);
    if (status.neverRun <= leftToday) return "xong trong hôm nay";
    const days = Math.ceil((status.neverRun - leftToday) / status.dailyLimit);
    const done = new Date(Date.parse(loadedAt) + days * 86_400_000);
    const dm = done.toLocaleDateString("vi-VN", { timeZone: TZ, day: "2-digit", month: "2-digit" });
    return `xong khoảng ${dm} (~${days} ngày nữa)`;
  })();
  // So với lúc tải trạng thái (không gọi Date.now() khi render)
  const scannerStale =
    status?.scanner && loadedAt
      ? Date.parse(loadedAt) - Date.parse(status.scanner.at) > STALE_MS
      : false;
  const machine = !status
    ? null
    : scannerStale
      ? { label: "Mất liên lạc", dot: "bg-rose-500", text: "text-rose-700", ring: "bg-rose-50 ring-rose-200" }
      : status.running
        ? { label: "Đang quét", dot: "bg-emerald-500 animate-pulse", text: "text-emerald-800", ring: "bg-emerald-50 ring-emerald-200" }
        : { label: "Đang nghỉ", dot: "bg-slate-400", text: "text-slate-700", ring: "bg-slate-100 ring-slate-200" };

  return (
    <div className="space-y-4 text-[14px]">
      {/* 1. Trạng thái máy quét */}
      {status && machine && (
        <div className="rounded-xl border border-slate-200 bg-white">
          {/* Dòng đầu: máy quét đang làm gì, báo lúc nào */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-slate-100 px-4 py-2.5">
            <span className={`inline-flex items-center gap-2 rounded-full px-2.5 py-0.5 text-[13px] font-bold ring-1 ${machine.ring} ${machine.text}`}>
              <span className={`size-2 rounded-full ${machine.dot}`} />
              {machine.label}
            </span>
            {status.scanner && (
              <span className="text-slate-700" title={status.scanner.note}>
                Máy <b className="text-slate-950">{status.scanner.host}</b> báo lúc{" "}
                <b className="tabular-nums text-slate-950">{clock(status.scanner.at)}</b>
                <span className="text-slate-500"> · {ago(status.scanner.at)}</span>
              </span>
            )}
            <span className="ml-auto flex items-center gap-2 text-[13px] text-slate-500">
              Cập nhật <span className="tabular-nums">{clock(loadedAt)}</span>
              <button
                type="button"
                onClick={reload}
                className="rounded-md p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                aria-label="Tải lại"
                title="Tự cập nhật mỗi 30 giây — bấm để tải lại ngay"
              >
                <ArrowClockwiseIcon size={16} />
              </button>
            </span>
          </div>

          {/* Các ô số liệu */}
          <div className="grid grid-cols-2 divide-slate-100 sm:grid-cols-3 xl:grid-cols-5 xl:divide-x">
            <div className="px-4 py-3">
              <p className="text-[13px] font-semibold text-slate-600">Hôm nay đã quét</p>
              <p className="mt-0.5 text-[22px]/[28px] font-bold tabular-nums text-slate-950">
                {status.todayDone}
                <span className="text-[15px] font-semibold text-slate-500"> / {status.dailyLimit}</span>
              </p>
              <Meter value={status.todayDone} max={status.dailyLimit} tone="bg-indigo-500" />
              <p className="mt-1 text-[12px] text-slate-500">
                còn {Math.max(0, status.dailyLimit - status.todayDone)} lượt hôm nay
              </p>
            </div>
            <div className="px-4 py-3">
              <p className="text-[13px] font-semibold text-slate-600">Đã có dữ liệu</p>
              <p className="mt-0.5 text-[22px]/[28px] font-bold tabular-nums text-slate-950">
                {status.crawled.toLocaleString("en-US")}
                <span className="text-[15px] font-semibold text-slate-500"> / {status.active.toLocaleString("en-US")} ngách</span>
              </p>
              <Meter value={status.crawled} max={status.active} tone="bg-emerald-500" />
              <p className="mt-1 text-[12px] text-slate-500">
                {pct}% · {status.neverRun.toLocaleString("en-US")} chưa quét
              </p>
              {eta && <p className="text-[12px] font-semibold text-emerald-700">{eta}</p>}
            </div>
            <div className="min-w-0 px-4 py-3">
              <p className="text-[13px] font-semibold text-slate-600">Đang quét</p>
              {status.running ? (
                <>
                  <p className="mt-0.5 truncate text-[17px]/[28px] font-bold text-slate-950" title={status.running.keyword}>
                    {status.running.keyword}
                  </p>
                  <p className="mt-1 text-[12px] text-slate-600">
                    bắt đầu <b className="tabular-nums text-slate-900">{clock(status.running.startedAt)}</b>
                    {status.running.startedAt && <> · đã chạy {duration(status.running.startedAt)}</>}
                  </p>
                  {status.running.progress && (
                    <p className="truncate text-[12px] text-slate-500" title={status.running.progress}>
                      {status.running.progress}
                    </p>
                  )}
                </>
              ) : (
                <p className="mt-0.5 text-[17px]/[28px] font-semibold text-slate-500">Không có lượt nào</p>
              )}
            </div>
            <div className="px-4 py-3">
              <p className="text-[13px] font-semibold text-slate-600">Lượt xong gần nhất</p>
              <p className="mt-0.5 text-[22px]/[28px] font-bold tabular-nums text-slate-950">
                {clock(status.lastFinishedAt)}
              </p>
              <p className="mt-1 text-[12px] text-slate-500">
                {status.lastFinishedAt ? ago(status.lastFinishedAt) : "chưa có"}
              </p>
              {status.failed > 0 && (
                <button
                  type="button"
                  onClick={() => setFilter("failed")}
                  className="mt-1 rounded-md bg-rose-50 px-2 py-0.5 text-[12px] font-bold text-rose-700 ring-1 ring-rose-200 hover:bg-rose-100"
                  title="Xem các ngách lỗi"
                >
                  {status.failed} ngách lỗi ›
                </button>
              )}
              {status.failed > 0 && (
                <button
                  type="button"
                  disabled={retrying}
                  onClick={retryFailed}
                  className="ml-1.5 mt-1 rounded-md px-2 py-0.5 text-[12px] font-bold text-indigo-700 ring-1 ring-indigo-200 hover:bg-indigo-50 disabled:opacity-50"
                  title="Đưa mọi ngách lỗi lên đầu hàng đợi, không đợi tự thử lại sau 20 giờ"
                >
                  {retrying ? "Đang đưa…" : "Quét lại"}
                </button>
              )}
            </div>
            <div className="px-4 py-3" title="Ước tính từ số token AI (phân loại tiêu đề + xem ảnh) của mỗi lượt quét, theo bảng giá Gemini. Codex trên máy quét không tính tiền.">
              <p className="text-[13px] font-semibold text-slate-600">Chi phí AI</p>
              {status.aiCost?.runs ? (
                <>
                  <p className="mt-0.5 text-[22px]/[28px] font-bold tabular-nums text-slate-950">{usd(status.aiCost.totalUsd)}</p>
                  <p className="mt-1 text-[12px] text-slate-600">
                    hôm nay <b className="tabular-nums text-slate-900">{usd(status.aiCost.todayUsd)}</b>
                  </p>
                  <p className="text-[12px] text-slate-500">
                    ~{usd(status.aiCost.avgUsd)}/ngách · {status.aiCost.runs.toLocaleString("en-US")} lượt có ghi
                  </p>
                </>
              ) : (
                <p className="mt-1 text-[13px] text-slate-500">Chưa có số — bắt đầu ghi từ lượt quét tới</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 2. Thêm ngách */}
      <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-60 flex-1">
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && !saving && add(false)}
              placeholder="Thêm ngách: gõ fishing, nurse, pug…"
              className="min-h-[42px] w-full rounded-lg border border-slate-300 px-3 focus-visible:outline-2 focus-visible:outline-indigo-500"
            />
            {suggestions.length > 0 && (
              <ul className="absolute left-0 right-0 top-full z-10 mt-1 max-h-64 overflow-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
                {suggestions.map((s) => (
                  <li key={`${s.group}|${s.niche}`}>
                    <button
                      type="button"
                      onClick={() => add(false, s)}
                      className="flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-indigo-50"
                    >
                      <span className="font-semibold">
                        {buildWatchKeyword(s.niche, productType)}
                      </span>
                      <span className="text-[12px] text-slate-400">
                        {s.group}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <label className="flex items-center gap-1.5 text-slate-600">
            Phôi
            <ProductTypeInput
              value={productType}
              onChange={setProductType}
              className="min-h-[42px] w-44 rounded-lg border border-slate-300 px-2"
            />
          </label>
          <button
            type="button"
            disabled={!keyword || saving}
            onClick={() => add(false)}
            className="min-h-[42px] rounded-lg border border-slate-300 px-4 font-semibold hover:bg-slate-50 disabled:opacity-40"
          >
            Thêm
          </button>
          <button
            type="button"
            disabled={!keyword || saving || busy}
            onClick={() => add(true)}
            title={busy ? "Đang có ngách khác chạy" : "Thêm và quét ngay"}
            className="min-h-[42px] rounded-lg bg-indigo-600 px-4 font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
          >
            Quét ngay
          </button>
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-4 text-[13px] text-slate-500">
          {keyword && (
            <span>
              Keyword: <b className="text-slate-700">{keyword}</b>
              {existing && " (đã có trong danh sách)"}
            </span>
          )}
          {message && <span className="text-emerald-700">{message}</span>}
          {error && <span className="text-rose-700">{error}</span>}
          <button
            type="button"
            onClick={() => setSeedOpen((v) => !v)}
            className="ml-auto font-semibold text-indigo-700 hover:underline"
          >
            {seedOpen ? "Đóng" : "Nạp cả từ điển…"}
          </button>
        </div>
        {seedOpen && (
          <div className="-mx-4 mt-3 border-t border-slate-100">
            <SeedPanel
              onDone={() => {
                setSeedOpen(false);
                reload();
              }}
            />
          </div>
        )}
      </div>

      {/* 3. Danh sách ngách */}
      <div className="rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-2.5">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm ngách"
            className="min-h-[38px] w-56 rounded-lg border border-slate-300 px-3"
          />
          <div className="flex rounded-lg bg-slate-100 p-0.5 font-semibold">
            {(Object.keys(STATUS) as StatusFilter[]).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setFilter(s)}
                className={`rounded-md px-2.5 py-1.5 ${filter === s ? "bg-white text-slate-900 shadow-xs" : "text-slate-500"}`}
              >
                {STATUS[s]}
              </button>
            ))}
          </div>
          <span className="ml-auto text-slate-500">
            {filtered.length.toLocaleString("en-US")} ngách
          </span>
          {filter === "failed" && filtered.length > 0 && (
            <button
              type="button"
              disabled={retrying}
              onClick={retryFailed}
              className="min-h-[34px] rounded-lg bg-indigo-600 px-3 font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {retrying ? "Đang đưa vào hàng đợi…" : "Quét lại tất cả"}
            </button>
          )}
        </div>
        <ul className="divide-y divide-slate-100">
          {pageItems.map((item) => (
            <li
              key={item.id}
              className={`flex items-center gap-3 px-4 py-2 ${item.active ? "" : "opacity-50"}`}
            >
              <div className="min-w-0 flex-1">
                {item.lastRunId ? (
                  <button
                    type="button"
                    onClick={() => onOpenRun(item.lastRunId!)}
                    className="font-semibold text-slate-900 hover:text-indigo-700"
                  >
                    {item.keyword}
                  </button>
                ) : (
                  <span className="font-semibold text-slate-700">
                    {item.keyword}
                  </span>
                )}
                <span className="ml-2 text-[12px] text-slate-400">
                  {item.nicheGroup ?? "tự thêm"}
                </span>
                {item.lastStatus === "failed" && item.lastError && (
                  <p className="truncate text-[12px]/[16px] text-rose-700" title={item.lastError}>
                    {item.lastError}
                  </p>
                )}
              </div>
              <span
                className={`w-44 text-right text-[13px] ${item.lastStatus === "failed" ? "text-rose-600" : "text-slate-500"}`}
                title={item.lastRunAt ? new Date(item.lastRunAt).toLocaleString("vi-VN", { timeZone: TZ }) : undefined}
              >
                {!item.active ? (
                  "tạm dừng"
                ) : item.lastStatus === "failed" ? (
                  <>lỗi · {item.lastRunAt ? clock(item.lastRunAt) : "chờ quét lại"}</>
                ) : item.lastRunAt ? (
                  <>
                    <b className="tabular-nums text-slate-900">{clock(item.lastRunAt)}</b> · {ago(item.lastRunAt)}
                  </>
                ) : (
                  "chưa quét"
                )}
              </span>
              <div className="flex">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => act(item, "run")}
                  title="Quét ngay"
                  aria-label={`Quét ngay ${item.keyword}`}
                  className="rounded-md p-2 text-slate-500 hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-30"
                >
                  <PlayIcon size={16} weight="fill" />
                </button>
                <button
                  type="button"
                  onClick={() => act(item, "toggle")}
                  title={item.active ? "Tạm dừng" : "Bật lại"}
                  aria-label={`${item.active ? "Tạm dừng" : "Bật lại"} ${item.keyword}`}
                  className="rounded-md p-2 text-slate-500 hover:bg-amber-50 hover:text-amber-700"
                >
                  {item.active ? (
                    <PauseIcon size={16} weight="fill" />
                  ) : (
                    <ArrowClockwiseIcon size={16} />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => act(item, "remove")}
                  title="Bỏ khỏi danh sách"
                  aria-label={`Bỏ ${item.keyword}`}
                  className="rounded-md p-2 text-slate-500 hover:bg-rose-50 hover:text-rose-700"
                >
                  <TrashIcon size={16} />
                </button>
              </div>
            </li>
          ))}
          {pageItems.length === 0 && (
            <li className="px-4 py-6 text-center text-slate-500">
              Không có ngách nào.
            </li>
          )}
        </ul>
        {pageCount > 1 && (
          <div className="flex items-center justify-end gap-2 border-t border-slate-100 px-4 py-2 font-semibold text-slate-600">
            <button
              type="button"
              disabled={page === 0}
              onClick={() => setPageState({ key: listKey, page: page - 1 })}
              className="rounded-lg px-3 py-1.5 ring-1 ring-slate-200 disabled:opacity-40"
            >
              Trước
            </button>
            {page + 1}/{pageCount}
            <button
              type="button"
              disabled={page + 1 >= pageCount}
              onClick={() => setPageState({ key: listKey, page: page + 1 })}
              className="rounded-lg px-3 py-1.5 ring-1 ring-slate-200 disabled:opacity-40"
            >
              Sau
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
