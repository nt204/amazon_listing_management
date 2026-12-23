// Sắp xếp / lọc / cột khóa của bảng Shopify (thuần, để test được).
import { BLANK_VALUE, cellFilterLabel, filterOptionsFor, passesValueFilters, type ValueFilters } from "@/lib/accounting/column-value-filters";

export type SheetValue = string | number | null;
export interface SheetSort { id: string; dir: "asc" | "desc" }
export interface SheetField<R> {
  id: string;
  /** Giá trị để sắp xếp; null / "" luôn nằm cuối. */
  value: (row: R) => SheetValue;
  /** Chữ hiện trong ô; cũng là chữ để tìm. */
  text: (row: R) => string;
  /** Chữ trong danh sách lọc khi khác chữ hiện trong ô (vd ngày giờ lọc theo ngày). */
  filterText?: (row: R) => string;
}

export function compareValues(a: SheetValue, b: SheetValue, dir: SheetSort["dir"]): number {
  const blankA = a == null || a === "";
  const blankB = b == null || b === "";
  if (blankA || blankB) return Number(blankA) - Number(blankB);
  const diff = typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b), "vi", { numeric: true });
  return dir === "asc" ? diff : -diff;
}

const labelReader = <R>(fields: SheetField<R>[]) => {
  const byId = new Map(fields.map((f) => [f.id, f.filterText ?? f.text]));
  return (row: R, id: string) => byId.get(id)?.(row);
};

export function applySheet<R>(rows: R[], fields: SheetField<R>[], filters: ValueFilters, search: string, sort: SheetSort): R[] {
  const q = search.trim().toLowerCase();
  const label = labelReader(fields);
  const matched = rows.filter((r) => passesValueFilters(r, filters, label) && (!q || fields.some((f) => f.text(r).toLowerCase().includes(q))));
  const field = fields.find((f) => f.id === sort.id);
  return field ? matched.sort((a, b) => compareValues(field.value(a), field.value(b), sort.dir)) : matched;
}

/** Danh sách giá trị để tích chọn ở menu cột, xếp theo giá trị thật (số theo độ lớn, ngày theo thời gian). */
export function sheetFilterOptions<R>(rows: R[], fields: SheetField<R>[], id: string, filters: ValueFilters) {
  const label = labelReader(fields);
  const field = fields.find((f) => f.id === id);
  if (!field) return [];
  const values = new Map(rows.map((r) => [cellFilterLabel(id, label(r, id)), field.value(r)]));
  return filterOptionsFor(rows, id, filters, label)
    .map(({ label: name, count }) => ({ label: name, count }))
    .sort((a, b) => Number(a.label === BLANK_VALUE) - Number(b.label === BLANK_VALUE) || compareValues(values.get(a.label) ?? null, values.get(b.label) ?? null, "asc"));
}

export interface SheetLayoutColumn { id: string; label: string; visible: boolean; width: number }
export interface SheetLayout { columns: SheetLayoutColumn[]; frozenThrough: string | null }

/** Ghép cách bày cột đã lưu với danh sách cột hiện tại: bỏ cột không còn, thêm cột mới sau cột đứng trước nó. */
export function restoreLayout(saved: unknown, defaults: SheetLayout): SheetLayout {
  const raw = saved as Partial<SheetLayout> | null;
  if (!raw || !Array.isArray(raw.columns)) return defaults;
  const known = new Map(defaults.columns.map((c) => [c.id, c]));
  const columns: SheetLayoutColumn[] = [];
  for (const c of raw.columns) {
    const base = c && known.get(c.id);
    if (!base || columns.some((x) => x.id === c.id)) continue;
    columns.push({
      id: c.id,
      label: typeof c.label === "string" && c.label.trim() ? c.label : base.label,
      visible: c.visible !== false,
      width: typeof c.width === "number" && c.width >= 50 ? c.width : base.width,
    });
  }
  defaults.columns.forEach((c, i) => {
    if (columns.some((x) => x.id === c.id)) return;
    const before = columns.findIndex((x) => x.id === defaults.columns[i - 1]?.id);
    columns.splice(before + 1, 0, c);
  });
  if (!columns.some((c) => c.visible)) return defaults;
  const frozen = raw.frozenThrough;
  return { columns, frozenThrough: frozen === null || (typeof frozen === "string" && known.has(frozen)) ? frozen : defaults.frozenThrough };
}

/** Bảng hẹp hơn khung thì chia phần dư cho các cột chưa khóa và chưa tự chỉnh độ rộng. */
export function stretchWidths(columns: { id: string; width: number; fixed: boolean }[], available: number): Map<string, number> {
  const used = columns.reduce((s, c) => s + c.width, 0);
  const flexible = columns.filter((c) => !c.fixed);
  const base = flexible.reduce((s, c) => s + c.width, 0);
  const extra = Math.max(0, available - used);
  return new Map(columns.map((c) => [c.id, c.fixed || !base ? c.width : c.width + (extra * c.width) / base]));
}
