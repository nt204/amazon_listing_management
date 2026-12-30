// Cả luồng agent R&D gặp phiên chết → Mac mini nạp lại → chạy tiếp, với DB, Helium 10 và Telegram giả.
import assert from "node:assert/strict";
import test, { mock } from "node:test";
import type { H10RefreshRequest } from "../lib/helium10-cookie-retry";

const db = new Map<string, unknown>();
const sent: string[] = [];
const tick = () => new Promise((resolve) => setImmediate(resolve));
const cookie = (value: string) => JSON.stringify([{ name: "sid", value, domain: ".helium10.com" }]);

mock.module("../lib/db.ts", { namedExports: {
  getAppSetting: async (key: string) => structuredClone(db.get(key) ?? null),
  setAppSetting: async (key: string, value: unknown) => { db.set(key, JSON.parse(JSON.stringify(value))); },
} });
mock.module("../lib/telegram-bots.ts", { namedExports: { getNoticeRecipients: async () => [{ chatId: "1" }] } });
mock.module("../lib/telegram-action-bot.ts", { namedExports: {
  answerTelegramCallback: async () => {}, editTelegramHtml: async () => {}, escapeHtml: (s: string) => s,
  sendTelegramHtml: async (_: string, html: string) => sent.push(html),
} });
mock.method(globalThis, "fetch", async (_: string, init: { headers: { Cookie: string } }) => init.headers.Cookie.includes("song")
  ? Response.json({ data: { token: "t", pacvueToken: "p", account: { id: 7 } } }) : new Response("", { status: 401 }));

test("phiên chết: tự nhờ nạp, nhắn kết quả, nạp được thì chạy tiếp", async () => {
  const { openHelium10Login, h10RequestKey } = await import("../lib/helium10-refresh");
  const { finishH10AgentRequest, takeH10AgentRequests } = await import("../lib/helium10-cookie-alert");
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse("2026-12-30T07:00:00Z") });
  const key = h10RequestKey("xray");
  const save = (value: string) => db.set("helium10_xray_config", { cookies: cookie(value), updatedAt: value });
  /** Chạy một lượt đăng nhập; `mac` là việc Mac mini làm khi nhận được lượt nhờ. */
  const run = async (mac?: () => Promise<unknown>) => {
    let result: string | undefined;
    void openHelium10Login("xray").then((r) => { result = r.tokens.accountId; }, (e) => { result = String(e); });
    for (let i = 0; i < 100 && result === undefined; i++) {
      for (let k = 0; k < 20; k++) await tick();
      if (mac && (await takeH10AgentRequests()).length) await mac();
      mock.timers.tick(4_000);
    }
    return result;
  };
  try {
    save("chet-1");
    const bad = () => finishH10AgentRequest("xray", "File A đã chết", "");
    assert.match((await run(bad))!, /File A đã chết/);
    assert.equal(sent.length, 1);
    assert.match(sent[0], /Agent R&D/);

    const before = (db.get(key) as H10RefreshRequest).at;
    assert.match((await run(bad))!, /File A đã chết/, "gọi lại ngay thì dùng kết quả vừa có");
    assert.equal((db.get(key) as H10RefreshRequest).at, before);

    mock.timers.tick(31 * 60_000);
    await run(bad);
    assert.notEqual((db.get(key) as H10RefreshRequest).at, before, "sau 30 phút thì nhờ lại");
    assert.equal(sent.length, 1, "vẫn file đó thì không nhắn thêm");

    mock.timers.tick(31 * 60_000);
    assert.equal(await run(async () => { save("song-2"); await finishH10AgentRequest("xray", "", "file-moi.json"); }), "7");
    assert.equal(sent.length, 2);
    assert.match(sent[1], /đã tự nạp cookie mới[\s\S]*file-moi\.json/);

    save("chet-3");
    mock.timers.tick(31 * 60_000);
    assert.match((await run())!, /Mac mini không trả lời/);
  } finally { mock.timers.reset(); }
});
