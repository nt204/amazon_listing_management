// Từ điển của Nghiên cứu ngách (trang Quản lý quét → Từ điển): ngách (bảng niche_taxonomy) và phôi tự thêm
// (bảng niche_product_types). Ngách / phôi có sẵn (nạp từ sheet, lấy từ Accounting) chỉ xem, không xoá được;
// chỉ xoá được mục người dùng tự thêm. Không ghi gì sang Accounting.
import "server-only";

import { getDatabaseClient } from "../db";
import { normalizeWatchKeyword } from "./watch";
import { listAccountingProductTypes } from "./watch-store";

export interface DictionaryNiche {
  id: number;
  group: string;
  niche: string;
  /** Người tự thêm; trống = có sẵn (nạp từ sheet). */
  createdBy: string;
  createdAt: string;
}

export interface DictionaryProductType {
  name: string;
  /** Số SKU bên Accounting (0 = chỉ có trong bảng giá vốn hoặc tự thêm). */
  skuCount: number;
  accounting: boolean;
  /** Người tự thêm (trống = chỉ có bên Accounting). */
  createdBy: string;
}

const clean = (v: string) => v.trim().replace(/\s+/g, " ");

export async function listDictionaryNiches(): Promise<DictionaryNiche[]> {
  const sql = await getDatabaseClient();
  const rows = await sql<{ id: number; group_name: string; niche: string; created_by: string; created_at: Date }[]>`
    SELECT id, group_name, niche, created_by, created_at FROM niche_taxonomy ORDER BY group_name, id
  `;
  return rows.map((r) => ({
    id: r.id,
    group: r.group_name,
    niche: r.niche,
    createdBy: r.created_by,
    createdAt: r.created_at.toISOString(),
  }));
}

/** Thêm ngách vào một nhóm (nhóm mới cũng được). Trùng tên trong cùng nhóm thì bỏ qua. Trả về số ngách mới. */
export async function addDictionaryNiches(group: string, niches: string[], actorName: string): Promise<number> {
  const g = clean(group).toUpperCase();
  if (!g) return 0;
  const names = Array.from(new Map(niches.map((n) => [clean(n).toLowerCase(), clean(n)])).values()).filter(
    (n) => n.length >= 2 && n.length <= 80,
  );
  if (names.length === 0) return 0;
  const sql = await getDatabaseClient();
  const rows = await sql`
    INSERT INTO niche_taxonomy (group_name, niche, created_by)
    SELECT ${g}, n, ${actorName || "?"} FROM unnest(${names}::text[]) AS n
    ON CONFLICT (group_name, lower(niche)) DO NOTHING
    RETURNING id
  `;
  return rows.length;
}

/** Xoá ngách tự thêm (ngách có sẵn từ sheet không xoá). */
export async function deleteDictionaryNiches(ids: number[]): Promise<number> {
  if (ids.length === 0) return 0;
  const sql = await getDatabaseClient();
  const rows = await sql`
    DELETE FROM niche_taxonomy WHERE id = ANY(${ids}::int[]) AND created_by <> '' RETURNING id
  `;
  return rows.length;
}

export async function listCustomProductTypes(): Promise<Array<{ name: string; createdBy: string }>> {
  const sql = await getDatabaseClient();
  const rows = await sql<{ name: string; created_by: string }[]>`
    SELECT name, created_by FROM niche_product_types ORDER BY created_at DESC
  `.catch(() => []);
  return rows.map((r) => ({ name: r.name, createdBy: r.created_by }));
}

/** Phôi của Accounting + phôi tự thêm, gộp tên trùng. Phôi tự thêm mới nhất lên trước phôi Accounting ít SKU. */
export async function listDictionaryProductTypes(): Promise<DictionaryProductType[]> {
  const [accounting, custom] = await Promise.all([listAccountingProductTypes(), listCustomProductTypes()]);
  const byName = new Map<string, DictionaryProductType>();
  for (const a of accounting) byName.set(a.name, { name: a.name, skuCount: a.skuCount, accounting: true, createdBy: "" });
  for (const c of custom) {
    const cur = byName.get(c.name);
    if (cur) cur.createdBy = c.createdBy;
    else byName.set(c.name, { name: c.name, skuCount: 0, accounting: false, createdBy: c.createdBy });
  }
  return Array.from(byName.values()).sort(
    (a, b) => b.skuCount - a.skuCount || Number(Boolean(b.createdBy)) - Number(Boolean(a.createdBy)) || a.name.localeCompare(b.name),
  );
}

export async function addProductTypes(names: string[], actorName: string): Promise<number> {
  const list = Array.from(new Set(names.map(normalizeWatchKeyword))).filter((n) => n.length >= 2 && n.length <= 40);
  if (list.length === 0) return 0;
  const sql = await getDatabaseClient();
  const rows = await sql`
    INSERT INTO niche_product_types (name, created_by)
    SELECT n, ${actorName || "?"} FROM unnest(${list}::text[]) AS n
    ON CONFLICT (name) DO NOTHING
    RETURNING name
  `;
  return rows.length;
}

export async function deleteProductTypes(names: string[]): Promise<number> {
  const list = names.map(normalizeWatchKeyword).filter(Boolean);
  if (list.length === 0) return 0;
  const sql = await getDatabaseClient();
  const rows = await sql`DELETE FROM niche_product_types WHERE name = ANY(${list}::text[]) RETURNING name`;
  return rows.length;
}
