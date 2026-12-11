// ASIN yêu thích của từng tài khoản (bảng asin_favorites — migration 221).
import "server-only";

import { getDatabaseClient } from "../db";
import type { NicheResearchRow } from "./types";

export interface FavoriteAsinView {
  asin: string;
  createdAt: string;
  row: NicheResearchRow;
}

export async function listFavoriteAsins(teamId: string, actorId: string): Promise<FavoriteAsinView[]> {
  const sql = await getDatabaseClient();
  const rows = await sql<Array<{ asin: string; created_at: Date; data: NicheResearchRow }>>`
    SELECT asin, created_at, data
    FROM asin_favorites
    WHERE team_id = ${teamId} AND actor_id = ${actorId}
    ORDER BY created_at DESC
  `;
  return rows.map((r) => ({
    asin: r.asin,
    createdAt: r.created_at.toISOString(),
    row: r.data,
  }));
}

export async function listFavoriteAsinIds(teamId: string, actorId: string): Promise<string[]> {
  const sql = await getDatabaseClient();
  const rows = await sql<Array<{ asin: string }>>`
    SELECT asin FROM asin_favorites
    WHERE team_id = ${teamId} AND actor_id = ${actorId}
    ORDER BY created_at DESC
  `;
  return rows.map((r) => r.asin);
}

export async function setFavoriteAsin(
  teamId: string,
  actorId: string,
  asin: string,
  favorite: boolean,
  row?: NicheResearchRow,
): Promise<void> {
  const sql = await getDatabaseClient();
  if (favorite) {
    if (!row) throw new Error("Thiếu dữ liệu ASIN.");
    await sql`
      INSERT INTO asin_favorites (team_id, actor_id, asin, data)
      VALUES (${teamId}, ${actorId}, ${asin}, ${sql.json(JSON.parse(JSON.stringify(row)))})
      ON CONFLICT (team_id, actor_id, asin) DO UPDATE SET data = EXCLUDED.data
    `;
    return;
  }
  await sql`
    DELETE FROM asin_favorites
    WHERE team_id = ${teamId} AND actor_id = ${actorId} AND asin = ${asin}
  `;
}

export async function clearFavoriteAsins(teamId: string, actorId: string): Promise<number> {
  const sql = await getDatabaseClient();
  const rows = await sql`
    DELETE FROM asin_favorites
    WHERE team_id = ${teamId} AND actor_id = ${actorId}
    RETURNING asin
  `;
  return rows.length;
}
