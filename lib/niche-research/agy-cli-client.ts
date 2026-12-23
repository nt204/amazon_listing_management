// Antigravity CLI (`agy`) làm DỰ PHÒNG cho máy quét, đứng ngay trước Claude CLI:
//   - đọc chữ (tiêu đề, chủ đề): CheapKey → Antigravity → Claude → Codex;  - xem ảnh: Codex → Antigravity → Claude → CheapKey.
// Chỉ dành cho máy quét cá nhân (đăng nhập sẵn bằng `agy login`), KHÔNG bật trên server / bot phục vụ nhiều người.
// Bật: tạo file <tmp>/niche-scanner/use-agy (hoặc NICHE_RESEARCH_USE_AGY=1). Xoá file = tắt ở ngách kế tiếp.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import type { ModelClient, ModelRequest, ModelResponse } from "../agent-core/model-gateway";
import { cliThen, type CliSource } from "./claude-cli-client";

const BASE_DIR = path.join(tmpdir(), "niche-scanner");
/** Thư mục trống: agent không thấy file của dự án nào. */
const WORK_DIR = path.join(BASE_DIR, "agy");
const FLAG_FILE = path.join(BASE_DIR, "use-agy");
const TIMEOUT_MS = Number(process.env.NICHE_AGY_TIMEOUT_MS) || 90_000;
const TEXT_MODEL = process.env.NICHE_AGY_MODEL || "gemini-4-hydrogen-low";
const VISION_MODEL = process.env.NICHE_AGY_VISION_MODEL || "gemini-4-carbon-low";

export function agyCliEnabled(): boolean {
  return process.env.NICHE_RESEARCH_USE_AGY === "1" || existsSync(FLAG_FILE);
}

/** Hết hạn mức hoặc chưa đăng nhập: gọi tiếp cũng lỗi, nên nghỉ 60 phút. */
export const isAgyStopError = (message: string) =>
  /quota|limit reached|usage limit|rate.?limit|\b429\b|resource.?exhausted|authentication|unauthenticated|not (logged|signed) in|agy login|ENOENT/i.test(message);

const source = (model: string): CliSource => ({
  name: "Antigravity",
  cooldownFile: path.join(BASE_DIR, `agy-cooldown-${model}`),
  isStop: isAgyStopError,
});

/** Một dòng JSON của `agy -p --output-format json` → chữ trả lời; lỗi thì ném đúng lời báo của CLI. */
export function parseAgyOutput(stdout: string): Pick<ModelResponse, "content" | "promptTokens" | "completionTokens"> {
  const line = stdout.split("\n").findLast((l) => l.trimStart().startsWith("{"));
  if (!line) throw new Error("Antigravity CLI: không có câu trả lời");
  const data = JSON.parse(line) as {
    status?: string;
    response?: string;
    error?: string;
    usage?: { input_tokens?: number; output_tokens?: number };
  };
  if (data.status !== "SUCCESS" || !data.response?.trim()) {
    throw new Error(`Antigravity CLI: ${data.error || `không có câu trả lời (${data.status})`}`);
  }
  return { content: data.response, promptTokens: data.usage?.input_tokens ?? 0, completionTokens: data.usage?.output_tokens ?? 0 };
}

function agyBin(): string {
  const candidates = [process.env.NICHE_AGY_BIN, path.join(homedir(), ".gemini", "bin", "agy"), path.join(homedir(), ".local", "bin", "agy")];
  return candidates.find((c): c is string => Boolean(c && existsSync(c))) ?? "agy";
}

/**
 * Đăng nhập qua SSH thì agy lưu token ra file; chạy từ cron (không có biến SSH) nó lại tìm trong keyring của desktop,
 * không thấy → báo chưa đăng nhập và treo 60 giây. Đặt biến SSH để nó luôn đọc file (đo 23/12/2026, agy 1.6.3).
 */
export function agyEnv(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): NodeJS.ProcessEnv {
  return platform === "linux" && !env.SSH_CONNECTION ? { ...env, SSH_CONNECTION: "127.0.0.1 1 127.0.0.1 22" } : env;
}

/**
 * KHÔNG dùng --dangerously-skip-permissions: tiêu đề Amazon là chữ của người lạ, không để nó điều khiển được agent
 * chạy lệnh. Đọc file trong thư mục làm việc (cwd) không cần xin quyền, nên bước ảnh đặt cwd = thư mục ảnh.
 */
function runAgy(model: string, prompt: string, cwd = WORK_DIR, signal?: AbortSignal) {
  mkdirSync(cwd, { recursive: true });
  return new Promise<ReturnType<typeof parseAgyOutput>>((resolve, reject) => {
    const child = spawn(
      agyBin(),
      ["-p", prompt, "--model", model, "--output-format", "json", "--disable-slash-commands", "--sandbox", "--no-server"],
      { cwd, env: agyEnv(), stdio: ["ignore", "pipe", "pipe"], timeout: TIMEOUT_MS, killSignal: "SIGKILL", signal },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += String(chunk)));
    child.stderr.on("data", (chunk) => (stderr = (stderr + String(chunk)).slice(-2000)));
    child.on("error", reject);
    child.on("close", (code, killed) => {
      if (killed) return reject(new Error(`Antigravity CLI quá ${Math.round(TIMEOUT_MS / 1000)} giây`));
      try {
        resolve(parseAgyOutput(stdout));
      } catch (error) {
        const detail = stderr.replace(/\s+/g, " ").trim().slice(-300);
        reject(new Error(`${error instanceof Error ? error.message : error}${detail ? ` (${detail})` : ""} [mã ${code}]`));
      }
    });
  });
}

export function agyCliClient(next: ModelClient, log: (message: string) => void = () => {}): ModelClient {
  return {
    async complete(request: ModelRequest): Promise<ModelResponse> {
      if (request.tools?.length) return next.complete(request);
      const prompt = [
        ...request.messages.map((m) => `${m.role === "system" ? "INSTRUCTIONS" : "INPUT"}:\n${m.content ?? ""}`),
        "Reply with the JSON only. Do not use any tools.",
      ].join("\n\n");
      return cliThen<ModelResponse>(
        source(TEXT_MODEL),
        "AI",
        async () => ({ ...(await runAgy(TEXT_MODEL, prompt, WORK_DIR, request.signal)), toolCalls: [], model: "agy-cli" }),
        () => next.complete(request),
        log,
        request.signal,
      );
    },
  };
}

type VisionItem = { asin: string; title: string; image: string };

/** agy không nhận ảnh đính kèm: đưa đường dẫn file để agent tự mở xem. */
export function agyCliVision(
  prompt: string,
  next: (items: VisionItem[]) => Promise<string>,
  withImages: (items: VisionItem[], run: (ok: VisionItem[], files: string[]) => Promise<string>) => Promise<string>,
  log: (message: string) => void = () => {},
): (items: VisionItem[]) => Promise<string> {
  const viaAgy = (items: VisionItem[]) =>
    withImages(items, async (ok, files) => {
      const text = [
        prompt,
        `PRODUCTS (image file | asin | title):\n${ok.map((it, i) => `${files[i]} | ${it.asin} | ${it.title}`).join("\n")}`,
        "Open and look at EVERY image file above with your file viewing tool (all in one step) before answering. Do not run commands or write files. Reply with the JSON only.",
      ].join("\n\n");
      return (await runAgy(VISION_MODEL, text, path.dirname(files[0]))).content;
    });
  return (items) => cliThen(source(VISION_MODEL), `AI xem ảnh ${items.length} ASIN`, () => viaAgy(items), () => next(items), log);
}
