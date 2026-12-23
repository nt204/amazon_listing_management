import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// File "tạm nghỉ" nằm trong thư mục tạm: dùng thư mục riêng để không đụng máy quét thật (phải đặt trước khi nạp module)
const TMP = mkdtempSync(path.join(tmpdir(), "niche-ai-test-"));
process.env.TMPDIR = TMP;
let apiFirstClient: typeof import("../lib/niche-research/codex-client").apiFirstClient;
let isApiEmptyError: typeof import("../lib/niche-research/codex-client").isApiEmptyError;
let isClaudeStopError: typeof import("../lib/niche-research/claude-cli-client").isClaudeStopError;
let parseClaudeOutput: typeof import("../lib/niche-research/claude-cli-client").parseClaudeOutput;
test.before(async () => {
  ({ apiFirstClient, isApiEmptyError } = await import("../lib/niche-research/codex-client"));
  ({ isClaudeStopError, parseClaudeOutput } = await import("../lib/niche-research/claude-cli-client"));
});
test.after(() => rmSync(TMP, { recursive: true, force: true }));

test("Claude CLI: lấy câu trả lời và token, gồm cả phần đọc từ bộ nhớ đệm", () => {
  const out = parseClaudeOutput('{"type":"system"}\n' + JSON.stringify({ type: "result", is_error: false, result: '{"1":"pod"}', usage: { input_tokens: 2, cache_read_input_tokens: 600, output_tokens: 9 } }));
  assert.deepEqual(out, { content: '{"1":"pod"}', promptTokens: 602, completionTokens: 9 });
});

test("Claude CLI: báo lỗi thì ném lỗi, hết hạn mức / chưa đăng nhập thì tạm nghỉ", () => {
  assert.throws(() => parseClaudeOutput(JSON.stringify({ type: "result", is_error: true, result: "You've hit your session limit" })), /hit your/);
  assert.throws(() => parseClaudeOutput(JSON.stringify({ type: "result", is_error: false, result: "" })));
  assert.equal(isClaudeStopError("You've hit your session limit · resets 3pm"), true);
  assert.equal(isClaudeStopError("Not logged in · Please run /login"), true);
  assert.equal(isClaudeStopError("Claude CLI quá 90 giây"), false);
});

test("đọc chữ: CheapKey còn chạy thì không gọi dự phòng; CheapKey hết tiền thì tới nguồn chèn trước Codex", async () => {
  const reply = (model: string) => ({ content: "{}", toolCalls: [], model, promptTokens: 0, completionTokens: 0 });
  const claude = () => ({ complete: async () => reply("claude-cli") });
  const request = { messages: [{ role: "user" as const, content: "x" }] };
  const ok = apiFirstClient({ complete: async () => reply("gemini") }, undefined, claude);
  assert.equal((await ok.complete(request)).model, "gemini");
  const empty = apiFirstClient({ complete: async () => { throw new Error("403 insufficient user quota"); } }, undefined, claude);
  assert.equal((await empty.complete(request)).model, "claude-cli");
});

test("CheapKey vừa báo hết tiền: các lô sau không gọi lại nó; dự phòng hỏng thì mới thử lại", async () => {
  rmSync(path.join(TMP, "niche-scanner"), { recursive: true, force: true });
  let apiCalls = 0;
  let fallbackOk = true;
  const reply = { content: "{}", toolCalls: [], model: "claude-cli", promptTokens: 0, completionTokens: 0 };
  const client = apiFirstClient(
    { complete: async () => { apiCalls += 1; throw new Error("403 insufficient user quota"); } },
    undefined,
    () => ({ complete: async () => { if (!fallbackOk) throw new Error("dự phòng hỏng"); return reply; } }),
  );
  const request = { messages: [{ role: "user" as const, content: "x" }] };
  await client.complete(request);
  await client.complete(request);
  await client.complete(request);
  assert.equal(apiCalls, 1);
  fallbackOk = false;
  await assert.rejects(client.complete(request), /insufficient/);
  assert.equal(apiCalls, 2);
  assert.equal(isApiEmptyError("Request timed out"), false);
  assert.equal(isApiEmptyError("429 rate limit"), false);
});

test("Nhật ký máy quét: ghi lỗi mới nhất của từng nguồn AI, bỏ câu nối giữa các nguồn", async () => {
  const { aiSourceErrors } = await import("../lib/niche-research/ai-source-errors");
  assert.deepEqual(
    aiSourceErrors([
      "[10:00:00] AI: API lỗi (Connection error.) → dùng nguồn dự phòng",
      "[10:00:01] AI: Claude lỗi (401 token has been revoked) → thử nguồn sau, 60 phút nữa mới dùng lại Claude",
      "[10:00:02] AI: Codex lỗi sau 3s (401 lần đầu) → thử API",
      "[10:00:03] AI: API lỗi (API đã lỗi trước đó) → thử lại Codex",
      "[10:00:04] AI: Claude đang tạm nghỉ (lỗi đăng nhập) → thử nguồn sau",
      "[10:00:05] AI: Codex lỗi sau 2s (401 lần hai) → thử API",
      "[10:00:06] Phân loại ngách: 10/10 ASIN",
    ]),
    [
      "API lỗi (Connection error.) → dùng nguồn dự phòng",
      "Claude đang tạm nghỉ (lỗi đăng nhập) → thử nguồn sau",
      "Codex lỗi sau 2s (401 lần hai) → thử API",
    ],
  );
  assert.deepEqual(aiSourceErrors(undefined), []);
});
