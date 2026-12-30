// Cặp AI bỏ dù số liệu tốt: đưa kèm bản nháp để người duyệt soát lại, vì lý do suy luận thì máy không kiểm được. Tính thuần: không DB, không AI.
import { tierOf } from "./batch";
import { CROWD_LIMIT } from "./core";
import type { Doubt } from "./draft";
import { pairId, type HistoryRow } from "./history";
import { MUST_OPEN } from "./reasons";
import { nicheKey, PAID_ENOUGH, type ScanItem } from "./scan";

/** Quá chừng này thì không ai đọc hết. */
export const DOUBT_MAX = 15;

/** Bằng chứng mạnh nhất của cặp, viết cho team đọc. null = số liệu không đủ tốt để nghi là bỏ oan. */
export function strongSign(i: ScanItem): string | null {
  // Cặp đang win: chỉ nghi khi chính khách của store đã gõ mẫu đó rồi mua
  if (i.direction === "them_mau") {
    const bought = (i.leads ?? []).filter((l) => l.orders >= PAID_ENOUGH);
    return bought.length ? `Cặp đang win, khách gõ rồi mua mà store chưa có mẫu riêng: ${bought.slice(0, 3).map((l) => `${l.word} (${l.orders} đơn)`).join(", ")}` : null;
  }
  if (i.crowd >= CROWD_LIMIT) return null;
  const tier = tierOf({ ...i, reopened: false });
  if (tier === 0) return `Khách gõ ngách này rồi mua phôi này của store: ${i.paid} đơn trong 60 ngày`;
  if (tier === 1 && i.enough) return `Kiểu ngách này trên phôi này store đã win ${i.like.win}/${i.like.tested}`;
  if ((i.strongHere ?? 0) >= MUST_OPEN) return `Có ${i.strongHere} mẫu bán chạy của món này cho ngách, còn dưới ${CROWD_LIMIT} mẫu cạnh tranh`;
  return null;
}

/** `items` là các cặp của đợt vừa xét. Cặp team tự bỏ thì không hỏi lại. */
export function doubtsOf(items: ScanItem[], history: Map<string, HistoryRow>): { doubt: Doubt[]; total: number } {
  const found = items.flatMap((i) => {
    const row = history.get(pairId(i.phoi, nicheKey(i.niche)));
    const sign = row?.status === "rejected" && !row.by_team ? strongSign(i) : null;
    return sign ? [{ tier: tierOf({ ...i, reopened: false }), score: i.score, niche: i.niche, phoi: i.phoi, sign, reason: row!.reason ?? "" }] : [];
  }).sort((a, b) => a.tier - b.tier || b.score - a.score);
  return { doubt: found.slice(0, DOUBT_MAX).map(({ niche, phoi, sign, reason }) => ({ niche, phoi, sign, reason })), total: found.length };
}
