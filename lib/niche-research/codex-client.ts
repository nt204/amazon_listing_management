// AI phân loại "Codex trước, API sau" cho máy quét ngách: dùng hạn mức Codex (đăng nhập ChatGPT Business trên máy
// quét) để phân loại tiêu đề; Codex hết hạn mức / lỗi / quá giờ thì gọi API như cũ (CheapKeyAI) cho lô đó và tạm bỏ
// qua Codex một thời gian. Bật bằng NICHE_RESEARCH_USE_CODEX=1 (chỉ đặt trên máy quét).
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import type { ModelClient, ModelRequest, ModelResponse } from "../agent-core/model-gateway";

const WORK_DIR = path.join(tmpdir(), "niche-scanner", "codex");
/** Mỗi ngách chạy trong tiến trình con riêng → ghi thời điểm tạm bỏ qua ra file để các ngách sau cũng biết. */
const COOLDOWN_FILE = path.join(tmpdir(), "niche-scanner", "codex-cooldown");
const LIMIT_COOLDOWN_MS = 60 * 60_000;
const ERROR_COOLDOWN_MS = 10 * 60_000;
/** Mỗi lô 40 tiêu đề Codex thường mất 45–60 giây; chừa tới 5 phút trước khi chuyển sang API. */
const TIMEOUT_MS = Number(process.env.NICHE_CODEX_TIMEOUT_MS) || 300_000;

/**
 * Bật Codex: NICHE_RESEARCH_USE_CODEX=1, hoặc file cờ <tmp>/niche-scanner/use-codex chứa số ngách còn được dùng
 * Codex (chạy thử N ngách — mỗi ngách trừ 1, về 0 thì tự xoá; xoá file = tắt ngay, không cần khởi động lại máy quét).
 */
const FLAG_FILE = path.join(tmpdir(), "niche-scanner", "use-codex");

export function codexEnabled(): boolean {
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

function cooldownUntil(): number {
  try {
    return Number(readFileSync(COOLDOWN_FILE, "utf8")) || 0;
  } catch {
    return 0;
  }
}

function setCooldown(ms: number) {
  mkdirSync(path.dirname(COOLDOWN_FILE), { recursive: true });
  writeFileSync(COOLDOWN_FILE, String(Date.now() + ms));
}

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

/** Gọi `codex exec` một lần: ghép system + user thành 1 lời nhắc, đọc câu trả lời cuối từ file. */
function runCodex(request: ModelRequest): Promise<string> {
  mkdirSync(WORK_DIR, { recursive: true });
  const outFile = path.join(WORK_DIR, `out-${process.pid}-${Date.now()}.txt`);
  const prompt = [
    ...request.messages.map((m) => `${m.role === "system" ? "INSTRUCTIONS" : "INPUT"}:\n${m.content ?? ""}`),
    CODEX_GUIDANCE,
    "Reply with the JSON only. Do not run any commands, do not read or write files.",
  ].join("\n\n");

  return new Promise((resolve, reject) => {
    const child = spawn(
      codexBin(),
      [
        "exec",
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
      reject(new Error(`Codex quá ${Math.round(TIMEOUT_MS / 1000)} giây`));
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
export function codexFirstClient(fallback: ModelClient, log: (message: string) => void = () => {}): ModelClient {
  return {
    async complete(request: ModelRequest): Promise<ModelResponse> {
      if (!request.tools?.length && Date.now() >= cooldownUntil()) {
        const started = Date.now();
        try {
          const content = await runCodex(request);
          log(`AI: Codex (${Math.round((Date.now() - started) / 1000)}s)`);
          return { content, toolCalls: [], model: "codex", promptTokens: 0, completionTokens: 0 };
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          const limit = isLimitError(message);
          setCooldown(limit ? LIMIT_COOLDOWN_MS : ERROR_COOLDOWN_MS);
          log(`AI: Codex ${limit ? "hết hạn mức" : "lỗi"} (${message.slice(0, 160)}) → dùng API, ${limit ? "60" : "10"} phút sau thử lại Codex`);
        }
      }
      const response = await fallback.complete(request);
      log("AI: API");
      return response;
    },
  };
}
