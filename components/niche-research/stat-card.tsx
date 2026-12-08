"use client";

import type { ReactNode } from "react";

// Card thống kê tổng quan dùng chung cho màn Nghiên cứu ngách (bảng Thị trường, trang chi tiết một ngách):
// tên + huy hiệu màu kèm icon ở hàng trên, số lớn màu tối, dòng giải thích. Có onClick thì card là nút lọc nhanh.

export const STAT_TONE = {
  blue: "bg-[#DBEAFE] text-[#1D4ED8]",
  violet: "bg-violet-100 text-violet-700",
  emerald: "bg-emerald-100 text-emerald-700",
  amber: "bg-amber-100 text-amber-700",
  sky: "bg-sky-100 text-sky-700",
  rose: "bg-rose-100 text-rose-700",
  teal: "bg-teal-100 text-teal-700",
  orange: "bg-orange-100 text-orange-700",
  slate: "bg-slate-100 text-slate-700",
} as const;

export type StatTone = keyof typeof STAT_TONE;

export function StatCard({
  label,
  value,
  hint,
  tone,
  icon,
  title,
  active,
  onClick,
}: {
  label: string;
  value: string;
  hint?: string;
  tone: StatTone;
  icon: ReactNode;
  title?: string;
  /** Đang lọc theo card này (chỉ khi có onClick). */
  active?: boolean;
  onClick?: () => void;
}) {
  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <span className="text-[13px] font-semibold text-slate-600">{label}</span>
        <span
          aria-hidden="true"
          className={`flex size-9 shrink-0 items-center justify-center rounded-lg text-[18px] ${STAT_TONE[tone]}`}
        >
          {icon}
        </span>
      </div>
      <div className="mt-1 text-[26px]/[32px] font-bold tabular-nums text-slate-950">{value}</div>
      {hint && <div className="mt-0.5 text-[12px] text-slate-500">{hint}</div>}
    </>
  );
  const base = "rounded-2xl border bg-white p-4 text-left shadow-xs";
  if (!onClick) {
    return (
      <div title={title} className={`${base} border-slate-200`}>
        {body}
      </div>
    );
  }
  return (
    <button
      type="button"
      title={title}
      aria-pressed={active}
      onClick={onClick}
      className={`${base} transition-colors duration-150 ${
        active ? "border-[#2563EB] ring-1 ring-[#2563EB]" : "border-slate-200 hover:border-[#93C5FD]"
      }`}
    >
      {body}
    </button>
  );
}
