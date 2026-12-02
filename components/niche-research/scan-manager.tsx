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
  if (status === "never") return item.active && !item.lastRunAt;
  if (status === "done")
    return Boolean(item.lastRunAt) && item.lastStatus !== "failed";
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
  const pct = status?.active
    ? Math.round((100 * status.crawled) / status.active)
    : 0;

  return (
    <div className="space-y-4 text-[14px]">
      {/* 1. Trạng thái máy quét */}
      {status && (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
          <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
            <span>
              Hôm nay đã quét{" "}
              <b className="text-indigo-700">
                {status.todayDone}/{status.dailyLimit}
              </b>
            </span>
            <span>
              Đã có dữ liệu{" "}
              <b>
                {status.crawled.toLocaleString("en-US")}/
                {status.active.toLocaleString("en-US")}
              </b>{" "}
              ngách
            </span>
            <span className="text-slate-600">
              {status.running ? (
                <>
                  Đang quét{" "}
                  <b className="text-slate-900">{status.running.keyword}</b>
                </>
              ) : (
                "Máy đang nghỉ"
              )}
            </span>
            {status.failed > 0 && (
              <span className="text-rose-700">{status.failed} ngách lỗi</span>
            )}
            {status.scanner && (
              <span className="text-slate-500" title={status.scanner.note}>
                Máy quét <b className="text-slate-700">{status.scanner.host}</b>{" "}
                báo {ago(status.scanner.at)}
              </span>
            )}
            <button
              type="button"
              onClick={reload}
              className="ml-auto text-slate-500 hover:text-slate-900"
              aria-label="Tải lại"
              title="Tự cập nhật mỗi 30 giây — bấm để tải lại ngay"
            >
              <ArrowClockwiseIcon size={16} />
            </button>
          </div>
          <div
            className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100"
            aria-hidden="true"
          >
            <div
              className="h-full rounded-full bg-indigo-500"
              style={{ width: `${Math.max(pct, status.crawled ? 1 : 0)}%` }}
            />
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
              </div>
              <span
                className={`w-28 text-right text-[13px] ${item.lastStatus === "failed" ? "text-rose-600" : "text-slate-500"}`}
              >
                {!item.active
                  ? "tạm dừng"
                  : item.lastStatus === "failed"
                    ? "lỗi"
                    : ago(item.lastRunAt)}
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
