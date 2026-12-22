import "server-only";

import { getDatabaseClient } from "@/lib/db";
import { resolveDailyLimits, type DailyTokenLimits } from "@/lib/agent-core/budget";
import type { AgentModule } from "@/lib/agents/types";

// Cấu hình agent do admin chỉnh trên màn Cài đặt → AI Agent (bảng agent_settings, migration 200).
// Bot Lark đọc mỗi tin nhắn → giữ bản đệm ngắn để không truy vấn DB liên tục; lưu xong thì xoá đệm.

export type LarkRouterMode = "off" | "admin" | "all";
export const LARK_ROUTER_MODES: LarkRouterMode[] = ["off", "admin", "all"];

export type NumberCheckMode = "log" | "enforce";

/** Phần admin chỉnh cho từng agent; thiếu trường nào thì dùng mặc định trong code / .env. 0 token = không giới hạn. */
export interface AgentOverrides {
  tokensPerUser?: number;
  tokensTotal?: number;
  numberCheck?: NumberCheckMode;
}

export interface AgentSettings {
  larkRouter: { mode: LarkRouterMode; source: "db" | "env"; updatedBy: string | null; updatedAt: string | null };
  /** Agent bị tắt trên Lark (tên agent). Không có trong danh sách = đang bật. */
  larkDisabled: string[];
  overrides: Record<string, AgentOverrides>;
}

const CACHE_MS = 30_000;
let cache: { at: number; value: AgentSettings } | null = null;

function envMode(): LarkRouterMode {
  const value = (process.env.LARK_AGENT_ROUTER || "off").trim().toLowerCase();
  return value === "admin" || value === "all" ? value : "off";
}

const isMode = (value: unknown): value is LarkRouterMode => LARK_ROUTER_MODES.includes(value as LarkRouterMode);

function readOverrides(value: Record<string, unknown>): AgentOverrides {
  const tokens = (raw: unknown) => (typeof raw === "number" && Number.isFinite(raw) && raw >= 0 ? raw : undefined);
  return {
    tokensPerUser: tokens(value.tokensPerUser),
    tokensTotal: tokens(value.tokensTotal),
    numberCheck: value.numberCheck === "log" || value.numberCheck === "enforce" ? value.numberCheck : undefined,
  };
}

export async function getAgentSettings(options: { fresh?: boolean } = {}): Promise<AgentSettings> {
  if (!options.fresh && cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  const sql = await getDatabaseClient();
  const rows = await sql<Array<{ key: string; value: Record<string, unknown>; updated_by: string | null; updated_at: Date }>>`
    SELECT key, value, updated_by, updated_at FROM agent_settings
  `;
  const router = rows.find((row) => row.key === "lark_router");
  const mode = router && isMode(router.value.mode) ? router.value.mode : null;
  const value: AgentSettings = {
    larkRouter: mode
      ? { mode, source: "db", updatedBy: router!.updated_by, updatedAt: router!.updated_at.toISOString() }
      : { mode: envMode(), source: "env", updatedBy: null, updatedAt: null },
    larkDisabled: rows
      .filter((row) => row.key.startsWith("agent:") && row.value.larkEnabled === false)
      .map((row) => row.key.slice("agent:".length)),
    overrides: Object.fromEntries(
      rows.filter((row) => row.key.startsWith("agent:")).map((row) => [row.key.slice("agent:".length), readOverrides(row.value)]),
    ),
  };
  cache = { at: Date.now(), value };
  return value;
}

export async function setLarkRouterMode(mode: LarkRouterMode, actorId: string) {
  const sql = await getDatabaseClient();
  await sql`
    INSERT INTO agent_settings (key, value, updated_by, updated_at)
    VALUES ('lark_router', ${sql.json({ mode })}, ${actorId}, NOW())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = NOW()
  `;
  cache = null;
}

/** Ghi đè từng trường, giữ các trường khác của agent (vd chỉnh trần token không làm mất trạng thái bật / tắt). */
export async function updateAgentSettings(agent: string, patch: AgentOverrides & { larkEnabled?: boolean }, actorId: string) {
  const sql = await getDatabaseClient();
  await sql`
    INSERT INTO agent_settings (key, value, updated_by, updated_at)
    VALUES (${`agent:${agent}`}, ${sql.json(patch as never)}, ${actorId}, NOW())
    ON CONFLICT (key) DO UPDATE SET value = agent_settings.value || EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = NOW()
  `;
  cache = null;
}

/** Trần token đang áp dụng: admin chỉnh → biến môi trường → mặc định trong code. null = agent không có trần. */
export function effectiveDailyLimits(agentModule: AgentModule<never, never> | AgentModule<unknown, unknown>, overrides: AgentOverrides = {}): DailyTokenLimits | null {
  if (!agentModule.dailyTokens) return null;
  const base = resolveDailyLimits(agentModule.definition.envPrefix, agentModule.dailyTokens);
  return { perUser: overrides.tokensPerUser ?? base.perUser, total: overrides.tokensTotal ?? base.total };
}
