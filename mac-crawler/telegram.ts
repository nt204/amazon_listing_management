/**
 * Module thông báo Telegram an toàn cho Mac mini PPC Crawler.
 * - Tự động nhận diện config từ config.env (hoặc biến môi trường hệ thống).
 * - Sử dụng HTML parse mode để không bao giờ bị lỗi escape ký tự như Markdown.
 * - Hỗ trợ cả Proxy Cloudflare Worker lẫn direct Telegram API.
 * - Hỗ trợ Topic ID (Forum thread).
 * - Tự động bắt lỗi (try/catch + timeout 8s), tuyệt đối không bao giờ làm gián đoạn hay crash tiến trình crawl chính.
 */

function getEnv(name: string, fallbackName?: string): string {
  const val = process.env[name] || (fallbackName ? process.env[fallbackName] : "") || "";
  return val.trim();
}

export function isTelegramConfigured(): boolean {
  const token = getEnv("TELEGRAM_BOT_TOKEN", "PPC_TELEGRAM_BOT_TOKEN");
  const chatId = getEnv("TELEGRAM_CHAT_ID", "PPC_TELEGRAM_CHAT_ID");
  return Boolean(token && chatId);
}

export function getTelegramConfig() {
  const token = getEnv("TELEGRAM_BOT_TOKEN", "PPC_TELEGRAM_BOT_TOKEN");
  const chatId = getEnv("TELEGRAM_CHAT_ID", "PPC_TELEGRAM_CHAT_ID");
  const topicId = getEnv("TELEGRAM_TOPIC_ID", "PPC_TELEGRAM_TOPIC_ID");
  const proxyUrl = getEnv("TELEGRAM_PROXY_URL", "PPC_TELEGRAM_PROXY_URL");
  const baseUrl = proxyUrl ? proxyUrl.replace(/\/+$/, "") : "https://api.telegram.org";
  return { token, chatId, topicId, proxyUrl, baseUrl };
}

export async function answerTelegramCallbackQuery(callbackQueryId: string, text?: string): Promise<boolean> {
  const { token, baseUrl } = getTelegramConfig();
  if (!token || !callbackQueryId) return false;
  const url = `${baseUrl}/bot${token}/answerCallbackQuery`;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ callback_query_id: callbackQueryId, text: text || "" }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function sendOneTelegramMessage(
  text: string,
  topicIdOverride?: string | number,
  replyMarkup?: any,
): Promise<boolean> {
  const { token, chatId, baseUrl } = getTelegramConfig();
  const topicId = topicIdOverride ?? getEnv("TELEGRAM_TOPIC_ID", "PPC_TELEGRAM_TOPIC_ID");

  if (!token || !chatId) {
    return false;
  }

  const url = `${baseUrl}/bot${token}/sendMessage`;

  const payload: Record<string, any> = {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
  };

  if (replyMarkup) {
    payload.reply_markup = replyMarkup;
  }

  if (topicId && String(topicId).trim()) {
    payload.message_thread_id = Number(topicId);
  }

  for (let attempt = 1; attempt <= 3; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort("Telegram request timeout"), 8000);

    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (response.ok) {
        return true;
      }

      if (response.status === 429) {
        const data = await response.json().catch(() => ({}));
        const retryAfter = Number(data?.parameters?.retry_after || 5);
        if (attempt < 3) {
          console.warn(`[Telegram] Bị rate limit 429, chờ ${retryAfter}s trước khi thử lại...`);
          await new Promise((r) => setTimeout(r, (retryAfter + 1) * 1000));
          continue;
        }
      }

      const errorText = await response.text().catch(() => "");
      console.warn(`[Telegram] Gửi tin thất bại (HTTP ${response.status}): ${errorText.slice(0, 300)}`);
      return false;
    } catch (err: any) {
      if (err.name === "AbortError") {
        console.warn(`[Telegram] Gửi tin nhắn timeout sau 8s, bỏ qua.`);
        return false;
      }
      if (attempt < 3) {
        await new Promise((r) => setTimeout(r, 2000));
        continue;
      }
      console.warn(`[Telegram] Lỗi kết nối Telegram: ${err.message}`);
      return false;
    } finally {
      clearTimeout(timeout);
    }
  }

  return false;
}

const TELEGRAM_MAX_CHARS = 3900; // Telegram giới hạn 4096 ký tự/tin

/** Tách tin dài theo dòng để không bị Telegram từ chối (HTTP 400) và mất cả tin. */
function splitTelegramText(text: string): string[] {
  if (text.length <= TELEGRAM_MAX_CHARS) return [text];
  const chunks: string[] = [];
  let current = "";
  for (const rawLine of text.split("\n")) {
    const line = rawLine.length > TELEGRAM_MAX_CHARS ? `${rawLine.slice(0, TELEGRAM_MAX_CHARS - 1)}…` : rawLine;
    if (current && current.length + line.length + 1 > TELEGRAM_MAX_CHARS) {
      chunks.push(current);
      current = line;
    } else {
      current = current ? `${current}\n${line}` : line;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/** Gửi tin (HTML). Tin dài tự tách nhiều phần; trả false nếu có phần không gửi được. */
export async function sendTelegramMessage(
  text: string,
  topicIdOverride?: string | number,
  replyMarkup?: any,
): Promise<boolean> {
  const chunks = splitTelegramText(text);
  let allOk = true;
  for (let i = 0; i < chunks.length; i++) {
    const isLast = i === chunks.length - 1;
    const ok = await sendOneTelegramMessage(chunks[i], topicIdOverride, isLast ? replyMarkup : undefined);
    if (!ok) allOk = false;
  }
  return allOk;
}

export function escapeHtml(unsafe: string): string {
  return String(unsafe || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

/** Rút gọn lỗi về 1 dòng ngắn, đã escape HTML — dùng khi ghép vào tin báo. */
export function shortError(error: unknown, max = 110): string {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  const oneLine = raw.replace(/\s+/g, " ").trim();
  return escapeHtml(oneLine.length > max ? `${oneLine.slice(0, max - 1)}…` : oneLine) || "không rõ lỗi";
}

export function formatElapsed(elapsedMs: number): string {
  const totalSeconds = Math.floor(elapsedMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h${minutes}m`;
  if (minutes > 0) return `${minutes}m${seconds}s`;
  return `${seconds}s`;
}

export interface RunStoreResult {
  store: string;
  ok: boolean;
  /** Đã escape HTML. Với store OK: thông tin thêm (vd "3.200 units"). Với store lỗi: lý do. */
  note?: string;
}

/**
 * Báo cáo kết thúc 1 đợt chạy — MỌI crawler dùng chung để tin nhắn cùng một kiểu:
 *   ✅ <b>Tên đợt</b> · 2026-12-22
 *   5/5 store · 38 file · 12m3s
 *   (store lỗi mỗi store một dòng, store OK gộp một dòng)
 */
export function formatRunReport(params: {
  title: string;
  date?: string;
  results: RunStoreResult[];
  /** Hiện trong dòng thứ 2, sau số store (vd "38 file"). */
  stats?: string[];
  elapsedMs?: number;
  /** Dòng thêm cuối tin (đã escape). */
  footer?: string;
  /** Store OK có hiện kèm note trên từng dòng riêng (vd số units) thay vì gộp một dòng. */
  listOk?: boolean;
}): string {
  const ok = params.results.filter((r) => r.ok);
  const bad = params.results.filter((r) => !r.ok);
  const icon = bad.length === 0 ? "✅" : ok.length === 0 ? "❌" : "⚠️";
  const head = `${icon} <b>${escapeHtml(params.title)}</b>${params.date ? ` · ${escapeHtml(params.date)}` : ""}`;
  const summary = [
    `${ok.length}/${params.results.length} store`,
    ...(params.stats || []),
    params.elapsedMs !== undefined ? formatElapsed(params.elapsedMs) : "",
  ].filter(Boolean).join(" · ");

  const lines = [head, summary];
  for (const r of bad) {
    lines.push(`❌ <b>${escapeHtml(r.store)}</b>${r.note ? `: ${r.note}` : ""}`);
  }
  if (ok.length > 0) {
    if (params.listOk) {
      for (const r of ok) lines.push(`✅ ${escapeHtml(r.store)}${r.note ? `: ${r.note}` : ""}`);
    } else {
      lines.push(`✅ ${ok.map((r) => escapeHtml(r.store)).join(", ")}`);
    }
  }
  if (params.footer) lines.push(params.footer);
  return lines.join("\n");
}

/** 1. Báo bắt đầu ca chạy (1 dòng). */
export async function notifyCrawlerStart(params: {
  batchDate: string;
  storeNames: string[];
  workerId?: string;
}): Promise<void> {
  if (!isTelegramConfigured()) return;
  const stores = params.storeNames.map((s) => escapeHtml(s)).join(", ");
  await sendTelegramMessage(
    `🚀 <b>PPC Crawler</b> · ${escapeHtml(params.batchDate)}\nBắt đầu ${params.storeNames.length} store: ${stores}`,
  );
}

/** 2. Báo kết thúc cả ca chạy: store nào xong, store nào lỗi vì sao. */
export async function notifyCrawlerSummary(params: {
  batchDate: string;
  successStores: string[];
  /** Store lỗi; reasons[store] là lý do ngắn (nếu có). */
  failedStores: string[];
  failureReasons?: Record<string, string>;
  totalFiles: number;
  elapsedMs: number;
  workerId?: string;
  ingestionPending?: boolean;
}): Promise<void> {
  if (!isTelegramConfigured()) return;
  const results: RunStoreResult[] = [
    ...params.failedStores.map((store) => ({
      store,
      ok: false,
      note: params.failureReasons?.[store] ? shortError(params.failureReasons[store]) : undefined,
    })),
    ...params.successStores.map((store) => ({ store, ok: true })),
  ];
  const allOk = params.failedStores.length === 0;
  await sendTelegramMessage(
    formatRunReport({
      title: "PPC Crawler",
      date: params.batchDate,
      results,
      stats: [`${params.totalFiles} file đã đẩy R2`],
      elapsedMs: params.elapsedMs,
      footer: allOk
        ? params.ingestionPending ? "⏳ Server đang nạp, sẽ báo khi xong." : "📥 Server đã nạp xong."
        : "⚠️ Chưa nạp server — cần chạy lại store lỗi (checkpoint được giữ).",
    }),
  );
}

/** 3. Báo kết quả Auto Upload Bulksheet. */
export async function notifyBulkUploadResult(params: {
  storeName: string;
  fileName: string;
  /** UNKNOWN = đã gửi lên Amazon nhưng không đọc được kết quả → kiểm tra trên Amazon Ads trước khi upload lại */
  status: "SUCCESS" | "FAILED" | "UNKNOWN";
  error?: string;
  jobId?: string;
}): Promise<void> {
  if (!isTelegramConfigured()) return;
  const icon = params.status === "SUCCESS" ? "✅" : params.status === "UNKNOWN" ? "⚠️" : "❌";
  const title = params.status === "SUCCESS"
    ? "Upload Bulksheet xong"
    : params.status === "UNKNOWN"
      ? "Đã gửi Bulksheet — chưa rõ kết quả, kiểm tra trên Amazon Ads trước khi upload lại"
      : "Upload Bulksheet lỗi";
  const lines = [
    `${icon} <b>${title}</b>`,
    `${escapeHtml(params.storeName)} · <code>${escapeHtml(params.fileName)}</code>`,
  ];
  if (params.status !== "SUCCESS" && params.error) lines.push(shortError(params.error, 300));
  await sendTelegramMessage(lines.join("\n"));
}
