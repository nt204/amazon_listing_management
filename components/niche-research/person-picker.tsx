"use client";

// Ô chọn người gửi yêu cầu (Ngách của tôi): Của tôi / Mọi người (mục con: từng người kèm số ngách) / bảng thống kê, có ô tìm.
// Bàn phím: ↑ ↓ di chuyển, Enter chọn, Esc đóng. Vẽ qua portal để không bị cắt trong khung overflow-clip.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CaretDownIcon, ChartBarIcon, CheckIcon, MagnifyingGlassIcon, UserIcon, UsersIcon } from "@phosphor-icons/react";
import { num } from "./scan-ui";

export interface PersonOption {
  id: string;
  name: string;
  /** Ngách xong + lỗi trong khoảng ngày đang chọn (cùng số với nút "Tất cả"). */
  count: number;
}

/** Giá trị đặc biệt; còn lại là id người gửi. */
export const PICK_MINE = "__mine__";
export const PICK_ALL = "__all__";
export const PICK_TABLE = "__table__";

const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase();
const WIDTH = 300;

function Avatar({ name }: { name: string }) {
  return (
    <span aria-hidden="true" className="flex size-6 shrink-0 items-center justify-center rounded-full bg-[#D1FAE5] text-[11px] font-bold uppercase text-[#236E41]">
      {name.trim().charAt(0) || "?"}
    </span>
  );
}

function IconBox({ children }: { children: ReactNode }) {
  return <span aria-hidden="true" className="flex size-6 shrink-0 items-center justify-center text-[#2D8952]">{children}</span>;
}

export function PersonPicker({
  value,
  people,
  mineCount,
  allCount,
  onChange,
}: {
  value: string;
  people: PersonOption[];
  mineCount: number;
  allCount: number;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  const q = fold(query.trim());
  const options: Array<{ id: string; name: string; count: number | null; icon: ReactNode; child?: boolean }> = [
    { id: PICK_MINE, name: "Của tôi", count: mineCount, icon: <IconBox><UserIcon size={17} weight="bold" /></IconBox> },
    { id: PICK_ALL, name: "Mọi người", count: allCount, icon: <IconBox><UsersIcon size={17} weight="bold" /></IconBox> },
    // Từng người là mục con của "Mọi người"
    ...people.map((p) => ({ ...p, child: true, icon: <Avatar name={p.name} /> })),
    { id: PICK_TABLE, name: "Thống kê theo người", count: null, icon: <IconBox><ChartBarIcon size={17} weight="bold" /></IconBox> },
  ];
  const shown = q ? options.filter((o) => fold(o.name).includes(q)) : options;
  const current = options.find((o) => o.id === value) ?? options[1];

  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) btnRef.current?.focus();
  };
  const toggle = () => {
    if (open) return close();
    setQuery("");
    setActive(Math.max(0, options.findIndex((o) => o.id === value)));
    setOpen(true);
  };
  const choose = (id: string) => {
    close();
    if (id !== value) onChange(id);
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!btnRef.current?.contains(t) && !popRef.current?.contains(t)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = btnRef.current?.getBoundingClientRect();
      if (r) setPos({ top: r.bottom + 6, left: Math.max(8, Math.min(r.left, window.innerWidth - WIDTH - 8)) });
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open]);

  useEffect(() => {
    if (open) popRef.current?.querySelector(`[data-idx="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") close();
    else if (e.key === "Tab") return close();
    else if (e.key === "ArrowDown") setActive((a) => Math.min(shown.length - 1, a + 1));
    else if (e.key === "ArrowUp") setActive((a) => Math.max(0, a - 1));
    else if (e.key === "Enter") {
      if (shown[active]) choose(shown[active].id);
    } else return;
    e.preventDefault();
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        aria-label={`Người gửi: ${current.name}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={toggle}
        onKeyDown={(e) => {
          if (!open && e.key === "ArrowDown") {
            e.preventDefault();
            toggle();
          }
        }}
        className={`inline-flex h-9 min-w-40 max-w-64 items-center gap-1.5 rounded-lg border bg-white px-2 text-[13px] font-semibold text-slate-900 transition-colors ${open ? "border-[#2D8952] ring-2 ring-[#2D8952]/20" : "border-slate-300 hover:border-[#2D8952]"}`}
      >
        {current.icon}
        <span className="flex-1 truncate text-left">{current.name}</span>
        <CaretDownIcon size={12} weight="bold" aria-hidden="true" className={`shrink-0 text-slate-400 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && pos && createPortal(
        <div
          ref={popRef}
          onKeyDown={onKeyDown}
          style={{ position: "fixed", top: pos.top, left: pos.left, width: WIDTH }}
          className="z-[1000] overflow-hidden rounded-xl border border-slate-200 bg-white text-[13px] shadow-2xl"
        >
          <label className="relative block border-b border-slate-100 p-2">
            <span className="sr-only">Tìm người gửi</span>
            <MagnifyingGlassIcon size={15} aria-hidden="true" className="absolute left-4.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              autoFocus
              role="combobox"
              aria-expanded="true"
              aria-controls="person-picker-list"
              aria-activedescendant={shown[active] ? `person-picker-${active}` : undefined}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              placeholder="Tìm người gửi"
              className="h-9 w-full rounded-lg border border-slate-300 pl-8 pr-2 text-slate-900 placeholder:text-slate-400 focus:border-[#2D8952] focus:outline-none"
            />
          </label>
          <ul id="person-picker-list" role="listbox" aria-label="Người gửi" className="thin-scrollbar max-h-[min(360px,50vh)] overflow-y-auto p-1.5">
            {shown.map((o, i) => (
              <li
                key={o.id}
                id={`person-picker-${i}`}
                data-idx={i}
                role="option"
                aria-selected={o.id === value}
                onMouseMove={() => setActive(i)}
                onClick={() => choose(o.id)}
                className={`flex cursor-pointer items-center gap-2 px-2 font-semibold ${o.child ? "ml-5 rounded-r-lg border-l-2 border-slate-200 py-1.5 pl-3" : "rounded-lg py-2"} ${!q && o.id === PICK_TABLE ? "sticky -bottom-1.5 mt-1.5 rounded-t-none border-t border-slate-200" : ""} ${i === active ? "bg-slate-100" : "bg-white"} ${o.id === value ? "text-[#236E41]" : o.count === 0 ? "text-slate-400" : "text-slate-800"}`}
              >
                {o.icon}
                <span className="min-w-0 flex-1 truncate" title={o.name}>{o.name}</span>
                {o.id === value && <CheckIcon size={14} weight="bold" aria-hidden="true" className="shrink-0" />}
                {o.count != null && <span className="shrink-0 tabular-nums text-slate-500">{num(o.count)}</span>}
              </li>
            ))}
            {shown.length === 0 && <li className="px-3 py-5 text-center text-slate-500">Không có ai tên như vậy.</li>}
          </ul>
        </div>,
        document.body,
      )}
    </>
  );
}
