import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Thư mục tạm riêng + agy giả: không đụng máy quét thật, không tốn hạn mức (phải đặt trước khi nạp module)
const TMP = mkdtempSync(path.join(tmpdir(), "niche-agy-test-"));
process.env.TMPDIR = TMP;
const BIN = path.join(TMP, "agy");
process.env.NICHE_AGY_BIN = BIN;
const fakeAgy = (output: object) => {
  writeFileSync(BIN, `#!/bin/sh\ncat <<'EOF'\n${JSON.stringify(output)}\nEOF\n`);
  chmodSync(BIN, 0o755);
};
let agy: typeof import("../lib/niche-research/agy-cli-client");
test.before(async () => { agy = await import("../lib/niche-research/agy-cli-client"); });
test.after(() => rmSync(TMP, { recursive: true, force: true }));

const request = { messages: [{ role: "user" as const, content: "x" }] };
const next = { complete: async () => ({ content: "[]", toolCalls: [], model: "claude-cli", promptTokens: 0, completionTokens: 0 }) };

test("Antigravity: đọc câu trả lời và token; lỗi thì ném đúng lời báo", () => {
  assert.deepEqual(
    agy.parseAgyOutput(JSON.stringify({ status: "SUCCESS", response: "[1]", usage: { input_tokens: 5, output_tokens: 2 } })),
    { content: "[1]", promptTokens: 5, completionTokens: 2 },
  );
  assert.throws(() => agy.parseAgyOutput(JSON.stringify({ status: "ERROR", error: "quota exceeded" })), /quota/);
  assert.throws(() => agy.parseAgyOutput(""), /không có câu trả lời/);
  assert.equal(agy.isAgyStopError("authentication required"), true);
  assert.equal(agy.isAgyStopError("Antigravity CLI quá 90 giây"), false);
});

test("Antigravity: chạy được thì dùng; lỗi thường sang nguồn sau; hết hạn mức thì nghỉ", async () => {
  const logs: string[] = [];
  const client = agy.agyCliClient(next, (m) => logs.push(m));
  const cooldown = path.join(TMP, "niche-scanner", "agy-cooldown-gemini-4-hydrogen-low");
  fakeAgy({ status: "SUCCESS", response: "[]" });
  assert.equal((await client.complete(request)).model, "agy-cli");
  fakeAgy({ status: "ERROR", error: "internal error" });
  assert.equal((await client.complete(request)).model, "claude-cli");
  assert.equal(existsSync(cooldown), false);
  fakeAgy({ status: "ERROR", error: "RESOURCE_EXHAUSTED: quota" });
  assert.equal((await client.complete(request)).model, "claude-cli");
  assert.equal(existsSync(cooldown), true);
  await client.complete(request);
  assert.match(logs.at(-1)!, /Antigravity đang tạm nghỉ/);
});

test("Antigravity: chạy từ cron trên Linux vẫn đọc đăng nhập từ file", () => {
  const bare = {} as NodeJS.ProcessEnv;
  assert.ok(agy.agyEnv(bare, "linux").SSH_CONNECTION);
  assert.equal(agy.agyEnv(bare, "darwin").SSH_CONNECTION, undefined);
});
