// Khép vòng quét → xét → báo cáo: cặp nào `quet` đưa ra cũng phải có quyết định (giữ, bỏ kèm lý do, để sau) thì mới được đưa báo cáo lên app.
import type { AppReport } from "./app-report";
import { pairId, splitNiches, type HistoryRow } from "./history";
import { CROWD_LIMIT } from "./core";
import { nicheKey, phoiMarket, type ScanItem } from "./scan";

/** Danh sách phải xét hết: `first` (các cặp đầu bảng của hai chiều), rồi MỌI cặp khách đã mua hoặc còn ít người bán mà đủ lượt tìm. Không cắt theo số lượng. */
export function toReview(items: ScanItem[], first: ScanItem[]): ScanItem[] {
  const seen = new Set(first);
  return [...first, ...items.filter((i) => !seen.has(i) && (i.lane === "mua" || (i.crowd < CROWD_LIMIT && i.enough))).sort((a, b) => b.score - a.score)];
}

type Decided = Pick<AppReport, "ideas" | "rejected" | "later">;

/** Các cặp ở danh sách quét chưa ai quyết. `history` là quyết định ghi bằng `danh-dau` hoặc do team bấm trên app. */
export function undecided(top: ScanItem[], report: Decided, history: Map<string, HistoryRow>): ScanItem[] {
  const rows = [
    ...[...report.ideas, ...(report.later ?? [])].map((x) => ({ phoi: x.phoi, niche: x.niche })),
    ...report.rejected.flatMap((x) => splitNiches(x.niche).map((niche) => ({ phoi: x.phoi, niche }))),
    ...Array.from(history.values()).filter((r) => r.status !== "new" && r.status !== "proposed").map((r) => ({ phoi: r.phoi, niche: r.niche_key })),
  ];
  const exact = new Set(rows.map((r) => pairId(r.phoi, nicheKey(r.niche))));
  // Món store chưa làm thì `quet` gọi bằng tên chung ("mug"), còn báo cáo ghi tên phôi cụ thể ("11oz ceramic mug")
  const byGoods = new Set(rows.map((r) => `${phoiMarket(r.phoi)?.fresh ?? r.phoi}|${nicheKey(r.niche)}`));
  return top.filter((i) => !exact.has(pairId(i.phoi, nicheKey(i.niche))) && !(i.direction === "phoi_moi" && byGoods.has(`${i.phoi}|${nicheKey(i.niche)}`)));
}

export const DIRECTIONS = { ngach_moi: "ngách mới cho phôi đang có", ghep_win: "ghép ngách win với phôi win", phoi_moi: "thêm phôi cho ngách đang win" } as const;

/** "còn 12/160 cặp chưa quyết: ngách mới cho phôi đang có 5, thêm phôi cho ngách đang win 7" */
export function coverageLine(open: ScanItem[], total: number): string {
  const by = Object.entries(DIRECTIONS).map(([d, name]) => [name, open.filter((i) => i.direction === d).length] as const).filter(([, n]) => n);
  return `còn ${open.length}/${total} cặp máy đưa ra chưa quyết${by.length ? `: ${by.map(([name, n]) => `${name} ${n}`).join(", ")}` : ""}`;
}
