// So sánh 3 bộ ngưỡng AI R&D (Bắt sóng rộng / Cân bằng / Khắt khe — lib/rnd/gap-config.ts) trên CÙNG dữ liệu:
// tải ASIN một lần, chạy lần lượt 3 bộ (Xray đã tra được cache dùng lại, bài AI cache theo cặp), xuất JSON + HTML.
// KHÔNG ghi vào rnd_gap_runs (màn AI R&D của team không đổi).
//
//   node --conditions=react-server --env-file=.env --import tsx scripts/rnd-gap-compare.ts \
//     [--no-h10] [--no-ai] [--out=output/rnd-gap-compare]
//
// DB production: đọc niche_research_items 60 ngày + tra H10 → chạy ngoài giờ làm việc (sau 22h VN).
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { getDatabaseClient } from "../lib/db";
import { PRESET_VI, resolveScoutConfig, type ScoutPreset } from "../lib/rnd/gap-config";
import { loadScoutAsins, runGapScout, type AiIdea, type ScoutResult } from "../lib/rnd/gap-scout-run";
import { GAP_KIND_VI } from "../lib/rnd/gap-scout";

const arg = (name: string) => process.argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`))?.split("=")[1] ?? (process.argv.includes(`--${name}`) ? "1" : undefined);
const PRESETS: ScoutPreset[] = ["wide", "balanced", "strict"];
const KINDS = ["transfer", "deepen", "emerging"] as const;

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const median = (v: number[]) => {
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};

function summary(r: ScoutResult) {
  const ideas = r.ideas;
  const count = <T extends string>(f: (g: (typeof ideas)[number]) => T) =>
    ideas.reduce<Record<string, number>>((m, g) => ((m[f(g)] = (m[f(g)] ?? 0) + 1), m), {});
  return {
    preset: r.preset,
    candidates: r.candidates,
    verified: r.verified,
    ideas: ideas.length,
    byKind: count((g) => GAP_KIND_VI[g.kind ?? "transfer"]),
    byConfidence: count((g) => (g.confidence === "proven" ? "Có căn cứ" : "Thử nghiệm")),
    byLabel: count((g) => g.label),
    noXray: ideas.filter((g) => g.verifyApplied == null).length,
    medianEstimate: median(ideas.map((g) => g.estimate ?? 0)),
    niches: new Set(ideas.map((g) => g.niche)).size,
    phoi: new Set(ideas.map((g) => g.phoi)).size,
    rejected: r.rejected.length,
  };
}

const pairKey = (g: { niche: string; phoi: string }) => `${g.niche}|${g.phoi}`;

function renderHtml(results: ScoutResult[], asinCount: number) {
  const sums = results.map(summary);
  const sets = results.map((r) => new Set(r.ideas.map(pairKey)));
  const overlap = (a: number, b: number) => {
    const inter = [...sets[a]].filter((k) => sets[b].has(k)).length;
    return `${inter}/${Math.max(sets[a].size, sets[b].size)}`;
  };
  const row = (label: string, f: (s: ReturnType<typeof summary>) => string) =>
    `<tr><th>${esc(label)}</th>${sums.map((s) => `<td>${esc(f(s))}</td>`).join("")}</tr>`;
  const kv = (m: Record<string, number>) => Object.entries(m).map(([k, v]) => `${k} ${v}`).join(" · ") || "—";
  const inOthers = (i: number, g: { niche: string; phoi: string }) =>
    PRESETS.filter((_, j) => j !== i && sets[j].has(pairKey(g))).map((p) => PRESET_VI[p]).join(", ");
  const card = (r: ScoutResult, i: number) => `
    <section><h2>${esc(PRESET_VI[r.preset])}</h2>
    ${KINDS.map((k) => {
      const list = r.ideas.filter((g) => (g.kind ?? "transfer") === k);
      return `<h3>${esc(GAP_KIND_VI[k])} (${list.length})</h3>${list.map((g) => `
        <div class="idea">
          <div class="t"><b>${esc(g.nicheLabel)}</b> trên <b>${esc(g.phoiLabel)}</b> <span class="n">~${esc(g.estimate ?? "—")}/th${g.verifyApplied == null ? " · chưa Xray" : ""} · ${esc(g.label)} · ${g.confidence === "proven" ? "có căn cứ" : "thử nghiệm"}</span></div>
          ${g.ai?.keep ? `<div><i>Giữ:</i> ${esc(g.ai.keep)}</div>` : ""}
          ${g.ai?.change ? `<div><i>Đổi:</i> ${esc(g.ai.change)}</div>` : ""}
          <div class="o">${inOthers(i, g) ? `Cũng có ở: ${esc(inOthers(i, g))}` : "Chỉ bộ này có"}</div>
        </div>`).join("")}`;
    }).join("")}</section>`;
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>So sánh 3 bộ ngưỡng AI R&D</title>
<style>body{font:14px/1.5 system-ui,sans-serif;margin:24px;color:#1e293b}table{border-collapse:collapse;margin:12px 0 24px}th,td{border:1px solid #e2e8f0;padding:6px 10px;text-align:left;vertical-align:top}
.cols{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}section{min-width:0}.idea{border:1px solid #e2e8f0;border-radius:8px;padding:8px;margin:6px 0}.n{color:#64748b;font-size:12px}.o{color:#64748b;font-size:12px}</style></head>
<body><h1>So sánh 3 bộ ngưỡng AI R&D</h1><p>${asinCount.toLocaleString("en-US")} ASIN, cùng dữ liệu. ${new Date().toISOString().slice(0, 16)}.</p>
<table><tr><th></th>${sums.map((s) => `<th>${esc(PRESET_VI[s.preset])}</th>`).join("")}</tr>
${row("Ý tưởng tìm được", (s) => String(s.candidates))}
${row("Đem kiểm chứng H10", (s) => String(s.verified))}
${row("Gợi ý cuối", (s) => String(s.ideas))}
${row("Theo hướng", (s) => kv(s.byKind))}
${row("Độ tin", (s) => kv(s.byConfidence))}
${row("Nhãn", (s) => kv(s.byLabel))}
${row("Chưa đối chiếu Xray", (s) => String(s.noXray))}
${row("Số dự kiến (trung vị)", (s) => String(s.medianEstimate ?? "—"))}
${row("Số chủ đề / số phôi khác nhau", (s) => `${s.niches} / ${s.phoi}`)}
${row("Bị loại", (s) => String(s.rejected))}
</table>
<p>Trùng gợi ý: Rộng–Cân bằng ${overlap(0, 1)} · Cân bằng–Khắt khe ${overlap(1, 2)} · Rộng–Khắt khe ${overlap(0, 2)}</p>
<div class="cols">${results.map(card).join("")}</div></body></html>`;
}

async function main() {
  const out = arg("out") ?? "output/rnd-gap-compare";
  mkdirSync(out, { recursive: true });
  const sql = await getDatabaseClient();
  const days = Math.max(...PRESETS.map((p) => resolveScoutConfig(p).days));
  const asins = await loadScoutAsins(sql, days);
  console.log(`${asins.length} ASIN (${days} ngày) — dùng chung cho 3 bộ ngưỡng`);
  const aiCache = new Map<string, AiIdea | null>();
  const results: ScoutResult[] = [];
  for (const preset of PRESETS) {
    const started = Date.now();
    const r = await runGapScout({
      preset,
      asins,
      aiCache,
      useH10: !arg("no-h10"),
      useAi: !arg("no-ai"),
      log: (line) => console.log(`[${preset}] ${line}`),
    });
    results.push(r);
    writeFileSync(join(out, `${preset}.json`), JSON.stringify(r, null, 2));
    console.log(`[${preset}] xong ${Math.round((Date.now() - started) / 1000)}s: ${JSON.stringify(summary(r))}`);
  }
  writeFileSync(join(out, "summary.json"), JSON.stringify(results.map(summary), null, 2));
  writeFileSync(join(out, "compare.html"), renderHtml(results, asins.length));
  console.log(`Xong: ${join(out, "compare.html")}`);
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
