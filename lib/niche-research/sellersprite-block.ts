// SellerSprite đang chặn máy quét ("ERR_ROBOT_CHECK too many requests", hết lượt…) — ghi nhận chung cho mọi luồng.
// 08–09/12/2026: chặn theo đợt 2–6 giờ, mỗi luồng tự nghỉ 1 giờ rồi quay lại gọi tiếp → lượt nào cũng bị chặn ngay lô đầu,
// lưu thành lượt thiếu số liệu đè lên lượt tốt. Giờ: một lượt bị chặn → server ngừng giao ngách cho MỌI luồng tới hạn
// (1 giờ, chặn tiếp thì tối đa 2 giờ — 10/12/2026 giảm từ 4); ngách bị chặn quét lại ngay khi hết hạn. Lượt xong bình thường → xoá chuỗi.
import "server-only";

import { getAppSetting, setAppSetting } from "../db";

const KEY = "niche_sellersprite_block";
const STEP_HOURS = 1;
const MAX_HOURS = 2;

export interface SellerSpriteBlock {
  /** Chưa tới lúc này thì không giao ngách (ISO). */
  until: string;
  /** Số lần bị chặn liên tiếp (chưa có lượt nào thành công xen giữa). */
  streak: number;
  lastError: string;
  at: string;
}

/** Lỗi lượt do SellerSprite chặn / hết lượt (không phải lỗi mạng, lỗi token). */
export function isSellerSpriteBlockError(message: string): boolean {
  return /sellersprite/i.test(message) && /ERR_ROBOT_CHECK|too many|hết lượt|bị giới hạn|đang chặn|quota|429/i.test(message);
}

export async function getSellerSpriteBlock(): Promise<SellerSpriteBlock | null> {
  const value = (await getAppSetting<SellerSpriteBlock>(KEY).catch(() => null)) ?? null;
  return value && typeof value.until === "string" ? value : null;
}

/** Đang trong giờ nghỉ thì trả mốc hết nghỉ, không thì null. */
export async function activeSellerSpriteBlock(now = Date.now()): Promise<SellerSpriteBlock | null> {
  const block = await getSellerSpriteBlock();
  return block && Date.parse(block.until) > now ? block : null;
}

/** Thời gian nghỉ theo số lần bị chặn liên tiếp: 1, 2, 2… giờ. */
export function blockHours(streak: number): number {
  return Math.min(MAX_HOURS, Math.max(1, streak) * STEP_HOURS);
}

/** Một lượt vừa bị SellerSprite chặn → nghỉ mọi luồng. Nhiều luồng báo cùng đợt thì không cộng chuỗi hai lần. */
export async function noteSellerSpriteBlocked(error: string, now = Date.now()): Promise<SellerSpriteBlock> {
  const current = await getSellerSpriteBlock();
  if (current && Date.parse(current.until) > now) return current;
  const streak = (current?.streak ?? 0) + 1;
  const next: SellerSpriteBlock = {
    until: new Date(now + blockHours(streak) * 3_600_000).toISOString(),
    streak,
    lastError: error.slice(0, 300),
    at: new Date(now).toISOString(),
  };
  await setAppSetting(KEY, next as unknown as Record<string, unknown>);
  return next;
}

/** Lượt lấy được số liệu SellerSprite bình thường → hết chuỗi bị chặn. */
export async function clearSellerSpriteBlockStreak(): Promise<void> {
  const current = await getSellerSpriteBlock();
  if (current && current.streak > 0 && Date.parse(current.until) <= Date.now()) {
    await setAppSetting(KEY, { ...current, streak: 0 } as unknown as Record<string, unknown>);
  }
}
