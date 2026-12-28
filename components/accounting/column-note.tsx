"use client";

import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";

const WIDTH = 320;

/** Chú thích hiện ngay dưới tiêu đề cột đang rê chuột. Vẽ ra body để không bị khung cuộn của bảng cắt. */
export function ColumnNote({ anchor, title, onClose, children }: { anchor: DOMRect; title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    window.addEventListener("scroll", onClose, true);
    return () => window.removeEventListener("scroll", onClose, true);
  }, [onClose]);

  const left = Math.max(8, Math.min(anchor.left + anchor.width / 2 - WIDTH / 2, window.innerWidth - WIDTH - 8));
  return createPortal(
    <div
      role="tooltip"
      style={{ left, top: anchor.bottom + 4, width: WIDTH }}
      className="pointer-events-none fixed z-[100] rounded-lg border border-slate-300 bg-white p-3 text-left text-[13px] font-normal leading-snug text-slate-900 shadow-lg"
    >
      <p className="mb-1.5 font-bold">{title}</p>
      <div className="space-y-2">{children}</div>
    </div>,
    document.body,
  );
}
