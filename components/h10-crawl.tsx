"use client";

// Crawl H10 theo 1 ASIN: nút <H10CrawlButton> đặt ở góc phải các màn có cột SV / Org / SP; <H10CrawlToaster> gắn ở
// app/layout.tsx nên dù đang ở màn nào, người bấm vẫn thấy "đã nhận / xếp hàng" và "đã crawl xong" (30 giây, có nút X).
// Màn đang mở ASIN đó dùng useH10CrawlDone để tự tải lại số liệu khi crawl xong.
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowsClockwise, CheckCircle, Hourglass, WarningCircle, X } from "@phosphor-icons/react";
import type { H10CrawlJob } from "@/lib/ppc/h10-asin-crawl";

const EV_QUEUED = "h10-crawl-queued";
const EV_JOBS = "h10-crawl-jobs";
const EV_REFRESH = "h10-crawl-refresh";
const EV_DONE = "h10-crawl-done";

type QueuedDetail = { job: H10CrawlJob; alreadyQueued: boolean };
export type H10CrawlDoneDetail = { asin: string; marketplace: string; status: "done" | "failed" };

const RESULT_TOAST_MS = 30_000;
const QUEUED_TOAST_MS = 8_000;
const ACTIVE_POLL_MS = 4_000;

const fmtTime = new Intl.DateTimeFormat("vi-VN", {
  timeZone: "Asia/Ho_Chi_Minh",
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** "08/12 10:26" theo giờ Việt Nam */
function timeLabel(iso: string) {
  const parts = fmtTime.formatToParts(new Date(iso));
  const v = (t: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === t)?.value || "";
  return `${v("day")}/${v("month")} ${v("hour")}:${v("minute")}`;
}

function agoLabel(iso: string, now: number) {
  const mins = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000));
  if (mins < 1) return "vừa xong";
  if (mins < 60) return `${mins} phút trước`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} giờ trước`;
  return `${Math.round(hours / 24)} ngày trước`;
}

type LastCrawl = { asin: string; lastCrawledAt: string | null; keywordCount: number; checkedAt: number };

function queueText(job: H10CrawlJob) {
  if (job.status === "running") return "Đang crawl…";
  if (job.position && job.position > 0) return `Xếp hàng, còn ${job.position} ASIN trước`;
  return "Chạy kế tiếp";
}

/** Nút "Crawl H10" cho 1 ASIN. Hiện trạng thái đang chờ / đang crawl nếu ASIN đó đang trong hàng đợi của mình. */
export function H10CrawlButton({
  asin,
  marketplace = "US",
  className = "",
}: {
  asin: string | null | undefined;
  marketplace?: string;
  className?: string;
}) {
  const normalized = (asin || "").trim().toUpperCase();
  // Job theo ASIN đang hiển thị (đổi ASIN thì job cũ tự không khớp)
  const [tracked, setTracked] = useState<{ asin: string; job: H10CrawlJob | null }>({ asin: "", job: null });
  const job = tracked.asin === normalized ? tracked.job : null;
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!normalized) return;
    const onJobs = (e: Event) => {
      const jobs = (e as CustomEvent<H10CrawlJob[]>).detail || [];
      const active = jobs.find((j) => j.asin === normalized && (j.status === "queued" || j.status === "running")) || null;
      setTracked({ asin: normalized, job: active });
    };
    window.addEventListener(EV_JOBS, onJobs);
    window.dispatchEvent(new Event(EV_REFRESH));
    return () => window.removeEventListener(EV_JOBS, onJobs);
  }, [normalized]);

  const valid = /^[A-Z0-9]{10}$/.test(normalized);
  const busy = submitting || Boolean(job);

  // Lần gần nhất có số liệu H10 cho ASIN này; tải lại khi crawl xong
  const [lastCrawl, setLastCrawl] = useState<LastCrawl | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    if (!valid) return;
    let cancelled = false;
    fetch(`/api/h10-crawl?asin=${normalized}&marketplace=${encodeURIComponent(marketplace)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data?.success) {
          setLastCrawl({ asin: normalized, lastCrawledAt: data.lastCrawledAt, keywordCount: data.keywordCount, checkedAt: Date.now() });
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [normalized, marketplace, valid, reloadKey]);
  useH10CrawlDone(normalized, () => setReloadKey((k) => k + 1));
  const last = lastCrawl?.asin === normalized ? lastCrawl : null;

  const crawl = async () => {
    if (!valid || busy) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/h10-crawl", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ asin: normalized, marketplace }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) throw new Error(data?.error || "Không xếp được lượt crawl H10.");
      setTracked({ asin: normalized, job: data.job });
      window.dispatchEvent(new CustomEvent<QueuedDetail>(EV_QUEUED, { detail: { job: data.job, alreadyQueued: data.alreadyQueued } }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSubmitting(false);
    }
  };

  const title = !valid
    ? "SKU này chưa có ASIN"
    : error
      ? error
      : job
        ? `${queueText(job)} — xong sẽ báo ở góc phải dưới`
        : `Crawl Helium 10 (Cerebro) cho ASIN ${normalized}: cập nhật SV, rank tự nhiên, rank QC mới nhất`;

  const stale = Boolean(last?.lastCrawledAt) && last!.checkedAt - new Date(last!.lastCrawledAt!).getTime() > 7 * 24 * 3600 * 1000;

  return (
    <span className="inline-flex shrink-0 items-center gap-2">
      {valid && last ? (
        <span
          className={`whitespace-nowrap text-[11px] font-semibold ${stale ? "text-amber-700" : "text-slate-500"}`}
          title={
            last.lastCrawledAt
              ? `Số liệu H10 (SV, rank tự nhiên, rank QC) của ${normalized} lấy lúc ${timeLabel(last.lastCrawledAt)} — ${agoLabel(last.lastCrawledAt, last.checkedAt)} · ${last.keywordCount.toLocaleString("en-US")} keyword`
              : `ASIN ${normalized} chưa có số liệu H10`
          }
        >
          {last.lastCrawledAt ? `H10: ${timeLabel(last.lastCrawledAt)}` : "Chưa crawl H10"}
        </span>
      ) : null}
    <button
      type="button"
      onClick={crawl}
      disabled={!valid || busy}
      title={title}
      data-tour="h10-crawl-btn"
      className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-xs font-bold transition disabled:cursor-default ${
        error
          ? "border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100"
          : busy
            ? "border-indigo-200 bg-indigo-50 text-indigo-600"
            : "border-slate-300 bg-white text-slate-700 hover:border-indigo-400 hover:text-indigo-700 disabled:opacity-50"
      } ${className}`}
    >
      {busy ? (
        job?.status === "queued" ? <Hourglass size={14} weight="bold" /> : <ArrowsClockwise size={14} weight="bold" className="animate-spin" />
      ) : error ? (
        <WarningCircle size={14} weight="bold" />
      ) : (
        <ArrowsClockwise size={14} weight="bold" />
      )}
      {busy ? (job ? (job.status === "running" ? "Đang crawl H10" : "Chờ crawl H10") : "Đang gửi…") : "Crawl H10"}
    </button>
    </span>
  );
}

/** Gọi lại `onDone` khi lượt crawl H10 của ASIN này (do mình bấm) xong — để màn đang mở tải lại SV / rank. */
export function useH10CrawlDone(asin: string | null | undefined, onDone: (detail: H10CrawlDoneDetail) => void) {
  const ref = useRef(onDone);
  useEffect(() => {
    ref.current = onDone;
  });
  const normalized = (asin || "").trim().toUpperCase();
  useEffect(() => {
    if (!normalized) return;
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<H10CrawlDoneDetail>).detail;
      if (detail?.asin === normalized && detail.status === "done") ref.current(detail);
    };
    window.addEventListener(EV_DONE, handler);
    return () => window.removeEventListener(EV_DONE, handler);
  }, [normalized]);
}

type Toast = {
  id: string;
  tone: "info" | "success" | "error";
  title: string;
  body: string;
  expiresAt: number;
};

/** Khung thông báo crawl H10 của người đang đăng nhập — gắn 1 lần ở app/layout.tsx. */
export function H10CrawlToaster() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [hasActive, setHasActive] = useState(false);
  const shownRef = useRef(new Set<string>());
  const disabledRef = useRef(false);

  const push = useCallback((toast: Omit<Toast, "expiresAt">, ms: number) => {
    setToasts((prev) => [...prev.filter((t) => t.id !== toast.id), { ...toast, expiresAt: Date.now() + ms }].slice(-5));
  }, []);
  const dismiss = useCallback((id: string) => setToasts((prev) => prev.filter((t) => t.id !== id)), []);

  const fetchJobs = useCallback(async () => {
    if (disabledRef.current) return;
    try {
      const res = await fetch("/api/h10-crawl", { cache: "no-store" });
      // Chưa đăng nhập (trang login) / không có quyền → thôi hỏi
      if (res.status === 401 || res.status === 403) {
        disabledRef.current = true;
        return;
      }
      const data = await res.json().catch(() => null);
      if (!res.ok || !Array.isArray(data?.jobs)) return;
      const jobs = data.jobs as H10CrawlJob[];
      window.dispatchEvent(new CustomEvent<H10CrawlJob[]>(EV_JOBS, { detail: jobs }));
      setHasActive(jobs.some((j) => j.status === "queued" || j.status === "running"));

      const finished = jobs.filter((j) => (j.status === "done" || j.status === "failed") && !shownRef.current.has(j.id));
      if (!finished.length) return;
      for (const job of finished) {
        shownRef.current.add(job.id);
        // Lượt "đã nhận" của job này không còn ý nghĩa
        setToasts((prev) => prev.filter((t) => t.id !== `q-${job.id}`));
        if (job.status === "done") {
          push(
            {
              id: `r-${job.id}`,
              tone: "success",
              title: `Đã crawl H10 xong · ${job.asin}${job.finishedAt ? ` · ${timeLabel(job.finishedAt)}` : ""}`,
              body: `${(job.keywordCount ?? 0).toLocaleString("en-US")} keyword — SV, rank tự nhiên, rank QC đã cập nhật${
                job.reused ? " (dùng lượt Cerebro trong 24 giờ qua, không tốn lượt H10)" : ""
              }.`,
            },
            RESULT_TOAST_MS,
          );
        } else {
          push(
            {
              id: `r-${job.id}`,
              tone: "error",
              title: `Crawl H10 lỗi · ${job.asin}${job.finishedAt ? ` · ${timeLabel(job.finishedAt)}` : ""}`,
              body: job.error || "Không rõ lỗi.",
            },
            RESULT_TOAST_MS,
          );
        }
        window.dispatchEvent(
          new CustomEvent<H10CrawlDoneDetail>(EV_DONE, {
            detail: { asin: job.asin, marketplace: job.marketplace, status: job.status as "done" | "failed" },
          }),
        );
      }
      void fetch("/api/h10-crawl", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: finished.map((j) => j.id) }),
      }).catch(() => undefined);
    } catch {
      // lỗi mạng nền — lần sau hỏi lại
    }
  }, [push]);

  // Mở trang: hỏi 1 lần (crawl xong lúc đang ở trang khác / tải lại trang vẫn được báo). Nút gửi sự kiện → hỏi ngay.
  useEffect(() => {
    const initial = setTimeout(() => void fetchJobs(), 0);
    const onQueued = (e: Event) => {
      const { job, alreadyQueued } = (e as CustomEvent<QueuedDetail>).detail;
      push(
        {
          id: `q-${job.id}`,
          tone: "info",
          title: alreadyQueued ? `ASIN ${job.asin} đã có trong hàng đợi` : `Đã nhận crawl H10 · ${job.asin}`,
          body: `${queueText(job)}. Xong sẽ báo ở đây, bạn cứ chuyển sang màn khác.`,
        },
        QUEUED_TOAST_MS,
      );
      setHasActive(true);
      void fetchJobs();
    };
    const onRefresh = () => void fetchJobs();
    const onVisible = () => {
      if (document.visibilityState === "visible") void fetchJobs();
    };
    window.addEventListener(EV_QUEUED, onQueued);
    window.addEventListener(EV_REFRESH, onRefresh);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(initial);
      window.removeEventListener(EV_QUEUED, onQueued);
      window.removeEventListener(EV_REFRESH, onRefresh);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [fetchJobs, push]);

  // Chỉ hỏi định kỳ khi có ASIN đang chờ / đang crawl
  useEffect(() => {
    if (!hasActive) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void fetchJobs();
    }, ACTIVE_POLL_MS);
    return () => clearInterval(timer);
  }, [hasActive, fetchJobs]);

  // Tự ẩn khi hết giờ
  useEffect(() => {
    if (!toasts.length) return;
    const next = Math.min(...toasts.map((t) => t.expiresAt));
    const timer = setTimeout(() => setToasts((prev) => prev.filter((t) => t.expiresAt > Date.now())), Math.max(0, next - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [toasts]);

  if (!toasts.length) return null;
  return (
    <div className="pointer-events-none fixed bottom-5 right-5 z-[80] flex w-[340px] max-w-[calc(100vw-2.5rem)] flex-col gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          role="status"
          className={`pointer-events-auto flex items-start gap-2.5 rounded-xl border bg-white px-3.5 py-3 shadow-lg ${
            t.tone === "success" ? "border-emerald-200" : t.tone === "error" ? "border-rose-200" : "border-indigo-200"
          }`}
        >
          <span className="mt-0.5 shrink-0">
            {t.tone === "success" ? (
              <CheckCircle size={18} weight="fill" className="text-emerald-500" />
            ) : t.tone === "error" ? (
              <WarningCircle size={18} weight="fill" className="text-rose-500" />
            ) : (
              <Hourglass size={18} weight="fill" className="text-indigo-500" />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-bold text-slate-900">{t.title}</div>
            <div className="mt-0.5 text-xs leading-snug text-slate-600">{t.body}</div>
          </div>
          <button
            type="button"
            aria-label="Đóng thông báo"
            onClick={() => dismiss(t.id)}
            className="-mr-1 -mt-1 shrink-0 cursor-pointer rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X size={14} weight="bold" />
          </button>
        </div>
      ))}
    </div>
  );
}
