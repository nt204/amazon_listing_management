import { getDatabaseClient } from "@/lib/db";

/** Ô "Người làm" của tên camp, lưu theo tài khoản (đổi máy / trình duyệt vẫn giữ). Chưa lưu thì "". */
export async function getLauncherName(teamId: string, userId: string): Promise<string> {
  const sql = await getDatabaseClient();
  const rows = await sql<{ launcher_name: string }[]>`
    SELECT launcher_name FROM ppc_user_launch_settings WHERE team_id = ${teamId} AND user_id = ${userId} LIMIT 1
  `;
  return rows[0]?.launcher_name || "";
}

export async function saveLauncherName(teamId: string, userId: string, name: string): Promise<string> {
  const clean = name.replace(/\s+/g, " ").trim().slice(0, 32);
  const sql = await getDatabaseClient();
  await sql`
    INSERT INTO ppc_user_launch_settings (team_id, user_id, launcher_name, updated_at)
    VALUES (${teamId}, ${userId}, ${clean}, NOW())
    ON CONFLICT (team_id, user_id) DO UPDATE SET launcher_name = EXCLUDED.launcher_name, updated_at = NOW()
  `;
  return clean;
}
