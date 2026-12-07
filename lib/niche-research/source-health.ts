// Tình trạng các nguồn dữ liệu của máy quét ngách (trang "Máy quét"): đọc log các lượt 24 giờ qua + cấu hình đã lưu.
// Không gọi SellerSprite / Helium 10 trực tiếp (gọi thử từ máy khác có thể làm hỏng token đang dùng).
import "server-only";

import { getAppSetting, getDatabaseClient } from "../db";
import { aiUsageCostUsd, type AiUsage } from "./ai-usage";
import { CONNECTION_LABEL, scannerConnection } from "./scanner-connection";

export type HealthLevel = "ok" | "warn" | "error" | "idle";

export interface SourceHealth {
  key: "amazon" | "sellersprite" | "helium10" | "ai" | "scanner";
  name: string;
  level: HealthLevel;
  /** Một dòng tóm tắt, vd "Có số liệu 96% ASIN". */
  summary: string;
  /** Chi tiết phụ (lỗi gần nhất, lúc lưu cấu hình…). */
  detail: string | null;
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

/** Lỗi dạng "... (message) ..." → lấy message cho gọn. */
const shorten = (text: string, max = 160) => (text.length > max ? `${text.slice(0, max)}…` : text);

export async function getSourceHealth(teamId: string): Promise<SourceHealth[]> {
  const sql = await getDatabaseClient();
  const runs = await sql<RunRow[]>`
    SELECT status, error, log, finished_at, ai_usage FROM niche_research_runs
    WHERE team_id = ${teamId} AND created_at > NOW() - INTERVAL '24 hours' AND status IN ('completed', 'failed')
    ORDER BY created_at DESC LIMIT 1000
  `;
  const completed = runs.filter((r) => r.status === "completed");
  const failed = runs.filter((r) => r.status === "failed");
  const lastAt = runs[0]?.finished_at?.toISOString() ?? null;

  // --- Amazon (crawl trang search) ---
  const amazonErrors = failed.filter((r) => /amazon|captcha|search|chặn|blocked|timeout|quá giờ/i.test(r.error ?? ""));
  const amazon: SourceHealth = {
    key: "amazon",
    name: "Amazon (trang search)",
    level: runs.length === 0 ? "idle" : amazonErrors.length === 0 ? "ok" : amazonErrors.length * 4 > runs.length ? "error" : "warn",
    summary: runs.length === 0 ? "Chưa có lượt nào 24 giờ qua" : `${completed.length}/${runs.length} lượt xong`,
    detail: amazonErrors[0]?.error ? shorten(amazonErrors[0].error) : null,
    at: lastAt,
  };

  // --- SellerSprite: tỉ lệ ASIN có số liệu ("→ có số liệu 95/96 ASIN") ---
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
  const ssErrors = failed.filter((r) => /sellersprite|token/i.test(r.error ?? ""));
  const ssConfig = await getAppSetting<{ status?: string; updatedAt?: string }>("sellersprite_config").catch(() => null);
  const ssCoverage = pct(ssHave, ssTotal);
  const sellersprite: SourceHealth = {
    key: "sellersprite",
    name: "SellerSprite",
    level:
      ssErrors.length > 0 && ssTotal === 0
        ? "error"
        : ssTotal === 0
          ? "idle"
          : ssCoverage >= 85 && ssErrors.length === 0
            ? "ok"
            : ssCoverage >= 50
              ? "warn"
              : "error",
    summary: ssTotal ? `Có số liệu ${ssCoverage}% ASIN` : ssErrors.length ? `${ssErrors.length} lượt lỗi` : "Chưa có số liệu 24 giờ qua",
    detail: ssErrors[0]?.error
      ? shorten(ssErrors[0].error)
      : ssConfig?.updatedAt
        ? `Token làm mới lúc ${new Date(ssConfig.updatedAt).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}`
        : null,
    at: ssConfig?.updatedAt ?? null,
  };

  // --- Helium 10: bù sales cho ASIN SellerSprite thiếu ---
  let h10Asked = 0;
  let h10Filled = 0;
  let h10Unavailable = 0;
  let h10LastError: string | null = null;
  for (const run of runs) {
    for (const line of run.log ?? []) {
      const filled = /Helium 10 bù được (\d+)\/(\d+) ASIN/.exec(line);
      if (filled) {
        h10Filled += Number(filled[1]);
        h10Asked += Number(filled[2]);
      }
      const down = /Helium 10 không dùng được \((.*)\)/.exec(line);
      if (down) {
        h10Unavailable += 1;
        h10LastError ??= down[1];
      }
    }
  }
  const h10Config = await getAppSetting<{ status?: string; updatedAt?: string; cookies?: string }>("helium10_config").catch(
    () => null,
  );
  const h10HasCookie = Boolean(h10Config?.cookies) || Boolean(process.env.HELIUM10_COOKIES?.trim());
  const helium10: SourceHealth = {
    key: "helium10",
    name: "Helium 10",
    level: !h10HasCookie
      ? "error"
      : h10Unavailable === 0
        ? h10Asked
          ? "ok"
          : "idle"
        : h10Asked === 0
          ? "error"
          : "warn",
    summary: !h10HasCookie
      ? "Server chưa có cookie"
      : h10Unavailable
        ? `Không dùng được ${h10Unavailable} lần`
        : h10Asked
          ? `Bù được ${h10Filled}/${h10Asked} ASIN`
          : "Chưa cần bù 24 giờ qua",
    detail: h10LastError
      ? shorten(h10LastError)
      : h10Config?.updatedAt
        ? `Cookie lưu lúc ${new Date(h10Config.updatedAt).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}`
        : null,
    at: h10Config?.updatedAt ?? null,
  };

  // --- AI (Codex / Gemini API) ---
  let aiErrors = 0;
  let aiLastError: string | null = null;
  for (const run of runs) {
    for (const line of run.log ?? []) {
      if (/(Codex lỗi|API lỗi|Codex hết hạn mức)/.test(line)) {
        aiErrors += 1;
        aiLastError ??= line.replace(/^\[[^\]]*\]\s*/, "");
      }
    }
  }
  const aiFailedRuns = failed.filter((r) => /AI|gemini|codex|openai/i.test(r.error ?? ""));
  const cost = runs.reduce((sum, r) => sum + aiUsageCostUsd(r.ai_usage), 0);
  const ai: SourceHealth = {
    key: "ai",
    name: "AI phân loại",
    level: runs.length === 0 ? "idle" : aiFailedRuns.length ? "error" : aiErrors ? "warn" : "ok",
    summary: runs.length === 0 ? "Chưa có lượt nào" : aiErrors ? `${aiErrors} lần lỗi, đã chuyển dự phòng` : `Ổn · $${cost.toFixed(2)} trong 24 giờ`,
    detail: aiFailedRuns[0]?.error ? shorten(aiFailedRuns[0].error) : aiLastError ? shorten(aiLastError) : null,
    at: lastAt,
  };

  // --- Máy quét từ xa ---
  const beat = await getAppSetting<{ host: string; at: string; note: string }>("niche_scanner_heartbeat").catch(() => null);
  const conn = scannerConnection(beat?.at);
  const scanner: SourceHealth = {
    key: "scanner",
    name: "Máy quét",
    level: !beat ? "idle" : conn === "connected" ? "ok" : conn === "connecting" ? "warn" : "error",
    summary: !beat ? "Chưa có máy quét báo về" : `${CONNECTION_LABEL[conn]} · ${beat.host}`,
    detail: beat?.note ?? null,
    at: beat?.at ?? null,
  };

  return [scanner, amazon, sellersprite, helium10, ai];
}
