// Mở rộng ngách nhỏ (sub-niche) cho các ngách bán tốt: gợi ý tìm kiếm Amazon (miễn phí, không cần Magnet H10) → AI chọn
// phân khúc làm ra design khác (người nhận, người tặng, dịp, nghề con, giống chó/mèo, tưởng niệm…) → danh sách theo dõi,
// gắn ngách mẹ. Hai bước, người dùng duyệt ở giữa:
//
//   1. Lập danh sách (KHÔNG ghi DB):
//      npx tsx --conditions=react-server --env-file=.env scripts/niche-subniche-expand.ts --plan --out=/root/logs/subniche-plan.json
//        [--seeds=100] [--per-seed=5]
//   2. Thêm vào máy quét đúng danh sách đã duyệt (sửa / xoá dòng trong file trước nếu cần):
//      npx tsx --conditions=react-server --env-file=.env scripts/niche-subniche-expand.ts --apply --in=/root/logs/subniche-plan.json
//
// Ngách gốc: keyword đang bật có doanh số POD đúng chủ đề cao nhất ở lượt quét mới nhất (mỗi chủ đề một keyword).
// Ngách nhỏ thêm với tần suất hằng tuần; sau 2 lượt bán < 100/tháng thì tắt như ngách chết khác.
import { readFileSync, writeFileSync } from "node:fs";
import postgres from "postgres";
import { createModelClient, resolveModelConfig } from "../lib/agent-core/model-gateway";
import { fetchAmazonAutocompleteSuggestions } from "../lib/amazon-autocomplete";
import { runWithConcurrency } from "../lib/run-with-concurrency";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const PLAN = process.argv.includes("--plan");
const APPLY = process.argv.includes("--apply");
const SEEDS = Number(arg("seeds")) || 100;
const PER_SEED = Number(arg("per-seed")) || 5;
const TEAM = arg("team") ?? "default";
const OWNER = "subniche-expansion";

export interface SubnichePlanItem {
  seed: string;
  seedSales: number;
  /** Ngách mẹ ghi vào niche_watch_items.niche (giữ cách viết của ngách gốc). */
  niche: string;
  productType: string | null;
  keyword: string;
  segment: string;
}

const PROMPT = (seed: string, max: number) => `A print-on-demand seller researches the niche "${seed}" on Amazon. Below are real Amazon
search suggestions (what shoppers type), most popular first. Pick at most ${max} SUB-NICHES worth researching separately:
the SAME subject plus one segment that needs DIFFERENT DESIGNS — who exactly the subject is (dog mom, boy mom, new mom,
school nurse, golden retriever), the recipient or giver (from daughter, for grandpa), an occasion (birthday, retirement,
first christmas), memorial (loss of, in heaven), or a sub-type of the subject.
Never pick: colors, materials, sizes, quantities or sets (pink, glass, 3d, set of 3, in bulk), product attributes or other
product types (kitchen, decaf, dark roast, mug, shirt, basket), price or quality words (luxury, cheap, best, unique),
"for women" / "for men" alone, "personalized" / "with photo", a year, brands or licensed characters (disney, marvel,
star wars), synonyms or word-order changes of the niche itself, or a different main subject.
Prefer the more popular suggestions. If two picks mean the same sub-niche keep the more popular one.
Answer ONLY JSON: [{"keyword":"dog mom gifts","segment":"dog owners"}]`;

async function plan(sql: postgres.Sql, out: string) {
  const latest = await sql<{ keyword: string; niche: string | null; product_type: string | null; sales: number }[]>`
    SELECT DISTINCT ON (w.id) w.keyword, w.niche, w.product_type,
      COALESCE((r.summary->>'podSales')::numeric, (r.summary->>'totalSales')::numeric, 0)::float AS sales
    FROM niche_watch_items w JOIN niche_research_runs r ON r.watch_item_id = w.id AND r.status = 'completed'
    WHERE w.team_id = ${TEAM} AND w.active AND w.keyword ~ ' (gifts|ornament)$'
      AND NOT (${OWNER} = ANY(w.owner_ids))
    ORDER BY w.id, r.finished_at DESC NULLS LAST`;
  const watched = new Set((await sql<{ keyword: string }[]>`SELECT keyword FROM niche_watch_items WHERE team_id = ${TEAM}`).map((r) => r.keyword));
  const subjects = new Set<string>();
  const seeds = [...latest].sort((a, b) => b.sales - a.sales).filter((s) => {
    const subject = s.keyword.replace(/ (gifts|ornament)$/, "");
    if (subjects.has(subject)) return false;
    subjects.add(subject);
    return true;
  }).slice(0, SEEDS);
  console.log(`${seeds.length} ngách gốc (bán chạy nhất, mỗi chủ đề một keyword)`);

  const client = createModelClient(resolveModelConfig("NICHE_RESEARCH", { model: "gemini-3.5-flash-lite", fallbackModel: "gemini-3.1-flash-lite" }));
  const items: SubnichePlanItem[] = [];
  const taken = new Set(watched);
  let done = 0;
  await runWithConcurrency(seeds, 3, async (seed) => {
    let sugg: string[] = [];
    try {
      sugg = [...new Set((await fetchAmazonAutocompleteSuggestions(seed.keyword)).map((s) => s.toLowerCase().trim()))];
    } catch (error) {
      console.log(`${seed.keyword}: gợi ý Amazon lỗi ${(error as Error).message.slice(0, 120)}`);
      return;
    }
    if (!sugg.length) return;
    let picked: Array<{ keyword?: string; segment?: string }> = [];
    try {
      const res = await client.complete({
        messages: [
          { role: "system", content: PROMPT(seed.keyword, PER_SEED) },
          { role: "user", content: sugg.join("\n") },
        ],
        temperature: 0,
      });
      const t = res.content;
      picked = JSON.parse(t.slice(t.indexOf("["), t.lastIndexOf("]") + 1));
    } catch (error) {
      console.log(`${seed.keyword}: AI lỗi ${(error as Error).message.slice(0, 120)}`);
      return;
    }
    const fresh: SubnichePlanItem[] = [];
    for (const p of picked) {
      const keyword = String(p.keyword ?? "").toLowerCase().replace(/\s+/g, " ").trim();
      // Chỉ nhận đúng chuỗi Amazon gợi ý, chưa có trong danh sách theo dõi
      if (!keyword || !sugg.includes(keyword) || taken.has(keyword) || fresh.length >= PER_SEED) continue;
      taken.add(keyword);
      fresh.push({
        seed: seed.keyword,
        seedSales: Math.round(seed.sales),
        niche: seed.niche ?? seed.keyword.replace(/ (gifts|ornament)$/, ""),
        productType: seed.product_type,
        keyword,
        segment: String(p.segment ?? ""),
      });
    }
    items.push(...fresh);
    done += 1;
    console.log(`[${done}/${seeds.length}] ${seed.keyword} (bán ${Math.round(seed.sales)}/tháng): ${fresh.map((f) => f.keyword).join(" · ") || "—"}`);
  });
  items.sort((a, b) => b.seedSales - a.seedSales || a.keyword.localeCompare(b.keyword));
  writeFileSync(out, JSON.stringify(items, null, 1));
  console.log(`\n${items.length} ngách nhỏ → ${out} (chưa thêm vào máy quét)`);
}

async function apply(sql: postgres.Sql, input: string) {
  const items = JSON.parse(readFileSync(input, "utf8")) as SubnichePlanItem[];
  let added = 0;
  for (const it of items) {
    const rows = await sql`
      INSERT INTO niche_watch_items (team_id, keyword, niche, product_type, frequency, owner_ids, owner_names)
      VALUES (${TEAM}, ${it.keyword}, ${it.niche}, ${it.productType}, 'weekly', ${[OWNER]}, ${["Ngách nhỏ"]})
      ON CONFLICT (team_id, keyword) DO NOTHING RETURNING id`;
    added += rows.length;
  }
  console.log(`Đã thêm ${added}/${items.length} ngách nhỏ vào danh sách theo dõi (hằng tuần).`);
}

async function main() {
  if (PLAN === APPLY) throw new Error("Chọn một: --plan --out=<file> hoặc --apply --in=<file>");
  const url = process.env.NICHE_BACKFILL_DB || process.env.DATABASE_URL;
  if (!url) throw new Error("Thiếu DATABASE_URL");
  const sql = postgres(url, { max: 3, connection: { statement_timeout: 30_000 } });
  try {
    if (PLAN) await plan(sql, arg("out") ?? "subniche-plan.json");
    else await apply(sql, arg("in") ?? "subniche-plan.json");
  } finally {
    await sql.end();
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
