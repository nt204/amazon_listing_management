// Tiến trình từng phần của máy quét ngách (ô "Tiến trình" trang Quản lý quét): mỗi ô cho biết phần đó LÚC NÀY có chạy
// không — số việc trong 60 phút qua + lần chạy được gần nhất — để nhìn là biết phần nào đang đứng (09/12/2026: bản cũ
// cộng dồn 24 giờ nên "SellerSprite 21%" còn đỏ cả ngày sau khi đã hết chặn).
// Không gọi SellerSprite / Helium 10 trực tiếp (gọi thử từ máy khác có thể làm hỏng token đang dùng).
import "server-only";

import { getAppSetting, getDatabaseClient } from "../db";
import { aiUsageCostUsd, type AiUsage } from "./ai-usage";
import { getH10BackfillOverview } from "./h10-backfill";
import { getScannerHeartbeats } from "./scanner-auth";
import { scannerConnection } from "./scanner-connection";
import { getScannerSettings } from "./scanner-settings";
import { activeSellerSpriteBlock } from "./sellersprite-block";
import { sellerSpriteCallsByHour } from "./sellersprite-pace";
import { getXrayBorrow } from "./xray-borrow";
import { countRemoteRunsLastHour, countResumeHitsStock, getQueueBuckets } from "./watch-store";

export type HealthLevel = "ok" | "warn" | "error" | "idle";

export interface SourceHealth {
  key: "scanner" | "amazon" | "sellersprite" | "helium10" | "ai" | "queue";
  name: string;
  level: HealthLevel;
  /** Một dòng chính, vd "12 ngách xong · 2 lỗi". */
  summary: string;
  /** Các dòng phụ (từng luồng, lỗi gần nhất, lần chạy được gần nhất…). */
  lines: string[];
  /** Lần chạy được gần nhất (ISO) — UI hiện "x phút trước". */
  at: string | null;
}

interface RunRow {
  status: string;
  error: string | null;
  log: string[] | null;
  finished_at: Date | null;
  ai_usage: AiUsage | null;
}

const pct = (a: number, b: number) => (b ? Math.round((100 * a) / b) : 0);
const shorten = (text: string, max = 140) => {
  const one = text.split("\n")[0].replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max)}…` : one;
};
const vnTime = (iso: string) =>
  new Date(iso).toLocaleTimeString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit" });
const num = (n: number) => n.toLocaleString("vi-VN");

/** Lỗi do trang Amazon (quá giờ, captcha, chặn) — không lẫn lỗi SellerSprite/AI. */
const AMAZON_ERROR_RE = /page\.goto|amazon|captcha|net::ERR|Timeout \d+ms|navigat|bị chặn/i;
const SS_ERROR_RE = /sellersprite/i;
/** Lỗi AI: chỉ khớp tên rõ ràng (bản cũ /AI/i khớp cả "waiting" trong log Playwright → đếm nhầm lỗi Amazon thành lỗi AI). */
const AI_ERROR_RE = /AI phân loại lỗi|CheapKey|\bCodex\b|\bGemini\b|\bOpenAI\b/;
const AI_LOG_ERROR_RE = /(Codex lỗi|API lỗi|Claude lỗi|Codex hết hạn mức|AI phân loại lỗi)/;

export async function getSourceHealth(teamId: string): Promise<SourceHealth[]> {
  const sql = await getDatabaseClient();
  const [runs, lastOk, settings, heartbeats, ssBlock, ssLastHour, stock, crawledLastHour, h10, h10LastHour, queue, legacyBeat] =
    await Promise.all([
      sql<RunRow[]>`
        SELECT status, error, log, finished_at, ai_usage FROM niche_research_runs
        WHERE team_id = ${teamId} AND created_at > NOW() - INTERVAL '60 minutes' AND status IN ('completed', 'failed')
          AND options ? 'scannerHost'
        ORDER BY created_at DESC
      `,
      sql<{ at: Date | null }[]>`
        SELECT MAX(finished_at) AS at FROM niche_research_runs
        WHERE team_id = ${teamId} AND status = 'completed' AND options ? 'scannerHost'
      `,
      getScannerSettings(),
      getScannerHeartbeats(),
      activeSellerSpriteBlock(),
      countRemoteRunsLastHour(),
      countResumeHitsStock(),
      sql<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM niche_watch_resume_hits WHERE saved_at > NOW() - INTERVAL '60 minutes'`,
      getH10BackfillOverview().catch(() => null),
      sql<{ checked: number; promoted: number }[]>`
        SELECT COUNT(*)::int AS checked, COUNT(*) FILTER (WHERE status = 'promoted')::int AS promoted
        FROM niche_h10_backfill WHERE checked_at > NOW() - INTERVAL '60 minutes'
      `,
      getQueueBuckets(teamId),
      getAppSetting<{ host: string; at: string; note: string }>("niche_scanner_heartbeat").catch(() => null),
    ]);
  const ssCalls = await sellerSpriteCallsByHour().catch(() => null);
  const borrow = await getXrayBorrow().catch(() => null);
  const completed = runs.filter((r) => r.status === "completed");
  const failed = runs.filter((r) => r.status === "failed");
  const lastOkAt = lastOk[0]?.at?.toISOString() ?? null;
  const sinceOk = lastOkAt ? ` · xong gần nhất lúc ${vnTime(lastOkAt)}` : "";

  // --- Máy quét: từng luồng ---
  const beats = heartbeats.length ? heartbeats : legacyBeat ? [legacyBeat] : [];
  const lanes = beats.map((b) => ({ ...b, conn: scannerConnection(b.at) }));
  const alive = lanes.filter((l) => l.conn !== "disconnected");
  const scanner: SourceHealth = {
    key: "scanner",
    name: "Máy quét",
    level: settings.paused ? "idle" : !lanes.length ? "idle" : alive.length === lanes.length ? "ok" : alive.length ? "warn" : "error",
    summary: settings.paused
      ? "Đang tạm dừng (trang Cấu hình)"
      : !lanes.length
        ? "Chưa có luồng nào báo về"
        : `${alive.length}/${lanes.length} luồng đang chạy`,
    lines: lanes.map(
      (l) => `${l.host.replace(/^[^/]*\/?/, "") || "main"}: ${l.conn === "disconnected" ? `im từ ${vnTime(l.at)} — ` : ""}${shorten(l.note, 90)}`,
    ),
    at: lanes.map((l) => l.at).sort().at(-1) ?? null,
  };

  // --- Amazon (trang search) ---
  const amazonErrors = failed.filter((r) => AMAZON_ERROR_RE.test(r.error ?? "") && !SS_ERROR_RE.test(r.error ?? ""));
  const amazonTried = completed.length + amazonErrors.length + crawledLastHour[0].n;
  const amazon: SourceHealth = {
    key: "amazon",
    name: "Amazon (trang search)",
    level: !amazonTried
      ? "idle"
      : amazonErrors.length && !completed.length && !crawledLastHour[0].n
        ? "error"
        : amazonErrors.length * 4 > amazonTried
          ? "warn"
          : "ok",
    summary: !amazonTried
      ? "Chưa quét ngách nào 60 phút qua"
      : `${completed.length + crawledLastHour[0].n} ngách quét xong · ${amazonErrors.length} lỗi`,
    lines: [
      ...(crawledLastHour[0].n || stock ? [`Đã quét Amazon, chờ SellerSprite: ${num(stock)} ngách`] : []),
      ...(amazonErrors[0]?.error ? [`Lỗi gần nhất: ${shorten(amazonErrors[0].error, 90)}`] : []),
    ],
    at: lastOkAt,
  };

  // --- SellerSprite ---
  let ssHave = 0;
  let ssTotal = 0;
  for (const run of completed) {
    for (const line of run.log ?? []) {
      const m = /có số liệu (\d+)\/(\d+) ASIN/.exec(line);
      if (m) {
        ssHave += Number(m[1]);
        ssTotal += Number(m[2]);
      }
    }
  }
  const ssErrors = failed.filter((r) => SS_ERROR_RE.test(r.error ?? ""));
  const hourFull = settings.hourlyLimit > 0 && ssLastHour >= settings.hourlyLimit;
  const sellersprite: SourceHealth = {
    key: "sellersprite",
    name: "SellerSprite",
    level: ssBlock ? "error" : ssErrors.length && !completed.length ? "error" : ssErrors.length || hourFull ? "warn" : ssTotal ? "ok" : "idle",
    summary: ssBlock
      ? `Đang chặn — nghỉ tới ${vnTime(ssBlock.until)} (lần ${ssBlock.streak})`
      : `Đã tra ${ssLastHour}${settings.hourlyLimit ? `/${settings.hourlyLimit}` : ""} ngách trong 60 phút${hourFull ? " — đủ, chờ" : ""}`,
    lines: [
      ...(ssTotal ? [`Có số liệu ${pct(ssHave, ssTotal)}% ASIN (${num(ssHave)}/${num(ssTotal)})`] : []),
      ...(ssCalls
        ? [
            `Lượt gọi: ${num(ssCalls.thisHour)} giờ này · ${num(ssCalls.lastHour)} giờ trước (nghỉ ${settings.ssIntervalSec}s/lượt, tối đa ~${num(
              settings.ssIntervalSec > 0 ? Math.floor(3600 / settings.ssIntervalSec) : 0,
            )}/giờ)`,
          ]
        : []),
      ...(ssErrors.length ? [`${ssErrors.length} lượt lỗi: ${shorten(ssErrors[0].error ?? "", 80)}`] : []),
      ...(ssBlock ? [`Lỗi: ${shorten(ssBlock.lastError, 90)}`] : []),
    ],
    at: lastOkAt,
  };

  // --- Helium 10 bù số (hàng chờ trên server) ---
  const queued = h10?.counts.queued ?? 0;
  const h10Stale = h10?.lastCheckAt ? Date.now() - Date.parse(h10.lastCheckAt) > 15 * 60_000 : true;
  const vnHour = Number(new Date().toLocaleString("en-US", { timeZone: "Asia/Ho_Chi_Minh", hour: "numeric", hour12: false })) % 24;
  const [startH, endH] = (h10?.window ?? "22h–7h").split("–").map((v) => parseInt(v, 10));
  const inNight = startH > endH ? vnHour >= startH || vnHour < endH : vnHour >= startH && vnHour < endH;
  const shouldRun = !!h10?.enabled && (inNight || h10.dayIntervalSec != null) && queued > 0;
  const helium10: SourceHealth = {
    key: "helium10",
    name: "Helium 10 bù số",
    level: !h10 || !h10.enabled ? "idle" : h10.pausedUntil ? "warn" : shouldRun && h10Stale ? "error" : h10LastHour[0].checked ? "ok" : "idle",
    summary: !h10
      ? "Không đọc được hàng chờ"
      : !h10.enabled
        ? "Đang tắt"
        : `Đã tra ${num(h10LastHour[0].checked)} ASIN trong 60 phút · còn ${num(queued)}`,
    lines: !h10
      ? []
      : [
          h10.pausedUntil
            ? `Tạm nghỉ tới ${vnTime(h10.pausedUntil)}${h10.pauseReason ? `: ${shorten(h10.pauseReason, 70)}` : ""}`
            : inNight
              ? `Ban đêm (${h10.window}): ${h10.nightIntervalSec}s/lô`
              : h10.dayIntervalSec != null
                ? `Ban ngày: ${h10.dayIntervalSec}s/lô`
                : `Ban ngày không tra — chạy ${h10.window}`,
          `Thêm vào ngách ${num(h10LastHour[0].promoted)} ASIN trong 60 phút`,
          ...(borrow
            ? [
                borrow.active
                  ? `Đang mượn tài khoản crawl lẻ: đã dùng ${num(borrow.used)}/${num(borrow.limit)} ASIN${borrow.lastLeft != null ? ` (tài khoản còn ${num(borrow.lastLeft)})` : ""}`
                  : `Đã thôi mượn tài khoản crawl lẻ (${num(borrow.used)}/${num(borrow.limit)} ASIN)${borrow.stopReason ? `: ${shorten(borrow.stopReason, 60)}` : ""}`,
              ]
            : []),
          // Đang nghỉ (hết lượt Xray / 429 / hết phiên) thì không tra là đúng — không báo "kiểm tra worker"
          ...(shouldRun && h10Stale && !h10.pausedUntil ? [`Không thấy tra từ ${h10.lastCheckAt ? vnTime(h10.lastCheckAt) : "?"} — kiểm tra worker`] : []),
        ],
    at: h10?.lastCheckAt ?? null,
  };

  // --- AI ---
  let aiErrors = 0;
  let aiLastError: string | null = null;
  for (const run of runs) {
    for (const line of run.log ?? []) {
      if (AI_LOG_ERROR_RE.test(line)) {
        aiErrors += 1;
        aiLastError ??= line.replace(/^\[[^\]]*\]\s*/, "");
      }
    }
  }
  const aiFailedRuns = failed.filter((r) => AI_ERROR_RE.test(r.error ?? ""));
  const cost = runs.reduce((sum, r) => sum + aiUsageCostUsd(r.ai_usage), 0);
  const ai: SourceHealth = {
    key: "ai",
    name: "AI phân loại",
    level: !runs.length ? "idle" : aiFailedRuns.length ? "error" : aiErrors ? "warn" : "ok",
    summary: !runs.length
      ? "Chưa có lượt nào 60 phút qua"
      : aiFailedRuns.length
        ? `${aiFailedRuns.length} lượt lỗi AI`
        : aiErrors
          ? `${aiErrors} lần lỗi, đã chuyển dự phòng`
          : `Ổn · $${cost.toFixed(3)} trong 60 phút`,
    lines: [
      ...(aiFailedRuns[0]?.error ? [shorten(aiFailedRuns[0].error, 90)] : aiLastError ? [shorten(aiLastError, 90)] : []),
    ],
    at: lastOkAt,
  };

  // --- Hàng đợi: còn bao nhiêu cho lần 1 chuẩn + tốc độ ---
  const firstPass = queue.crawled + queue.failedDue + queue.failedWaiting + queue.requeued + queue.neverRun;
  const rate = completed.length; // ngách xong / giờ (60 phút qua)
  const etaHours = rate ? firstPass / rate : null;
  const byType = Object.entries(queue.firstPassByType)
    .sort((a, b) => b[1] - a[1])
    .map(([type, n]) => `${type} ${num(n)}`)
    .join(" · ");
  const queueHealth: SourceHealth = {
    key: "queue",
    name: "Hàng đợi",
    level: !firstPass && !queue.weekly ? "ok" : rate ? "ok" : settings.paused ? "idle" : "warn",
    summary: firstPass ? `Còn ${num(firstPass)} ngách cần lần 1 chuẩn` : `Lần 1 xong · ${num(queue.weekly)} ngách chờ quét tuần`,
    lines: [
      ...(byType ? [byType] : []),
      `Thiếu số ${num(queue.requeued)} · chưa quét ${num(queue.neverRun)} · lỗi ${num(queue.failedDue + queue.failedWaiting)}` +
        (queue.crawled ? ` · đã quét trước ${num(queue.crawled)}` : ""),
      ...(firstPass && queue.weekly ? [`Sau đó quét tuần ${num(queue.weekly)} ngách`] : []),
      rate
        ? `Tốc độ ${rate} ngách/giờ${etaHours != null && firstPass ? ` → xong lần 1 khoảng ${etaHours < 1 ? "dưới 1 giờ" : `${Math.round(etaHours)} giờ`}` : ""}`
        : "Chưa có ngách nào xong 60 phút qua",
    ],
    at: null,
  };

  return [scanner, amazon, sellersprite, helium10, ai, queueHealth].map((h) =>
    h.key === "scanner" || h.key === "queue" || h.key === "helium10" ? h : { ...h, summary: h.summary + (h.level === "error" ? sinceOk : "") },
  );
}
