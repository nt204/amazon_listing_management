export type ValueFilters = Record<string, Set<string>>;
export const BLANK_VALUE = "(Trống)";

const PCT_IDS = new Set(["roi", "tacos", "acos", "margin", "margin_pre_ads", "return_rate"]);

/** Chữ hiển thị của một ô để lọc theo giá trị (số tiền 2 chữ số lẻ, % một chữ số lẻ, số nguyên giữ nguyên) */
export function cellFilterLabel(colId: string, v: unknown): string {
  if (v == null || v === "") return BLANK_VALUE;
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return BLANK_VALUE;
    if (PCT_IDS.has(colId) || colId.includes("pct")) return `${(v * 100).toFixed(1)}%`;
    if (Number.isInteger(v)) return v.toLocaleString("en-US");
    return v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  const s = String(v).trim();
  return s || BLANK_VALUE;
}

/** Dòng có qua hết bộ lọc giá trị không (bỏ qua cột `except` — để tính danh sách giá trị của chính cột đó) */
export function passesValueFilters<T>(row: T, filters: ValueFilters, getValue: (row: T, colId: string) => unknown, except?: string) {
  for (const k in filters) {
    if (k !== except && !filters[k].has(cellFilterLabel(k, getValue(row, k)))) return false;
  }
  return true;
}

export function filterOptionsFor<T>(rows: T[], colId: string, filters: ValueFilters, getValue: (row: T, colId: string) => unknown) {
  const counts = new Map<string, { count: number; sort: number | string }>();
  for (const r of rows) {
    if (!passesValueFilters(r, filters, getValue, colId)) continue;
    const raw = getValue(r, colId);
    const label = cellFilterLabel(colId, raw);
    const cur = counts.get(label);
    if (cur) cur.count += 1;
    else counts.set(label, { count: 1, sort: typeof raw === "number" ? raw : label });
  }
  return Array.from(counts.entries())
    .map(([label, v]) => ({ label, count: v.count, sort: v.sort }))
    .sort((a, b) => {
      if (a.label === BLANK_VALUE) return 1;
      if (b.label === BLANK_VALUE) return -1;
      if (typeof a.sort === "number" && typeof b.sort === "number") return a.sort - b.sort;
      return String(a.sort).localeCompare(String(b.sort), "vi", { numeric: true });
    });
}
