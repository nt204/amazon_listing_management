// Tìm cặp trống phôi × design (lib/rnd/gap-scout*.ts) rồi xuất trang HTML + JSON để team xem.
//
//   node --conditions=react-server --env-file=.env --import tsx scripts/rnd-gap-scout.ts \
//     [--days=60] [--verify=50] [--top=20] [--xray-budget=250] [--no-h10] [--no-ai] [--out=output/rnd-gap-scout]
//     [--from=<file.json>]   (chỉ dựng lại trang HTML từ kết quả đã có)
//
// --no-h10: không gọi Magnet / Xray mới (chỉ dùng số đã lưu). Xray mới tối đa --xray-budget ASIN.
// DB production: đọc toàn bộ niche_research_items 60 ngày → chỉ chạy ngoài giờ làm việc (sau 22h VN), AGENTS.md.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { runGapScout, type ScoutResult } from "../lib/rnd/gap-scout-run";

const arg = (name: string) => process.argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`))?.split("=")[1] ?? (process.argv.includes(`--${name}`) ? "1" : undefined);
const numArg = (name: string, fallback: number) => (arg(name) ? Number(arg(name)) : fallback);

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const fmt = (n: number) => Math.round(n).toLocaleString("en-US");
const thumb = (url: string) => url.replace(/\._[^/]*_\.(jpg|png)$/i, "._AC_UL200_.$1");

/** Ảnh nhúng thẳng vào trang (data: URI) — trang chia sẻ không tải được ảnh từ máy chủ ngoài. */
async function embedImages(result: ScoutResult): Promise<Map<string, string>> {
  const urls = new Set<string>();
  for (const g of result.ideas) for (const a of [...g.nicheTop.slice(0, 4), ...g.phoiTop.slice(0, 1)]) if (a.image) urls.add(thumb(a.image));
  const out = new Map<string, string>();
  for (const url of urls) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) continue;
      const type = res.headers.get("content-type")?.split(";")[0] || "image/jpeg";
      out.set(url, `data:${type};base64,${Buffer.from(await res.arrayBuffer()).toString("base64")}`);
    } catch {
      // ảnh lỗi thì để ô trống
    }
  }
  return out;
}

function renderHtml(result: ScoutResult, images: Map<string, string>): string {
  const src = (url: string) => images.get(thumb(url)) ?? thumb(url);
  const labelClass = (l: string) => (l === "Làm ngay" ? "now" : l === "Chuẩn bị mùa" ? "prep" : "watch");
  const tile = (a: ScoutResult["ideas"][number]["nicheTop"][number], note: string, cls = "") =>
    `<a class="${cls}" href="https://www.amazon.com/dp/${esc(a.asin)}" title="${esc(a.title)}"><img src="${esc(src(a.image))}" alt=""><span>${esc(note)}</span></a>`;
  const card = (g: ScoutResult["ideas"][number], i: number) => `
  <article>
    <div class="head">
      <span class="n">${i + 1}</span>
      <h2>${esc(g.nicheLabel)}<small>→ ${esc(g.phoiLabel)}</small></h2>
      <span class="tag ${labelClass(g.label)}">${esc(g.label)}</span>
    </div>
    <p class="when">${esc(g.timing)}</p>
    <div class="grid">
      <dl>
        ${g.ai ? `<dt>Phôi</dt><dd>${esc(g.ai.phoi)}</dd><dt>Art</dt><dd>${esc(g.ai.art)}</dd>` : ""}
        <dt>Vì sao</dt><dd>${esc(g.why)}</dd>
        ${g.ai ? `<dt>Rủi ro</dt><dd>${esc(g.ai.risk)}</dd>` : ""}
      </dl>
      <div class="imgs">
        ${g.nicheTop.slice(0, 4).map((a) => tile(a, `${fmt(a.sales)}/th`)).join("")}
        ${g.phoiTop.slice(0, 1).map((a) => tile(a, "phôi đích", "phoi")).join("")}
      </div>
    </div>
  </article>`;
  const date = new Date(result.generatedAt).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });
  const counts = ["Làm ngay", "Chuẩn bị mùa", "Theo dõi"].map((l) => [l, result.ideas.filter((g) => g.label === l).length] as const);
  return `<!DOCTYPE html>
<html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Gợi ý phôi × design</title>
<meta name="claude:search" content="Danh sách gợi ý sản phẩm POD mới bằng cách ghép phôi bán tốt với design (ngách) bán tốt từ dữ liệu nghiên cứu ngách và New Release, có số Helium 10 làm căn cứ. Mỗi gợi ý có ảnh mẫu, mô tả phôi, art, lý do và thời điểm nên làm. Giống một bảng ý tưởng R&D sản phẩm.">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;600&family=Sofia+Sans+Condensed:wght@800&display=swap" rel="stylesheet">
<style>
:root{color-scheme:light dark;--bg:light-dark(#fff,#120d0b);--ink:light-dark(#111,#f3eeea);--mute:light-dark(#5f6670,#a89f98);--line:light-dark(#e6e6e6,#2c2421);--acc:#ff4a1c;--card:light-dark(#fff,#1a1412)}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 "Instrument Sans",system-ui,sans-serif;overflow-x:clip}
header.top{background:var(--acc);color:#fff;padding:40px 20px 34px}
.wrap{max-width:1120px;margin:0 auto;padding:0 20px}
h1{font:800 clamp(34px,6vw,52px)/1.05 "Sofia Sans Condensed",sans-serif;margin:0 0 12px}
.top p{margin:0;max-width:68ch;font-size:16px}
.stats{display:flex;flex-wrap:wrap;gap:10px 28px;margin-top:22px}
.stats b{display:block;font:800 30px/1 "Sofia Sans Condensed",sans-serif}
.stats span{font-size:14px}
main{padding:28px 0 64px}
.legend{color:var(--mute);font-size:14px;margin:0 0 20px}
article{border-top:1px solid var(--line);padding:22px 0}
.head{display:flex;align-items:baseline;gap:14px;flex-wrap:wrap}
.n{font:800 24px/1 "Sofia Sans Condensed",sans-serif;color:var(--acc);min-width:28px}
h2{margin:0;flex:1;font-size:21px;line-height:1.2}
h2 small{display:block;font-size:16px;font-weight:400;color:var(--mute)}
.tag{font-size:13px;padding:3px 10px;border-radius:999px;border:1px solid var(--line);white-space:nowrap}
.tag.now{background:var(--acc);border-color:var(--acc);color:#fff}
.tag.prep{border-color:var(--acc);color:var(--acc)}
.when{margin:6px 0 14px 42px;color:var(--mute);font-size:15px}
.grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,360px);gap:22px;margin-left:42px}
dl{margin:0;display:grid;grid-template-columns:64px minmax(0,1fr);gap:8px 12px}
dt{color:var(--mute);font-size:14px;padding-top:2px}dd{margin:0}
.imgs{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px;align-content:start}
.imgs a{text-decoration:none;color:var(--mute);font-size:12px;text-align:center}
.imgs img{display:block;width:100%;aspect-ratio:1;object-fit:contain;background:#fff;border:1px solid var(--line);border-radius:6px}
.imgs a.phoi img{border:2px dashed var(--acc)}
details{margin-top:24px;color:var(--mute)}
@media(max-width:760px){.grid{grid-template-columns:minmax(0,1fr);margin-left:0}.when{margin-left:0}}
</style></head>
<body>
<header class="top"><div class="wrap">
  <h1>${result.ideas.length} cặp phôi × design còn trống trên thị trường</h1>
  <p>Design (ngách) đang bán tốt ở phôi khác nhưng trên phôi đích còn ≤ 2 ASIN. Lọc từ ${fmt(result.asinCount)} ASIN POD có sales trong dữ liệu nghiên cứu ngách và New Release, ${result.verified} cặp đầu được kiểm chứng bằng Helium 10 (Magnet search volume, Xray sales riêng ASIN). Ngày ${esc(date)}.</p>
  <div class="stats">${counts.map(([l, n]) => `<div><b>${n}</b><span>${esc(l)}</span></div>`).join("")}</div>
</div></header>
<main class="wrap">
  <p class="legend">4 ảnh đầu: mẫu bán chạy của ngách (số bán/tháng). Ảnh viền đứt: mẫu bán chạy của phôi đích. Số trong "Vì sao" lấy từ dữ liệu, AI chỉ viết Phôi / Art / Rủi ro.</p>
  ${result.ideas.map(card).join("")}
  ${result.rejected.length ? `<details><summary>AI loại ${result.rejected.length} cặp không làm được</summary><ul>${result.rejected.map((g) => `<li>${esc(g.nicheLabel)} → ${esc(g.phoiLabel)}: ${esc(g.ai?.rejectReason ?? "")}</li>`).join("")}</ul></details>` : ""}
</main>
</body></html>`;
}

async function main() {
  const from = arg("from");
  const result: ScoutResult = from ? JSON.parse(readFileSync(from, "utf8")) : await runGapScout({
    days: numArg("days", 60),
    verify: numArg("verify", 50),
    top: numArg("top", 20),
    xrayBudget: numArg("xray-budget", 250),
    useH10: !arg("no-h10"),
    useAi: !arg("no-ai"),
  });
  const dir = arg("out") ?? "output/rnd-gap-scout";
  mkdirSync(dir, { recursive: true });
  const stamp = result.generatedAt.slice(0, 10);
  writeFileSync(join(dir, `${stamp}.json`), JSON.stringify(result, null, 2));
  writeFileSync(join(dir, `${stamp}.html`), renderHtml(result, await embedImages(result)));
  console.log(`Xong: ${join(dir, `${stamp}.html`)}`);
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
