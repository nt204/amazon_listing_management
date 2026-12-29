// Nạp template FBM theo sheet "link phôi" của team, mỗi phôi (nhãn thẻ Trello) một template trong DB:
//   tab "Phôi": nhãn thẻ + ký hiệu SKU → tên template;  tab "PhôiTemp": tên template → file Amazon gốc;
//   tab "headerSpecial": giá trị của phôi (giá, chất liệu, size...). Phôi không có cột riêng thì dùng cột mang tên template.
// Mặc định chỉ thêm phôi chưa có. --force nạp lại cả phôi đã nạp (mất chỉnh sửa của team trên app).
// Template cùng tên do team tự tạo được đổi tên thành "... (bản cũ)", không xoá.
//
// Xử lý file nặng (~1 phút/file) nên kết quả được giữ lại trong --dir: chạy thử ở máy khác rồi chép thư mục lên server thì
// server chỉ còn ghi DB.
//
// Dùng: node --conditions=react-server --env-file-if-exists=.env --import tsx scripts/import-phoi-templates.ts --dir=<thư mục tải file> [--brand=Fastpeace] [--shop=<tên shop nếu khác brand>] [--sheet=<id|url>] [--only="A,B"] [--force] [--apply]
import { createHash, createSign } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { normalizePhoiKey } from "@/lib/amazon-template-catalog";
import { getDatabaseClient, listAmazonShops, listBrandProfiles, listListingTemplates, saveAmazonShop, saveListingTemplate } from "@/lib/db";
import { prepareStandaloneListingTemplate } from "@/lib/excel-automation";
import { readSpreadsheetRange } from "@/lib/google/sheets";
import { channelPhoiKey } from "@/lib/listing-channel";
import { phoiLabels, takenPhoiLabel } from "@/lib/phoi-template";

const DEFAULT_SHEET_ID = "1OyerhuuPCYrVl-nzzD_kWZasIMCzowYOzIPZc_kLhV4";
const DEFAULT_BRAND = "Fastpeace";
const COLOR_FIELD = "color[marketplace_id=ATVPDKIKX0DER][language_tag=en_US]#1.value";
// Các cột này app tự điền theo từng thẻ hoặc theo parent/child.
const APP_FIELDS = /^(?:parentage_level|child_parent_sku_relationship|variation_theme|::record_action)/;

const option = (name: string) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const text = (value: unknown) => String(value ?? "").trim();
const key = (value: unknown) => normalizePhoiKey(text(value));

async function getDriveAccessToken(): Promise<string | null> {
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL?.trim();
  const privateKey = process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY?.replace(/\\n/g, "\n");
  if (!email || !privateKey) return null;
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({
    iss: email,
    scope: "https://www.googleapis.com/auth/drive.readonly",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  })}`;
  const signature = createSign("RSA-SHA256").update(unsigned).sign(privateKey).toString("base64url");
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    signal: AbortSignal.timeout(30_000),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${unsigned}.${signature}`,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as { access_token?: string };
  return res.ok && data.access_token ? data.access_token : null;
}

async function download(id: string, dir: string) {
  for (const extension of [".xlsm", ".xlsx"]) {
    const path = join(dir, `${id}${extension}`);
    if (existsSync(path)) return { extension, bytes: await readFile(path) };
  }
  const driveToken = await getDriveAccessToken().catch(() => null);
  const sources = [
    ...(driveToken ? [{
      extension: ".xlsm",
      url: `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`,
      headers: { Authorization: `Bearer ${driveToken}` } as Record<string, string>,
    }] : []),
    { extension: ".xlsm", url: `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`, headers: {} },
    { extension: ".xlsx", url: `https://docs.google.com/spreadsheets/d/${id}/export?format=xlsx`, headers: {} },
  ];
  for (const { extension, url, headers } of sources) {
    try {
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(90_000) });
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
  const rawSheet = option("sheet");
  const sheetId = rawSheet ? (rawSheet.match(/\/d\/([\w-]{20,})/)?.[1] ?? rawSheet) : DEFAULT_SHEET_ID;
  const brandInput = option("brand") || DEFAULT_BRAND;
  const shopInput = option("shop") || brandInput;
  const dir = option("dir");
  if (!dir) throw new Error("Thiếu --dir=<thư mục tải file>.");
  await mkdir(dir, { recursive: true });

  const [phoiRows, templateRows, valueRows] = await Promise.all([
    readSpreadsheetRange(sheetId, "'Phôi'!A2:G"),
    readSpreadsheetRange(sheetId, "'PhôiTemp'!A2:F"),
    readSpreadsheetRange(sheetId, "'headerSpecial'!A1:ZZ"),
  ]);
  const fileOf = new Map(templateRows.map((row) => [key(row[1]), text(row[4]).match(/\/d\/([\w-]{20,})/)?.[1]]));
  // Mỗi phôi là cặp cột Parent, Child liền nhau cùng tên (chấp nhận lệch số ít/nhiều -s); cặp lệch hẳn tên (vd "Door Bannrt" | "House Flag") bị bỏ.
  const [names, roles] = valueRows;
  const singular = (k: string) => k.replace(/s$/, "");
  const columnOf = new Map<string, number>();
  names.forEach((name, column) => {
    const childKey = key(name);
    const parentKey = key(names[column - 1]);
    if (column > 4 && text(roles[column]) === "Child" && childKey && singular(childKey) === singular(parentKey) && !columnOf.has(childKey)) {
      columnOf.set(childKey, column);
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
  const [team] = await sql<{ team_id: string }[]>`SELECT team_id FROM brand_profiles WHERE LOWER(name) = LOWER(${brandInput}) LIMIT 1`;
  if (apply && !team) throw new Error(`Chưa có brand ${brandInput}.`);
  const scope = { teamId: team?.team_id ?? "default", actorId: "import-phoi" };
  const brand = team ? (await listBrandProfiles(scope)).find((item) => item.name.toLowerCase() === brandInput.toLowerCase()) : undefined;
  let shop = team ? (await listAmazonShops(scope)).find((item) => item.name.toLowerCase() === shopInput.toLowerCase()) : undefined;
  if (apply && !brand) throw new Error(`Chưa có brand ${brandInput}.`);
  if (apply && brand && !shop) {
    shop = await saveAmazonShop(scope, { name: option("shop") || brand.name });
    console.log(`Đã tạo shop ${shop.name} (${shop.id}).`);
  }
  const effectiveBrandName = brand?.name ?? brandInput;
  const existing = shop ? (await listListingTemplates(scope)).filter((item) => item.shop_id === shop.id) : [];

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
    const sharedBy = current ? null : takenPhoiLabel([label], existing, { shopId: shop?.id ?? "" });
    if (sharedBy) { report(`đang dùng chung template "${sharedBy.template.name}"`); continue; }

    try {
      const cacheKey = `${fileId}:${column}`;
      const values = valuesOf(column);
      const cachePath = join(dir, `prepared-${createHash("sha256").update(JSON.stringify([fileId, effectiveBrandName, values])).digest("hex").slice(0, 24)}.json`);
      let result = prepared.get(cacheKey);
      if (!result && existsSync(cachePath)) {
        const cached = JSON.parse(await readFile(cachePath, "utf8"));
        result = { ...cached, workbook: Buffer.from(cached.workbook, "base64") } as NonNullable<typeof result>;
      }
      if (!result) {
        const file = await download(fileId, dir);
        result = {
          ...await prepareStandaloneListingTemplate(file.bytes, `${templateName}${file.extension}`, {
            brandName: effectiveBrandName, fieldValues: values, variationTheme: "COLOR", allowMissing: true,
          }),
          extension: file.extension,
        };
        await writeFile(cachePath, JSON.stringify({ ...result, workbook: result.workbook.toString("base64") }));
      }
      prepared.set(cacheKey, result);
      const { product_type: productType, ...metadata } = result.metadata;
      const price = Object.entries(values).find(([field]) => field.includes("our_price"))?.[1];
      if (apply && brand && shop) {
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
            variation: { theme: "COLOR" }, trello_labels: phoiLabels(label, current?.metadata.trello_labels), sku_symbol: text(row[2]).toUpperCase(), phoi_source: "link-phoi",
            ...(current?.metadata.shared_symbols ? { shared_symbols: current.metadata.shared_symbols } : {}),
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
