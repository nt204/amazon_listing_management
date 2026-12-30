// Bản nháp do lượt chạy tự động gửi lên, chờ người duyệt. Không đụng DB, dùng được ở client.
import { REASON_MAX, REASON_MIN } from "./choice";

type Pair = { niche: string; phoi: string };
/** Ghi kèm bản nháp: ý nào mới, ý nào trùng với store khác, đợt này đã xét bao nhiêu cặp và còn bao nhiêu để đợt sau. */
export interface DraftNote {
  added: Pair[]; same: Array<Pair & { store: string }>; checked: number; rest: number;
  /** Ý đã vào thẳng bản đang dùng (ghi "Gợi ý"), không chờ duyệt. */
  entered?: Pair[];
  /** Cặp AI bỏ dù số liệu tốt, để người duyệt soát. doubtTotal đếm cả phần không liệt kê. Bản nháp cũ không có. */
  doubt?: Doubt[]; doubtTotal?: number;
  /** Món khách của ngách đang win có mua mà máy chưa quét: team thấy món nào xưởng làm được thì khai báo thêm. */
  goods?: Goods[];
}
export interface Goods { pt: string; niches: string[] }
/** sign: số liệu nói gì. reason: vì sao AI bỏ. reopened: người duyệt đã cho xét lại. */
export interface Doubt extends Pair { sign: string; reason: string; reopened?: boolean; /** Ngày AI xét; thiếu thì là ngày của bản nháp. */ at?: string }
export interface DraftInfo { at: string; note: DraftNote }
/** `at` là bản người duyệt đang xem: có bản mới hơn thì không duyệt nhầm. */
export interface DraftAction { storeId: string; at: string; action: "approve" | "discard"; reason: string | null }

/** Cho AI xét lại một cặp trong danh sách AI đã bỏ của đúng bản nháp đang xem. */
export interface ReopenAction { storeId: string; at: string; action: "reopen"; niche: string; phoi: string }

export function parseReopen(body: unknown): ReopenAction | string {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const [storeId, at, niche, phoi] = [text(b.storeId), text(b.at), text(b.niche), text(b.phoi)];
  if (!storeId || Number.isNaN(Date.parse(at)) || !niche || !phoi) return "Thiếu store, bản nháp hoặc cặp cần xét lại.";
  return { storeId, at, action: "reopen", niche, phoi };
}

export function parseDraftAction(body: unknown): DraftAction | string {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const [storeId, at, reason] = [text(b.storeId), text(b.at), text(b.reason)];
  if (!storeId || Number.isNaN(Date.parse(at))) return "Thiếu store hoặc bản nháp.";
  if (b.action !== "approve" && b.action !== "discard") return "Chọn duyệt hoặc bỏ bản nháp.";
  if (b.action === "discard" && reason.length < REASON_MIN) return "Bỏ thì ghi lý do, để lần sau AI không gợi ý sai kiểu đó nữa.";
  if (reason.length > REASON_MAX) return `Lý do dài quá ${REASON_MAX} chữ.`;
  return { storeId, at, action: b.action, reason: b.action === "discard" ? reason : null };
}

/** Gửi thêm khi bản nháp cũ chưa ai duyệt: cộng dồn, không làm mất ý của lần trước. */
export function joinNotes(old: DraftNote | null, now: DraftNote): DraftNote {
  if (!old) return now;
  const key = (p: Pair & { store?: string }) => `${p.niche}|${p.phoi}|${p.store ?? ""}`;
  const join = <T extends Pair & { store?: string }>(a: T[], b: T[]) => Array.from(new Map([...a, ...b].map((p) => [key(p), p])).values());
  return { added: join(old.added, now.added), same: join(old.same, now.same), checked: old.checked + now.checked, rest: now.rest,
    ...((old.entered || now.entered) && { entered: join(old.entered ?? [], now.entered ?? []) }),
    ...((old.doubt || now.doubt) && { doubt: join(old.doubt ?? [], now.doubt ?? []), doubtTotal: (old.doubtTotal ?? 0) + (now.doubtTotal ?? 0) }), ...((now.goods ?? old.goods) && { goods: now.goods ?? old.goods }) };
}
