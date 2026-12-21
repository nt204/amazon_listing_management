import "server-only";

import { getDatabaseClient } from "@/lib/db";

export interface AgentMemoryItem {
  id: string;
  teamId: string;
  agent: string;
  scopeKey: string;
  content: string;
  sourceRunId: string | null;
  createdBy: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

type MemoryRow = {
  id: string;
  team_id: string;
  agent: string;
  scope_key: string;
  content: string;
  source_run_id: string | null;
  created_by: string | null;
  active: boolean;
  created_at: Date;
  updated_at: Date;
};

function mapRow(row: MemoryRow): AgentMemoryItem {
  return {
    id: row.id,
    teamId: row.team_id,
    agent: row.agent,
    scopeKey: row.scope_key,
    content: row.content,
    sourceRunId: row.source_run_id,
    createdBy: row.created_by,
    active: row.active,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/**
 * Nạp các ghi nhớ đang bật cho agent (gồm ghi nhớ chung toàn team `scope_key = ''`
 * và ghi nhớ khớp `scopeKeys`, lẫn ghi nhớ dùng chung mọi agent `agent = '*'`).
 */
export async function loadAgentMemories(options: {
  teamId: string;
  agent: string;
  scopeKeys?: string[];
  limit?: number;
}): Promise<AgentMemoryItem[]> {
  const sql = await getDatabaseClient();
  const limit = options.limit ?? 20;
  const scopeKeys = options.scopeKeys?.length ? options.scopeKeys : [];
  const rows = await sql<MemoryRow[]>`
    SELECT id, team_id, agent, scope_key, content, source_run_id, created_by, active, created_at, updated_at
    FROM agent_memories
    WHERE team_id = ${options.teamId}
      AND active = TRUE
      AND agent IN (${options.agent}, '*')
      AND (scope_key = '' OR scope_key = ANY(${scopeKeys}))
    ORDER BY
      CASE WHEN agent = ${options.agent} THEN 0 ELSE 1 END,
      CASE WHEN scope_key = '' THEN 1 ELSE 0 END,
      updated_at DESC
    LIMIT ${limit}
  `;
  return rows.map(mapRow);
}

/** Lưu 1 ghi nhớ mới (nếu nội dung giống hệt đang bật ở cùng phạm vi thì cập nhật thời gian). */
export async function saveAgentMemory(input: {
  teamId: string;
  agent: string;
  scopeKey?: string;
  content: string;
  sourceRunId?: string | null;
  createdBy?: string | null;
}): Promise<AgentMemoryItem> {
  const content = input.content.trim();
  if (!content) throw new Error("Nội dung ghi nhớ không được rỗng.");
  const scopeKey = (input.scopeKey ?? "").trim();
  const sql = await getDatabaseClient();
  const [row] = await sql<MemoryRow[]>`
    INSERT INTO agent_memories (team_id, agent, scope_key, content, source_run_id, created_by)
    VALUES (${input.teamId}, ${input.agent}, ${scopeKey}, ${content}, ${input.sourceRunId ?? null}, ${input.createdBy ?? null})
    ON CONFLICT (team_id, agent, scope_key, md5(content)) WHERE active = TRUE
    DO UPDATE SET
      updated_at = NOW(),
      source_run_id = COALESCE(EXCLUDED.source_run_id, agent_memories.source_run_id)
    RETURNING id, team_id, agent, scope_key, content, source_run_id, created_by, active, created_at, updated_at
  `;
  return mapRow(row);
}

export async function listAgentMemories(options: {
  teamId: string;
  agent?: string;
  includeInactive?: boolean;
  limit?: number;
}): Promise<AgentMemoryItem[]> {
  const sql = await getDatabaseClient();
  const limit = options.limit ?? 100;
  const rows = await sql<MemoryRow[]>`
    SELECT id, team_id, agent, scope_key, content, source_run_id, created_by, active, created_at, updated_at
    FROM agent_memories
    WHERE team_id = ${options.teamId}
      ${options.agent ? sql`AND agent = ${options.agent}` : sql``}
      ${options.includeInactive ? sql`` : sql`AND active = TRUE`}
    ORDER BY updated_at DESC
    LIMIT ${limit}
  `;
  return rows.map(mapRow);
}

export async function deactivateAgentMemory(id: string, teamId: string): Promise<boolean> {
  const sql = await getDatabaseClient();
  const rows = await sql<{ id: string }[]>`
    UPDATE agent_memories
    SET active = FALSE, updated_at = NOW()
    WHERE id = ${id} AND team_id = ${teamId} AND active = TRUE
    RETURNING id
  `;
  return rows.length > 0;
}
