"use client";

// Trang "Khám phá store" — quét sản phẩm theo Storefront trên Amazon theo yêu cầu người dùng.
import { Fragment, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowClockwiseIcon,
  ArrowSquareOutIcon,
  BellIcon,
  CheckCircleIcon,
  ClockIcon,
  CpuIcon,
  GearIcon,
  HourglassMediumIcon,
  PaperPlaneTiltIcon,
  PlusIcon,
  StorefrontIcon,
  WarningCircleIcon,
  XIcon,
} from "@phosphor-icons/react";
import type { ScanQueueInfo } from "@/lib/niche-research/scan-requests";
import type { StoreRequestView } from "@/lib/niche-research/store-requests";
import { OtherQueueList, QueueKindTabs, type QueueKind } from "./other-queue-list";
import { NicheChristmasShell, NoticeBar, PageHeader, SearchBox, TZ, clock, json, num, pageCls, sendJson, theadCls, type Notice } from "./scan-ui";

const STEPS = ["Quét Store", "SellerSprite", "AI phân loại", "Tổng hợp"];
const MAX_STORES = 50;
const FAST_MS = 5_000;
const SLOW_MS = 30_000;
const API = "/api/niche-research/store-requests";

type Payload = { requests: StoreRequestView[]; queue: ScanQueueInfo; unseen: number; lark?: { linked: boolean; enabled: boolean } };
type Filter = "all" | "done" | "failed";

const SELLER_ID_RE = /^A[A-Z0-9]{9,19}$/;
const STORE_UUID_RE = /\/stores\/(?:[^/?#]+\/)?page\/([0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12})/i;

function extractSellerIds(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of text.split(/[\n,;]+/)) {
    const t = part.trim();
    if (!t) continue;
    let sellerId: string | null = null;
    if (SELLER_ID_RE.test(t.toUpperCase())) {
      sellerId = t.toUpperCase();
    } else {
      const storeMatch = t.match(STORE_UUID_RE);
      if (storeMatch) {
        sellerId = `STORE:${storeMatch[1].toUpperCase()}`;
      } else {
        const m = t.match(/(?:[?&]|^)(?:me|seller)=([A-Za-z0-9]{10,20})/i);
        if (m && SELLER_ID_RE.test(m[1].toUpperCase())) sellerId = m[1].toUpperCase();
      }
    }
    if (sellerId && !seen.has(sellerId)) {
      seen.add(sellerId);
      out.push(sellerId);
    }
  }
  return out;
}

const shortEta = (minutes: number | null) =>
  minutes == null ? "" : minutes < 60 ? `${minutes}p` : `${Math.floor(minutes / 60)}g${minutes % 60 ? `${minutes % 60}p` : ""}`;

const isOpen = (r: StoreRequestView) => r.stage === "waiting" || r.stage === "running";
const dayKey = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: TZ });
function dayLabel(key: string) {
  const today = dayKey(new Date().toISOString());
  const yesterday = dayKey(new Date(Date.now() - 86_400_000).toISOString());
  const [y, m, d] = key.split("-");
  const date = `${d}/${m}${y !== today.slice(0, 4) ? `/${y}` : ""}`;
  return key === today ? `Hôm nay · ${date}` : key === yesterday ? `Hôm qua · ${date}` : date;
}

export function StoreRequestsPage({
  onOpenRun,
  onUnseenChange,
}: {
  onOpenRun: (runId: string) => void;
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
  const [who, setWho] = useState<"mine" | "all">("mine");
  const [freshIds, setFreshIds] = useState<Set<string>>(() => new Set());
  const lastStage = useRef<Map<string, StoreRequestView["stage"]> | null>(null);
  const unseenRef = useRef(onUnseenChange);
  useEffect(() => {
    unseenRef.current = onUnseenChange;
  }, [onUnseenChange]);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const body = await json<Payload>(await fetch(`${API}?mine=1&others=1`, { cache: "no-store" }), "Không tải được danh sách Store.");
        if (cancelled) return;
        const prev = lastStage.current;
        const justFinished = prev
          ? body.requests.filter((r) => r.mine && (r.stage === "done" || r.stage === "failed") && prev.has(r.id) && prev.get(r.id) !== r.stage)
          : [];
        if (justFinished.length) {
          const done = justFinished.filter((r) => r.stage === "done");
          const failed = justFinished.filter((r) => r.stage === "failed");
          const parts = [
            done.length === 1
              ? `✓ ${done[0].storeName || done[0].sellerId} · ${num(done[0].asinCount ?? 0)} ASIN`
              : done.length
                ? `✓ ${done.length} store xong`
                : "",
            failed.length ? `✗ ${failed.map((r) => r.storeName || r.sellerId).join(", ")}` : "",
          ].filter(Boolean);
          setNotice({ tone: failed.length && !done.length ? "error" : "ok", text: parts.join("  ·  ") });
        }
        lastStage.current = new Map(body.requests.map((r) => [r.id, r.stage]));
        const unseenIds = body.requests.filter((r) => r.unseen).map((r) => r.id);
        if (unseenIds.length) {
          setFreshIds((cur) => new Set([...cur, ...unseenIds]));
          void sendJson(API, { seen: true })
            .then(() => unseenRef.current?.(0))
            .catch(() => { });
        } else {
          unseenRef.current?.(body.unseen);
        }
        setData(body);
        setError(null);
        setLoadedAt(Date.now());
        setNow(Date.now());
        const hasOpen = body.requests.some((r) => r.mine && isOpen(r));
        timer = setTimeout(load, hasOpen ? FAST_MS : SLOW_MS);
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : "Không tải được danh sách Store.");
          timer = setTimeout(load, SLOW_MS);
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [tick]);

  const requests = data?.requests ?? [];
  const queue = data?.queue ?? null;

  const mineRows = useMemo(() => requests.filter((r) => r.mine), [requests]);
  const listed = useMemo(() => (who === "all" ? requests : mineRows), [who, requests, mineRows]);
  const openRows = useMemo(() => mineRows.filter(isOpen), [mineRows]);
  const waitingIds = useMemo(() => openRows.filter((r) => r.stage === "waiting").map((r) => r.id), [openRows]);
  const anyRunning = openRows.some((r) => r.stage === "running");

  const finished = useMemo(() => {
    const sorted = listed
      .filter((r) => r.stage === "done" || r.stage === "failed")
      .sort((a, b) => Date.parse(b.finishedAt ?? b.createdAt) - Date.parse(a.finishedAt ?? a.createdAt));
    const seen = new Set<string>();
    return sorted.filter((r) => {
      if (seen.has(r.sellerId)) return false;
      seen.add(r.sellerId);
      return true;
    });
  }, [listed]);
  const counts = useMemo(
    () => ({
      open: openRows.length,
      all: finished.length,
      done: finished.filter((r) => r.stage === "done").length,
      failed: finished.filter((r) => r.stage === "failed").length,
    }),
    [openRows.length, finished],
  );

  const needle = deferredQuery.trim().toLowerCase();
  const shown = useMemo(
    () =>
      finished.filter((r) => {
        if (filter === "done" && r.stage !== "done") return false;
        if (filter === "failed" && r.stage !== "failed") return false;
        if (!needle) return true;
        return (
          r.sellerId.toLowerCase().includes(needle) ||
          (r.storeName ?? "").toLowerCase().includes(needle) ||
          (who === "all" && (r.requestedByName ?? "").toLowerCase().includes(needle))
        );
      }),
    [finished, filter, needle, who],
  );
  const othersOpen = useMemo(
    () =>
      who === "all" && filter === "all"
        ? requests
            .filter(
              (r) =>
                isOpen(r) &&
                (!needle ||
                  r.sellerId.toLowerCase().includes(needle) ||
                  (r.storeName ?? "").toLowerCase().includes(needle) ||
                  (r.requestedByName ?? "").toLowerCase().includes(needle)),
            )
            .sort((a, b) => (a.stage === "waiting" ? 1 : 0) - (b.stage === "waiting" ? 1 : 0) || (a.position ?? 0) - (b.position ?? 0))
        : [],
    [who, filter, requests, needle],
  );

  const days = useMemo(() => {
    const byDay = new Map<string, StoreRequestView[]>();
    for (const r of [...shown].sort((a, b) => Date.parse(b.finishedAt ?? b.createdAt) - Date.parse(a.finishedAt ?? a.createdAt))) {
      const k = dayKey(r.finishedAt ?? r.createdAt);
      const list = byDay.get(k);
      if (list) list.push(r);
      else byDay.set(k, [r]);
    }
    return [...byDay.entries()].map(([key, rows]) => ({ key, rows }));
  }, [shown]);

  async function act(id: string, fn: () => Promise<unknown>, okText?: string) {
    setBusyId(id);
    setNotice(null);
    try {
      await fn();
      if (okText) setNotice({ tone: "ok", text: okText });
      setTick((t) => t + 1);
    } catch (e) {
      setNotice({ tone: "error", text: e instanceof Error ? e.message : "Thao tác thất bại." });
    } finally {
      setBusyId(null);
    }
  }

  const FILTERS: Array<[Filter, string, string]> = [
    ["all", "Tất cả", "bg-slate-200/80 text-slate-700"],
    ["done", "Xong", "bg-emerald-100 text-emerald-800"],
    ["failed", "Lỗi", "bg-rose-100 text-rose-800"],
  ];

  return (
    <NicheChristmasShell>
    <div className={pageCls}>
      <PageHeader title="Khám phá store" loadedAt={loadedAt} onReload={() => setTick((t) => t + 1)}>
        <button
          type="button"
          onClick={() => setQueueOpen(true)}
          className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 text-[14px]/[20px] font-semibold text-slate-800 shadow-xs transition-colors hover:border-slate-400 hover:bg-slate-50"
        >
          <GearIcon size={17} weight="bold" className="text-slate-600" />
          <span>Tiến độ &amp; hàng chờ</span>
          {counts.open > 0 && (
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-bold tabular-nums ${anyRunning ? "bg-[#2D8952] text-white" : "bg-amber-100 text-amber-800"
                }`}
            >
              {anyRunning && <span aria-hidden="true" className="size-1.5 animate-pulse rounded-full bg-white" />}
              {num(counts.open)}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-[#2D8952] px-3.5 text-[14px]/[20px] font-semibold text-white shadow-xs transition-colors hover:bg-[#236E41]"
        >
          <PlusIcon size={17} weight="bold" />
          Quét Store mới
        </button>
      </PageHeader>
      <NoticeBar notice={notice} onClose={() => setNotice(null)} />
      {error && (
        <p role="alert" className="rounded-lg bg-rose-50 px-4 py-2 text-[13px] text-rose-700">
          {error}
        </p>
      )}

      <section aria-label="Khám phá store" className="overflow-clip rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-2.5">
          <SearchBox value={query} onChange={setQuery} placeholder={who === "all" ? "Tìm Store, Seller ID hoặc người gửi" : "Tìm tên Store hoặc Seller ID"} className="w-full sm:w-64" />
          <div className="flex rounded-lg bg-[#F1F5F9] p-0.5 text-[13px] font-semibold">
            {(
              [
                ["mine", "Của tôi"],
                ["all", "Mọi người"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={who === key}
                onClick={() => setWho(key)}
                className={`rounded-md px-2.5 py-1.5 ${who === key ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-800"}`}
              >
                {label}
              </button>
            ))}
          </div>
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
          {queue && (
            <div className="ml-auto flex flex-wrap items-center gap-2 text-[12px] text-slate-600">
              <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 font-medium">
                <CpuIcon size={14} weight="bold" className={queue.lanes ? "text-emerald-600" : "text-slate-400"} />
                {queue.lanes} luồng · ~{queue.runMinutes}p/store
              </span>
            </div>
          )}
        </div>

        <div className="thin-scrollbar overflow-x-auto">
          <table className="w-full min-w-[980px] border-collapse text-left">
            <thead className={theadCls}>
              <tr>
                <th className="w-56 px-4 py-3">Store</th>
                <th className="px-4 py-3 text-right">Bán/tháng</th>
                <th className="px-4 py-3 text-right">Tổng ASIN</th>
                <th className="px-4 py-3 text-right">Review TB</th>
                <th className="px-4 py-3 text-right">Mới nổi</th>
                <th className="px-4 py-3 text-right">Giá phổ biến</th>
                <th className="px-4 py-3">Top bán chạy</th>
                <th className="w-36 px-4 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {othersOpen.length > 0 && (
                <>
                  <GroupRow label="Đang chờ & đang quét" rows={othersOpen} tone="blue" />
                  {othersOpen.map((r) => {
                    const label = r.storeName || (r.sellerId.startsWith("STORE:") ? `Store ${r.sellerId.slice(6, 14)}` : r.sellerId);
                    return (
                      <tr key={r.id}>
                        <td className="px-4 py-2.5 align-middle">
                          <span className="font-semibold text-slate-900">{label}</span>
                          <span className="block text-[11px] tabular-nums text-slate-400">
                            {clock(r.createdAt)}
                            {r.requestedByName ? ` · ${r.requestedByName}` : ""}
                          </span>
                        </td>
                        <td colSpan={6} className="px-3 py-2.5 align-middle">
                          <div className="flex flex-wrap items-center gap-2 text-[12px]">
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ${
                                r.stage === "running" ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"
                              }`}
                            >
                              {r.stage === "running" ? "Đang quét" : r.position ? `Chờ #${r.position}` : "Đang chờ"}
                            </span>
                            <span className="text-slate-500">{r.progress || (r.etaMinutes ? `Ước tính ~${r.etaMinutes}p` : "Đang xếp hàng")}</span>
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-right text-[12px] text-slate-400">{r.mode === "full" ? "Quét sâu" : "Nhanh"}</td>
                      </tr>
                    );
                  })}
                </>
              )}

              {data && shown.length === 0 && othersOpen.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
                    {counts.all === 0 ? (
                      counts.open > 0 ? (
                        <button type="button" onClick={() => setQueueOpen(true)} className="inline-flex items-center gap-1.5 font-semibold text-[#2D8952] hover:underline">
                          <GearIcon size={15} weight="bold" /> Đang có {num(counts.open)} store trong hàng chờ — xem tiến độ
                        </button>
                      ) : (
                        <button type="button" onClick={() => setAdding(true)} className="inline-flex items-center gap-1.5 font-semibold text-[#2D8952] hover:underline">
                          <PlusIcon size={15} weight="bold" /> Thêm Store đầu tiên để quét
                        </button>
                      )
                    ) : (
                      "Không có store nào khớp bộ lọc."
                    )}
                  </td>
                </tr>
              )}

              {days.map((day) => (
                <Fragment key={day.key}>
                  <GroupRow label={dayLabel(day.key)} rows={day.rows} />
                  {day.rows.map((r) => (
                    <StoreRow
                      key={r.id}
                      r={r}
                      fresh={freshIds.has(r.id)}
                      busy={busyId === r.id}
                      onRetry={() =>
                        act(
                          r.id,
                          async () => json(await sendJson(API, { stores: r.storeUrl || r.sellerId, mode: r.mode }), "Không đưa lại vào hàng chờ được."),
                          `↻ ${r.storeName || r.sellerId}`,
                        )
                      }
                      onOpenRun={onOpenRun}
                    />
                  ))}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {queueOpen && (
        <StoreQueueDialog
          openRows={openRows}
          waitingIds={waitingIds}
          now={now}
          busyId={busyId}
          queue={queue}
          lark={data?.lark}
          onToggleLark={(enabled) =>
            void act(
              "lark",
              async () => json(await sendJson(API, { larkNotify: enabled }), "Không lưu được cài đặt Lark."),
              enabled ? "Đã bật thông báo Lark khi hoàn tất." : "Đã tắt thông báo Lark.",
            )
          }
          onCancelAll={() => {
            if (!waitingIds.length || !window.confirm(`Huỷ tất cả ${num(waitingIds.length)} store đang chờ?`)) return;
            void act("cancel-all", async () => json(await fetch(`${API}?all=1`, { method: "DELETE" }), "Không huỷ được."), "Đã huỷ tất cả store đang chờ.");
          }}
          onClose={() => setQueueOpen(false)}
          onCancel={(id) => void act(id, async () => json(await fetch(`${API}?id=${id}`, { method: "DELETE" }), "Không huỷ được."))}
        />
      )}

      {adding && (
        <AddStoreDialog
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

function GroupRow({ label, rows, tone = "emerald" }: { label: string; rows: StoreRequestView[]; tone?: "emerald" | "blue" }) {
  const done = rows.filter((r) => r.stage === "done").length;
  const failed = rows.filter((r) => r.stage === "failed").length;
  const asins = rows.reduce((sum, r) => sum + (r.asinCount ?? 0), 0);
  const cls =
    tone === "blue"
      ? "border-y border-sky-200/80 bg-sky-50/80 text-[12px] font-bold text-sky-900"
      : "border-y border-emerald-200/80 bg-emerald-50/80 text-[12px] font-bold text-emerald-900";
  return (
    <tr className={cls}>
      <td colSpan={8} className="px-4 py-2">
        <span className="inline-flex flex-wrap items-center gap-2">
          <span>{label}</span>
          {done > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
              <CheckCircleIcon size={12} weight="fill" /> {num(done)}
            </span>
          )}
          {failed > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-800">
              <WarningCircleIcon size={12} weight="fill" /> {num(failed)}
            </span>
          )}
          {asins > 0 && <span className="font-medium text-slate-500">{num(asins)} ASIN</span>}
        </span>
      </td>
    </tr>
  );
}

function StoreRow({
  r,
  fresh,
  busy,
  onRetry,
  onOpenRun,
}: {
  r: StoreRequestView;
  fresh: boolean;
  busy: boolean;
  onRetry: () => void;
  onOpenRun: (runId: string) => void;
}) {
  const s = r.summary;
  const failed = r.stage === "failed";
  const canOpen = Boolean(r.runId && r.stage === "done");
  const label = r.storeName || (r.sellerId.startsWith("STORE:") ? `Store ${r.sellerId.slice(6, 14)}` : r.sellerId);
  return (
    <tr
      onClick={() => canOpen && onOpenRun(r.runId!)}
      className={`transition-colors hover:bg-slate-50/70 ${canOpen ? "cursor-pointer" : ""}`}
    >
      <td className="px-4 py-3">
        <div className="flex items-center gap-2">
          {fresh && <span title="Mới xong" className="size-2 shrink-0 rounded-full bg-[#2D8952]" />}
          <span className="font-semibold text-slate-900">{label}</span>
          {failed && (
            <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
              <WarningCircleIcon size={12} weight="fill" /> Lỗi
            </span>
          )}
        </div>
        <div className="mt-0.5 text-[12px] text-slate-400">
          <span>{clock(r.finishedAt ?? r.createdAt)}</span>
          {!r.mine && r.requestedByName && <span className="ml-1.5">· {r.requestedByName}</span>}
          {failed && r.error && <span className="ml-2 text-rose-600">· {r.error}</span>}
        </div>
      </td>
      <td className="px-4 py-3 text-right font-bold tabular-nums text-slate-900">
        {s ? num(s.totalSales) : "—"}
      </td>
      <td className="px-4 py-3 text-right tabular-nums text-slate-700">
        {r.asinCount != null ? num(r.asinCount) : "—"}
      </td>
      <td className="px-4 py-3 text-right tabular-nums text-slate-700">
        {s?.avgReviews != null ? num(Math.round(s.avgReviews)) : "—"}
      </td>
      <td className="px-4 py-3 text-right tabular-nums text-slate-700">
        {s ? num(s.newWinners) : "—"}
      </td>
      <td className="px-4 py-3 text-right tabular-nums text-slate-700">
        {s?.medianPrice != null ? `$${s.medianPrice.toFixed(2)}` : "—"}
      </td>
      <td className="px-4 py-2 align-middle">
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
                  <div className="mx-auto size-11 rounded border border-slate-200 bg-slate-100" />
                )}
                <span className="mt-0.5 block">{t.sales != null ? num(t.sales) : "—"}</span>
              </a>
            ))}
          </div>
        ) : (
          <span className="text-slate-300">—</span>
        )}
      </td>
      <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
        <div className="inline-flex items-center justify-end gap-2">
          <a
            href={r.storeUrl}
            target="_blank"
            rel="noreferrer"
            title="Mở Store trên Amazon"
            className="inline-flex size-8 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-[#2D8952]"
          >
            <ArrowSquareOutIcon size={15} weight="bold" />
          </a>
          <button
            type="button"
            disabled={busy}
            onClick={onRetry}
            title="Quét lại store này"
            className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <ArrowClockwiseIcon size={14} weight="bold" /> Quét lại
          </button>
        </div>
      </td>
    </tr>
  );
}

function StoreQueueDialog({
  openRows,
  waitingIds,
  now,
  busyId,
  queue,
  lark,
  onToggleLark,
  onCancelAll,
  onClose,
  onCancel,
}: {
  openRows: StoreRequestView[];
  waitingIds: string[];
  now: number;
  busyId: string | null;
  queue: ScanQueueInfo | null;
  lark?: { linked: boolean; enabled: boolean };
  onToggleLark: (enabled: boolean) => void;
  onCancelAll: () => void;
  onClose: () => void;
  onCancel: (id: string) => void;
}) {
  const [view, setView] = useState<QueueKind>("store");
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/40 p-4 pt-[7vh]"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="store-queue-dialog-title"
        className="flex max-h-[85vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl"
      >
        <div className="flex flex-wrap items-center gap-3 bg-[#2D8952] px-4 py-3 text-white">
          <GearIcon size={18} weight="bold" aria-hidden="true" />
          <h2 id="store-queue-dialog-title" className="text-[15px] font-bold">
            Tiến độ &amp; hàng chờ của tôi ({num(openRows.length)})
          </h2>
          {queue && (
            <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-[12px] font-semibold">
              {queue.paused ? "Tạm dừng" : `${queue.lanes} luồng · ~${queue.runMinutes}p/store`}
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
          {view === "store" && waitingIds.length > 0 && (
            <button
              type="button"
              disabled={busyId === "cancel-all"}
              onClick={onCancelAll}
              className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-white px-2.5 py-1 text-[12px] font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
            >
              <XIcon size={13} weight="bold" />
              Huỷ tất cả đang chờ ({num(waitingIds.length)})
            </button>
          )}
        </div>
        <QueueKindTabs value={view} ownKind="store" ownCount={openRows.length} onChange={setView} />
        {view === "niche" ? (
          <OtherQueueList kind="niche" />
        ) : (
        <>

        {queue?.note && (
          <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-[13px] text-amber-800">{queue.note}</div>
        )}

        <div className="thin-scrollbar flex-1 overflow-auto">
          {openRows.length === 0 ? (
            <p className="px-4 py-12 text-center text-slate-500">Không có store nào đang chờ hoặc đang quét.</p>
          ) : (
            <table className="w-full border-collapse text-left">
              <thead className={theadCls}>
                <tr>
                  <th className="w-10 py-2.5 pl-4 pr-1">#</th>
                  <th className="px-2.5 py-2.5">Store</th>
                  <th className="w-36 px-2.5 py-2.5">Trạng thái</th>
                  <th className="w-56 px-2.5 py-2.5">Tiến độ</th>
                  <th className="w-20 px-2.5 py-2.5">Gửi lúc</th>
                  <th className="w-24 px-3 py-2.5 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {openRows.map((r) => {
                  const wi = waitingIds.indexOf(r.id);
                  const order = wi >= 0 ? wi + 1 : null;
                  const elapsed = r.startedAt ? Math.max(0, Math.round((now - Date.parse(r.startedAt)) / 1000)) : null;
                  const label = r.storeName || (r.sellerId.startsWith("STORE:") ? `Store ${r.sellerId.slice(6, 14)}` : r.sellerId);
                  return (
                    <tr key={r.id} className={`hover:bg-[#F8FAFC] ${busyId === r.id ? "opacity-60" : ""}`}>
                      <td className="py-2.5 pl-4 pr-1 align-middle text-[13px] font-semibold tabular-nums text-slate-400">
                        {order ?? (r.stage === "running" ? <CpuIcon size={15} weight="bold" className="text-[#2D8952]" aria-label="Đang quét" /> : "")}
                      </td>
                      <td className="px-2.5 py-2.5 align-middle">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-slate-900">{label}</span>
                          <a
                            href={r.storeUrl}
                            target="_blank"
                            rel="noreferrer"
                            title="Mở Store trên Amazon"
                            className="text-slate-400 hover:text-[#2D8952]"
                          >
                            <ArrowSquareOutIcon size={14} weight="bold" />
                          </a>
                        </div>
                      </td>
                      <td className="px-2.5 py-2.5 align-middle">
                        {r.stage === "running" ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#D1FAE5] px-2 py-0.5 text-[12px] font-semibold text-[#236E41]">
                            <span className="size-1.5 animate-pulse rounded-full bg-[#2D8952]" />
                            {r.lane ? `Đang quét (${r.lane})` : "Đang quét"}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[12px] font-semibold tabular-nums text-amber-800">
                            <HourglassMediumIcon size={12} weight="bold" />
                            {queue?.paused ? "Tạm dừng" : `Chờ #${r.position ?? "?"}`}
                            {!queue?.paused && r.etaMinutes != null && ` · ~${shortEta(r.etaMinutes)}`}
                          </span>
                        )}
                      </td>
                      <td className="px-2.5 py-2.5 align-middle">
                        {r.stage === "running" ? (
                          <div className="space-y-1">
                            <div className="flex items-center gap-1">
                              {STEPS.map((name, idx) => {
                                const stepNo = idx + 1;
                                const active = (r.step ?? 1) >= stepNo;
                                return (
                                  <span
                                    key={name}
                                    title={name}
                                    className={`h-1.5 flex-1 rounded-full ${active ? "bg-[#2D8952]" : "bg-slate-200"}`}
                                  />
                                );
                              })}
                            </div>
                            <div className="flex items-center gap-1.5 text-[12px] text-slate-500">
                              <span className="truncate">{r.progress || "Đang xử lý…"}</span>
                              {elapsed != null && (
                                <span className="inline-flex shrink-0 items-center gap-0.5 tabular-nums text-slate-400">
                                  <ClockIcon size={12} /> {elapsed}s
                                </span>
                              )}
                            </div>
                          </div>
                        ) : (
                          <span className="text-[12px] text-slate-400">Đang đợi luồng máy quét…</span>
                        )}
                      </td>
                      <td className="px-2.5 py-2.5 align-middle text-[13px] tabular-nums text-slate-500">
                        {clock(r.createdAt)}
                      </td>
                      <td className="px-3 py-2 align-middle text-right">
                        {r.stage === "waiting" && (
                          <button
                            type="button"
                            disabled={busyId === r.id}
                            onClick={() => onCancel(r.id)}
                            className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-[12px] font-semibold text-slate-600 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-40"
                          >
                            <XIcon size={13} weight="bold" /> Huỷ
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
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

function AddStoreDialog({
  queue,
  onClose,
  onSent,
}: {
  queue: ScanQueueInfo | null;
  onClose: () => void;
  onSent: (message: string) => void;
}) {
  const [text, setText] = useState("");
  const [mode, setMode] = useState<"quick" | "full">("quick");
  const [expandVariations, setExpandVariations] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sellerIds = useMemo(() => extractSellerIds(text), [text]);
  const tooMany = sellerIds.length > MAX_STORES;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!sellerIds.length || tooMany || sending) return;
    setSending(true);
    setError(null);
    try {
      const res = await json<{ created: number; already: number }>(
        await sendJson(API, { stores: text, mode, expandVariations }),
        "Không gửi được yêu cầu quét Store.",
      );
      const msg =
        res.created === 0
          ? `Đã có sẵn ${num(res.already)} store trong hàng chờ.`
          : `Đã đưa ${num(res.created)} store vào hàng chờ${res.already ? ` (${num(res.already)} store đã có sẵn)` : ""}.`;
      onSent(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không gửi được yêu cầu.");
    } finally {
      setSending(false);
    }
  }

  return (
    <div role="dialog" aria-modal="true" aria-label="Quét Store mới" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <form onSubmit={submit} className="w-full max-w-lg overflow-hidden rounded-xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <StorefrontIcon size={19} weight="bold" className="text-[#2D8952]" />
            <h2 className="text-[16px] font-bold text-slate-900">Quét Store Amazon</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Đóng" className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <XIcon size={18} weight="bold" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <div>
            <label className="mb-1.5 block text-[13px] font-semibold text-slate-700">
              Link Storefront hoặc mã Seller ID (mỗi dòng một store)
            </label>
            <textarea
              rows={5}
              autoFocus
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={"https://www.amazon.com/stores/page/5DC29D61-FB83-41FC-9BF9-29025900A626\nhttps://www.amazon.com/s?me=A1B2C3D4E5F6G7\nA3K9M2N1P4Q5R6"}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-[13px] text-slate-900 placeholder:text-slate-400 focus:border-[#2D8952] focus:outline-none focus:ring-2 focus:ring-[#2D8952]/20"
            />
            <div className="mt-1.5 flex items-center justify-between text-[12px] text-slate-500">
              <span>Nhận dạng được: <strong className="text-slate-800">{num(sellerIds.length)}</strong> store</span>
              {tooMany && <span className="font-semibold text-rose-600">Tối đa {MAX_STORES} store/lần</span>}
            </div>
          </div>

          <div className="space-y-2">
            <span className="block text-[13px] font-semibold text-slate-700">Chế độ quét</span>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setMode("quick")}
                className={`rounded-lg border p-3 text-left transition-colors ${mode === "quick" ? "border-[#2D8952] bg-blue-50/70" : "border-slate-200 hover:border-slate-300"
                  }`}
              >
                <div className="text-[13px] font-bold text-slate-900">Quét nhanh</div>
                <div className="mt-0.5 text-[12px] text-slate-500">Top bán chạy + mới nhất (~300–600 ASIN)</div>
              </button>
              <button
                type="button"
                onClick={() => setMode("full")}
                className={`rounded-lg border p-3 text-left transition-colors ${mode === "full" ? "border-[#2D8952] bg-blue-50/70" : "border-slate-200 hover:border-slate-300"
                  }`}
              >
                <div className="text-[13px] font-bold text-slate-900">Quét toàn bộ</div>
                <div className="mt-0.5 text-[12px] text-slate-500">Chia nhánh danh mục &amp; giá (tối đa 2.000 ASIN)</div>
              </button>
            </div>
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-[13px] text-slate-700 select-none">
            <input
              type="checkbox"
              checked={expandVariations}
              onChange={(e) => setExpandVariations(e.target.checked)}
              className="size-4 rounded border-slate-300 accent-[#2D8952]"
            />
            <span className="font-medium text-slate-800">Lấy cả biến thể con</span>
            <span className="text-[12px] text-slate-500">(mở trang sản phẩm để bóc thêm ASIN con)</span>
          </label>

          {queue?.note && <p className="rounded-lg bg-amber-50 px-3 py-2 text-[12px] text-amber-800">{queue.note}</p>}
          {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-[13px] text-rose-700">{error}</p>}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-[13px] font-semibold text-slate-700 hover:bg-slate-50">
            Huỷ
          </button>
          <button
            type="submit"
            disabled={!sellerIds.length || tooMany || sending}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#2D8952] px-4 py-2 text-[13px] font-semibold text-white hover:bg-[#236E41] disabled:opacity-40"
          >
            <PaperPlaneTiltIcon size={15} weight="bold" />
            {sending ? "Đang gửi…" : `Gửi quét (${num(sellerIds.length)})`}
          </button>
        </div>
      </form>
    </div>
  );
}
