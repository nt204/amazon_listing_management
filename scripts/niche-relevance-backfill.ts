// Chạy lại kiểm tra "ASIN có đúng chủ đề keyword không" cho các lượt nghiên cứu ngách cũ (xem lib/niche-research/relevance.ts).
// Chỉ gắn data.offTopic trên dòng niche_research_items (không xoá dòng), rồi tính lại summary + asin_count của lượt.
// Có sao lưu: dòng bị đổi chép sang niche_relevance_backup, summary/asin_count cũ sang niche_relevance_backup_runs.
// Hoàn tác:  npx tsx scripts/niche-relevance-backfill.ts --undo
//
//   NICHE_BACKFILL_DB=postgres://…  npx tsx --env-file=.env scripts/niche-relevance-backfill.ts [--apply] [--run=<id>] [--limit=N]
//        [--force] [--copy] [--undo]
//   (không --apply = chạy thử, chỉ in thống kê, không ghi gì)
//   --force  kiểm tra lại cả dòng đã có offTopic
//   --split  chỉ lượt mới nhất của các keyword có nhãn ngách bị chấm lệch (cùng nhãn: ASIN giữ, ASIN loại) — chấm lại cả lượt
//            theo nhóm (ngầm --force), mọi loại sản phẩm chứ không riêng ornament
//   --latest lượt mới nhất của MỌI keyword (mọi loại sản phẩm) — chấm lại cả lượt theo prompt hiện tại (ngầm --force)
//   --stale  (đi với --latest) chỉ chấm ASIN chưa được chấm theo RELEVANCE_VERSION hiện tại (chạy bù sau khi bị lỗi AI giữa chừng)
//   --nonempty (đi với --latest) bỏ keyword mà lượt mới nhất có 0 ASIN đúng chủ đề
//   --skip=N bỏ N lượt đầu (chạy tiếp sau khi bị dừng)
//   --concurrency=N số lượt chấm cùng lúc (mặc định 4)
//   --copy   ASIN lạc đề mà ngách riêng của nó có lượt "<ngách> ornament" mà chưa có ASIN đó → chép sang lượt đó
// Không dùng getDatabaseClient (tránh ensureSchema) — nối thẳng vào NICHE_BACKFILL_DB (vd qua ssh tunnel tới DB production).
import postgres from "postgres";
import { runWithConcurrency } from "../lib/run-with-concurrency";
import { summarizeRun } from "../lib/niche-research/aggregate";
import { reassignToNiches } from "../lib/niche-research/reassign";
import { judgeRelevance, RELEVANCE_VERSION } from "../lib/niche-research/relevance";
import type { NicheResearchRow } from "../lib/niche-research/types";

const arg = (name: string) => process.argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`))?.split("=")[1] ?? (process.argv.includes(`--${name}`) ? "1" : undefined);
const APPLY = !!arg("apply");
const FORCE = !!arg("force");
const COPY = !!arg("copy");
const UNDO = !!arg("undo");
const RECOMPUTE = !!arg("recompute");
const ASSIGN = !!arg("assign");
const SPLIT = !!arg("split");
const LATEST = !!arg("latest");
const NONEMPTY = !!arg("nonempty");
const STALE = !!arg("stale");
const RESET_ASSIGN = !!arg("reset-assign");
const ONLY_RUN = arg("run");
const LIMIT = Number(arg("limit")) || Infinity;

const url = process.env.NICHE_BACKFILL_DB || process.env.DATABASE_URL;
if (!url) throw new Error("Thiếu NICHE_BACKFILL_DB");
const sql = postgres(url, {
  max: (Number(arg("concurrency")) || 4) + 2,
  connect_timeout: 15,
  // Chạy trên production giờ làm việc: không truy vấn nào được giữ quá 30 giây
  connection: { statement_timeout: 30_000 },
});

type Item = { asin: string; niche: string | null; data: NicheResearchRow };

async function ensureBackupTables() {
  await sql`CREATE TABLE IF NOT EXISTS niche_relevance_backup (
    run_id UUID NOT NULL, asin TEXT NOT NULL, data_before JSONB NOT NULL, backed_up_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (run_id, asin))`;
  await sql`CREATE TABLE IF NOT EXISTS niche_relevance_backup_runs (
    run_id UUID PRIMARY KEY, asin_count INTEGER, summary JSONB, backed_up_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
  await sql`CREATE TABLE IF NOT EXISTS niche_relevance_copied (
    run_id UUID NOT NULL, asin TEXT NOT NULL, PRIMARY KEY (run_id, asin))`;
  await sql`CREATE TABLE IF NOT EXISTS niche_relevance_assigned (
    run_id UUID NOT NULL, asin TEXT NOT NULL, target_run UUID, target_theme TEXT, assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (run_id, asin))`;
}

async function recompute(runId: string) {
  const rows = await sql<{ data: NicheResearchRow }[]>`SELECT data FROM niche_research_items WHERE run_id = ${runId}`;
  const all = rows.map((r) => r.data);
  const kept = all.filter((r) => !r.offTopic);
  await sql`UPDATE niche_research_runs SET asin_count = ${kept.length}, summary = ${sql.json(JSON.parse(JSON.stringify(summarizeRun(all))))} WHERE id = ${runId}`;
}

async function undo() {
  await ensureBackupTables();
  const items = await sql`UPDATE niche_research_items i SET data = b.data_before FROM niche_relevance_backup b WHERE i.run_id = b.run_id AND i.asin = b.asin`;
  const copied = await sql`DELETE FROM niche_research_items i USING niche_relevance_copied c WHERE i.run_id = c.run_id AND i.asin = c.asin`;
  const runs = await sql`UPDATE niche_research_runs r SET asin_count = b.asin_count, summary = b.summary FROM niche_relevance_backup_runs b WHERE r.id = b.run_id`;
  await sql`DELETE FROM niche_relevance_copied`;
  await sql`DELETE FROM niche_relevance_assigned`;
  console.log(`Hoàn tác: ${items.count} dòng, ${runs.count} lượt, xoá ${copied.count} dòng đã chép.`);
}

/** ASIN lạc đề → AI chọn ngách đúng trong các ngách đang có → chép sang lượt mới nhất của ngách đó. */
async function assign() {
  await ensureBackupTables();
  const latest = await sql<{ id: string; seed_keyword: string }[]>`
    SELECT DISTINCT ON (lower(seed_keyword)) id, seed_keyword FROM niche_research_runs
    WHERE status = 'completed' AND seed_keyword ~* ' ornament$' ORDER BY lower(seed_keyword), created_at DESC`;
  const runOfTheme = new Map(latest.map((r) => [r.seed_keyword.replace(/ ornament$/i, ""), r.id]));
  const themes = [...runOfTheme.keys()];
  const flagged = await sql<{ run_id: string; seed_keyword: string; asin: string; niche: string | null; data: NicheResearchRow }[]>`
    SELECT i.run_id, r.seed_keyword, i.asin, i.niche, i.data FROM niche_research_items i JOIN niche_research_runs r ON r.id = i.run_id
    WHERE (i.data->>'offTopic')::boolean
      AND NOT EXISTS (SELECT 1 FROM niche_relevance_assigned a WHERE a.run_id = i.run_id AND a.asin = i.asin)
    ORDER BY i.run_id`;
  const todo = flagged.slice(0, Number.isFinite(LIMIT) ? LIMIT : undefined);
  console.log(`${themes.length} ngách đích, ${flagged.length} ASIN lạc đề chưa xếp lại; xử lý ${todo.length} ${APPLY ? "(GHI)" : "(chạy thử)"}`);
  let moved = 0, none = 0, already = 0;
  const sample: string[] = [];
  const CHUNK = 400;
  for (let c = 0; c < todo.length; c += CHUNK) {
    const chunk = todo.slice(c, c + CHUNK);
    const picks = await reassignToNiches(
      themes,
      chunk.map((f) => ({
        key: `${f.run_id}|${f.asin}`,
        title: f.data.metrics?.title || f.data.hit.title,
        niche: f.niche,
        fromTheme: f.seed_keyword.replace(/ ornament$/i, ""),
      })),
    );
    const touched = new Set<string>();
    for (const f of chunk) {
      const key = `${f.run_id}|${f.asin}`;
      if (!picks.has(key)) continue; // AI lỗi → lần sau thử lại
      const theme = picks.get(key) ?? null;
      const target = theme ? runOfTheme.get(theme)! : null;
      if (sample.length < 60) sample.push(`${f.seed_keyword.replace(/ ornament$/i, "")} → ${theme ?? "(không có)"}  [${f.niche}] ${(f.data.metrics?.title || f.data.hit.title).slice(0, 60)}`);
      if (!target) none++;
      if (APPLY) {
        if (target) {
          const { offTopic: _x, ...rest } = f.data;
          void _x;
          const copy = { ...rest, offTopic: false, reassignedFrom: f.seed_keyword };
          const res = await sql`INSERT INTO niche_research_items (run_id, asin, niche, business_model, monthly_sales, data)
            SELECT ${target}, asin, niche, business_model, monthly_sales, ${sql.json(JSON.parse(JSON.stringify(copy)))}
            FROM niche_research_items WHERE run_id = ${f.run_id} AND asin = ${f.asin}
            ON CONFLICT DO NOTHING RETURNING asin`;
          if (res.length) {
            moved++;
            touched.add(target);
            await sql`INSERT INTO niche_relevance_copied (run_id, asin) VALUES (${target}, ${f.asin}) ON CONFLICT DO NOTHING`;
          } else already++;
        }
        await sql`INSERT INTO niche_relevance_assigned (run_id, asin, target_run, target_theme) VALUES (${f.run_id}, ${f.asin}, ${target}, ${theme}) ON CONFLICT DO NOTHING`;
      } else if (target) moved++;
    }
    for (const id of touched) await recompute(id);
    console.log(`… ${Math.min(c + CHUNK, todo.length)}/${todo.length}: chuyển ${moved}, đã có sẵn ở ngách đích ${already}, không có ngách hợp ${none}`);
  }
  console.log("\nMẫu:\n" + sample.join("\n"));
}

async function main() {
  if (RESET_ASSIGN) {
    // Gỡ kết quả chuyển ngách cũ để chạy lại --assign bằng prompt mới: xoá dòng đã chép, xoá quyết định, tính lại lượt đích
    await ensureBackupTables();
    const targets = await sql<{ run_id: string }[]>`SELECT DISTINCT run_id FROM niche_relevance_copied`;
    const del = await sql`DELETE FROM niche_research_items i USING niche_relevance_copied c WHERE i.run_id = c.run_id AND i.asin = c.asin`;
    await sql`DELETE FROM niche_relevance_copied`;
    await sql`DELETE FROM niche_relevance_assigned`;
    for (const { run_id } of targets) await recompute(run_id);
    console.log(`Gỡ ${del.count} dòng đã chép, tính lại ${targets.length} lượt.`);
    await sql.end();
    return;
  }
  if (ASSIGN) {
    await assign();
    await sql.end();
    return;
  }
  if (RECOMPUTE) {
    // Sau khi script bị ngắt giữa chừng: tính lại summary/asin_count cho mọi lượt đã bị đụng tới
    const ids = await sql<{ run_id: string }[]>`SELECT run_id FROM niche_relevance_backup_runs`;
    for (const { run_id } of ids) await recompute(run_id);
    console.log(`Đã tính lại ${ids.length} lượt.`);
    await sql.end();
    return;
  }
  if (UNDO) {
    await undo();
    await sql.end();
    return;
  }
  if (APPLY) await ensureBackupTables();
  const runs = LATEST
    ? await sql<{ id: string; seed_keyword: string }[]>`
        SELECT id, seed_keyword FROM (
          SELECT DISTINCT ON (team_id, seed_keyword) id, seed_keyword, asin_count FROM niche_research_runs
          -- Bỏ lượt quét Store (keyword là tên store, không chấm chủ đề) và lượt chỉ quét trước Amazon (chưa có ASIN)
          WHERE status = 'completed' AND NOT (COALESCE(options, '{}'::jsonb) ? 'store')
            AND NOT (COALESCE(options, '{}'::jsonb) ? 'crawlOnly') ${ONLY_RUN ? sql`AND id = ${ONLY_RUN}` : sql``}
          ORDER BY team_id, seed_keyword, finished_at DESC NULLS LAST
        ) latest
        -- --nonempty: bỏ keyword mà lượt mới nhất có 0 ASIN đúng chủ đề (ngách chết, không đáng tốn AI)
        WHERE TRUE ${NONEMPTY ? sql`AND COALESCE(asin_count, 0) > 0` : sql``}
        ${STALE ? sql`AND EXISTS (SELECT 1 FROM niche_research_items i WHERE i.run_id = latest.id
                        AND COALESCE((i.data->>'relevanceVersion')::int, 0) < ${RELEVANCE_VERSION})` : sql``}
        ORDER BY seed_keyword`
    : SPLIT
    ? await sql<{ id: string; seed_keyword: string }[]>`
        WITH latest AS (
          SELECT DISTINCT ON (team_id, seed_keyword) id, seed_keyword FROM niche_research_runs
          WHERE status = 'completed' ORDER BY team_id, seed_keyword, finished_at DESC NULLS LAST
        )
        SELECT l.id, l.seed_keyword FROM latest l
        WHERE EXISTS (
          SELECT 1 FROM niche_research_items i WHERE i.run_id = l.id AND i.niche IS NOT NULL AND i.data ? 'offTopic'
          GROUP BY lower(trim(i.niche)) HAVING count(DISTINCT (i.data->>'offTopic')) > 1
        )
        ${ONLY_RUN ? sql`AND l.id = ${ONLY_RUN}` : sql``}`
    : await sql<{ id: string; seed_keyword: string }[]>`
        SELECT id, seed_keyword FROM niche_research_runs
        WHERE status = 'completed' AND seed_keyword ~* 'ornament$' ${ONLY_RUN ? sql`AND id = ${ONLY_RUN}` : sql``}
        ORDER BY created_at DESC`;
  // --skip=N: bỏ N lượt đầu (đã chấm ở lần chạy trước bị dừng; thứ tự lượt cố định theo team + keyword)
  const SKIP = Number(arg("skip")) || 0;
  if (SKIP) runs.splice(0, SKIP);
  console.log(`${runs.length} lượt ${APPLY ? "(GHI)" : "(chạy thử)"}${SKIP ? ` (bỏ ${SKIP} lượt đầu)` : ""}`);
  let done = 0, judged = 0, off = 0, flaggedRuns = 0;
  const offByNiche = new Map<string, Array<{ asin: string; data: NicheResearchRow }>>();

  await runWithConcurrency(runs, Number(arg("concurrency")) || 4, async (run) => {
    if (done >= LIMIT) return;
    const items = await sql<Item[]>`SELECT asin, niche, data FROM niche_research_items WHERE run_id = ${run.id}`;
    // ASIN người dùng bấm X "Lạc đề" không bao giờ chấm lại
    const todo = items.filter((i) => !i.data.offTopicByUser && (STALE
      ? (i.data.relevanceVersion ?? 0) < RELEVANCE_VERSION
      : FORCE || SPLIT || LATEST || i.data.offTopic === undefined));
    if (!todo.length) return;
    done += 1;
    const verdicts = await judgeRelevance(
      run.seed_keyword,
      todo.map((i) => ({ asin: i.asin, title: i.data.metrics?.title || i.data.hit.title, niche: i.niche, sales: i.data.metrics?.monthlySales })),
    );
    const changes = todo.filter((i) => {
      const level = verdicts.get(i.asin);
      return level && (i.data.relevance !== level || i.data.relevanceVersion !== RELEVANCE_VERSION || i.data.offTopic !== (level === "off"));
    });
    const offHere = todo.filter((i) => verdicts.get(i.asin) === "off");
    judged += todo.length;
    off += offHere.length;
    if (offHere.length * 100 >= items.length * 40) flaggedRuns += 1;
    console.log(`[${done}/${runs.length}] ${run.seed_keyword}: ${offHere.length}/${items.length} lạc đề`);
    for (const i of offHere) {
      const n = i.niche ?? "";
      if (n) offByNiche.set(n, [...(offByNiche.get(n) ?? []), { asin: i.asin, data: i.data }]);
    }
    if (!APPLY || !changes.length) return;
    // Ghi cả lượt bằng vài lệnh (trước: 2 lệnh/ASIN qua ssh tunnel → ~1 lượt/30 giây)
    const backup = changes.map((i) => ({ asin: i.asin, data: JSON.parse(JSON.stringify(i.data)) }));
    const updates = changes.map((i) => ({ asin: i.asin, level: verdicts.get(i.asin)! }));
    await sql.begin(async (tx) => {
      await tx`INSERT INTO niche_relevance_backup_runs (run_id, asin_count, summary)
               SELECT id, asin_count, summary FROM niche_research_runs WHERE id = ${run.id} ON CONFLICT DO NOTHING`;
      await tx`INSERT INTO niche_relevance_backup (run_id, asin, data_before)
               SELECT ${run.id}, x.asin, x.data FROM jsonb_to_recordset(${tx.json(backup)}) AS x(asin text, data jsonb)
               ON CONFLICT DO NOTHING`;
      await tx`UPDATE niche_research_items i
               SET data = i.data || jsonb_build_object('offTopic', x.level = 'off', 'relevance', x.level,
                                                       'relevanceVersion', ${RELEVANCE_VERSION}::int)
               FROM jsonb_to_recordset(${tx.json(updates)}) AS x(asin text, level text)
               WHERE i.run_id = ${run.id} AND i.asin = x.asin`;
    });
    await recompute(run.id);
    });
  console.log(`\nĐã kiểm tra ${judged} ASIN trong ${done} lượt: ${off} lạc đề; ${flaggedRuns} lượt có ≥40% lạc đề.`);

  if (COPY) {
    let copied = 0, noRun = 0;
    const touched = new Set<string>();
    for (const [niche, list] of offByNiche) {
      const target = await sql<{ id: string }[]>`SELECT id FROM niche_research_runs WHERE status = 'completed' AND seed_keyword = ${`${niche} ornament`} ORDER BY created_at DESC LIMIT 1`;
      if (!target[0]) { noRun += list.length; continue; }
      for (const item of list) {
        const { offTopic: _ignore, ...rest } = item.data;
        void _ignore;
        if (!APPLY) { copied += 1; continue; }
        const res = await sql`INSERT INTO niche_research_items (run_id, asin, niche, business_model, monthly_sales, data)
          SELECT ${target[0].id}, asin, niche, business_model, monthly_sales, ${sql.json(JSON.parse(JSON.stringify(rest)))}
          FROM niche_research_items WHERE asin = ${item.asin} AND niche = ${niche} LIMIT 1
          ON CONFLICT DO NOTHING RETURNING asin`;
        if (res.length) {
          copied += 1;
          touched.add(target[0].id);
          await sql`INSERT INTO niche_relevance_copied (run_id, asin) VALUES (${target[0].id}, ${item.asin}) ON CONFLICT DO NOTHING`;
        }
      }
    }
    if (APPLY) for (const id of touched) await recompute(id);
    console.log(`Chép sang ngách đúng: ${copied} ASIN; ${noRun} ASIN chưa có lượt "<ngách> ornament" để chép.`);
  }
  await sql.end();
}

main().catch(async (e) => { console.error(e); await sql.end().catch(() => {}); process.exit(1); });
