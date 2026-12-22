"use client";

// Thanh tab phôi của bảng Thị trường: tự động vừa khung nhìn (không cắt chữ, không cuộn ngang bất tiện).
// Các phôi ít ngách hơn nằm gọn trong popover "Xem thêm / Tất cả phôi" có tìm kiếm & sắp xếp nhanh;
// phôi đang chọn luôn được giữ hiển thị trên thanh chính.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CaretDownIcon, CheckIcon, MagnifyingGlassIcon, SquaresFourIcon, XIcon } from "@phosphor-icons/react";

/** Giá trị đặc biệt: "" = tất cả phôi; FREE_KEYWORD = keyword tự gõ (không ghép phôi). */
export const FREE_KEYWORD = "__free";

function tabLabel(key: string) {
  return key === FREE_KEYWORD ? "Keyword tự do" : key;
}

export function ProductTabs({
  tabs,
  value,
  onChange,
}: {
  /** [phôi, số ngách], đã xếp nhiều ngách trước. */
  tabs: Array<[string, number]>;
  value: string;
  onChange: (value: string) => void;
}) {
  const navRef = useRef<HTMLElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const [fitCount, setFitCount] = useState<number>(tabs.length);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [sortAlpha, setSortAlpha] = useState(false);

  // Đo bề rộng từng tab để biết chính xác bao nhiêu phôi vừa 1 hàng mà không bị cắt
  useLayoutEffect(() => {
    const nav = navRef.current;
    const measure = measureRef.current;
    if (!nav || !measure) return;

    const compute = () => {
      const buttons = Array.from(measure.children) as HTMLElement[];
      if (buttons.length === 0) {
        setFitCount(0);
        return;
      }
      // Chừa chỗ cho nút "+X phôi" + padding ngang
      const moreReserve = 128;
      const totalWidth = nav.clientWidth - 24; // px-3 hai bên
      const widths = buttons.map((el) => el.offsetWidth + 4); // + gap-1 (4px)

      // Nếu tất cả đều vừa không cần nút "+X phôi"
      const sumAll = widths.reduce((acc, w) => acc + w, 0);
      if (sumAll <= totalWidth) {
        setFitCount(buttons.length);
        return;
      }

      const available = Math.max(120, totalWidth - moreReserve);
      let used = 0;
      let count = 0;
      for (const w of widths) {
        if (used + w > available && count >= 1) break;
        used += w;
        count += 1;
      }
      setFitCount(Math.max(1, count));
    };

    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(nav);
    return () => ro.disconnect();
  }, [tabs]);

  // Đóng popover khi click ngoài hoặc nhấn Esc
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!popoverRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    requestAnimationFrame(() => searchRef.current?.focus());
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Nếu phôi đang chọn nằm ngoài nhóm vừa khung thì đưa nó vào vị trí cuối của thanh hiển thị
  const { visibleTabs, hiddenCount } = useMemo(() => {
    if (fitCount >= tabs.length) {
      return { visibleTabs: tabs, hiddenCount: 0 };
    }
    const base = tabs.slice(0, fitCount);
    const activeInBase = base.some(([k]) => k === value);
    if (activeInBase) {
      return { visibleTabs: base, hiddenCount: tabs.length - base.length };
    }
    const activeTab = tabs.find(([k]) => k === value);
    if (!activeTab) {
      return { visibleTabs: base, hiddenCount: tabs.length - base.length };
    }
    const promoted = base.length > 1 ? [...base.slice(0, -1), activeTab] : [activeTab];
    return { visibleTabs: promoted, hiddenCount: tabs.length - promoted.length };
  }, [tabs, fitCount, value]);

  const popoverTabs = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? tabs.filter(([k]) => tabLabel(k).toLowerCase().includes(q))
      : tabs;
    if (!sortAlpha) return list;
    return [...list].sort((a, b) => tabLabel(a[0]).localeCompare(tabLabel(b[0]), "vi"));
  }, [tabs, search, sortAlpha]);

  const tabClass = (active: boolean) =>
    `-mb-px shrink-0 whitespace-nowrap border-b-2 px-3 py-2 transition-colors ${
      active ? "border-[#2D8952] text-[#1E40AF]" : "border-transparent text-slate-500 hover:text-slate-900"
    }`;

  return (
    <nav
      ref={navRef}
      aria-label="Phôi"
      className="relative flex items-end justify-between gap-2 border-b border-slate-100 px-3 pt-2 text-[14px] font-semibold"
    >
      {/* Hàng đo kích thước ẩn để tính số tab vừa khung chính xác; bọc overflow-hidden để không kéo rộng khung trang */}
      <div aria-hidden="true" className="pointer-events-none invisible absolute inset-x-0 top-0 overflow-hidden">
        <div ref={measureRef} className="flex w-max gap-1 whitespace-nowrap">
          {tabs.map(([key, count]) => (
            <span
              key={key}
              className={`shrink-0 px-3 py-2 ${key === FREE_KEYWORD ? "" : "capitalize"}`}
            >
              {tabLabel(key)}
              <span className="ml-1.5 font-normal">{count.toLocaleString("en-US")}</span>
            </span>
          ))}
        </div>
      </div>

      {/* Các phôi ưu tiên vừa khung nhìn */}
      <div className="flex min-w-0 flex-1 items-end gap-1 overflow-hidden">
        {visibleTabs.map(([key, count]) => (
          <button
            key={key}
            type="button"
            aria-current={value === key ? "true" : undefined}
            onClick={() => onChange(key)}
            className={`${tabClass(value === key)} ${key === FREE_KEYWORD ? "" : "capitalize"} cursor-pointer`}
          >
            {tabLabel(key)}
            <span className="ml-1.5 font-normal text-slate-400">{count.toLocaleString("en-US")}</span>
          </button>
        ))}
      </div>

      {/* Nút mở popover xem toàn bộ phôi + tìm kiếm nhanh */}
      {(hiddenCount > 0 || tabs.length > 6) && (
        <div ref={popoverRef} className="relative shrink-0 pb-1.5">
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] font-semibold transition-colors ${
              open
                ? "border-[#2D8952] bg-[#ECFDF5] text-[#236E41]"
                : "border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300 hover:bg-slate-100 hover:text-slate-900"
            }`}
          >
            <SquaresFourIcon size={14} weight="bold" />
            <span>{hiddenCount > 0 ? `+${hiddenCount} phôi` : `Tất cả (${tabs.length})`}</span>
            <CaretDownIcon size={12} weight="bold" className={`transition-transform duration-150 ${open ? "rotate-180" : ""}`} />
          </button>

          {open && (
            <div className="absolute right-0 top-full z-40 mt-1.5 w-[min(540px,calc(100vw-2rem))] rounded-xl border border-slate-200 bg-white p-3 shadow-xl">
              <div className="mb-2.5 flex items-center gap-2">
                <div className="relative flex-1">
                  <MagnifyingGlassIcon size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    ref={searchRef}
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={`Tìm trong ${tabs.length} phôi...`}
                    className="h-8 w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-7 text-[13px] font-medium text-slate-800 placeholder-slate-400 outline-hidden transition-colors focus:border-[#2D8952] focus:bg-white"
                  />
                  {search && (
                    <button
                      type="button"
                      onClick={() => setSearch("")}
                      aria-label="Xoá tìm kiếm phôi"
                      className="absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer text-slate-400 hover:text-slate-600"
                    >
                      <XIcon size={12} />
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setSortAlpha((v) => !v)}
                  title={sortAlpha ? "Đang xếp A–Z, bấm để xếp theo số ngách" : "Đang xếp theo số ngách, bấm để xếp A–Z"}
                  className={`h-8 shrink-0 cursor-pointer rounded-lg border px-2.5 text-[12px] font-semibold transition-colors ${
                    sortAlpha
                      ? "border-[#2D8952] bg-[#ECFDF5] text-[#236E41]"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {sortAlpha ? "A–Z" : "Nhiều ngách"}
                </button>
              </div>

              {popoverTabs.length === 0 ? (
                <p className="py-6 text-center text-[13px] font-normal text-slate-400">
                  Không tìm thấy phôi phù hợp.
                </p>
              ) : (
                <div className="thin-scrollbar grid max-h-[320px] grid-cols-2 gap-1.5 overflow-y-auto pr-0.5 sm:grid-cols-3">
                  {popoverTabs.map(([key, count]) => {
                    const active = value === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => {
                          onChange(key);
                          setOpen(false);
                          setSearch("");
                        }}
                        className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-[13px] transition-colors ${
                          active
                            ? "border-[#2D8952] bg-[#ECFDF5] font-bold text-[#1E40AF]"
                            : "border-slate-100 bg-slate-50/70 font-medium text-slate-700 hover:border-slate-300 hover:bg-white hover:text-slate-900"
                        }`}
                      >
                        <span className={`flex min-w-0 items-center gap-1.5 truncate ${key === FREE_KEYWORD ? "" : "capitalize"}`}>
                          {active && <CheckIcon size={12} weight="bold" className="shrink-0 text-[#2D8952]" />}
                          <span className="truncate">{tabLabel(key)}</span>
                        </span>
                        <span className={`shrink-0 text-[11px] tabular-nums ${active ? "text-[#236E41]" : "text-slate-400"}`}>
                          {count.toLocaleString("en-US")}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </nav>
  );
}
