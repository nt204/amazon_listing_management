import "server-only";

import { randomUUID } from "node:crypto";
import type { RequestActor } from "@/lib/auth";
import { getDatabaseClient } from "@/lib/db";
import { resolveModelConfig } from "@/lib/agent-core/model-gateway";
import { getAgentRunPhases, type AgentRunPhase } from "@/lib/agent-core/run-activity";
import type { AgentRunChecks, AgentStepLog, AgentUsage } from "@/lib/agent-core/types";
import { AGENT_MODULES, getAgentModule } from "@/lib/agents/registry";
import { ROUTING_RULES } from "@/lib/agents/router";
import { effectiveDailyLimits, getAgentSettings, type NumberCheckMode } from "@/lib/agents/settings";

// Dữ liệu cho màn Cài đặt → AI Agent (chỉ admin): danh sách agent + cấu hình + số liệu, lượt chạy, chi tiết lượt.
// Cách xem lượt chạy tham khảo Langfuse / LightRace: danh sách (thời gian, người hỏi, kênh, trạng thái, độ trễ, token)
// → bấm vào xem từng bước gọi tool.

export type AgentGroup = "Hướng dẫn" | "Phân tích";

export interface AgentOverview {
  name: string;
  title: string;
  summary: string;
  group: AgentGroup;
  /** Trần token mỗi ngày đang áp dụng (0 = không giới hạn); null = agent không có trần. */
  limits: { perUser: number; total: number } | null;
  /** Đối chiếu số với dữ liệu: chỉ ghi lại hay chặn; null = agent không trả lời số liệu. */
  numberCheck: NumberCheckMode | null;
  todayTokens: number;
  feature: string;
  accessNote: string | null;
  envPrefix: string;
  model: { main: string; fallback: string | null; error: string | null };
  maxSteps: number;
  temperature: number | null;
  permissions: string[];
  tools: Array<{ name: string; label: string; permission: string; description: string }>;
  larkEnabled: boolean;
  stats: {
    runs: number;
    errors: number;
    avgMs: number | null;
    promptTokens: number;
    completionTokens: number;
    up: number;
    down: number;
    lark: number;
    web: number;
    delegated: number;
    /** Lượt có số hoặc kỳ không khớp dữ liệu. */
    mismatched: number;
    lastRunAt: string | null;
  };
}

const STATS_DAYS = 7;

type Sql = Awaited<ReturnType<typeof getDatabaseClient>>;
/** Lượt có số không khớp nguồn hoặc ghi sai kỳ (agent_runs.checks). */
const mismatch = (sql: Sql) =>
  sql`COALESCE(jsonb_array_length(checks->'grounding'->'ungrounded'), 0) > 0 OR checks->'period' IS NOT NULL`;

export async function getAgentAdminOverview() {
  const sql = await getDatabaseClient();
  const [settings, statRows, todayRows] = await Promise.all([
    getAgentSettings({ fresh: true }),
    sql<
      Array<{
        agent: string; runs: number; errors: number; avg_ms: number | null; prompt_tokens: number; completion_tokens: number;
        up: number; down: number; lark: number; web: number; delegated: number; mismatched: number; last_run_at: Date | null;
      }>
    >`
      SELECT agent,
        COUNT(*)::int AS runs,
        COUNT(*) FILTER (WHERE status = 'error')::int AS errors,
        ROUND(AVG(latency_ms) FILTER (WHERE status = 'done'))::int AS avg_ms,
        COALESCE(SUM((usage->>'promptTokens')::int), 0)::int AS prompt_tokens,
        COALESCE(SUM((usage->>'completionTokens')::int), 0)::int AS completion_tokens,
        COUNT(*) FILTER (WHERE feedback = 1)::int AS up,
        COUNT(*) FILTER (WHERE feedback = -1)::int AS down,
        COUNT(*) FILTER (WHERE channel = 'lark')::int AS lark,
        COUNT(*) FILTER (WHERE channel = 'web')::int AS web,
        COUNT(*) FILTER (WHERE channel = 'delegate')::int AS delegated,
        COUNT(*) FILTER (WHERE ${mismatch(sql)})::int AS mismatched,
        MAX(created_at) AS last_run_at
      FROM agent_runs
      WHERE created_at > NOW() - ${STATS_DAYS} * INTERVAL '1 day' AND channel <> 'eval'
      GROUP BY agent
    `,
    // Lượt được giao tính cho agent giao việc, giống cách tính trần (lib/agent-core/budget.ts)
    sql<Array<{ agent: string; tokens: number }>>`
      SELECT COALESCE(root_agent, agent) AS agent,
        SUM(COALESCE((usage->>'promptTokens')::bigint, 0) + COALESCE((usage->>'completionTokens')::bigint, 0))::float8 AS tokens
      FROM agent_runs
      WHERE channel <> 'eval' AND created_at >= (date_trunc('day', NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh') AT TIME ZONE 'Asia/Ho_Chi_Minh')
      GROUP BY 1
    `,
  ]);
  const today = new Map(todayRows.map((row) => [row.agent, row.tokens]));
  const stats = new Map(statRows.map((row) => [row.agent, row]));

  const agents: AgentOverview[] = Object.values(AGENT_MODULES).map((module) => {
    const def = module.definition;
    const overrides = settings.overrides[def.name] ?? {};
    let model: AgentOverview["model"];
    try {
      const config = resolveModelConfig(def.envPrefix, {
        model: def.defaultModel,
        fallbackModel: def.defaultFallbackModel,
        envFallback: def.modelEnvFallback,
      });
      model = { main: config.model, fallback: config.fallbackModel ?? null, error: null };
    } catch (error) {
      model = { main: def.defaultModel, fallback: def.defaultFallbackModel ?? null, error: error instanceof Error ? error.message : String(error) };
    }
    const row = stats.get(def.name);
    return {
      name: def.name,
      title: def.title,
      summary: module.summary ?? "",
      limits: effectiveDailyLimits(module, overrides),
      numberCheck: def.grounding ? overrides.numberCheck ?? def.grounding() : null,
      todayTokens: today.get(def.name) ?? 0,
      group: def.name === "guide" ? "Hướng dẫn" : "Phân tích",
      feature: module.feature ?? "theo màn",
      accessNote: module.accessNote ?? null,
      envPrefix: def.envPrefix,
      model,
      maxSteps: def.maxSteps ?? 8,
      temperature: def.temperature ?? null,
      permissions: def.allowedPermissions,
      tools: def.tools.map((tool) => ({ name: tool.name, label: tool.label, permission: tool.permission, description: tool.description })),
      larkEnabled: !settings.larkDisabled.includes(def.name),
      stats: {
        runs: row?.runs ?? 0,
        errors: row?.errors ?? 0,
        avgMs: row?.avg_ms ?? null,
        promptTokens: row?.prompt_tokens ?? 0,
        completionTokens: row?.completion_tokens ?? 0,
        up: row?.up ?? 0,
        down: row?.down ?? 0,
        lark: row?.lark ?? 0,
        web: row?.web ?? 0,
        delegated: row?.delegated ?? 0,
        mismatched: row?.mismatched ?? 0,
        lastRunAt: row?.last_run_at ? row.last_run_at.toISOString() : null,
      },
    };
  });

  agents.sort((a, b) => (a.group === b.group ? a.title.localeCompare(b.title, "vi") : a.group === "Phân tích" ? -1 : 1));
  return { settings, agents, statsDays: STATS_DAYS, routingRules: ROUTING_RULES };
}

export interface AgentRunListItem {
  id: string;
  agent: string;
  channel: string;
  status: "running" | "done" | "error";
  user: string;
  question: string;
  latencyMs: number | null;
  tokens: number | null;
  mismatched: boolean;
  feedback: number | null;
  createdAt: string;
}

export interface AgentWorkspaceActivity {
  agent: string;
  runId: string;
  state: AgentRunPhase | "done" | "error";
}

export async function getAgentWorkspaceActivity(): Promise<AgentWorkspaceActivity[]> {
  const sql = await getDatabaseClient();
  const rows = await sql<{ agent: string; id: string; status: "running" | "done" | "error" }[]>`
    SELECT a.agent, r.id, r.status
    FROM unnest(${Object.keys(AGENT_MODULES)}::text[]) AS a(agent)
    CROSS JOIN LATERAL (
      SELECT id, status FROM agent_runs
      WHERE agent = a.agent
        AND created_at > NOW() - INTERVAL '10 minutes'
        AND (status = 'running' OR finished_at > NOW() - INTERVAL '2 minutes')
      ORDER BY (status = 'running') DESC, created_at DESC
      LIMIT 1
    ) AS r
  `;
  const running = rows.filter((row) => row.status === "running");
  const phases = await getAgentRunPhases(running.map((row) => row.id));
  const byRun = new Map(running.map((row, index) => [row.id, phases[index]]));
  return rows.map((row) => ({
    agent: row.agent,
    runId: row.id,
    state: row.status === "running" ? byRun.get(row.id) ?? "processing" : row.status,
  }));
}

export async function listAgentRunsForAdmin(filter: {
  agent?: string;
  channel?: string;
  /** Lọc lượt cần xem: lỗi, bị chê, số không khớp dữ liệu. */
  issue?: "error" | "down" | "mismatch";
  before?: string;
  limit?: number;
}) {
  const sql = await getDatabaseClient();
  const limit = Math.min(Math.max(filter.limit ?? 30, 1), 100);
  const before = filter.before && !Number.isNaN(Date.parse(filter.before)) ? new Date(filter.before) : null;
  const rows = await sql<
    Array<{
      id: string; agent: string; channel: string; status: AgentRunListItem["status"]; display_name: string | null; actor_id: string;
      question: string; latency_ms: number | null; usage: AgentUsage | null; mismatched: boolean; feedback: number | null; created_at: Date;
    }>
  >`
    SELECT r.id, r.agent, r.channel, r.status, u.display_name, r.actor_id, (${mismatch(sql)}) AS mismatched,
      LEFT(COALESCE(r.user_message, r.input), 300) AS question,
      r.latency_ms, r.usage, r.feedback, r.created_at
    FROM agent_runs r
    LEFT JOIN app_users u ON u.team_id = r.team_id AND u.user_id = r.actor_id
    WHERE r.channel <> 'eval'
      ${filter.agent ? sql`AND r.agent = ${filter.agent}` : sql``}
      ${filter.channel ? sql`AND r.channel = ${filter.channel}` : sql``}
      ${filter.issue === "error" ? sql`AND r.status = 'error'` : sql``}
      ${filter.issue === "down" ? sql`AND r.feedback = -1` : sql``}
      ${filter.issue === "mismatch" ? sql`AND (${mismatch(sql)})` : sql``}
      ${before ? sql`AND r.created_at < ${before}` : sql``}
    ORDER BY r.created_at DESC
    LIMIT ${limit + 1}
  `;
  const items: AgentRunListItem[] = rows.slice(0, limit).map((row) => ({
    id: row.id,
    agent: row.agent,
    channel: row.channel,
    status: row.status,
    user: row.display_name || row.actor_id,
    question: row.question,
    latencyMs: row.latency_ms,
    tokens: row.usage ? row.usage.promptTokens + row.usage.completionTokens : null,
    mismatched: row.mismatched,
    feedback: row.feedback,
    createdAt: row.created_at.toISOString(),
  }));
  return { items, nextBefore: rows.length > limit ? items[items.length - 1].createdAt : null };
}

export async function getAgentRunForAdmin(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const sql = await getDatabaseClient();
  const rows = await sql<
    Array<{
      id: string; agent: string; session_id: string; channel: string; status: string; display_name: string | null; actor_id: string;
      user_message: string | null; input: string; context: unknown; answer: string | null; error: string | null; model: string | null;
      steps: AgentStepLog[] | null; usage: AgentUsage | null; latency_ms: number | null; feedback: number | null; feedback_note: string | null;
      created_at: Date; checks: AgentRunChecks | null;
    }>
  >`
    SELECT r.checks, r.id, r.agent, r.session_id, r.channel, r.status, u.display_name, r.actor_id, r.user_message, r.input, r.context,
      r.answer, r.error, r.model, r.steps, r.usage, r.latency_ms, r.feedback, r.feedback_note, r.created_at
    FROM agent_runs r
    LEFT JOIN app_users u ON u.team_id = r.team_id AND u.user_id = r.actor_id
    WHERE r.id = ${id}
    LIMIT 1
  `;
  const row = rows[0];
  if (!row) return null;
  const children = await sql<Array<{ id: string; agent: string; question: string; status: string; latency_ms: number | null }>>`
    SELECT id, agent, COALESCE(user_message, input) AS question, status, latency_ms FROM agent_runs
    WHERE parent_run_id = ${id} ORDER BY created_at
  `;
  const labels = new Map(getAgentModule(row.agent)?.definition.tools.map((tool) => [tool.name, tool.label]) ?? []);
  return {
    id: row.id,
    agent: row.agent,
    agentTitle: getAgentModule(row.agent)?.definition.title ?? row.agent,
    sessionId: row.session_id,
    channel: row.channel,
    status: row.status,
    user: row.display_name || row.actor_id,
    question: row.user_message || row.input,
    /** Tin gửi cho model (có thể kèm khối bối cảnh màn hình). */
    input: row.input,
    context: row.context,
    answer: row.answer,
    error: row.error,
    model: row.model,
    steps: (row.steps ?? []).map((step) => ({ ...step, label: labels.get(step.tool) ?? step.tool })),
    checks: row.checks,
    children: children.map((child) => ({
      id: child.id, agentTitle: getAgentModule(child.agent)?.definition.title ?? child.agent,
      question: child.question, status: child.status, latencyMs: child.latency_ms,
    })),
    usage: row.usage,
    latencyMs: row.latency_ms,
    feedback: row.feedback,
    feedbackNote: row.feedback_note,
    createdAt: row.created_at.toISOString(),
  };
}

/** Lời dặn (system prompt) agent nhận được nếu admin đang xem là người hỏi: dựng đúng như lúc chạy thật. */
export async function renderAgentInstructions(name: string, actor: RequestActor) {
  const agentModule = getAgentModule(name);
  if (!agentModule) return null;
  const scope = await agentModule.createScope(actor);
  const text = await agentModule.definition.instructions({
    actor: { teamId: actor.teamId, userId: actor.userId, displayName: actor.displayName, role: actor.role },
    scope,
    runId: randomUUID(),
    emit: () => undefined,
  });
  return { name, title: agentModule.definition.title, instructions: text };
}
