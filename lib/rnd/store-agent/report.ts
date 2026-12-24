// Trang kết quả của agent R&D theo store (scripts/rnd-store-agent.ts save). Mọi con số do code điền từ DB; AI chỉ viết lời.
import {
  STRONG_SALES, usualVolume, VERDICT_VI, type Gate, type IdeaDecision, type KeywordInfo, type MarketFilter, type MarketStat, type PairResult, type ProductResult, type Season,
  type TrackRecord,
} from "./core";

/** hien_co = cặp đang win, chứng minh còn nhu cầu (lấy từ "current"); ngach_moi = giữ phôi, tìm ngách; phoi_moi = giữ ngách, tìm phôi; ghep_win = ngách win × phôi win chưa ghép; them_mau = thêm mẫu cho cặp đang win. */
export type IdeaDirection = "hien_co" | "ngach_moi" | "phoi_moi" | "ghep_win" | "them_mau";
export const DIRECTION_VI: Record<IdeaDirection, string> = {
  hien_co: "Cặp đang bán",
  ngach_moi: "Ngách mới cho phôi đang có", phoi_moi: "Phôi mới cho ngách đang có", ghep_win: "Ghép ngách win với phôi win", them_mau: "Thêm mẫu cho cặp đang win",
};

export interface IdeaInput {
  direction: IdeaDirection;
  niche: string;
  phoi: string;
  basedOn: Array<{ niche: string; phoi: string }>;
  market: MarketFilter;
  keywords: string[];
  reason: string;
  plan: string[];
  risk: string;
}
/** Cặp đang win cần chứng minh còn tiềm năng. */
export interface CurrentInput { niche: string; phoi: string; market: MarketFilter; keywords: string[]; reason: string }
export interface PhoiPortrait { phoi: string; why: string; fit: string[]; unfit: string[] }
/** File ideas.json AI viết. */
export interface SavedIdeas {
  store: string;
  phoi: PhoiPortrait[];
  current?: CurrentInput[];
  ideas: IdeaInput[];
  rejected?: Array<{ niche: string; phoi: string; reason: string }>;
  notes?: string;
}
export interface ScoredIdea extends IdeaInput {
  base: PairResult[];
  /** Thành tích trong store của phôi và của ngách này. */
  record: { phoi: TrackRecord; niche: TrackRecord };
  stat: MarketStat;
  keywordInfo: KeywordInfo[];
  gates: { own: Gate; market: Gate; search: Gate };
  decision: IdeaDecision;
  season: Season | null;
  seasonKeyword: string | null;
  launch: { by: string; late: boolean } | null;
}
export interface ReportData {
  store: string;
  year: number;
  lastMonth: number;
  generatedAt: string;
  phoi: PhoiPortrait[];
  ideas: ScoredIdea[];
  rejected: Array<{ niche: string; phoi: string; reason: string }>;
  notes: string;
}

const ENTITIES: Record<string, string> = { "&amp;": "&", "&quot;": '"', "&#39;": "'" };
const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const esc = (s: unknown) =>
  String(s ?? "").replace(/&(?:amp|quot|#39);/g, (e) => ENTITIES[e]).replace(/[&<>"]/g, (c) => ESCAPES[c]);
const fmt = (n: number | null | undefined, d = 0) => (n == null ? "—" : n.toLocaleString("en-US", { maximumFractionDigits: d }));
const usd = (n: number, d = 0) => `${n < 0 ? "−" : ""}$${fmt(Math.abs(n), d)}`;
const thumb = (url: string) => url.replace(/\._[^/]*_\.(jpg|png)$/i, "._AC_UL200_.$1");
const day = (iso: string | null) => (iso ? iso.slice(5).split("-").reverse().join("/") : "");

const CSS = `
:root{--ink:#1c2430;--mute:#5d6877;--line:#dfe4ea;--bg:#f5f7f9;--go:#0f7a4f;--test:#9a5b00;--no:#6b7583;--bad:#b3322b}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:1080px;margin:0 auto;padding:32px 20px 64px}
h1{font-size:30px;margin:0}h2{font-size:21px;margin:40px 0 12px}h3{font-size:20px;margin:0}h3 span{color:var(--mute);font-weight:400}h4{font-size:15px;margin:0 0 4px}
p{margin:0 0 6px}.mute,header p,small{color:var(--mute)}
article,.box{background:#fff;border:1px solid var(--line);border-radius:10px;padding:20px;margin-bottom:16px}
header{display:flex;justify-content:space-between;gap:16px;align-items:flex-start}
.tag{white-space:nowrap;color:#fff;border-radius:6px;padding:4px 12px;font-size:15px}.go{background:var(--go)}.test{background:var(--test)}.no{background:var(--no)}
.why{margin:10px 0 16px;max-width:75ch}
.gates{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,400px),1fr));gap:16px 28px}
.gates i{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:8px;background:var(--no)}
.gates i.pass{background:var(--go)}.gates i.weak{background:#d08a17}.gates i.fail{background:var(--bad)}
ul,ol{margin:4px 0;padding-left:20px}
table{border-collapse:collapse;width:100%;font-size:15px;font-variant-numeric:tabular-nums}
td,th{padding:5px 12px 5px 0;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
.num td:nth-child(n+3),.num th:nth-child(n+3),.gates td:nth-child(n+2),.gates th:nth-child(n+2){text-align:right}
.scroll{overflow-x:auto}
.market{margin-top:20px}.market i{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:8px;background:var(--no)}.market i.pass{background:var(--go)}.market i.weak{background:#d08a17}.market i.fail{background:var(--bad)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:16px 14px;margin:12px 0}.grid a{color:inherit;text-decoration:none;font-size:14px;line-height:1.4}.grid a:hover span{text-decoration:underline}
.grid img,.noimg{width:100%;aspect-ratio:1;object-fit:contain;border:1px solid var(--line);border-radius:8px;background:#fff;display:grid;place-items:center;color:var(--mute)}
.grid b,.grid span{display:block}.grid span{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.samples td:nth-child(n+2),.samples th:nth-child(n+2){text-align:right;white-space:nowrap}.group{margin:28px 0 12px}.group p{max-width:80ch}.toc td:first-child{white-space:nowrap;font-weight:600}.toc td:nth-child(3),.toc th:nth-child(3){text-align:left!important}.new{font-style:normal}
.weakrow td{color:var(--mute)}.weakrow img{opacity:.55}.new{color:var(--go)}summary{cursor:pointer;padding:8px 0;font-weight:600}details{margin-bottom:18px}
.plan{display:grid;grid-template-columns:2fr 1fr;gap:28px;border-top:1px solid var(--line);padding-top:14px}
@media(max-width:700px){.plan{grid-template-columns:1fr}}`;

function seasonText(i: ScoredIdea): string {
  if (!i.season) return "Chưa đủ số theo tháng để kết luận mùa.";
  const s = i.season;
  const kind = s.seasonal ? "Theo mùa" : "Có người tìm quanh năm";
  const launch = !i.launch ? "" : i.launch.late ? ` Đã trễ mốc lên kệ ${i.launch.by}.` : ` Lên kệ trước tháng ${i.launch.by}.`;
  return `${kind}: "${i.seasonKeyword}" đỉnh tháng ${s.peakMonth} (${fmt(s.peak)}), tháng thường ${fmt(s.usual)}.${launch}`;
}

const gate = (name: string, g: Gate, body: string) => `<section><h4><i class="${g.state}"></i>${name}</h4><p>${esc(g.note)}</p>${body}</section>`;

const baseLine = (p: PairResult) =>
  `<li>${esc(p.niche)} × ${esc(p.phoi)}: ${VERDICT_VI[p.verdict]}, bán ${fmt(p.totals.q)}, lãi ${usd(p.totals.profit)} (${usd(p.totals.perItem ?? 0, 2)}/cái), 3 tháng gần nhất lãi ${usd(p.totals.recentProfit)}</li>`;

const recordLine = (kind: string, name: string, r: TrackRecord, other: string) =>
  r.tested ? `<li>${kind} ${esc(name)}: win ${r.win}/${r.tested} ${other} đã thử ở store này</li>` : "";

const keywordRow = (k: KeywordInfo) =>
  `<tr><td>${esc(k.keyword)}</td><td>${fmt(k.volume)}</td><td>${k.volume == null ? "—" : fmt(usualVolume(k))}</td><td>${fmt(k.competing)}</td><td>${esc(day(k.fetchedAt))}</td></tr>`;

const age = (days: number | null) => (days == null ? "—" : days <= 365 ? `${Math.max(1, Math.round(days / 30))} tháng` : `${(days / 365).toFixed(1)} năm`);

const cardId = (i: ScoredIdea) => `y-${`${i.direction}-${i.niche}-${i.phoi}`.replace(/[^a-z0-9]+/gi, "-")}`;
type Sample = MarketStat["top"][number];
const isFresh = (a: Sample) => a.sales >= STRONG_SALES && a.age != null && a.age <= 365;
const sold = (a: Sample) => `${a.basis === "rough" ? "~" : a.basis === "floor" ? "≥ " : ""}${fmt(a.sales)}`;
const amazon = (a: Sample) => `https://www.amazon.com/dp/${esc(a.asin)}`;
const newTag = (a: Sample) => (isFresh(a) ? ' <em class="new">mới</em>' : "");

/** Giá store đang bán đúng phôi này (cặp gốc cùng phôi). */
const ownPrice = (i: ScoredIdea) => i.base.find((p) => p.phoi === i.phoi.trim().toLowerCase())?.totals.price ?? null;

/** Thị trường: con số nào cũng kèm đúng các mẫu đã đếm — ảnh 10 mẫu bán nhiều nhất, rồi danh sách đủ. */
function marketSection(i: ScoredIdea, images: Map<string, string>): string {
  const all = i.stat.top;
  const tile = (a: Sample) => {
    const image = images.get(a.asin);
    const picture = image ? `<img loading="lazy" src="${esc(thumb(image))}" alt="">` : `<div class="noimg">${esc(a.asin)}</div>`;
    return `<a href="${amazon(a)}" target="_blank" rel="noreferrer">${picture}<b>${sold(a)} cái/tháng${newTag(a)}</b><small>${a.price && a.price > 0 ? `${usd(a.price, 2)} · ` : ""}${a.age == null ? "chưa rõ tuổi" : age(a.age)}</small><span>${esc(a.title)}</span></a>`;
  };
  const row = (a: Sample) =>
    `<tr${a.sales >= STRONG_SALES ? "" : ' class="weakrow"'}><td><a href="${amazon(a)}" target="_blank" rel="noreferrer">${esc(a.title.slice(0, 110))}</a><small> ${esc(a.asin)}${i.market.pt ? "" : ` · ${esc(a.pt)}`}</small></td><td>${sold(a)}</td><td>${a.price && a.price > 0 ? usd(a.price, 2) : "—"}</td><td>${fmt(a.reviews)}</td><td>${age(a.age)}${newTag(a)}</td></tr>`;
  const full = all.length >= i.stat.listings ? `Xem danh sách đủ ${fmt(all.length)} mẫu tìm thấy` : `Xem ${fmt(all.length)} mẫu bán nhiều nhất trong ${fmt(i.stat.listings)} mẫu tìm thấy`;
  const dropped = i.market.exclude?.length ? ` Đã bỏ ${i.market.exclude.length} mẫu khớp chữ nhưng không đúng ngách.` : "";
  const list = all.length
    ? `<div class="grid">${all.slice(0, 10).map(tile).join("")}</div>${all.length > 10 ? `<details><summary>${full}</summary><p class="mute">Dòng mờ là mẫu bán dưới ${STRONG_SALES} cái/tháng.${dropped}</p><div class="scroll"><table class="samples"><tr><th>Mẫu trên Amazon</th><th>Bán/tháng</th><th>Giá</th><th>Review</th><th>Tuổi</th></tr>${all.map(row).join("")}</table></div></details>` : ""}`
    : "";
  const mine = ownPrice(i);
  const price = i.stat.medianStrongPrice == null ? "" : ` Mẫu bán tốt có giá giữa ${usd(i.stat.medianStrongPrice, 2)}${mine ? `; store đang bán ${esc(i.phoi)} giá ${usd(mine, 2)}` : ""}.`;
  return `<section class="market"><h4><i class="${i.gates.market.state}"></i>Thị trường có nhu cầu không (crawl Amazon)</h4><p>${esc(i.gates.market.note)}.${price}${all.length > 10 ? " Ảnh dưới là 10 mẫu bán nhiều nhất." : ""}</p>${list}</section>`;
}

/** So sức bán hiện tại của cặp với mẫu đứng đầu thị trường. */
function roomLine(i: ScoredIdea): string {
  const own = i.base.find((p) => p.niche === i.niche && p.phoi === i.phoi);
  const lead = i.stat.top[0];
  if (!own || !lead) return "";
  return `<li>Ba tháng gần nhất bạn bán ${fmt(Math.round(own.totals.recentQ / 3))} cái/tháng với ${own.skus.length} mẫu; riêng mẫu đứng đầu thị trường bán ${sold(lead)} cái/tháng</li>`;
}

const TAG: Record<IdeaDecision, string> = { "Nên làm": "go", "Test nhỏ": "test", "Chưa đủ căn cứ": "no" };

/** Cặp đang bán không cần quyết "làm hay không" mà cần biết còn đáng đẩy tiếp không. */
export const decisionLabel = (i: ScoredIdea) =>
  i.direction === "them_mau" && i.decision === "Nên làm" ? "Nên thêm mẫu" : i.direction !== "hien_co" ? i.decision
    : { "Nên làm": "Còn tiềm năng", "Test nhỏ": "Có nhu cầu, thị trường nhỏ", "Chưa đủ căn cứ": i.gates.search.state === "fail" ? "Chưa thấy nhu cầu" : "Store bán được, crawl có ít mẫu" }[i.decision];

function ideaCard(i: ScoredIdea, images: Map<string, string>): string {
  const keywords = `<div class="scroll"><table><tr><th>Từ khoá</th><th>Lượt tìm lúc tra</th><th>Tháng thường</th><th>Sản phẩm</th><th>Ngày tra</th></tr>${i.keywordInfo.map(keywordRow).join("")}</table></div>`;
  const plan = i.plan.length
    ? `<div class="plan"><div><h4>Triển khai</h4><ol>${i.plan.map((p) => `<li>${esc(p)}</li>`).join("")}</ol></div><div><h4>Rủi ro</h4><p>${esc(i.risk)}</p></div></div>`
    : "";
  return `<article id="${cardId(i)}">
<header><div><h3>${esc(i.niche)} <span>×</span> ${esc(i.phoi)}</h3><p>${DIRECTION_VI[i.direction]}</p></div><b class="tag ${TAG[i.decision]}">${decisionLabel(i)}</b></header>
<p class="why">${esc(i.reason)}</p>
<div class="gates">${gate("Số bán của store", i.gates.own, `<ul>${i.base.map(baseLine).join("")}${roomLine(i)}${recordLine("Phôi", i.phoi, i.record.phoi, "ngách")}${recordLine("Ngách", i.niche, i.record.niche, "phôi")}</ul>`)}${gate("Khách có tìm không (Helium 10)", i.gates.search, `${keywords}<p>${esc(seasonText(i))}</p>`)}</div>
${marketSection(i, images)}
${plan}
</article>`;
}

/** Gom ý theo phôi (hoặc theo ngách) đang có của store. */
function groups(ideas: ScoredIdea[], key: (i: ScoredIdea) => string): Array<[string, ScoredIdea[]]> {
  const by = new Map<string, ScoredIdea[]>();
  for (const i of ideas) by.set(key(i), [...(by.get(key(i)) ?? []), i]);
  return Array.from(by);
}

export function storeReport(d: ReportData, products: ProductResult[], pairs: PairResult[], images: Map<string, string>): string {
  const wins = pairs.filter((p) => p.verdict === "win");
  const count = (v: string) => products.filter((p) => p.verdict === v).length;
  const winRow = (p: PairResult) =>
    `<tr><td>${esc(p.niche)}</td><td>${esc(p.phoi)}</td><td>${p.winSkus}/${p.tested}</td><td>${fmt(p.totals.q)}</td><td>${usd(p.totals.profit)}</td><td>${usd(p.totals.perItem ?? 0, 2)}</td><td>${p.totals.roi == null ? "—" : `${Math.round(p.totals.roi * 100)}%`}</td><td>${usd(p.totals.recentProfit)}</td></tr>`;
  const phoiRow = (p: PhoiPortrait) =>
    `<tr><td><b>${esc(p.phoi)}</b></td><td>${esc(p.why)}</td><td>${esc(p.fit.join(", "))}</td><td>${esc(p.unfit.join(", "))}</td></tr>`;
  const cards = (ideas: ScoredIdea[]) => ideas.map((i) => ideaCard(i, images)).join("");
  const now = d.ideas.filter((i) => i.direction === "hien_co" || i.direction === "them_mau")
    .sort((a, b) => (b.base[0]?.totals.profit ?? 0) - (a.base[0]?.totals.profit ?? 0));
  const forPhoi = groups(d.ideas.filter((i) => i.direction === "ngach_moi" || i.direction === "ghep_win"), (i) => i.phoi.trim().toLowerCase());
  const forNiche = groups(d.ideas.filter((i) => i.direction === "phoi_moi"), (i) => (i.basedOn[0]?.niche ?? i.niche).trim().toLowerCase());
  const winning = (key: "phoi" | "niche", other: "phoi" | "niche", name: string) => {
    const mine = wins.filter((p) => p[key] === name);
    return mine.length ? `Đang win ở ${mine.slice(0, 6).map((p) => `${esc(p[other])} (lãi ${usd(p.totals.profit)})`).join(", ")}${mine.length > 6 ? ` và ${mine.length - 6} cặp nữa` : ""}.` : "Chưa có cặp nào đang win.";
  };
  const phoiHead = (name: string) => {
    const p = d.phoi.find((x) => x.phoi.trim().toLowerCase() === name);
    return `<div class="group"><h3>Phôi ${esc(name)}</h3><p>${winning("phoi", "niche", name)}</p>${p ? `<p>${esc(p.why)} Hợp: ${esc(p.fit.join(", "))}. Không hợp: ${esc(p.unfit.join(", "))}.</p>` : ""}</div>`;
  };
  const nicheHead = (name: string) => `<div class="group"><h3>Ngách ${esc(name)}</h3><p>${winning("niche", "phoi", name)}</p></div>`;
  const toc = (title: string, ideas: ScoredIdea[]) => ideas.map((i, n) =>
    `<tr><td>${n ? "" : title}</td><td><a href="#${cardId(i)}">${esc(i.niche)} × ${esc(i.phoi)}</a></td><td>${decisionLabel(i)}</td><td>${fmt(i.stat.strong)}</td><td>${i.stat.medianStrongPrice == null ? "—" : usd(i.stat.medianStrongPrice, 2)}</td><td>${ownPrice(i) == null ? "—" : usd(ownPrice(i)!, 2)}</td><td>${fmt(Math.max(0, ...i.keywordInfo.map(usualVolume)))}</td></tr>`).join("");
  const flat = (g: Array<[string, ScoredIdea[]]>) => g.flatMap(([, ideas]) => ideas);
  const rejected = d.rejected.length
    ? `<h2>Đã xét và loại (${d.rejected.length})</h2><div class="box"><ul>${d.rejected.map((r) => `<li><b>${esc(r.niche)} × ${esc(r.phoi)}</b>: ${esc(r.reason)}</li>`).join("")}</ul></div>`
    : "";
  return `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(d.store)} · Gợi ý R&amp;D</title><style>${CSS}</style></head><body><main>
<h1>${esc(d.store)}: gợi ý R&amp;D</h1>
<p class="mute">Chỉ dùng số bán của ${esc(d.store)} (tới T${d.lastMonth}/${d.year}) và dữ liệu thị trường. Lập ngày ${new Date(d.generatedAt).toLocaleDateString("vi-VN")}.</p>
<p>${fmt(products.length)} SKU: ${count("win")} đang WIN, ${count("win_weak")} win nhưng đang yếu, ${count("profit")} có lãi chưa win, ${count("lose") + count("no_sale")} lỗ hoặc không bán, ${count("new")} mới chưa kết luận.</p>
${d.notes ? `<p>${esc(d.notes)}</p>` : ""}
<h2>Tóm tắt</h2><div class="box scroll"><table class="num toc"><tr><th></th><th>Ngách × phôi</th><th>Kết luận</th><th>Mẫu bán tốt</th><th>Giá thị trường</th><th>Giá store</th><th>Lượt tìm tháng thường</th></tr>${toc("Đang có", now)}${toc("Ngách mới cho phôi", flat(forPhoi))}${toc("Phôi mới cho ngách", flat(forNiche))}</table></div>
<h2>1. Cái bạn đang có: còn tiềm năng không</h2>${cards(now)}
<h2>2. Ngách mới cho phôi của bạn</h2>${forPhoi.map(([name, ideas]) => phoiHead(name) + cards(ideas)).join("") || "<p>Chưa có ý nào đủ căn cứ.</p>"}
<h2>3. Phôi mới cho ngách của bạn</h2>${forNiche.map(([name, ideas]) => nicheHead(name) + cards(ideas)).join("") || "<p>Chưa có ý nào đủ căn cứ.</p>"}
<h2>Vì sao phôi bán được, hợp với ai</h2><p class="mute">AI viết nháp từ ảnh và số bán của store. R&amp;D sửa lại chỗ chưa đúng.</p>
<div class="box scroll"><table><tr><th>Phôi</th><th>Lý do mua</th><th>Hợp</th><th>Không hợp</th></tr>${d.phoi.map(phoiRow).join("")}</table></div>
<h2>Mọi cặp ngách × phôi đang WIN (${wins.length})</h2>
<div class="box scroll"><table class="num"><tr><th>Ngách</th><th>Phôi</th><th>SKU win/đã test</th><th>Bán</th><th>Lãi</th><th>Lãi/cái</th><th>ROI</th><th>Lãi 3 tháng</th></tr>${wins.map(winRow).join("")}</table></div>
${rejected}
<p class="mute">WIN = bán trên 30, ROI trên 50%, lãi trên $50 và 3 tháng gần nhất còn lãi. Dấu ~ là số ước từ cả nhóm biến thể. Lượt tìm lúc tra là số Helium 10 ở ngày ghi bên cạnh. Tháng thường là trung vị 12 tháng của SellerSprite; keyword chưa có số 12 tháng thì lấy số Helium 10 trừ phần tăng 30 ngày qua. Cổng chấm theo tháng thường.</p>
</main></body></html>`;
}
