// Quét chiều còn lại của scan.ts: giữ ngách store đang win, tìm phôi khác cho ngách đó (phôi store có mà chưa ghép, và món store chưa làm bao giờ).
// Tính thuần: không DB, không AI. Kết quả là danh sách để kiểm tiếp, chưa phải ý đã duyệt.
import { ipRiskOf, makerOf } from "../ip-risk";
import { CROWD_LIMIT, ENOUGH_TESTED, measured, oneProductEach, settled, STRONG_SALES, tokens, type DemandRule, type MarketAsin, type PairResult } from "./core";
import { kindOf, UNKNOWN_KIND } from "./niche-kinds";
import { alreadyDone, inPool, isVague, isWin, kindRecord, nicheKey, PAID_ENOUGH, PHOI_MARKET, phoiMarket, poolOf, searchFinder, total, wrongReceiver, yearless, type KeywordRow, type PhoiFamily, type Pool, type ScanItem } from "./scan";

/** Từ chừng này mẫu bán chạy thì coi là ngách này có mua món đó, kể cả khi kho từ khoá chưa có câu nào gọi đúng tên. */
const BUYS_IT = 1;
/** Món chưa khai báo trong PHOI_MARKET thì cần hai mẫu mới đáng báo. */
const WORTH_LISTING = 2;
/** Món chưa khai báo mà từ chừng này ngách đang win có mua thì quét luôn như món đã khai báo; một ngách thì chỉ báo tên. */
const AUTO_NICHES = 2;
/** Món bán được ở từ chừng này ngách cùng kiểu thì đáng mang sang ngách đang win còn lại; một ngách có thể là tình cờ. */
export const CARRY_NICHES = 2;
/** Và phải bán được ở ít nhất chừng này phần các ngách cùng kiểu: kiểu có 29 ngách thì hai ngách mua chưa nói lên điều gì. */
const CARRY_SHARE = 1 / 3;
/** Tên gom nhiều món hoặc không phải món in: "glass" gồm cả ly lẫn đồ trang trí, "gift basket" là giỏ ghép sẵn. */
const NOT_ONE_GOODS = new Set("gift|gifts|gift set|gift basket|gift box|gift bag|gift wrap paper|wrapping paper|glass|bag|box|jar|set|art|decor|keepsake|cup|bottle|counter|book|cat litter|kit|decoration|other|unknown".split("|"));

export interface UnknownPair { phoi: string; niche: string; gift: number; ask: string[] }
/** Mỗi cặp hỏi tối đa chừng này câu. */
const MAX_ASK = 4;
const callsOf = (nicheText: string) => nicheText.split("|").map((t) => t.replace(/"/g, "").trim().toLowerCase()).filter(Boolean);
const phrases = (calls: string[], say: string[]) => calls.flatMap((c) => say.map((s) => `${c} ${s}`)).slice(0, MAX_ASK);
/** Các câu "ngách + món" phải tra để biết có ai gọi đúng món không. */
export const askPhrases = (nicheText: string, phoi: string): string[] => phrases(callsOf(nicheText), phoiMarket(phoi)?.say ?? [phoi.toLowerCase()]);

export interface PhoiScan {
  items: ScanItem[];
  /** Số ngách đang win đã xét, và số cặp rơi ở từng bước. */
  steps: { niches: number; seen: number; done: number; neverWon: number; poorKind: number; crowded: number; noSearch: number; unknown: number; kept: number };
  /** Phôi đang win, ngách đủ người tìm quà, nhưng kho chưa có câu nào gọi đúng món: chưa biết chứ không phải ít người tìm. Tra bằng lệnh tra-thieu. */
  unknown: UnknownPair[];
  /** Loại hàng PHOI_MARKET chưa khai báo mà từ AUTO_NICHES ngách đang win có mua: đã quét thẳng theo tên loại hàng, có trong items. */
  auto: string[];
  /** Loại hàng chưa khai báo còn lại: chưa quét, phải báo ra. */
  unlisted: Array<{ pt: string; niches: string[] }>;
}

export function scanPhoi(input: {
  pairs: PairResult[]; market: MarketAsin[]; keywords: readonly KeywordRow[]; rule: DemandRule; nicheKinds?: Record<string, string[]>;
  /** Cách khách gọi ngách khi tên ở Bảng mã không phải chữ khách gõ: "slp teacher" → "slp|speech therapist". */
  nicheText?: Record<string, string>;
  paid?: (niche: string, phoi: string) => number; minPaid?: number;
  /** Câu đã tra Helium 10 rồi (kể cả câu không có số): không hỏi lại. */
  asked?: ReadonlySet<string>;
}): PhoiScan {
  const { pairs, market, rule, nicheKinds = {}, nicheText = {}, paid = () => 0, minPaid = PAID_ENOUGH, asked = new Set<string>() } = input;
  const settledPairs = pairs.filter((p) => settled(p.verdict));
  const overall = settledPairs.length ? settledPairs.filter(isWin).length / settledPairs.length : 0;

  // Mỗi ngách đang win một dòng, nhiều năm cưới gộp làm một; tên lấy theo cặp lãi nhất
  const groups = new Map<string, PairResult[]>();
  for (const p of pairs.filter(isWin)) groups.set(yearless(p.niche), [...(groups.get(yearless(p.niche)) ?? []), p]);
  const niches = Array.from(groups, ([key, wins]) => {
    const name = [...wins].sort((a, b) => b.totals.profit - a.totals.profit)[0].niche;
    const alts = (nicheText[name] ?? name).split("|").map((t) => Array.from(new Set(tokens(t)))).filter((w) => w.length > 0);
    return { key, name, calls: callsOf(nicheText[name] ?? name), alts, words: Array.from(new Set(tokens(name))), kind: kindOf(name, nicheKinds), winsOn: Array.from(new Set(wins.map((w) => w.phoi))) };
  }).filter((n) => n.alts.length > 0 && !isVague(n.words) && !ipRiskOf(n.name) && !makerOf(n.name));

  // Phôi store đã làm giữ đúng tên ở Bảng mã; món chưa làm lấy tên chung của loại hàng
  const own = Array.from(new Set(pairs.map((p) => p.phoi))).flatMap((phoi) => { const m = phoiMarket(phoi); return m ? [{ phoi, m }] : []; });
  const made = new Set(own.map((o) => o.m));
  const fresh = PHOI_MARKET.flatMap((m) => (m.fresh && !made.has(m) ? [{ phoi: m.fresh, m }] : []));

  const searched = searchFinder(input.keywords);
  const pools = new Map<PhoiFamily, Pool>();
  const seenHere = new Map<string, ReturnType<typeof look>>();
  /** Số của ngách trên một loại hàng: glass, acrylic, ceramic ornament dùng chung. */
  const look = (n: (typeof niches)[number], m: PhoiFamily) => {
    const pool = pools.get(m) ?? poolOf(market, m.pt);
    pools.set(m, pool);
    const list = oneProductEach(Array.from(new Set(n.alts.flatMap((w) => inPool(pool, w)))));
    const say = m.say.map((s) => tokens(s));
    const item = new Map<string, number>();
    const gift = new Map<string, number>();
    for (const words of n.alts) {
      const f = searched(words, say);
      for (const [k, v] of f.item) item.set(k, v);
      for (const [k, v] of f.gift) gift.set(k, v);
    }
    return { crowd: list.length, strongHere: list.filter((a) => measured(a) && a.sales >= STRONG_SALES).length, item: Array.from(item), gift: Array.from(gift) };
  };

  const lookOnce = (n: (typeof niches)[number], m: PhoiFamily) => {
    const id = `${m.pt.join("|")}#${n.key}`;
    const here = seenHere.get(id) ?? look(n, m);
    seenHere.set(id, here);
    return here;
  };

  // Tên trùng một họ phôi đã khai báo ("coffee mug" thuộc mug) thì họ đó đã quét rồi
  const extra = unlistedGoods(niches, market).filter((u) => !NOT_ONE_GOODS.has(u.pt) && !phoiMarket(u.pt));
  const auto = extra.filter((u) => u.niches.length >= AUTO_NICHES);
  const open = auto.map((u) => ({ phoi: u.pt, m: { test: /$^/, pt: [u.pt], say: [u.pt], fresh: u.pt } as PhoiFamily, only: new Set(u.niches) }));

  /** "Chủ đề khác" gồm những thứ không giống nhau nên không dùng làm bằng chứng. Ngách cùng kiểu (theo nghĩa) mà món này đang bán được và còn ít người bán. */
  const soldNear = (n: (typeof niches)[number], m: PhoiFamily): string[] => {
    if (n.kind === UNKNOWN_KIND || /khác/.test(n.kind)) return [];
    const like = niches.filter((o) => o.key !== n.key && o.kind === n.kind);
    if (like.length < CARRY_NICHES) return [];
    const sold = like.filter((o) => { const there = lookOnce(o, m); return there.strongHere >= BUYS_IT && there.crowd < CROWD_LIMIT; });
    return sold.length >= Math.max(CARRY_NICHES, like.length * CARRY_SHARE) ? sold.map((o) => o.name) : [];
  };

  const items: ScanItem[] = [];
  const steps: PhoiScan["steps"] = { niches: niches.length, seen: 0, done: 0, neverWon: 0, poorKind: 0, crowded: 0, noSearch: 0, unknown: 0, kept: 0 };
  const unknown: UnknownPair[] = [];
  const carried = new Set<string>();
  const wins = (phoi: string) => pairs.filter((p) => p.phoi === phoi && isWin(p)).length;
  own.sort((a, b) => wins(b.phoi) - wins(a.phoi));
  for (const { phoi, m, only } of [...own, ...fresh, ...open] as Array<{ phoi: string; m: PhoiFamily; only?: Set<string> }>) {
    const mine = pairs.filter((p) => p.phoi === phoi);
    const tested = mine.filter((p) => settled(p.verdict));
    const won = tested.filter(isWin).length;
    const base = (won + overall * ENOUGH_TESTED) / (tested.length + ENOUGH_TESTED);
    const record = kindRecord(tested, nicheKinds);
    const done = mine.map((p) => ({ key: yearless(p.niche), words: Array.from(new Set(tokens(p.niche))) }));
    for (const n of niches) {
      if (wrongReceiver(m, n.name)) continue;
      steps.seen += 1;
      if (alreadyDone(done, n)) { steps.done += 1; continue; }
      const orders = paid(n.name, phoi);
      const buys = orders >= minPaid;
      // Phôi đã thử đủ nhiều ngách mà chưa ngách nào win thì ngách đang win cũng khó cứu
      if (tested.length >= ENOUGH_TESTED && !won && !buys) { steps.neverWon += 1; continue; }
      const like = record.get(n.kind) ?? { win: 0, tested: 0 };
      const known = like.tested >= ENOUGH_TESTED && n.kind !== UNKNOWN_KIND;
      if (known && like.win * 2 < like.tested && !buys) { steps.poorKind += 1; continue; }
      const sure = known && like.win * 4 >= like.tested * 3;
      const here = lookOnce(n, m);
      // Đã đông: chỉ giữ khi phôi cũng đang win (ngách ở đây luôn đang win), để thử một mẫu
      if (here.crowd >= CROWD_LIMIT && !won && !sure && !buys) { steps.crowded += 1; continue; }
      const item = total(here.item);
      const gift = total(here.gift);
      const reach = Math.max(item / rule.item, sure ? gift / rule.gift : 0);
      // Mang sang thì chính ngách này phải có người tìm: đúng món, hoặc đủ người tìm quà (user chốt 30/12/2026)
      const wanted = item >= rule.item * 0.2 || gift >= rule.gift;
      const near = wanted && here.strongHere < BUYS_IT && here.crowd < CROWD_LIMIT ? soldNear(n, m) : [];
      // Nhiều phôi cùng loại hàng (thẻ gỗ, thẻ 3D, thẻ quilling) thì mỗi ngách chỉ mang sang một, phôi đứng trước là phôi store hay win hơn
      const once = `${m.pt.join("|")}#${n.key}`;
      const carry = near.length >= CARRY_NICHES && !carried.has(once);
      if (carry) carried.add(once);
      // Món chưa khai báo chỉ xét ngách có mua nó, hoặc ngách được mang sang
      if (only && !only.has(n.name) && !carry) { steps.noSearch += 1; continue; }
      if (reach < 0.2 && here.strongHere < BUYS_IT && !sure && !buys && !carry) {
        const ask = won && !here.item.length && gift >= rule.gift ? phrases(n.calls, m.say).filter((k) => !asked.has(k)) : [];
        if (ask.length) { steps.unknown += 1; unknown.push({ phoi, niche: n.name, gift, ask }); } else steps.noSearch += 1;
        continue;
      }
      steps.kept += 1;
      const rate = (like.win + base * ENOUGH_TESTED) / (like.tested + ENOUGH_TESTED);
      const best = [...(!sure || item / rule.item >= gift / rule.gift ? here.item : here.gift)].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k);
      items.push({
        phoi, niche: n.name, kind: n.kind, direction: won ? "ghep_win" : "phoi_moi", like, rate, crowd: here.crowd, item, gift, keywords: best, strong: null, strongHere: here.strongHere,
        paid: orders, winsOn: n.winsOn, ...(carry ? { soldAt: near } : {}), lane: buys ? "mua" : known ? "win" : "thu", enough: item >= rule.item || (sure && gift >= rule.gift),
        score: rate * (0.6 + 0.4 * Math.min(1, reach)) * (here.crowd < CROWD_LIMIT ? 1 : 0.7),
      });
    }
  }
  items.sort((a, b) => b.score - a.score || b.item + b.gift - a.item - a.gift);
  return { items, steps, unknown: unknown.sort((a, b) => b.gift - a.gift), auto: auto.map((u) => u.pt), unlisted: extra.filter((u) => u.niches.length < AUTO_NICHES) };
}

function unlistedGoods(niches: Array<{ name: string; alts: string[][] }>, market: MarketAsin[]): PhoiScan["unlisted"] {
  const listed = new Set(PHOI_MARKET.flatMap((m) => m.pt));
  const by = new Map<string, Map<string, MarketAsin[]>>();
  for (const a of market) {
    if (listed.has(a.pt) || a.sales < STRONG_SALES || !measured(a)) continue;
    const words = new Set(tokens(`${a.title} ${a.niche}`));
    for (const n of niches) {
      if (!n.alts.some((alt) => alt.every((w) => words.has(w)))) continue;
      const goods = by.get(a.pt) ?? new Map<string, MarketAsin[]>();
      goods.set(n.name, [...(goods.get(n.name) ?? []), a]);
      by.set(a.pt, goods);
    }
  }
  return Array.from(by, ([pt, goods]) => ({ pt, niches: Array.from(goods).filter(([, l]) => oneProductEach(l).length >= WORTH_LISTING).map(([name]) => name) }))
    .filter((x) => x.niches.length > 0).sort((a, b) => b.niches.length - a.niches.length || a.pt.localeCompare(b.pt));
}

/** Cặp ra ở cả hai chiều chỉ giữ bên "thêm phôi": ở đó biết thêm ngách đang win trên phôi nào. */
export function mergeScans(phoi: ScanItem[], niche: ScanItem[]): ScanItem[] {
  const id = (i: ScanItem) => `${i.phoi}|${nicheKey(i.niche)}`;
  const seen = new Set(phoi.map(id));
  return [...phoi, ...niche.filter((i) => !seen.has(id(i)))];
}
