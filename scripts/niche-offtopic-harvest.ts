// Gom ASIN "lạc chủ đề" mồ côi (bị gắn lạc chủ đề ở keyword đã quét, và KHÔNG keyword nào khác giữ là đúng chủ đề) để
// khỏi phí: Amazon hay chèn hàng của ngách khác vào kết quả search ("Running ornament" nằm trong "bicycling ornament").
//   1. ASIN thuộc một ngách ĐANG theo dõi (cùng phôi) → chép vào lượt mới nhất của ngách đó.
//   2. Còn lại → gom theo nhãn ngách AI đã gán lúc phân loại → AI chuẩn hoá tên ngách → ngách MỚI (keyword
//      "<ngách> <phôi>", hằng tuần, người phụ trách "Ngách từ lạc đề") kèm sẵn một lượt chứa các ASIN đó; lần quét hằng
//      tuần sau đó lấy đủ số liệu.
// Lúc ghi, mỗi ASIN được AI chấm chủ đề lại theo keyword đích (bộ luật hiện tại) — chấm "lạc" thì không chép.
//
//   1. Lập danh sách (KHÔNG ghi DB, có tốn AI để chọn ngách):
//      npx tsx --conditions=react-server --env-file=.env scripts/niche-offtopic-harvest.ts --plan --out=<file.json>
//        [--min-asins=2] [--min-sales=300]   ngách mới cần ≥ min-asins ASIN HOẶC tổng bán ≥ min-sales/tháng
//        [--limit=N]                         chỉ lấy N ASIN bán chạy nhất (chạy thử)
//   2. Ghi đúng danh sách đã duyệt (sửa / xoá phần tử trong file trước nếu cần):
//      ... scripts/niche-offtopic-harvest.ts --apply --in=<file.json>
//   3. Hoàn tác: ... scripts/niche-offtopic-harvest.ts --undo
import { readFileSync, writeFileSync } from "node:fs";
import postgres from "postgres";
import { summarizeRun } from "../lib/niche-research/aggregate";
import { createClient } from "../lib/niche-research/classify";
import { GENERIC_THEMES, reassignToNiches } from "../lib/niche-research/reassign";
import { judgeRelevance, setRelevance } from "../lib/niche-research/relevance";
import type { NicheResearchRow } from "../lib/niche-research/types";
import { runWithConcurrency } from "../lib/run-with-concurrency";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=");
const PLAN = process.argv.includes("--plan");
const APPLY = process.argv.includes("--apply");
const UNDO = process.argv.includes("--undo");
const TEAM = arg("team") ?? "default";
const MIN_ASINS = Number(arg("min-asins") ?? 2);
const MIN_SALES = Number(arg("min-sales") ?? 300);
const LIMIT = Number(arg("limit")) || Infinity;
const OWNER = "offtopic-harvest";
const OWNER_NAME = "Ngách từ lạc đề";

const url = process.env.NICHE_BACKFILL_DB || process.env.DATABASE_URL;
if (!url) throw new Error("Thiếu DATABASE_URL");
const sql = postgres(url, { max: 3, connect_timeout: 15, connection: { statement_timeout: 60_000 } });

interface Orphan {
  asin: string;
  fromRunId: string;
  fromKeyword: string;
  label: string;
  productType: string;
  title: string;
  sales: number;
}

interface PlanAsin {
  asin: string;
  fromRunId: string;
  fromKeyword: string;
  label: string;
  sales: number;
  title: string;
}

export interface HarvestPlan {
  createdAt: string;
  /** ASIN chép vào ngách đang theo dõi. */
  existing: Array<{ keyword: string; runId: string; asins: PlanAsin[] }>;
  /** Ngách mới. */
  newNiches: Array<{ keyword: string; niche: string; productType: string; sales: number; asins: PlanAsin[] }>;
}

const norm = (v: string) => v.toLowerCase().replace(/\s+/g, " ").trim();
/** Hai tên ngách là một (bỏ chữ hoa, dấu câu, "s" số nhiều; viết liền ~ tách rời). */
const themeKey = (v: string) =>
  v.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean).map((w) => (w.length > 3 ? w.replace(/s$/, "") : w)).join("");

/** Chủ đề của keyword theo dõi: bỏ phôi ở cuối ("cat ornament" → "cat", "wife gifts" → "wife"). */
function subjectOf(keyword: string, productType: string): string {
  const k = norm(keyword);
  for (const suffix of [productType, `${productType}s`, productType.replace(/s$/, "")]) {
    if (k.endsWith(` ${suffix}`)) return k.slice(0, -suffix.length - 1).trim();
  }
  return k;
}

/** Nhãn quá chung / dịp / ảnh tuỳ chỉnh — không thành ngách. AI còn lọc thêm ở bước chuẩn hoá. */
const GENERIC_LABELS = new Set([
  ...GENERIC_THEMES, "generic", "funny", "holiday", "holiday mix", "christmas", "xmas", "custom photo", "photo", "custom",
  "personalized", "gift", "gifts", "unknown", "other", "misc", "decor", "decoration", "",
]);

async function loadOrphans(): Promise<{ orphans: Orphan[]; targets: Map<string, Map<string, { keyword: string; runId: string }>> }> {
  // Lượt mới nhất của mỗi keyword (không tính quét Store, lượt chỉ quét trước Amazon)
  // Chỉ đọc JSON của dòng lạc chủ đề mồ côi (nhẹ cho DB production)
  const items = await sql<{ run_id: string; keyword: string; run_pt: string | null; asin: string; niche: string | null; data: NicheResearchRow }[]>`
    WITH latest AS (
      SELECT DISTINCT ON (r.team_id, r.seed_keyword) r.id, r.seed_keyword, w.product_type
      FROM niche_research_runs r LEFT JOIN niche_watch_items w ON w.id = r.watch_item_id
      WHERE r.team_id = ${TEAM} AND r.status = 'completed'
        AND NOT (COALESCE(r.options, '{}'::jsonb) ? 'store') AND NOT (COALESCE(r.options, '{}'::jsonb) ? 'crawlOnly')
      ORDER BY r.team_id, r.seed_keyword, r.finished_at DESC NULLS LAST
    ),
    on_topic AS (
      SELECT DISTINCT i.asin FROM latest l JOIN niche_research_items i ON i.run_id = l.id
      WHERE NOT COALESCE((i.data->>'offTopic')::boolean, FALSE)
    )
    SELECT l.id AS run_id, l.seed_keyword AS keyword, l.product_type AS run_pt, i.asin, i.niche, i.data
    FROM latest l JOIN niche_research_items i ON i.run_id = l.id
    WHERE COALESCE((i.data->>'offTopic')::boolean, FALSE) AND NOT EXISTS (SELECT 1 FROM on_topic o WHERE o.asin = i.asin)
  `;
  const byAsin = new Map<string, Orphan>();
  for (const i of items) {
    const sales = i.data.metrics?.monthlySales ?? 0;
    const title = i.data.metrics?.title || i.data.hit.title || "";
    if (!title) continue;
    const runPt = norm(i.run_pt ?? "");
    const realPt = norm(i.data.classification?.productType ?? "");
    const prev = byAsin.get(i.asin);
    if (prev && prev.sales >= sales) continue;
    byAsin.set(i.asin, {
      asin: i.asin,
      fromRunId: i.run_id,
      fromKeyword: i.keyword,
      label: norm(i.niche ?? i.data.classification?.niche ?? ""),
      // Tạm giữ cả 2, chốt ở dưới khi biết phôi nào đang theo dõi
      productType: `${realPt}|${runPt}`,
      title,
      sales,
    });
  }

  // Ngách đích: keyword đang bật, không bị gộp, đã có lượt xong — theo phôi → chủ đề
  const watched = await sql<{ keyword: string; product_type: string; run_id: string }[]>`
    SELECT w.keyword, w.product_type, w.last_run_id AS run_id FROM niche_watch_items w
    JOIN niche_research_runs r ON r.id = w.last_run_id AND r.status = 'completed'
    WHERE w.team_id = ${TEAM} AND w.active AND w.merged_into IS NULL AND w.product_type IS NOT NULL
  `;
  const targets = new Map<string, Map<string, { keyword: string; runId: string }>>();
  for (const w of watched) {
    const pt = norm(w.product_type);
    if (!targets.has(pt)) targets.set(pt, new Map());
    const subject = subjectOf(w.keyword, pt);
    if (!GENERIC_THEMES.has(subject)) targets.get(pt)!.set(subject, { keyword: w.keyword, runId: w.run_id });
  }

  const orphans: Orphan[] = [];
  for (const o of byAsin.values()) {
    const [realPt, runPt] = o.productType.split("|");
    // Phôi thật của ASIN nếu team đang theo dõi phôi đó; không thì phôi của keyword nguồn ("gifts" nhận mọi loại)
    const pt = realPt && targets.has(realPt) ? realPt : runPt;
    if (!pt) continue;
    orphans.push({ ...o, productType: pt });
  }
  orphans.sort((a, b) => b.sales - a.sales);
  return { orphans: orphans.slice(0, Number.isFinite(LIMIT) ? LIMIT : undefined), targets };
}

const CANON_PROMPT = (productType: string) => `A print-on-demand seller finds best-selling Amazon ${productType} listings that belong to
no niche they track yet. Each line is a niche label an AI gave the listings, how many listings, and sample titles.
For each label give the NICHE the seller should research: a short lowercase subject a shopper would type before
"${productType}" (a hobby, job, animal, food, place, person/relationship, belief, sport, cause…).
- Merge synonyms, plurals and spelling variants into ONE name (cats/cat/black cat → "cat"; monogram/initial → "initial").
- Answer null when the label is not a design subject: generic or mixed decor, plain christmas/winter/santa/snowman,
  "funny"/"adult humor" without a subject, custom photo, product features, colors, materials, years, or a brand,
  licensed character or celebrity (disney, star wars, taylor swift…).
- Keep relationships and occasions that sell their own designs (best friend, coworker, retirement, baby first christmas,
  thank you, memorial) as niches.
Answer ONLY JSON: [{"label":"...","niche":"..." or null}]`;

/** AI chuẩn hoá nhãn ngách → tên ngách mới (null = không thành ngách). */
async function canonicalize(productType: string, groups: Array<{ label: string; asins: Orphan[] }>): Promise<Map<string, string | null>> {
  const client = createClient((m) => console.log(m));
  const result = new Map<string, string | null>();
  const batches: (typeof groups)[] = [];
  for (let i = 0; i < groups.length; i += 60) batches.push(groups.slice(i, i + 60));
  await runWithConcurrency(batches, 3, async (batch) => {
    const content = batch
      .map((g) => `${g.label} | ${g.asins.length} | ${g.asins.slice(0, 3).map((a) => a.title.slice(0, 90)).join(" ;; ")}`)
      .join("\n");
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await client.complete({ messages: [{ role: "system", content: CANON_PROMPT(productType) }, { role: "user", content }], temperature: 0 });
        const start = res.content.indexOf("["), end = res.content.lastIndexOf("]");
        const parsed = JSON.parse(res.content.slice(start, end + 1)) as Array<{ label?: unknown; niche?: unknown }>;
        for (const p of parsed) {
          const label = norm(String(p.label ?? ""));
          if (!batch.some((g) => g.label === label)) continue;
          const niche = p.niche == null ? null : norm(String(p.niche)).replace(/[^a-z0-9 &'-]/g, "").trim();
          result.set(label, niche && !GENERIC_LABELS.has(niche) ? niche : null);
        }
        if (batch.every((g) => result.has(g.label))) break;
      } catch (error) {
        console.log(`Chuẩn hoá tên ngách lỗi: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  });
  return result;
}

async function plan(out: string) {
  const { orphans, targets } = await loadOrphans();
  console.log(`${orphans.length} ASIN lạc chủ đề mồ côi (tổng bán ${orphans.reduce((s, o) => s + o.sales, 0)}/tháng)`);
  const allKeywords = new Set((await sql<{ keyword: string }[]>`SELECT keyword FROM niche_watch_items WHERE team_id = ${TEAM}`).map((r) => norm(r.keyword)));

  const result: HarvestPlan = { createdAt: new Date().toISOString(), existing: [], newNiches: [] };
  const existing = new Map<string, HarvestPlan["existing"][number]>();
  const toPlan = (o: Orphan): PlanAsin => ({ asin: o.asin, fromRunId: o.fromRunId, fromKeyword: o.fromKeyword, label: o.label, sales: o.sales, title: o.title });
  const addExisting = (t: { keyword: string; runId: string }, o: Orphan) => {
    if (!existing.has(t.keyword)) existing.set(t.keyword, { keyword: t.keyword, runId: t.runId, asins: [] });
    existing.get(t.keyword)!.asins.push(toPlan(o));
  };

  const byPt = new Map<string, Orphan[]>();
  for (const o of orphans) byPt.set(o.productType, [...(byPt.get(o.productType) ?? []), o]);

  for (const [pt, list] of [...byPt].sort((a, b) => b[1].length - a[1].length)) {
    const themes = targets.get(pt) ?? new Map();
    console.log(`\n== ${pt}: ${list.length} ASIN, ${themes.size} ngách đang theo dõi`);
    // 1. Ngách đang theo dõi
    let rest = list;
    if (themes.size) {
      const picks = await reassignToNiches(
        [...themes.keys()],
        list.map((o) => ({ key: o.asin, title: o.title, niche: o.label, fromTheme: subjectOf(o.fromKeyword, pt) })),
        { productType: pt, onProgress: () => {} },
      );
      rest = [];
      for (const o of list) {
        const theme = picks.get(o.asin);
        const target = theme ? themes.get(theme) : undefined;
        if (target && norm(target.keyword) !== norm(o.fromKeyword)) addExisting(target, o);
        else rest.push(o);
      }
      console.log(`→ ${list.length - rest.length} ASIN vào ngách đang theo dõi`);
    }
    // 2. Ngách mới theo nhãn
    const groups = new Map<string, Orphan[]>();
    for (const o of rest) if (!GENERIC_LABELS.has(o.label)) groups.set(o.label, [...(groups.get(o.label) ?? []), o]);
    const canon = await canonicalize(pt, [...groups].map(([label, asins]) => ({ label, asins })));
    const merged = new Map<string, Orphan[]>();
    for (const [label, asins] of groups) {
      const niche = canon.get(label);
      if (!niche) continue;
      // Tên chuẩn hoá trùng một ngách đang theo dõi → chép vào ngách đó
      const same = [...themes].find(([subject]) => themeKey(subject) === themeKey(niche));
      if (same) {
        for (const o of asins) if (norm(same[1].keyword) !== norm(o.fromKeyword)) addExisting(same[1], o);
        continue;
      }
      merged.set(niche, [...(merged.get(niche) ?? []), ...asins]);
    }
    let added = 0, skippedSmall = 0, skippedExisting = 0;
    for (const [niche, asins] of merged) {
      const sales = asins.reduce((s, o) => s + o.sales, 0);
      if (asins.length < MIN_ASINS && sales < MIN_SALES) { skippedSmall++; continue; }
      const keyword = `${niche} ${pt}`;
      // Keyword đã có (đang tắt / đã gộp) → không tạo lại
      if (allKeywords.has(keyword)) { skippedExisting++; continue; }
      result.newNiches.push({ keyword, niche, productType: pt, sales, asins: asins.sort((a, b) => b.sales - a.sales).map(toPlan) });
      added++;
    }
    console.log(`→ ${added} ngách mới; bỏ ${skippedSmall} nhãn quá nhỏ, ${skippedExisting} keyword đã có (đang tắt/gộp)`);
  }
  result.existing = [...existing.values()].sort((a, b) => b.asins.length - a.asins.length);
  result.newNiches.sort((a, b) => b.sales - a.sales);
  writeFileSync(out, JSON.stringify(result, null, 1));
  const nExisting = result.existing.reduce((s, e) => s + e.asins.length, 0);
  const nNew = result.newNiches.reduce((s, e) => s + e.asins.length, 0);
  console.log(`\nKẾ HOẠCH → ${out}\n- ${nExisting} ASIN vào ${result.existing.length} ngách đang theo dõi`);
  console.log(`- ${nNew} ASIN thành ${result.newNiches.length} ngách mới. Top 30:`);
  for (const n of result.newNiches.slice(0, 30)) console.log(`  ${n.keyword} — ${n.asins.length} ASIN, bán ${n.sales}/tháng  (${n.asins[0].title.slice(0, 70)})`);
}

async function ensureTables() {
  await sql`CREATE TABLE IF NOT EXISTS niche_offtopic_copied (
    run_id UUID NOT NULL, asin TEXT NOT NULL, source_run_id UUID NOT NULL, copied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (run_id, asin))`;
  await sql`CREATE TABLE IF NOT EXISTS niche_offtopic_copy_runs (
    run_id UUID PRIMARY KEY, asin_count INTEGER, summary JSONB, backed_up_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
  await sql`CREATE TABLE IF NOT EXISTS niche_offtopic_new (
    watch_item_id UUID PRIMARY KEY, run_id UUID, keyword TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
}

async function recompute(runId: string) {
  const rows = await sql<{ data: NicheResearchRow }[]>`SELECT data FROM niche_research_items WHERE run_id = ${runId}`;
  const all = rows.map((r) => r.data);
  await sql`UPDATE niche_research_runs SET asin_count = ${all.filter((r) => !r.offTopic).length},
            summary = ${sql.json(JSON.parse(JSON.stringify(summarizeRun(all))))} WHERE id = ${runId}`;
}

/** Chấm chủ đề lại theo keyword đích; trả các dòng (đã gắn mức mới) không lạc chủ đề. */
async function judged(keyword: string, asins: PlanAsin[]): Promise<Array<{ src: PlanAsin; data: NicheResearchRow }>> {
  const rows = await sql<{ run_id: string; asin: string; data: NicheResearchRow }[]>`
    SELECT i.run_id, i.asin, i.data FROM niche_research_items i
    JOIN jsonb_to_recordset(${sql.json(asins.map((a) => ({ run_id: a.fromRunId, asin: a.asin })))}) AS x(run_id uuid, asin text)
      ON i.run_id = x.run_id AND i.asin = x.asin`;
  const verdicts = await judgeRelevance(keyword, rows.map((r) => ({
    asin: r.asin,
    title: r.data.metrics?.title || r.data.hit.title,
    niche: r.data.classification?.niche,
    sales: r.data.metrics?.monthlySales,
  })));
  const out: Array<{ src: PlanAsin; data: NicheResearchRow }> = [];
  for (const r of rows) {
    const level = verdicts.get(r.asin);
    if (!level || level === "off") continue;
    const { offTopicByUser: _u, ...rest } = r.data;
    void _u;
    const data: NicheResearchRow = { ...rest, harvestedFrom: asins.find((a) => a.asin === r.asin)?.fromKeyword } as NicheResearchRow;
    setRelevance(data, level);
    out.push({ src: asins.find((a) => a.asin === r.asin)!, data });
  }
  return out;
}

async function insertRows(runId: string, rows: Array<{ src: PlanAsin; data: NicheResearchRow }>): Promise<number> {
  let n = 0;
  for (const { src, data } of rows) {
    const res = await sql`INSERT INTO niche_research_items (run_id, asin, niche, business_model, monthly_sales, data)
      SELECT ${runId}, asin, niche, business_model, monthly_sales, ${sql.json(JSON.parse(JSON.stringify(data)))}
      FROM niche_research_items WHERE run_id = ${src.fromRunId} AND asin = ${src.asin}
      ON CONFLICT DO NOTHING RETURNING asin`;
    if (res.length) {
      n++;
      await sql`INSERT INTO niche_offtopic_copied (run_id, asin, source_run_id) VALUES (${runId}, ${src.asin}, ${src.fromRunId}) ON CONFLICT DO NOTHING`;
    }
  }
  return n;
}

async function apply(input: string) {
  const p = JSON.parse(readFileSync(input, "utf8")) as HarvestPlan;
  await ensureTables();
  let copied = 0, rejected = 0;
  await runWithConcurrency(p.existing, 3, async (e) => {
    const ok = await judged(e.keyword, e.asins);
    rejected += e.asins.length - ok.length;
    if (!ok.length) return;
    await sql`INSERT INTO niche_offtopic_copy_runs (run_id, asin_count, summary)
              SELECT id, asin_count, summary FROM niche_research_runs WHERE id = ${e.runId} ON CONFLICT DO NOTHING`;
    const n = await insertRows(e.runId, ok);
    copied += n;
    if (n) await recompute(e.runId);
  });
  console.log(`Ngách đang theo dõi: chép ${copied} ASIN, ${rejected} ASIN AI chấm lạc chủ đề nên bỏ`);

  let created = 0, newAsins = 0, emptyNiches = 0;
  await runWithConcurrency(p.newNiches, 3, async (n) => {
    const ok = await judged(n.keyword, n.asins);
    if (!ok.length) { emptyNiches++; return; }
    const [w] = await sql<{ id: string }[]>`
      INSERT INTO niche_watch_items (team_id, keyword, niche, product_type, frequency, owner_ids, owner_names)
      VALUES (${TEAM}, ${n.keyword}, ${n.niche}, ${n.productType}, 'weekly', ${[OWNER]}, ${[OWNER_NAME]})
      ON CONFLICT (team_id, keyword) DO NOTHING RETURNING id`;
    if (!w) return;
    const options = { productType: n.productType, harvestedFromOffTopic: true, filters: { podOnly: true, minPrice: 0, minRevenue: 5, requireDesign: true } };
    const [run] = await sql<{ id: string }[]>`
      INSERT INTO niche_research_runs (team_id, seed_keyword, options, status, progress, asin_count, created_by, watch_item_id, started_at, finished_at)
      VALUES (${TEAM}, ${n.keyword}, ${sql.json(options)}, 'completed', ${`Gom từ ASIN lạc chủ đề của keyword khác: ${ok.length} ASIN`},
              ${ok.length}, ${OWNER}, ${w.id}, NOW(), NOW())
      RETURNING id`;
    await sql`INSERT INTO niche_offtopic_new (watch_item_id, run_id, keyword) VALUES (${w.id}, ${run.id}, ${n.keyword})`;
    // Đọc kết quả trước rồi mới cộng: "x += await …" chạy song song làm mất số đếm
    const inserted = await insertRows(run.id, ok);
    newAsins += inserted;
    await recompute(run.id);
    // Hiện ngay trên tổng quan (last_run_id); quét thật theo nhịp hằng tuần như ngách khác (không chen đầu hàng đợi)
    await sql`UPDATE niche_watch_items SET last_run_id = ${run.id}, last_run_at = NOW(), last_status = 'completed' WHERE id = ${w.id}`;
    created++;
  });
  console.log(`Ngách mới: tạo ${created} ngách với ${newAsins} ASIN; ${emptyNiches} ngách bỏ vì AI chấm mọi ASIN lạc chủ đề`);
}

async function undo() {
  await ensureTables();
  const fresh = await sql<{ watch_item_id: string; run_id: string | null }[]>`SELECT watch_item_id, run_id FROM niche_offtopic_new`;
  const newRunIds = fresh.map((f) => f.run_id).filter((v): v is string => !!v);
  // Ngách mới: xoá hẳn nếu chưa có lượt quét thật nào; có rồi thì chỉ tắt (giữ lịch sử quét)
  const realRuns = await sql<{ watch_item_id: string }[]>`
    SELECT DISTINCT watch_item_id FROM niche_research_runs
    WHERE watch_item_id = ANY(${fresh.map((f) => f.watch_item_id)}::uuid[]) AND created_by <> ${OWNER}`;
  const keep = new Set(realRuns.map((r) => r.watch_item_id));
  await sql`DELETE FROM niche_research_items WHERE run_id = ANY(${newRunIds}::uuid[])`;
  await sql`UPDATE niche_watch_items SET last_run_id = NULL WHERE last_run_id = ANY(${newRunIds}::uuid[])`;
  await sql`DELETE FROM niche_research_runs WHERE id = ANY(${newRunIds}::uuid[])`;
  const del = await sql`DELETE FROM niche_watch_items WHERE id = ANY(${fresh.map((f) => f.watch_item_id).filter((id) => !keep.has(id))}::uuid[])`;
  await sql`UPDATE niche_watch_items SET active = FALSE WHERE id = ANY(${[...keep]}::uuid[])`;
  await sql`DELETE FROM niche_offtopic_new`;
  const removed = await sql`DELETE FROM niche_research_items i USING niche_offtopic_copied c WHERE i.run_id = c.run_id AND i.asin = c.asin`;
  const runs = await sql`UPDATE niche_research_runs r SET asin_count = b.asin_count, summary = b.summary
                         FROM niche_offtopic_copy_runs b WHERE r.id = b.run_id`;
  await sql`DELETE FROM niche_offtopic_copied`;
  await sql`DELETE FROM niche_offtopic_copy_runs`;
  console.log(`Hoàn tác: xoá ${del.count} ngách mới (tắt ${keep.size} ngách đã quét thật), gỡ ${removed.count} ASIN đã chép, trả số liệu ${runs.count} lượt`);
}

async function main() {
  if ([PLAN, APPLY, UNDO].filter(Boolean).length !== 1) throw new Error("Chọn một: --plan --out=<file> | --apply --in=<file> | --undo");
  if (PLAN) await plan(arg("out") ?? "offtopic-harvest-plan.json");
  if (APPLY) await apply(arg("in") ?? "");
  if (UNDO) await undo();
  await sql.end();
}

main().catch(async (error) => {
  console.error(error);
  await sql.end();
  process.exit(1);
});
