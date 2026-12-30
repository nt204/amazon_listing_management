// Gộp phần làm thêm vào báo cáo đang dùng, và so hai bản báo cáo. Tính thuần: không DB, không AI.
import type { AppReport } from "./app-report";
import { pairId, splitNiches } from "./history";
import { nicheKey, phoiMarket } from "./scan";

/** Đánh dấu mọi ý mới của bản nháp là gợi ý, trước khi gộp vào báo cáo đang dùng. */
export const asTips = (draft: AppReport, at = new Date().toISOString()): AppReport => ({ ...draft, ideas: draft.ideas.map((i) => (i.direction === "hien_co" ? i : { ...i, tip: true, tipAt: i.tipAt ?? at })) });

type Pair = { niche: string; phoi: string };
const idOf = (p: Pair) => pairId(p.phoi, nicheKey(p.niche));

/** Ý, cặp để sau và cặp bỏ mới được nối vào sau; phần cũ giữ nguyên. Cặp nào được giữ thành ý thì rời khỏi mục để sau và mục bỏ. */
export function mergeReports(live: AppReport, extra: AppReport): { report: AppReport; added: Pair[] } {
  // Ý thêm mẫu nói đủ hơn dòng "đang bán" của cùng cặp nên thay chỗ nó
  const more = new Set(extra.ideas.filter((i) => i.direction === "them_mau").map(idOf));
  const old = live.ideas.filter((i) => !(i.direction === "hien_co" && more.has(idOf(i))));
  const have = new Set(old.map(idOf));
  const fresh = extra.ideas.filter((i) => i.direction !== "hien_co" && !have.has(idOf(i)));
  const ideas = [...old, ...fresh];
  const kept = new Set(ideas.map(idOf));
  const add = <T extends Pair>(old: T[], more: T[]) => {
    const seen = new Set(old.map(idOf));
    return [...old, ...more.filter((x) => !seen.has(idOf(x)))].filter((x) => !kept.has(idOf(x)));
  };
  const later = add(live.later ?? [], extra.later ?? []);
  const waiting = new Set(later.map(idOf));
  const phoi = new Set(live.phoi.map((p) => p.phoi));
  return {
    report: {
      ...live, ideas, later,
      phoi: [...live.phoi, ...extra.phoi.filter((p) => !phoi.has(p.phoi))],
      rejected: add(live.rejected, extra.rejected).filter((x) => splitNiches(x.niche).length > 1 || !waiting.has(idOf(x))),
    },
    added: fresh.map(({ niche, phoi: p }) => ({ niche, phoi: p })),
  };
}

const goodsOf = (p: Pair) => `${phoiMarket(p.phoi)?.fresh ?? p.phoi}|${nicheKey(p.niche)}`;
/** Ý mới trùng ngách và trùng loại món với ý của store khác. Chỉ để người duyệt biết, AI không dùng làm bằng chứng. */
export function sameElsewhere(pairs: Pair[], others: Array<Pair & { store: string }>): Array<Pair & { store: string }> {
  return pairs.flatMap((p) => others.filter((o) => goodsOf(o) === goodsOf(p)).map((o) => ({ ...p, store: o.store })));
}

const canon = (x: unknown): unknown => Array.isArray(x) ? x.map(canon)
  : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, canon(v)])) : x;
/** Phần nào của báo cáo khác nhau; rỗng = hai bản y hệt. */
export function reportDiff(a: AppReport, b: AppReport): string[] {
  const [x, y] = [a, b].map((r) => canon(JSON.parse(JSON.stringify(r))) as Record<string, unknown>);
  return Array.from(new Set([...Object.keys(x), ...Object.keys(y)])).filter((k) => JSON.stringify(x[k]) !== JSON.stringify(y[k]));
}
