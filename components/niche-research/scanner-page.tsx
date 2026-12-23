"use client";

// Trang "Máy quét" (mục con của Nghiên cứu ngách): số liệu hôm nay · tình trạng nguồn dữ liệu · hàng đợi sắp quét.
import { useEffect, useState } from "react";
import { ArrowLineUpIcon, PauseIcon, PlayIcon, XIcon } from "@phosphor-icons/react";
import type { SourceHealth } from "@/lib/niche-research/source-health";
import type { ScannerSettings } from "@/lib/niche-research/scanner-settings";
import { WATCH_FREQUENCY_LABEL, type WatchItem } from "@/lib/niche-research/watch";
import { RunLog } from "./run-log";
import {
  MachinePill,
  Meter,
  NoticeBar,
  PageHeader,
  Tile,
  ago,
  blueHeadCls,
  cardCls,
  clock,
  elapsed,
  fullTime,
  json,
  num,
  pageCls,
  sendJson,
  tileValue,
  useAutoReload,
  usd,
  type Notice,
  type ScanStatusWithPause,
} from "./scan-ui";

interface ScannerInfo {
  health: SourceHealth[];
  queue: WatchItem[];
  queueTotal: number;
  settings: ScannerSettings;
}

const LEVEL = {
  ok: { dot: "bg-emerald-500", label: "Ổn", text: "text-emerald-700", ring: "border-slate-200" },
  warn: { dot: "bg-amber-500", label: "Cần xem", text: "text-amber-700", ring: "border-amber-200" },
  error: { dot: "bg-rose-500", label: "Lỗi", text: "text-rose-700", ring: "border-rose-200" },
  idle: { dot: "bg-slate-300", label: "Không chạy", text: "text-slate-500", ring: "border-slate-200" },
} as const;

/** Vì sao ngách đang trong hàng đợi. */
function queueReason(item: WatchItem): { label: string; tone: string } {
  if (item.priorityAt) return { label: "Ưu tiên", tone: "bg-[#D1FAE5] text-[#236E41]" };
  if (item.lastStatus === "failed") return { label: "Quét lại lỗi", tone: "bg-rose-50 text-rose-700" };
  if (!item.lastRunId) return { label: "Chưa quét", tone: "bg-amber-50 text-amber-800" };
  if (!item.lastRunAt) return { label: "Chờ quét lại", tone: "bg-amber-50 text-amber-800" };
  return { label: `Tới hạn ${WATCH_FREQUENCY_LABEL[item.frequency].toLowerCase()}`, tone: "bg-slate-100 text-slate-700" };
}

export function ScannerPage({
  onOpenRun,
  onOpenDictionary,
  embedded = false,
}: {
  onOpenRun: (runId: string) => void;
  onOpenDictionary?: () => void;
  embedded?: boolean;
}) {
  const [status, setStatus] = useState<ScanStatusWithPause | null>(null);
  const [info, setInfo] = useState<ScannerInfo | null>(null);
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const [reloadKey, reload] = useAutoReload();
  const [notice, setNotice] = useState<Notice>(null);
  const [working, setWorking] = useState(false);
  const fail = (e: unknown) => setNotice({ tone: "error", text: e instanceof Error ? e.message : String(e) });

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch("/api/niche-research/scan-status", { cache: "no-store" }).then((r) =>
        json<ScanStatusWithPause>(r, "Không tải được trạng thái máy quét."),
      ),
      fetch("/api/niche-research/scanner", { cache: "no-store" }).then((r) =>
        json<ScannerInfo>(r, "Không tải được thông tin máy quét."),
      ),
    ])
      .then(([s, i]) => {
        if (cancelled) return;
        setStatus(s);
        setInfo(i);
        setLoadedAt(Date.now());
      })
      .catch((e) => !cancelled && fail(e));
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const now = loadedAt ?? 0;
  const paused = info?.settings.paused ?? false;

  async function togglePause() {
    setWorking(true);
    setNotice(null);
    try {
      await json(await sendJson("/api/niche-research/scanner", { settings: { paused: !paused } }, "PUT"), "Không lưu được.");
      setNotice({ tone: "ok", text: paused ? "Máy quét chạy lại trong vòng 2 phút (bỏ cả giờ nghỉ tự động nếu đang nghỉ vì lỗi)." : "Đã tạm dừng — máy quét không nhận ngách mới." });
      reload();
    } catch (e) {
      fail(e);
    } finally {
      setWorking(false);
    }
  }

  async function pauseQueueItem(id: string, keyword: string) {
    setWorking(true);
    setNotice(null);
    try {
      await json(
        await sendJson("/api/niche-research/watch", { bulk: { ids: [id], action: "pause" } }),
        "Không bỏ được khỏi hàng chờ.",
      );
      setNotice({ tone: "ok", text: `Đã bỏ "${keyword}" khỏi hàng chờ quét (ẩn trong Danh sách ngách).` });
      reload();
    } catch (e) {
      fail(e);
    } finally {
      setWorking(false);
    }
  }

  async function prioritize(id: string, on: boolean) {
    setWorking(true);
    try {
      await json(await sendJson("/api/niche-research/scanner", { prioritize: [id], on }), "Không cập nhật được hàng đợi.");
      reload();
    } catch (e) {
      fail(e);
    } finally {
      setWorking(false);
    }
  }

  const eta = (() => {
    if (!status || !loadedAt || !status.neverRun || !status.dailyLimit) return null;
    const leftToday = Math.max(0, status.dailyLimit - status.todayDone);
    if (status.neverRun <= leftToday) return "xong hôm nay";
    const days = Math.ceil((status.neverRun - leftToday) / status.dailyLimit);
    const done = new Date(loadedAt + days * 86_400_000);
    return `xong ~${done.toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit" })}`;
  })();

  return (
    <div className={pageCls}>
      <PageHeader
        title={embedded ? undefined : "Máy quét"}
        badge={<MachinePill status={status} loadedAt={loadedAt} />}
        loadedAt={loadedAt}
        onReload={reload}
      >
        {info && (
          <button
            type="button"
            disabled={working}
            onClick={togglePause}
            className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-[13px] font-semibold disabled:opacity-50 ${
              paused
                ? "bg-[#2D8952] text-white hover:bg-[#236E41]"
                : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
            }`}
          >
            {paused ? <PlayIcon size={14} weight="fill" /> : <PauseIcon size={14} weight="fill" />}
            {paused ? "Chạy lại máy quét" : "Tạm dừng máy quét"}
          </button>
        )}
      </PageHeader>

      <NoticeBar notice={notice} onClose={() => setNotice(null)} />

      {paused && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 font-semibold text-amber-900">
          Máy quét đang tạm dừng — không nhận ngách mới cho tới khi chạy lại.
        </p>
      )}

      {/* Số liệu */}
      {status && (
        <section
          aria-label="Số liệu máy quét"
          className={`grid grid-cols-2 divide-slate-100 sm:grid-cols-4 xl:grid-cols-8 xl:divide-x ${cardCls}`}
        >
          <Tile label="Hôm nay">
            <p className={tileValue}>
              {num(status.todayDone)}
              <span className="text-[15px] font-semibold text-slate-400"> / {num(status.dailyLimit)}</span>
            </p>
            <Meter value={status.todayDone} max={status.dailyLimit} />
          </Tile>
          <Tile label="Có dữ liệu">
            <p className={tileValue}>
              {num(status.crawled)}
              <span className="text-[15px] font-semibold text-slate-400"> / {num(status.active)}</span>
            </p>
            <Meter value={status.crawled} max={status.active} />
            {eta && <p className="mt-1 text-[12px] font-semibold text-[#236E41]">{eta}</p>}
          </Tile>
          <Tile
            label="ASIN POD"
            title={
              status.podStats
                ? `Quét trong kho: ${num(status.podStats.scanned)} ASIN POD (FBA + FBM) duy nhất qua mọi lượt quét. Đã loại: ${num(status.podStats.excluded)} ASIN lạc đề. Còn lại: ${num(status.podStats.onTopic)} đúng chủ đề, trong đó ${num(status.podStats.displayed)} đang hiển thị ở Khám phá ngách (lượt gần nhất của các ngách đang bật; phần còn lại thuộc lượt cũ hoặc ngách tạm dừng).`
                : "Số ASIN POD (FBA + FBM) trong kho, đếm không trùng: một ASIN có ở nhiều ngách hay nhiều lượt quét chỉ tính một lần."
            }
          >
            <p className={tileValue}>{num(status.podStats?.scanned ?? status.podAsins ?? 0)}</p>
          </Tile>
          <Tile
            label="Tốc độ"
            title="Số ngách quét xong trong 60 phút qua; thời gian TB một ngách tính trên 3 giờ qua."
          >
            {status.speed ? (
              <>
                <p className={tileValue}>
                  {num(status.speed.lastHour)}
                  <span className="text-[15px] font-semibold text-slate-400"> ngách/giờ</span>
                </p>
                <p className="text-[12px] text-slate-500">
                  {status.speed.avgSeconds != null ? `TB ${duration(status.speed.avgSeconds)}/ngách · ` : ""}
                  24h: {num(status.speed.last24h)}
                  {status.speed.lanes > 1 ? ` · ${status.speed.lanes} luồng` : ""}
                </p>
              </>
            ) : (
              <p className="mt-0.5 text-[16px]/[28px] font-semibold text-slate-400">–</p>
            )}
          </Tile>
          <Tile label="Đang quét" title={status.running?.progress}>
            {status.running ? (
              <>
                <p className="mt-0.5 truncate text-[16px]/[28px] font-bold text-slate-950">{status.running.keyword}</p>
                <p className="text-[12px] text-slate-500">
                  {clock(status.running.startedAt)} · {elapsed(status.running.startedAt, now)}
                </p>
              </>
            ) : (
              <p className="mt-0.5 text-[16px]/[28px] font-semibold text-slate-400">–</p>
            )}
          </Tile>
          <Tile label="Xong gần nhất">
            <p className={tileValue}>{clock(status.lastFinishedAt)}</p>
            <p className="text-[12px] text-slate-500">{ago(status.lastFinishedAt, now)}</p>
          </Tile>
          <Tile label="Lỗi đang chờ">
            <p className={`${tileValue} ${status.failed ? "!text-rose-600" : ""}`}>{num(status.failed)}</p>
          </Tile>
          <Tile label="Chi phí AI" title="Ước tính theo bảng giá Gemini. Codex trên máy quét không tính tiền.">
            {status.aiCost?.runs ? (
              <>
                <p className={tileValue}>{usd(status.aiCost.todayUsd)}</p>
                <p className="text-[12px] text-slate-500">
                  hôm nay · tổng {usd(status.aiCost.totalUsd)}
                  {info?.settings.aiDailyBudgetUsd ? ` · hạn ${usd(info.settings.aiDailyBudgetUsd)}/ngày` : ""}
                </p>
              </>
            ) : (
              <p className="mt-0.5 text-[16px]/[28px] font-semibold text-slate-400">–</p>
            )}
          </Tile>
        </section>
      )}

      {status?.h10Backfill && <H10BackfillBar data={status.h10Backfill} />}

      {/* Tiến trình từng phần: phần nào đang không chạy */}
      <section aria-label="Tiến trình" className={`overflow-clip ${cardCls}`}>
        <div className={blueHeadCls}>
          <h2 className="text-[15px] font-bold">Tiến trình</h2>
          <span className="text-[13px] text-white/80">60 phút qua</span>
        </div>
        <div className="grid gap-3 bg-[#F8FAFC] p-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
          {(info?.health ?? []).map((h) => {
            const level = LEVEL[h.level];
            return (
              <div key={h.key} className={`rounded-lg border bg-white px-4 py-3 ${level.ring}`}>
                <div className="flex items-center justify-between gap-2">
                  <p className="font-bold text-slate-900">{h.name}</p>
                  <span className={`inline-flex items-center gap-1.5 text-[12px] font-bold ${level.text}`}>
                    <span className={`size-2 rounded-full ${level.dot}`} />
                    {level.label}
                  </span>
                </div>
                <p className="mt-1 font-semibold text-slate-800">{h.summary}</p>
                {h.lines.map((line) => (
                  <p key={line} className="mt-0.5 truncate text-[12px]/[16px] text-slate-500" title={line}>
                    {line}
                  </p>
                ))}
                {h.at && <p className="mt-1 text-[11px]/[14px] text-slate-400">Chạy được gần nhất: {ago(h.at, now)}</p>}
              </div>
            );
          })}
        </div>
      </section>

      {/* Lịch sử quét (trái) + Sắp quét (phải) */}
      <div className="grid items-start gap-4 2xl:grid-cols-[minmax(0,1fr)_400px]">
      <RunLog compact onOpenRun={onOpenRun} />
      <section
        aria-label="Sắp quét"
        className={`${cardCls} flex flex-col overflow-clip 2xl:sticky 2xl:top-0 2xl:max-h-[calc(100dvh-7rem)]`}
      >
        <div className={blueHeadCls}>
          <h2 className="text-[15px] font-bold">Sắp quét</h2>
          {info && (
            <span className="text-[13px] text-white/80">
              {num(info.queueTotal)} ngách tới hạn
              {status?.dailyLimit ? ` · ~${num(Math.ceil(info.queueTotal / status.dailyLimit))} ngày để hết` : ""}
            </span>
          )}
        </div>
        <ol className="min-h-0 flex-1 divide-y divide-slate-100 overflow-y-auto thin-scrollbar">
          {(info?.queue ?? []).map((item, index) => {
            const reason = queueReason(item);
            return (
              <li key={item.id} className="flex items-center gap-3 px-4 py-2 hover:bg-[#F8FAFC]">
                <span className="w-7 shrink-0 text-right text-[13px] font-semibold tabular-nums text-slate-400">{index + 1}</span>
                <div className="min-w-0 flex-1 truncate">
                  {item.lastRunId ? (
                    <button
                      type="button"
                      onClick={() => onOpenRun(item.lastRunId!)}
                      className="font-semibold text-slate-900 hover:text-[#2D8952] hover:underline"
                    >
                      {item.keyword}
                    </button>
                  ) : (
                    <span className="font-semibold text-slate-900">{item.keyword}</span>
                  )}
                  <span className="ml-2 text-[12px] text-slate-400 2xl:hidden">{item.nicheGroup ?? "Tự thêm"}</span>
                </div>
                <span className="hidden w-32 text-right text-[12px] text-slate-500 sm:block 2xl:hidden" title={fullTime(item.lastRunAt)}>
                  {item.lastRunAt ? `quét ${ago(item.lastRunAt, now)}` : ""}
                </span>
                <span className={`w-28 shrink-0 rounded-full px-2.5 py-0.5 text-center text-[12px] font-bold ${reason.tone}`}>
                  {reason.label}
                </span>
                <div className="flex shrink-0 items-center">
                  {item.priorityAt ? (
                    <button
                      type="button"
                      disabled={working}
                      onClick={() => prioritize(item.id, false)}
                      title="Bỏ ưu tiên"
                      aria-label={`Bỏ ưu tiên ${item.keyword}`}
                      className="rounded-md p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40"
                    >
                      <XIcon size={15} weight="bold" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={working || index === 0}
                      onClick={() => prioritize(item.id, true)}
                      title="Đưa lên đầu"
                      aria-label={`Đưa ${item.keyword} lên đầu`}
                      className="rounded-md p-2 text-slate-500 hover:bg-[#D1FAE5] hover:text-[#236E41] disabled:opacity-30"
                    >
                      <ArrowLineUpIcon size={15} weight="bold" />
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={working}
                    onClick={() => pauseQueueItem(item.id, item.keyword)}
                    title="Bỏ khỏi hàng chờ (tạm dừng)"
                    aria-label={`Bỏ ${item.keyword} khỏi hàng chờ`}
                    className="rounded-md p-2 text-slate-400 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-40"
                  >
                    <XIcon size={15} />
                  </button>
                </div>
              </li>
            );
          })}
          {info && info.queue.length === 0 && (
            <li className="px-4 py-8 text-center text-slate-500">
              <p>Không có ngách nào tới hạn.</p>
              {onOpenDictionary && (
                <button
                  type="button"
                  onClick={onOpenDictionary}
                  className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg bg-[#2D8952] px-3 py-1.5 text-[13px] font-semibold text-white hover:bg-[#236E41]"
                >
                  Quét phôi mới →
                </button>
              )}
            </li>
          )}
          {!info && <li className="px-4 py-8 text-center text-slate-500">Đang tải…</li>}
        </ol>
        {info && info.queueTotal > info.queue.length && (
          <p className="border-t border-slate-200 px-4 py-2.5 text-[13px] text-slate-500">
            + {num(info.queueTotal - info.queue.length)} ngách nữa
          </p>
        )}
      </section>
      </div>
    </div>
  );
}

/** Helium 10 bù số liệu bán cho ASIN lúc quét không có số liệu (lib/niche-research/h10-backfill.ts). */
function H10BackfillBar({ data }: { data: NonNullable<ScanStatusWithPause["h10Backfill"]> }) {
  const c = data.counts;
  const stats: Array<[string, number, string?]> = [
    ["Chờ tra", (c.queued ?? 0) + (c.running ?? 0)],
    ["Tra 24h qua", data.checkedLast24h],
    ["Đã thêm vào ngách", c.promoted ?? 0, "text-emerald-700"],
    ["Không có số liệu", c.no_sales ?? 0],
    ["Bị loại", c.excluded ?? 0],
  ];
  if (c.pending_ai) stats.push(["Chờ AI", c.pending_ai]);
  // Mỗi lượt: một lô Sales Estimator (10 ASIN, hàng bù) hoặc một lô Xray (50 ASIN, sales riêng)
  const pace = `Đêm ${data.window}: ${data.nightIntervalSec}s/lô · Ngày: ${
    data.dayIntervalSec ? `${data.dayIntervalSec}s/lô` : "nghỉ"
  }`;
  return (
    <section aria-label="Helium 10 bù số liệu" className={`px-4 py-3 ${cardCls}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p
          className="font-semibold text-slate-900"
          title="ASIN lúc quét không có số liệu bán nhưng có dấu hiệu bán được (thứ hạng cao, có đánh giá…). AI đọc trước, khả năng POD thì Helium 10 Sales Estimator tra lại (không tốn lượt Xray); đạt điều kiện thì thêm vào ngách."
        >
          Helium 10 bù số liệu bán
        </p>
        <p className="text-[12px] text-slate-500">
          {data.enabled ? pace : "Đang tắt trên máy này"}
        </p>
      </div>
      <dl className="mt-1.5 flex flex-wrap gap-x-6 gap-y-1 text-[13px]">
        {stats.map(([label, value, cls]) => (
          <div key={label} className="flex items-baseline gap-1.5">
            <dt className="text-slate-500">{label}</dt>
            <dd className={`font-semibold tabular-nums text-slate-900 ${cls ?? ""}`}>{num(value)}</dd>
          </div>
        ))}
      </dl>
      {data.prescreen && (data.counts.queued ?? 0) > 0 && (
        <p
          className="mt-1 text-[12px] text-slate-500"
          title="AI đọc trước ASIN đang chờ: khả năng POD thì Helium 10 tra; khó là POD thì loại luôn, không tốn lượt H10; chưa đọc thì chờ AI đọc xong mới tra."
        >
          AI đọc trước hàng chờ: <span className="font-semibold text-emerald-700">{num(data.prescreen.likely)}</span> khả
          năng POD (chờ tra) · {num(data.prescreen.unread)} chưa đọc
        </p>
      )}
      {data.childSales && (
        <p
          className="mt-1.5 text-[13px] text-slate-700"
          title="SellerSprite / Sales Estimator chỉ có sales của cả nhóm biến thể. Helium 10 Xray tra số của RIÊNG từng ASIN — chỉ ASIN listing ≤ 1 năm và trung bình mỗi biến thể (số cả nhóm ÷ số biến thể) bán ≥ 5/tháng (lần quét mới nhất trước); ASIN khác vẫn tra tay được bằng nút ↻. Xray hết lượt thì chờ, không lấy số cả nhóm thay; phần bù ở trên vẫn chạy."
        >
          <span className="font-semibold text-slate-900">Sales riêng ASIN (Xray):</span> chờ tra{" "}
          <span className="font-semibold tabular-nums">{num(data.childSales.queued)}</span>
          {data.childSales.queued > data.childSales.queuedTier1 && (
            <> ({num(data.childSales.queuedTier1)} nhiều biến thể, còn lại chỉ có nhãn Amazon)</>
          )}{" "}
          · đã có số riêng <span className="font-semibold tabular-nums text-emerald-700">{num(data.childSales.done)}</span> · Xray
          không có số con {num(data.childSales.noChild)} · tra 24h qua {num(data.childSales.checkedLast24h)}
          {data.childSales.skipped > 0 && <> · bỏ qua (listing &gt; 1 năm / TB mỗi biến thể &lt; 5) {num(data.childSales.skipped)}</>}
        </p>
      )}
      {data.estimatorPausedUntil && !data.pausedUntil && (
        <p className="mt-1 text-[12px] text-amber-800">
          Sales Estimator chờ tới {fullTime(data.estimatorPausedUntil)}: {data.estimatorPauseReason}
        </p>
      )}
      {data.xrayPausedUntil && !data.pausedUntil && (
        <p className="mt-1 text-[12px] text-amber-800">
          Xray chờ tới {fullTime(data.xrayPausedUntil)}: {data.xrayPauseReason}
        </p>
      )}
      {data.pausedUntil && (
        <p className="mt-1.5 text-[13px] font-semibold text-amber-800">
          Đang nghỉ tới {fullTime(data.pausedUntil)}: {data.pauseReason}
        </p>
      )}
    </section>
  );
}

/** 255 → "4 phút 15s". */
function duration(seconds: number) {
  const m = Math.floor(seconds / 60);
  const sec = Math.round(seconds % 60);
  return m ? `${m} phút${sec ? ` ${sec}s` : ""}` : `${sec}s`;
}
