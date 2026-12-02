"use client";

// Cửa sổ trượt từ phải, phủ gần hết màn hình: dùng cho "Chi tiết ngách" và "Quản lý quét" để trang chính chỉ còn
// bảng Thị trường. Đóng bằng nút ✕, phím Esc hoặc bấm ra nền tối.
import { useEffect, type ReactNode } from "react";
import { XIcon } from "@phosphor-icons/react";

export function SidePanel({
  open,
  title,
  subtitle,
  onClose,
  children,
}: {
  open: boolean;
  title: ReactNode;
  subtitle?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      // Esc đang dùng để đóng hộp thoại con (ảnh, chi tiết ASIN…) thì không đóng cả cửa sổ
      if (event.key === "Escape" && !document.querySelector("dialog[open]")) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    // z cao hơn thanh trên cùng của app để cửa sổ phủ lên cả thanh đó
    <div className="fixed inset-0 z-[100] flex justify-end">
      <button type="button" aria-label="Đóng" onClick={onClose} className="absolute inset-0 cursor-default bg-slate-950/40" />
      <div
        role="dialog"
        aria-modal="true"
        className="relative flex h-full w-[min(100vw,1560px)] flex-col bg-slate-50 shadow-2xl"
      >
        <div className="flex items-center gap-3 border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[18px]/[26px] font-bold text-slate-950">{title}</h2>
            {subtitle && <div className="text-[13px] text-slate-500">{subtitle}</div>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cửa sổ"
            className="flex size-10 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <XIcon size={20} weight="bold" />
          </button>
        </div>
        <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto p-3 sm:p-5">{children}</div>
      </div>
    </div>
  );
}
