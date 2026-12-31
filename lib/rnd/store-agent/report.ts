// Trang kết quả của agent R&D theo store (scripts/rnd-store-agent.ts save). Mọi con số do code điền từ DB; AI chỉ viết lời.
import {
  EDGE_SOURCE, measured, soldText, STRONG_SALES, usualBasis, usualVolume, VERDICT_VI, type Demand, type DemandRule, type Gate, type IdeaDecision, type KeywordInfo, type LikeRecord, type MarketFilter, type MarketStat, type PageOne, type PairResult, type ProductResult, type RefFilter, type RefPicks, type Season,
  type TargetStat, type TrackRecord,
} from "./core";
import type { PhoiCost } from "./phoi-cost";
import type { IdeaPrice } from "./phoi-price";
import { factLines, PL_ROWS, planNote, type PhoiFacts, type PhoiOptions } from "./phoi-facts";
import { stockState, type StockAlert } from "./stock";

/** hien_co = cặp đang win, chứng minh còn nhu cầu (lấy từ "current"); ngach_moi = giữ phôi, tìm ngách; phoi_moi = giữ ngách, tìm phôi; ghep_win = ngách win × phôi win chưa ghép; them_mau = thêm mẫu cho cặp đang win. */
export type IdeaDirection = "hien_co" | "ngach_moi" | "phoi_moi" | "ghep_win" | "them_mau" | "cuu_idea" | "kham_pha";
export const DIRECTION_VI: Record<IdeaDirection, string> = {
  hien_co: "Cặp đang bán",
  ngach_moi: "Ngách mới cho phôi đang có", phoi_moi: "Thêm phôi cho ngách đang win", ghep_win: "Ghép ngách win với phôi win", them_mau: "Thêm mẫu cho cặp đang win",
  cuu_idea: "Cứu idea đã fail", kham_pha: "Phôi mới × Ngách mới",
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
  /** Kiểu ngách (tên trong nicheKinds) để so với các ngách cùng kiểu store đã làm trên phôi này. */
  kind?: string;
  /** Chữ gọi ngách trong keyword, khi khác chữ của bộ lọc thị trường ("anniversary candle" không có chữ wedding). */
  closeText?: string;
  /** Cách khách gọi ĐÚNG ngách này, dùng để cộng lượt tìm, khi bộ lọc thị trường có gộp ngách sát bên (new knee gộp cả khớp háng để đếm người bán). */
  demandText?: string;
  /** Chữ phải bỏ riêng khi cộng lượt tìm, thay cho not của market ("mothers day card to daughter in law" có đủ chữ mother in law nhưng là thiệp cho con dâu). */
  demandNot?: string;
  /** them_mau: từng mẫu đề xuất, mỗi mẫu có bộ lọc và từ khoá riêng. */
  targets?: Array<{ name: string; text: string; keywords: string[] }>;
  /** them_mau: các SKU cùng kiểu với mẫu đề xuất mà store đã bán, kể cả mẫu thua. */
  similar?: { name: string; skus: string[] };
  /** Câu khách gõ, dùng để mở trang 1 Amazon đếm ô đúng ngách (lệnh trang1 phải chạy trước). */
  page?: string;
  /** Mẫu tham khảo để redesign: mặc định dùng text của market và trang 1 của page. Ghi thêm khi muốn mở rộng sang ngách sát bên. */
  ref?: RefFilter;
  edge?: Edge;
  /** hien_co: dịp chỉ có một lần (250 năm lập quốc, World Cup 2026) thì ghi dịp nào, hết ngày nào. Bán được tới đâu cũng không khuyên thêm mẫu. */
  once?: string;
}
/** Vì sao khách mua của mình khi đã có người bán: viết sau khi xem ảnh mẫu bán chạy và lời khách chê. */
export interface Edge {
  /** Mẫu đang bán chạy trông thế nào. */
  seen: string;
  /** Khách chê gì, hoặc các mẫu đó còn thiếu gì. */
  gap: string;
  /** Mẫu của mình khác ở đâu. */
  ours: string;
  /** Vì sao khách trả giá của store. */
  worth: string;
  /** Lời khách trên trang sản phẩm Amazon, nguyên văn. */
  quotes?: Array<{ asin: string; text: string; /** Tên sản phẩm bị khen chê, code tự điền: có khi là món cùng loại, không đúng ngách đang xét. */ title?: string }>;
}
/** Cặp đang win cần chứng minh còn tiềm năng. */
export interface CurrentInput { niche: string; phoi: string; market: MarketFilter; keywords: string[]; reason: string; once?: string }
/** Cặp có căn cứ nhưng còn thiếu một điều mới quyết được: khác với cặp đã loại. */
export interface LaterPair { niche: string; phoi: string; /** Vì sao đáng giữ lại. */ reason: string; /** Còn thiếu gì, có rồi thì xét tiếp. */ missing: string; /** Đơn quảng cáo 60 ngày của store từ câu có nhắc ngách, code tự điền. */ orders?: number }
export interface PhoiPortrait { phoi: string; why: string; fit: string[]; unfit: string[] }
/** File ideas.json AI viết. */
export interface SavedIdeas {
  store: string;
  phoi: PhoiPortrait[];
  /** Phôi → ba câu của SOP: cá nhân hoá, đóng gói, gộp bộ. Mọi phôi có mặt trong "ideas" đều phải trả lời. */
  phoiOptions?: Record<string, PhoiOptions>;
  /** Kiểu ngách → các ngách của store. Xếp theo nghĩa, trước khi xem kết quả bán; mọi ngách của store đều phải có kiểu. */
  nicheKinds?: Record<string, string[]>;
  /** Chữ tìm trên thị trường cho ngách của store, khi tên trong Bảng mã không dùng để tìm được ("slp teacher" → "slp|speech therapist"). */
  nicheText?: Record<string, string>;
  /** Mức lượt tìm R&D của store đặt; không có thì chấm theo từng từ khoá sát. */
  demandRule?: DemandRule;
  current?: CurrentInput[];
  ideas: IdeaInput[];
  rejected?: Array<{ niche: string; phoi: string; reason: string }>;
  later?: LaterPair[];
  /** Mỗi dòng một việc nên làm, gấp nhất đứng đầu. */
  notes?: string;
  /** Số liệu lấy từ đâu, đọc thế nào. */
  about?: string;
}
export interface ScoredIdea extends IdeaInput {
  base: PairResult[];
  /** Thành tích trong store của phôi và của ngách này. */
  record: { phoi: TrackRecord; niche: TrackRecord };
  stat: MarketStat;
  /** Mẫu bán chạy ở chất liệu và phôi khác, chỉ để tham khảo redesign. */
  refs?: RefPicks | null;
  /** Cộng cả nhóm từ khoá, chỉ có khi store có demandRule. */
  demand?: Demand | null;
  keywordInfo: KeywordInfo[];
  /** crowd: ý mới có từ bản 3; cặp đang bán không có. */
  gates: { own: Gate; market: Gate; search: Gate; crowd?: Gate };
  decision: IdeaDecision;
  /** Đơn từ quảng cáo 60 ngày: khách gõ đúng nhóm này rồi mua hàng của store trên đúng phôi này. */
  bought?: number;
  season: Season | null;
  seasonKeyword: string | null;
  launch: { by: string; late: boolean } | null;
  /** Kết quả của store ở những thứ cùng kiểu. Bản cũ không có. */
  like?: LikeRecord | null;
  targetStats?: TargetStat[];
  crowd?: number;
  pageOne?: PageOne | null;
  /** Giá store đang bán phôi này, kể cả khi bán ở ngách khác. */
  ownPrice?: number | null;
  /** Giá các mẫu đúng phôi đang bán tốt trên Amazon: đúng ngách, hoặc mọi ngách khi ngách chưa đủ mẫu. */
  phoiPrice?: IdeaPrice | null;
  /** Mục FBM: mẫu, giá, lời khách chỉ lấy từ hàng FBM cá nhân hoá. */
  fbmOnly?: true;
  /** Từ khoá nói đúng ngách và gọi tên phôi. */
  closeKeywords?: string[];
  /** Sup, giá vốn, MOQ của phôi. null = máy chưa đọc file sup. */
  cost?: PhoiCost | null;
}
const vnDate = (d: string) => d.slice(0, 10).split("-").reverse().join("/");
export const lotText = (l: PhoiCost["lots"][number]) =>
  `Lô gần nhất ở ${l.sup}${l.date ? ` (${vnDate(l.date)})` : ""}: ${l.qty.toLocaleString("en-US")} cái, giá $${l.price.toFixed(2)}${l.landed != null && l.landed !== l.price ? `, về kho $${l.landed.toFixed(2)}` : ""}/cái`;
export const trialText = (t: NonNullable<PhoiCost["trial"]>) =>
  `Lô thử nhỏ nhất: ${t.qty.toLocaleString("en-US")} cái ${t.name} ở ${t.sup}, tiền phôi $${t.money.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
export const laterOrders = (n: number) => `Khách đã gõ rồi mua: ${n.toLocaleString("en-US")} đơn quảng cáo trong 60 ngày.`;
/** Ghi chú đầu báo cáo: mỗi dòng một việc. */
export const noteLines = (notes: string) => notes.split("\n").map((x) => x.trim()).filter(Boolean);

export interface ReportData {
  store: string;
  year: number;
  lastMonth: number;
  /** Ngày cuối có đơn của tháng chưa chốt sổ. */
  openTo?: string | null;
  generatedAt: string;
  phoi: PhoiPortrait[];
  ideas: ScoredIdea[];
  rejected: Array<{ niche: string; phoi: string; reason: string }>;
  later?: LaterPair[];
  notes: string;
  about?: string;
  stopRule?: string;
  /** Mẫu ra tiền mà hết hoặc sắp hết hàng; null = store chưa có dữ liệu tồn. */
  stock?: StockAlert[] | null;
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

/** Kết quả của store ở những thứ cùng kiểu: nêu cả thứ không win. */
function likeLine(i: ScoredIdea): string {
  const r = i.like;
  if (!r?.tested) return "";
  const names = (won: boolean) => r.members.filter((m) => m.verdict.startsWith("win") === won).map((m) => `${esc(m.name)} (${usd(m.profit)})`).join(", ");
  return `<li><b>${esc(r.name)}: win ${r.win}/${r.tested}, lãi giữa ${usd(r.medianProfit ?? 0)}</b>. Win: ${names(true) || "chưa có"}. Không win: ${names(false) || "không có"}</li>`;
}
const planTable = (f: PhoiFacts | undefined) => {
  const note = f && planNote(f.plan);
  const table = f?.plan.cases.length ? `<div class="scroll"><table class="num"><tr><th>P/L mỗi cái</th>${f.plan.cases.map((c) => `<th>${esc(c.label)}</th>`).join("")}</tr>${PL_ROWS.map((r) => `<tr><td>${r.name}</td>${f.plan.cases.map((c) => `<td>${r.show(c)}</td>`).join("")}</tr>`).join("")}</table></div>` : "";
  return table + (note ? `<p>${esc(note)}</p>` : "");
};
function costSection({ cost }: ScoredIdea): string {
  if (!cost) return "";
  const rows = cost.sups.map((s) => `<tr><td>${esc(s.sup)}: ${esc(s.name)}</td><td>${s.price == null ? "—" : usd(s.price, 2)}</td><td>${fmt(s.moq)}</td><td>${esc(s.lead ?? "—")}</td><td>${esc(s.weight ?? "—")}</td><td>${esc(s.size ?? "chưa ghi")}</td></tr>`).join("");
  const lines = cost.facts ? factLines(cost.facts).map((l) => `<li><b>${esc(l.name)}:</b> ${esc(l.text)}</li>`).join("") : "";
  return `<section class="market"><h4>Phôi và giá vốn</h4>${planTable(cost.facts)}${rows ? `<div class="scroll"><table class="num"><tr><th>Sup</th><th>Giá vốn/cái</th><th>MOQ</th><th>Thời gian</th><th>Cân nặng</th><th>Kích thước</th></tr>${rows}</table></div>` : "<p>File sup chưa có phôi này.</p>"}<ul>${cost.lots.map((l) => `<li>${esc(lotText(l))}</li>`).join("")}${cost.trial ? `<li>${esc(trialText(cost.trial))}</li>` : ""}${lines}</ul></section>`;
}
/** Mẫu của mình khác gì mẫu đang bán chạy, kèm lời khách trên Amazon. */
const edgeSection = ({ edge }: ScoredIdea) => edge
  ? `<section class="market"><h4>Mẫu của mình khác gì</h4><ul><li><b>Mẫu đang bán:</b> ${esc(edge.seen)}</li><li><b>Còn thiếu hoặc bị chê:</b> ${esc(edge.gap)}</li><li><b>Mẫu của mình:</b> ${esc(edge.ours)}</li><li><b>Vì sao khách trả giá này:</b> ${esc(edge.worth)}</li>${(edge.quotes ?? []).map((q) => `<li>“${esc(q.text)}” <a href="https://www.amazon.com/dp/${esc(q.asin)}" target="_blank" rel="noreferrer">${esc(q.title ?? q.asin)}</a></li>`).join("")}</ul><p>${EDGE_SOURCE}</p></section>` : "";

const targetTable = (i: ScoredIdea) => i.targetStats?.length
  ? `<div class="scroll"><table><tr><th>Mẫu nên thêm</th><th>Từ khoá đúng mẫu</th><th>Tháng thường</th>${i.gates.crowd ? "<th>Mẫu đang có</th>" : ""}<th>Mẫu bán từ ${STRONG_SALES}</th></tr>${i.targetStats.map((t) => `<tr><td>${esc(t.name)}</td><td>${esc(t.keyword)}</td><td>${t.basis ? fmt(t.usual) : "chưa đủ 12 tháng"}</td>${i.gates.crowd ? `<td>${fmt(t.crowd ?? 0)}</td>` : ""}<td>${fmt(t.strong)}</td></tr>`).join("")}</table></div>` : "";

const keywordRow = (k: KeywordInfo) =>
  `<tr><td>${esc(k.keyword)}</td><td>${fmt(k.volume)}</td><td>${k.volume == null ? "—" : usualBasis(k) ? fmt(usualVolume(k)) : "chưa đủ 12 tháng"}</td><td>${fmt(k.competing)}</td><td>${esc(day(k.fetchedAt))}</td></tr>`;

const age = (days: number | null) => (days == null ? "—" : days <= 365 ? `${Math.max(1, Math.round(days / 30))} tháng` : `${(days / 365).toFixed(1)} năm`);

const cardId = (i: ScoredIdea) => `y-${`${i.direction}-${i.niche}-${i.phoi}`.replace(/[^a-z0-9]+/gi, "-")}`;
type Sample = MarketStat["top"][number];
const isFresh = (a: Sample) => measured(a) && a.sales >= STRONG_SALES && a.age != null && a.age <= 365;
const amazon = (a: Sample) => `https://www.amazon.com/dp/${esc(a.asin)}`;
const newTag = (a: Sample) => (isFresh(a) ? ' <em class="new">mới</em>' : "");

/** Giá store đang bán đúng phôi này (cặp gốc cùng phôi). */
/** Giá thị trường để so. Bản lập trước 28/12/2026 chỉ có giá theo bộ lọc của ngách, có lẫn phôi khác. */
const marketPrice = (i: ScoredIdea) => (i.phoiPrice ? i.phoiPrice.mid : i.stat.medianStrongPrice);
export const ownPrice = (i: ScoredIdea) => i.ownPrice ?? i.base.find((p) => p.phoi === i.phoi.trim().toLowerCase())?.totals.price ?? null;

/** Thị trường: con số nào cũng kèm đúng các mẫu đã đếm — ảnh 10 mẫu bán nhiều nhất, rồi danh sách đủ. */
function marketSection(i: ScoredIdea, images: Map<string, string>): string {
  const all = i.stat.top;
  const tile = (a: Sample) => {
    const image = images.get(a.asin);
    const picture = image ? `<img loading="lazy" src="${esc(thumb(image))}" alt="">` : `<div class="noimg">${esc(a.asin)}</div>`;
    return `<a href="${amazon(a)}" target="_blank" rel="noreferrer">${picture}<b>${soldText(a)}${newTag(a)}</b><small>${a.price && a.price > 0 ? `${usd(a.price, 2)} · ` : ""}${a.age == null ? "chưa rõ tuổi" : age(a.age)}</small><span>${esc(a.title)}</span></a>`;
  };
  const row = (a: Sample) =>
    `<tr${measured(a) && a.sales >= STRONG_SALES ? "" : ' class="weakrow"'}><td><a href="${amazon(a)}" target="_blank" rel="noreferrer">${esc(a.title.slice(0, 110))}</a><small> ${esc(a.asin)}${i.market.pt ? "" : ` · ${esc(a.pt)}`}</small></td><td>${soldText(a)}</td><td>${a.price && a.price > 0 ? usd(a.price, 2) : "—"}</td><td>${fmt(a.reviews)}</td><td>${age(a.age)}${newTag(a)}</td></tr>`;
  const full = all.length >= i.stat.listings ? `Xem danh sách đủ ${fmt(all.length)} mẫu tìm thấy` : `Xem ${fmt(all.length)} mẫu bán nhiều nhất trong ${fmt(i.stat.listings)} mẫu tìm thấy`;
  const dropped = i.market.exclude?.length ? ` Đã bỏ ${i.market.exclude.length} mẫu khớp chữ nhưng không đúng ngách.` : "";
  const list = all.length
    ? `<div class="grid">${all.slice(0, 10).map(tile).join("")}</div>${all.length > 10 ? `<details><summary>${full}</summary><p class="mute">Dòng mờ là mẫu bán dưới ${STRONG_SALES} cái/tháng.${dropped}</p><div class="scroll"><table class="samples"><tr><th>Mẫu trên Amazon</th><th>Bán/tháng</th><th>Giá</th><th>Review</th><th>Tuổi</th></tr>${all.map(row).join("")}</table></div></details>` : ""}`
    : "";
  const mine = ownPrice(i);
  const market = marketPrice(i);
  const price = market == null ? "" : ` ${i.phoiPrice ? `${i.phoiPrice.count} mẫu ${esc(i.phoi)} bán tốt ${i.phoiPrice.scope === "niche" ? "đúng ngách này" : "ở mọi ngách"}` : "Mẫu bán tốt"} có giá giữa ${usd(market, 2)}${mine ? `; store đang bán ${esc(i.phoi)} giá ${usd(mine, 2)}` : ""}.`;
  return `<section class="market"><h4><i class="${i.gates.market.state}"></i>Thị trường có nhu cầu không (crawl Amazon)</h4><p>${esc(i.gates.market.note)}.${price}${all.length > 10 ? " Ảnh dưới là 10 mẫu bán nhiều nhất." : ""}</p>${list}</section>`;
}

/** So sức bán hiện tại của cặp với mẫu đứng đầu thị trường. */
function roomLine(i: ScoredIdea): string {
  const own = i.base.find((p) => p.niche === i.niche && p.phoi === i.phoi);
  const lead = i.stat.top.find(measured);
  if (!own || !lead) return "";
  return `<li>Ba tháng gần nhất bạn bán ${fmt(Math.round(own.totals.recentQ / 3))} cái/tháng với ${own.skus.length} mẫu; mẫu bán nhiều nhất đo được trên thị trường: ${soldText(lead)}</li>`;
}

const TAG: Record<IdeaDecision, string> = { "Nên làm": "go", "Test nhỏ": "test", "Chưa đủ căn cứ": "no" };

/** Cặp đang bán không cần quyết "làm hay không" mà cần biết còn đáng đẩy tiếp không. */
export const decisionLabel = (i: ScoredIdea) =>
  i.once ? "Dịp một lần, không thêm mẫu" : i.direction === "them_mau" && i.decision === "Nên làm" ? "Nên thêm mẫu" : i.direction !== "hien_co" ? i.decision
    : { "Nên làm": "Còn tiềm năng", "Test nhỏ": "Có nhu cầu, thị trường nhỏ", "Chưa đủ căn cứ": i.gates.search.state === "fail" ? "Chưa thấy nhu cầu" : "Store bán được, crawl có ít mẫu" }[i.decision];

function ideaCard(i: ScoredIdea, images: Map<string, string>, stopRule = ""): string {
  const keywords = `<div class="scroll"><table><tr><th>Từ khoá</th><th>Lượt tìm lúc tra</th><th>Tháng thường</th><th>Sản phẩm</th><th>Ngày tra</th></tr>${i.keywordInfo.map(keywordRow).join("")}</table></div>`;
  const plan = i.plan.length
    ? `<div class="plan"><div><h4>Triển khai</h4><ol>${i.plan.map((p) => `<li>${esc(p)}</li>`).join("")}</ol>${stopRule ? `<p><b>Khi nào dừng:</b> ${esc(stopRule)}</p>` : ""}</div><div><h4>Rủi ro</h4><p>${esc(i.risk)}</p></div></div>`
    : "";
  return `<article id="${cardId(i)}">
<header><div><h3>${esc(i.niche)} <span>×</span> ${esc(i.phoi)}</h3><p>${DIRECTION_VI[i.direction]}</p></div><b class="tag ${TAG[i.decision]}">${decisionLabel(i)}</b></header>
<p class="why">${esc(i.reason)}</p>
${edgeSection(i)}
<div class="gates">${gate("Số bán của store", i.gates.own, `<ul>${likeLine(i)}${i.base.map(baseLine).join("")}${roomLine(i)}${recordLine("Phôi", i.phoi, i.record.phoi, "ngách")}${recordLine("Ngách", i.niche, i.record.niche, "phôi")}</ul>`)}${i.gates.crowd ? gate("Còn ít người bán không", i.gates.crowd, "") : ""}${gate("Khách có tìm không (Helium 10)", i.gates.search, `${targetTable(i)}${keywords}<p>${esc(seasonText(i))}</p>`)}</div>
${costSection(i)}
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
  const cards = (ideas: ScoredIdea[]) => ideas.map((i) => ideaCard(i, images, d.stopRule)).join("");
  const now = d.ideas.filter((i) => i.direction === "hien_co" || i.direction === "them_mau")
    .sort((a, b) => (b.base[0]?.totals.profit ?? 0) - (a.base[0]?.totals.profit ?? 0));
  const forPhoi = groups(d.ideas.filter((i) => i.direction === "ngach_moi"), (i) => i.phoi.trim().toLowerCase());
  const forNiche = groups(d.ideas.filter((i) => i.direction === "phoi_moi" || i.direction === "ghep_win"), (i) => (i.basedOn[0]?.niche ?? i.niche).trim().toLowerCase());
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
    `<tr><td>${n ? "" : title}</td><td><a href="#${cardId(i)}">${esc(i.niche)} × ${esc(i.phoi)}</a></td><td>${decisionLabel(i)}</td><td>${fmt(i.stat.strong)}</td><td>${marketPrice(i) == null ? "—" : usd(marketPrice(i)!, 2)}</td><td>${ownPrice(i) == null ? "—" : usd(ownPrice(i)!, 2)}</td><td>${fmt(Math.max(0, ...i.keywordInfo.map(usualVolume)))}</td></tr>`).join("");
  const flat = (g: Array<[string, ScoredIdea[]]>) => g.flatMap(([, ideas]) => ideas);
  const rejected = d.rejected.length
    ? `<h2>Đã xét và loại (${d.rejected.length})</h2><div class="box"><ul>${d.rejected.map((r) => `<li><b>${esc(r.niche)} × ${esc(r.phoi)}</b>: ${esc(r.reason)}</li>`).join("")}</ul></div>`
    : "";
  const later = d.later?.length
    ? `<h2>Để sau, còn thiếu thông tin (${d.later.length})</h2><div class="box"><ul>${d.later.map((r) => `<li><b>${esc(r.niche)} × ${esc(r.phoi)}</b>: ${esc(r.reason)}${r.orders ? ` ${laterOrders(r.orders)}` : ""} <b>Còn thiếu:</b> ${esc(r.missing)}</li>`).join("")}</ul></div>`
    : "";
  const stock = d.stock?.length
    ? `<h2>Mẫu đang ra tiền mà hết hoặc sắp hết hàng (${d.stock.length})</h2><div class="box scroll"><table class="num"><tr><th>SKU</th><th>Ngách × phôi</th><th>Việc cần làm</th><th>Kho</th><th>Còn</th><th>Đang về</th><th>Bán 30 ngày</th><th>Lãi/cái</th><th>Tháng thường</th></tr>${d.stock.map((x) => `<tr><td>${esc(x.sku)}</td><td>${esc(x.niche)} × ${esc(x.phoi)}</td><td>${x.kind === "now" ? "Nhập ngay" : "Mùa sau nhập nhiều hơn"}</td><td>${stockState(x)}</td><td>${fmt(x.on + x.held)}</td><td>${fmt(x.inbound)}</td><td>${fmt(x.sold30)}</td><td>${x.perItem == null ? "—" : usd(x.perItem, 2)}</td><td>${x.usual == null ? "—" : fmt(x.usual)}</td></tr>`).join("")}</table></div>`
    : "";
  return `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(d.store)} · Gợi ý R&amp;D</title><style>${CSS}</style></head><body><main>
<h1>${esc(d.store)}: gợi ý R&amp;D</h1>
<p class="mute">Chỉ dùng số bán của ${esc(d.store)} (tới T${d.lastMonth}/${d.year}) và dữ liệu thị trường. Lập ngày ${new Date(d.generatedAt).toLocaleDateString("vi-VN")}.</p>
<p>${fmt(products.length)} SKU: ${count("win")} đang WIN, ${count("win_weak")} win nhưng đang yếu, ${count("profit")} có lãi chưa win, ${count("lose") + count("no_sale")} lỗ hoặc không bán, ${count("new")} mới chưa kết luận.</p>
${d.notes ? `<ol>${noteLines(d.notes).map((x) => `<li>${esc(x)}</li>`).join("")}</ol>` : ""}
${stock}
<h2>Tóm tắt</h2><div class="box scroll"><table class="num toc"><tr><th></th><th>Ngách × phôi</th><th>Kết luận</th><th>Mẫu bán tốt</th><th>Giá thị trường</th><th>Giá store</th><th>Lượt tìm tháng thường</th></tr>${toc("Đang có", now)}${toc("Ngách mới cho phôi", flat(forPhoi))}${toc("Thêm phôi cho ngách đang win", flat(forNiche))}</table></div>
<h2>1. Cái bạn đang có: còn tiềm năng không</h2>${cards(now)}
<h2>2. Ngách mới cho phôi của bạn</h2>${forPhoi.map(([name, ideas]) => phoiHead(name) + cards(ideas)).join("") || "<p>Chưa có ý nào đủ căn cứ.</p>"}
<h2>3. Thêm phôi cho ngách đang win</h2>${forNiche.map(([name, ideas]) => nicheHead(name) + cards(ideas)).join("") || "<p>Chưa có ý nào đủ căn cứ.</p>"}
<h2>Vì sao phôi bán được, hợp với ai</h2><p class="mute">AI viết nháp từ ảnh và số bán của store. R&amp;D sửa lại chỗ chưa đúng.</p>
<div class="box scroll"><table><tr><th>Phôi</th><th>Lý do mua</th><th>Hợp</th><th>Không hợp</th></tr>${d.phoi.map(phoiRow).join("")}</table></div>
<h2>Mọi cặp ngách × phôi đang WIN (${wins.length})</h2>
<div class="box scroll"><table class="num"><tr><th>Ngách</th><th>Phôi</th><th>SKU win/đã test</th><th>Bán</th><th>Lãi</th><th>Lãi/cái</th><th>ROI</th><th>Lãi 3 tháng</th></tr>${wins.map(winRow).join("")}</table></div>
${later}
${rejected}
${d.about ? `<h2>Số liệu lấy từ đâu, đọc thế nào</h2><p>${esc(d.about)}</p>` : ""}
<p class="mute">WIN = bán trên 30, ROI trên 50%, lãi trên $50 và 3 tháng gần nhất còn lãi. “Cả nhóm” là số bán của cả nhóm biến thể, nguồn không tách riêng từng mẫu nên không tính là mẫu bán tốt. Số bán trên Amazon là số Helium 10 và SellerSprite đưa ra. Lượt tìm lúc tra là số Helium 10 ở ngày ghi bên cạnh. Tháng thường là trung vị 12 tháng của SellerSprite; keyword chưa đủ 12 tháng thì để trống và không dùng để chấm.</p>
</main></body></html>`;
}
