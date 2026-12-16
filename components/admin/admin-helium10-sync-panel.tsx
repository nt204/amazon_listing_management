"use client";

import { useState, useEffect, useCallback } from "react";
import {
  ArrowsClockwise,
  CheckCircle,
  CircleNotch,
  ClockCounterClockwise,
  Hourglass,
  MagnifyingGlass,
  Play,
  Storefront,
  TextAa,
  SlidersHorizontal,
  Stop,
  UploadSimple,
  WarningCircle,
  XCircle,
} from "@phosphor-icons/react";
import { useRef } from "react";
import { Helium10SettingsModal } from "@/components/helium10-settings-modal";
import type { SearchVolumeStatus as SearchVolumeStatusResponse } from "@/lib/ppc/search-volume";
import {
  DEFAULT_H10_RANK_CRAWL_CONFIG,
  describeH10RankCrawlScope,
  normalizeH10RankCrawlConfig,
  type H10RankCrawlConfig,
} from "@/lib/ppc/h10-rank-crawl-config";

type CookieInfo = { status: string; updatedAt?: string | null; hasCookies: boolean; plan?: string | null };

const REFRESH_OPTIONS: Array<{ value: number | null; label: string }> = [
  { value: 3, label: "3 ngày" },
  { value: 7, label: "7 ngày" },
  { value: 14, label: "14 ngày" },
  { value: 30, label: "30 ngày" },
  { value: null, label: "Mỗi tháng (ngày 1)" },
];

const sameConfig = (a: H10RankCrawlConfig | null, b: H10RankCrawlConfig) =>
  !!a && JSON.stringify(normalizeH10RankCrawlConfig(a)) === JSON.stringify(normalizeH10RankCrawlConfig(b));

/** Thời gian còn lại ước theo tốc độ thật của lượt đang chạy (ASIN đã quét / thời gian đã chạy). */
const formatEta = (remaining: number, queried: number, startedAt: string, nowMs: number) => {
  const elapsedSec = (nowMs - new Date(startedAt).getTime()) / 1000;
  if (queried < 3 || elapsedSec <= 0 || remaining <= 0) return null;
  const sec = Math.round((remaining * elapsedSec) / queried);
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  const finish = new Date(nowMs + sec * 1000).toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" });
  return `${h > 0 ? `${h} giờ ` : ""}${m} phút (xong khoảng ${finish})`;
};

interface StoreItem {
  id: string;
  name: string;
  marketplace: string;
}

const formatCount = (value: number | null | undefined) => (typeof value === "number" ? value.toLocaleString() : "—");

/** Ô số liệu có màu: nhãn ngắn, số lớn, thanh tiến độ (nếu có tổng). */
const STAT_TONES = {
  sky: { card: "border-sky-200 bg-gradient-to-br from-sky-50 to-white", icon: "bg-sky-500 text-white", value: "text-sky-900", bar: "bg-sky-500", track: "bg-sky-100" },
  amber: { card: "border-amber-200 bg-gradient-to-br from-amber-50 to-white", icon: "bg-amber-500 text-white", value: "text-amber-900", bar: "bg-amber-500", track: "bg-amber-100" },
  emerald: { card: "border-emerald-200 bg-gradient-to-br from-emerald-50 to-white", icon: "bg-emerald-500 text-white", value: "text-emerald-900", bar: "bg-emerald-500", track: "bg-emerald-100" },
  rose: { card: "border-rose-200 bg-gradient-to-br from-rose-50 to-white", icon: "bg-rose-500 text-white", value: "text-rose-900", bar: "bg-rose-500", track: "bg-rose-100" },
} as const;

function StatCard({
  tone,
  icon,
  label,
  value,
  total,
  unit,
}: {
  tone: keyof typeof STAT_TONES;
  icon: React.ReactNode;
  label: string;
  value: number | null | undefined;
  total?: number | null;
  unit?: string;
}) {
  const t = STAT_TONES[tone];
  const percent = total && value != null ? Math.min(100, Math.round((value / total) * 100)) : null;
  return (
    <div className={`min-w-0 rounded-2xl border p-3 shadow-2xs sm:p-4 ${t.card}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-bold text-slate-700 sm:text-[15px]">{label}</span>
        <span className={`hidden h-8 w-8 shrink-0 place-items-center rounded-lg sm:grid ${t.icon}`}>{icon}</span>
      </div>
      <div className="mt-2 flex flex-wrap items-baseline gap-x-1.5">
        <span className={`font-mono text-2xl font-black tracking-tight sm:text-3xl ${t.value}`}>{formatCount(value)}</span>
        {total != null ? (
          <span className="font-mono text-[15px] font-semibold text-slate-500">/ {formatCount(total)}</span>
        ) : unit ? (
          <span className="text-[15px] font-semibold text-slate-500">{unit}</span>
        ) : null}
      </div>
      {percent !== null ? (
        <div className="mt-3 flex items-center gap-2">
          <div className={`h-2 flex-1 overflow-hidden rounded-full ${t.track}`}>
            <div className={`h-full rounded-full ${t.bar}`} style={{ width: `${percent}%` }} />
          </div>
          <span className={`font-mono text-sm font-bold ${t.value}`}>{percent}%</span>
        </div>
      ) : null}
    </div>
  );
}

/** Rút gọn thông báo lỗi dài của lượt quét thành một câu dễ đọc; bản đầy đủ để ở tooltip. */
function shortRunMessage(message: string | null | undefined) {
  if (!message) return "Không có thông tin lỗi.";
  if (/not enough uses|hết lượt/i.test(message)) return "Helium 10 đã hết lượt Cerebro/Magnet — tiến độ được giữ, chạy tiếp khi H10 có lượt mới.";
  if (/cookie|đăng nhập|login|401|403/i.test(message)) return "Cookie Helium 10 hết hạn — bấm “Nhập file cookie JSON” trong khung Cấu hình crawl.";
  return message.length > 160 ? `${message.slice(0, 157)}…` : message;
}

const formatElapsed = (fromIso: string, toMs: number) => {
  const total = Math.max(0, Math.floor((toMs - new Date(fromIso).getTime()) / 1000));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
};

export function AdminHelium10SyncPanel() {
  const [stores, setStores] = useState<StoreItem[]>([]);
  const [savedConfig, setSavedConfig] = useState<H10RankCrawlConfig | null>(null);
  const [draft, setDraft] = useState<H10RankCrawlConfig>(DEFAULT_H10_RANK_CRAWL_CONFIG);
  const [savingConfig, setSavingConfig] = useState(false);
  const [cookieInfo, setCookieInfo] = useState<CookieInfo | null>(null);
  const [status, setStatus] = useState<SearchVolumeStatusResponse | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [triggering, setTriggering] = useState(false);
  const [showCookieModal, setShowCookieModal] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploadingExcel, setUploadingExcel] = useState(false);
  const [activeTab, setActiveTab] = useState<"overview" | "history">("overview");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Load stores list
  const loadStores = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/ppc-store-access");
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.stores)) {
          setStores(data.stores);
        }
      }
    } catch {}
  }, []);

  // Load sync status
  const loadStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const res = await fetch("/api/ppc/search-volume", { cache: "no-store" });
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.data) {
          setStatus(json.data);
        }
      }
    } catch {
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  const loadConfig = useCallback(async () => {
    try {
      const res = await fetch("/api/ppc/search-volume/config", { cache: "no-store" });
      const json = await res.json();
      if (res.ok && json.success) {
        setSavedConfig(json.data);
        setDraft(json.data);
      }
    } catch {}
  }, []);

  const loadCookieInfo = useCallback(async () => {
    try {
      const res = await fetch("/api/settings/helium10", { cache: "no-store" });
      if (res.ok) setCookieInfo(await res.json());
    } catch {}
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- tải dữ liệu lúc mở tab
    loadStores();
  }, [loadStores]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- tải dữ liệu lúc mở tab
    void loadConfig();
    void loadCookieInfo();
  }, [loadConfig, loadCookieInfo]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingExcel(true);
    setError(null);
    setNotice(null);

    const formData = new FormData();
    formData.append("file", file);
    formData.append("marketplace", "US");

    try {
      const res = await fetch("/api/ppc/search-volume/import", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Không thể nạp file Excel Search Volume.");
      }
      setNotice(data.message || "Đã nạp file Search Volume thành công!");
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Lỗi khi tải file Excel lên.");
    } finally {
      setUploadingExcel(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const configDirty = !sameConfig(savedConfig, draft);

  const saveConfig = async (): Promise<boolean> => {
    setSavingConfig(true);
    setError(null);
    try {
      const res = await fetch("/api/ppc/search-volume/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Không lưu được cấu hình.");
      setSavedConfig(json.data);
      setDraft(json.data);
      await loadStatus();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không lưu được cấu hình.");
      return false;
    } finally {
      setSavingConfig(false);
    }
  };

  const toggleStore = (name: string) => {
    const upper = name.toUpperCase();
    setDraft((prev) => ({
      ...prev,
      stores: prev.stores.includes(upper) ? prev.stores.filter((s) => s !== upper) : [...prev.stores, upper].sort(),
    }));
  };

  const [stopping, setStopping] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- tải dữ liệu lúc mở tab
    loadStatus();
  }, [loadStatus]);

  // Job ghi tiến độ mỗi lượt Helium 10 (5–20s/lượt) nên hỏi lại 15s/lần là đủ
  useEffect(() => {
    if (status?.latestRun?.status === "running") {
      const interval = setInterval(() => {
        loadStatus();
      }, 15_000);
      return () => clearInterval(interval);
    }
  }, [status?.latestRun?.status, loadStatus]);

  const handleStartCrawl = async (force = false) => {
    const confirmMsg = force
      ? `Crawl lại toàn bộ ASIN từ đầu (bỏ qua tiến độ đã quét)?\n\nPhạm vi: ${describeH10RankCrawlScope(draft)}\n${
          asins?.done
            ? `Lưu ý: Hệ thống sẽ quét lại cả ${formatCount(asins.done)} ASIN đã xong và tiêu tốn lượt Cerebro tương ứng.`
            : "Lưu ý: Hệ thống sẽ bỏ qua checkpoint cũ và quét lại toàn bộ ASIN trong phạm vi."
        }${configDirty ? "\n(Cấu hình mới sẽ được lưu trước khi chạy)" : ""}`
      : `Chạy crawl Search Volume, Organic Rank & Sponsored Rank từ Helium 10?\n\nPhạm vi: ${describeH10RankCrawlScope(draft)}${configDirty ? "\n(Cấu hình mới sẽ được lưu trước khi chạy)" : ""}`;
    if (!window.confirm(confirmMsg)) {
      return;
    }
    if (configDirty && !(await saveConfig())) return;
    setTriggering(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/ppc/search-volume", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(force ? { force: true } : {}),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Không thể bắt đầu crawl.");
      }
      setNotice(
        force
          ? "Đang chạy crawl lại từ đầu ngầm trên server. Tiến độ tự cập nhật mỗi 15 giây, đóng trang vẫn chạy tiếp."
          : "Đang chạy crawl ngầm trên server. Tiến độ tự cập nhật mỗi 15 giây, đóng trang vẫn chạy tiếp.",
      );
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Lỗi khi khởi chạy crawl.");
    } finally {
      setTriggering(false);
    }
  };

  const handleStopCrawl = async () => {
    if (!window.confirm("Tạm dừng lượt crawl đang chạy? Dữ liệu đã kéo được giữ nguyên, bấm Chạy tiếp để quét phần còn lại.")) {
      return;
    }
    setStopping(true);
    setError(null);
    try {
      const runId = status?.latestRun?.id;
      const res = await fetch(`/api/ppc/search-volume?runId=${encodeURIComponent(runId || "")}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Không thể dừng tiến trình.");
      }
      setNotice("Đã tạm dừng. ASIN đang tra dở sẽ xong rồi mới ngắt; bấm Chạy tiếp để quét phần còn lại.");
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Lỗi khi dừng tiến trình.");
    } finally {
      setStopping(false);
    }
  };

  const isRunning = status?.latestRun?.status === "running";
  const latestRun = status?.latestRun ?? null;
  const asins = status?.asins ?? null;
  const canResume = !!asins && asins.done > 0 && asins.pending > 0;
  const runProblem = !isRunning && (latestRun?.status === "interrupted" || latestRun?.status === "failed") ? latestRun : null;

  // Lượt chạy vừa kết thúc → bỏ thông báo xanh "Đang chạy crawl ngầm" để không che kết quả / lỗi thật
  const prevRunStatus = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (prevRunStatus.current === "running" && latestRun?.status !== "running") setNotice(null);
    prevRunStatus.current = latestRun?.status;
  }, [latestRun?.status]);

  // Đồng hồ chạy thật (tính từ started_at), chỉ tick khi đang chạy
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!isRunning) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [isRunning]);

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
      {/* Tab Navigation: Điều khiển & Lịch sử */}
      <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50/70 px-4 py-2 sm:px-5">
        <button
          type="button"
          onClick={() => setActiveTab("overview")}
          className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-bold transition cursor-pointer ${
            activeTab === "overview"
              ? "bg-white text-sky-700 shadow-2xs border border-slate-200"
              : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
          }`}
        >
          <SlidersHorizontal size={14} weight={activeTab === "overview" ? "fill" : "regular"} />
          <span>Điều khiển & Tiến độ</span>
          {isRunning && (
            <span className="flex h-2 w-2 rounded-full bg-sky-500 animate-ping" />
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("history")}
          className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-bold transition cursor-pointer ${
            activeTab === "history"
              ? "bg-white text-sky-700 shadow-2xs border border-slate-200"
              : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
          }`}
        >
          <ClockCounterClockwise size={14} weight={activeTab === "history" ? "fill" : "regular"} />
          <span>Lịch sử lượt quét</span>
          {Array.isArray(status?.recentRuns) && status.recentRuns.length > 0 && (
            <span className="rounded-full bg-slate-200 px-1.5 py-0.2 text-xs font-mono font-bold text-slate-700">
              {status.recentRuns.length}
            </span>
          )}
        </button>

        <div className="ml-auto flex items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            className="hidden"
            onChange={handleFileChange}
          />
          <button
            type="button"
            disabled={uploadingExcel}
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-sm font-bold text-emerald-800 hover:bg-emerald-100 shadow-2xs transition cursor-pointer disabled:opacity-50"
            title="Nạp trực tiếp file Excel xuất từ Helium 10 Cerebro/Magnet hoặc DataDive"
          >
            {uploadingExcel ? (
              <CircleNotch size={14} className="animate-spin text-emerald-700" />
            ) : (
              <UploadSimple size={14} weight="bold" className="text-emerald-700" />
            )}
            <span>{uploadingExcel ? "Đang nạp..." : "Nạp Excel SV"}</span>
          </button>
          <button
            type="button"
            onClick={() => loadStatus()}
            disabled={loadingStatus}
            title="Làm mới trạng thái"
            className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
          >
            <ArrowsClockwise size={14} className={loadingStatus ? "animate-spin" : ""} />
          </button>
        </div>
      </div>

      {/* 4 ô số liệu chính (luôn hiện, bất kể tab) */}
      <div className="grid grid-cols-2 gap-3 border-b border-slate-200 bg-slate-50/60 px-4 py-4 sm:px-5 xl:grid-cols-4">
        <StatCard tone="sky" icon={<Storefront size={17} weight="fill" />} label="ASIN đã quét" value={asins?.done} total={asins?.total} />
        <StatCard tone="amber" icon={<Hourglass size={17} weight="fill" />} label="ASIN còn lại" value={asins?.pending} unit="ASIN" />
        <StatCard tone="emerald" icon={<TextAa size={17} weight="bold" />} label="Keyword có Volume" value={status?.coverage?.withVolume} total={status?.coverage?.keywords} />
        <StatCard tone="rose" icon={<MagnifyingGlass size={17} weight="bold" />} label="Keyword còn thiếu" value={status?.coverage?.missing} unit="keyword" />
      </div>

      <div className="p-4 sm:p-5 space-y-4">
        {/* Thông báo kết quả */}
        {error && (
          <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-rose-800 text-sm font-semibold">
            <WarningCircle size={15} weight="fill" className="shrink-0" />
            <span>{error}</span>
          </div>
        )}
        {notice && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-emerald-800 text-sm font-semibold">
            <CheckCircle size={15} weight="fill" className="shrink-0" />
            <span>{notice}</span>
          </div>
        )}
        {runProblem && (
          <div
            className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border-l-4 border px-4 py-3 text-[15px] ${
              runProblem.status === "failed"
                ? "border-rose-200 border-l-rose-500 bg-rose-50 text-rose-800"
                : "border-amber-200 border-l-amber-500 bg-amber-50 text-amber-900"
            }`}
          >
            <div className="flex min-w-0 basis-full items-start gap-2 sm:basis-0 sm:flex-1">
              <WarningCircle size={20} weight="fill" className="mt-0.5 shrink-0" />
              <div className="min-w-0">
                <div className="font-bold">
                  {runProblem.status === "failed" ? "Lượt quét gần nhất bị lỗi" : "Lượt quét gần nhất đang tạm dừng"}
                  {runProblem.finished_at && (
                    <span className="font-medium opacity-75">
                      {" "}· {new Date(runProblem.finished_at).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" })}
                      {" "}· {runProblem.scope_label || runProblem.store_name || "Tất cả store"}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 break-words font-medium" title={runProblem.message || undefined}>{shortRunMessage(runProblem.message)}</p>
              </div>
            </div>
            {asins && asins.pending > 0 && (
              <button
                type="button"
                onClick={() => handleStartCrawl(false)}
                disabled={triggering}
                className="flex shrink-0 items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-[15px] font-bold text-white shadow-sm hover:bg-sky-700 disabled:opacity-50 cursor-pointer"
              >
                <Play size={14} weight="fill" /> Chạy tiếp ({formatCount(asins.pending)} ASIN)
              </button>
            )}
          </div>
        )}

        {/* Bảng Tiến Trình Đang Chạy Trực Tiếp (Realtime Live Progress & Stop) */}
        {isRunning && (
          <div className="overflow-hidden rounded-xl border border-sky-200 bg-sky-50/70 p-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
              <div className="flex items-center gap-2.5">
                <span className="relative flex h-3 w-3">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-sky-400 opacity-75"></span>
                  <span className="relative inline-flex h-3 w-3 rounded-full bg-sky-600"></span>
                </span>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-black uppercase tracking-wider text-sky-900">
                      Đang Quét Dữ Liệu Thực Tế
                    </span>
                    <span className="rounded bg-sky-200 px-1.5 py-0.5 text-xs font-bold text-sky-800">
                      Live
                    </span>
                  </div>
                  <p className="text-sm font-medium text-sky-800 mt-0.5">
                    {status?.latestRun?.message || "Đang xử lý kết nối Helium 10 Cerebro..."}
                  </p>
                </div>
              </div>

              {/* Nút Dừng màu đỏ nổi bật */}
              <button
                type="button"
                onClick={handleStopCrawl}
                disabled={stopping}
                className="flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-600 px-3.5 py-1.5 text-sm font-bold text-white hover:bg-rose-700 shadow-xs transition cursor-pointer disabled:opacity-50"
              >
                {stopping ? (
                  <CircleNotch size={14} className="animate-spin" />
                ) : (
                  <Stop size={14} weight="fill" />
                )}
                <span>{stopping ? "Đang dừng..." : "Tạm dừng"}</span>
              </button>
            </div>

            {/* Tiến độ thật: ASIN đã xong (gồm checkpoint các lượt trước) / tổng ASIN đang chạy ads */}
            {(() => {
              const total = latestRun?.asins_total ?? null;
              const done = latestRun?.asins_done ?? null;
              const percent = total && done !== null ? Math.min(100, Math.round((done / total) * 100)) : null;
              return (
                <div className="space-y-1.5">
                  <div className="flex justify-between text-[13px] font-semibold text-sky-900">
                    <span>
                      {total === null ? (
                        "Đang gom keyword & ASIN cần quét..."
                      ) : (
                        <>
                          Tiến độ ASIN: <span className="font-mono font-bold">{formatCount(done)}</span> / {formatCount(total)}
                        </>
                      )}
                    </span>
                    <span className="font-mono font-bold text-sky-700">{percent === null ? "—" : `${percent}%`}</span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-sky-200/80">
                    <div
                      className={`h-full rounded-full bg-gradient-to-r from-sky-500 to-indigo-600 transition-all duration-500 ease-out ${percent === null ? "animate-pulse" : ""}`}
                      style={{ width: `${percent ?? 100}%`, opacity: percent === null ? 0.35 : 1 }}
                    />
                  </div>
                  {(() => {
                    const eta = total !== null && done !== null && latestRun?.started_at
                      ? formatEta(total - done, latestRun.asins_queried ?? 0, latestRun.started_at, nowMs)
                      : null;
                    return eta ? <p className="text-[13px] font-semibold text-sky-800">Còn khoảng {eta}</p> : null;
                  })()}
                  {latestRun?.scope_label && <p className="text-[13px] font-medium text-sky-700">Phạm vi: {latestRun.scope_label}</p>}
                </div>
              );
            })()}

            {/* Thống kê trực tiếp của lượt này */}
            <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-lg bg-white/80 p-2.5 border border-sky-100 text-sm text-slate-700">
              <div className="text-center">
                <span className="block text-xs text-slate-500 font-medium">ASIN quét lượt này</span>
                <span className="font-mono text-base font-extrabold text-slate-900">
                  {formatCount(latestRun?.asins_queried)}
                </span>
              </div>
              <div className="text-center sm:border-l border-slate-200">
                <span className="block text-xs text-slate-500 font-medium">Từ Khóa Thu Được</span>
                <span className="font-mono text-base font-extrabold text-emerald-700">
                  +{formatCount(latestRun?.keywords_upserted)}
                </span>
              </div>
              <div className="text-center sm:border-l border-slate-200">
                <span className="block text-xs text-slate-500 font-medium">Lượt Cerebro (tháng)</span>
                <span className="font-mono text-base font-bold text-slate-900">
                  {latestRun?.cerebro_calls ?? 0}
                  <span className="text-xs font-semibold text-slate-500">
                    {" "}· {formatCount(status?.budget.cerebroUsed)}/{status?.budget.cerebroLimit ? formatCount(status.budget.cerebroLimit) : "đến khi H10 hết lượt"}
                  </span>
                </span>
              </div>
              <div className="text-center sm:border-l border-slate-200">
                <span className="block text-xs text-slate-500 font-medium">Thời Gian Chạy</span>
                <span className="font-mono text-base font-bold text-sky-800">
                  {latestRun?.started_at ? formatElapsed(latestRun.started_at, nowMs) : "—"}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* NỘI DUNG TAB 1: ĐIỀU KHIỂN & TIẾN ĐỘ */}
        {activeTab === "overview" && (
          <div className="grid gap-3 md:grid-cols-3">
            {/* Cấu hình crawl: store, ngưỡng spend, chu kỳ, cookie H10 + chạy / tạm dừng */}
            <div className="flex flex-col gap-4 rounded-2xl border border-sky-200 bg-sky-50/50 p-4 md:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-[15px] font-bold text-sky-900">
                  <SlidersHorizontal size={18} weight="duotone" className="text-sky-600" /> Cấu hình crawl
                </span>
                {configDirty && <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-800">Chưa lưu</span>}
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between text-sm font-semibold text-slate-700">
                  <span className="flex items-center gap-1.5"><Storefront size={15} className="text-sky-600" /> Store</span>
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() => setDraft((prev) => ({ ...prev, stores: [] }))}
                    className="text-xs font-bold text-sky-700 hover:underline disabled:opacity-50 cursor-pointer"
                  >
                    Chọn tất cả store
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {stores.map((st) => {
                    const checked = draft.stores.length === 0 || draft.stores.includes(st.name.toUpperCase());
                    return (
                      <label
                        key={st.id}
                        className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-sm font-bold transition ${
                          checked ? "border-sky-400 bg-white text-sky-900" : "border-slate-200 bg-slate-50 text-slate-400"
                        } ${isRunning ? "opacity-60" : "cursor-pointer hover:border-sky-300"}`}
                      >
                        <input
                          type="checkbox"
                          className="accent-sky-600"
                          checked={checked}
                          disabled={isRunning}
                          onChange={() => {
                            // Đang "tất cả" mà bỏ 1 store → chuyển sang danh sách cụ thể (mọi store trừ store đó)
                            if (draft.stores.length === 0) {
                              setDraft((prev) => ({
                                ...prev,
                                stores: stores.map((x) => x.name.toUpperCase()).filter((n) => n !== st.name.toUpperCase()).sort(),
                              }));
                            } else toggleStore(st.name);
                          }}
                        />
                        {st.name}
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <label className="flex flex-col gap-1 text-sm font-semibold text-slate-700">
                  Spend 30 ngày tối thiểu ($)
                  <input
                    type="number"
                    min={0}
                    step={1}
                    disabled={isRunning}
                    value={draft.minSpend}
                    onChange={(e) => setDraft((prev) => ({ ...prev, minSpend: Math.max(0, Number(e.target.value) || 0) }))}
                    className="rounded-xl border border-sky-200 bg-white px-3 py-2 font-mono text-[15px] font-bold text-slate-800 focus:border-sky-500 focus:outline-hidden"
                  />
                  <span className="text-xs font-normal text-slate-500">0 = mọi ASIN có trong báo cáo</span>
                </label>
                <label className="flex flex-col gap-1 text-sm font-semibold text-slate-700">
                  Kéo lại rank sau
                  <select
                    disabled={isRunning}
                    value={draft.refreshDays ?? ""}
                    onChange={(e) => setDraft((prev) => ({ ...prev, refreshDays: e.target.value ? Number(e.target.value) : null }))}
                    className="rounded-xl border border-sky-200 bg-white px-3 py-2 text-[15px] font-bold text-slate-800 focus:border-sky-500 focus:outline-hidden"
                  >
                    {REFRESH_OPTIONS.map((opt) => (
                      <option key={opt.label} value={opt.value ?? ""}>{opt.label}</option>
                    ))}
                  </select>
                  <span className="text-xs font-normal text-slate-500">ASIN có rank mới hơn thì bỏ qua</span>
                </label>
                <label className="flex flex-col gap-1 text-sm font-semibold text-slate-700">
                  ASIN
                  <select
                    disabled={isRunning}
                    value={draft.activeOnly ? "active" : "all"}
                    onChange={(e) => setDraft((prev) => ({ ...prev, activeOnly: e.target.value === "active" }))}
                    className="rounded-xl border border-sky-200 bg-white px-3 py-2 text-[15px] font-bold text-slate-800 focus:border-sky-500 focus:outline-hidden"
                  >
                    <option value="active">Chỉ ads đang bật</option>
                    <option value="all">Cả ads tạm dừng</option>
                  </select>
                  <span className="text-xs font-normal text-slate-500">Ads đang bật luôn được quét trước</span>
                </label>
              </div>

              {/* Cookie Helium 10 dùng cho crawl hàng loạt */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2">
                <div className="text-sm">
                  <span className="font-semibold text-slate-700">Cookie Helium 10: </span>
                  {!cookieInfo ? (
                    <span className="text-slate-400">đang kiểm tra...</span>
                  ) : !cookieInfo.hasCookies ? (
                    <span className="font-bold text-rose-600">chưa có</span>
                  ) : (
                    <span className={`font-bold ${cookieInfo.status === "expired" || cookieInfo.status === "invalid" ? "text-rose-600" : "text-emerald-700"}`}>
                      {cookieInfo.status === "expired" ? "hết hạn" : cookieInfo.status === "invalid" ? "không hợp lệ" : "đã cài"}
                      {cookieInfo.plan ? ` · ${cookieInfo.plan}` : ""}
                      {cookieInfo.updatedAt ? (
                        <span className="font-medium text-slate-500">
                          {" "}· cập nhật {new Date(cookieInfo.updatedAt).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" })}
                        </span>
                      ) : null}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setShowCookieModal(true)}
                  className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <UploadSimple size={14} weight="bold" /> Nhập file cookie JSON
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={saveConfig}
                  disabled={!configDirty || savingConfig || isRunning}
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-sky-300 bg-white px-4 py-2.5 text-[15px] font-bold text-sky-800 hover:bg-sky-50 disabled:opacity-50 cursor-pointer"
                >
                  {savingConfig ? <CircleNotch size={15} className="animate-spin" /> : <CheckCircle size={15} weight="bold" />}
                  Lưu cấu hình
                </button>
                {isRunning ? (
                  <button
                    type="button"
                    onClick={handleStopCrawl}
                    disabled={stopping}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2.5 text-[15px] font-bold text-white shadow-xs transition hover:bg-rose-700 cursor-pointer disabled:opacity-50"
                  >
                    {stopping ? <CircleNotch size={15} className="animate-spin" /> : <Stop size={15} weight="fill" />}
                    <span>Tạm dừng</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => handleStartCrawl(false)}
                      disabled={triggering || savingConfig}
                      className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-[15px] font-bold text-white shadow-sm transition hover:bg-sky-700 disabled:opacity-50 cursor-pointer"
                    >
                      <Play size={15} weight="fill" />
                      <span>
                        {configDirty ? "Lưu & chạy" : canResume ? `Chạy tiếp (còn ${formatCount(asins?.pending)} ASIN)` : "Chạy crawl ngay"}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleStartCrawl(true)}
                      disabled={triggering || savingConfig}
                      title="Bỏ qua checkpoint đã quét và quét lại toàn bộ ASIN trong phạm vi"
                      className="flex items-center justify-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-[15px] font-bold text-amber-900 transition hover:bg-amber-100 disabled:opacity-50 cursor-pointer"
                    >
                      <ArrowsClockwise size={15} weight="bold" />
                      <span>Crawl lại từ đầu</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Trạng thái thêm (không lặp 4 ô trên) */}
            <div className="flex flex-col gap-2 rounded-2xl border border-slate-200 bg-white p-4">
              <span className="text-[15px] font-bold text-slate-800">Trạng thái</span>
              {status?.scope?.label && <span className="-mt-1 text-[13px] font-medium text-slate-500">{status.scope.label}</span>}
              <dl className="space-y-2 text-[15px]">
                <div className="flex items-center justify-between">
                  <dt className="text-slate-500">ASIN có Rank</dt>
                  <dd className="font-mono font-bold text-indigo-700">{formatCount(asins?.withRank)}</dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="text-slate-500">ASIN lỗi bỏ qua</dt>
                  <dd className={`font-mono font-bold ${asins?.failed ? "text-rose-600" : "text-slate-400"}`}>{formatCount(asins?.failed)}</dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="text-slate-500" title="Cron 0 3 3 * *, chạy theo cấu hình đã lưu">Lịch tự động</dt>
                  <dd className="font-semibold text-violet-700">03:00 ngày 3 hằng tháng</dd>
                </div>
                <div className="flex items-center justify-between border-t border-slate-100 pt-2">
                  <dt className="text-slate-500">Lượt gần nhất</dt>
                  <dd className="font-mono font-semibold text-slate-700">
                    {status?.latestRun?.finished_at
                      ? new Date(status.latestRun.finished_at).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" })
                      : (status?.latestRun?.status === "running" ? "Đang chạy..." : "Chưa có")}
                  </dd>
                </div>
              </dl>
              {status?.latestRun?.message && isRunning && (
                <div className="mt-auto truncate rounded-lg bg-sky-100 p-2 text-sm font-semibold text-sky-800 animate-pulse">
                  {status.latestRun.message}
                </div>
              )}
            </div>
          </div>
        )}

        {/* NỘI DUNG TAB 2: LỊCH SỬ CÁC LƯỢT QUÉT */}
        {activeTab === "history" && (
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
            <div className="border-b border-slate-200 bg-slate-50/80 px-4 py-2.5 flex items-center justify-between">
              <span className="text-sm font-bold text-slate-700">
                Lịch sử các lượt chạy gần nhất ({status?.recentRuns?.length || 0})
              </span>
              <span className="text-[13px] text-slate-500 font-medium">
                Tự động lưu lại số ASIN, từ khóa thu được và thông báo
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-[13px] font-bold text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-3.5 py-2">Thời gian</th>
                    <th className="px-3 py-2">Store</th>
                    <th className="px-3 py-2">Trạng thái</th>
                    <th className="px-3 py-2 text-right">Lượt Cerebro</th>
                    <th className="px-3 py-2 text-right">ASIN đã quét</th>
                    <th className="px-3 py-2 text-right">Từ khóa thu được</th>
                    <th className="px-3.5 py-2">Ghi chú / Thông báo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loadingStatus && !status ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-sm text-slate-500">
                        <div className="flex items-center justify-center gap-2">
                          <CircleNotch size={15} className="animate-spin text-sky-600" />
                          <span>Đang tải thông tin tiến độ & lịch sử quét...</span>
                        </div>
                      </td>
                    </tr>
                  ) : (!status?.recentRuns || status.recentRuns.length === 0) ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-6 text-center text-sm text-slate-400">
                        Chưa có lượt chạy nào được ghi nhận.
                      </td>
                    </tr>
                  ) : (
                    status.recentRuns.map((run) => {
                      const isRunRunning = run.status === "running";
                      const isSuccess = run.status === "completed";
                      const isFailed = run.status === "failed";
                      const isInterrupted = run.status === "interrupted";
                      return (
                        <tr key={run.id} className={isRunRunning ? "bg-sky-50/50" : "hover:bg-slate-50/70"}>
                          <td className="px-3.5 py-2.5 font-mono text-[13px] text-slate-600 whitespace-nowrap">
                            <div>{new Date(run.started_at).toLocaleTimeString("vi-VN")}</div>
                            <div className="text-xs text-slate-400">{new Date(run.started_at).toLocaleDateString("vi-VN")}</div>
                          </td>
                          <td className="px-3 py-2.5 font-bold text-slate-800 whitespace-nowrap">
                            <div className="max-w-[220px] whitespace-normal text-[13px]" title={run.scope_label || undefined}>
                              {run.scope_label || run.store_name || "Tất cả store"}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            {isRunRunning && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2 py-0.5 text-[13px] font-bold text-sky-800 animate-pulse">
                                <CircleNotch size={11} className="animate-spin" /> Đang chạy
                              </span>
                            )}
                            {isSuccess && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[13px] font-bold text-emerald-800">
                                <CheckCircle size={11} weight="fill" /> Hoàn thành
                              </span>
                            )}
                            {isFailed && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[13px] font-bold text-rose-800">
                                <XCircle size={11} weight="fill" /> Lỗi
                              </span>
                            )}
                            {isInterrupted && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[13px] font-bold text-amber-800">
                                <Stop size={11} weight="fill" /> Tạm dừng (chạy tiếp được)
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-semibold text-slate-700">
                            {run.cerebro_calls}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-semibold text-slate-700">
                            {formatCount(run.asins_queried)}
                            {run.asins_total !== null && (
                              <div className="text-xs font-normal text-slate-400">
                                tổng {formatCount(run.asins_done)}/{formatCount(run.asins_total)}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-bold text-emerald-700">
                            +{run.keywords_upserted?.toLocaleString() ?? 0}
                          </td>
                          <td className="px-3.5 py-2.5 text-slate-600 text-[13px] max-w-[280px] truncate" title={run.message || ""}>
                            {run.message || "—"}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Modal Cấu hình Cookie */}
      <Helium10SettingsModal
        isOpen={showCookieModal}
        onClose={() => setShowCookieModal(false)}
        onSaved={() => {
          setNotice("Đã cập nhật Cookie Helium 10 thành công!");
          loadCookieInfo();
          loadStatus();
        }}
      />
    </section>
  );
}
