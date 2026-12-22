import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const HAS_DB = Boolean(process.env.DATABASE_URL);
const TEAM = `guard-test-${randomUUID()}`;
const ADMIN_TOKEN = `admin-${randomUUID()}`;
const EDITOR_TOKEN = `editor-${randomUUID()}`;
const ENV = {
  LISTING_DESK_AUTH_MODE: "required",
  NODE_ENV: "production",
  LISTING_DESK_SESSION_SECRET: "guard-test-session-secret-0123456789abcdef",
  LISTING_DESK_TEAMS_JSON: JSON.stringify([
    { team_id: TEAM, user_id: "crawler", role: "admin", token: ADMIN_TOKEN },
    { team_id: TEAM, user_id: "no-store", role: "editor", token: EDITOR_TOKEN },
  ]),
};
const env = process.env as Record<string, string | undefined>;
const previous: Record<string, string | undefined> = {};
before(() => {
  for (const [key, value] of Object.entries(ENV)) {
    previous[key] = env[key];
    env[key] = value;
  }
});
after(async () => {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
});

type Handler = (request: Request, context?: unknown) => Promise<Response>;
type Case = [method: string, path: string, load: () => Promise<Record<string, unknown>>];

const ACCOUNTING: Case[] = [
  ...(["GET", "PATCH", "DELETE"] as const).flatMap((method): Case[] => [
    [method, "/api/accounting/ads", () => import("../app/api/accounting/ads/route")],
    [method, "/api/accounting/orders", () => import("../app/api/accounting/orders/route")],
    [method, "/api/accounting/returns", () => import("../app/api/accounting/returns/route")],
    [method, "/api/accounting/service-fees", () => import("../app/api/accounting/service-fees/route")],
  ]),
  ["GET", "/api/accounting/ads/export", () => import("../app/api/accounting/ads/export/route")],
  ["GET", "/api/accounting/orders/export", () => import("../app/api/accounting/orders/export/route")],
  ["GET", "/api/accounting/returns/export", () => import("../app/api/accounting/returns/export/route")],
  ["GET", "/api/accounting/service-fees/export", () => import("../app/api/accounting/service-fees/export/route")],
  ["POST", "/api/accounting/ads/import", () => import("../app/api/accounting/ads/import/route")],
  ["POST", "/api/accounting/orders/import", () => import("../app/api/accounting/orders/import/route")],
  ["POST", "/api/accounting/returns/import", () => import("../app/api/accounting/returns/import/route")],
  ["POST", "/api/accounting/service-fees/import", () => import("../app/api/accounting/service-fees/import/route")],
];
const OTHERS: Case[] = [
  ["POST", "/api/accounting/files/sync-latest", () => import("../app/api/accounting/files/sync-latest/route")],
  ["GET", "/api/accounting/files", () => import("../app/api/accounting/files/route")],
  ["GET", "/api/accounting/files/download", () => import("../app/api/accounting/files/download/route")],
  ["GET", "/api/accounting/disbursements", () => import("../app/api/accounting/disbursements/route")],
  ["GET", "/api/kanban", () => import("../app/api/kanban/route")],
  ["GET", "/api/kanban/x", () => import("../app/api/kanban/[id]/route")],
  ["PATCH", "/api/kanban/x", () => import("../app/api/kanban/[id]/route")],
  ["DELETE", "/api/kanban/x", () => import("../app/api/kanban/[id]/route")],
  ["GET", "/api/kanban/x/comments", () => import("../app/api/kanban/[id]/comments/route")],
  ["GET", "/api/trello/batch-jobs/x/excel", () => import("../app/api/trello/batch-jobs/[id]/excel/route")],
  ["POST", "/api/keywords/autocomplete", () => import("../app/api/keywords/autocomplete/route")],
  ["POST", "/api/keywords/competitors", () => import("../app/api/keywords/competitors/route")],
  ["POST", "/api/ppc/rules", () => import("../app/api/ppc/rules/route")],
  ["DELETE", "/api/ppc/stores", () => import("../app/api/ppc/stores/route")],
];

async function call([method, path, load]: Case, options: { token?: string; query?: string; body?: unknown } = {}) {
  const handler = (await load())[method] as Handler;
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  const request = new Request(`https://hub.test${path}${options.query || ""}`, {
    method,
    headers,
    ...(method === "GET" ? {} : { body: JSON.stringify(options.body ?? {}) }),
  });
  return handler(request, { params: Promise.resolve({ id: "x" }) });
}

test("chưa đăng nhập → 401 ở mọi route đã khoá", async () => {
  for (const item of [...ACCOUNTING, ...OTHERS]) {
    const res = await call(item, { query: `?store_id=${randomUUID()}` });
    assert.equal(res.status, 401, `${item[0]} ${item[1]}`);
  }
});

test("tên store lấy từ r2Key, chặn key ngoài thư mục kế toán", async () => {
  const { storeNameFromR2Key } = await import("../lib/accounting/accounting-file-service");
  const prefix = (process.env.ACCOUNTING_R2_PREFIX || "accounting-reports").replace(/^\/+|\/+$/g, "");
  assert.equal(storeNameFromR2Key(`${prefix}/2026-12-20/limima/02_AllOrders.tsv`), "LIMIMA");
  assert.equal(storeNameFromR2Key(`${prefix}/2026-11/LIMIMA/15.csv`), "LIMIMA");
  assert.equal(storeNameFromR2Key("production/public/batch-excels/a/b.xlsx"), null);
  assert.equal(storeNameFromR2Key(`${prefix}/2026-12-20/LIMIMA/../OTHER/a.csv`), null);
  assert.equal(storeNameFromR2Key(`${prefix}/2026-12-20/a.csv`), null);
});

test("có đăng nhập nhưng không được phân store → 403", { skip: !HAS_DB }, async () => {
  const storeId = randomUUID();
  for (const item of ACCOUNTING) {
    const res = await call(item, {
      token: EDITOR_TOKEN,
      query: `?store_id=${storeId}&id=${randomUUID()}`,
      body: { store_id: storeId, id: randomUUID(), field: "sku", value: "x", rows: [] },
    });
    assert.equal(res.status, 403, `${item[0]} ${item[1]}`);
  }
  for (const path of ["/api/accounting/disbursements", "/api/ppc/rules", "/api/ppc/stores"]) {
    const res = await call(OTHERS.find((item) => item[1] === path)!, { token: EDITOR_TOKEN, query: "?id=x" });
    assert.equal(res.status, 403, path);
  }
});

test("token crawler (Bearer, không có Origin) qua được khoá của 4 route import", { skip: !HAS_DB }, async () => {
  for (const item of ACCOUNTING.filter(([, path]) => path.endsWith("/import"))) {
    const handler = (await item[2]()).POST as Handler;
    const form = new FormData();
    form.append("store_id", randomUUID());
    const res = await handler(
      new Request(`https://hub.test${item[1]}`, { method: "POST", headers: { authorization: `Bearer ${ADMIN_TOKEN}` }, body: form }),
    );
    // Dừng ở bước kiểm tra file (400) nghĩa là đã qua đăng nhập + quyền store
    assert.equal(res.status, 400, item[1]);
    assert.match(((await res.json()) as { error: string }).error, /file/i);
  }
});

test("sửa và xoá dòng Ads ghi nhật ký kèm giá trị cũ", { skip: !HAS_DB }, async () => {
  const { getDatabaseClient } = await import("../lib/db");
  const { createStore } = await import("../lib/accounting/accounting-db");
  const sql = await getDatabaseClient();
  const store = await createStore({ name: `GUARD ${randomUUID()}`, marketplace: "Amazon US", team: "NCE", status: "active" });
  try {
    const rows = await sql<{ id: string }[]>`
      INSERT INTO accounting_ads (store_id, date, portfolio, sku, spend)
      SELECT ${store.id}, CURRENT_DATE, 'guard-' || n, 'OLD', 5 FROM generate_series(1, 3) n RETURNING id
    `;
    const ads = (method: string) => ACCOUNTING.find((item) => item[0] === method && item[1] === "/api/accounting/ads")!;
    const patched = await call(ads("PATCH"), {
      token: ADMIN_TOKEN,
      body: { store_id: store.id, id: rows[0].id, field: "sku", value: "NEW" },
    });
    assert.equal(patched.status, 200);
    const one = await call(ads("DELETE"), { token: ADMIN_TOKEN, query: `?store_id=${store.id}&id=${rows[0].id}` });
    assert.equal(one.status, 200);
    const many = await call(ads("DELETE"), {
      token: ADMIN_TOKEN,
      query: `?store_id=${store.id}`,
      body: { ids: [rows[1].id, rows[2].id] },
    });
    assert.equal(((await many.json()) as { count: number }).count, 2);

    const events = await sql<{ actor_id: string; action: string; metadata_json: { before?: string; after?: string; rows: { sku: string }[] } }[]>`
      SELECT actor_id, action, metadata_json FROM audit_events WHERE team_id = ${TEAM} ORDER BY id
    `;
    assert.deepEqual(events.map((e) => e.action), [
      "accounting.row_updated",
      "accounting.rows_deleted",
      "accounting.rows_deleted",
    ]);
    assert.equal(events[0].actor_id, "crawler");
    assert.equal(events[0].metadata_json.before, "OLD");
    assert.equal(events[0].metadata_json.after, "NEW");
    assert.equal(events[1].metadata_json.rows[0].sku, "NEW");
    assert.equal(events[2].metadata_json.rows.length, 2);
  } finally {
    await sql`DELETE FROM audit_events WHERE team_id = ${TEAM}`;
    await sql`DELETE FROM stores WHERE id = ${store.id}`;
  }
});
