import assert from "node:assert/strict";
import test from "node:test";
import type { ChatCompletionChunk } from "openai/resources/chat/completions";

import { readStream, within } from "../lib/ppc/sku-ai-stream";

async function* chunks(list: Array<{ delta?: object; finish?: string | null; usage?: object }>) {
  for (const c of list) {
    yield { choices: c.usage ? [] : [{ index: 0, delta: c.delta ?? {}, finish_reason: c.finish ?? null }], usage: c.usage } as unknown as ChatCompletionChunk;
  }
}
const read = (list: Parameters<typeof chunks>[0]) => readStream(chunks(list), () => {}, () => {});

test("đủ dấu kết thúc thì nhận, lấy cả số token ở mẩu cuối", async () => {
  const r = await read([{ delta: { content: "Giữ " } }, { delta: { content: "bid." } }, { finish: "stop" }, { usage: { prompt_tokens: 9, completion_tokens: 2 } }]);
  assert.equal(r.content, "Giữ bid.");
  assert.equal(r.usage?.prompt_tokens, 9);
});

test("bị cắt vì mất kết nối, hết hạn mức chữ hoặc câu trống thì báo lỗi để gọi lại", async () => {
  await assert.rejects(read([{ delta: { content: "Giảm bid xuống" } }]), /cắt giữa chừng/);
  await assert.rejects(read([{ delta: { content: "Giảm" } }, { finish: "length" }]), /cắt giữa chừng \(length\)/);
  await assert.rejects(read([{ finish: "stop" }]), /câu trống/);
});

test("ghép tool call từ nhiều mẩu", async () => {
  const r = await read([
    { delta: { tool_calls: [{ index: 0, id: "a", function: { name: "calculate", arguments: "{\"it" } }] } },
    { delta: { tool_calls: [{ index: 0, function: { arguments: "ems\":[]}" } }] } }, { finish: "tool_calls" },
  ]);
  assert.deepEqual(r.toolCalls[0].function, { name: "calculate", arguments: "{\"items\":[]}" });
});

test("chờ quá giờ thì báo lỗi, xong trước giờ thì trả kết quả", async () => {
  assert.equal(await within(Promise.resolve(1), 1000, "chậm"), 1);
  await assert.rejects(within(new Promise(() => {}), 5, "chậm"), /chậm/);
});
