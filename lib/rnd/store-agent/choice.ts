// Quyết định "Làm" / "Bỏ" của team R&D trên từng ý. Không đụng DB, dùng được ở client.
import type { AppIdea } from "./app-report";

export interface IdeaChoice { niche: string; phoi: string; status: "approved" | "rejected"; reason: string | null; by: string | null; at: string }
/** status null = rút lại quyết định. */
export interface ChoiceInput { storeId: string; niche: string; phoi: string; status: IdeaChoice["status"] | null; reason: string | null }

export const REASON_MIN = 5;
export const REASON_MAX = 1000;
/** Ý chỉ nói về hàng đang bán, không có việc phải làm, thì không có gì để quyết. */
export const canDecide = (idea: Pick<AppIdea, "plan">) => idea.plan.length > 0;
export const samePair = (a: { niche: string; phoi: string }, b: { niche: string; phoi: string }) => a.niche === b.niche && a.phoi === b.phoi;

/** Đọc yêu cầu gửi lên; trả câu báo lỗi khi thiếu. Bỏ thì phải có lý do, vì đó là thứ AI học được. */
export function parseChoice(body: unknown): ChoiceInput | string {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const [storeId, niche, phoi, reason] = [text(b.storeId), text(b.niche), text(b.phoi), text(b.reason)];
  if (!storeId || !niche || !phoi) return "Thiếu store, ngách hoặc phôi.";
  if (b.status !== "approved" && b.status !== "rejected" && b.status !== null) return "Quyết định phải là Làm, Bỏ hoặc rút lại.";
  if (b.status === "rejected" && reason.length < REASON_MIN) return "Bỏ thì ghi lý do, để lần sau AI không gợi ý sai kiểu đó nữa.";
  if (reason.length > REASON_MAX) return `Lý do dài quá ${REASON_MAX} chữ.`;
  return { storeId, niche, phoi, status: b.status, reason: b.status === null ? null : reason || null };
}
