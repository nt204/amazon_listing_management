// Chia báo cáo của một store thành hai mục FBA và FBM theo số bán thật của từng kênh. Tính thuần: không DB, không AI.
// Lời AI viết giữ nguyên; số bán, thành tích, P/L tính lại theo kênh.
import type { AppIdea, AppPair, AppReport } from "./app-report";
import { decideIdea, likeGate, ownGate, pairsOf, phoiPrice, proven, sameKind, trackRecord, type PairResult, type ProductResult, type Verdict } from "./core";
import { addSold, plPlan, type Sold } from "./phoi-facts";

export type Channel = "FBA" | "FBM";
const CHANNELS: Channel[] = ["FBA", "FBM"];
type Pair = { niche: string; phoi: string };
const low = (s: string) => s.trim().toLowerCase();
const isOwn = (i: Pick<AppIdea, "direction">) => i.direction === "hien_co" || i.direction === "them_mau";

/** Kênh của một ý. Cặp đang bán: mọi kênh đang win, không thì kênh bán nhiều nhất. Ý mới: kênh đang win phôi đó; cả hai cùng win (hoặc chưa kênh nào) thì theo kênh lãi nhất của cặp gốc. */
export function channelsOf(idea: Pick<AppIdea, "direction" | "niche" | "phoi"> & { base: Pair[] }, pairs: Record<Channel, PairResult[]>): Channel[] {
  const find = (c: Channel, p: Pair) => pairs[c].find((x) => x.niche === low(p.niche) && x.phoi === low(p.phoi));
  const best = (score: (c: Channel) => number): Channel[] => { const [a, b] = CHANNELS.map(score); return a === b ? [] : [a > b ? "FBA" : "FBM"]; };
  if (isOwn(idea)) {
    const win = CHANNELS.filter((c) => find(c, idea)?.verdict === "win");
    if (win.length) return win;
    const sold = best((c) => find(c, idea)?.totals.q ?? 0);
    if (sold.length) return sold;
  }
  for (const test of [(p: PairResult) => p.verdict === "win", (p: PairResult) => p.totals.q > 0]) {
    const on = CHANNELS.filter((c) => pairs[c].some((p) => p.phoi === low(idea.phoi) && test(p)));
    if (on.length === 1) return on;
    if (on.length === 2) break;
  }
  for (const b of idea.base) { const on = best((c) => find(c, b)?.totals.profit ?? 0); if (on.length) return on; }
  return [...CHANNELS];
}

const pairOf = (p: PairResult): AppPair => ({
  niche: p.niche, phoi: p.phoi, verdict: p.verdict, skus: p.skus.length, tested: p.tested, winSkus: p.winSkus, q: p.totals.q, profit: p.totals.profit,
  perItem: p.totals.perItem, roi: p.totals.roi, price: p.totals.price, recentQ: p.totals.recentQ, recentProfit: p.totals.recentProfit,
});
/** Câu kho và câu đơn quảng cáo được nối sau câu chấm điểm, giữ lại khi chấm lại. Kho chỉ có ở FBA. */
const STOCK = /\. (Kho \d{2}\/\d{2}: .*?Bán [\d,.]+ cái trong 30 ngày (?:trước khi hết|gần nhất còn hàng))/, PAID = /\. (Khách gõ đúng nhóm này rồi mua .*)$/;

/** Câu xếp hạng cả store ("cặp lãi nhất store") không còn chắc đúng trong một kênh. */
const RANKED = /[^.!?]*\b(?:nhất|nhì) (?:của )?(?:cả )?store\b[^.!?]*[.!?]?\s*/gi;
/** Dòng ghi chú có nêu SKU thì chỉ giữ ở kênh có SKU đó. */
export function notesFor(notes: string, mine: Set<string>, others: Set<string>): string {
  return notes.split("\n").filter((l) => { const codes = l.toUpperCase().match(/[A-Z0-9-]{6,}/g) ?? []; return codes.some((c) => mine.has(c)) || !codes.some((c) => others.has(c)); }).join("\n");
}

export interface SplitInput { products: ProductResult[]; /** Sổ tháng đã chốt của đúng kênh, theo SKU viết hoa. */ sold: Map<string, Sold>; lastMonth: number; openTo: string | null; nicheKinds: Record<string, string[]> }

export function splitReport(live: AppReport, name: string, channel: Channel, input: Record<Channel, SplitInput>): AppReport {
  const pairs = { FBA: pairsOf(input.FBA.products, input.FBA.lastMonth), FBM: pairsOf(input.FBM.products, input.FBM.lastMonth) };
  const own = pairs[channel], { products, sold, lastMonth, openTo, nicheKinds } = input[channel];
  const find = (p: Pair) => own.find((x) => x.niche === low(p.niche) && x.phoi === low(p.phoi));
  const soldOf = (match: (p: ProductResult) => boolean) => addSold(products.filter(match).flatMap((p) => sold.get(p.sku.toUpperCase()) ?? []));
  const ideas = live.ideas.filter((i) => channelsOf(i, pairs).includes(channel)).map((i): AppIdea => {
    const base = i.base.map(find).filter((p): p is PairResult => p != null);
    const record = { phoi: trackRecord(own, "phoi", i.phoi), niche: trackRecord(own, "niche", i.niche) };
    const names = i.like && nicheKinds[i.like.name];
    const like = names ? sameKind(own, i.like!.name, names, i.niche, i.phoi) : i.like;
    const expand = i.direction === "ngach_moi" ? record.phoi : i.direction === "phoi_moi" ? record.niche : undefined;
    const raw = i.direction === "cuu_idea" || i.direction === "kham_pha" || !base.length ? i.gates.own : ownGate(base, expand, record.phoi);
    const gate = raw.state === "fail" || !like || raw === i.gates.own ? raw : likeGate(like, i.direction === "them_mau" ? "mẫu" : "ngách");
    const tail = gate === i.gates.own ? "" : [channel === "FBA" && STOCK.exec(i.gates.own.note)?.[1], PAID.exec(i.gates.own.note)?.[1]].filter(Boolean).map((t) => `. ${t}`).join("");
    const note = gate === i.gates.own && channel === "FBM" ? gate.note.replace(STOCK, "") : gate.note + tail;
    const gates = { ...i.gates, own: { ...gate, note } };
    const price = find(i)?.totals.price ?? phoiPrice(own, i.phoi) ?? null;
    // Điểm không đổi thì giữ nhãn cũ: nhãn còn tính cả những điều báo cáo không lưu lại
    const decision = gate.state === i.gates.own.state && proven(like) === proven(i.like) ? i.decision : decideIdea(gates, i.direction === "hien_co" || proven(like));
    const facts = i.cost?.facts;
    const cost = channel === "FBA" || !i.cost ? i.cost : { ...i.cost, lots: [], trial: null, ...(facts && { facts: { ...facts, fee: null, lead: null, order: null, plan: plPlan({
      year: live.year, running: i.direction === "hien_co", pair: soldOf((p) => p.niche === low(i.niche) && p.phoi === low(i.phoi)), phoi: soldOf((p) => p.phoi === low(i.phoi)),
      ownPrice: price, marketPrice: i.phoiPrice?.mid ?? i.marketPrice ?? i.anyPrice ?? null, fba: null, fbm: true, quote: null, openMonth: openTo ? lastMonth : null }) } }) };
    const reason = isOwn(i) && find(i) && own[0] !== find(i) ? i.reason.replace(RANKED, "").trim() || i.reason : i.reason;
    return { ...i, reason, base: base.map(pairOf), record, like, gates, decision, label: decision === i.decision ? i.label : decision, ownPrice: price, ...(cost ? { cost } : {}) };
  });
  const skus = (c: Channel) => new Set(input[c].products.map((p) => p.sku.toUpperCase()));
  const count = (v: Verdict) => products.filter((p) => p.verdict === v).length;
  const used = new Set(ideas.map((i) => low(i.phoi)));
  const here = (p: Pair) => channelsOf({ ...p, direction: "ngach_moi", base: [] }, pairs).includes(channel);
  return {
    ...live, store: name, lastMonth, openTo, ideas, notes: notesFor(live.notes, skus(channel), skus(channel === "FBA" ? "FBM" : "FBA")),
    products: { total: products.length, win: count("win"), win_weak: count("win_weak"), profit: count("profit"), new: count("new"), lose: count("lose"), no_sale: count("no_sale"), past: count("past") },
    phoi: live.phoi.filter((p) => used.has(low(p.phoi))), wins: own.filter((p) => p.verdict === "win").map(pairOf),
    later: (live.later ?? []).filter(here), rejected: live.rejected.filter(here), stock: channel === "FBA" ? live.stock : null,
  };
}
