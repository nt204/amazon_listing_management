"use client";

// Hàng chờ quét: ngách người dùng bấm "Thêm & quét" (lib/niche-research/scan-requests.ts). Hiện vị trí trong hàng, giờ
// dự kiến, tiến độ từng bước của lượt đang quét (máy quét báo 1/4 → 4/4) và báo khi xong / lỗi. Tự tải lại mỗi 5 giây
// khi còn ngách đang chờ / đang quét, 30 giây khi hàng trống.
import { useEffect, useRef, useState } from "react";
import { ArrowClockwiseIcon, ArrowLineUpIcon, CheckCircleIcon, ClockIcon, CpuIcon, HourglassMediumIcon, PushPinIcon, StopCircleIcon, WarningCircleIcon, XIcon } from "@phosphor-icons/react";
import type { ScanQueueInfo, ScanRequestView } from "@/lib/niche-research/scan-requests";
import { clock, elapsed, json, num, sendJson } from "./scan-ui";

const STEPS = ["Search Amazon", "Số liệu SellerSprite", "AI phân loại", "Keyword rank"];
const FAST_MS = 5_000;
const SLOW_MS = 30_000;
const DONE_PREVIEW = 5;

function eta(minutes: number | null) {
  if (minutes == null) return "";
  if (minutes < 60) return `~${minutes}p`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `~${h}g${m ? `${m}p` : ""}`;
}

/** Người gửi: chấm chữ cái đầu + tên ngắn; rê chuột xem giờ gửi. */
function Who({ name, at }: { name: string; at: string }) {
  const short = (name || "?").replace(/\s*\(.*\)\s*$/, "").trim() || name || "?";
  const hue = [...short].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  return (
    <span title={`${name || "?"} · ${clock(at)}`} className="inline-flex items-center gap-1 text-[12px] text-slate-500">
      <span
        aria-hidden="true"
        className="flex size-5 items-center justify-center rounded-full text-[10px] font-bold text-white"
        style={{ background: `hsl(${hue} 55% 48%)` }}
      >
        {short.charAt(0).toUpperCase()}
      </span>
      <span className="max-w-[9rem] truncate">{short}</span>
    </span>
  );
}

export function ScanQueue({
  refreshKey,
  onOpenRun,
  onNotice,
}: {
  /** Đổi giá trị → tải lại ngay (vừa thêm ngách vào hàng). */
  refreshKey: unknown;
  onOpenRun: (runId: string) => void;
  onNotice: (tone: "ok" | "error", text: string) => void;
}) {
  const [data, setData] = useState<{ requests: ScanRequestView[]; queue: ScanQueueInfo } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [showAllDone, setShowAllDone] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  // Tải lại ngay sau khi bấm "Quét lại"
  const [tick, setTick] = useState(0);
  // Trạng thái lần tải trước — để báo "đã quét xong" khi một ngách vừa chuyển sang Xong / Lỗi
  const lastStage = useRef<Map<string, ScanRequestView["stage"]> | null>(null);
  const noticeRef = useRef(onNotice);
  useEffect(() => {
    noticeRef.current = onNotice;
  }, [onNotice]);

  const active = (data?.requests ?? []).some((r) => r.stage === "waiting" || r.stage === "running" || r.stage === "crawled");

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const body = await json<{ requests: ScanRequestView[]; queue: ScanQueueInfo }>(
          await fetch("/api/niche-research/scan-requests", { cache: "no-store" }),
          "Không tải được hàng chờ quét.",
        );
        if (cancelled) return;
        const prev = lastStage.current;
        if (prev) {
          const finished = body.requests.filter((r) => (r.stage === "done" || r.stage === "failed") && prev.has(r.id) && prev.get(r.id) !== r.stage);
          const done = finished.filter((r) => r.stage === "done");
          const failed = finished.filter((r) => r.stage === "failed");
          if (done.length === 1) noticeRef.current("ok", `Đã quét xong "${done[0].keyword}" — ${num(done[0].asinCount ?? 0)} ASIN đúng chủ đề.`);
          else if (done.length > 1) noticeRef.current("ok", `Đã quét xong ${done.length} ngách: ${done.map((r) => r.keyword).join(", ")}.`);
          if (failed.length) noticeRef.current("error", `Quét lỗi: ${failed.map((r) => `"${r.keyword}"`).join(", ")} — xem trong hàng chờ.`);
        }
        lastStage.current = new Map(body.requests.map((r) => [r.id, r.stage]));
        setData(body);
        setError(null);
        setNow(Date.now());
        const busy = body.requests.some((r) => r.stage === "waiting" || r.stage === "running" || r.stage === "crawled");
        timer = setTimeout(load, busy ? FAST_MS : SLOW_MS);
      } catch (e) {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : String(e));
        timer = setTimeout(load, SLOW_MS);
      }
    };
    void load();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [refreshKey, tick]);

  // Đồng hồ "đã chạy x phút" chạy mỗi giây khi có ngách đang quét
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(id);
  }, [active]);

  async function cancel(id: string) {
    setBusyId(id);
    try {
      await json(await fetch(`/api/niche-research/scan-requests?id=${id}`, { method: "DELETE" }), "Không huỷ được.");
      setData((cur) => (cur ? { ...cur, requests: cur.requests.map((r) => (r.id === id ? { ...r, stage: "cancelled", status: "cancelled" } : r)) } : cur));
    } catch (e) {
      onNotice("error", e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  }

  async function cancelRunning(r: ScanRequestView) {
    if (!r.runId) return;
    setBusyId(r.id);
    try {
      await json(await sendJson("/api/niche-research/runs", { cancel: [r.runId] }), "Không dừng được.");
      onNotice("ok", `Đã dừng "${r.keyword}".`);
      setTick((t) => t + 1);
    } catch (e) {
      onNotice("error", e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  }

  async function cancelAllWaiting() {
    setBusyId("all");
    try {
      const res = await json<{ cancelled?: number }>(
        await fetch("/api/niche-research/scan-requests?allWaiting=1", { method: "DELETE" }),
        "Không huỷ được hàng chờ.",
      );
      setTick((t) => t + 1);
      onNotice("ok", `Đã xoá ${num(res.cancelled ?? waiting.length)} ngách đang chờ khỏi hàng đợi.`);
    } catch (e) {
      onNotice("error", e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  }

  /** "Đưa lên đầu" hàng chờ chung (bấm lại để bỏ). */
  async function pin(r: ScanRequestView) {
    setBusyId(r.id);
    try {
      await json(await sendJson("/api/niche-research/scan-requests", { id: r.id, pin: !r.pinned }, "PATCH"), "Không đổi được ưu tiên.");
      setTick((t) => t + 1);
    } catch (e) {
      onNotice("error", e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  }

  async function retry(r: ScanRequestView) {
    setBusyId(r.id);
    try {
      await json(await sendJson("/api/niche-research/scan-requests", { ids: [r.watchItemId] }), "Không đưa lại vào hàng chờ được.");
      onNotice("ok", `Đã đưa "${r.keyword}" vào lại hàng chờ.`);
      setTick((t) => t + 1);
    } catch (e) {
      onNotice("error", e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  }

  const requests = data?.requests ?? [];
  const running = requests.filter((r) => r.stage === "running");
  const waiting = requests.filter((r) => r.stage === "waiting").sort((a, b) => (a.position ?? 1e9) - (b.position ?? 1e9));
  const crawled = requests.filter((r) => r.stage === "crawled");
  const finished = requests
    .filter((r) => r.stage === "done" || r.stage === "failed")
    .sort((a, b) => Date.parse(b.finishedAt ?? b.createdAt) - Date.parse(a.finishedAt ?? a.createdAt));
  const shownFinished = showAllDone ? finished : finished.slice(0, DONE_PREVIEW);
  const queue = data?.queue;

  return (
    <section aria-label="Hàng chờ quét" className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-slate-100 px-4 py-3">
        <h2 className="text-[15px] font-bold text-slate-900">Hàng chờ quét</h2>
        {queue && (
          <span
            className="inline-flex items-center gap-1.5 rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[12px] font-semibold tabular-nums text-[#236E41]"
            title={"Yêu cầu quét đi trước ngách định kỳ. Chia lượt công bằng: mỗi người lần lượt một cụm. Bấm ⇡ để đưa một cụm lên đầu."}
          >
            <CpuIcon size={13} weight="bold" aria-hidden="true" />
            {queue.lanes} luồng · ~{queue.runMinutes}p/cụm
          </span>
        )}
        <span className="ml-auto flex items-center gap-2 text-[13px] tabular-nums text-slate-500">
          {running.length > 0 && <span className="font-semibold text-[#236E41]">{running.length} đang quét</span>}
          {waiting.length > 0 && (
            <>
              <span>{num(waiting.length)} đang chờ</span>
              <button
                type="button"
                disabled={busyId === "all"}
                onClick={cancelAllWaiting}
                className="rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-[12px] font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-40"
              >
                {busyId === "all" ? "Đang xoá…" : "Xoá hết hàng chờ"}
              </button>
            </>
          )}
        </span>
      </div>

      {queue?.note && (
        <p role="status" className="border-b border-amber-100 bg-amber-50 px-4 py-2 text-[13px] text-amber-800">
          {queue.note}
        </p>
      )}
      {error && (
        <p role="alert" className="border-b border-rose-100 bg-rose-50 px-4 py-2 text-[13px] text-rose-700">
          {error}
        </p>
      )}

      {data && requests.length === 0 && (
        <p className="px-4 py-4 text-[13px] text-slate-500">Chưa có ngách nào trong hàng chờ. Thêm ngách ở trên rồi bấm “Thêm &amp; quét”.</p>
      )}

      <ul className="divide-y divide-slate-100">
        {running.map((r) => (
          <li key={r.id} className="px-4 py-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#D1FAE5] px-2 py-0.5 text-[12px] font-semibold text-[#236E41]">
                <span aria-hidden="true" className="size-1.5 animate-pulse rounded-full bg-[#2D8952] motion-reduce:animate-none" />
                Đang quét
              </span>
              <span className="font-semibold text-slate-900">{r.keyword}</span>
              <Who name={r.requestedByName} at={r.createdAt} />
              {r.lane && (
                <span title={`Luồng ${r.lane}`} className="inline-flex items-center gap-0.5 rounded bg-slate-800 px-1.5 text-[11px] font-bold text-white">
                  <CpuIcon size={11} weight="bold" aria-hidden="true" />
                  {r.lane}
                </span>
              )}
              <span className="ml-auto text-[12px] tabular-nums text-slate-500">đã chạy {elapsed(r.startedAt, now)}</span>
              {r.runId && (
                <button
                  type="button"
                  disabled={busyId === r.id}
                  onClick={() => cancelRunning(r)}
                  title="Dừng lượt đang chạy"
                  aria-label={`Dừng ${r.keyword}`}
                  className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[12px] font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-40"
                >
                  <StopCircleIcon size={13} weight="bold" />
                  Dừng
                </button>
              )}
            </div>
            <ol className="mt-2 grid grid-cols-4 gap-1.5" aria-label="Các bước quét">
              {STEPS.map((label, i) => {
                const step = r.step ?? 0;
                const state = i + 1 < step ? "done" : i + 1 === step ? "now" : "todo";
                return (
                  <li key={label} aria-current={state === "now" ? "step" : undefined}>
                    <div
                      className={`h-1.5 rounded-full ${state === "done" ? "bg-[#2D8952]" : state === "now" ? "bg-[#6EE7B7]" : "bg-slate-200"}`}
                    />
                    <p className={`mt-1 truncate text-[12px] ${state === "todo" ? "text-slate-400" : "font-semibold text-slate-700"}`}>
                      {i + 1}. {label}
                    </p>
                  </li>
                );
              })}
            </ol>
            {r.progress && <p className="mt-1 truncate text-[12px] text-slate-500">{r.progress}</p>}
          </li>
        ))}

        {crawled.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2 py-0.5 text-[12px] font-semibold text-amber-800">
              <HourglassMediumIcon size={13} weight="bold" aria-hidden="true" />
              Chờ SellerSprite
            </span>
            <span className="font-semibold text-slate-900">{r.keyword}</span>
            <span className="text-[12px] text-slate-500">Đã quét xong Amazon{r.progress ? ` — ${r.progress}` : ""}. Tự chạy tiếp khi SellerSprite hết chặn.</span>
          </li>
        ))}

        {waiting.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
            <span
              className={`inline-flex min-w-[3.25rem] items-center justify-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-semibold tabular-nums ${
                r.pinned ? "bg-[#2D8952] text-white" : "bg-slate-100 text-slate-700"
              }`}
              title={r.pinned ? "Được đưa lên đầu" : undefined}
            >
              {r.pinned ? <PushPinIcon size={13} weight="fill" aria-hidden="true" /> : <ClockIcon size={13} weight="bold" aria-hidden="true" />}#{r.position ?? "?"}
            </span>
            <span className="font-semibold text-slate-900">{r.keyword}</span>
            <Who name={r.requestedByName} at={r.createdAt} />
            {r.attempts > 0 && (
              <span title={r.error ?? ""} className="rounded bg-amber-100 px-1 text-[11px] font-bold text-amber-800">
                ↻{r.attempts}
              </span>
            )}
            <span className="ml-auto inline-flex items-center gap-1 text-[12px] tabular-nums text-slate-500" title="Ước tính bắt đầu sau">
              {r.etaMinutes != null ? (
                <>
                  <HourglassMediumIcon size={13} aria-hidden="true" />
                  {eta(r.etaMinutes)}
                </>
              ) : queue?.paused ? (
                <span className="font-semibold text-amber-700">Tạm dừng</span>
              ) : (
                ""
              )}
            </span>
            <button
              type="button"
              onClick={() => void pin(r)}
              disabled={busyId === r.id}
              aria-label={r.pinned ? `Bỏ ưu tiên ${r.keyword}` : `Đưa ${r.keyword} lên đầu`}
              title={r.pinned ? "Bỏ ưu tiên" : "Đưa lên đầu hàng chờ"}
              className={`rounded-md p-1 disabled:opacity-50 ${r.pinned ? "text-[#2D8952] hover:bg-[#D1FAE5]" : "text-slate-400 hover:bg-[#D1FAE5] hover:text-[#236E41]"}`}
            >
              {r.pinned ? <PushPinIcon size={14} weight="fill" /> : <ArrowLineUpIcon size={14} weight="bold" />}
            </button>
            <button
              type="button"
              onClick={() => void cancel(r.id)}
              disabled={busyId === r.id}
              aria-label={`Huỷ quét ${r.keyword}`}
              title="Bỏ khỏi hàng chờ (ngách vẫn trong danh sách theo dõi)"
              className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
            >
              <XIcon size={14} weight="bold" />
            </button>
          </li>
        ))}

        {shownFinished.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
            {r.stage === "done" ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[12px] font-semibold text-emerald-700">
                <CheckCircleIcon size={13} weight="bold" aria-hidden="true" />
                Xong
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[12px] font-semibold text-rose-700">
                <WarningCircleIcon size={13} weight="bold" aria-hidden="true" />
                Lỗi
              </span>
            )}
            <span className="font-semibold text-slate-900">{r.keyword}</span>
            <Who name={r.requestedByName} at={r.createdAt} />
            {r.stage === "done" ? (
              <span className="inline-flex items-baseline gap-1 tabular-nums">
                <span className="text-[14px] font-bold text-emerald-700">{num(r.asinCount ?? 0)}</span>
                <span className="text-[12px] text-slate-500">ASIN</span>
                <span className="ml-1 text-[12px] text-slate-400">✓ {clock(r.finishedAt)}</span>
              </span>
            ) : (
              <span className="min-w-0 truncate text-[12px] text-rose-700" title={r.error ?? ""}>
                {r.error ?? "Lỗi"} · {r.attempts}×
              </span>
            )}
            <span className="ml-auto flex items-center gap-1.5">
              {r.stage === "done" && r.runId && (
                <button
                  type="button"
                  onClick={() => onOpenRun(r.runId!)}
                  className="min-h-[30px] rounded-md border border-slate-300 bg-white px-2.5 text-[13px] font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Xem
                </button>
              )}
              {r.stage === "failed" && (
                <button
                  type="button"
                  onClick={() => void retry(r)}
                  disabled={busyId === r.id}
                  className="inline-flex min-h-[30px] items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 text-[13px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <ArrowClockwiseIcon size={13} weight="bold" aria-hidden="true" />
                  Quét lại
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>

      {finished.length > DONE_PREVIEW && (
        <button
          type="button"
          onClick={() => setShowAllDone((v) => !v)}
          className="w-full border-t border-slate-100 px-4 py-2 text-left text-[13px] font-semibold text-[#236E41] hover:bg-[#F8FAFC]"
        >
          {showAllDone ? "Thu gọn" : `Xem thêm ${num(finished.length - DONE_PREVIEW)} ngách đã xong / lỗi trong 24 giờ qua`}
        </button>
      )}
    </section>
  );
}
