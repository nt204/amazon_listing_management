"use client";

import React, { useState, useEffect, useLayoutEffect, useRef, useMemo } from "react";
import {
  CalendarBlank,
  CaretLeft,
  CaretRight,
  CaretDown,
  Check,
  X,
} from "@phosphor-icons/react";

export interface DateRange {
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
}

interface Props {
  value: DateRange;
  /** presetId: id preset vừa bấm (this_month, last_week…); không có khi chọn ngày trên lịch hoặc bấm xoá. */
  onChange: (range: DateRange, presetId?: string) => void;
  label?: string;
  minDate?: string; // YYYY-MM-DD
  maxDate?: string; // YYYY-MM-DD
  anchorDate?: string; // Ngày neo cho preset, mặc định là maxDate hoặc hôm nay
  align?: "left" | "right";
  /** id preset hiển thị, theo thứ tự (vd Overview Accounting: thêm this_year / last_year, bỏ last_7_days…). */
  presets?: string[];
  /** This week / This month / This year lấy trọn kỳ (tới thứ Bảy / cuối tháng / 31-12), không dừng ở ngày neo. */
  fullPeriods?: boolean;
  /** Lịch một tháng và bộ chọn kỳ gọn cho Dashboard Accounting trên điện thoại. */
  compactOnMobile?: boolean;
}

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"
];

const PRESETS = [
  { label: "Tất cả thời gian", id: "all" },
  { label: "Today", id: "today" },
  { label: "Yesterday", id: "yesterday" },
  { label: "Last 7 days", id: "last_7_days" },
  { label: "This week", id: "this_week" },
  { label: "Last week", id: "last_week" },
  { label: "Last 30 days", id: "last_30_days" },
  { label: "This month", id: "this_month" },
  { label: "Last month", id: "last_month" },
  { label: "Year to date", id: "ytd" },
  { label: "This year", id: "this_year" },
  { label: "Last year", id: "last_year" },
];

/** Danh sách preset mặc định (giữ như cũ cho PPC / các trang khác); trang nào cần khác thì truyền prop presets. */
const DEFAULT_PRESET_IDS = ["all", "today", "yesterday", "last_7_days", "this_week", "last_week", "last_30_days", "this_month", "last_month", "ytd"];

function padZero(n: number) {
  return n < 10 ? `0${n}` : String(n);
}

function formatDateString(d: Date): string {
  return `${d.getFullYear()}-${padZero(d.getMonth() + 1)}-${padZero(d.getDate())}`;
}

function parseDateString(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function getDaysInMonth(year: number, monthIndex: number): number {
  return new Date(year, monthIndex + 1, 0).getDate();
}

function getFirstDayOfWeek(year: number, monthIndex: number): number {
  return new Date(year, monthIndex, 1).getDay(); // 0 is Sunday
}

export function PpcAmazonDatePicker({
  value,
  onChange,
  label,
  minDate,
  maxDate,
  anchorDate,
  align = "left",
  presets = DEFAULT_PRESET_IDS,
  fullPeriods = false,
  compactOnMobile = false,
}: Props) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  // Popover tràn khỏi mép màn hình (nút nằm sát mép phải mà align="left"…) thì dịch ngang vào trong khung nhìn.
  useLayoutEffect(() => {
    const el = popoverRef.current;
    if (!isOpen || !el) return;
    const fit = () => {
      const anchor = containerRef.current?.getBoundingClientRect();
      if (!anchor) return;
      // Đo theo nút + offsetWidth (không đo rect của popover: hiệu ứng zoom-in đang co 95% lúc mở)
      const width = el.offsetWidth;
      const left = align === "left" ? anchor.left : anchor.right - width;
      const gutter = 16;
      let shift = 0;
      if (left + width > window.innerWidth - gutter) shift = window.innerWidth - gutter - (left + width);
      if (left + shift < gutter) shift = gutter - left;
      // Dùng thuộc tính translate (không phải transform) để không bị animation zoom-in ghi đè
      el.style.translate = shift ? `${Math.round(shift)}px 0` : "";
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [isOpen, align]);

  // Temporary selection state when modal/popover is open
  const [tempStart, setTempStart] = useState<string>(value.startDate);
  const [tempEnd, setTempEnd] = useState<string>(value.endDate);
  const [hoverDate, setHoverDate] = useState<string | null>(null);
  const [isPickingEnd, setIsPickingEnd] = useState(false);
  const [activePreset, setActivePreset] = useState<string | null>(null);

  // Calendar display base: View month 1 (left) and View month 2 (right = month 1 + 1)
  const [leftViewYear, setLeftViewYear] = useState<number>(() => {
    return value.startDate ? parseDateString(value.startDate).getFullYear() : 2026;
  });
  const [leftViewMonth, setLeftViewMonth] = useState<number>(() => {
    // Default left month to September 2026 if matching user screenshot
    if (value.startDate) return parseDateString(value.startDate).getMonth();
    return 8; // September (0-indexed)
  });

  // Calculate right view month & year
  const { rightViewYear, rightViewMonth } = useMemo(() => {
    if (leftViewMonth === 11) {
      return { rightViewYear: leftViewYear + 1, rightViewMonth: 0 };
    }
    return { rightViewYear: leftViewYear, rightViewMonth: leftViewMonth + 1 };
  }, [leftViewYear, leftViewMonth]);

  // Sync internal state when opened or value changed
  useEffect(() => {
    if (isOpen) {
      setTempStart(value.startDate);
      setTempEnd(value.endDate);
      setIsPickingEnd(false);
      setHoverDate(null);
      if (value.startDate) {
        const d = parseDateString(value.startDate);
        setLeftViewYear(d.getFullYear());
        setLeftViewMonth(d.getMonth());
      }
    }
  }, [isOpen, value.startDate, value.endDate]);

  // Close on outside click
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    }
    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => document.removeEventListener("mousedown", handleClickOutside);
    }
  }, [isOpen]);

  const handlePrevMonth = () => {
    if (leftViewMonth === 0) {
      setLeftViewYear((y) => y - 1);
      setLeftViewMonth(11);
    } else {
      setLeftViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (leftViewMonth === 11) {
      setLeftViewYear((y) => y + 1);
      setLeftViewMonth(0);
    } else {
      setLeftViewMonth((m) => m + 1);
    }
  };

  const handlePresetClick = (presetId: string) => {
    setActivePreset(presetId);
    if (presetId === "all" || presetId === "lifetime") {
      setTempStart("");
      setTempEnd("");
      setIsPickingEnd(false);
      onChange({ startDate: "", endDate: "" }, presetId);
      setIsOpen(false);
      return;
    }
    const today = parseDateString(anchorDate || maxDate || formatDateString(new Date()));

    let start = new Date(today);
    let end = new Date(today);

    if (presetId === "today") {
      start = new Date(today);
      end = new Date(today);
    } else if (presetId === "yesterday") {
      start.setDate(today.getDate() - 1);
      end.setDate(today.getDate() - 1);
    } else if (presetId === "last_7_days") {
      start.setDate(today.getDate() - 6);
      end = new Date(today);
    } else if (presetId === "this_week") {
      const day = today.getDay();
      start.setDate(today.getDate() - day);
      end = fullPeriods ? new Date(today.getFullYear(), today.getMonth(), today.getDate() - day + 6) : new Date(today);
    } else if (presetId === "last_week") {
      const day = today.getDay();
      end = new Date(today.getFullYear(), today.getMonth(), today.getDate() - day - 1);
      start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 6);
    } else if (presetId === "last_30_days") {
      start.setDate(today.getDate() - 29);
      end = new Date(today);
    } else if (presetId === "this_month") {
      start = new Date(today.getFullYear(), today.getMonth(), 1);
      end = fullPeriods ? new Date(today.getFullYear(), today.getMonth() + 1, 0) : new Date(today);
    } else if (presetId === "last_month") {
      start = new Date(today.getFullYear(), today.getMonth() - 1, 1);
      end = new Date(today.getFullYear(), today.getMonth(), 0);
    } else if (presetId === "ytd" || presetId === "this_year") {
      start = new Date(today.getFullYear(), 0, 1);
      end = fullPeriods && presetId === "this_year" ? new Date(today.getFullYear(), 11, 31) : new Date(today);
    } else if (presetId === "last_year") {
      start = new Date(today.getFullYear() - 1, 0, 1);
      end = new Date(today.getFullYear() - 1, 11, 31);
    } else if (presetId === "lifetime") {
      start = parseDateString(minDate || "2020-01-01");
      end = new Date(today);
    }

    if (minDate && formatDateString(start) < minDate) start = parseDateString(minDate);
    if (maxDate && formatDateString(end) > maxDate) end = parseDateString(maxDate);
    if (start > end) start = new Date(end);

    const sStr = formatDateString(start);
    const eStr = formatDateString(end);
    setTempStart(sStr);
    setTempEnd(eStr);
    setIsPickingEnd(false);

    // Auto navigate calendar to the selected start
    setLeftViewYear(start.getFullYear());
    setLeftViewMonth(start.getMonth());

    // Auto apply preset and close popover immediately
    onChange({ startDate: sStr, endDate: eStr }, presetId);
    setIsOpen(false);
  };

  const handleDayClick = (dayStr: string) => {
    setActivePreset(null);
    if (!isPickingEnd) {
      // Step 1: Chọn ngày bắt đầu
      setTempStart(dayStr);
      setTempEnd(dayStr);
      setIsPickingEnd(true);
    } else {
      // Step 2: Chọn ngày kết thúc
      if (dayStr < tempStart) {
        setTempStart(dayStr);
        setTempEnd(tempStart);
      } else {
        setTempEnd(dayStr);
      }
      setIsPickingEnd(false);
    }
  };

  const handleSave = () => {
    let s = tempStart;
    let e = tempEnd;
    if (s > e) {
      const tmp = s;
      s = e;
      e = tmp;
    }
    if (minDate && s < minDate) s = minDate;
    if (maxDate && e > maxDate) e = maxDate;
    if (s > e) s = e;
    onChange({ startDate: s, endDate: e });
    setIsOpen(false);
  };

  // Render 1 calendar month
  const renderMonth = (year: number, monthIndex: number, className = "") => {
    const daysInMonth = getDaysInMonth(year, monthIndex);
    const firstDay = getFirstDayOfWeek(year, monthIndex);
    const days = [];

    // Empty blank days before month starts
    for (let i = 0; i < firstDay; i++) {
      days.push(<div key={`blank-${i}`} className={`w-8 h-8 ${compactOnMobile ? "max-sm:w-full" : ""}`} />);
    }

    const effectiveEnd = isPickingEnd && hoverDate ? (hoverDate >= tempStart ? hoverDate : tempStart) : tempEnd;
    const effectiveStart = isPickingEnd && hoverDate && hoverDate < tempStart ? hoverDate : tempStart;

    for (let d = 1; d <= daysInMonth; d++) {
      const dayStr = `${year}-${padZero(monthIndex + 1)}-${padZero(d)}`;
      const isStart = dayStr === effectiveStart;
      const isEnd = dayStr === effectiveEnd;
      const isInRange = dayStr > effectiveStart && dayStr < effectiveEnd;
      const isSelected = isStart || isEnd;
      const isDisabled = Boolean((minDate && dayStr < minDate) || (maxDate && dayStr > maxDate));
      const dayOfWeek = (firstDay + d - 1) % 7;
      const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;

      days.push(
        <button
          key={dayStr}
          type="button"
          disabled={isDisabled}
          onClick={() => handleDayClick(dayStr)}
          onMouseEnter={() => {
            if (isPickingEnd) setHoverDate(dayStr);
          }}
          className={`w-8 h-8 flex items-center justify-center text-xs font-semibold transition-all relative select-none ${compactOnMobile ? "max-sm:w-full" : ""} ${
            isDisabled
              ? "text-slate-300 cursor-not-allowed bg-transparent"
              : isSelected
              ? "text-white font-black z-10"
              : isInRange
              ? "text-[#991b1b] font-bold"
              : `${isWeekend ? "text-[#b91c1c]" : "text-slate-700"} hover:bg-rose-100/60 rounded-lg`
          }`}
        >
          {isSelected && (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src="/calendar-christmas/selected-date-santa.webp"
              alt=""
              width={107}
              height={112}
              decoding="async"
              className="pointer-events-none absolute -top-2 left-1/2 h-[38px] w-[38px] -translate-x-1/2 object-contain drop-shadow-[0_2px_4px_rgba(185,28,28,0.35)]"
            />
          )}
          {!isSelected && isInRange && (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src="/calendar-christmas/pink-date.webp"
              alt=""
              width={112}
              height={112}
              decoding="async"
              className="pointer-events-none absolute inset-0.5 m-auto h-7 w-7 object-contain opacity-90"
            />
          )}
          <span className={`relative z-10 ${isSelected ? "pt-0.5" : ""}`}>{d}</span>
        </button>
      );
    }

    return (
      <div className={`w-[240px] ${compactOnMobile ? "max-sm:w-full" : ""} ${className}`}>
        <div className="text-center text-[13px] mb-2">
          <span className="font-extrabold text-[#b91c1c]">{MONTH_NAMES[monthIndex]}</span>{" "}
          <span className="font-semibold text-slate-500">{year}</span>
        </div>
        <div className="grid grid-cols-7 gap-y-1 gap-x-0.5 rounded-full bg-[#fde8e8]/75 py-1 text-center text-[10px] font-bold text-slate-500 mb-1.5">
          <div className="text-[#b91c1c]">Su</div>
          <div>Mo</div>
          <div>Tu</div>
          <div>We</div>
          <div>Th</div>
          <div>Fr</div>
          <div className="text-[#b91c1c]">Sa</div>
        </div>
        <div className="grid grid-cols-7 gap-y-1 gap-x-0.5">{days}</div>
      </div>
    );
  };

  // Format label for button
  const displayLabel = useMemo(() => {
    if (!value.startDate && !value.endDate) return "Tất cả thời gian";
    if (!value.startDate || !value.endDate) return value.startDate || value.endDate;
    const [y1, m1, d1] = value.startDate.split("-");
    const [y2, m2, d2] = value.endDate.split("-");
    if (value.startDate === value.endDate) return `${d1}/${m1}/${y1}`;
    return `${d1}/${m1}/${y1} — ${d2}/${m2}/${y2}`;
  }, [value.startDate, value.endDate]);

  return (
    <div className={`relative inline-block ${compactOnMobile ? "max-sm:block" : ""} ${isOpen ? "z-[100]" : ""}`} ref={containerRef}>
      {/* Trigger Button */}
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-expanded={isOpen}
        className={`flex items-center gap-2 bg-white border border-slate-300 hover:border-slate-400 rounded-lg px-3 py-1.5 text-xs font-bold text-slate-800 transition cursor-pointer shadow-2xs hover:bg-slate-50 ${compactOnMobile ? "max-sm:min-h-[42px] max-sm:w-full max-sm:justify-between" : ""}`}
        title="Chọn khoảng thời gian báo cáo"
      >
        <CalendarBlank size={15} weight="bold" className="text-[#b91c1c]" />
        {label && <span className="text-slate-500 font-semibold">{label}:</span>}
        <span className="font-mono text-slate-900">{displayLabel}</span>
        {(value.startDate || value.endDate) ? (
          <span
            role="button"
            onClick={(e) => {
              e.stopPropagation();
              onChange({ startDate: "", endDate: "" });
            }}
            className="p-0.5 rounded-full hover:bg-slate-200 text-slate-400 hover:text-rose-600 transition"
            title="Bỏ lọc ngày (Xem tất cả)"
          >
            <X size={12} weight="bold" />
          </span>
        ) : (
          <CaretDown size={11} weight="bold" className={`text-slate-400 transition-transform ${isOpen ? "rotate-180" : ""}`} />
        )}
      </button>

      {/* Popover Container (Styled exactly like Amazon Ads Console) */}
      {isOpen && (
        <div ref={popoverRef} role={compactOnMobile ? "group" : undefined} aria-label={compactOnMobile ? "Chọn khoảng ngày" : undefined} className={`absolute ${align === "left" ? "left-0" : "right-0"} top-full mt-1.5 z-[100] bg-white border border-slate-300 rounded-2xl shadow-2xl overflow-hidden flex flex-col md:flex-row animate-in fade-in zoom-in-95 duration-150 max-w-[calc(100vw-2rem)] ${compactOnMobile ? "max-sm:max-h-[min(54dvh,460px)] max-sm:w-[calc(100vw-2rem)] max-sm:overflow-y-auto max-sm:overscroll-contain" : ""}`}>
          {/* Left Sidebar: Presets list */}
          <div className="w-full md:w-44 border-b md:border-b-0 md:border-r border-slate-200 bg-slate-50/70 p-2 flex flex-col justify-between">
            <div className={`space-y-0.5 ${compactOnMobile ? "max-sm:grid max-sm:grid-cols-2 max-sm:gap-1 max-sm:space-y-0" : ""}`}>
              <div className={`px-2 py-1 text-[10px] font-extrabold uppercase tracking-wider text-slate-400 ${compactOnMobile ? "max-sm:col-span-2" : ""}`}>
                Khoảng thời gian
              </div>
              {presets.flatMap((id) => PRESETS.filter((p) => p.id === id)).map((p) => {
                const isActive = activePreset === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handlePresetClick(p.id)}
                    className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer flex items-center justify-between ${
                      isActive
                        ? "bg-rose-100 text-[#b91c1c] font-black"
                        : "text-slate-700 hover:bg-slate-200/60"
                    }`}
                  >
                    <span>{p.label}</span>
                    {isActive && <Check size={12} weight="bold" />}
                  </button>
                );
              })}
            </div>
            <div className="px-2 pt-2 text-[10px] text-slate-400 font-medium border-t border-slate-200/80 mt-2">
              Timezone: <span className="font-mono text-slate-600">PST (Amazon)</span>
            </div>
          </div>

          {/* Right Panel: Calendar Container */}
          <div className={`relative flex flex-col justify-between overflow-hidden bg-white px-4 pb-3 pt-[40px] ${compactOnMobile ? "max-sm:px-3 max-sm:pt-[36px]" : ""}`}>
            {/* Viền tuyết phủ trên cùng */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/calendar-christmas/snow-header.webp"
              alt=""
              width={960}
              height={164}
              decoding="async"
              className="pointer-events-none absolute inset-x-0 top-0 z-0 h-[40px] w-full object-cover object-top"
            />

            {/* Top Month Navigation */}
            <div className="relative z-10 flex items-center justify-between mb-2">
              <button
                type="button"
                onClick={handlePrevMonth}
                className="p-0.5 rounded-lg transition-transform hover:scale-105 active:scale-95 cursor-pointer"
                title="Tháng trước"
                aria-label="Tháng trước"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/calendar-christmas/previous-month.webp" alt="" width={71} height={72} decoding="async" className="h-7 w-7 object-contain" />
              </button>

              <div className="text-xs font-semibold text-slate-500">
                {isPickingEnd ? (
                  <span className="text-amber-700 bg-amber-50 px-2 py-0.5 rounded font-bold animate-pulse">
                    Chọn ngày kết thúc
                  </span>
                ) : (
                  <span>Click để chọn ngày bắt đầu &amp; kết thúc</span>
                )}
              </div>

              <button
                type="button"
                onClick={handleNextMonth}
                className="p-0.5 rounded-lg transition-transform hover:scale-105 active:scale-95 cursor-pointer"
                title="Tháng sau"
                aria-label="Tháng sau"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/calendar-christmas/next-month.webp" alt="" width={71} height={72} decoding="async" className="h-7 w-7 object-contain" />
              </button>
            </div>

            {/* Dual Calendars Side-by-Side */}
            <div className="relative z-10 flex flex-col sm:flex-row gap-6 items-start pb-10 border-b border-slate-100">
              {renderMonth(leftViewYear, leftViewMonth)}
              {renderMonth(rightViewYear, rightViewMonth, compactOnMobile ? "max-sm:hidden" : "")}
              {/* Quà & cây thông trang trí ở góc dưới lịch */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/calendar-christmas/christmas-gifts.webp"
                alt=""
                width={279}
                height={160}
                decoding="async"
                className="pointer-events-none absolute -bottom-0.5 -left-2 z-0 h-[44px] w-auto object-contain opacity-95"
              />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/calendar-christmas/snowy-trees.webp"
                alt=""
                width={204}
                height={160}
                decoding="async"
                className="pointer-events-none absolute -bottom-0.5 -right-2 z-0 h-[44px] w-auto object-contain opacity-95"
              />
            </div>

            {/* Bottom Actions Bar */}
            <div className={`relative z-10 flex items-center justify-between pt-3 gap-3 ${compactOnMobile ? "max-sm:flex-wrap max-sm:gap-2" : ""}`}>
              <div className="text-xs text-slate-600 font-medium">
                Đang chọn:{" "}
                <span className="font-mono font-bold text-slate-900">
                  {tempStart} &rarr; {tempEnd}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSave}
                  className="px-4 py-1.5 rounded-lg bg-[#b91c1c] hover:bg-[#991b1b] text-white text-xs font-extrabold shadow-2xs transition cursor-pointer"
                >
                  Apply
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
