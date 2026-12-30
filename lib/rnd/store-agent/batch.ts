// Chia danh sách quét thành từng đợt vừa sức một lần chạy AI: ngưỡng nới ra thì một store có thể có cả nghìn cặp phải xét. Tính thuần: không DB, không AI.
import { ENOUGH_TESTED } from "./core";
import { byNiche } from "./coverage";
import { PAID_ENOUGH, type ScanItem } from "./scan";

export const BATCH_PAIRS = 150;

/** 0 = khách đã gõ rồi mua hoặc team mở lại, 1 = kiểu ngách store hay win, 2 = ngách đang win có mua đúng món đó, 3 = kiểu store chưa thử đủ. */
export function tierOf(i: ScanItem): 0 | 1 | 2 | 3 {
  if (i.reopened || i.paid >= PAID_ENOUGH) return 0;
  if (i.like.tested >= ENOUGH_TESTED && i.like.win * 4 >= i.like.tested * 3) return 1;
  return i.direction !== "ngach_moi" && (i.strongHere ?? 0) > 0 ? 2 : 3;
}

/** Trong cùng nhóm: đơn thật, tỷ lệ win, số mẫu bán chạy, rồi nhiều người tìm mà ít người bán. */
const weight = (i: ScanItem): number => (i.reopened ? 1e9 : 0) + [i.paid, i.rate, (i.strongHere ?? 0) / (i.crowd + 1), Math.max(i.item, i.gift / 10) / (i.crowd + 1)][tierOf(i)];

/**
 * Lấy đợt tiếp theo. Chia lượt giữa bốn nhóm bằng chứng để nhóm đông (kiểu chưa thử) không chiếm hết chỗ,
 * và lấy trọn mọi phôi của một ngách vì các phôi đó chỉ phải nghĩ một lần.
 */
export function takeBatch(open: ScanItem[], limit = BATCH_PAIRS): ScanItem[] {
  const groups = byNiche(open).map((items) => {
    const best = [...items].sort((a, b) => tierOf(a) - tierOf(b) || weight(b) - weight(a))[0];
    return { items, tier: tierOf(best), weight: weight(best) };
  });
  const lanes = [0, 1, 2, 3].map((t) => groups.filter((g) => g.tier === t).sort((a, b) => b.weight - a.weight));
  const out: ScanItem[] = [];
  while (lanes.some((l) => l.length)) {
    for (const lane of lanes) {
      const next = lane.shift();
      if (!next) continue;
      if (out.length && out.length + next.items.length > limit) return out;
      out.push(...next.items);
    }
  }
  return out;
}
