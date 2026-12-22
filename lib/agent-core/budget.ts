import "server-only";

import { getDatabaseClient } from "@/lib/db";
import type { AgentActor } from "@/lib/agent-core/types";

// Trần token mỗi ngày (giờ Việt Nam), tính từ bảng agent_runs. Lượt lỗi vẫn tính token đã dùng.
// Lượt được agent khác giao tính vào trần của agent giao việc (root_agent), không tính hai lần.
// Admin chỉnh trần ở Cài đặt → AI Agent (lib/agents/settings.ts), ưu tiên hơn biến môi trường.
// Đổi trần không cần sửa code: <PREFIX>_DAILY_TOKENS_PER_USER / <PREFIX>_DAILY_TOKENS_TOTAL trong .env (0 = không giới hạn).

export interface DailyTokenLimits {
  perUser: number;
  total: number;
}

export class AgentBudgetError extends Error {}

const WARN_RATIO = 0.8;

export function resolveDailyLimits(prefix: string, defaults: DailyTokenLimits): DailyTokenLimits {
  const read = (name: string, fallback: number) => {
    const raw = (process.env[`${prefix}_${name}`] ?? "").trim();
    const value = Number(raw);
    return raw !== "" && Number.isFinite(value) && value >= 0 ? value : fallback;
  };
  return { perUser: read("DAILY_TOKENS_PER_USER", defaults.perUser), total: read("DAILY_TOKENS_TOTAL", defaults.total) };
}

/** Hàm thuần: đã vượt trần thì trả lời nhắn; chạm 80% thì trả cảnh báo. */
export function evaluateBudget(used: { user: number; total: number }, limits: DailyTokenLimits) {
  if (limits.perUser > 0 && used.user >= limits.perUser) {
    return { blocked: "Hôm nay bạn đã dùng hết hạn mức hỏi AI. Hạn mức mở lại lúc 0h; cần gấp thì nhờ admin tăng thêm.", warning: null };
  }
  if (limits.total > 0 && used.total >= limits.total) {
    return { blocked: "Hôm nay cả công ty đã dùng hết hạn mức hỏi AI của agent này. Hạn mức mở lại lúc 0h; cần gấp thì nhờ admin tăng thêm.", warning: null };
  }
  const ratio = limits.perUser > 0 ? used.user / limits.perUser : 0;
  return { blocked: null, warning: ratio >= WARN_RATIO ? `Bạn đã dùng ${Math.floor(ratio * 100)}% hạn mức hỏi AI hôm nay.` : null };
}

export async function checkDailyBudget(agent: string, actor: AgentActor, limits: DailyTokenLimits): Promise<{ warning: string | null }> {
  if (limits.perUser <= 0 && limits.total <= 0) return { warning: null };
  const sql = await getDatabaseClient();
  const [used] = await sql<Array<{ user: number; total: number }>>`
    SELECT
      COALESCE(SUM(tokens) FILTER (WHERE actor_id = ${actor.userId}), 0)::float8 AS "user",
      COALESCE(SUM(tokens), 0)::float8 AS total
    FROM (
      SELECT actor_id,
        COALESCE((usage->>'promptTokens')::bigint, 0) + COALESCE((usage->>'completionTokens')::bigint, 0) AS tokens
      FROM agent_runs
      WHERE COALESCE(root_agent, agent) = ${agent} AND team_id = ${actor.teamId} AND channel <> 'eval'
        AND created_at >= (date_trunc('day', NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh') AT TIME ZONE 'Asia/Ho_Chi_Minh')
    ) today
  `;
  const result = evaluateBudget(used, limits);
  if (limits.total > 0 && used.total >= limits.total * WARN_RATIO) {
    console.warn(`[agent-budget] ${agent}: đã dùng ${Math.round((used.total / limits.total) * 100)}% trần token cả ngày.`);
  }
  if (result.blocked) throw new AgentBudgetError(result.blocked);
  return { warning: result.warning };
}
