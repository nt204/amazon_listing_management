"use client";

import { useEffect, useRef, useState } from "react";
import { CalendarBlankIcon, CaretDownIcon, CaretLeftIcon, CaretRightIcon } from "@phosphor-icons/react";
import { snapshotEndLabel, vnMonth } from "@/lib/niche-research/snapshot-month";

// Chọn tháng để xem lại Khám phá ngách như cuối tháng đó. Chỉ bấm được tháng đã có dữ liệu quét.

const label = (month: string) => `Tháng ${Number(month.slice(5))}/${month.slice(0, 4)}`;

export function SnapshotMonthPicker({
  value,
  firstMonth,
  onChange,
}: {
  /** "YYYY-MM"; null = bản quét mới nhất. */
  value: string | null;
  /** Tháng đầu tiên có dữ liệu quét (null = chưa tải xong). */
  firstMonth: string | null;
  onChange: (month: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const thisMonth = vnMonth();
  const [year, setYear] = useState(() => Number((value ?? thisMonth).slice(0, 4)));
  const ref = useRef<HTMLDivElement>(null);
  const first = firstMonth ?? thisMonth;

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  function pick(month: string | null) {
    onChange(month);
    setOpen(false);
  }

  const yearButton =
    "flex size-9 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100 disabled:cursor-not-allowed disabled:text-slate-300 disabled:hover:bg-transparent";

  return (
    <div ref={ref} data-tour="niche-month-picker" className={`relative text-[14px]/[20px] ${open ? "z-[60]" : ""}`}>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Xem dữ liệu của: ${value ? label(value) : "Mới nhất"}`}
        title="Xem lại sản phẩm đã crawl ở tháng trước"
        onClick={() => {
          setYear(Number((value ?? thisMonth).slice(0, 4)));
          setOpen((v) => !v);
        }}
        className={`flex min-h-[40px] items-center gap-2 whitespace-nowrap rounded-lg border px-3 font-semibold transition-colors ${
          value ? "border-amber-400 bg-amber-50 text-amber-900" : "border-slate-300 bg-white text-slate-900 shadow-xs hover:border-[#2D8952]"
        }`}
      >
        <CalendarBlankIcon aria-hidden="true" size={18} weight="bold" className={value ? "text-amber-600" : "text-[#2D8952]"} />
        {value ? label(value) : "Mới nhất"}
        <CaretDownIcon aria-hidden="true" size={12} weight="bold" className={`text-slate-400 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Chọn tháng muốn xem lại"
          className="absolute right-0 top-full mt-1.5 w-[300px] max-w-[calc(100vw-2rem)] rounded-xl border border-slate-300 bg-white p-4 shadow-2xl"
        >
          <div className="mb-3 flex items-center justify-between">
            <button type="button" aria-label="Năm trước" disabled={year <= Number(first.slice(0, 4))} onClick={() => setYear(year - 1)} className={yearButton}>
              <CaretLeftIcon size={17} weight="bold" />
            </button>
            <span className="text-[15px] font-bold tabular-nums text-slate-900">{year}</span>
            <button type="button" aria-label="Năm sau" disabled={year >= Number(thisMonth.slice(0, 4))} onClick={() => setYear(year + 1)} className={yearButton}>
              <CaretRightIcon size={17} weight="bold" />
            </button>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`).map((month) => {
              const disabled = month < first || month > thisMonth;
              return (
                <button
                  key={month}
                  type="button"
                  disabled={disabled}
                  aria-pressed={month === value}
                  title={disabled ? "Tháng này chưa có dữ liệu quét" : `Dữ liệu tính tới hết ${snapshotEndLabel(month)}`}
                  onClick={() => pick(month)}
                  className={`h-11 rounded-lg text-[13px] font-semibold transition-colors disabled:cursor-not-allowed disabled:text-slate-300 ${
                    month === value ? "bg-[#2D8952] text-white" : "text-slate-700 enabled:hover:bg-[#ECFDF5] enabled:hover:text-[#236E41]"
                  }`}
                >
                  Tháng {Number(month.slice(5))}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            aria-pressed={value === null}
            onClick={() => pick(null)}
            className={`mt-3 min-h-[40px] w-full rounded-lg border font-semibold transition-colors ${
              value === null ? "border-[#2D8952] bg-[#D1FAE5] text-[#236E41]" : "border-slate-300 text-slate-700 hover:border-[#2D8952] hover:text-[#236E41]"
            }`}
          >
            Mới nhất
          </button>
        </div>
      )}
    </div>
  );
}

/** Dải báo đang xem dữ liệu của tháng đã chọn, kèm nút quay về bản mới nhất. */
export function SnapshotMonthNotice({ month, onReset }: { month: string; onReset: () => void }) {
  const ended = month < vnMonth();
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-amber-200 bg-amber-50 px-4 py-2 text-[14px] text-amber-900">
      <span>
        {ended
          ? `Đang xem dữ liệu cũ: mỗi ngách là bản quét cuối cùng tính tới hết ${snapshotEndLabel(month)}. Sản phẩm có thể đã ngừng bán.`
          : `${label(month)} chưa hết nên đang giống bản mới nhất. Sau ngày ${snapshotEndLabel(month)}, bản này được giữ nguyên để xem lại.`}
      </span>
      <button type="button" onClick={onReset} className="min-h-[32px] rounded-md px-2 font-semibold text-[#236E41] hover:bg-white">
        Về bản mới nhất
      </button>
    </div>
  );
}
