// Chia danh sách quét thành từng đợt vừa sức một lần chạy AI: ngưỡng nới ra thì một store có thể có cả nghìn cặp phải xét. Tính thuần: không DB, không AI.
import { ENOUGH_TESTED } from "./core";
import { byNiche } from "./coverage";
import { PAID_ENOUGH, type ScanItem } from "./scan";

export const BATCH_PAIRS = 150;
/** Thêm mẫu phải đọc mọi mẫu đang có và soi ảnh cho từng chữ, tốn công như chừng này cặp thường. */
const DESIGN_COST = 8;
const costOf = (items: ScanItem[]) => items.reduce((s, i) => s + (i.direction === "them_mau" ? DESIGN_COST : 1), 0);

/** 0 = cặp đang win còn thiếu mẫu, khách đã gõ rồi mua hoặc team mở lại, 1 = kiểu ngách store hay win, 2 = ngách đang win có mua đúng món đó, 3 = kiểu store chưa thử đủ, 4 = món bán được ở ngách cùng kiểu mang sang thử, hoặc lượt tìm chủ yếu là tìm quà. */
export function tierOf(i: ScanItem): 0 | 1 | 2 | 3 | 4 {
  if (i.reopened || i.movedFrom || i.direction === "them_mau" || i.paid >= PAID_ENOUGH) return 0;
  if (i.like.tested >= ENOUGH_TESTED && i.like.win * 4 >= i.like.tested * 3) return 1;
  if (i.direction !== "ngach_moi" && (i.strongHere ?? 0) > 0) return 2;
  return !i.enough && (i.soldAt?.length || i.mixed) ? 4 : 3;
}

/** Trong cùng nhóm: đơn thật, tỷ lệ win, số mẫu bán chạy, rồi nhiều người tìm mà ít người bán. */
const weight = (i: ScanItem): number => (i.reopened || i.movedFrom ? 1e9 : 0) + (i.profit ?? 0) + [i.paid, i.rate, (i.strongHere ?? 0) / (i.crowd + 1), Math.max(i.item, i.gift / 10) / (i.crowd + 1), (i.soldAt?.length || (i.strong ?? 0) / 10) / (i.crowd + 1)][tierOf(i)];
/** Bằng chứng ngang nhau thì phôi dễ có đi trước: store đã làm, store khác đang làm, rồi mới tới phải tìm xưởng. Đơn thật và kiểu đang win (nhóm 0, 1) thì không xét. */
const ease = (i: ScanItem): number => (tierOf(i) < 2 ? 0 : i.source?.level ?? 0);

/**
 * Lấy đợt tiếp theo. Chia lượt giữa năm nhóm bằng chứng để nhóm đông (kiểu chưa thử) không chiếm hết chỗ,
 * và lấy trọn mọi phôi của một ngách vì các phôi đó chỉ phải nghĩ một lần.
 * `bestFirst`: nhóm 0, 1, 2 (có đơn thật, kiểu hay win, ngách win đang có mua) lấy hết rồi mới tới nhóm 3, 4.
 */
export function takeBatch(open: ScanItem[], limit = BATCH_PAIRS, bestFirst = false): ScanItem[] {
  // Cặp chuyển từ team khác: lấy trước và lấy riêng từng cặp, không kéo theo cả ngách, để chắc chắn được xét ngay đợt kế
  const moved = open.filter((i) => i.movedFrom).slice(0, limit);
  const groups = byNiche(open.filter((i) => !moved.includes(i))).map((items) => {
    const best = [...items].sort((a, b) => tierOf(a) - tierOf(b) || ease(a) - ease(b) || weight(b) - weight(a))[0];
    return { items, tier: tierOf(best), ease: ease(best), weight: weight(best) };
  });
  const lanes = [0, 1, 2, 3, 4].map((t) => groups.filter((g) => g.tier === t).sort((a, b) => a.ease - b.ease || b.weight - a.weight));
  const out: ScanItem[] = [...moved];
  let spent = costOf(moved);
  for (const part of bestFirst ? [lanes.slice(0, 3), lanes.slice(3)] : [lanes]) {
    while (part.some((l) => l.length)) {
      for (const lane of part) {
        const next = lane.shift();
        if (!next) continue;
        if (out.length && spent + costOf(next.items) > limit) return out;
        out.push(...next.items);
        spent += costOf(next.items);
      }
    }
  }
  return out;
}
