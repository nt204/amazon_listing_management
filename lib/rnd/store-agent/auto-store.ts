// Đọc và chỉnh Agent R&D cho màn Cài đặt → AI Agent. Máy chạy ghi các bảng này bằng scripts/rnd-auto/may.ts.
import "server-only";

import { getDatabaseClient } from "../../db";
import { readConfig, slotFloor, type AutoConfig, type AutoState } from "./auto";
import { tipCounts } from "./auto-waiting";

export interface AutoBatch { startedAt: string; finishedAt: string | null; pairs: number; kept: number | null; later: number | null; minutes: number | null; cost: number | null }
export interface AutoStore {
  id: string; name: string; ord: number; todo: number; rest: number | null; note: string | null; blocked: boolean;
  /** 1 = thứ Hai … 7 = Chủ nhật. */
  days: number[];
  /** Ý AI thêm đang có trên app, và team đã bấm Làm / Bỏ bao nhiêu. */
  tips: number; approved: number; rejected: number;
  batches: AutoBatch[];
}
export interface AutoOverview { config: AutoConfig; state: AutoState | null; stores: AutoStore[]; now: string }

export async function autoOverview(): Promise<AutoOverview> {
  const sql = await getDatabaseClient();
  const [settings, stores, batches] = await Promise.all([
    sql<{ key: string; value: unknown }[]>`SELECT key, value FROM agent_settings WHERE key IN ('rnd_agent', 'rnd_agent_state')`,
    sql<{ id: string; name: string; ord: number; todo: number; rest: number | null; note: string | null; blocked: boolean; days: number[] }[]>`
      SELECT s.id, s.name, a.ord, a.todo, a.rest, a.note, a.blocked, a.days FROM rnd_agent_stores a JOIN rnd_stores s ON s.id = a.store_id WHERE s.status = 'active' ORDER BY a.ord, s.name`,
    sql<{ store_id: string; started_at: Date; finished_at: Date | null; pairs: number; kept: number | null; later: number | null; ai_minutes: number | null; cost_usd: number | null }[]>`
      SELECT * FROM rnd_agent_batches ORDER BY started_at DESC LIMIT 500`,
  ]);
  const value = (key: string) => settings.find((r) => r.key === key)?.value;
  return {
    config: readConfig(value("rnd_agent")), state: (value("rnd_agent_state") as AutoState | undefined) ?? null, now: new Date().toISOString(),
    stores: await Promise.all(stores.map(async (s) => ({
      ...s, ...(await tipCounts(sql, s.id)),
      batches: batches.filter((b) => b.store_id === s.id).map((b) => ({ startedAt: b.started_at.toISOString(), finishedAt: b.finished_at?.toISOString() ?? null, pairs: b.pairs, kept: b.kept, later: b.later, minutes: b.ai_minutes, cost: b.cost_usd })),
    }))),
  };
}

/** Chỉ ghi trường được đổi, để hai người chỉnh hai ô không đè nhau. */
export async function saveAutoConfig(patch: Partial<AutoConfig>, actorId: string) {
  const sql = await getDatabaseClient();
  await sql`
    INSERT INTO agent_settings (key, value, updated_by, updated_at) VALUES ('rnd_agent', ${sql.json(patch as never)}, ${actorId}, NOW())
    ON CONFLICT (key) DO UPDATE SET value = agent_settings.value || EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = NOW()`;
  if (patch.startAt != null) await sql`UPDATE rnd_agent_stores SET last_slot = greatest(last_slot, ${slotFloor(patch.startAt, new Date())}::date) WHERE cardinality(days) > 0`;
}

/** Đổi số đợt thì xoá luôn lỗi cũ để máy thử lại. */
export async function saveAutoTodo(storeId: string, todo: number) {
  const sql = await getDatabaseClient();
  await sql`UPDATE rnd_agent_stores SET todo = ${todo}, note = NULL, blocked = false WHERE store_id = ${storeId}`;
}

export async function saveAutoOrder(ids: string[]) {
  const sql = await getDatabaseClient();
  await sql`UPDATE rnd_agent_stores a SET ord = x.ord FROM (SELECT id, ord FROM unnest(${ids}::uuid[]) WITH ORDINALITY AS t(id, ord)) x WHERE a.store_id = x.id`;
}

export async function saveAutoDays(storeId: string, days: number[]) {
  const sql = await getDatabaseClient();
  const [row] = await sql<{ value: unknown }[]>`SELECT value FROM agent_settings WHERE key = 'rnd_agent'`;
  await sql`UPDATE rnd_agent_stores SET days = ${days}::smallint[], last_slot = ${slotFloor(readConfig(row?.value).startAt, new Date())}::date WHERE store_id = ${storeId}`;
}
