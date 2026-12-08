"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { CaretDownIcon, CheckIcon } from "@phosphor-icons/react";

// Ô chọn trạng thái SKU (Tất cả / Win / Test / Huỷ) thay <select> của trình duyệt — cùng kiểu StoreSelect:
// nút có chấm màu + nhãn, bấm mở danh sách nổi (portal, position: fixed để không bị cắt trong khung overflow).
// Hiệu ứng: mở = mờ dần + phóng nhẹ từ góc trên trái (160ms, ease-out), các dòng hiện so le; đóng nhanh hơn (120ms).
// Người dùng bật "giảm chuyển động" thì chỉ còn mờ dần. Bàn phím: ↑ ↓ di chuyển, Enter chọn, Esc đóng.

export interface StatusOption {
  value: string;
  label: string;
  /** Lớp màu chấm, vd "bg-emerald-500". */
  dot: string;
  /** Lớp màu dòng đang chọn (nền + chữ), vd "bg-emerald-50 text-emerald-900". */
  tint: string;
  /** Dòng giải thích nhỏ dưới nhãn. */
  hint?: string;
}

const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];

export function StatusSelect({
  options,
  value,
  onChange,
  label = "Trạng thái",
  "aria-label": ariaLabel = "Lọc trạng thái",
}: {
  options: StatusOption[];
  value: string;
  onChange: (value: string) => void;
  label?: string;
  "aria-label"?: string;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  const current = options.find((o) => o.value === value) ?? options[0];

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || popRef.current?.contains(t)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  // Đặt danh sách ngay dưới nút; cuộn / đổi cỡ cửa sổ thì đặt lại
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = btnRef.current?.getBoundingClientRect();
      if (r) setPos({ top: r.bottom + 6, left: r.left, width: Math.max(r.width, 200) });
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open]);

  const openList = () => {
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    setOpen(true);
  };
  const choose = (o: StatusOption) => {
    setOpen(false);
    btnRef.current?.focus();
    if (o.value !== value) onChange(o.value);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!open) {
      if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openList();
      }
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      btnRef.current?.focus();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(options.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (options[active]) choose(options[active]);
    }
  };

  return (
    <div ref={ref} className="relative inline-block" onKeyDown={onKeyDown}>
      <button
        ref={btnRef}
        type="button"
        aria-label={`${ariaLabel}: ${current.label}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => (open ? setOpen(false) : openList())}
        className={`flex h-9 items-center gap-2 rounded-lg border bg-white pl-2.5 pr-2 shadow-2xs transition-[border-color,box-shadow] duration-150 cursor-pointer ${
          open ? "border-amber-500 ring-2 ring-amber-500/20" : "border-slate-300 hover:border-slate-400"
        }`}
      >
        <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-full transition-colors duration-200 ${current.dot}`} />
        <span className="text-xs font-semibold text-slate-500">{label}</span>
        <span className="min-w-[44px] text-left text-xs font-bold text-slate-900 sm:text-sm">{current.label}</span>
        <CaretDownIcon
          aria-hidden="true"
          size={12}
          weight="bold"
          className={`shrink-0 text-slate-400 transition-transform duration-200 ease-out ${open ? "rotate-180" : ""}`}
        />
      </button>

      {typeof document !== "undefined" &&
        createPortal(
          <AnimatePresence>
            {open && pos && (
              <motion.div
                ref={popRef}
                key="status-pop"
                style={{ position: "fixed", top: pos.top, left: pos.left, width: pos.width, transformOrigin: "top left" }}
                initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: -4 }}
                animate={{ opacity: 1, scale: 1, y: 0, transition: { duration: 0.16, ease: EASE_OUT } }}
                exit={reduce ? { opacity: 0, transition: { duration: 0.1 } } : { opacity: 0, scale: 0.98, y: -2, transition: { duration: 0.12, ease: "easeIn" } }}
                className="font-accounting-system z-[1000] overflow-hidden rounded-xl border border-slate-200 bg-white p-1.5 shadow-[0_12px_32px_-8px_rgba(15,23,42,0.25)]"
              >
                <ul role="listbox" aria-label={ariaLabel}>
                  {options.map((o, i) => {
                    const selected = o.value === value;
                    return (
                      <motion.li
                        key={o.value || "all"}
                        role="option"
                        aria-selected={selected}
                        initial={reduce ? false : { opacity: 0, y: -3 }}
                        animate={{ opacity: 1, y: 0, transition: { delay: reduce ? 0 : 0.02 + i * 0.025, duration: 0.14, ease: EASE_OUT } }}
                        onMouseEnter={() => setActive(i)}
                        onClick={() => choose(o)}
                        className={`flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 transition-colors duration-100 ${
                          selected ? `${o.tint} font-bold` : i === active ? "bg-slate-100 text-slate-900" : "text-slate-700"
                        }`}
                      >
                        <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-full ${o.dot}`} />
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-semibold">{o.label}</span>
                          {o.hint && <span className="block text-[11px] font-medium text-slate-500">{o.hint}</span>}
                        </span>
                        {selected && <CheckIcon aria-hidden="true" size={15} weight="bold" className="shrink-0" />}
                      </motion.li>
                    );
                  })}
                </ul>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </div>
  );
}
