// Sửa keyword quét sâu (ngách + phôi đang bán): tên ngách trong Bảng Mã là tên nội bộ ("mr mrs", "dumbling",
// "memorial dog/cat") nên keyword ghép máy móc có thể không phải cụm khách gõ, và có cặp ngách + phôi không ai tìm.
//
//   1. Gợi ý tìm kiếm Amazon (miễn phí, mỗi tiền tố 1 lượt) cho keyword hiện tại, "<ngách> <phôi>" và tên ngách.
//   2. AI (flash-lite) chọn cụm khách gõ đúng nghĩa ngách + phôi, và một cụm rộng hơn của cùng ngách (vd "mahjong gifts").
//   3. Kiểm tra khách có tìm cụm đó không: gợi ý Amazon cho chính cụm đó có kết quả bắt đầu bằng nó.
//      Có → giữ (đổi tên nếu khác). Không → dùng cụm rộng hơn nếu khách có tìm. Cũng không → tắt quét (vẫn hiển thị).
//
//   npx tsx --conditions=react-server --env-file=.env scripts/niche-deep-keyword-fix.ts --plan --out=/root/logs/deep-fix.json
//   npx tsx --conditions=react-server --env-file=.env scripts/niche-deep-keyword-fix.ts --apply --in=/root/logs/deep-fix.json
//
// Áp dụng: keyword mới đã có trong danh sách → bật quét sâu cho dòng đó, tắt dòng cũ; chưa có → đổi tên và quét lại từ
// đầu nếu dòng cũ đã quét (kết quả cũ theo keyword sai). Bỏ qua dòng đang quét dở.
import { readFileSync, writeFileSync } from "node:fs";
import postgres from "postgres";
import { createModelClient, resolveModelConfig } from "../lib/agent-core/model-gateway";
import { fetchSingleAmazonPrefix } from "../lib/amazon-autocomplete";
import { runWithConcurrency } from "../lib/run-with-concurrency";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const PLAN = process.argv.includes("--plan");
const APPLY = process.argv.includes("--apply");
const TEAM = arg("team") ?? "default";

type FixAction = "keep" | "rename" | "broader" | "off";

interface FixItem {
  id: string;
  from: string;
  to: string;
  action: FixAction;
  niche: string;
  productType: string;
}

const PROMPT = `A print-on-demand seller sells products in an internal niche (their own short label, may be abbreviated,
misspelled or vague) on a product type. Using the Amazon search suggestions (real shopper searches), answer:
1. "keyword": the ONE Amazon search phrase a shopper types to find exactly that niche on that product type.
   Prefer a phrase from the suggestions. Keep the niche's meaning (same subject / occasion / recipient). Fix misspellings
   ("aniversary" → "anniversary"), expand shorthand ("mr mrs" → "mr and mrs", "memorial dog/cat" → "pet memorial").
   Must name the product (shopper word). No years, brands, colors, sizes, "personalized"/"custom" unless that IS the niche.
   If the current keyword is already a natural shopper phrase, return it unchanged.
2. "broader": a broader phrase shoppers search for the same niche (other product word or "gifts"), taken from the
   suggestions; "" if none of the suggestions is about this niche.
Answer JSON only: {"keyword":"...","broader":"..."}`;

const clean = (s: string) => s.toLowerCase().replace(/[^\w\s&'-]/g, " ").replace(/\s+/g, " ").trim();

const suggestCache = new Map<string, Promise<string[]>>();
function suggest(prefix: string): Promise<string[]> {
  const key = clean(prefix);
  if (!key) return Promise.resolve([]);
  let p = suggestCache.get(key);
  if (!p) {
    p = fetchSingleAmazonPrefix(key).then((list) => list.map(clean));
    suggestCache.set(key, p);
  }
  return p;
}

/** Khách có tìm cụm này không: Amazon gợi ý chính nó hoặc cụm dài hơn bắt đầu bằng nó. */
async function searched(phrase: string): Promise<boolean> {
  const p = clean(phrase);
  if (!p) return false;
  return (await suggest(p)).some((s) => s === p || s.startsWith(`${p} `));
}

async function plan(sql: postgres.Sql, out: string) {
  const items = await sql<{ id: string; keyword: string; niche: string | null; product_type: string | null }[]>`
    SELECT id, keyword, niche, product_type FROM niche_watch_items
    WHERE team_id = ${TEAM} AND deep_scan AND active ORDER BY keyword`;
  console.log(`${items.length} keyword quét sâu`);
  const client = createModelClient(resolveModelConfig("NICHE_RESEARCH", { model: "gemini-3.5-flash-lite", fallbackModel: "gemini-3.1-flash-lite" }));
  const fixes: FixItem[] = [];
  let done = 0;
  await runWithConcurrency(items, 6, async (it) => {
    const niche = clean((it.niche ?? it.keyword).replace(/\//g, " "));
    const sugg = new Set<string>();
    for (const q of [it.keyword, niche]) for (const s of await suggest(q)) sugg.add(s);
    let keyword = it.keyword;
    let broader = "";
    try {
      const res = await client.complete({
        messages: [
          { role: "system", content: PROMPT },
          {
            role: "user",
            content: `Internal niche: ${it.niche ?? ""}\nProduct type (seller): ${it.product_type ?? ""}\nCurrent keyword: ${it.keyword}\nAmazon suggestions:\n${[...sugg].join("\n") || "(none)"}`,
          },
        ],
        temperature: 0,
      });
      const t = res.content;
      const j = JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1)) as { keyword?: string; broader?: string };
      keyword = clean(String(j.keyword ?? "")) || it.keyword;
      broader = clean(String(j.broader ?? ""));
    } catch (error) {
      console.log(`${it.keyword}: AI lỗi ${(error as Error).message.slice(0, 100)}`);
    }
    let to = keyword;
    let action: FixAction;
    if (await searched(keyword)) action = keyword === it.keyword ? "keep" : "rename";
    else if (broader && broader !== it.keyword && (await searched(broader))) {
      to = broader;
      action = "broader";
    } else {
      to = it.keyword;
      action = "off";
    }
    fixes.push({ id: it.id, from: it.keyword, to, action, niche: it.niche ?? "", productType: it.product_type ?? "" });
    done += 1;
    if (done % 100 === 0) console.log(`${done}/${items.length}…`);
  });
  fixes.sort((a, b) => a.action.localeCompare(b.action) || a.from.localeCompare(b.from));
  writeFileSync(out, JSON.stringify(fixes, null, 1));
  for (const f of fixes) if (f.action !== "keep") console.log(`[${f.action}] ${f.from}${f.action === "off" ? "" : `  →  ${f.to}`}`);
  const count = (a: FixAction) => fixes.filter((f) => f.action === a).length;
  console.log(`\nGiữ ${count("keep")}, đổi tên ${count("rename")}, chuyển cụm rộng hơn ${count("broader")}, tắt (không ai tìm) ${count("off")} → ${out}`);
}

async function apply(sql: postgres.Sql, input: string) {
  const fixes = (JSON.parse(readFileSync(input, "utf8")) as FixItem[]).filter((f) => f.action !== "keep");
  const stat = { renamed: 0, merged: 0, off: 0, busy: 0 };
  for (const f of fixes) {
    await sql.begin(async (tx) => {
      const [running] = await tx`
        SELECT 1 FROM niche_research_runs WHERE watch_item_id = ${f.id} AND status IN ('queued', 'running') LIMIT 1`;
      if (running) {
        stat.busy += 1;
        return;
      }
      if (f.action === "off") {
        await tx`UPDATE niche_watch_items SET active = FALSE WHERE id = ${f.id}`;
        stat.off += 1;
        return;
      }
      const [existing] = await tx<{ id: string }[]>`
        SELECT id FROM niche_watch_items WHERE team_id = ${TEAM} AND keyword = ${f.to} AND id <> ${f.id}`;
      if (existing) {
        await tx`UPDATE niche_watch_items SET deep_scan = TRUE, active = TRUE WHERE id = ${existing.id}`;
        await tx`UPDATE niche_watch_items SET active = FALSE WHERE id = ${f.id}`;
        stat.merged += 1;
        return;
      }
      await tx`UPDATE niche_watch_items SET keyword = ${f.to}, last_run_at = NULL, retry_at = NULL WHERE id = ${f.id}`;
      stat.renamed += 1;
    });
  }
  console.log(
    `Đổi tên ${stat.renamed}, gộp vào keyword có sẵn ${stat.merged}, tắt ${stat.off}, bỏ qua đang quét ${stat.busy} (tổng ${fixes.length}).`,
  );
}

async function main() {
  if (PLAN === APPLY) throw new Error("Chọn một: --plan --out=<file> hoặc --apply --in=<file>");
  const url = process.env.NICHE_BACKFILL_DB || process.env.DATABASE_URL;
  if (!url) throw new Error("Thiếu DATABASE_URL");
  const sql = postgres(url, { max: 4 });
  try {
    if (PLAN) await plan(sql, arg("out") ?? "deep-fix.json");
    else await apply(sql, arg("in") ?? "deep-fix.json");
  } finally {
    await sql.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
