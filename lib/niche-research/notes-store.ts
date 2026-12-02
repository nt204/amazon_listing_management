// Ghi chú theo ASIN (cột "Note" của bảng nghiên cứu ngách) — dùng chung cho cả team, không gắn với lượt chạy.
import "server-only";

import { getDatabaseClient } from "../db";

export interface AsinNote {
  note: string;
  updatedByName: string;
  updatedAt: string;
}

export const MAX_NOTE_LENGTH = 2000;

export async function getAsinNotes(teamId: string, asins: string[]): Promise<Record<string, AsinNote>> {
  if (asins.length === 0) return {};
  const sql = await getDatabaseClient();
  const rows = await sql<{ asin: string; note: string; updated_by_name: string; updated_at: Date }[]>`
    SELECT asin, note, updated_by_name, updated_at FROM niche_asin_notes
    WHERE team_id = ${teamId} AND asin = ANY(${asins}) AND note <> ''
  `;
  return Object.fromEntries(
    rows.map((r) => [r.asin, { note: r.note, updatedByName: r.updated_by_name, updatedAt: r.updated_at.toISOString() }]),
  );
}

/** Lưu note; note rỗng = xoá. */
export async function setAsinNote(input: { teamId: string; asin: string; note: string; actorId: string; actorName: string }) {
  const sql = await getDatabaseClient();
  const note = input.note.trim().slice(0, MAX_NOTE_LENGTH);
  if (!note) {
    await sql`DELETE FROM niche_asin_notes WHERE team_id = ${input.teamId} AND asin = ${input.asin}`;
    return;
  }
  await sql`
    INSERT INTO niche_asin_notes (team_id, asin, note, updated_by, updated_by_name, updated_at)
    VALUES (${input.teamId}, ${input.asin}, ${note}, ${input.actorId}, ${input.actorName}, NOW())
    ON CONFLICT (team_id, asin) DO UPDATE SET
      note = EXCLUDED.note, updated_by = EXCLUDED.updated_by,
      updated_by_name = EXCLUDED.updated_by_name, updated_at = NOW()
  `;
}
