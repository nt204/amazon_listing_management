// Ảnh chụp tự động của máy quét ngách (bảng niche_asin_snapshots) — minh chứng bán tốt trực quan cho R&D.
//   card: ô kết quả tìm kiếm của mọi ASIN POD, chụp lúc quét ngách (cùng ASIN thấy lại trong 7 ngày thì bỏ qua)
//   page: phần đầu trang sản phẩm của mọi ASIN được giữ lại, mỗi ASIN chụp 1 lần, tối đa PAGE_SHOTS_PER_NIGHT
//         ảnh mỗi đêm (giảm một nửa trong 24 giờ sau khi Amazon hiện captcha), ưu tiên ASIN "Mới nổi".
// Máy quét gửi JPEG; server nén về WebP (+ ảnh nhỏ cho trang sản phẩm) rồi lưu R2 / DB như ảnh khác của app.
import "server-only";

import { createHash, randomUUID } from "node:crypto";
import sharp from "sharp";

import { getAppSetting, getDatabaseClient, setAppSetting } from "../db";
import { nicheSnapshotObjectKey, retainDatabaseObjectBytes } from "../object-storage-core";
import { deleteStoredObjects, getStoredObject, objectStorageDriver, putStoredObject, r2KeyPrefix } from "../object-storage";

export type SnapshotKind = "card" | "page";

export interface AsinSnapshot {
  id: string;
  kind: SnapshotKind;
  width: number | null;
  height: number | null;
  capturedAt: string;
}

/** Trần ảnh trang sản phẩm mỗi đêm (tính trong 12 giờ gần nhất — một đêm quét 22h30–6h). */
export const PAGE_SHOTS_PER_NIGHT = 2000;
const CAPTCHA_SETTING = "niche_shots_captcha";

/** Hạn mức đêm nay: Amazon vừa hiện captcha trong 24 giờ qua thì chỉ chụp một nửa. */
export async function pageShotsLimitTonight(): Promise<number> {
  const last = await getAppSetting<{ at?: string }>(CAPTCHA_SETTING);
  const recent = last?.at && Date.now() - new Date(last.at).getTime() < 24 * 3_600_000;
  return recent ? Math.floor(PAGE_SHOTS_PER_NIGHT / 2) : PAGE_SHOTS_PER_NIGHT;
}

export async function recordShotsCaptcha() {
  await setAppSetting(CAPTCHA_SETTING, { at: new Date().toISOString() });
}
/** Ô tìm kiếm của cùng ASIN đã chụp trong chừng này ngày thì không lưu thêm (ASIN trùng giữa nhiều ngách). */
const CARD_DEDUPE_DAYS = 7;
const MAX_INPUT_BYTES = 5 * 1024 * 1024;
const THUMB_WIDTH = 400;
const MIME = "image/webp";

async function putBinary(key: string | null, bytes: Buffer, kind: string) {
  if (!key) return;
  await putStoredObject({
    key,
    bytes,
    contentType: MIME,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    metadata: { kind },
  });
}

/** Lưu một ảnh máy quét gửi lên. Trả "skipped" nếu ASIN đã có ảnh loại này (trang: bất kỳ lúc nào; ô: 7 ngày). */
export async function saveSnapshot(input: {
  asin: string;
  kind: SnapshotKind;
  runId?: string | null;
  image: Buffer;
}): Promise<"saved" | "skipped"> {
  if (input.image.byteLength > MAX_INPUT_BYTES) throw new Error("Ảnh chụp quá lớn.");
  const sql = await getDatabaseClient();
  const [exists] = await sql<{ id: string }[]>`
    SELECT id FROM niche_asin_snapshots
    WHERE asin = ${input.asin} AND kind = ${input.kind}
      AND (${input.kind} = 'page' OR captured_at > NOW() - make_interval(days => ${CARD_DEDUPE_DAYS}))
    LIMIT 1
  `;
  if (exists) return "skipped";

  const full = await sharp(input.image, { failOn: "error" })
    .webp({ quality: 80 })
    .toBuffer({ resolveWithObject: true });
  const thumb =
    input.kind === "page"
      ? await sharp(input.image).resize({ width: THUMB_WIDTH, withoutEnlargement: true }).webp({ quality: 72 }).toBuffer()
      : null;

  const id = randomUUID();
  const useR2 = objectStorageDriver() === "r2";
  const keyFor = (variant: "full" | "thumb") =>
    useR2
      ? nicheSnapshotObjectKey({ prefix: r2KeyPrefix(), kind: input.kind, asin: input.asin, snapshotId: id, variant, mimeType: MIME })
      : null;
  const fullKey = keyFor("full");
  const thumbKey = thumb ? keyFor("thumb") : null;
  await putBinary(fullKey, full.data, `niche-snapshot-${input.kind}`);
  if (thumb) await putBinary(thumbKey, thumb, `niche-snapshot-${input.kind}-thumb`);

  const keepBytes = !useR2 || retainDatabaseObjectBytes();
  try {
    await sql`
      INSERT INTO niche_asin_snapshots
        (id, asin, kind, run_id, width, height, byte_size, object_key, bytes, thumb_object_key, thumb_bytes)
      VALUES (${id}, ${input.asin}, ${input.kind}, ${input.runId ?? null}, ${full.info.width}, ${full.info.height},
        ${full.data.byteLength}, ${fullKey}, ${keepBytes ? full.data : null}, ${thumbKey},
        ${keepBytes && thumb ? thumb : null})
    `;
  } catch (error) {
    const keys = [fullKey, thumbKey].filter((k): k is string => Boolean(k));
    if (keys.length) await deleteStoredObjects(keys).catch(() => {});
    throw error;
  }
  return "saved";
}

/** Ảnh mới nhất mỗi loại của các ASIN (cho bảng ASIN). */
export async function listSnapshots(asins: string[]): Promise<Record<string, AsinSnapshot[]>> {
  if (asins.length === 0) return {};
  const sql = await getDatabaseClient();
  const rows = await sql<{ id: string; asin: string; kind: SnapshotKind; width: number | null; height: number | null; captured_at: Date }[]>`
    SELECT DISTINCT ON (asin, kind) id, asin, kind, width, height, captured_at
    FROM niche_asin_snapshots
    -- Chỉ dùng ảnh ô kết quả search (đủ minh chứng: design, "X+ bought", giá, review)
    WHERE asin = ANY(${asins}) AND kind = 'card'
    ORDER BY asin, kind, captured_at DESC
  `;
  const out: Record<string, AsinSnapshot[]> = {};
  for (const r of rows) {
    (out[r.asin] ??= []).push({ id: r.id, kind: r.kind, width: r.width, height: r.height, capturedAt: r.captured_at.toISOString() });
  }
  // Trang sản phẩm trước ô tìm kiếm
  for (const list of Object.values(out)) list.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "page" ? -1 : 1));
  return out;
}

export async function getSnapshotBytes(id: string, thumb: boolean): Promise<Buffer | null> {
  const sql = await getDatabaseClient();
  const [row] = await sql<{ object_key: string | null; bytes: Buffer | null; thumb_object_key: string | null; thumb_bytes: Buffer | null }[]>`
    SELECT object_key, bytes, thumb_object_key, thumb_bytes FROM niche_asin_snapshots WHERE id = ${id}
  `;
  if (!row) return null;
  // Ô tìm kiếm không có ảnh nhỏ riêng (vốn đã nhỏ) → trả ảnh đầy đủ
  const useThumb = thumb && Boolean(row.thumb_object_key || row.thumb_bytes);
  const key = useThumb ? row.thumb_object_key : row.object_key;
  const bytes = useThumb ? row.thumb_bytes : row.bytes;
  if (key && objectStorageDriver() === "r2") {
    const object = await getStoredObject(key);
    if (object) return object.bytes;
  }
  return bytes;
}

/** Số ảnh trang sản phẩm đã chụp trong 12 giờ gần nhất (= đêm nay). */
export async function countPageShotsTonight(): Promise<number> {
  const sql = await getDatabaseClient();
  const [row] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM niche_asin_snapshots
    WHERE kind = 'page' AND captured_at > NOW() - INTERVAL '12 hours'
  `;
  return row?.n ?? 0;
}

/**
 * ASIN cần chụp trang sản phẩm: mọi ASIN của lượt quét gần nhất mỗi ngách đang theo dõi, chưa có ảnh trang,
 * chưa bị đánh dấu bỏ qua. Ưu tiên "Mới nổi" (lên kệ ≤ 120 ngày, bán ≥ 50/tháng), rồi bán nhiều.
 */
export async function listPageShotCandidates(limit: number, excludeAsins: string[] = []): Promise<string[]> {
  const sql = await getDatabaseClient();
  const rows = await sql<{ asin: string }[]>`
    WITH latest AS (
      SELECT DISTINCT ON (watch_item_id) id FROM niche_research_runs
      WHERE watch_item_id IS NOT NULL AND status = 'completed'
      ORDER BY watch_item_id, created_at DESC
    ),
    ranked AS (
      SELECT i.asin, i.monthly_sales, (i.data -> 'metrics' ->> 'availableDays')::numeric AS days
      FROM niche_research_items i JOIN latest l ON l.id = i.run_id
    )
    SELECT asin FROM ranked r
    WHERE NOT (asin = ANY(${excludeAsins}))
      AND NOT EXISTS (SELECT 1 FROM niche_asin_snapshots s WHERE s.asin = r.asin AND s.kind = 'page')
      AND NOT EXISTS (SELECT 1 FROM niche_asin_snapshot_skips k WHERE k.asin = r.asin)
    GROUP BY asin
    ORDER BY bool_or(days <= 120 AND monthly_sales >= 50) DESC, max(monthly_sales) DESC NULLS LAST, asin
    LIMIT ${limit}
  `;
  return rows.map((r) => r.asin);
}

/** ASIN không chụp được trang (không tồn tại / ngừng bán) → bỏ khỏi hàng chờ. */
export async function markSnapshotSkips(items: Array<{ asin: string; reason: string }>) {
  if (items.length === 0) return;
  const sql = await getDatabaseClient();
  for (const item of items) {
    await sql`
      INSERT INTO niche_asin_snapshot_skips (asin, reason) VALUES (${item.asin}, ${item.reason.slice(0, 200)})
      ON CONFLICT (asin) DO UPDATE SET reason = EXCLUDED.reason, skipped_at = NOW()
    `;
  }
}
