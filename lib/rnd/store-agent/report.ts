// Trang kết quả của agent R&D theo store (scripts/rnd-store-agent.ts save). Mọi con số do code điền từ DB; AI chỉ viết lời.
import {
  STRONG_SALES, usualVolume, VERDICT_VI, type Gate, type IdeaDecision, type KeywordInfo, type MarketFilter, type MarketStat, type PairResult, type ProductResult, type Season,
  type TrackRecord,
} from "./core";

/** ngach_moi = giữ phôi, tìm ngách; phoi_moi = giữ ngách, tìm phôi; ghep_win = ngách win × phôi win chưa ghép; them_mau = thêm mẫu cho cặp đang win. */
export type IdeaDirection = "ngach_moi" | "phoi_moi" | "ghep_win" | "them_mau";
export const DIRECTION_VI: Record<IdeaDirection, string> = {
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
export interface PhoiPortrait { phoi: string; why: string; fit: string[]; unfit: string[] }
/** File ideas.json AI viết. */
export interface SavedIdeas {
  store: string;
  phoi: PhoiPortrait[];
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
.top{margin-top:20px}.samples{margin-bottom:18px}.samples img{width:64px;height:64px;object-fit:contain;display:block}.samples small{display:block}
.samples a{color:inherit}.samples td:nth-child(n+3),.samples th:nth-child(n+3){text-align:right;white-space:nowrap}.weakrow td{color:var(--mute)}.weakrow img{opacity:.55}.new{color:var(--go)}summary{cursor:pointer;padding:8px 0;font-weight:600}details{margin-bottom:18px}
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

const sampleId = (i: ScoredIdea) => `mau-${`${i.niche}-${i.phoi}`.replace(/[^a-z0-9]+/gi, "-")}`;

/** Ô "Thị trường": nói rõ con số và nêu tên ngay các mẫu mới đang bán tốt. */
function marketBody(i: ScoredIdea): string {
  const fresh = i.stat.top.filter((a) => a.sales >= STRONG_SALES && a.age != null && a.age <= 365);
  const item = (a: MarketStat["top"][number]) =>
    `<li><a href="https://www.amazon.com/dp/${esc(a.asin)}" target="_blank" rel="noreferrer">${esc(a.title.slice(0, 60))}…</a> ${a.basis === "rough" ? "~" : ""}${fmt(a.sales)}/tháng, ${age(a.age)}</li>`;
  const list = fresh.length ? `<p>Mẫu mới bán nhiều nhất:</p><ul>${fresh.slice(0, 5).map(item).join("")}</ul>` : "";
  const price = i.stat.medianStrongPrice == null ? "" : ` Các mẫu bán tốt có giá giữa ${usd(i.stat.medianStrongPrice, 2)}.`;
  return `<p>Tìm thấy ${fmt(i.stat.listings)} listing, một nửa bán dưới ${fmt(i.stat.medianSales)} cái/tháng.${price}</p>${list}<p><a href="#${sampleId(i)}">Xem ${i.stat.strong ? `đủ ${fmt(i.stat.strong)} mẫu bán tốt` : "các mẫu"}</a></p>`;
}

/** Từng mẫu đứng sau con số "N mẫu bán ≥ 50/tháng": mở được trên Amazon, đánh dấu mẫu mới. */
function samples(i: ScoredIdea, images: Map<string, string>): string {
  if (!i.stat.top.length) return "";
  const row = (a: MarketStat["top"][number]) => {
    const image = images.get(a.asin);
    const url = `https://www.amazon.com/dp/${esc(a.asin)}`;
    const picture = image ? `<img loading="lazy" src="${esc(thumb(image))}" alt="">` : "";
    const strong = a.sales >= STRONG_SALES;
    const fresh = strong && a.age != null && a.age <= 365;
    return `<tr${strong ? "" : ' class="weakrow"'}><td>${picture}</td><td><a href="${url}" target="_blank" rel="noreferrer">${esc(a.title.slice(0, 110))}</a><small>${esc(a.asin)}${i.market.pt ? "" : ` · ${esc(a.pt)}`}</small></td><td>${a.basis === "rough" ? "~" : a.basis === "floor" ? "≥ " : ""}${fmt(a.sales)}</td><td>${a.price && a.price > 0 ? usd(a.price, 2) : "—"}</td><td>${fmt(a.reviews)}</td><td>${age(a.age)}${fresh ? ' <b class="new">mới</b>' : ""}</td></tr>`;
  };
  const rows = i.stat.top.map(row);
  const shown = rows.length;
  const head = `<tr><th></th><th>Mẫu trên Amazon</th><th>Bán/tháng</th><th>Giá</th><th>Review</th><th>Tuổi</th></tr>`;
  const table = (part: string[]) => `<div class="scroll"><table class="samples">${head}${part.join("")}</table></div>`;
  const more = i.stat.listings > shown ? `${fmt(shown)} mẫu bán nhiều nhất trong ${fmt(i.stat.listings)} listing khớp` : `Cả ${shown} listing khớp`;
  const dropped = i.market.exclude?.length ? ` Đã bỏ ${i.market.exclude.length} mẫu khớp chữ nhưng không đúng ngách.` : "";
  return `<h4 class="top" id="${sampleId(i)}">Các mẫu đang bán trên Amazon</h4><p class="mute">${more}. Dòng mờ là mẫu bán dưới ${STRONG_SALES}/tháng.${dropped}</p>
${table(rows.slice(0, 10))}${shown > 10 ? `<details><summary>Xem thêm ${shown - 10} mẫu</summary>${table(rows.slice(10))}</details>` : ""}`;
}

const TAG: Record<IdeaDecision, string> = { "Nên làm": "go", "Test nhỏ": "test", "Chưa đủ căn cứ": "no" };

function ideaCard(i: ScoredIdea, images: Map<string, string>): string {
  const keywords = `<table><tr><th>Keyword</th><th>Lượt tìm lúc tra</th><th>Tháng thường</th><th>Sản phẩm</th><th>Ngày tra</th></tr>${i.keywordInfo.map(keywordRow).join("")}</table>`;
  return `<article>
<header><div><h3>${esc(i.niche)} <span>×</span> ${esc(i.phoi)}</h3><p>${DIRECTION_VI[i.direction]}</p></div><b class="tag ${TAG[i.decision]}">${i.decision}</b></header>
<p class="why">${esc(i.reason)}</p>
<div class="gates">${gate("Store đang có", i.gates.own, `<ul>${i.base.map(baseLine).join("")}${recordLine("Phôi", i.phoi, i.record.phoi, "ngách")}${recordLine("Ngách", i.niche, i.record.niche, "phôi")}</ul>`)}${gate("Thị trường (crawl Amazon)", i.gates.market, marketBody(i))}${gate("Khách tìm (Helium 10)", i.gates.search, keywords)}<section><h4><i></i>Mùa vụ (SellerSprite)</h4><p>${esc(seasonText(i))}</p></section></div>
${samples(i, images)}
<div class="plan"><div><h4>Triển khai</h4><ol>${i.plan.map((p) => `<li>${esc(p)}</li>`).join("")}</ol></div><div><h4>Rủi ro</h4><p>${esc(i.risk)}</p></div></div>
</article>`;
}

export function storeReport(d: ReportData, products: ProductResult[], pairs: PairResult[], images: Map<string, string>): string {
  const wins = pairs.filter((p) => p.verdict === "win");
  const count = (v: string) => products.filter((p) => p.verdict === v).length;
  const winRow = (p: PairResult) =>
    `<tr><td>${esc(p.niche)}</td><td>${esc(p.phoi)}</td><td>${p.winSkus}/${p.tested}</td><td>${fmt(p.totals.q)}</td><td>${usd(p.totals.profit)}</td><td>${usd(p.totals.perItem ?? 0, 2)}</td><td>${p.totals.roi == null ? "—" : `${Math.round(p.totals.roi * 100)}%`}</td><td>${usd(p.totals.recentProfit)}</td></tr>`;
  const phoiRow = (p: PhoiPortrait) =>
    `<tr><td><b>${esc(p.phoi)}</b></td><td>${esc(p.why)}</td><td>${esc(p.fit.join(", "))}</td><td>${esc(p.unfit.join(", "))}</td></tr>`;
  const rejected = d.rejected.length
    ? `<h2>Đã xét và loại (${d.rejected.length})</h2><div class="box"><ul>${d.rejected.map((r) => `<li><b>${esc(r.niche)} × ${esc(r.phoi)}</b>: ${esc(r.reason)}</li>`).join("")}</ul></div>`
    : "";
  return `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(d.store)} · Gợi ý R&amp;D</title><style>${CSS}</style></head><body><main>
<h1>${esc(d.store)}: gợi ý R&amp;D</h1>
<p class="mute">Chỉ dùng số bán của ${esc(d.store)} (tới T${d.lastMonth}/${d.year}) và dữ liệu thị trường. Lập ngày ${new Date(d.generatedAt).toLocaleDateString("vi-VN")}.</p>
<p>${fmt(products.length)} SKU: ${count("win")} đang WIN, ${count("win_weak")} win nhưng đang yếu, ${count("profit")} có lãi chưa win, ${count("lose") + count("no_sale")} lỗ hoặc không bán, ${count("new")} mới chưa kết luận.</p>
${d.notes ? `<p>${esc(d.notes)}</p>` : ""}
<h2>Gợi ý (${d.ideas.length})</h2>${d.ideas.map((i) => ideaCard(i, images)).join("")}
<h2>Vì sao phôi bán được, hợp với ai</h2><p class="mute">AI viết nháp từ ảnh và số bán của store. R&amp;D sửa lại chỗ chưa đúng.</p>
<div class="box scroll"><table><tr><th>Phôi</th><th>Lý do mua</th><th>Hợp</th><th>Không hợp</th></tr>${d.phoi.map(phoiRow).join("")}</table></div>
<h2>Cặp ngách × phôi đang WIN (${wins.length})</h2>
<div class="box scroll"><table class="num"><tr><th>Ngách</th><th>Phôi</th><th>SKU win/đã test</th><th>Bán</th><th>Lãi</th><th>Lãi/cái</th><th>ROI</th><th>Lãi 3 tháng</th></tr>${wins.slice(0, 30).map(winRow).join("")}</table></div>
${rejected}
<p class="mute">WIN = bán trên 30, ROI trên 50%, lãi trên $50 và 3 tháng gần nhất còn lãi. Dấu ~ là số ước từ cả nhóm biến thể. Lượt tìm lúc tra là số Helium 10 ở ngày ghi bên cạnh. Tháng thường là trung vị 12 tháng của SellerSprite; keyword chưa có số 12 tháng thì lấy số Helium 10 trừ phần tăng 30 ngày qua. Cổng chấm theo tháng thường.</p>
</main></body></html>`;
}
