// Nạp template FBM theo sheet "link phôi" của team, mỗi phôi (nhãn thẻ Trello) một template trong DB:
//   tab "Phôi": nhãn thẻ + ký hiệu SKU → tên template;  tab "PhôiTemp": tên template → file Amazon gốc;
//   tab "headerSpecial": giá trị của phôi (giá, chất liệu, size...). Phôi không có cột riêng thì dùng cột mang tên template.
// Mặc định chỉ thêm phôi chưa có. --force nạp lại cả phôi đã nạp (mất chỉnh sửa của team trên app).
// Template cùng tên do team tự tạo được đổi tên thành "... (bản cũ)", không xoá.
//
// Xử lý file nặng (~1 phút/file) nên kết quả được giữ lại trong --dir: chạy thử ở máy khác rồi chép thư mục lên server thì
// server chỉ còn ghi DB.
//
// Dùng: node --conditions=react-server --env-file-if-exists=.env --import tsx scripts/import-phoi-templates.ts --dir=<thư mục tải file> [--only="A,B"] [--force] [--apply]
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { normalizePhoiKey } from "@/lib/amazon-template-catalog";
import { getDatabaseClient, listAmazonShops, listBrandProfiles, listListingTemplates, saveListingTemplate } from "@/lib/db";
import { prepareStandaloneListingTemplate } from "@/lib/excel-automation";
import { readSpreadsheetRange } from "@/lib/google/sheets";
import { channelPhoiKey } from "@/lib/listing-channel";

const SHEET_ID = "1OyerhuuPCYrVl-nzzD_kWZasIMCzowYOzIPZc_kLhV4";
const BRAND = "Fastpeace";
const COLOR_FIELD = "color[marketplace_id=ATVPDKIKX0DER][language_tag=en_US]#1.value";
// Các cột này app tự điền theo từng thẻ hoặc theo parent/child.
const APP_FIELDS = /^(?:parentage_level|child_parent_sku_relationship|variation_theme|::record_action)/;

const option = (name: string) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const text = (value: unknown) => String(value ?? "").trim();
const key = (value: unknown) => normalizePhoiKey(text(value));

async function download(id: string, dir: string) {
  for (const extension of [".xlsm", ".xlsx"]) {
    const path = join(dir, `${id}${extension}`);
    if (existsSync(path)) return { extension, bytes: await readFile(path) };
  }
  const sources = [
    { extension: ".xlsm", url: `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t` },
    { extension: ".xlsx", url: `https://docs.google.com/spreadsheets/d/${id}/export?format=xlsx` },
  ];
  for (const { extension, url } of sources) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(90_000) });
      const bytes = Buffer.from(await response.arrayBuffer());
      // Tải dở vẫn có đầu "PK"; file zip đủ phải có mục lục ở cuối.
      if (!response.ok || !bytes.subarray(0, 2).equals(Buffer.from("PK")) || bytes.lastIndexOf("PK\x05\x06") < 0) continue;
      await writeFile(join(dir, `${id}${extension}`), bytes);
      return { extension, bytes };
    } catch {
      // Google hay ngắt giữa chừng với file lớn → thử nguồn kế tiếp.
    }
  }
  throw new Error("không tải được file Amazon gốc");
}

async function main() {
  const apply = process.argv.includes("--apply");
  const force = process.argv.includes("--force");
  const only = option("only")?.split(",").map(key);
  const dir = option("dir");
  if (!dir) throw new Error("Thiếu --dir=<thư mục tải file>.");
  await mkdir(dir, { recursive: true });

  const [phoiRows, templateRows, valueRows] = await Promise.all([
    readSpreadsheetRange(SHEET_ID, "'Phôi'!A2:G"),
    readSpreadsheetRange(SHEET_ID, "'PhôiTemp'!A2:F"),
    readSpreadsheetRange(SHEET_ID, "'headerSpecial'!A1:ZZ"),
  ]);
  const fileOf = new Map(templateRows.map((row) => [key(row[1]), text(row[4]).match(/\/d\/([\w-]{20,})/)?.[1]]));
  // Mỗi phôi là cặp cột Parent, Child liền nhau cùng tên; cặp lệch tên (vd "Door Bannrt" | "House Flag") bị bỏ.
  const [names, roles] = valueRows;
  const columnOf = new Map<string, number>();
  names.forEach((name, column) => {
    if (column > 4 && text(roles[column]) === "Child" && key(name) && key(name) === key(names[column - 1]) && !columnOf.has(key(name))) {
      columnOf.set(key(name), column);
    }
  });
  const valuesOf = (column: number) => {
    const values: Record<string, string> = {};
    for (const row of valueRows.slice(3)) {
      const field = text(row[1]);
      const value = text(row[column]);
      if (/^Hardcode0[12]$/.test(text(row[2])) && field && value && !APP_FIELDS.test(field)) values[field] ??= value;
    }
    values[COLOR_FIELD] = "STANDALONE_TEMPLATE"; // Color = SKU của từng dòng
    return values;
  };

  const sql = await getDatabaseClient();
  const [team] = await sql<{ team_id: string }[]>`SELECT team_id FROM brand_profiles WHERE LOWER(name) = LOWER(${BRAND}) LIMIT 1`;
  if (!team) throw new Error(`Chưa có brand ${BRAND}.`);
  const scope = { teamId: team.team_id, actorId: "import-phoi" };
  const brand = (await listBrandProfiles(scope)).find((item) => item.name.toLowerCase() === BRAND.toLowerCase())!;
  const shop = (await listAmazonShops(scope)).find((item) => item.name.toLowerCase() === BRAND.toLowerCase());
  if (!shop) throw new Error(`Chưa có shop ${BRAND}.`);
  const existing = (await listListingTemplates(scope)).filter((item) => item.shop_id === shop.id);

  const prepared = new Map<string, Awaited<ReturnType<typeof prepareStandaloneListingTemplate>> & { extension: string }>();
  let saved = 0;
  for (const row of phoiRows) {
    const label = text(row[1]);
    const templateName = text(row[4]);
    if (!label || (only && !only.includes(key(label)))) continue;
    const report = (message: string) => console.log(`${label} (${text(row[2])}): ${message}`);
    if (!templateName) { report("BỎ QUA – sheet chưa gán template"); continue; }
    const fileId = fileOf.get(key(templateName));
    const column = columnOf.get(key(label)) ?? columnOf.get(key(templateName));
    if (!fileId) { report(`BỎ QUA – "${templateName}" chưa có file XLSM`); continue; }
    if (column === undefined) { report(`BỎ QUA – headerSpecial chưa có cột "${label}" hay "${templateName}"`); continue; }
    const phoiKey = channelPhoiKey(key(label), "FBM");
    const current = existing.find((item) => item.phoi_key === phoiKey);
    if (current?.metadata.phoi_source && !force) { report("đã có"); continue; }

    try {
      const cacheKey = `${fileId}:${column}`;
      const values = valuesOf(column);
      const cachePath = join(dir, `prepared-${createHash("sha256").update(JSON.stringify([fileId, brand.name, values])).digest("hex").slice(0, 24)}.json`);
      let result = prepared.get(cacheKey);
      if (!result && existsSync(cachePath)) {
        const cached = JSON.parse(await readFile(cachePath, "utf8"));
        result = { ...cached, workbook: Buffer.from(cached.workbook, "base64") } as NonNullable<typeof result>;
      }
      if (!result) {
        const file = await download(fileId, dir);
        result = {
          ...await prepareStandaloneListingTemplate(file.bytes, `${templateName}${file.extension}`, {
            brandName: brand.name, fieldValues: values, variationTheme: "COLOR", allowMissing: true,
          }),
          extension: file.extension,
        };
        await writeFile(cachePath, JSON.stringify({ ...result, workbook: result.workbook.toString("base64") }));
      }
      prepared.set(cacheKey, result);
      const { product_type: productType, ...metadata } = result.metadata;
      const price = Object.entries(values).find(([field]) => field.includes("our_price"))?.[1];
      if (apply) {
        if (current && !current.metadata.phoi_source) {
          await sql`
            UPDATE listing_templates SET
              phoi_name = ${`${current.phoi_name} (bản cũ)`}, phoi_key = ${channelPhoiKey(`${key(label)}-ban-cu`, "FBM")},
              name = ${`${shop.name} - ${current.phoi_name} (bản cũ) (FBM)`}
            WHERE id = ${current.id}
          `;
        }
        await saveListingTemplate(scope, {
          shopId: shop.id, brandProfileId: brand.id, brandName: brand.name, phoiName: label, phoiKey,
          sourceTemplateId: null, isAutoMapped: false, name: `${shop.name} - ${label} (FBM)`,
          originalFilename: `${templateName}${result.extension}`, fileExtension: result.extension, productType,
          metadata: {
            ...metadata, is_blank: false, is_ready: true, listing_mode: "standalone", sales_channel: "FBM",
            variation: { theme: "COLOR" }, trello_labels: [label], sku_symbol: text(row[2]).toUpperCase(), phoi_source: "link-phoi",
          },
          workbook: result.workbook,
        });
        saved += 1;
      }
      report(`OK – file ${templateName}, cột "${text(names[column])}", giá ${price ?? "trống"}, loại ${productType}`
        + (current && !current.metadata.phoi_source ? ", đổi bản của team thành (bản cũ)" : "")
        + (metadata.missing_fields?.length ? `, thiếu: ${metadata.missing_fields.join(", ")}` : ""));
    } catch (error) {
      report(`LỖI – ${error instanceof Error ? error.message : error}`);
    }
  }
  console.log(apply ? `Đã lưu ${saved} template.` : "Chạy thử, chưa ghi DB. Thêm --apply để ghi.");
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
