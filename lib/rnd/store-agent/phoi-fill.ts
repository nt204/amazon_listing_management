// Ô điền giá vốn và phí FBA cho phôi mới trên màn AI R&D. Tính thuần: không DB, dùng được ở client.
import type { AppIdea } from "./app-report";
import { quoteOf } from "./phoi-cost";
import { plPlan, type Plan } from "./phoi-facts";

/** Số team điền cho một phôi của store. null = chưa điền ô đó. */
export interface PhoiFill { phoi: string; base: number | null; fba: number | null; by: string | null; at: string }
export interface FillInput { storeId: string; phoi: string; base: number | null; fba: number | null }

export const FILL_MAX = 1000;
export const phoiKey = (phoi: string) => phoi.trim().toLowerCase();

/** "5,30" hay "$5.3" → 5.3. Ô trống → null. Không đọc được, hoặc ngoài khoảng → undefined. */
export function readMoney(v: unknown): number | null | undefined {
  if (v == null || (typeof v === "string" && !v.trim())) return null;
  const text = String(v).replace(/[$\s]/g, "").replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(text)) return undefined;
  const value = Math.round(Number(text) * 100) / 100;
  return value > 0 && value <= FILL_MAX ? value : undefined;
}

/** Đọc yêu cầu gửi lên; trả câu báo lỗi khi sai. */
export function parseFill(body: unknown): FillInput | string {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const [storeId, phoi] = [b.storeId, b.phoi].map((v) => (typeof v === "string" ? v.trim() : ""));
  if (!storeId || !phoi) return "Thiếu store hoặc phôi.";
  const [base, fba] = [readMoney(b.base), readMoney(b.fba)];
  if (base === undefined || fba === undefined) return `${base === undefined ? "Giá vốn" : "Phí FBA"} phải là số lớn hơn 0 và không quá ${FILL_MAX}$, ví dụ 5.30.`;
  return { storeId, phoi: phoiKey(phoi), base, fba };
}

/** Ý chưa tính được P/L vì thiếu giá vốn hoặc phí FBA thì có chỗ cho team điền. Ý đang bán có số thật nên không cần. */
export function fillable(idea: Pick<AppIdea, "cost">): Array<"base" | "fba"> {
  const plan = idea.cost?.facts?.plan;
  if (!plan || plan.cases.length) return [];
  return ([["giá vốn", "base"], ["phí FBA", "fba"]] as const).filter(([name]) => plan.missing.includes(name)).map(([, key]) => key);
}

/** P/L tính lại với số team điền, cùng công thức với lệnh save. Số đã có sẵn trong báo cáo được giữ, chỉ bù chỗ thiếu. */
export function filledPlan(idea: Pick<AppIdea, "cost" | "ownPrice" | "marketPrice" | "anyPrice" | "phoiPrice">, fill: Pick<PhoiFill, "base" | "fba"> | undefined): Plan | null {
  const facts = idea.cost?.facts;
  if (!idea.cost || !facts) return null;
  if (facts.plan.cases.length || !fill) return facts.plan;
  return plPlan({
    year: 0, running: false, pair: null, phoi: null, ownPrice: idea.ownPrice, marketPrice: idea.phoiPrice?.mid ?? idea.marketPrice ?? idea.anyPrice ?? null,
    fbm: facts.plan.fbm, fba: facts.fee?.fba ?? fill.fba, quote: (facts.plan.fbm ? null : quoteOf(idea.cost)) ?? (fill.base == null ? null : { price: fill.base, bulk: null, from: "số team điền" }),
  });
}
