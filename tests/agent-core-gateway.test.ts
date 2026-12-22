import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { createModelClient } from "../lib/agent-core/model-gateway";

/** Nhà cung cấp giả: mỗi lần gọi chạy một kịch bản, ghi lại model được gọi. */
async function provider(script: Array<(res: ServerResponse) => void>, run: (baseURL: string, models: string[]) => Promise<void>) {
  const models: string[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      models.push(JSON.parse(body).model);
      (script.shift() ?? reply("hết kịch bản"))(res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, models);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}
const chunk = (content: string) => `data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", model: "m", choices: [{ index: 0, delta: { content } }] })}\n\n`;
const start = (res: ServerResponse) => res.writeHead(200, { "Content-Type": "text/event-stream" });
const reply = (text: string, delayMs = 0) => (res: ServerResponse) => void setTimeout(() => start(res).end(`${chunk(text)}data: [DONE]\n\n`), delayMs);
const hang = () => undefined;
const empty = (res: ServerResponse) => void start(res).end("data: [DONE]\n\n");
const slowBody = (res: ServerResponse) => {
  start(res).write(chunk("một "));
  setTimeout(() => res.end(`${chunk("hai")}data: [DONE]\n\n`), 250);
};
const config = (baseURL: string, fallbackModel?: string) => ({ apiKey: "k", baseURL, model: "main", fallbackModel, timeoutMs: 5_000, firstChunkTimeoutMs: 100 });
const ask = { messages: [{ role: "user" as const, content: "x" }] };

test("cổng model: bị treo thì gọi lại, lần gọi lại chậm hơn ngưỡng vẫn được chờ", () =>
  provider([hang, reply("ok", 250)], async (url, models) => {
    assert.equal((await createModelClient(config(url)).complete(ask)).content, "ok");
    assert.deepEqual(models, ["main", "main"]);
  }));

test("cổng model: trả rỗng thì gọi lại 1 lần, vẫn rỗng thì báo lỗi; có model dự phòng thì dùng model đó", async () => {
  await provider([empty, empty], async (url, models) => {
    await assert.rejects(createModelClient(config(url)).complete(ask), /không trả về/);
    assert.equal(models.length, 2);
  });
  await provider([hang, reply("ok")], async (url, models) => {
    await createModelClient(config(url, "backup")).complete(ask);
    assert.deepEqual(models, ["main", "backup"]);
  });
});

test("cổng model: đã có mảnh đầu thì không cắt giữa chừng; lỗi 400 không gọi lại; người dùng hủy thì dừng", async () => {
  await provider([slowBody], async (url, models) => {
    assert.equal((await createModelClient(config(url)).complete(ask)).content, "một hai");
    assert.equal(models.length, 1);
  });
  await provider([(res) => void res.writeHead(400).end("{}")], async (url, models) => {
    await assert.rejects(createModelClient(config(url)).complete(ask));
    assert.equal(models.length, 1);
  });
  await provider([hang], async (url, models) => {
    await assert.rejects(createModelClient(config(url)).complete({ ...ask, signal: AbortSignal.timeout(40) }));
    assert.equal(models.length, 1);
  });
});
