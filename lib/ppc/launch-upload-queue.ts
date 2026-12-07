"use client";

import { useEffect, useSyncExternalStore } from "react";

/**
 * Hàng chờ upload "Lên camp" phía trình duyệt.
 * Server đã xếp job vào ppc_auto_upload_logs (worker chạy dần); ở đây chỉ theo dõi trạng thái
 * để panel đóng ngay sau khi bấm Upload, người dùng lên camp tiếp mà không phải chờ.
 * Để ở cấp module nên đổi tab (panel bị unmount) vẫn tiếp tục theo dõi.
 */

export type LaunchUploadJob = {
  jobId: string;
  storeName: string;
  label: string;
  status: string;
  progress?: number;
  error?: string;
  createdAt: number;
};

type Notify = (message: string, type: "success" | "error") => void;

const DONE_OK = ["SUCCESS", "PARTIAL_SUCCESS"];
const DONE_FAIL = ["FAILED", "RESULT_TIMEOUT"];
const POLL_MS = 4000;
const KEEP_DONE_MS = 60_000;

let jobs: LaunchUploadJob[] = [];
let notifyFn: Notify | null = null;
const listeners = new Set<() => void>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

function emit() {
  for (const l of listeners) l();
}

function patch(jobId: string, next: Partial<LaunchUploadJob>) {
  jobs = jobs.map((j) => (j.jobId === jobId ? { ...j, ...next } : j));
  emit();
}

export function isLaunchJobDone(status: string) {
  return DONE_OK.includes(status) || DONE_FAIL.includes(status);
}

export function isLaunchJobFailed(status: string) {
  return DONE_FAIL.includes(status);
}

export function dismissLaunchJob(jobId: string) {
  const t = timers.get(jobId);
  if (t) clearTimeout(t);
  timers.delete(jobId);
  jobs = jobs.filter((j) => j.jobId !== jobId);
  emit();
}

function poll(jobId: string) {
  const tick = async () => {
    timers.delete(jobId);
    if (!jobs.some((j) => j.jobId === jobId)) return;
    try {
      const res = await fetch(`/api/ppc/auto-upload?id=${encodeURIComponent(jobId)}`, { cache: "no-store" });
      const json = await res.json().catch(() => ({}));
      const log = json.data?.log;
      if (res.ok && json.success && log) {
        const status = String(log.status || "");
        const error = log.errorMessage ?? log.error_message ?? log.resultSummary ?? log.result_summary;
        patch(jobId, { status, progress: log.progressPct ?? log.progress_pct, error: error || undefined });
        const job = jobs.find((j) => j.jobId === jobId);
        if (DONE_OK.includes(status)) {
          notifyFn?.(`Upload lên Amazon thành công: ${job?.label ?? jobId}`, "success");
          timers.set(jobId, setTimeout(() => dismissLaunchJob(jobId), KEEP_DONE_MS));
          return;
        }
        if (DONE_FAIL.includes(status)) {
          // Lỗi thì giữ lại đến khi người dùng tự tắt, để còn đọc lý do.
          notifyFn?.(`Upload thất bại (${job?.label ?? jobId}): ${error || status}`, "error");
          return;
        }
      }
    } catch { }
    timers.set(jobId, setTimeout(tick, POLL_MS));
  };
  void tick();
}

export function enqueueLaunchJob(job: Omit<LaunchUploadJob, "status" | "createdAt">, notify: Notify) {
  notifyFn = notify;
  jobs = [...jobs, { ...job, status: "QUEUED", createdAt: Date.now() }];
  emit();
  poll(job.jobId);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const getSnapshot = () => jobs;
const EMPTY: LaunchUploadJob[] = [];
const getServerSnapshot = () => EMPTY;

export function useLaunchUploadJobs(notify?: Notify) {
  useEffect(() => {
    if (notify) notifyFn = notify;
  }, [notify]);
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
