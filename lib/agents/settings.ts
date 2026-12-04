import "server-only";

import { getDatabaseClient } from "@/lib/db";

// Cấu hình agent do admin chỉnh trên màn Cài đặt → AI Agent (bảng agent_settings, migration 200).
// Bot Lark đọc mỗi tin nhắn → giữ bản đệm ngắn để không truy vấn DB liên tục; lưu xong thì xoá đệm.

export type LarkRouterMode = "off" | "admin" | "all";
export const LARK_ROUTER_MODES: LarkRouterMode[] = ["off", "admin", "all"];

export interface AgentSettings {
  larkRouter: { mode: LarkRouterMode; source: "db" | "env"; updatedBy: string | null; updatedAt: string | null };
  /** Agent bị tắt trên Lark (tên agent). Không có trong danh sách = đang bật. */
  larkDisabled: string[];
}

const CACHE_MS = 30_000;
let cache: { at: number; value: AgentSettings } | null = null;

function envMode(): LarkRouterMode {
  const value = (process.env.LARK_AGENT_ROUTER || "off").trim().toLowerCase();
  return value === "admin" || value === "all" ? value : "off";
}

const isMode = (value: unknown): value is LarkRouterMode => LARK_ROUTER_MODES.includes(value as LarkRouterMode);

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

export async function setAgentLarkEnabled(agent: string, enabled: boolean, actorId: string) {
  const sql = await getDatabaseClient();
  await sql`
    INSERT INTO agent_settings (key, value, updated_by, updated_at)
    VALUES (${`agent:${agent}`}, ${sql.json({ larkEnabled: enabled })}, ${actorId}, NOW())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = NOW()
  `;
  cache = null;
}
