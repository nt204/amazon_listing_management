// AI phân loại "Codex trước, API sau" cho máy quét ngách: dùng hạn mức Codex (đăng nhập ChatGPT Business trên máy
// quét) để phân loại tiêu đề và xem ảnh; Codex lỗi / quá giờ thì gọi API (CheapKeyAI) cho lô đó, hết hạn mức thì tạm
// bỏ qua Codex 60 phút. Bật bằng NICHE_RESEARCH_USE_CODEX=1 (chỉ đặt trên máy quét).
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import type { ModelClient, ModelRequest, ModelResponse } from "../agent-core/model-gateway";

const WORK_DIR = path.join(tmpdir(), "niche-scanner", "codex");
/** Mỗi ngách chạy trong tiến trình con riêng → ghi thời điểm tạm bỏ qua ra file để các ngách sau cũng biết. */
const COOLDOWN_FILE = path.join(tmpdir(), "niche-scanner", "codex-cooldown");
const LIMIT_COOLDOWN_MS = 60 * 60_000;
/**
 * Lô 10 tiêu đề / 8 ảnh thường mất 10–25s (chậm nhất 44s, đo 03/12/2026). Codex thỉnh thoảng treo khi lấy danh sách
 * model ("failed to refresh available models") → cắt ở 60s rồi chuyển API / thử lại.
 */
const TIMEOUT_MS = Number(process.env.NICHE_CODEX_TIMEOUT_MS) || 60_000;
/**
 * Model Codex: đo 03/12/2026 trên máy quét, gpt-6.1-terra nhanh + ổn định nhất (40 tiêu đề ~28s, 8 ảnh ~9s;
 * gpt-6.2-sol mặc định ~30s / 10s; gpt-6-luna nhanh nhưng xem ảnh sai nhiều). Đổi bằng NICHE_CODEX_MODEL.
 */
const CODEX_MODEL = process.env.NICHE_CODEX_MODEL || "gpt-6.1-terra";

/**
 * Bật Codex: NICHE_RESEARCH_USE_CODEX=1, hoặc file cờ <tmp>/niche-scanner/use-codex chứa số ngách còn được dùng
 * Codex (chạy thử N ngách — mỗi ngách trừ 1, về 0 thì tự xoá; xoá file = tắt ngay, không cần khởi động lại máy quét).
 */
const FLAG_FILE = path.join(tmpdir(), "niche-scanner", "use-codex");

let enabledThisProcess: boolean | undefined;

/** Mỗi ngách là một tiến trình con → chỉ đọc (và trừ) file cờ một lần, bước tiêu đề và bước ảnh dùng chung kết quả. */
export function codexEnabled(): boolean {
  enabledThisProcess ??= readCodexFlag();
  return enabledThisProcess;
}

function readCodexFlag(): boolean {
  if (process.env.NICHE_RESEARCH_USE_CODEX === "1") return true;
  try {
    const left = Number(readFileSync(FLAG_FILE, "utf8").trim());
    if (!(left > 0)) return false;
    if (left <= 1) rmSync(FLAG_FILE, { force: true });
    else writeFileSync(FLAG_FILE, String(left - 1));
    return true;
  } catch {
    return false;
  }
}

function codexBin(): string {
  const candidates = [process.env.NICHE_CODEX_BIN, path.join(homedir(), ".npm-global", "bin", "codex")];
  return candidates.find((c): c is string => Boolean(c && existsSync(c))) ?? "codex";
}

/** API hết tiền: nghỉ ngắn hơn Codex vì nạp tiền xong là dùng lại được ngay. */
const API_COOLDOWN_FILE = path.join(tmpdir(), "niche-scanner", "api-cooldown");
const API_COOLDOWN_MS = 15 * 60_000;
export const isApiEmptyError = (message: string) => /insufficient.{0,20}(quota|balance|credit)|\b402\b/i.test(message);

function readUntil(file: string): number {
  try {
    return Number(readFileSync(file, "utf8")) || 0;
  } catch {
    return 0;
  }
}

function writeUntil(file: string, ms: number) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, String(Date.now() + ms));
}

const cooldownUntil = () => readUntil(COOLDOWN_FILE);
const setCooldown = (ms: number) => writeUntil(COOLDOWN_FILE, ms);

/**
 * Codex (agent viết code) trả lời rất dè dặt — tiêu đề hiếm khi ghi chữ "printed" nên nó hay chọn "unknown".
 * Hướng dẫn thêm cho riêng Codex: suy luận như người bán POD trên Amazon.
 */
const CODEX_GUIDANCE = `GUIDANCE (decide like an experienced Amazon print-on-demand seller; titles rarely say "printed"):
- production "pod": flat acrylic / wooden / ceramic or porcelain disc / aluminum or metal / acrylic or glass suncatcher
  ornaments with a design; personalized or custom (name, photo, year) ornaments; funny or pun ornaments;
  "2026 ornament, gifts for X lovers" style listings from small sellers. Assume "pod" for these even if the title
  does not say printed.
- production "manufactured": molded or sculpted resin figurines, "hand painted" figures, blown glass shapes, felt or
  plush, wire or beaded figures, multi-piece figurine or ball sets, licensed character merchandise, brand collectibles
  (Hallmark, Old World Christmas, Kurt Adler, Department 56, Lenox, Disney...). Personalization does not change this.
- Use "unknown" only when the title gives no hint at all.
- design_type: a saying / pun / "funny" phrase / text in quotes → "quote"; names, years, "personalized",
  "our first christmas", "class of 2026" → "text"; otherwise a drawn animal / character / scene → "art";
  "none" only for figurines, plain balls, blown glass shapes.
- Keep exactly the JSON keys and allowed values from INSTRUCTIONS.`;

const isLimitError =(message: string) => /usage limit|rate.?limit|quota|exceeded|429|too many requests/i.test(message);

/** Gọi `codex exec` một lần với lời nhắc (và ảnh đính kèm nếu có), đọc câu trả lời cuối từ file. */
function runCodex(prompt: string, images: string[] = []): Promise<string> {
  mkdirSync(WORK_DIR, { recursive: true });
  const outFile = path.join(WORK_DIR, `out-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.txt`);

  return new Promise((resolve, reject) => {
    const child = spawn(
      codexBin(),
      [
        "exec",
        "-m",
        CODEX_MODEL,
        "--skip-git-repo-check",
        "--ephemeral",
        "-s",
        "read-only",
        "-c",
        'model_reasoning_effort="low"',
        "-C",
        WORK_DIR,
        "-o",
        outFile,
        // Dạng --image=<file> để mỗi cờ chỉ ăn đúng một file, không nuốt "-" phía sau
        ...images.map((file) => `--image=${file}`),
        "--",
        "-", // đọc lời nhắc từ stdin (rồi đóng stdin — không thì codex chờ nhập mãi)
      ],
      { stdio: ["pipe", "ignore", "pipe"], env: process.env },
    );
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr = (stderr + String(chunk)).slice(-4000);
    });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`Codex quá ${Math.round(TIMEOUT_MS / 1000)} giây; stderr cuối: ${stderr.replace(/\s+/g, " ").trim().slice(-250) || "(trống)"}`));
    }, TIMEOUT_MS);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      let content = "";
      try {
        content = readFileSync(outFile, "utf8");
      } catch {
        // không có câu trả lời
      }
      rmSync(outFile, { force: true });
      if (code === 0 && content.trim()) resolve(content);
      else reject(new Error(`Codex thoát mã ${code}: ${stderr.replace(/\s+/g, " ").trim().slice(-300) || "không có câu trả lời"}`));
    });
    child.stdin.end(prompt);
  });
}

/**
 * Client AI cho bước phân loại tiêu đề: thử Codex trước (nếu đang không tạm bỏ qua), lỗi thì dùng `fallback` (API).
 * Yêu cầu có tool calling thì luôn dùng API (Codex exec không hỗ trợ kiểu đó).
 */
/**
 * Codex trước, API sau — dùng chung cho bước tiêu đề và bước xem ảnh:
 * - Codex hết hạn mức → tạm bỏ qua Codex 60 phút (mọi ngách), gọi API.
 * - Codex lỗi khác (treo quá giờ, thoát lỗi) → gọi API cho lần này, KHÔNG tạm bỏ qua; API cũng lỗi (vd hết tiền)
 *   thì thử Codex thêm một lần trước khi báo lỗi — một lần Codex treo không được kéo cả ngách sang API đang hỏng.
 */
async function codexThenApi<T>(
  label: string,
  codex: () => Promise<T>,
  api: () => Promise<T>,
  log: (message: string) => void,
  /** Tên nguồn dự phòng trong nhật ký ("API", hoặc "Claude/API" khi Claude CLI đứng trước API). */
  backup = "API",
): Promise<T> {
  const timed = async (source: string, fn: () => Promise<T>) => {
    const started = Date.now();
    const result = await fn();
    log(`${label}: ${source} (${Math.round((Date.now() - started) / 1000)}s)`);
    return result;
  };
  if (Date.now() < cooldownUntil()) return timed(backup, api);
  const started = Date.now();
  try {
    return await timed("Codex", codex);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const took = Math.round((Date.now() - started) / 1000);
    if (isLimitError(message)) {
      setCooldown(LIMIT_COOLDOWN_MS);
      log(`${label}: Codex hết hạn mức sau ${took}s (${message.slice(0, 200)}) → dùng ${backup}, 60 phút sau thử lại Codex`);
      return timed(backup, api);
    }
    log(`${label}: Codex lỗi sau ${took}s (${message.slice(0, 300)}) → thử ${backup}`);
  }
  try {
    return await timed(backup, api);
  } catch (apiError) {
    log(`${label}: ${backup} lỗi (${(apiError instanceof Error ? apiError.message : String(apiError)).slice(0, 120)}) → thử lại Codex`);
    try {
      return await timed("Codex lần 2", codex);
    } catch {
      throw apiError;
    }
  }
}

export function codexFirstClient(fallback: ModelClient, log: (message: string) => void = () => {}): ModelClient {
  return {
    async complete(request: ModelRequest): Promise<ModelResponse> {
      // Yêu cầu có tool calling thì luôn dùng API (Codex exec không hỗ trợ kiểu đó)
      if (request.tools?.length) return fallback.complete(request);
      const prompt = [
        ...request.messages.map((m) => `${m.role === "system" ? "INSTRUCTIONS" : "INPUT"}:\n${m.content ?? ""}`),
        CODEX_GUIDANCE,
        "Reply with the JSON only. Do not run any commands, do not read or write files.",
      ].join("\n\n");
      return codexThenApi<ModelResponse>(
        "AI",
        async () => ({ content: await runCodex(prompt), toolCalls: [], model: "codex", promptTokens: 0, completionTokens: 0 }),
        () => fallback.complete(request),
        log,
      );
    },
  };
}

/**
 * Bước tiêu đề: API trước (gemini flash-lite ~5s/40 tiêu đề, ít token), lỗi thì Codex. Ảnh tốn ~90% token nên để
 * Codex làm trước (codexFirstVision); tiêu đề rẻ mà API nhanh gấp ~5 lần Codex (đo 03/12/2026).
 */
export function apiFirstClient(
  api: ModelClient,
  log: (message: string) => void = () => {},
  /** Chèn nguồn đứng giữa API và Codex (Claude CLI). */
  beforeCodex: (codex: ModelClient) => ModelClient = (codex) => codex,
): ModelClient {
  const codex = beforeCodex(codexFirstClient(
    { complete: () => Promise.reject(new Error("API đã lỗi trước đó")) },
    log,
  ));
  return {
    async complete(request: ModelRequest): Promise<ModelResponse> {
      // API vừa báo hết tiền: đi thẳng nguồn dự phòng; dự phòng cũng hỏng thì mới thử lại API.
      if (!request.tools?.length && Date.now() < readUntil(API_COOLDOWN_FILE)) {
        try {
          return await codex.complete(request);
        } catch {
          return api.complete(request);
        }
      }
      const started = Date.now();
      try {
        const response = await api.complete(request);
        log(`AI: API (${Math.round((Date.now() - started) / 1000)}s)`);
        return response;
      } catch (error) {
        if (request.tools?.length) throw error;
        const message = error instanceof Error ? error.message : String(error);
        const empty = isApiEmptyError(message);
        if (empty) writeUntil(API_COOLDOWN_FILE, API_COOLDOWN_MS);
        log(`AI: API lỗi (${message.slice(0, 120)}) → dùng nguồn dự phòng${empty ? ", 15 phút sau thử lại API" : ""}`);
        return codex.complete(request);
      }
    },
  };
}

type VisionItem = { asin: string; title: string; image: string };

/** Tải 1 ảnh, lỗi thì thử lại 1 lần; vẫn lỗi trả null (bỏ ảnh đó, không bỏ cả lô). */
async function downloadImage(url: string, file: string): Promise<string | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      writeFileSync(file, Buffer.from(await res.arrayBuffer()));
      return file;
    } catch {
      // thử lại
    }
  }
  return null;
}

/**
 * Tải ảnh thu nhỏ về thư mục tạm cho Codex đính kèm (Codex chỉ nhận file, không nhận link).
 * Trả về các sản phẩm tải được ảnh kèm file tương ứng, đúng thứ tự.
 */
async function downloadImages<T extends { image: string }>(
  items: T[],
  toImageUrl: (url: string) => string,
): Promise<{ dir: string; ok: Array<{ item: T; file: string }> }> {
  const dir = path.join(WORK_DIR, `img-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  mkdirSync(dir, { recursive: true });
  const files = await Promise.all(
    items.map((it, i) => downloadImage(toImageUrl(it.image), path.join(dir, `${i + 1}.jpg`))),
  );
  return { dir, ok: items.flatMap((item, i) => (files[i] ? [{ item, file: files[i] }] : [])) };
}

/** Tải ảnh về file tạm, chạy `run`, rồi dọn. Dùng chung cho Codex và Claude CLI. */
export async function withDownloadedImages(
  items: VisionItem[],
  toImageUrl: (url: string) => string,
  run: (ok: VisionItem[], files: string[]) => Promise<string>,
): Promise<string> {
  const { dir, ok } = await downloadImages(items, toImageUrl);
  try {
    if (ok.length === 0) throw new Error("không tải được ảnh nào");
    return await run(ok.map((o) => o.item), ok.map((o) => o.file));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Bước xem ảnh: thử Codex trước (ảnh đính kèm theo đúng thứ tự sản phẩm), lỗi / hết hạn mức thì gọi `fallback` (API).
 * `toImageUrl` đổi link ảnh sang cỡ nhỏ trước khi tải.
 */
export function codexFirstVision(
  prompt: string,
  fallback: (items: VisionItem[]) => Promise<string>,
  toImageUrl: (url: string) => string,
  log: (message: string) => void = () => {},
  backup = "API",
): (items: VisionItem[]) => Promise<string> {
  const viaCodex = (items: VisionItem[]) =>
    withDownloadedImages(items, toImageUrl, (ok, files) => {
      const text = [
        prompt,
        `PRODUCTS (image N is attached as the N-th image):\n${ok.map((item, i) => `${i + 1}. ${item.asin} | ${item.title}`).join("\n")}`,
        "Reply with the JSON only. Do not run any commands, do not read or write files.",
      ].join("\n\n");
      return runCodex(text, files);
    });
  return (items) => codexThenApi(`AI xem ảnh ${items.length} ASIN`, () => viaCodex(items), () => fallback(items), log, backup);
}
