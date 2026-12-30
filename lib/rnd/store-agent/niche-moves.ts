// Ý nằm nhầm ngách của team khác thì chuyển cặp ngách × phôi sang một store của team giữ ngách, AI xét lại theo số của store nhận.
// Chỉ chuyển cặp và số thị trường, không mang SKU, giá vốn hay kết quả bán của store cũ. Tính thuần: không DB, không file.
import { phoiMarket, nicheKey, type ScanItem } from "./scan";

export interface NicheMove { from: string; to: string; niche: string; phoi: string; at: string; seen: Pick<ScanItem, "crowd" | "item" | "gift" | "keywords" | "strong" | "strongHere"> }
export interface Receiver {
  store: string;
  /** Ý đang có trên app, và cặp store đang bán. */
  has: Array<{ niche: string; phoi: string }>;
  /** Cặp AI hoặc team của store này đã bỏ. */
  dropped: Array<{ niche: string; phoi: string }>;
  /** Danh sách quét gần nhất và các phôi store đã làm. */
  scan: Array<{ niche: string; phoi: string }>; makes: string[];
}

/** Tên chung của món: "11oz ceramic mug" và "mug" là một, quả kính và quả mica cũng là một. */
export const goodsName = (phoi: string) => phoiMarket(phoi)?.fresh ?? phoi;
export const goodsKey = (p: { niche: string; phoi: string }) => `${goodsName(p.phoi)}|${nicheKey(p.niche)}`;

/** Chọn store nhận: chưa bỏ cặp này, rồi store đang có cặp trong danh sách quét, store làm được phôi, store bán nhiều thứ cho ngách đó. */
export function receiverOf(pair: { niche: string; phoi: string }, stores: Receiver[]): { to: string } | { skip: string } {
  const key = goodsKey(pair);
  const owner = stores.find((s) => s.has.some((p) => goodsKey(p) === key));
  if (owner) return { skip: `${owner.store} đã có` };
  const open = stores.filter((s) => !s.dropped.some((p) => goodsKey(p) === key));
  if (!open.length) return { skip: "các store của team đã xét và bỏ" };
  const score = (s: Receiver) => (s.scan.some((p) => goodsKey(p) === key) ? 1e6 : 0) + (s.makes.some((m) => goodsName(m) === goodsName(pair.phoi)) ? 1e5 : 0)
    + [...s.scan, ...s.has].filter((p) => nicheKey(p.niche) === nicheKey(pair.niche)).length;
  return { to: [...open].sort((a, b) => score(b) - score(a))[0].store };
}

/** Dòng quét cho cặp được chuyển tới. Store đã có cặp đó trong danh sách quét thì dùng số của chính store. */
export function movedItem(move: NicheMove, own: ScanItem[], fill: (phoi: string) => Pick<ScanItem, "kind" | "paid" | "source">): ScanItem {
  const same = own.filter((i) => i.direction !== "them_mau" && goodsKey(i) === goodsKey(move));
  const mine = same.find((i) => i.phoi === move.phoi) ?? same.sort((a, b) => b.score - a.score)[0];
  if (mine) return Object.assign(mine, { movedFrom: move.from });
  const phoi = goodsName(move.phoi);
  return { ...move.seen, ...fill(phoi), phoi, niche: move.niche, direction: "phoi_moi", like: { win: 0, tested: 0 }, rate: 0, lane: "thu", enough: true, score: 0, movedFrom: move.from };
}
