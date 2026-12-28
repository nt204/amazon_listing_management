// Soát mâu thuẫn trong một báo cáo R&D trước khi đưa cho team: lời văn chọi với số, ý này chọi với ý kia. Tính thuần, dùng cho mọi store.
// Mỗi luật ở đây là một lỗi đã thật sự lọt ra báo cáo. Gặp lỗi mới thì thêm luật và test, không sửa tay từng câu.
import type { AppReport } from "./app-report";
import { matcher, strayKin, type Demand, type ProductResult } from "./core";
import { splitNiches } from "./history";
import { nicheKey } from "./scan";

export interface Issue { at: string; problem: string }

const LAUNCH = /lên kệ[^.;,]*?tháng (\d{1,2})/i;
/** Kế hoạch đã ghi tháng lên kệ thì thẻ không in thêm mốc tính máy: hai lịch trên một thẻ làm người đọc không biết theo cái nào. */
export const planLaunchMonth = (plan: string[]): number | null => {
  const hit = plan.map((p) => LAUNCH.exec(p)).find(Boolean);
  return hit ? Number(hit[1]) : null;
};

/** Chủ nhật Phục sinh (thuật toán Gregory). */
export function easter(year: number): { month: number; day: number } {
  const a = year % 19; const b = Math.floor(year / 100); const c = year % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return { month: Math.floor(n / 31), day: (n % 31) + 1 };
}
const HOLIDAYS: Array<{ name: RegExp; month: (year: number) => number }> = [
  { name: /valentine/i, month: () => 2 },
  { name: /phục sinh|easter/i, month: (y) => easter(y).month },
  { name: /ngày của mẹ|mother'?s day/i, month: () => 5 },
  { name: /ngày của (?:bố|cha)|father'?s day/i, month: () => 6 },
  { name: /halloween/i, month: () => 10 },
  { name: /lễ tạ ơn|thanksgiving/i, month: () => 11 },
  { name: /giáng sinh|christmas/i, month: () => 12 },
];
/** Đa số mẫu win mất 2–3 tháng mới có đơn đầu, nên dịp phải cách tháng lên kệ ít nhất chừng này tháng. */
export const FIRST_ORDER_MONTHS = 2;
/** "Lên kệ tháng 2 để kịp Phục sinh" trong khi Phục sinh rơi vào tháng 3. Trả về dịp không kịp. */
export function missedOccasion(line: string, now: Date): string | null {
  const launch = LAUNCH.exec(line);
  const goal = /kịp ([^.;]*)/i.exec(line)?.[1];
  if (!launch || !goal) return null;
  const month = Number(launch[1]);
  const year = now.getUTCFullYear() + (month < now.getUTCMonth() + 1 ? 1 : 0);
  const named = HOLIDAYS.filter((h) => h.name.test(goal)).map((h) => ({ name: h.name.exec(goal)![0], month: h.month(year) }));
  const first = /tháng (\d{1,2})/i.exec(goal);
  if (first) named.push({ name: `tháng ${first[1]}`, month: Number(first[1]) });
  return named.find((o) => (o.month - month + 12) % 12 < FIRST_ORDER_MONTHS)?.name ?? null;
}

/** Mẫu vẽ cho một dịp hẹp hơn ngách: lượt tìm của ngách không phải lượt tìm của dịp đó. */
const OCCASIONS: Array<{ vi: string; test: RegExp; en: string }> = [
  { vi: "ngày cưới", test: /ngày cưới|đám cưới|ngày con cưới/i, en: "wedding|bride|bridal" },
  { vi: "ra trường", test: /ra trường|tốt nghiệp/i, en: "graduation|graduate|grad" },
  { vi: "rửa tội", test: /rửa tội/i, en: "baptism|christening" },
  { vi: "nghỉ hưu", test: /nghỉ hưu/i, en: "retirement|retired|retire" },
];
/** Trong số lượt tìm đã cộng, bao nhiêu lượt thật sự nhắc tới dịp mà mẫu đầu tiên được vẽ cho. null = mẫu không gắn dịp hẹp. */
export function occasionDemand(niche: string, plan: string[], demand: Demand | null | undefined): { vi: string; volume: number; total: number } | null {
  // "cùng kiểu với mẫu ra trường đang win" là nói mẫu gốc, không phải dịp của mẫu mới
  const first = (plan.find((p) => /mẫu/i.test(p)) ?? "").replace(/(?:như|cùng kiểu với|cùng bộ với)[^,.;]*đang win/gi, " ");
  const o = OCCASIONS.find((x) => x.test.test(first) && !matcher(x.en)(`${niche} ${demand?.terms.niche.join(" ") ?? ""}`));
  if (!o || !demand) return null;
  const list = [...demand.item.list, ...demand.gift.list];
  const match = matcher(o.en);
  const sum = (l: typeof list) => l.reduce((s, w) => s + w.volume, 0);
  return { vi: o.vi, volume: sum(list.filter((w) => match(w.keyword))), total: sum(list) };
}
export const occasionNote = (o: { vi: string; volume: number } | null): string =>
  o ? `. Riêng câu có nhắc ${o.vi}: ${o.volume.toLocaleString("en-US")} lượt` : "";

/**
 * Mẫu đề xuất hẹp hơn nhóm đã cộng lượt tìm: thiệp cho con trai và con dâu mà in 227.084 lượt của mọi thiệp kỷ niệm cưới (thật ra 2.193).
 * Trả về phần gọi đúng mẫu khi nó chưa tới một nửa; null = hai phần gần như một. enough = riêng phần này đã đạt mức của store chưa.
 */
export function targetShare(targets: Array<{ text: string }> | undefined, demand: Demand | null | undefined): { volume: number; total: number; enough: boolean } | null {
  if (!targets?.length || !demand) return null;
  const match = matcher(targets.map((t) => t.text).join("|"));
  const sum = (l: Array<{ keyword: string; volume: number }>, only: boolean) => l.reduce((s, w) => s + (!only || match(w.keyword) ? w.volume : 0), 0);
  const [item, gift] = [sum(demand.item.list, true), sum(demand.gift.list, true)];
  const total = sum(demand.item.list, false) + sum(demand.gift.list, false);
  return (item + gift) * 2 >= total ? null : { volume: item + gift, total, enough: item >= demand.item.min || gift >= demand.gift.min };
}

/** Số cũ hơn chừng này ngày so với ngày lập thì báo cáo phải nói ra. */
export const STALE_DAYS = 14;
/** Số bán hoặc số thị trường dừng sớm mà phần ghi chú không nhắc tới. */
export function staleSources(r: Pick<AppReport, "year" | "lastMonth" | "openTo" | "marketDate" | "generatedAt" | "notes" | "about">): string[] {
  const said = `${r.notes}\n${r.about ?? ""}`;
  const made = new Date(r.generatedAt).getTime();
  const old = (date: string | number) => Math.floor((made - (typeof date === "number" ? date : Date.parse(date))) / 864e5);
  const sales = old(r.openTo ?? Date.UTC(r.year, r.lastMonth, 0));
  const out: string[] = [];
  if (sales > STALE_DAYS && !/số bán[^.]*(?:dừng|chỉ (?:có )?tới|thiếu)/i.test(said)) out.push(`số bán của store dừng trước ngày lập ${sales} ngày: tải lại, hoặc ghi rõ trong about "số bán dừng ở …"`);
  if (!r.marketDate) out.push("không rõ số thị trường tới ngày nào: chạy sync rồi save lại");
  else if (old(r.marketDate) > STALE_DAYS && !/thị trường[^.]*(?:dừng|chỉ (?:có )?tới|cũ)/i.test(said)) out.push(`số thị trường cũ ${old(r.marketDate)} ngày: chạy sync, hoặc ghi rõ trong about`);
  return out;
}

/** Nhãn khuyên làm tiếp. */
const GO = new Set(["Còn tiềm năng", "Nên thêm mẫu", "Nên làm"]);
/** Lời văn bảo ngừng: "bán nốt", "không vẽ thêm", "dịp … đã qua". Không bắt "không vẽ phù hiệu". */
const STOP = /(?:không|đừng|ngừng|thôi) (?:vẽ|làm|ra|thêm) (?:thêm|mẫu mới|nữa)|bán nốt|dịp[^.;]{0,30}đã qua/i;
/** Dịp chỉ có một lần: 250 năm lập quốc Mỹ (4/7/2026), hoặc tên ngách ghi năm đang hết hay đã hết. */
export const oneTime = (niche: string, now: Date): boolean =>
  /\b250(?:th)?\b|semiquincentennial/i.test(niche) || (niche.match(/\b20\d\d\b/g) ?? []).some((y) => Number(y) <= now.getUTCFullYear());

/** Ghi chú LIMIMA 28/12/2026 là một khối 1.800 ký tự, việc nhập hàng gấp nhất nằm chìm ở giữa. */
const NOTE_LINE = 330, NOTE_LINES = 7;

/** Đoán về kho: "nhiều khả năng do hết hàng", "chưa kiểm kho". Có tồn từng ngày thì phải tra, không đoán. */
const GUESS = /(?:(?:nhiều khả năng|có thể|có lẽ|giống như|chưa chắc|nếu)[^.;]{0,50}(?:hết hàng|hết lô|đứt hàng)|(?:chưa|không|cần|phải) (?:rõ|biết|kiểm|có số)[^.;]{0,50}(?:tồn|kho)|(?:^|[.;] )kiểm (?:tồn|kho))(?!\p{L})/iu;
export const stockGuess = (text: string): string | null => GUESS.exec(text)?.[0] ?? null;

/** Dưới chừng này cái thì lãi mỗi cái chưa đủ để xếp hạng. */
const RANK_MIN = 30;
/** "Lãi mỗi cái cao nhất", "lãi nhất store": câu xếp hạng phải đúng với số từng SKU. Trả về mẫu đứng trên. */
export function wrongTop(text: string, i: Pick<AppReport["ideas"][number], "base">, wins: AppReport["wins"], products: ProductResult[]): string | null {
  const own = new Set((i.base ?? []).map((b) => pair(b.niche, b.phoi)));
  if (!own.size) return null;
  const each = /[^.;]*lãi mỗi cái[^.,;]{0,12}nhất[^.;]*/i.exec(text)?.[0];
  if (each && !/thuộc loại|gần như|vào loại/i.test(each)) {
    const phoi = new Set(i.base.map((b) => b.phoi));
    const top = products.filter((p) => p.totals.q >= RANK_MIN && p.totals.perItem != null && (/store/i.test(each) || phoi.has(p.phoi))).sort((a, b) => b.totals.perItem! - a.totals.perItem!)[0];
    if (top && !own.has(pair(top.niche, top.phoi))) return `lãi mỗi cái cao nhất là ${top.sku} (${top.niche} × ${top.phoi}, ${top.totals.perItem!.toFixed(2)}$)`;
  }
  if (/cặp lãi nhất (?:của )?store/i.test(text)) {
    const top = [...wins].sort((a, b) => b.profit - a.profit)[0];
    if (top && !own.has(pair(top.niche, top.phoi))) return `cặp lãi nhất store là ${top.niche} × ${top.phoi}`;
  }
  return null;
}

const pair = (niche: string, phoi: string) => `${nicheKey(niche)}|${phoi.trim().toLowerCase()}`;

/** Lời của một cặp chưa quyết được, không phải của cặp bị loại. */
const NOT_YET = /để sau|để dành|khi nào có|chưa (?:có|tìm được|rõ) (?:nguồn|xưởng|giá vốn)|chờ (?:có|tìm|hỏi|xưởng)/i;

/** products: số từng SKU, để kiểm câu xếp hạng. Không có thì bỏ qua riêng luật đó. */
export function reviewReport(r: AppReport, products: ProductResult[] = []): Issue[] {
  const issues: Issue[] = [];
  const now = new Date(r.generatedAt);
  const kept = new Map(r.ideas.map((i) => [pair(i.niche, i.phoi), i]));
  for (const problem of staleSources(r)) issues.push({ at: "Cả báo cáo", problem });
  const quoted = new Map<string, string>();
  const dropped = r.rejected.flatMap((x) => splitNiches(x.niche).map((niche) => ({ ...x, niche })));

  for (const i of r.ideas) {
    const at = `${i.niche} × ${i.phoi}`;
    const say = (problem: string) => issues.push({ at, problem });
    const text = [i.reason, i.risk, ...i.plan, i.edge?.seen, i.edge?.gap, i.edge?.ours, i.edge?.worth].filter((t): t is string => Boolean(t));

    // Nhãn và lời văn phải cùng một ý
    const stop = STOP.exec(i.reason)?.[0];
    if (GO.has(i.label) && stop) say(`nhãn "${i.label}" chọi với câu "${stop}": dịp một lần thì ghi "once" cho cặp này, không thì sửa câu`);
    else if (GO.has(i.label) && oneTime(i.niche, now)) say(`nhãn "${i.label}" cho dịp chỉ có một lần: ghi "once" (dịp nào, hết ngày nào)`);

    // Lời khách là bằng chứng của riêng một ý; câu nào dán vào đâu cũng được thì không chứng minh được gì
    for (const q of i.edge?.quotes ?? []) {
      const key = `${q.asin}|${q.text.trim().toLowerCase()}`;
      const first = quoted.get(key);
      if (first) say(`lời khách "${q.text}" đã dùng ở ý ${first}: tìm câu nói đúng về món này, không có thì bỏ trống`);
      else quoted.set(key, at);
    }

    // Đếm nhầm người nhận
    const terms = i.demand?.terms.niche.join("|") ?? "";
    const stray = strayKin(terms, i.niche);
    if (stray.length) say(`chữ dùng để đếm có cả ${stray.join(", ")} — người nhận khác, bỏ khỏi market.text / demandText`);

    // Một thẻ một lịch, và lịch phải kịp
    const launch = planLaunchMonth(i.plan);
    if (launch && i.launch) say(`kế hoạch ghi lên kệ tháng ${launch}, thẻ lại in mốc ${i.launch.by}`);
    // MALFIRST 28/12/2026: 12 ý ghi lên kệ tháng 2 trong khi khay và ornament mất 56 ngày mới vào kho
    const order = i.cost?.facts?.order;
    if (launch && i.direction !== "hien_co" && order?.late === "last" && !/hàng đang có/i.test(i.plan.join(" "))) {
      const vn = (d: string) => d.split("-").reverse().join("/");
      say(`lên kệ tháng ${order.launch} không kịp hàng: phải đặt từ ${vn(order.last)}${order.arrive ? `, nay đặt thì ${vn(order.arrive)} mới vào kho` : ""}. Dời tháng lên kệ, hoặc ghi rõ dùng hàng đang có`);
    }
    for (const p of i.plan) {
      const missed = missedOccasion(p, now);
      if (missed) say(`lên kệ không kịp ${missed}: mẫu mới thường mất 2–3 tháng mới có đơn đầu`);
    }

    for (const t of text) {
      const above = wrongTop(t, i, r.wins ?? [], products);
      if (above) say(`câu xếp hạng sai: ${above}`);
      // Số bán dừng ở lastMonth nên "chỉ bán tới tháng 11" là dữ liệu hết, không phải khách hết
      const until = /chỉ bán từ tháng \S+ tới tháng (\d{1,2})/i.exec(t);
      if (until && Number(until[1]) === r.lastMonth && r.lastMonth < 12) say(`"chỉ bán … tới tháng ${until[1]}": số bán của báo cáo dừng đúng tháng ${r.lastMonth}, chưa biết tháng sau`);
      // "nhiều người gõ nhất trong nhóm" phải đúng với số đã cộng
      const most = /nhiều người (?:gõ|tìm)[^.,;]*nhất/i.exec(t);
      const mine = i.demand?.item.total;
      if (most && mine != null) {
        const more = r.ideas.filter((o) => o !== i && o.phoi === i.phoi && o.like?.name === i.like?.name && (o.demand?.item.total ?? 0) > mine)
          .sort((a, b) => b.demand!.item.total - a.demand!.item.total)[0];
        if (more) say(`"${most[0]}" sai: ${more.niche} có ${more.demand!.item.total.toLocaleString("en-US")} lượt, ý này ${mine.toLocaleString("en-US")}`);
      }
    }
  }

  const longest = Math.max(0, ...r.notes.split("\n").map((x) => x.length));
  if (longest > NOTE_LINE || r.notes.split("\n").length > NOTE_LINES) issues.push({ at: "Ghi chú", problem: `dòng dài nhất ${longest} ký tự: mỗi dòng một việc nên làm, gấp nhất đứng đầu, tối đa ${NOTE_LINES} dòng, mỗi dòng ${NOTE_LINE} ký tự; phần giải thích số liệu để ở "about"` });
  if (r.stock) {
    const places = [["Ghi chú", r.notes], ["Số liệu", r.about ?? ""], ...r.ideas.flatMap((i) => [i.reason, i.risk, ...i.plan].map((t) => [`${i.niche} × ${i.phoi}`, t])), ...r.rejected.map((x) => [`Loại: ${x.niche} × ${x.phoi}`, x.reason])];
    for (const [at, t] of places) { const guess = stockGuess(t); if (guess) issues.push({ at, problem: `đoán về kho ("${guess}"): tồn từng ngày có sẵn, chạy ton rồi ghi điều đã thấy` }); }
  }

  const later = r.later ?? [];
  const waiting = new Set(later.map((x) => pair(x.niche, x.phoi)));
  for (const x of later) {
    const at = `Để sau: ${x.niche} × ${x.phoi}`;
    if (kept.has(pair(x.niche, x.phoi))) issues.push({ at, problem: "vừa nằm trong ý đang giữ vừa nằm trong mục để sau" });
    if (!x.missing?.trim()) issues.push({ at, problem: 'chưa ghi "missing": còn thiếu gì, có rồi thì xét tiếp' });
    const guess = r.stock ? stockGuess(`${x.reason} ${x.missing ?? ""}`) : null;
    if (guess) issues.push({ at, problem: `đoán về kho ("${guess}"): tồn từng ngày có sẵn, chạy ton rồi ghi điều đã thấy` });
  }
  for (const x of dropped) {
    const at = `Loại: ${x.niche} × ${x.phoi}`;
    if (kept.has(pair(x.niche, x.phoi))) issues.push({ at, problem: "vừa nằm trong ý đang giữ vừa nằm trong danh sách loại" });
    if (waiting.has(pair(x.niche, x.phoi))) issues.push({ at, problem: "vừa nằm trong mục để sau vừa nằm trong danh sách loại" });
    const notYet = NOT_YET.exec(x.reason)?.[0];
    if (notYet) issues.push({ at, problem: `lý do "${notYet}" là chưa quyết được, không phải loại: chuyển sang "later" và ghi còn thiếu gì` });
    // Ý mới không bị chấm vì thiếu mẫu bán mạnh, nên đó không thể là lý do loại duy nhất
    if (/(?:không|chưa)[^.,;]{0,20}mẫu[^.,;]{0,25}bán (?:mạnh|tốt|được)|chỉ có một mẫu/i.test(x.reason) && !/đông|kín|gõ|tìm|đắt|giá/i.test(x.reason)) {
      issues.push({ at, problem: "loại chỉ vì chưa thấy mẫu bán mạnh, trong khi ý mới không bị chấm theo số đó — xét lại hoặc ghi lý do khác" });
    }
    const other = /thử (?:làm )?(\S+) trước/i.exec(x.reason)?.[1]?.toLowerCase();
    if (other && dropped.some((o) => o !== x && nicheKey(o.niche) === nicheKey(x.niche) && o.phoi.toLowerCase().includes(other))) {
      issues.push({ at, problem: `bảo thử ${other} trước, nhưng ${other} cho ngách này cũng đã loại` });
    }
  }
  return issues;
}

export const describeIssues = (issues: Issue[]): string => issues.map((x) => `- ${x.at}: ${x.problem}`).join("\n");
