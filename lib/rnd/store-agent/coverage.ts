// Khép vòng quét → xét → báo cáo: cặp nào `quet` đưa ra cũng phải có quyết định (giữ, bỏ kèm lý do, để sau) thì mới được đưa báo cáo lên app.
import type { AppReport } from "./app-report";
import { designClosed, pairId, splitNiches, type HistoryRow } from "./history";
import { CROWD_LIMIT, ENOUGH_TESTED, type DemandRule } from "./core";
import { UNKNOWN_KIND } from "./niche-kinds";
import { nicheKey, PAID_ENOUGH, phoiMarket, type ScanItem } from "./scan";
import { askPhrases, type UnknownPair } from "./scan-phoi";

/** Món mới có từ chừng này mẫu bán chạy thì ngách đang win có mua món đó. */
const STRONG_ENOUGH = 1;
/** Từng này mẫu đúng món bán chạy thì chắc chắn có người tìm, dù kho từ khoá chưa có số. */
const MANY_STRONG = 3;

/**
 * Cặp đáng tốn công AI: còn ít người bán VÀ có một bằng chứng: kiểu ngách store win từ 3/4 (đủ lượt tìm), khách đã gõ rồi mua, ngách đang win có mua đúng món đó,
 * hoặc kiểu ngách store chưa thử đủ mà đủ lượt tìm và đã thấy có người mua: chỉ có người tìm thì chưa đủ (user chốt 30/12/2026).
 * Mức lượt tìm "đạt một là đủ" (đúng món, hoặc tìm quà): tìm quà chỉ được tính khi cũng có người gọi đúng món, từ 1/5 mức (mixed).
 * Ngách đang win chưa ai bán mạnh món đó nhưng ít nhất hai ngách cùng kiểu đang mua, còn ít người bán: mang sang thử (user chốt 30/12/2026).
 * Đã đông thì chỉ giữ cặp ngách đang win × phôi đang win, để thử một mẫu (user chốt 29/12/2026).
 * Nhóm cuối là để mở rộng: mẫu đầu chỉ win 9–15%, còn kiểu ngách từ 3/4 win 65/105 (đo 28/12/2026 trên 7 store), nên cổng "store đang có" của nó luôn yếu và nhãn cao nhất là Test nhỏ.
 */
export function hasEvidence(i: ScanItem, minPaid = PAID_ENOUGH): boolean {
  if (i.crowd >= CROWD_LIMIT) return i.direction === "ghep_win" && (i.enough || (i.strongHere ?? 0) >= STRONG_ENOUGH);
  const kindWins = i.enough && i.like.tested >= ENOUGH_TESTED && i.like.win * 4 >= i.like.tested * 3;
  const untried = (i.enough || i.mixed) && (i.like.tested < ENOUGH_TESTED || i.kind === UNKNOWN_KIND) && ((i.strongHere ?? 0) >= STRONG_ENOUGH || (i.strong ?? 0) >= STRONG_ENOUGH || i.paid > 0);
  return kindWins || untried || Boolean(i.soldAt?.length) || i.paid >= minPaid || (i.direction !== "ngach_moi" && (i.strongHere ?? 0) >= STRONG_ENOUGH);
}

/**
 * Ý mới phải có người tìm, cùng mức với vòng quét: gọi đúng món từ 1/5 mức, hoặc tìm quà đạt mức.
 * Không đủ lượt tìm thì chỉ giữ khi người mua đã rõ: đơn của store, kiểu ngách win từ 3/4, hoặc nhiều mẫu đúng món bán chạy.
 */
export const hasSearchers = (d: { item: number; gift: number }, rule: DemandRule, sure: { paid: number; proven: boolean; strong: number }): boolean =>
  d.item >= rule.item * 0.2 || d.gift >= rule.gift || sure.proven || sure.paid >= PAID_ENOUGH || sure.strong >= MANY_STRONG;

/** Từ chừng này lượt/tháng mới coi là có người gọi đúng món. */
const ASKED_FOR = 100;
/**
 * Cặp yếu chưa ai tra câu "ngách + món": phải tra rồi mới biết là yếu thật. Kho trống không có nghĩa là không ai tìm
 * (đo 30/12/2026: 40/105 cặp yếu lấy mẫu ở 3 store có người gọi đúng món khi tra Helium 10).
 */
export function askWeak(weak: ScanItem[], nicheText: Record<string, string>, asked: ReadonlySet<string>): UnknownPair[] {
  return weak.filter((i) => i.item < ASKED_FOR).map((i) => ({ phoi: i.phoi, niche: i.niche, gift: i.gift, ask: askPhrases(nicheText[i.niche] ?? i.niche, i.phoi).filter((k) => !asked.has(k)) })).filter((u) => u.ask.length > 0);
}

/**
 * Cặp đáng tốn công AI (user chốt 30/12/2026: chỉ làm nhóm này). Đủ người tìm, và có người gọi đúng món, hoặc khách của store đã mua, hoặc kiểu ngách win từ 3/4.
 * Chỉ có lượt tìm quà chung ("gifts for wife") thì phôi nào cũng đạt: hai đợt đầu của MALFIRST chỉ 2/127 cặp như vậy ra ý dùng được, nhóm này 13/79.
 */
export function worthAi(i: ScanItem, rule: DemandRule, minPaid = PAID_ENOUGH): boolean {
  if (i.direction === "them_mau" || i.reopened || i.waiting || i.paid >= minPaid) return true;
  const proven = i.like.tested >= ENOUGH_TESTED && i.like.win * 4 >= i.like.tested * 3;
  return proven || (i.item >= ASKED_FOR && hasSearchers(i, rule, { paid: i.paid, proven, strong: i.strongHere ?? 0 }));
}

/** Gộp theo ngách: glass, acrylic, ceramic ornament của cùng một ngách chỉ phải nghĩ một lần. */
export function byNiche(items: ScanItem[]): ScanItem[][] {
  const groups = new Map<string, ScanItem[]>();
  for (const i of items) groups.set(nicheKey(i.niche), [...(groups.get(nicheKey(i.niche)) ?? []), i]);
  return Array.from(groups.values());
}

type Decided = Pick<AppReport, "ideas" | "rejected" | "later">;

/** Các cặp ở danh sách quét chưa ai quyết. `history` là quyết định ghi bằng `danh-dau` hoặc do team bấm trên app. */
export function undecided(top: ScanItem[], report: Decided, history: Map<string, HistoryRow>, now = new Date()): ScanItem[] {
  const rows = [
    ...[...report.ideas, ...(report.later ?? [])].map((x) => ({ phoi: x.phoi, niche: x.niche })),
    ...report.rejected.flatMap((x) => splitNiches(x.niche).map((niche) => ({ phoi: x.phoi, niche }))),
    ...Array.from(history.values()).filter((r) => r.status !== "new" && r.status !== "proposed").map((r) => ({ phoi: r.phoi, niche: r.niche_key })),
  ];
  const exact = new Set(rows.map((r) => pairId(r.phoi, nicheKey(r.niche))));
  // Món store chưa làm thì `quet` gọi bằng tên chung ("mug"), còn báo cáo ghi tên phôi cụ thể ("11oz ceramic mug")
  const byGoods = new Set(rows.map((r) => `${phoiMarket(r.phoi)?.fresh ?? r.phoi}|${nicheKey(r.niche)}`));
  // Cặp đang win nằm sẵn trong báo cáo và trong Bảng mã nên chỉ ý "thêm mẫu" và lý do bỏ của đúng hướng này mới tính là đã quyết
  const more = new Set(report.ideas.filter((x) => x.direction === "them_mau").map((x) => pairId(x.phoi, nicheKey(x.niche))));
  const designDone = (i: ScanItem) => { const id = pairId(i.phoi, nicheKey(i.niche)); return more.has(id) || designClosed(history.get(id), now); };
  return top.filter((i) => i.direction === "them_mau" ? !designDone(i) : !exact.has(pairId(i.phoi, nicheKey(i.niche))) && !(i.direction === "phoi_moi" && byGoods.has(`${i.phoi}|${nicheKey(i.niche)}`)));
}

export const DIRECTIONS = { ngach_moi: "ngách mới cho phôi đang có", ghep_win: "ghép ngách win với phôi win", phoi_moi: "thêm phôi cho ngách đang win", them_mau: "thêm mẫu cho cặp đang win" } as const;

/** "còn 12/160 cặp chưa quyết: ngách mới cho phôi đang có 5, thêm phôi cho ngách đang win 7" */
export function coverageLine(open: ScanItem[], total: number): string {
  const by = Object.entries(DIRECTIONS).map(([d, name]) => [name, open.filter((i) => i.direction === d).length] as const).filter(([, n]) => n);
  return `còn ${open.length}/${total} cặp máy đưa ra chưa quyết${by.length ? `: ${by.map(([name, n]) => `${name} ${n}`).join(", ")}` : ""}`;
}
