// Phần tính toán thuần của h10_cookie_sync.ts (không mạng, không file) — test: tests/h10-cookie-sync.test.ts

export type H10Account = "bulk" | "xray";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Giờ chờ sau mỗi lần tự thử; hết danh sách thì DỪNG HẲN (8 lần trong khoảng 3 ngày rưỡi), không thử vô hạn. */
const AUTO_RETRY_DELAYS_MS = [30 * MINUTE, HOUR, 2 * HOUR, 4 * HOUR, 8 * HOUR, 24 * HOUR, 24 * HOUR];
export const MAX_AUTO_ATTEMPTS = AUTO_RETRY_DELAYS_MS.length + 1;

/** Cookie vừa nạp mà chết lại trong khoảng này = nạp nữa cũng vô ích, tính là một lần lỗi và không mở Chrome. */
export const FRESH_COOKIE_MS = HOUR;

/** Trạng thái một tài khoản, lưu file để dịch vụ khởi động lại không đếm lại từ đầu. */
export interface AccountState {
  /** Số lần đã tự thử trong đợt hỏng này. */
  attempts: number;
  /** Mốc được tự thử tiếp; null = đã dừng hẳn. */
  nextAutoAt: number | null;
  lastSyncAt?: number;
  /** Đã gửi tin lỗi cho đợt này. */
  alerted?: boolean;
  /** Còn hỏi server lượt bấm nút tới mốc này. */
  retryUntil?: number;
}

export const NEW_STATE: AccountState = { attempts: 0, nextAutoAt: 0 };

export function canAutoTry(state: AccountState, nowMs: number): boolean {
  return state.nextAutoAt !== null && nowMs >= state.nextAutoAt;
}

/** Ghi nhận một lần tự thử — gọi TRƯỚC khi thử, để lỡ dịch vụ chết giữa chừng cũng không mở Chrome liên tục. */
export function countAutoTry(state: AccountState, nowMs: number): AccountState {
  const delay = AUTO_RETRY_DELAYS_MS[state.attempts];
  return { ...state, attempts: state.attempts + 1, nextAutoAt: delay === undefined ? null : nowMs + delay };
}

/** Cookie trên server còn sống: hết đợt hỏng. Mới nạp chưa đủ lâu thì giữ bộ đếm, phòng cookie chập chờn. */
export function markAlive(state: AccountState, nowMs: number): AccountState {
  const settled = !state.lastSyncAt || nowMs - state.lastSyncAt > FRESH_COOKIE_MS;
  return settled ? { ...NEW_STATE, lastSyncAt: state.lastSyncAt } : { ...state, alerted: false, retryUntil: undefined };
}

/** Tự thử lỗi thì chỉ nhắn ở lần lỗi đầu và lần dừng hẳn. Bấm nút mà lỗi thì luôn nhắn. */
export function shouldAlert(state: AccountState, fromButton: boolean): boolean {
  return fromButton || !state.alerted || state.nextAutoAt === null;
}

function decodeXml(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function attr(tag: string, name: string): string {
  return decodeXml(tag.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`))?.[1] || "");
}

export function extractDriveFileId(url: string): string | null {
  if (!/^https:\/\/drive\.google\.com\//.test(url)) return null;
  return url.match(/\/file\/d\/([\w-]{10,})/)?.[1] || url.match(/[?&]id=([\w-]{10,})/)?.[1] || null;
}

/**
 * Tìm link file cookie trong file .xlsx xuất từ Google Sheet.
 * Ưu tiên đúng ô `cell`; bên bán dời ô thì vẫn nhận nếu cả sheet chỉ có MỘT file Drive.
 */
export function findCookieLink(
  parts: { sheet: string; rels: string; sharedStrings?: string },
  cell: string,
): { fileId: string; cell: string; label: string } | null {
  const targets = new Map<string, string>();
  for (const tag of parts.rels.match(/<Relationship\s[^>]*>/g) || []) targets.set(attr(tag, "Id"), attr(tag, "Target"));

  const links = (parts.sheet.match(/<hyperlink\s[^>]*>/g) || [])
    .map((tag) => ({ cell: attr(tag, "ref"), fileId: extractDriveFileId(targets.get(attr(tag, "r:id")) || "") }))
    .filter((link): link is { cell: string; fileId: string } => Boolean(link.fileId));

  const exact = links.find((link) => link.cell === cell);
  const distinct = new Set(links.map((link) => link.fileId));
  const found = exact || (distinct.size === 1 ? links[0] : undefined);
  return found ? { ...found, label: cellText(parts.sheet, parts.sharedStrings || "", found.cell) } : null;
}

function cellText(sheet: string, sharedStrings: string, ref: string): string {
  const m = sheet.match(new RegExp(`<c r="${ref}"([^>]*)>([\\s\\S]*?)</c>`));
  if (!m) return "";
  const inline = [...m[2].matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((t) => t[1]).join("");
  if (inline) return decodeXml(inline).trim();
  const value = m[2].match(/<v>([^<]*)<\/v>/)?.[1] || "";
  if (!/\st="s"/.test(m[1])) return decodeXml(value).trim();
  const item = [...sharedStrings.matchAll(/<si>([\s\S]*?)<\/si>/g)][Number(value)]?.[1] || "";
  return decodeXml([...item.matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((t) => t[1]).join("")).trim();
}

/** File tải về có đúng là file cookie Helium 10 không. */
export function hasHelium10Cookies(raw: string): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return false;
  }
  const list = Array.isArray(parsed) ? parsed : (parsed as { cookies?: unknown } | null)?.cookies;
  return Array.isArray(list) && list.some(
    (c) => c && typeof c.name === "string" && c.name && typeof c.value === "string" && /(^|\.)helium10\.com$/.test(String(c.domain || "")),
  );
}

/** Tên file cookie cất trong Downloads, vd "H10 crawl chính - helium10diamond _29-12-2026.json". */
export function cookieFileName(accountLabel: string, sheetLabel: string): string {
  const clean = sheetLabel.replace(/[/\\:\x00-\x1f]/g, "-").replace(/\s+/g, " ").replace(/\.json$/i, "").trim().slice(0, 100);
  return `${accountLabel} - ${clean || "cookie"}.json`;
}
