"use client";

import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  CaretDownIcon, CaretRightIcon, CaretUpIcon, EyeSlashIcon, FunnelIcon, LockIcon, LockOpenIcon, MagnifyingGlassIcon, MinusIcon, PencilSimpleIcon,
  PlusIcon, SlidersHorizontalIcon, XIcon,
} from "@phosphor-icons/react";
import { ColumnHeaderMenu, type ValueFilters } from "@/components/accounting/column-header-menu";
import { ColumnHeaderCell, ColumnManagerModal, createTextWidthMeasurer, type ColumnConfig } from "@/components/accounting/column-manager-modal";
import { PaginationBar } from "@/components/accounting/pagination-bar";
import {
  applySheet, restoreLayout, sheetFilterOptions, stretchWidths, type SheetField, type SheetLayout, type SheetSort,
} from "@/lib/shopify/sheet";
import { RATIO_FORMULAS, shopifyRatios, type RatioBase, type ShopifyRatioKey } from "@/lib/shopify/formulas";
import { SheetFooter, SheetFrame, Toolbar, amount2, controlClass, sheetHeadClass, sheetTableClass } from "./shopify-shared";

// Bảng dùng chung của các tab Shopify, thao tác như bảng Accounting: bấm tên cột để sắp xếp / lọc / khóa / ẩn, kéo thả đổi vị trí,
// kéo mép phải đổi độ rộng, "Tùy chỉnh cột", zoom. Cách bày cột nhớ trên trình duyệt theo từng tab.

export interface SheetColumn<R> extends SheetField<R> {
  label: string;
  width: number;
  align?: "left" | "center" | "right";
  render?: (row: R) => ReactNode;
  className?: string;
  /** Cột lãi/lỗ: trả về số tiền của các dòng, ô (cả dòng tổng) tô nền xanh khi ≥ 0, đỏ khi < 0 */
  result?: (rows: R[]) => number;
  /** Công thức của cột: hiện khi rê chuột vào tên cột và ở đầu menu cột. */
  note?: string;
  /** Ô ở dòng TOTAL / dòng nhóm; filtered = đang có bộ lọc nên chỉ là tổng của phần đang xem. */
  total?: (rows: R[], filtered: boolean) => ReactNode;
}

// Cùng màu ô Profit của Accounting → Financials Day (fba-daily-view)
const resultBg = (v: number) => (v < 0 ? "bg-[#FF0000]" : "bg-[#83C75D]");

/** Cột số tiền, tự cộng ở dòng TOTAL. */
export function moneyColumn<R>(id: string, label: string, get: (row: R) => number | null, extra: Partial<SheetColumn<R>> = {}): SheetColumn<R> {
  return {
    id, label, width: 110, align: "right", value: get,
    text: (r) => { const v = get(r); return v == null ? "" : amount2(v); },
    total: (rows) => amount2(rows.reduce((s, r) => s + (get(r) ?? 0), 0)),
    ...extra,
  };
}
const RATIO_LABELS: Record<ShopifyRatioKey, string> = { margin: "Margin", roi: "ROI", tacos: "TACOS", acos: "ACOS" };
const percent = (v: number | null) => (v == null ? "" : `${(v * 100).toFixed(1)}%`);
/** Các cột tỷ lệ theo thứ tự truyền vào; dòng tổng chia lại từ số tổng. */
export function ratioColumns<R extends RatioBase>(order: ShopifyRatioKey[]): SheetColumn<R>[] {
  return order.map((id) => ({
    id, label: RATIO_LABELS[id], width: 115, align: "right", note: RATIO_FORMULAS[id],
    value: (r) => shopifyRatios(r)[id],
    text: (r) => percent(shopifyRatios(r)[id]),
    total: (rows) => {
      const t: RatioBase = { revenue: 0, adsFee: 0, adsRevenue: 0, baseCost: 0, profit: 0 };
      for (const r of rows) for (const k of Object.keys(t) as (keyof RatioBase)[]) t[k] += r[k];
      return percent(shopifyRatios(t)[id]);
    },
  }));
}
export function textColumn<R>(id: string, label: string, get: (row: R) => string | null | undefined, extra: Partial<SheetColumn<R>> = {}): SheetColumn<R> {
  return { id, label, width: 120, value: (r) => get(r) || null, text: (r) => get(r) || "", ...extra };
}

const INDEX_WIDTH = 52;
const ACTION_WIDTH = 48;
const ZOOM_KEY = "shopify_sheet_zoom";
const readStorage = (key: string): unknown => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
};
const writeStorage = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // trình duyệt chặn localStorage: chỉ mất phần ghi nhớ
  }
};

const menuButton = "flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-semibold text-slate-700 transition hover:bg-slate-100";
const toolButton =
  "inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 shadow-2xs transition-colors hover:bg-slate-50";
const cellBase = "overflow-hidden text-ellipsis whitespace-nowrap border-b px-2.5 py-1.5";
const alignClass = { left: "text-left", center: "text-center", right: "text-right tabular-nums" };

export function ShopifySheet<R>({
  storageKey, title, columns, rows, rowKey, defaultSort, frozenThrough, loading, onRefresh, searchHint, filters: toolbarFilters, actions, notices,
  rowAction, groupBy, paged = false, note, emptyText = "Không có dữ liệu.",
}: {
  storageKey: string;
  title: string;
  columns: SheetColumn<R>[];
  rows: R[];
  rowKey: (row: R) => string;
  defaultSort: SheetSort;
  /** Mặc định khóa từ đầu bảng đến cột này. */
  frozenThrough: string;
  loading: boolean;
  onRefresh: () => void;
  searchHint: string;
  filters?: ReactNode;
  actions?: ReactNode;
  notices?: ReactNode;
  rowAction?: (row: R) => ReactNode;
  /** Gom nhóm có dòng tổng khi đang xếp theo cột này và không lọc (vd theo tháng). */
  groupBy?: { columnId: string; key: (row: R) => string; label: (key: string) => string };
  paged?: boolean;
  note?: ReactNode;
  emptyText?: string;
}) {
  const layoutKey = `shopify_sheet_${storageKey}`;
  const defaults: SheetLayout = { columns: columns.map((c) => ({ id: c.id, label: c.label, visible: true, width: c.width })), frozenThrough };
  const [layout, setLayoutState] = useState<SheetLayout>(() => restoreLayout(readStorage(layoutKey), defaults));
  const [sort, setSort] = useState<SheetSort>(defaultSort);
  const [filters, setFilters] = useState<ValueFilters>({});
  const [search, setSearch] = useState("");
  const query = useDeferredValue(search);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(50);
  const [zoom, setZoomState] = useState(() => {
    const saved = Number(readStorage(ZOOM_KEY));
    return saved >= 70 && saved <= 120 ? saved : 100;
  });
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [managing, setManaging] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [groupOpen, setGroupOpen] = useState<Record<string, boolean>>({});
  const [boxWidth, setBoxWidth] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const box = boxRef.current?.parentElement;
    if (!box) return;
    const observer = new ResizeObserver(() => setBoxWidth(box.clientWidth));
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  const setLayout = (change: (prev: SheetLayout) => SheetLayout) =>
    setLayoutState((prev) => {
      const next = change(prev);
      writeStorage(layoutKey, next);
      return next;
    });
  const setZoom = (next: number) => {
    const value = Math.min(120, Math.max(70, next));
    setZoomState(value);
    writeStorage(ZOOM_KEY, value);
  };
  const setFilter = (id: string, next: Set<string> | null) => {
    setFilters((prev) => {
      const out = { ...prev };
      if (next) out[id] = next;
      else delete out[id];
      return out;
    });
    setPage(1);
  };

  // ----------------- CỘT: thứ tự, khóa, độ rộng -----------------
  const byId = new Map(columns.map((c) => [c.id, c]));
  const frozenIndex = layout.columns.findIndex((c) => c.id === layout.frozenThrough);
  const shown = layout.columns.flatMap((c, i) => {
    const def = byId.get(c.id);
    return def && c.visible ? [{ def, id: c.id, label: c.label, width: c.width, frozen: i <= frozenIndex }] : [];
  });
  const showIndex = !groupBy;
  const sideWidth = (showIndex ? INDEX_WIDTH : 0) + (rowAction ? ACTION_WIDTH : 0);
  const widths = stretchWidths(
    shown.map((c) => ({ id: c.id, width: c.width, fixed: c.frozen || c.width !== c.def.width })),
    Math.floor(boxWidth / (zoom / 100)) - sideWidth - 1,
  );
  const lastFrozen = shown.filter((c) => c.frozen).at(-1)?.id;
  const lefts = new Map<string, number>();
  shown.filter((c) => c.frozen).reduce((left, c) => {
    lefts.set(c.id, left);
    return left + widths.get(c.id)!;
  }, showIndex ? INDEX_WIDTH : 0);
  const tableWidth = sideWidth + [...widths.values()].reduce((s, w) => s + w, 0);
  const freeze = (c: (typeof shown)[number]) =>
    c.frozen
      ? { style: { position: "sticky" as const, left: lefts.get(c.id), zIndex: 10 }, className: c.id === lastFrozen ? "shadow-[3px_0_6px_-2px_rgba(0,0,0,0.15)]" : "" }
      : { style: undefined, className: "" };

  // ----------------- DÒNG: lọc, sắp xếp, trang -----------------
  const view = useMemo(() => applySheet(rows, columns, filters, query, sort), [rows, columns, filters, query, sort]);
  const filtered = Object.keys(filters).length > 0 || query.trim() !== "";
  const totalPages = Math.max(1, Math.ceil(view.length / limit));
  const currentPage = Math.min(page, totalPages);
  const from = paged ? (currentPage - 1) * limit : 0;
  const pageRows = paged ? view.slice(from, from + limit) : view;
  const groups = useMemo(() => {
    if (!groupBy || filtered || sort.id !== groupBy.columnId) return null;
    const map = new Map<string, R[]>();
    for (const r of view) {
      const list = map.get(groupBy.key(r));
      if (list) list.push(r);
      else map.set(groupBy.key(r), [r]);
    }
    return [...map.entries()].map(([key, list]) => ({ key, rows: list }));
  }, [groupBy, filtered, sort.id, view]);
  // Chỉ mở sẵn nhóm mới nhất
  const newest = groups?.reduce((max, g) => (g.key > max ? g.key : max), "");
  const isOpen = (key: string) => groupOpen[key] ?? key === newest;
  const allOpen = groups?.every((g) => isOpen(g.key)) ?? false;

  const autoFit = (id: string) => {
    const col = shown.find((c) => c.id === id);
    if (!col) return;
    const measure = createTextWidthMeasurer("600 13px system-ui, sans-serif");
    const widest = rows.reduce((max, r) => Math.max(max, measure(col.def.text(r))), measure(col.label) * 1.1 + 18);
    const width = Math.min(480, Math.max(54, Math.ceil(widest + 26)));
    setLayout((prev) => ({ ...prev, columns: prev.columns.map((c) => (c.id === id ? { ...c, width } : c)) }));
  };
  const drop = () => {
    if (dragId && overId && dragId !== overId) {
      setLayout((prev) => {
        const next = [...prev.columns];
        const to = next.findIndex((c) => c.id === overId);
        const [moved] = next.splice(next.findIndex((c) => c.id === dragId), 1);
        next.splice(to, 0, moved);
        return { ...prev, columns: next };
      });
    }
    setDragId(null);
    setOverId(null);
  };

  // Chữ TOTAL / tên tháng nằm ở cột đầu tiên không có số tổng
  const labelId = (shown.find((c) => !c.def.total) ?? shown[0])?.id;
  const summaryCells = (list: R[], label: ReactNode, background: string) => (
    <>
      {showIndex && <td style={{ position: "sticky", left: 0, zIndex: 11 }} className={`${cellBase} ${background}`} />}
      {shown.map((c) => {
        const f = freeze(c);
        return (
          <td key={c.id} style={f.style} className={`${cellBase} font-bold ${c.def.result ? "!text-black" : "!text-slate-950"} ${alignClass[c.def.align ?? "left"]} ${c.def.result ? resultBg(c.def.result(list)) : background} ${f.className}`}>
            {c.id === labelId ? label : c.def.total?.(list, filtered)}
          </td>
        );
      })}
      {rowAction && <td className={`${cellBase} ${background}`} />}
    </>
  );
  const bodyRow = (row: R, index: number) => (
    <tr key={rowKey(row)} className="group">
      {showIndex && (
        <td style={{ position: "sticky", left: 0, zIndex: 11 }} className={`${cellBase} bg-white text-center group-hover:bg-amber-50`}>{index + 1}</td>
      )}
      {shown.map((c) => {
        const f = freeze(c);
        return (
          <td
            key={c.id}
            style={f.style}
            title={c.def.text(row) || undefined}
            className={`${cellBase} ${c.def.result ? resultBg(c.def.result([row])) : "bg-white group-hover:bg-amber-50"} ${alignClass[c.def.align ?? "left"]} ${c.def.className ?? ""} ${f.className}`}
          >
            {c.def.render ? c.def.render(row) : c.def.text(row)}
          </td>
        );
      })}
      {rowAction && <td className={`${cellBase} bg-white !px-1 !py-0.5 text-center group-hover:bg-amber-50`}>{rowAction(row)}</td>}
    </tr>
  );

  const menuColumn = menu ? shown.find((c) => c.id === menu.id) : undefined;
  const labelOf = (id: string) => layout.columns.find((c) => c.id === id)?.label ?? id;
  const managed: ColumnConfig[] = layout.columns.map((c) => ({
    id: c.id, label: c.label, defaultLabel: byId.get(c.id)?.label ?? c.id, visible: c.visible, width: c.width, align: byId.get(c.id)?.align,
  }));

  return (
    <>
      <Toolbar
        loading={loading}
        onRefresh={onRefresh}
        actions={
          <>
            {groups && groups.length > 1 && (
              <button type="button" onClick={() => setGroupOpen(Object.fromEntries(groups.map((g) => [g.key, !allOpen])))} className={toolButton}>
                {allOpen ? <CaretUpIcon size={13} weight="bold" /> : <CaretDownIcon size={13} weight="bold" />}
                {allOpen ? "Thu gọn tháng" : "Mở hết tháng"}
              </button>
            )}
            <button type="button" onClick={() => setManaging(true)} className={toolButton}>
              <SlidersHorizontalIcon size={14} className="text-slate-600" />
              Tùy chỉnh cột
            </button>
            {actions}
          </>
        }
      >
        {toolbarFilters}
        <div className="relative">
          <MagnifyingGlassIcon size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
          <input
            type="search"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            placeholder={searchHint}
            aria-label={searchHint}
            className={`${controlClass} w-52 !pl-8 font-medium`}
          />
        </div>
        <div className="flex h-9 items-center overflow-hidden rounded-lg border border-slate-300 bg-white shadow-2xs">
          <button type="button" aria-label="Thu nhỏ bảng" title="Thu nhỏ" onClick={() => setZoom(zoom - 5)} className="grid h-full cursor-pointer place-items-center px-2 text-slate-600 hover:bg-slate-100">
            <MinusIcon size={12} weight="bold" />
          </button>
          <span className="min-w-[42px] select-none text-center text-xs font-bold text-slate-700">{zoom}%</span>
          <button type="button" aria-label="Phóng to bảng" title="Phóng to" onClick={() => setZoom(zoom + 5)} className="grid h-full cursor-pointer place-items-center px-2 text-slate-600 hover:bg-slate-100">
            <PlusIcon size={12} weight="bold" />
          </button>
        </div>
      </Toolbar>
      {notices}
      {Object.keys(filters).length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs shadow-2xs">
          <span className="inline-flex items-center gap-1 font-bold text-amber-900"><FunnelIcon size={12} weight="fill" /> Đang lọc:</span>
          {Object.entries(filters).map(([id, values]) => (
            <span key={id} className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2 py-0.5">
              <span className="font-semibold text-slate-600">{labelOf(id)}:</span>
              <b className="max-w-[320px] truncate text-slate-900">{[...values].slice(0, 3).join(", ")}{values.size > 3 ? ` +${values.size - 3}` : ""}</b>
              <button type="button" aria-label={`Bỏ lọc ${labelOf(id)}`} onClick={() => setFilter(id, null)} className="ml-0.5 cursor-pointer text-slate-500 hover:text-rose-600">
                <XIcon size={11} weight="bold" />
              </button>
            </span>
          ))}
          <button type="button" onClick={() => { setFilters({}); setPage(1); }} className="ml-1 cursor-pointer font-bold text-rose-700 hover:underline">Xóa tất cả lọc</button>
        </div>
      )}
      <SheetFrame
        loading={loading}
        footer={
          <>
            {note && <SheetFooter>{note}</SheetFooter>}
            {paged && (
              <PaginationBar
                page={currentPage}
                totalPages={totalPages}
                totalItems={view.length}
                limit={limit}
                onPageChange={setPage}
                onLimitChange={(n) => { setLimit(n); setPage(1); }}
                label="dòng"
              />
            )}
          </>
        }
      >
        <div ref={boxRef} className="w-max overflow-x-clip" style={{ zoom: `${zoom}%` }}>
          <table className={sheetTableClass} style={{ width: tableWidth }}>
            <colgroup>
              {showIndex && <col style={{ width: INDEX_WIDTH }} />}
              {shown.map((c) => <col key={c.id} style={{ width: widths.get(c.id) }} />)}
              {rowAction && <col style={{ width: ACTION_WIDTH }} />}
            </colgroup>
            <thead className={sheetHeadClass}>
              <tr className="acc-col-head-row">
                {showIndex && <th style={{ position: "sticky", left: 0, zIndex: 41 }} className="bg-[#ff9900] px-1 py-2.5 text-center text-slate-950">STT</th>}
                {shown.map((c) => {
                  const config = managed.find((m) => m.id === c.id);
                  return (
                    <ColumnHeaderCell
                      key={c.id}
                      col={config}
                      isFrozen={c.frozen}
                      isBoundary={c.id === lastFrozen}
                      style={c.frozen ? { left: lefts.get(c.id) } : undefined}
                      className="bg-[#ff9900] px-2.5 py-2.5 text-slate-950"
                      draggable
                      isDragging={dragId === c.id}
                      isDragOver={overId === c.id && dragId !== c.id}
                      onDragStart={() => setDragId(c.id)}
                      onDragOver={(e) => { e.preventDefault(); if (overId !== c.id) setOverId(c.id); }}
                      onDragLeave={() => setOverId(null)}
                      onDrop={drop}
                      onDragEnd={() => { setDragId(null); setOverId(null); }}
                      onResize={(id, width) => setLayout((prev) => ({ ...prev, columns: prev.columns.map((x) => (x.id === id ? { ...x, width } : x)) }))}
                      onAutoFit={autoFit}
                      onColumnClick={(id, e) => {
                        const box = e.currentTarget.getBoundingClientRect();
                        setMenu({ id, x: box.left, y: box.bottom });
                      }}
                    >
                      <span
                        title={c.def.note ? `${c.label} = ${c.def.note}` : `Bấm để sắp xếp / lọc / tùy chọn cột ${c.label}`}
                        className={`flex items-center gap-1 ${c.def.align === "right" ? "justify-end" : c.def.align === "center" ? "justify-center" : ""}`}
                      >
                        <span className="truncate">{c.label}</span>
                        {sort.id === c.id && (sort.dir === "asc" ? <CaretUpIcon size={12} weight="bold" className="shrink-0" /> : <CaretDownIcon size={12} weight="bold" className="shrink-0" />)}
                        {filters[c.id] && <FunnelIcon size={11} weight="fill" className="shrink-0" />}
                      </span>
                    </ColumnHeaderCell>
                  );
                })}
                {rowAction && <th className="bg-[#ff9900]"><span className="sr-only">Xóa</span></th>}
              </tr>
              {view.length > 0 && shown.some((c) => c.def.total) && (
                <tr>{summaryCells(view, `TOTAL (${view.length.toLocaleString("en-US")})`, "bg-[#ffe699]")}</tr>
              )}
            </thead>
            <tbody>
              {view.length === 0 && (
                <tr>
                  <td colSpan={shown.length + (showIndex ? 1 : 0) + (rowAction ? 1 : 0)} className="px-3 py-16 text-center">
                    {loading ? "Đang tải…" : filtered ? "Không có dòng nào khớp bộ lọc." : emptyText}
                  </td>
                </tr>
              )}
              {groups
                ? groups.flatMap((g) => [
                    <tr key={`group-${g.key}`}>
                      {summaryCells(
                        g.rows,
                        <button type="button" aria-expanded={isOpen(g.key)} onClick={() => setGroupOpen((p) => ({ ...p, [g.key]: !isOpen(g.key) }))} className="inline-flex cursor-pointer items-center gap-1.5 font-bold">
                          <CaretRightIcon size={12} weight="bold" className={`transition-transform ${isOpen(g.key) ? "rotate-90" : ""}`} />
                          {groupBy!.label(g.key)}
                        </button>,
                        "bg-[#fde2c4]",
                      )}
                    </tr>,
                    ...(isOpen(g.key) ? g.rows.map(bodyRow) : []),
                  ])
                : pageRows.map((r, i) => bodyRow(r, from + i))}
            </tbody>
          </table>
        </div>
      </SheetFrame>
      {menu && menuColumn && (
        <ColumnHeaderMenu
          key={menu.id}
          anchor={menu}
          title={menuColumn.label}
          sortDir={sort.id === menu.id ? sort.dir : null}
          textSort={menuColumn.def.align !== "right"}
          onSort={(dir) => { setSort({ id: menu.id, dir }); setPage(1); }}
          actions={
            <>
              {menuColumn.def.note && (
                <p className="mb-1 rounded-lg bg-slate-100 px-2.5 py-2 text-[13px] leading-snug text-slate-800"><b>Công thức:</b> {menuColumn.def.note}</p>
              )}
              <button type="button" onClick={() => autoFit(menu.id)} className={menuButton}>
                <SlidersHorizontalIcon size={14} className="shrink-0 text-amber-600" /> Vừa khít nội dung
              </button>
              <button type="button" onClick={() => setManaging(true)} className={menuButton}>
                <PencilSimpleIcon size={14} className="shrink-0 text-slate-500" /> Tùy chỉnh cột
              </button>
              {menu.id === lastFrozen ? (
                <button type="button" onClick={() => setLayout((prev) => ({ ...prev, frozenThrough: null }))} className={menuButton}>
                  <LockOpenIcon size={14} weight="bold" className="shrink-0 text-amber-600" /> Bỏ khóa cột
                </button>
              ) : (
                <button type="button" onClick={() => setLayout((prev) => ({ ...prev, frozenThrough: menu.id }))} className={`${menuButton} bg-amber-50 !text-amber-950 hover:!bg-amber-100`}>
                  <LockIcon size={14} weight="bold" className="shrink-0 text-amber-600" /> Khóa đến cột này
                </button>
              )}
              {shown.length > 1 && (
                <button
                  type="button"
                  onClick={() => setLayout((prev) => ({ ...prev, columns: prev.columns.map((c) => (c.id === menu.id ? { ...c, visible: false } : c)) }))}
                  className={`${menuButton} !text-rose-700 hover:!bg-rose-50`}
                >
                  <EyeSlashIcon size={14} className="shrink-0 text-rose-500" /> Ẩn cột này
                </button>
              )}
            </>
          }
          options={sheetFilterOptions(rows, columns, menu.id, filters)}
          selected={filters[menu.id]}
          onApply={(next) => setFilter(menu.id, next)}
          onClose={() => setMenu(null)}
        />
      )}
      <ColumnManagerModal
        isOpen={managing}
        onClose={() => setManaging(false)}
        title={title}
        columns={managed}
        allowAddColumn={false}
        onSave={(next) =>
          setLayout((prev) => restoreLayout({ frozenThrough: prev.frozenThrough, columns: next.map((c) => ({ id: c.id, label: c.label, visible: c.visible, width: c.width })) }, defaults))}
        onReset={() => setLayout(() => defaults)}
      />
    </>
  );
}
