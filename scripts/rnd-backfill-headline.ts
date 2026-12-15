// Viết bù "headline" (tên art mới ≤ 10 chữ, hiện trên card AI R&D) cho các ý tưởng của một lượt đã chạy trước khi AI
// viết trường này (16/12/2026). Một lần gọi AI cho cả lượt, chỉ đọc câu "Đổi" đã có — không chạy lại lượt quét.
//
//   node --conditions=react-server --env-file=.env --import tsx scripts/rnd-backfill-headline.ts [--run=<id>] [--dry]
//
// Mặc định: lượt hoàn thành mới nhất. --dry: chỉ in, không ghi DB.
import { createModelClient, resolveModelConfig } from "../lib/agent-core/model-gateway";
import { getDatabaseClient } from "../lib/db";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const dry = process.argv.includes("--dry");

async function main() {
  const sql = await getDatabaseClient();
  const runId =
    arg("run") ??
    (await sql<{ id: string }[]>`SELECT id FROM rnd_gap_runs WHERE status = 'completed' ORDER BY finished_at DESC LIMIT 1`)[0]?.id;
  if (!runId) throw new Error("Không có lượt nào");

  const rows = await sql<{ niche: string; phoi: string; niche_label: string; phoi_label: string; change: string }[]>`
    SELECT niche, phoi, data->>'nicheLabel' AS niche_label, data->>'phoiLabel' AS phoi_label, data->'ai'->>'change' AS change
    FROM rnd_gap_ideas
    WHERE run_id = ${runId} AND NOT rejected
      AND COALESCE(data->'ai'->>'change', '') <> '' AND COALESCE(data->'ai'->>'headline', '') = ''
    ORDER BY rank
  `;
  console.log(`Lượt ${runId}: ${rows.length} ý tưởng chưa có headline`);
  if (!rows.length) return;

  const list = rows.map((r, i) => ({ i, chu_de: r.niche_label, phoi: r.phoi_label, doi: r.change }));
  const prompt = `Mỗi mục là một ý tưởng sản phẩm POD: chủ đề, phôi, và câu "đổi" mô tả art mới.
  Viết "headline" cho từng mục: tên art mới trong tối đa 10 chữ tiếng Việt, như tên mẫu, cụ thể (motif + phong cách).
  KHÔNG nhắc lại tên chủ đề hay phôi, không mở đầu bằng "Đổi sang", không dấu chấm cuối.
  Trả JSON thuần một dòng: [{"i": 0, "headline": "..."}, ...]
  ${JSON.stringify(list)}`;

  const client = createModelClient(resolveModelConfig("NICHE_RESEARCH", { model: "gemini-3.5-flash-lite", fallbackModel: "gemini-3.1-flash-lite" }));
  const res = await client.complete({ messages: [{ role: "user", content: prompt }], temperature: 0.3 });
  const raw = (res.content ?? "").replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "");
  const parsed = JSON.parse(raw.slice(raw.indexOf("["), raw.lastIndexOf("]") + 1)) as Array<{ i: number; headline: string }>;

  let written = 0;
  for (const p of parsed) {
    const r = rows[p.i];
    const headline = String(p.headline ?? "").trim().replace(/[.。]+$/, "");
    if (!r || !headline) continue;
    console.log(`${r.niche_label} × ${r.phoi_label}: ${headline}`);
    if (dry) continue;
    await sql`
      UPDATE rnd_gap_ideas SET data = jsonb_set(data, '{ai,headline}', to_jsonb(${headline}::text))
      WHERE run_id = ${runId} AND niche = ${r.niche} AND phoi = ${r.phoi} AND data ? 'ai' AND jsonb_typeof(data->'ai') = 'object'
    `;
    written += 1;
  }
  console.log(dry ? "(--dry: không ghi)" : `Đã ghi ${written}/${rows.length}`);
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
