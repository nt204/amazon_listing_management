import "server-only";

import { getDatabaseClient } from "@/lib/db";
import type { DataScope } from "@/lib/db";

/**
 * Bộ nhớ riêng của AI chat theo SKU:
 * - Hội thoại theo người dùng + SKU (mỗi người một luồng).
 * - Ghi nhớ của SKU dùng chung cả team (kế hoạch, quyết định, bối cảnh ngoài dữ liệu).
 */

export type SkuNoteKind = "FACT" | "DECISION" | "PLAN";

export interface SkuChatStoredMessage {
  id: number;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
}

/** Số kế toán 14 ngày của SKU lúc lưu ghi nhớ, để sau này so xem quyết định có hiệu quả không. */
export interface SkuNoteBaseline {
  asOf: string;
  days: number;
  revenue: number;
  units: number;
  adsSpend: number;
  profit: number;
}

export interface SkuNote {
  baseline?: SkuNoteBaseline | null;
  id: number;
  kind: SkuNoteKind;
  note: string;
  createdBy: string;
  createdAt: string;
}

export interface SkuThread {
  scope: DataScope;
  storeId: string;
  sku: string;
}

const MAX_NOTES_PER_SKU = 30;

export async function listThreadMessages(thread: SkuThread, limit = 50): Promise<SkuChatStoredMessage[]> {
  const sql = await getDatabaseClient();
  const rows = await sql<Array<{ id: string; role: "user" | "assistant"; content: string; created_at: string }>>`
    SELECT id, role, content, created_at::text
    FROM ppc_sku_ai_chat_messages
    WHERE team_id = ${thread.scope.teamId} AND actor_id = ${thread.scope.actorId}
      AND store_id = ${thread.storeId} AND sku = ${thread.sku}
    ORDER BY id DESC
    LIMIT ${limit}
  `;
  return rows.reverse().map((row) => ({
    id: Number(row.id),
    role: row.role,
    content: row.content,
    createdAt: row.created_at,
  }));
}

export async function appendThreadMessage(
  thread: SkuThread,
  message: { role: "user" | "assistant"; content: string; goal?: string; toolsUsed?: string[]; model?: string },
): Promise<void> {
  const sql = await getDatabaseClient();
  await sql`
    INSERT INTO ppc_sku_ai_chat_messages (team_id, actor_id, store_id, sku, role, content, goal, tools_used, model)
    VALUES (${thread.scope.teamId}, ${thread.scope.actorId}, ${thread.storeId}, ${thread.sku},
            ${message.role}, ${message.content}, ${message.goal ?? null}, ${message.toolsUsed ?? []}, ${message.model ?? null})
  `;
}

/** Số đo một câu hỏi, để biết chậm ở đâu, tốn bao nhiêu token và AI hay sai bài học nào. */
export interface SkuTurnMetrics {
  ok: boolean;
  error: string | null;
  model: string | null;
  totalMs: number;
  snapshotMs: number | null;
  calls: number;
  /** Số lượt phải gọi lại vì nghẽn hoặc bị cắt; token của các lượt này không đếm được. */
  retries: number;
  inputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  tools: string[];
  lessons: string[];
  /** Câu trả lời hiện ra kèm cảnh báo. */
  warned: boolean;
}

export async function recordSkuTurn(thread: SkuThread, t: SkuTurnMetrics): Promise<void> {
  const sql = await getDatabaseClient();
  await sql`
    INSERT INTO ppc_sku_ai_turns (team_id, actor_id, store_id, sku, ok, error, model, total_ms, snapshot_ms, calls, retries,
                                  input_tokens, cached_tokens, output_tokens, tools, lessons, warned)
    VALUES (${thread.scope.teamId}, ${thread.scope.actorId}, ${thread.storeId}, ${thread.sku}, ${t.ok}, ${t.error?.slice(0, 500) ?? null},
            ${t.model}, ${t.totalMs}, ${t.snapshotMs}, ${t.calls}, ${t.retries}, ${t.inputTokens}, ${t.cachedTokens}, ${t.outputTokens},
            ${t.tools.filter((name) => !name.startsWith("sua:"))}, ${t.lessons}, ${t.warned})
  `;
}

export async function clearThread(thread: SkuThread): Promise<void> {
  const sql = await getDatabaseClient();
  await sql`
    DELETE FROM ppc_sku_ai_chat_messages
    WHERE team_id = ${thread.scope.teamId} AND actor_id = ${thread.scope.actorId}
      AND store_id = ${thread.storeId} AND sku = ${thread.sku}
  `;
}

export async function listSkuNotes(thread: SkuThread): Promise<SkuNote[]> {
  const sql = await getDatabaseClient();
  const rows = await sql<Array<{ id: string; kind: SkuNoteKind; note: string; created_by: string; created_at: string; baseline: SkuNoteBaseline | null }>>`
    SELECT n.id, n.kind, n.note, n.baseline, COALESCE(u.display_name, n.created_by) AS created_by, n.created_at::text
    FROM ppc_sku_ai_notes n
    LEFT JOIN app_users u ON u.team_id = n.team_id AND u.user_id = n.created_by
    WHERE n.team_id = ${thread.scope.teamId} AND n.store_id = ${thread.storeId} AND n.sku = ${thread.sku}
      AND n.deleted_at IS NULL
    ORDER BY n.created_at DESC
    LIMIT ${MAX_NOTES_PER_SKU}
  `;
  return rows.map((row) => ({
    id: Number(row.id),
    kind: row.kind,
    note: row.note,
    createdBy: row.created_by,
    createdAt: row.created_at,
    baseline: row.baseline,
  }));
}

export async function addSkuNote(
  thread: SkuThread,
  kind: SkuNoteKind,
  note: string,
  baseline: SkuNoteBaseline | null = null,
): Promise<SkuNote> {
  const sql = await getDatabaseClient();
  const rows = await sql<Array<{ id: string; created_at: string }>>`
    INSERT INTO ppc_sku_ai_notes (team_id, store_id, sku, kind, note, created_by, baseline)
    VALUES (${thread.scope.teamId}, ${thread.storeId}, ${thread.sku}, ${kind}, ${note}, ${thread.scope.actorId},
            ${baseline ? sql.json({ ...baseline }) : null})
    RETURNING id, created_at::text
  `;
  return { id: Number(rows[0].id), kind, note, createdBy: thread.scope.actorId, createdAt: rows[0].created_at };
}

export async function deleteSkuNote(thread: SkuThread, noteId: number): Promise<boolean> {
  const sql = await getDatabaseClient();
  const rows = await sql`
    UPDATE ppc_sku_ai_notes SET deleted_at = NOW()
    WHERE id = ${noteId} AND team_id = ${thread.scope.teamId}
      AND store_id = ${thread.storeId} AND sku = ${thread.sku} AND deleted_at IS NULL
    RETURNING id
  `;
  return rows.length > 0;
}
