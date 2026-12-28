// Quét chiều còn lại của scan.ts: giữ ngách store đang win, tìm phôi khác cho ngách đó (phôi store có mà chưa ghép, và món store chưa làm bao giờ).
// Tính thuần: không DB, không AI. Kết quả là danh sách để kiểm tiếp, chưa phải ý đã duyệt.
import { ipRiskOf, makerOf } from "../ip-risk";
import { CROWD_LIMIT, ENOUGH_TESTED, measured, oneProductEach, settled, STRONG_SALES, tokens, type DemandRule, type MarketAsin, type PairResult } from "./core";
import { kindOf, UNKNOWN_KIND } from "./niche-kinds";
import { alreadyDone, inPool, isVague, isWin, kindRecord, nicheKey, PAID_ENOUGH, PHOI_MARKET, phoiMarket, poolOf, searchFinder, total, wrongReceiver, yearless, type KeywordRow, type PhoiFamily, type Pool, type ScanItem } from "./scan";

/** Từ chừng này mẫu bán chạy thì coi là ngách này có mua món đó, kể cả khi kho từ khoá chưa có câu nào gọi đúng tên. */
const BUYS_IT = 2;

export interface PhoiScan {
  items: ScanItem[];
  /** Số ngách đang win đã xét, và số cặp rơi ở từng bước. */
  steps: { niches: number; seen: number; done: number; neverWon: number; poorKind: number; crowded: number; noSearch: number; kept: number };
  /** Loại hàng các ngách đang win có mua mà PHOI_MARKET chưa khai báo: máy chưa quét được, phải báo ra. */
  unlisted: Array<{ pt: string; niches: string[] }>;
}

export function scanPhoi(input: {
  pairs: PairResult[]; market: MarketAsin[]; keywords: readonly KeywordRow[]; rule: DemandRule; nicheKinds?: Record<string, string[]>;
  /** Cách khách gọi ngách khi tên ở Bảng mã không phải chữ khách gõ: "slp teacher" → "slp|speech therapist". */
  nicheText?: Record<string, string>;
  paid?: (niche: string, phoi: string) => number; minPaid?: number;
}): PhoiScan {
  const { pairs, market, rule, nicheKinds = {}, nicheText = {}, paid = () => 0, minPaid = PAID_ENOUGH } = input;
  const settledPairs = pairs.filter((p) => settled(p.verdict));
  const overall = settledPairs.length ? settledPairs.filter(isWin).length / settledPairs.length : 0;

  // Mỗi ngách đang win một dòng, nhiều năm cưới gộp làm một; tên lấy theo cặp lãi nhất
  const groups = new Map<string, PairResult[]>();
  for (const p of pairs.filter(isWin)) groups.set(yearless(p.niche), [...(groups.get(yearless(p.niche)) ?? []), p]);
  const niches = Array.from(groups, ([key, wins]) => {
    const name = [...wins].sort((a, b) => b.totals.profit - a.totals.profit)[0].niche;
    const alts = (nicheText[name] ?? name).split("|").map((t) => Array.from(new Set(tokens(t)))).filter((w) => w.length > 0);
    return { key, name, alts, words: Array.from(new Set(tokens(name))), kind: kindOf(name, nicheKinds), winsOn: Array.from(new Set(wins.map((w) => w.phoi))) };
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

  const items: ScanItem[] = [];
  const steps: PhoiScan["steps"] = { niches: niches.length, seen: 0, done: 0, neverWon: 0, poorKind: 0, crowded: 0, noSearch: 0, kept: 0 };
  for (const { phoi, m } of [...own, ...fresh]) {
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
      const id = `${m.pt.join("|")}#${n.key}`;
      const here = seenHere.get(id) ?? look(n, m);
      seenHere.set(id, here);
      if (here.crowd >= CROWD_LIMIT && !sure && !buys) { steps.crowded += 1; continue; }
      const item = total(here.item);
      const gift = total(here.gift);
      const reach = Math.max(item / rule.item, sure ? gift / rule.gift : 0);
      if (reach < 0.2 && here.strongHere < BUYS_IT && !sure && !buys) { steps.noSearch += 1; continue; }
      steps.kept += 1;
      const rate = (like.win + base * ENOUGH_TESTED) / (like.tested + ENOUGH_TESTED);
      const best = [...(!sure || item / rule.item >= gift / rule.gift ? here.item : here.gift)].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k);
      items.push({
        phoi, niche: n.name, kind: n.kind, direction: won ? "ghep_win" : "phoi_moi", like, rate, crowd: here.crowd, item, gift, keywords: best, strong: null, strongHere: here.strongHere,
        paid: orders, winsOn: n.winsOn, lane: buys ? "mua" : known ? "win" : "thu", enough: item >= rule.item || (sure && gift >= rule.gift),
        score: rate * (0.6 + 0.4 * Math.min(1, reach)) * (here.crowd < CROWD_LIMIT ? 1 : 0.7),
      });
    }
  }
  items.sort((a, b) => b.score - a.score || b.item + b.gift - a.item - a.gift);
  return { items, steps, unlisted: unlistedGoods(niches, market) };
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
  return Array.from(by, ([pt, goods]) => ({ pt, niches: Array.from(goods).filter(([, l]) => oneProductEach(l).length >= BUYS_IT).map(([name]) => name) }))
    .filter((x) => x.niches.length > 0).sort((a, b) => b.niches.length - a.niches.length || a.pt.localeCompare(b.pt));
}

/** Cặp ra ở cả hai chiều chỉ giữ bên "thêm phôi": ở đó biết thêm ngách đang win trên phôi nào. */
export function mergeScans(phoi: ScanItem[], niche: ScanItem[]): ScanItem[] {
  const id = (i: ScanItem) => `${i.phoi}|${nicheKey(i.niche)}`;
  const seen = new Set(phoi.map(id));
  return [...phoi, ...niche.filter((i) => !seen.has(id(i)))];
}

/**
 * Lấy `limit` cặp thêm phôi: cặp khách đã mua đứng trước, rồi chia đôi cho phôi store đã có và món mới (bên nào thiếu thì bên kia lấy chỗ).
 * Mỗi ngách tối đa `perNiche` phôi, để một ngách mạnh không chiếm hết.
 */
export function shortlistPhoi(items: ScanItem[], limit = 60, perNiche = 6): ScanItem[] {
  const used = new Map<string, number>();
  const picked = new Set<ScanItem>();
  const take = (from: ScanItem[], max: number) => {
    let n = 0;
    for (const i of from) {
      if (n >= max || picked.size >= limit) break;
      const had = used.get(i.niche) ?? 0;
      if (picked.has(i) || had >= perNiche) continue;
      used.set(i.niche, had + 1);
      picked.add(i);
      n += 1;
    }
  };
  take(items.filter((i) => i.lane === "mua").sort((a, b) => b.paid - a.paid), limit);
  const half = Math.ceil((limit - picked.size) / 2);
  take(items.filter((i) => i.direction === "phoi_moi"), half);
  take(items.filter((i) => i.direction === "ghep_win"), half);
  take(items, limit);
  return Array.from(picked);
}
