// Vòng học của agent R&D theo store: AI đoán mẫu cũ của store → code chấm → sửa bài học → thi lại. Chỉ đọc DB (mặc định DB local).
//   npm run rnd:train -- build  --store=MALFIRST                       lấy đề từ DB, tải ảnh
//   npm run rnd:train -- demand --store=MALFIRST                       AI nghĩ từ khoá cho từng mẫu, code tra lịch sử lượt tìm (dùng cho bản "+nc")
//   npm run rnd:train -- learn  --store=MALFIRST --out=v1              AI xem mẫu win / lỗ của đợt học, viết bài học lessons-v1.md
//   npm run rnd:train -- run    --store=MALFIRST --arm=goc|v1 --split=hoc|kiem|thi [--reps=2]
//   npm run rnd:train -- reflect --store=MALFIRST --from=v1 --out=v2   AI đọc các ca bản gốc đoán sai ở đợt học, sửa bài học
//   npm run rnd:train -- report --store=MALFIRST --split=kiem --arms=goc,v1
// AI chạy bằng Claude Code trên máy (không dùng tài khoản CheapKey của web), thư mục trống, không công cụ, không ghi nhớ.
// Đợt "thi" chỉ được dùng cho tối đa 2 bản (sổ thi-ledger.json); hết lượt phải chờ đợt lên kệ mới.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import postgres from "postgres";
import sharp from "sharp";

import {
  checkEvidence, diffRange, formulaScore, historyBefore, OUTCOME_VI, outcomeAt, parsePredictions, rankAccuracy, SPLITS, topThird,
  type CaseItem, type HistoryRow, type Prediction, type Scored, type Split,
} from "../lib/rnd/store-agent/backtest";
import { normalizeKeyword } from "../lib/ppc/search-volume";
import { runWithConcurrency } from "../lib/run-with-concurrency";

const [command] = process.argv.slice(2);
const opt = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const STORE = (opt("store") ?? "").toUpperCase();
const DIR = join(process.cwd(), "output", "rnd-store", STORE, "train");
const IMG = join(DIR, "img");
const MODEL = opt("model") ?? "claude-opus-5-6";
const MAX_FINAL_ARMS = 2;
const pct = (v: number | null) => (v == null ? "—" : `${Math.round(v * 100)}%`);
const loadItems = () => JSON.parse(readFileSync(join(DIR, "items.json"), "utf8")) as CaseItem[];

// ---------- Ra đề ----------
async function build() {
  const url = process.env.RND_DB_URL ?? process.env.DATABASE_URL ?? "";
  const sql = postgres(url, { max: 2, connect_timeout: 20 });
  try {
    await sql`SET statement_timeout = 30000`;
    const [store] = await sql<{ id: string }[]>`SELECT id FROM stores WHERE upper(name) = ${STORE}`;
    if (!store) throw new Error(`Không có store "${STORE}".`);
    const master = await sql<{ sku: string; niche: string; phoi: string; listing: string; image: string | null }[]>`
      SELECT sku, max(lower(trim(niche))) AS niche, max(lower(trim(product_type))) AS phoi, max(left(thang_listing, 7)) AS listing,
             max(NULLIF(mockup_url, '')) AS image
      FROM accounting_sku_master WHERE store_id = ${store.id} AND deleted_at IS NULL AND niche <> '' AND product_type <> '' AND thang_listing <> ''
      GROUP BY sku ORDER BY 4, 1`;
    // Bảng 2025 có 2 dòng mỗi SKU (variant) nên chỉ lấy 'monthly'
    const sales = await sql<{ sku: string; month: string; q: number; profit: number; basecost: number }[]>`
      SELECT sku, left(period, 7) AS month, sum(quantity)::float8 AS q, sum(profit)::float8 AS profit, sum(basecost)::float8 AS basecost
      FROM accounting_kpi_sku_history WHERE store_id = ${store.id} AND variant = 'monthly' AND period LIKE '2025-%' GROUP BY 1, 2
      UNION ALL
      SELECT sku, year || '-' || lpad(month::text, 2, '0'), sum(quantity)::float8, sum(profit)::float8, sum(basecost)::float8
      FROM accounting_sku_monthly WHERE store_id = ${store.id} AND year >= 2026 GROUP BY sku, year, month`;
    const by = new Map<string, CaseItem["sales"]>();
    for (const s of sales) by.set(s.sku, { ...by.get(s.sku), [s.month]: { q: s.q, profit: s.profit, basecost: s.basecost } });
    const items: CaseItem[] = master.map((m, i) => ({ id: `S${String(i + 1).padStart(3, "0")}`, ...m, sales: by.get(m.sku) ?? {} }));
    mkdirSync(IMG, { recursive: true });
    writeFileSync(join(DIR, "items.json"), JSON.stringify(items));
    let failed = 0;
    await runWithConcurrency(items.filter((i) => i.image && !existsSync(join(IMG, `${i.id}.jpg`))), 8, async (i) => {
      try {
        const headers: Record<string, string> = /(^|\.)trello\.com$/.test(new URL(i.image!).hostname)
          ? { Authorization: `OAuth oauth_consumer_key="${process.env.TRELLO_API_KEY}", oauth_token="${process.env.TRELLO_TOKEN}"` } : {};
        const res = await fetch(i.image!, { signal: AbortSignal.timeout(20_000), headers });
        if (!res.ok) throw new Error(String(res.status));
        await sharp(Buffer.from(await res.arrayBuffer())).resize(292, 292, { fit: "contain", background: "#fff" }).flatten({ background: "#fff" }).jpeg({ quality: 80 })
          .toFile(join(IMG, `${i.id}.jpg`));
      } catch { failed += 1; }
    });
    console.log(`${items.length} mẫu, ${failed} mẫu thiếu ảnh`);
    for (const [name, split] of Object.entries(SPLITS)) {
      const rows = items.filter((i) => split.cohorts.includes(i.listing)).map((i) => ({ i, win: outcomeAt(i, split.asOf).outcome === "win" }));
      console.log(`${name}: ${rows.length} mẫu, ${rows.filter((r) => r.win).length} win (kết quả tới ${split.asOf}) — ${split.cohorts.map((c) => `${c}: ${rows.filter((r) => r.i.listing === c && r.win).length}/${rows.filter((r) => r.i.listing === c).length}`).join(", ")}`);
    }
  } finally {
    await sql.end({ timeout: 2 });
  }
}

/** Ghép ảnh thành các tấm 5 × 4, dưới mỗi ảnh ghi mã mẫu (và kết quả nếu là tấm để học). */
async function sheets(items: CaseItem[], label: (i: CaseItem) => string): Promise<string[]> {
  const W = 300; const H = 330; const out: string[] = [];
  for (let at = 0; at < items.length; at += 20) {
    const part = items.slice(at, at + 20);
    const cells = part.flatMap((i, n) => {
      const left = (n % 5) * W; const top = Math.floor(n / 5) * H;
      const text = label(i).replace(/&/g, "&amp;").replace(/</g, "&lt;");
      const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="30"><text x="6" y="21" font-size="17" font-weight="bold" font-family="Arial">${text}</text></svg>`);
      const file = join(IMG, `${i.id}.jpg`);
      return [...(existsSync(file) ? [{ input: file, left: left + 4, top: top + 2 }] : []), { input: svg, left, top: top + 298 }];
    });
    const buffer = await sharp({ create: { width: W * 5, height: Math.ceil(part.length / 5) * H, channels: 3, background: "#fff" } }).composite(cells).jpeg({ quality: 78 }).toBuffer();
    out.push(buffer.toString("base64"));
  }
  return out;
}

// ---------- Gọi AI ----------
interface Reply { text: string; tokens: number }
function ask(system: string, text: string, images: string[]): Promise<Reply> {
  const cwd = mkdtempSync(join(tmpdir(), "rnd-train-"));
  // Bỏ mọi khoá API trong .env để không trừ nhầm tài khoản AI của web
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ANTHROPIC|CLAUDE|OPENAI|GEMINI|GOOGLE|LARK|DATABASE|TRELLO)/.test(k)));
  env.PATH = `${homedir()}/.local/nodejs24/bin:${process.env.PATH}`;
  const child = spawn("claude", ["-p", "--model", MODEL, "--tools", "", "--setting-sources", "", "--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence",
    "--system-prompt", system, "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"], { cwd, env: env as NodeJS.ProcessEnv });
  const content = [...images.map((data) => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data } })), { type: "text", text }];
  child.stdin.end(`${JSON.stringify({ type: "user", message: { role: "user", content } })}\n`);
  return new Promise<Reply>((resolve, reject) => {
    let out = ""; let err = "";
    const timer = setTimeout(() => child.kill(), 15 * 60_000);
    child.stdout.on("data", (d) => { out += d; }); child.stderr.on("data", (d) => { err += d; });
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer); rmSync(cwd, { recursive: true, force: true });
      const line = out.split("\n").filter((l) => l.includes('"type":"result"')).at(-1);
      const result = line ? JSON.parse(line) as { result?: string; is_error?: boolean; usage?: Record<string, number> } : null;
      if (!result || result.is_error || !result.result) return reject(new Error(`Claude lỗi (mã ${code}): ${(result?.result ?? err).slice(0, 300)}`));
      const u = result.usage ?? {};
      resolve({ text: result.result, tokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.output_tokens ?? 0) });
    });
  });
}

const historyTable = (history: HistoryRow[]) => ["mã | ngách | phôi | lên kệ | kết quả | bán | lãi $",
  ...history.map((h) => `${h.id} | ${h.niche} | ${h.phoi} | ${h.listing} | ${h.outcome} | ${h.q} | ${Math.round(h.profit)}`)].join("\n");

const FORMAT = `Chỉ trả một mảng JSON, đủ mọi mẫu trong đợt, mỗi mẫu một phần tử:
[{"id":"S123","vi_sao_mua":"…","suy_luan":"…","nguoc_lai":"…","minh_chung":[{"id":"S045","ket_qua":"win"}],"p":35}]
- vi_sao_mua: ai mua, vì sao mua đúng món này. Một câu.
- suy_luan: từ minh chứng dẫn tới kết luận. Một câu.
- nguoc_lai: bằng chứng hoặc lý do khiến kết luận có thể sai. Một câu ngắn.
- minh_chung: 1–4 mẫu cũ của store làm căn cứ, ket_qua chép đúng cột "kết quả" trong bảng (win, co_lai, lo, khong_ban, moi). Không có mẫu nào liên quan thì để [].
- p: 0–100, khả năng mẫu này đạt WIN. Dùng cả thang điểm, hạn chế cho nhiều mẫu cùng một điểm, vì điểm dùng để xếp hạng trong đợt.`;
const TASK = `Bạn là R&D của một store Amazon bán quà tặng in sẵn (print on demand) tại Mỹ. Store sắp lên kệ một đợt mẫu mới. Với từng mẫu, đoán khả năng đạt WIN: bán trên 30 cái, lãi trên $50 và lãi trên 50% giá vốn, cộng dồn trong khoảng 4–8 tháng đầu.
Bạn chỉ biết: ảnh, ngách, phôi, tháng lên kệ, và bảng kết quả các mẫu cũ của chính store tính tới ngay trước tháng này.`;
/** Bản gốc = cách nghĩ của skill rnd-store hiện tại, chưa có bài học. */
const BASE = `${TASK}
Câu hỏi chính: vì sao người trong ngách này muốn đúng món này, chứ không phải món khác in cùng hình?

${FORMAT}`;
const SENIOR = (lessons: string) => `${TASK}

Nghĩ như một R&D lâu năm, đi đúng mạch này cho từng mẫu:
1. Nhìn ảnh: thật sự đang bán gì, nói với ai, dịp nào. Nhãn ngách có thể sai hoặc quá rộng, tin ảnh hơn nhãn.
2. Khách mua vì lý do gì, và lý do đó cần đúng món này không.
3. Tìm mẫu cũ giống nhất về LÝ DO MUA, không chỉ trùng tên ngách hay phôi. Mẫu cũ còn mới hoặc chưa qua mùa bán thì chưa kết luận được gì.
4. Tìm bằng chứng ngược lại. Hai phía mâu thuẫn thì nói phía nào nặng hơn và vì sao.
5. Chốt p theo sức nặng của minh chứng: nhiều mẫu cũ cùng chiều thì mạnh tay, ít hoặc mâu thuẫn thì kéo về tỷ lệ win chung của store.

Bài học của store dưới đây là kinh nghiệm, không phải luật cứng. Mỗi bài có điều kiện áp dụng và ngoại lệ; mẫu rơi vào ngoại lệ, hoặc bảng kết quả mới hơn nói khác, thì tin minh chứng và nói rõ trong suy_luan.
<bai_hoc>
${lessons}
</bai_hoc>

${FORMAT}`;

// ---------- Học ----------
const LESSON_FORMAT = `### <Bài học trong một câu>
- Vì sao: …
- Dùng khi: …
- Ngoại lệ: …
- Minh chứng: S012 win, S034 lo, … (ít nhất 2 phía nếu có; chép đúng mã và kết quả trong bảng)
- Độ chắc: chắc | khá | giả thuyết`;

async function learn() {
  const out = opt("out") ?? "v1";
  const items = loadItems();
  const { cohorts, asOf } = SPLITS.hoc;
  const rows = items.filter((i) => cohorts.includes(i.listing));
  const known = rows.map((i) => ({ id: i.id, niche: i.niche, phoi: i.phoi, listing: i.listing, ...outcomeAt(i, asOf) }));
  const by = new Map(known.map((k) => [k.id, k]));
  const system = `Bạn là trưởng nhóm R&D lâu năm của một store Amazon bán quà tặng in sẵn tại Mỹ. Việc của bạn: xem lại các mẫu store đã làm, tìm vì sao mẫu này win mà mẫu kia lỗ, và viết thành bài học để người mới chọn mẫu tốt hơn ở các đợt sau.

Cách làm:
- So theo cặp: cùng phôi khác ngách, cùng ngách khác phôi, cùng cả hai mà khác hình hoặc lời. Khác biệt nào giải thích được kết quả?
- Tách lý do thật khỏi trùng hợp: mẫu lỗ vì ý sai, vì lên kệ lệch mùa, hay vì chưa đủ thời gian? Bảng tính tới hết ${asOf}.
- Bài học phải áp dụng được cho ngách CHƯA TỪNG LÀM: nói về lý do mua, người nhận, dịp, kiểu hình và lời, độ hợp giữa phôi và người mua. Không chỉ liệt kê "ngách X win".
- Một nhóm nhiều mẫu cùng dòng (ví dụ nhiều số năm cưới) chỉ tính là một bằng chứng.
- Không chắc thì ghi là giả thuyết.

Viết 6–10 bài bằng tiếng Việt, câu ngắn, theo đúng mẫu:
${LESSON_FORMAT}
Chỉ trả các bài học, không mở đầu, không kết luận.`;
  const images = await sheets(rows, (i) => `${i.id} · ${by.get(i.id)!.outcome} · ${by.get(i.id)!.q} cái`);
  const reply = await ask(system, `Bảng kết quả:\n${historyTable(known)}`, images);
  // Minh chứng trong bài học cũng bị kiểm
  const wrong = [...reply.text.matchAll(/(S\d{3})\s+(win|co_lai|lo|khong_ban|moi)\b/g)].filter(([, id, o]) => by.get(id)?.outcome !== o).map((m) => m[0]);
  const cited = [...reply.text.matchAll(/(S\d{3})\s+(win|co_lai|lo|khong_ban|moi)\b/g)].length;
  writeFileSync(join(DIR, `lessons-${out}.md`), `${reply.text.trim()}\n`);
  console.log(`${rows.length} mẫu → lessons-${out}.md · ${cited} minh chứng, sai ${wrong.length}${wrong.length ? `: ${wrong.join(", ")}` : ""} · ${reply.tokens} token`);
}

/** Sửa bài học từ lỗi đoán: chỉ dùng đợt học, đáp án bài kiểm và bài thi không bao giờ vào đây. */
async function reflect() {
  const from = opt("from") ?? "v1"; const out = opt("out") ?? "v2";
  const items = loadItems(); const { asOf } = SPLITS.hoc; const cohorts = cohortsOf("hoc"); const last = cohorts[cohorts.length - 1];
  const runs = cohorts.map((c) => JSON.parse(readFileSync(runFile("goc", c, 0), "utf8")) as Run);
  const by = new Map(items.filter((i) => i.listing <= last).map((i) => [i.id, { ...i, ...outcomeAt(i, asOf) }]));
  const cases = runs.map((r) => {
    const rows = [...r.predictions].sort((a, b) => b.p - a.p).map((p, rank) => {
      const i = by.get(p.id)!;
      return `${p.id} | ${i.niche} | ${i.phoi} | AI xếp ${rank + 1}/${r.predictions.length} (p ${p.p}) | THẬT: ${i.outcome}, ${i.q} cái, $${Math.round(i.profit)} | lý do AI: ${p.vi_sao_mua} ${p.suy_luan} Ngược lại: ${p.nguoc_lai}`;
    });
    return `## Đợt ${r.cohort}\n${rows.join("\n")}`;
  });
  const system = `Bạn là trưởng nhóm R&D lâu năm của một store Amazon bán quà tặng in sẵn tại Mỹ. Một R&D trẻ đã đoán mẫu nào sẽ win ở các đợt trước, mỗi đợt chỉ biết những gì store biết lúc đó. Giờ đã có kết quả thật (tính tới ${asOf}). Bạn sửa bộ bài học để lần sau người đó XẾP HẠNG đúng hơn trong một đợt.

Cách làm:
1. Tìm các ca sai nặng: xếp cao mà lỗ hoặc không bán, xếp thấp mà win, nhất là win lớn. Nhóm chúng theo LỖI SUY LUẬN chung (ví dụ quá tin vào tỷ lệ win cũ của phôi, coi mẫu còn mới là mẫu thua, bỏ qua dịp mua…), không nhóm theo tên ngách.
2. Với mỗi lỗi: dấu hiệu nào có sẵn lúc đó đáng lẽ phải được cân nặng hơn? Dấu hiệu nào đã được cân quá nặng?
3. Giữ bài cũ nào giải thích được các ca này, sửa bài nào nói sai, bỏ bài nào không giúp xếp hạng. Bài chỉ đúng khi nhìn lại, không dùng được lúc chọn mẫu, thì bỏ.
4. Bài học phải dùng được cho ngách chưa từng làm và nói rõ đẩy điểm lên hay xuống, mạnh hay nhẹ. Nhiều mẫu cùng một dòng chỉ là một bằng chứng.

Viết 5–8 bài bằng tiếng Việt, câu ngắn, bài quan trọng nhất đứng đầu, theo đúng mẫu:
${LESSON_FORMAT}
Chỉ trả các bài học, không mở đầu, không kết luận.`;
  const images = await sheets(runs.flatMap((r) => r.predictions.map((p) => by.get(p.id)!)), (i) => `${i.id} · ${by.get(i.id)!.outcome} · ${by.get(i.id)!.q} cái`);
  const reply = await ask(system, `Bài học hiện tại:\n${readFileSync(join(DIR, `lessons-${from}.md`), "utf8")}\n\nMọi mẫu tới ${last}, kết quả tới ${asOf}:\n${historyTable([...by.values()])}\n\nCác lần đoán và kết quả thật:\n${cases.join("\n\n")}`, images);
  const cited = [...reply.text.matchAll(/(S\d{3})\s+(win|co_lai|lo|khong_ban|moi)\b/g)];
  const wrong = cited.filter(([, id, o]) => by.get(id)?.outcome !== o).map((m) => m[0]);
  writeFileSync(join(DIR, `lessons-${out}.md`), `${reply.text.trim()}\n`);
  console.log(`lessons-${out}.md · ${cited.length} minh chứng, sai ${wrong.length}${wrong.length ? `: ${wrong.join(", ")}` : ""} · ${reply.tokens} token`);
}

// ---------- Nhu cầu ----------
type Demand = Record<string, Array<{ keyword: string; months: Record<string, number> }>>;
const DEMAND_FILE = join(DIR, "demand.json");

/** AI nhìn mẫu, nghĩ khách sẽ gõ từ khoá gì (không biết kết quả); code tra lịch sử lượt tìm SellerSprite của đúng các từ đó. */
async function demand() {
  const items = loadItems().filter((i) => i.listing >= "2025-10" && i.listing <= "2026-07");
  const system = `Bạn là R&D quà tặng in sẵn trên Amazon Mỹ. Với mỗi mẫu trong ảnh, viết 8 cụm tiếng Anh khách thật sự gõ trên Amazon khi muốn mua món như vậy, từ rộng tới sát: theo người nhận hoặc dịp ("mother of the bride gifts"), theo mốc trên hình ("8th anniversary gifts for her", "bronze anniversary gifts"), và theo món ("mother of the bride ring dish"). Tin ảnh hơn nhãn ngách. Viết thường, không dấu câu, mỗi cụm 2–6 từ.
Chỉ trả một mảng JSON đủ mọi mẫu: [{"id":"S123","kw":["…"]}]`;
  const chunks = Array.from({ length: Math.ceil(items.length / 40) }, (_, n) => items.slice(n * 40, n * 40 + 40));
  const phrases = new Map<string, string[]>();
  await runWithConcurrency(chunks, 4, async (chunk) => {
    const reply = await ask(system, chunk.map((i) => `${i.id} | ${i.niche} | ${i.phoi}`).join("\n"), await sheets(chunk, (i) => i.id));
    const rows = JSON.parse(reply.text.slice(reply.text.indexOf("["), reply.text.lastIndexOf("]") + 1)) as Array<{ id: string; kw: string[] }>;
    for (const r of rows) phrases.set(r.id, [...new Set(r.kw.map((k) => normalizeKeyword(k)))]);
  });
  const missing = items.filter((i) => !phrases.has(i.id));
  if (missing.length) throw new Error(`AI bỏ sót ${missing.length} mẫu: ${missing.map((i) => i.id).join(", ")}`);
  const sql = postgres(process.env.RND_DB_URL ?? process.env.DATABASE_URL ?? "", { max: 1, connect_timeout: 20 });
  try {
    await sql`SET statement_timeout = 30000`;
    const rows = await sql<{ k: string; month: string; v: number }[]>`
      SELECT keyword_norm AS k, to_char(month, 'YYYY-MM') AS month, search_volume::float8 AS v FROM keyword_volume_monthly
      WHERE marketplace = 'US' AND source = 'sellersprite' AND keyword_norm = ANY(${[...new Set([...phrases.values()].flat())]})`;
    const by = new Map<string, Record<string, number>>();
    for (const r of rows) by.set(r.k, { ...by.get(r.k), [r.month]: r.v });
    const out: Demand = Object.fromEntries(items.map((i) => [i.id, phrases.get(i.id)!.map((keyword) => ({ keyword, months: by.get(keyword) ?? {} }))]));
    writeFileSync(DEMAND_FILE, JSON.stringify(out));
    const has = items.filter((i) => out[i.id].some((k) => Object.keys(k.months).some((m) => m < i.listing)));
    console.log(`${items.length} mẫu, ${has.length} mẫu có số lượt tìm trước tháng lên kệ, ${by.size} keyword có lịch sử`);
  } finally {
    await sql.end({ timeout: 2 });
  }
}
/** Chỉ số tới trước tháng lên kệ: tháng thường (trung vị), đỉnh, tháng gần nhất. */
function demandLines(batch: CaseItem[], cohort: string): string {
  const all = JSON.parse(readFileSync(DEMAND_FILE, "utf8")) as Demand;
  return batch.map((i) => {
    const kws = all[i.id].map((k) => ({ ...k, seen: Object.entries(k.months).filter(([m]) => m < cohort).sort(([a], [b]) => a.localeCompare(b)) })).filter((k) => k.seen.length)
      .map(({ keyword, seen }) => {
        const sorted = seen.map(([, v]) => v).sort((a, b) => a - b); const peak = seen.reduce((a, b) => (b[1] > a[1] ? b : a));
        return { mid: sorted[Math.floor(sorted.length / 2)], text: `${keyword}: thường ${sorted[Math.floor(sorted.length / 2)]}, đỉnh ${peak[1]} (${peak[0]}), gần nhất ${seen.at(-1)![1]}` };
      }).sort((a, b) => b.mid - a.mid).slice(0, 5);
    return `${i.id}: ${kws.length ? kws.map((k) => k.text).join("; ") : "chưa có số"}`;
  }).join("\n");
}
const DEMAND_NOTE = `

Bạn còn có lượt tìm mỗi tháng trên Amazon của các từ khoá khách có thể gõ, chỉ tính tới trước tháng lên kệ. Cách đọc: từ rộng ("gifts for mom") nhiều lượt nhưng đông người bán nên không tự kéo được mẫu; từ sát với mẫu mà có người tìm đều mới là nhu cầu thật; dịp sắp tới quan trọng hơn dịp vừa qua. "Chưa có số" là chưa biết, không phải không ai tìm.`;

// ---------- Đoán ----------
interface Run { arm: string; cohort: string; rep: number; tokens: number; predictions: Prediction[] }
/** Bản dự thi: "goc", "v1"…; thêm "+nc" (ví dụ goc+nc) là được xem thêm lượt tìm. */
function armPrompt(arm: string): string {
  const [name, extra] = arm.split("+");
  const prompt = name === "goc" ? BASE : SENIOR(readFileSync(join(DIR, `lessons-${name}.md`), "utf8").trim());
  return extra === "nc" ? prompt.replace(TASK, TASK + DEMAND_NOTE) : prompt;
}
const runFile = (arm: string, cohort: string, rep: number) =>
  join(DIR, "runs", `${arm}-${createHash("sha256").update(armPrompt(arm) + MODEL).digest("hex").slice(0, 8)}-${cohort}-${rep}.json`);
const splitOf = (): Split => {
  const split = opt("split") as Split;
  if (!SPLITS[split]) throw new Error("--split phải là hoc, kiem hoặc thi.");
  return split;
};
/** Đợt học trước T10/2025 chưa có mẫu cũ nào làm căn cứ nên không ra đề được. */
const cohortsOf = (split: Split) => SPLITS[split].cohorts.filter((c) => c >= "2025-10");

function guardFinal(arm: string) {
  const file = join(DIR, "thi-ledger.json");
  const used = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) as Array<{ arm: string; hash: string; at: string }> : [];
  const hash = createHash("sha256").update(armPrompt(arm)).digest("hex").slice(0, 8);
  if (used.some((u) => u.hash === hash)) return;
  if (used.length >= MAX_FINAL_ARMS) throw new Error(`Đợt thi đã dùng cho ${used.map((u) => u.arm).join(", ")}. Chờ đợt lên kệ mới để có đề mới.`);
  writeFileSync(file, JSON.stringify([...used, { arm, hash, at: new Date().toISOString() }], null, 1));
}

async function run() {
  const arm = opt("arm") ?? "goc"; const split = splitOf(); const reps = Math.min(3, Number(opt("reps") ?? 2));
  if (split === "thi") guardFinal(arm);
  const items = loadItems(); const system = armPrompt(arm);
  mkdirSync(join(DIR, "runs"), { recursive: true });
  const jobs = cohortsOf(split).flatMap((cohort) => Array.from({ length: reps }, (_, rep) => ({ cohort, rep }))).filter((j) => !existsSync(runFile(arm, j.cohort, j.rep)));
  await runWithConcurrency(jobs, 4, async ({ cohort, rep }) => {
    const batch = items.filter((i) => i.listing === cohort);
    const history = historyBefore(items, cohort);
    const text = `Kết quả các mẫu cũ, tính tới ngay trước ${cohort}:\n${historyTable(history)}\n\nĐợt mới lên kệ ${cohort} (${batch.length} mẫu, ảnh có ghi mã):\n${batch.map((i) => `${i.id} | ${i.niche} | ${i.phoi}`).join("\n")}${arm.endsWith("+nc") ? `\n\nLượt tìm mỗi tháng, tới trước ${cohort}:\n${demandLines(batch, cohort)}` : ""}`;
    const images = await sheets(batch, (i) => i.id);
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const reply = await ask(system, text, images);
        const predictions = parsePredictions(reply.text, batch.map((i) => i.id));
        writeFileSync(runFile(arm, cohort, rep), JSON.stringify({ arm, cohort, rep, tokens: reply.tokens, predictions } satisfies Run));
        console.log(`${arm} ${cohort} lần ${rep + 1}: ${predictions.length} mẫu, ${reply.tokens} token`);
        return;
      } catch (error) {
        console.log(`${arm} ${cohort} lần ${rep + 1} lỗi: ${error instanceof Error ? error.message : error}`);
      }
    }
    process.exitCode = 1;
  });
}

// ---------- Chấm ----------
function report() {
  const split = splitOf(); const items = loadItems(); const { asOf } = SPLITS[split]; const cohorts = cohortsOf(split);
  const batch = items.filter((i) => cohorts.includes(i.listing));
  const base = (i: CaseItem) => ({ cohort: i.listing, niche: i.niche, phoi: i.phoi, win: outcomeAt(i, asOf).outcome === "win" });
  const history = new Map(cohorts.map((c) => [c, historyBefore(items, c)]));
  const formula: Scored[] = batch.map((i) => ({ ...base(i), score: formulaScore(history.get(i.listing)!, i) }));
  const line = (name: string, rows: Scored[], extra = "") => {
    const t = topThird(rows);
    console.log(`${name}: xếp đúng ${pct(rankAccuracy(rows))} | chọn 1/3 tốt nhất → ${pct(t.rate)} win (mặt bằng ${pct(t.base)})${extra}`);
  };
  console.log(`Đợt ${split}: ${batch.length} mẫu, ${batch.filter((i) => base(i).win).length} win`);
  line("Công thức tỷ lệ win cũ", formula);
  const scored = new Map<string, Scored[]>();
  for (const arm of (opt("arms") ?? "goc").split(",")) {
    const runs = cohorts.map((c) => [0, 1, 2].map((r) => runFile(arm, c, r)).filter(existsSync).map((f) => JSON.parse(readFileSync(f, "utf8")) as Run));
    if (runs.some((r) => !r.length)) { console.log(`${arm}: chưa chạy đủ đợt`); continue; }
    const all = runs.flat(); const p = new Map<string, number[]>(); let total = 0; let valid = 0; let none = 0;
    for (const r of all) for (const x of r.predictions) {
      p.set(x.id, [...(p.get(x.id) ?? []), x.p]);
      const e = checkEvidence(x, history.get(r.cohort)!); total += e.total; valid += e.valid; none += e.total ? 0 : 1;
    }
    const rows: Scored[] = batch.map((i) => ({ ...base(i), score: p.get(i.id)!.reduce((a, b) => a + b, 0) / p.get(i.id)!.length }));
    scored.set(arm, rows);
    const single = [0, 1, 2].map((rep) => all.filter((r) => r.rep === rep)).filter((x) => x.length === cohorts.length)
      .map((x) => { const m = new Map(x.flatMap((r) => r.predictions.map((q) => [q.id, q.p] as const))); return pct(rankAccuracy(batch.map((i) => ({ ...base(i), score: m.get(i.id)! })))); });
    line(arm, rows, ` | từng lần ${single.join(", ")} | minh chứng đúng ${valid}/${total}, không dẫn chứng ${none} | ${all.reduce((a, r) => a + r.tokens, 0)} token`);
    const d = diffRange(rows, formula);
    if (d) console.log(`   hơn công thức (90%): ${pct(d[0])} đến ${pct(d[1])}`);
    if (opt("detail") === arm) for (const i of [...batch].sort((a, b) => a.listing.localeCompare(b.listing) || Math.max(...p.get(b.id)!) - Math.max(...p.get(a.id)!))) {
      const o = outcomeAt(i, asOf); console.log(`   ${i.listing} ${i.id} ${i.niche} × ${i.phoi} | p ${p.get(i.id)!.join("/")} | ${OUTCOME_VI[o.outcome]} ${o.q} cái $${Math.round(o.profit)}`);
    }
  }
  const names = [...scored.keys()];
  if (names.length === 2) {
    const d = diffRange(scored.get(names[1])!, scored.get(names[0])!);
    if (d) console.log(`${names[1]} so với ${names[0]} (90%): ${pct(d[0])} đến ${pct(d[1])}`);
  }
}

const commands: Record<string, () => unknown> = { build, demand, learn, reflect, run, report };
async function main() {
  if (!STORE || !commands[command]) throw new Error(`Cần --store=<TÊN> và lệnh: ${Object.keys(commands).join(", ")}`);
  await commands[command]();
}
main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
