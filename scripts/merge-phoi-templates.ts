// Gộp các phôi cùng một template: giữ template của phôi đầu, thêm nhãn + ký hiệu SKU của các phôi còn lại rồi xoá template riêng của chúng.
// Batch và listing đang trỏ tới template bị xoá được chuyển sang template còn lại; ai đang chọn tay template đó thì về tự động theo phôi.
// Bản sao lưu nằm ở bảng --backup (dòng template) và <backup>_refs (tham chiếu cũ); file Excel trong kho R2 không bị xoá.
//
// Dùng: node --conditions=react-server --env-file-if-exists=.env --import tsx scripts/merge-phoi-templates.ts --shop=Fastpeace
//   --groups="Glass Ornament,Acrylic Ornament;Woven Blanket,Fleece Blanket" [--backup=listing_templates_bak_x --apply]
import { normalizePhoiKey } from "@/lib/amazon-template-catalog";
import { getDatabaseClient } from "@/lib/db";
import { phoiLabels } from "@/lib/phoi-template";
import type { ListingTemplateMetadata } from "@/lib/types";

const option = (name: string) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);

interface Row {
  id: string; phoi_name: string; phoi_key: string; name: string; product_type: string; original_filename: string;
  brand_name: string; edited: boolean; metadata_json: ListingTemplateMetadata;
}

async function main() {
  const apply = process.argv.includes("--apply");
  const backup = option("backup") ?? "";
  const shopName = option("shop");
  const groups = (option("groups") ?? "").split(";").map((group) => group.split(",").map((name) => name.trim()).filter(Boolean)).filter((group) => group.length > 1);
  if (!shopName || !groups.length) throw new Error("Thiếu --shop hoặc --groups.");
  if (apply && !/^[a-z][a-z0-9_]{5,50}$/.test(backup)) throw new Error("Thiếu --backup=<tên bảng sao lưu>.");

  let removed = 0;
  const sql = await getDatabaseClient();
  await sql.begin(async (tx) => {
    const rows = await tx<Row[]>`
      SELECT template.id::text, template.phoi_name, template.phoi_key, template.name, template.product_type,
        template.original_filename, template.brand_name, template.updated_at <> template.created_at AS edited, template.metadata_json
      FROM listing_templates AS template JOIN amazon_shops AS shop ON shop.id = template.shop_id
      WHERE LOWER(shop.name) = LOWER(${shopName}) AND template.metadata_json->>'sales_channel' = 'FBM'
      FOR UPDATE OF template
    `;
    if (apply) {
      await tx`CREATE TABLE IF NOT EXISTS ${tx(backup)} AS SELECT * FROM listing_templates WHERE FALSE`;
      await tx`CREATE TABLE IF NOT EXISTS ${tx(`${backup}_refs`)} (source TEXT, row_id TEXT, old_template_id TEXT, new_template_id TEXT, moved_at TIMESTAMPTZ DEFAULT NOW())`;
    }
    for (const names of groups) {
      const members = names.map((name) => rows.find((row) => normalizePhoiKey(row.phoi_name) === normalizePhoiKey(name)));
      const missing = names.filter((_, index) => !members[index]);
      if (missing.length) { console.log(`BỎ QUA ${names[0]}: không thấy template ${missing.join(", ")}`); continue; }
      const [kept, ...merged] = members as Row[];
      const problems = merged.flatMap((row) => [
        row.edited ? `${row.phoi_name} đã được sửa trên app` : "",
        row.product_type !== kept.product_type || row.original_filename !== kept.original_filename ? `${row.phoi_name} khác file hoặc loại hàng` : "",
      ]).filter(Boolean);
      if (problems.length) { console.log(`BỎ QUA ${kept.phoi_name}: ${problems.join("; ")}`); continue; }

      const labels = phoiLabels(kept.phoi_name, [kept, ...merged].flatMap((row) => row.metadata_json.trello_labels ?? [row.phoi_name]));
      const symbols = { ...kept.metadata_json.shared_symbols };
      for (const row of merged) {
        Object.assign(symbols, row.metadata_json.shared_symbols);
        if (row.metadata_json.sku_symbol) symbols[normalizePhoiKey(row.phoi_name)] = row.metadata_json.sku_symbol;
      }
      const ids = merged.map((row) => row.id);
      const [refs] = await tx<{ batches: number; items: number; listings: number }[]>`
        SELECT (SELECT COUNT(*)::int FROM trello_listing_batches WHERE template_id::text = ANY(${ids})) AS batches,
          (SELECT COUNT(*)::int FROM trello_listing_batch_items WHERE template_id = ANY(${ids})) AS items,
          (SELECT COUNT(*)::int FROM listings WHERE input_json->'configuration'->>'template_id' = ANY(${ids})) AS listings
      `;
      console.log(`${kept.name} ← ${merged.map((row) => row.phoi_name).join(", ")} | nhãn: ${labels.join(", ")} | ký hiệu: ${kept.metadata_json.sku_symbol} + ${Object.values(symbols).join(", ")}`
        + ` | chuyển ${refs.batches} batch, ${refs.items} thẻ, ${refs.listings} listing`);
      if (!apply) continue;

      await tx`INSERT INTO ${tx(backup)} SELECT * FROM listing_templates WHERE id::text = ANY(${[kept.id, ...ids]})`;
      const refsTable = tx(`${backup}_refs`);
      await tx`INSERT INTO ${refsTable} SELECT 'batch', id::text, template_id::text, ${kept.id} FROM trello_listing_batches WHERE template_id::text = ANY(${ids})`;
      await tx`INSERT INTO ${refsTable} SELECT 'item', id::text, template_id, ${kept.id} FROM trello_listing_batch_items WHERE template_id = ANY(${ids})`;
      await tx`INSERT INTO ${refsTable} SELECT 'listing', id::text, input_json->'configuration'->>'template_id', ${kept.id} FROM listings WHERE input_json->'configuration'->>'template_id' = ANY(${ids})`;
      await tx`UPDATE trello_listing_batches SET template_id = ${kept.id}::uuid WHERE template_id::text = ANY(${ids})`;
      await tx`UPDATE trello_listing_batch_items SET template_id = ${kept.id} WHERE template_id = ANY(${ids})`;
      await tx`UPDATE listings SET input_json = jsonb_set(input_json, '{configuration,template_id}', to_jsonb(${kept.id}::text)) WHERE input_json->'configuration'->>'template_id' = ANY(${ids})`;
      // Không đổi updated_at: giá trị template giữ nguyên nên file của batch cũ không phải dựng lại.
      await tx`UPDATE listing_templates SET metadata_json = metadata_json || ${tx.json({ trello_labels: labels, shared_symbols: symbols })} WHERE id = ${kept.id}`;
      const deleted = await tx`DELETE FROM listing_templates WHERE id::text = ANY(${ids}) RETURNING id`;
      if (deleted.length !== ids.length) throw new Error(`Chỉ xoá được ${deleted.length}/${ids.length} template, huỷ toàn bộ.`);
      removed += deleted.length;
    }
  });
  console.log(apply ? `Đã gộp, xoá ${removed} template thừa.` : "Chạy thử, chưa ghi DB. Thêm --backup=<bảng> --apply để ghi.");
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
