import JSZip from "jszip";
import { getDatabaseClient } from "@/lib/db";
import { getStoreSbDefaults } from "./new-camp-db";

export interface BrandAsset {
  assetId: string;
  assetType: string;
  assetName: string;
  assetUrl: string;
}

interface ParsedBrandAssets {
  entities: Array<{ brandEntityId: string; brandName: string }>;
  assets: Array<BrandAsset & { brandEntityId: string }>;
}

const decodeXml = (t: string) =>
  t.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => {
    if (e[0] === "#") return String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[e.toLowerCase() as "amp"];
  });
const textOf = (xml: string) => decodeXml([...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(""));
const colIndex = (ref: string) => [...ref.replace(/\d+/g, "")].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

/** Đọc 1 sheet của xlsx thành mảng dòng (không dùng exceljs: nó treo với bulk file Amazon). */
async function readSheetRows(buffer: Buffer, sheetNamePattern: RegExp): Promise<string[][] | null> {
  const zip = await JSZip.loadAsync(buffer);
  const read = (name: string) => zip.file(name)?.async("string") ?? Promise.resolve("");
  const [workbook, rels, shared] = await Promise.all([read("xl/workbook.xml"), read("xl/_rels/workbook.xml.rels"), read("xl/sharedStrings.xml")]);
  const sheet = [...workbook.matchAll(/<sheet\s[^>]*>/g)]
    .map((m) => ({ name: decodeXml(/name="([^"]*)"/.exec(m[0])?.[1] ?? ""), rid: /r:id="([^"]*)"/.exec(m[0])?.[1] ?? "" }))
    .find((s) => sheetNamePattern.test(s.name));
  if (!sheet) return null;
  const rel = [...rels.matchAll(/<Relationship\s[^>]*>/g)].find((m) => new RegExp(`Id="${sheet.rid}"`).test(m[0]));
  const target = /Target="([^"]*)"/.exec(rel?.[0] ?? "")?.[1];
  if (!target) return null;
  const xml = await read(target.startsWith("/") ? target.slice(1) : `xl/${target}`);
  const strings = [...shared.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]));
  const rows: string[][] = [];
  for (const rm of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row: string[] = [];
    for (const cm of rm[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = /\br="([A-Z]+\d+)"/.exec(cm[1])?.[1];
      if (!ref || !cm[2]) continue;
      const type = /\bt="(\w+)"/.exec(cm[1])?.[1];
      const v = /<v>([\s\S]*?)<\/v>/.exec(cm[2])?.[1] ?? "";
      row[colIndex(ref)] = (type === "s" ? strings[Number(v)] ?? "" : type === "inlineStr" ? textOf(cm[2]) : decodeXml(v)).trim();
    }
    rows.push(Array.from({ length: 5 }, (_, i) => row[i] ?? ""));
  }
  return rows;
}

/** Đọc sheet "Brand Assets Data (Read-only)" của bulk file: khối brand (Entity ID, Brand Name) rồi bảng Asset Type / Brand Entity ID / Asset ID / Asset Name / Asset URL. */
export async function parseBrandAssetsBuffer(buffer: Buffer): Promise<ParsedBrandAssets> {
  const rows = await readSheetRows(buffer, /brand assets/i).catch(() => {
    throw new Error("File không phải xlsx hợp lệ.");
  });
  if (!rows) throw new Error('Không thấy sheet "Brand Assets Data" trong file. Hãy tải bulk file có kèm Brand Assets từ Amazon Ads.');
  const entities: ParsedBrandAssets["entities"] = [];
  const raw: Array<BrandAsset & { brandEntityId: string }> = [];
  let mode: "none" | "brands" | "assets" = "none";
  for (const c of rows) {
    if (c[0] === "Brand Entity ID") mode = "brands";
    else if (c[0] === "Asset Type") mode = "assets";
    else if (mode === "brands" && /^ENTITY/i.test(c[0])) entities.push({ brandEntityId: c[0].toUpperCase(), brandName: c[1] });
    else if (mode === "assets" && c[2]) raw.push({ assetType: c[0], brandEntityId: c[1].toUpperCase(), assetId: c[2], assetName: c[3], assetUrl: c[4] });
  }
  if (!entities.length) throw new Error("Không đọc được Brand Entity ID trong sheet Brand Assets Data.");
  // Dòng asset không ghi Entity (file 1 brand) thì thuộc brand duy nhất; file nhiều brand mà dòng thiếu Entity thì bỏ qua
  const assets = raw
    .map((a) => ({ ...a, brandEntityId: a.brandEntityId || (entities.length === 1 ? entities[0].brandEntityId : "") }))
    .filter((a) => a.brandEntityId);
  return { entities, assets };
}

/** Nạp file: mỗi brand trong file được thay mới hoàn toàn (asset đã xoá trên Amazon cũng biến mất ở đây). */
export async function importBrandAssets(buffer: Buffer): Promise<{ brands: Array<{ brandEntityId: string; brandName: string; videos: number; total: number }> }> {
  const { entities, assets } = await parseBrandAssetsBuffer(buffer);
  const sql = await getDatabaseClient();
  const nameOf = new Map(entities.map((e) => [e.brandEntityId, e.brandName]));
  await sql.begin(async (tx) => {
    for (const e of entities) await tx`DELETE FROM ppc_brand_assets WHERE brand_entity_id = ${e.brandEntityId}`;
    for (let i = 0; i < assets.length; i += 500) {
      const chunk = assets.slice(i, i + 500).map((a) => ({
        brand_entity_id: a.brandEntityId,
        asset_id: a.assetId,
        asset_type: a.assetType,
        asset_name: a.assetName,
        asset_url: a.assetUrl,
        brand_name: nameOf.get(a.brandEntityId) ?? "",
      }));
      await tx`INSERT INTO ppc_brand_assets ${tx(chunk)} ON CONFLICT (brand_entity_id, asset_id) DO NOTHING`;
    }
  });
  return {
    brands: entities.map((e) => {
      const mine = assets.filter((a) => a.brandEntityId === e.brandEntityId);
      return { brandEntityId: e.brandEntityId, brandName: e.brandName, videos: mine.filter(isVideoType).length, total: mine.length };
    }),
  };
}

const isVideoType = (a: { assetType: string }) => a.assetType === "Video";

export interface BrandAssetSearch {
  brandEntityId: string;
  brandName: string;
  assets: BrandAsset[];
  /** Tổng video của brand (kể cả khi không khớp từ khoá) — 0 nghĩa là chưa nạp file */
  totalVideos: number;
  /** Lần nạp file Brand asset gần nhất của brand (ISO) — null khi chưa nạp */
  updatedAt: string | null;
}

/** Tìm video theo tên asset của brand thuộc store (Entity lấy từ cấu hình store). ids: tra riêng các Asset ID đang dùng. */
export async function searchBrandVideos(storeName: string, query: string, ids: string[] = [], limit = 30): Promise<BrandAssetSearch> {
  const { brandEntityId, brand } = await getStoreSbDefaults(storeName);
  if (!brandEntityId) return { brandEntityId: "", brandName: brand, assets: [], totalVideos: 0, updatedAt: null };
  const sql = await getDatabaseClient();
  const q = query.trim();
  const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  const [rows, count] = await Promise.all([
    sql<{ asset_id: string; asset_type: string; asset_name: string; asset_url: string }[]>`
      SELECT asset_id, asset_type, asset_name, asset_url FROM ppc_brand_assets
      WHERE brand_entity_id = ${brandEntityId}
        AND (
          (${limit > 0} AND asset_type = 'Video' AND (${q} = '' OR asset_name ILIKE ${like}))
          ${ids.length ? sql`OR asset_id IN ${sql(ids)} OR split_part(asset_id, ':', 1) IN ${sql(ids.map((x) => x.split(":")[0]))}` : sql``}
        )
      ORDER BY ${ids.length ? sql`(split_part(asset_id, ':', 1) IN ${sql(ids.map((x) => x.split(":")[0]))}) DESC,` : sql``} asset_name
      LIMIT ${limit + ids.length}
    `,
    limit > 0 ? sql<{ n: number; u: Date | null }[]>`SELECT COUNT(*)::int AS n, MAX(updated_at) AS u FROM ppc_brand_assets WHERE brand_entity_id = ${brandEntityId} AND asset_type = 'Video'` : Promise.resolve([] as { n: number; u: Date | null }[]),
  ]);
  return {
    brandEntityId,
    brandName: brand,
    totalVideos: count[0]?.n ?? 0,
    updatedAt: count[0]?.u ? new Date(count[0].u).toISOString() : null,
    assets: rows.map((r) => ({ assetId: r.asset_id, assetType: r.asset_type, assetName: r.asset_name, assetUrl: r.asset_url })),
  };
}
