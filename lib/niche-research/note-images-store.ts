// Ảnh chụp đính kèm note ASIN (Nghiên cứu ngách) — minh chứng bán tốt cho R&D. Dùng chung cả team, theo ASIN.
// Ảnh được nén về WebP (cạnh dài ≤ 2000px) rồi lưu R2 (production) hoặc trong DB (local).
import "server-only";

import { createHash, randomUUID } from "node:crypto";
import sharp, { type OutputInfo } from "sharp";

import { getDatabaseClient } from "../db";
import { nicheNoteImageObjectKey, retainDatabaseObjectBytes } from "../object-storage-core";
import { deleteStoredObjects, getStoredObject, objectStorageDriver, putStoredObject, r2KeyPrefix } from "../object-storage";

export interface AsinNoteImage {
  id: string;
  width: number | null;
  height: number | null;
  createdByName: string;
  createdAt: string;
}

export const MAX_NOTE_IMAGES_PER_ASIN = 6;
/** Ảnh gốc (trước khi nén) tối đa 10 MB — đủ cho ảnh chụp màn hình 4K. */
export const MAX_NOTE_IMAGE_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_EDGE = 2000;

export class NoteImageError extends Error {}

interface ImageRow {
  id: string;
  asin: string;
  width: number | null;
  height: number | null;
  created_by_name: string;
  created_at: Date;
}

function toImage(r: ImageRow): AsinNoteImage {
  return { id: r.id, width: r.width, height: r.height, createdByName: r.created_by_name, createdAt: r.created_at.toISOString() };
}

export async function listAsinNoteImages(teamId: string, asins: string[]): Promise<Record<string, AsinNoteImage[]>> {
  if (asins.length === 0) return {};
  const sql = await getDatabaseClient();
  const rows = await sql<ImageRow[]>`
    SELECT id, asin, width, height, created_by_name, created_at FROM niche_asin_note_images
    WHERE team_id = ${teamId} AND asin = ANY(${asins})
    ORDER BY created_at
  `;
  const out: Record<string, AsinNoteImage[]> = {};
  for (const r of rows) (out[r.asin] ??= []).push(toImage(r));
  return out;
}

/** Nén + lưu một ảnh; báo lỗi rõ ràng nếu không phải ảnh hoặc ASIN đã đủ số ảnh. */
export async function addAsinNoteImage(input: {
  teamId: string;
  asin: string;
  bytes: Buffer;
  actorId: string;
  actorName: string;
}): Promise<AsinNoteImage> {
  if (input.bytes.byteLength > MAX_NOTE_IMAGE_UPLOAD_BYTES) throw new NoteImageError("Ảnh tối đa 10 MB.");
  let webp: { data: Buffer; info: OutputInfo };
  try {
    webp = await sharp(input.bytes, { failOn: "error", limitInputPixels: 80_000_000 })
      .rotate()
      .resize({ width: MAX_EDGE, height: MAX_EDGE, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 85 })
      .toBuffer({ resolveWithObject: true });
  } catch {
    throw new NoteImageError("Tệp không phải ảnh hợp lệ (PNG, JPEG, WEBP…).");
  }

  const sql = await getDatabaseClient();
  const [{ count }] = await sql<{ count: number }[]>`
    SELECT count(*)::int AS count FROM niche_asin_note_images WHERE team_id = ${input.teamId} AND asin = ${input.asin}
  `;
  if (count >= MAX_NOTE_IMAGES_PER_ASIN) {
    throw new NoteImageError(`Mỗi ASIN tối đa ${MAX_NOTE_IMAGES_PER_ASIN} ảnh — xoá bớt ảnh cũ trước.`);
  }

  const id = randomUUID();
  const mimeType = "image/webp";
  const sha256 = createHash("sha256").update(webp.data).digest("hex");
  const useR2 = objectStorageDriver() === "r2";
  const objectKey = useR2
    ? nicheNoteImageObjectKey({ prefix: r2KeyPrefix(), teamId: input.teamId, asin: input.asin, imageId: id, mimeType })
    : null;
  if (objectKey) {
    await putStoredObject({ key: objectKey, bytes: webp.data, contentType: mimeType, sha256, metadata: { kind: "niche-note-image" } });
  }
  const keepBytes = !useR2 || retainDatabaseObjectBytes();
  try {
    const [row] = await sql<ImageRow[]>`
      INSERT INTO niche_asin_note_images
        (id, team_id, asin, mime_type, byte_size, width, height, sha256, object_key, bytes, created_by, created_by_name)
      VALUES (${id}, ${input.teamId}, ${input.asin}, ${mimeType}, ${webp.data.byteLength}, ${webp.info.width},
        ${webp.info.height}, ${sha256}, ${objectKey}, ${keepBytes ? webp.data : null}, ${input.actorId}, ${input.actorName})
      RETURNING id, asin, width, height, created_by_name, created_at
    `;
    return toImage(row);
  } catch (error) {
    if (objectKey) await deleteStoredObjects([objectKey]).catch(() => {});
    throw error;
  }
}

export async function getAsinNoteImageBytes(teamId: string, id: string): Promise<{ bytes: Buffer; mimeType: string } | null> {
  const sql = await getDatabaseClient();
  const [row] = await sql<{ mime_type: string; object_key: string | null; bytes: Buffer | null }[]>`
    SELECT mime_type, object_key, bytes FROM niche_asin_note_images WHERE team_id = ${teamId} AND id = ${id}
  `;
  if (!row) return null;
  if (row.object_key && objectStorageDriver() === "r2") {
    const object = await getStoredObject(row.object_key);
    if (object) return { bytes: object.bytes, mimeType: row.mime_type };
  }
  return row.bytes ? { bytes: row.bytes, mimeType: row.mime_type } : null;
}

export async function deleteAsinNoteImage(teamId: string, id: string): Promise<boolean> {
  const sql = await getDatabaseClient();
  const [row] = await sql<{ object_key: string | null }[]>`
    DELETE FROM niche_asin_note_images WHERE team_id = ${teamId} AND id = ${id} RETURNING object_key
  `;
  if (!row) return false;
  if (row.object_key && objectStorageDriver() === "r2") {
    await deleteStoredObjects([row.object_key]).catch((e) => console.warn("[R2] Không xoá được ảnh note:", e));
  }
  return true;
}
