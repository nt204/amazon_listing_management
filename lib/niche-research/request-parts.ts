// "Ngách của tôi" tự tải lại vài giây một lần, danh sách cả team ~5.600 yêu cầu (0,8 MB đã nén, 31/12/2026). Chia danh sách
// thành phần theo mức hay đổi, mỗi phần một mã phiên bản: trình duyệt gửi mã đang giữ, server chỉ trả phần đã đổi.
import type { ScanRequestView } from "./scan-requests";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const VN_OFFSET_MS = 7 * HOUR_MS;

/** active: đang quét (luôn gửi); waiting: đang chờ; hour / today / old: đã xong trong giờ này / hôm nay / trước đó. */
export const REQUEST_PARTS = ["active", "waiting", "hour", "today", "old"] as const;
export type RequestPart = (typeof REQUEST_PARTS)[number];
/** rows vắng = phần này không đổi so với mã trình duyệt gửi lên. */
export type RequestPartsPayload = Record<RequestPart, { v: string; rows?: ScanRequestView[] }>;

export function splitRequests(requests: ScanRequestView[], now: number): Record<RequestPart, ScanRequestView[]> {
  const hour = Math.floor(now / HOUR_MS) * HOUR_MS;
  const today = Math.floor((now + VN_OFFSET_MS) / DAY_MS) * DAY_MS - VN_OFFSET_MS;
  const parts: Record<RequestPart, ScanRequestView[]> = { active: [], waiting: [], hour: [], today: [], old: [] };
  for (const r of requests) {
    if (r.stage === "running" || r.stage === "crawled") parts.active.push(r);
    else if (r.stage === "waiting") parts.waiting.push(r);
    else {
      const at = r.finishedAt ? Date.parse(r.finishedAt) : 0;
      parts[at >= hour ? "hour" : at >= today ? "today" : "old"].push(r);
    }
  }
  return parts;
}

/** `known`: "waiting:ab12,old:cd34" (tham số ?known= trình duyệt gửi). */
export function changedParts(
  requests: ScanRequestView[], known: string, now: number, hash: (text: string) => string,
): RequestPartsPayload {
  const have = new Set(known.split(","));
  const parts = splitRequests(requests, now);
  return Object.fromEntries(
    REQUEST_PARTS.map((name) => {
      const v = hash(JSON.stringify(parts[name]));
      return [name, have.has(`${name}:${v}`) ? { v } : { v, rows: parts[name] }];
    }),
  ) as RequestPartsPayload;
}

export type HeldParts = Partial<Record<RequestPart, { v: string; rows: ScanRequestView[] }>>;

export const knownParam = (held: HeldParts) =>
  REQUEST_PARTS.flatMap((name) => (held[name] ? [`${name}:${held[name].v}`] : [])).join(",");

/** Ghép phần mới vào phần đang giữ → danh sách đầy đủ. */
export function mergeParts(held: HeldParts, next: RequestPartsPayload): { held: HeldParts; requests: ScanRequestView[] } {
  const merged: HeldParts = {};
  for (const name of REQUEST_PARTS) merged[name] = { v: next[name].v, rows: next[name].rows ?? held[name]?.rows ?? [] };
  return { held: merged, requests: REQUEST_PARTS.flatMap((name) => merged[name]!.rows) };
}
