"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { CalendarBlank, CaretLeft, CaretRight, X } from "@phosphor-icons/react";

interface AccountingFileDatePickerProps {
  value: string; // "ALL" | "YYYY-MM-DD" | "YYYY-MM"
  onChange: (value: string) => void;
  availableDates: string[];
  mode?: "date" | "month";
}

const WEEKDAYS = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];
const MONTHS = [
  "Thg 1", "Thg 2", "Thg 3", "Thg 4",
  "Thg 5", "Thg 6", "Thg 7", "Thg 8",
  "Thg 9", "Thg 10", "Thg 11", "Thg 12",
];

function parseInitialYearMonth(value: string, availableDates: string[]): { year: number; month: number } {
  const ref = value !== "ALL" ? value : availableDates[0];
  if (ref) {
    const m = ref.match(/^(\d{4})-(\d{2})/);
    if (m) {
      return { year: Number(m[1]), month: Math.max(0, Math.min(11, Number(m[2]) - 1)) };
    }
  }
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() };
}

function formatDisplayLabel(value: string, mode: "date" | "month"): string {
  if (value === "ALL") {
    return mode === "month" ? "Tất cả các tháng" : "Tất cả các ngày";
  }
  if (mode === "month" && /^\d{4}-\d{2}$/.test(value)) {
    const [y, m] = value.split("-");
    return `Tháng ${m}/${y}`;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split("-");
    return `${d}/${m}/${y}`;
  }
  return value;
}

export function AccountingFileDatePicker({
  value,
  onChange,
  availableDates,
  mode = "date",
}: AccountingFileDatePickerProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const initial = useMemo(() => parseInitialYearMonth(value, availableDates), [value, availableDates]);
  const [viewYear, setViewYear] = useState(initial.year);
  const [viewMonth, setViewMonth] = useState(initial.month);

  useEffect(() => {
    if (open) {
      const next = parseInitialYearMonth(value, availableDates);
      setViewYear(next.year);
      setViewMonth(next.month);
    }
  }, [open, value, availableDates]);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const availableSet = useMemo(() => new Set(availableDates), [availableDates]);

  // Build Monday-first calendar cells for (viewYear, viewMonth)
  const calendarDays = useMemo(() => {
    const firstDayOfMonth = new Date(viewYear, viewMonth, 1);
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    // JS getDay(): 0 = Sun, 1 = Mon ... 6 = Sat -> Monday-first offset (0..6)
    const startOffset = (firstDayOfMonth.getDay() + 6) % 7;

    const cells: Array<{ day: number | null; iso: string | null }> = [];
    for (let i = 0; i < startOffset; i++) {
      cells.push({ day: null, iso: null });
    }
    const mm = String(viewMonth + 1).padStart(2, "0");
    for (let d = 1; d <= daysInMonth; d++) {
      const dd = String(d).padStart(2, "0");
      cells.push({ day: d, iso: `${viewYear}-${mm}-${dd}` });
    }
    return cells;
  }, [viewYear, viewMonth]);

  const goPrevMonth = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const goNextMonth = () => {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const handleSelect = (nextValue: string) => {
    onChange(nextValue);
    setOpen(false);
  };

  return (
    <div ref={containerRef} className="relative">
      <div className="inline-flex items-center bg-slate-50 border border-slate-200 hover:border-indigo-300 rounded-xl transition">
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-semibold text-slate-800 cursor-pointer"
        >
          <CalendarBlank size={17} weight={value !== "ALL" ? "bold" : "regular"} className={value !== "ALL" ? "text-indigo-600" : "text-slate-500"} />
          <span>{formatDisplayLabel(value, mode)}</span>
        </button>
        {value !== "ALL" && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onChange("ALL");
              setOpen(false);
            }}
            className="pr-3 pl-1 py-2 text-slate-400 hover:text-slate-700 cursor-pointer"
            title="Xóa lọc tháng"
          >
            <X size={14} weight="bold" />
          </button>
        )}
      </div>

      {open && (
        <div className="absolute left-0 top-full mt-2 z-50 w-80 bg-white rounded-2xl border border-slate-200 shadow-xl p-4 select-none">
          {mode === "month" ? (
            <>
              <div className="flex items-center justify-between mb-3">
                <button
                  type="button"
                  onClick={() => setViewYear((y) => y - 1)}
                  className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 cursor-pointer"
                  aria-label="Năm trước"
                >
                  <CaretLeft size={16} weight="bold" />
                </button>
                <span className="text-sm font-bold text-slate-900">Năm {viewYear}</span>
                <button
                  type="button"
                  onClick={() => setViewYear((y) => y + 1)}
                  className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 cursor-pointer"
                  aria-label="Năm sau"
                >
                  <CaretRight size={16} weight="bold" />
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2">
                {MONTHS.map((label, idx) => {
                  const ym = `${viewYear}-${String(idx + 1).padStart(2, "0")}`;
                  const hasData = availableSet.has(ym);
                  const isSelected = value === ym;
                  return (
                    <button
                      key={ym}
                      type="button"
                      disabled={!hasData}
                      onClick={() => handleSelect(ym)}
                      className={`py-2.5 rounded-xl text-sm font-semibold transition flex flex-col items-center justify-center gap-1 ${
                        isSelected
                          ? "bg-indigo-600 text-white shadow-xs cursor-pointer"
                          : hasData
                          ? "text-slate-800 hover:bg-indigo-50 hover:text-indigo-700 cursor-pointer"
                          : "text-slate-300 cursor-not-allowed"
                      }`}
                    >
                      <span>{label}</span>
                      {hasData && (
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            isSelected ? "bg-white" : "bg-indigo-500"
                          }`}
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between mb-2">
                <button
                  type="button"
                  onClick={goPrevMonth}
                  className="p-1 rounded-md hover:bg-slate-100 text-slate-600 cursor-pointer"
                  aria-label="Tháng trước"
                >
                  <CaretLeft size={14} weight="bold" />
                </button>
                <span className="text-xs font-bold text-slate-900">
                  Tháng {viewMonth + 1} / {viewYear}
                </span>
                <button
                  type="button"
                  onClick={goNextMonth}
                  className="p-1 rounded-md hover:bg-slate-100 text-slate-600 cursor-pointer"
                  aria-label="Tháng sau"
                >
                  <CaretRight size={14} weight="bold" />
                </button>
              </div>

              <div className="grid grid-cols-7 gap-0.5 text-center mb-1">
                {WEEKDAYS.map((wd) => (
                  <div key={wd} className="text-[10px] font-bold text-slate-400 py-1">
                    {wd}
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-0.5 text-center">
                {calendarDays.map((cell, idx) => {
                  if (!cell.day || !cell.iso) {
                    return <div key={`empty-${idx}`} className="h-8" />;
                  }
                  const hasData = availableSet.has(cell.iso);
                  const isSelected = value === cell.iso;
                  return (
                    <button
                      key={cell.iso}
                      type="button"
                      disabled={!hasData}
                      onClick={() => handleSelect(cell.iso!)}
                      className={`h-8 rounded-lg text-xs transition flex flex-col items-center justify-center relative ${
                        isSelected
                          ? "bg-indigo-600 text-white font-bold shadow-xs cursor-pointer"
                          : hasData
                          ? "text-slate-800 font-semibold hover:bg-indigo-50 hover:text-indigo-700 cursor-pointer"
                          : "text-slate-300 font-normal cursor-not-allowed"
                      }`}
                    >
                      <span className="leading-none">{cell.day}</span>
                      {hasData && (
                        <span
                          className={`mt-0.5 h-1 w-1 rounded-full ${
                            isSelected ? "bg-white" : "bg-indigo-500"
                          }`}
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </>
          )}

          <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2">
            {availableDates[0] ? (
              <button
                type="button"
                onClick={() => handleSelect(availableDates[0])}
                className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 px-2.5 py-1.5 rounded-lg hover:bg-indigo-50 transition cursor-pointer"
              >
                Mới nhất ({formatDisplayLabel(availableDates[0], mode)})
              </button>
            ) : (
              <span />
            )}
            <button
              type="button"
              onClick={() => handleSelect("ALL")}
              className="text-xs font-semibold text-slate-600 hover:text-slate-900 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 transition cursor-pointer"
            >
              Tất cả
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
