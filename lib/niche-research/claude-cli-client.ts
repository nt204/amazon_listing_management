// Claude CLI làm DỰ PHÒNG cho máy quét (tài khoản Claude của người chạy máy quét, đăng nhập sẵn bằng `claude`):
//   - đọc chữ (tiêu đề, chủ đề): CheapKey → Claude → Codex;  - xem ảnh: Codex → Claude → CheapKey.
// Chỉ dành cho máy quét cá nhân, KHÔNG bật trên server / bot phục vụ nhiều người.
// Bật: tạo file <tmp>/niche-scanner/use-claude (hoặc NICHE_RESEARCH_USE_CLAUDE=1). Xoá file = tắt ở ngách kế tiếp.
// Claude lỗi hoặc hết hạn mức thì chuyển tiếp nguồn sau nó.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ModelClient, ModelRequest, ModelResponse } from "../agent-core/model-gateway";

const BASE_DIR = path.join(tmpdir(), "niche-scanner");
/** Thư mục trống: CLI không nạp CLAUDE.md hay cấu hình của dự án nào. */
const WORK_DIR = path.join(BASE_DIR, "claude");
const FLAG_FILE = path.join(BASE_DIR, "use-claude");
/** Mỗi model một file: hết lượt Sonnet thì Haiku vẫn chạy. */
const cooldownFile = (task: Task) => path.join(BASE_DIR, `claude-cooldown-${task.model}`);
const COOLDOWN_MS = 60 * 60_000;
const TIMEOUT_MS = Number(process.env.NICHE_CLAUDE_TIMEOUT_MS) || 90_000;
type Task = { model: string; effort?: string };
/**
 * Đo 22/12/2026. Chữ (81 ASIN có đáp án): Haiku sai 11–12, Sonnet sai 8 nhưng tốn gấp ~30 lần → Haiku.
 * Ảnh (24 sản phẩm, xem tay): Haiku sai 3–5, Sonnet mức low gần như không sai, cùng ~6s một lô 8 ảnh → Sonnet.
 */
const TEXT: Task = { model: process.env.NICHE_CLAUDE_MODEL || "claude-haiku-5-5" };
const VISION: Task = { model: process.env.NICHE_CLAUDE_VISION_MODEL || "claude-sonnet-5-6", effort: "low" };

export function claudeCliEnabled(): boolean {
  return process.env.NICHE_RESEARCH_USE_CLAUDE === "1" || existsSync(FLAG_FILE);
}

/** Hết hạn mức hoặc chưa đăng nhập: gọi tiếp cũng lỗi, nên nghỉ 60 phút. */
export const isClaudeStopError = (message: string) =>
  /usage limit|hit your .{0,20}limit|limit reached|rate.?limit|429|not logged in|\/login|authenticat|credit balance/i.test(message);

/** Dòng "result" của `claude -p --output-format stream-json` → chữ trả lời; lỗi thì ném đúng lời báo của CLI. */
export function parseClaudeOutput(stdout: string): Pick<ModelResponse, "content" | "promptTokens" | "completionTokens"> {
  const line = stdout.split("\n").findLast((l) => l.includes('"type":"result"'));
  if (!line) throw new Error("Claude CLI: không có câu trả lời");
  const data = JSON.parse(line) as {
    is_error?: boolean;
    result?: string;
    usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };
  };
  if (data.is_error || !data.result?.trim()) throw new Error(`Claude CLI: ${data.result || "không có câu trả lời"}`);
  const usage = data.usage ?? {};
  return {
    content: data.result,
    promptTokens: (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
    completionTokens: usage.output_tokens ?? 0,
  };
}

/** images: file .jpg đính kèm theo thứ tự (gửi thẳng trong tin nhắn, không cần cho CLI quyền đọc file). */
function runClaude(task: Task, system: string, input: string, images: string[] = [], signal?: AbortSignal) {
  mkdirSync(WORK_DIR, { recursive: true });
  return new Promise<ReturnType<typeof parseClaudeOutput>>((resolve, reject) => {
    const child = spawn(
      process.env.NICHE_CLAUDE_BIN || "claude",
      ["-p", "--model", task.model, ...(task.effort ? ["--effort", task.effort] : []), "--tools", "", "--no-session-persistence", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--system-prompt", system],
      {
        cwd: WORK_DIR,
        stdio: ["pipe", "pipe", "pipe"],
        timeout: TIMEOUT_MS,
        killSignal: "SIGKILL",
        signal,
      },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += String(chunk)));
    child.stderr.on("data", (chunk) => (stderr = (stderr + String(chunk)).slice(-2000)));
    child.stdin.on("error", () => undefined); // CLI thoát sớm: lỗi thật nằm ở exit
    child.on("error", reject);
    child.on("close", (code, killed) => {
      if (killed) return reject(new Error(`Claude CLI quá ${Math.round(TIMEOUT_MS / 1000)} giây`));
      try {
        resolve(parseClaudeOutput(stdout));
      } catch (error) {
        const detail = stderr.replace(/\s+/g, " ").trim().slice(-300);
        reject(new Error(`${error instanceof Error ? error.message : error}${detail ? ` (${detail})` : ""} [mã ${code}]`));
      }
    });
    const content = [
      ...images.map((file) => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: readFileSync(file).toString("base64") } })),
      { type: "text", text: input },
    ];
    child.stdin.end(JSON.stringify({ type: "user", message: { role: "user", content } }) + "\n");
  });
}

function coolingDown(task: Task) {
  try {
    return Date.now() < Number(readFileSync(cooldownFile(task), "utf8"));
  } catch {
    return false;
  }
}

/** Claude CLI trước; lỗi, hết hạn mức hoặc đang tạm nghỉ thì `next`. */
async function claudeThen<T>(task: Task, label: string, claude: () => Promise<T>, next: () => Promise<T>, log: (message: string) => void, signal?: AbortSignal): Promise<T> {
  if (coolingDown(task)) {
    log(`${label}: Claude đang tạm nghỉ (lỗi đăng nhập hoặc hết hạn mức trong 60 phút qua) → thử nguồn sau`);
    return next();
  }
  const started = Date.now();
  try {
    const result = await claude();
    log(`${label}: Claude CLI (${Math.round((Date.now() - started) / 1000)}s)`);
    return result;
  } catch (error) {
    if (signal?.aborted) throw error;
    const message = error instanceof Error ? error.message : String(error);
    const stop = isClaudeStopError(message);
    if (stop) {
      mkdirSync(BASE_DIR, { recursive: true });
      writeFileSync(cooldownFile(task), String(Date.now() + COOLDOWN_MS));
    }
    log(`${label}: Claude lỗi (${message.slice(0, 200)}) → thử nguồn sau${stop ? ", 60 phút nữa mới dùng lại Claude" : ""}`);
    return next();
  }
}

export function claudeCliClient(next: ModelClient, log: (message: string) => void = () => {}): ModelClient {
  return {
    async complete(request: ModelRequest): Promise<ModelResponse> {
      if (request.tools?.length) return next.complete(request);
      const text = (system: boolean) =>
        request.messages.filter((m) => (m.role === "system") === system).map((m) => String(m.content ?? "")).join("\n\n");
      return claudeThen<ModelResponse>(
        TEXT,
        "AI",
        async () => ({ ...(await runClaude(TEXT, `${text(true)}\n\nReply with the JSON only.`, text(false), [], request.signal)), toolCalls: [], model: "claude-cli" }),
        () => next.complete(request),
        log,
        request.signal,
      );
    },
  };
}

type VisionItem = { asin: string; title: string; image: string };

export function claudeCliVision(
  prompt: string,
  next: (items: VisionItem[]) => Promise<string>,
  withImages: (items: VisionItem[], run: (ok: VisionItem[], files: string[]) => Promise<string>) => Promise<string>,
  log: (message: string) => void = () => {},
): (items: VisionItem[]) => Promise<string> {
  const viaClaude = (items: VisionItem[]) =>
    withImages(items, async (ok, files) => {
      const list = ok.map((it, i) => `${i + 1}. ${it.asin} | ${it.title}`).join("\n");
      return (await runClaude(VISION, `${prompt}\n\nReply with the JSON only.`, `PRODUCTS (image N is the N-th image):\n${list}`, files)).content;
    });
  return (items) => claudeThen(VISION, `AI xem ảnh ${items.length} ASIN`, () => viaClaude(items), () => next(items), log);
}
