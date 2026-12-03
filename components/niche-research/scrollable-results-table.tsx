"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";

// Vùng cuộn của các bảng kết quả: cuộn ngang bằng thanh cuộn cơ bản của trình duyệt ở đáy bảng,
// header bảng dính khi cuộn dọc. fitViewport: tự co chiều cao để đáy bảng (và thanh cuộn ngang)
// luôn nằm trong màn hình — trang không phải cuộn thêm mới thấy thanh cuộn.
export function ScrollableResultsTable({
  label,
  children,
  summary,
  resetVerticalOn,
  fullHeight = false,
  maxHeight = "max-h-[64dvh]",
  fitViewport,
}: {
  label: string;
  children: ReactNode;
  summary?: string;
  resetVerticalOn?: string;
  /** Không giới hạn chiều cao (bảng có dòng xổ ra) — chỉ cuộn ngang, cuộn dọc theo trang. */
  fullHeight?: boolean;
  /** Lớp chiều cao tối đa của vùng cuộn (mặc định 64dvh) — dùng khi không bật fitViewport. */
  maxHeight?: string;
  /** Số px chừa dưới bảng (thanh phân trang, lề) khi co bảng vừa màn hình. */
  fitViewport?: number;
}) {
  const regionId = useId();
  const regionRef = useRef<HTMLDivElement>(null);
  const [fitHeight, setFitHeight] = useState<number | null>(null);

  useEffect(() => {
    if (regionRef.current) regionRef.current.scrollTop = 0;
  }, [resetVerticalOn]);

  useLayoutEffect(() => {
    const el = regionRef.current;
    if (fitViewport == null || !el) return;
    let scroller: HTMLElement | null = el.parentElement;
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    const update = () => {
      // Vị trí của bảng khi trang ở đầu (cộng lại phần trang đã cuộn)
      const top = el.getBoundingClientRect().top + (scroller?.scrollTop ?? 0);
      setFitHeight(Math.max(320, Math.floor(window.innerHeight - top - fitViewport)));
    };
    update();
    window.addEventListener("resize", update);
    // Panel lọc / chip mở ra làm bảng tụt xuống → tính lại
    const observer = new ResizeObserver(update);
    const content = scroller?.firstElementChild;
    if (content) observer.observe(content);
    return () => {
      window.removeEventListener("resize", update);
      observer.disconnect();
    };
  }, [fitViewport]);

  return (
    <>
      {summary && (
        <div className="border-b border-slate-200 bg-slate-50 px-3 sm:px-4">
          <p aria-live="polite" className="py-2 text-[13px]/[18px] font-medium tabular-nums text-slate-700">
            {summary}
          </p>
        </div>
      )}
      <div
        id={regionId}
        ref={regionRef}
        role="region"
        aria-label={label}
        tabIndex={0}
        style={fitViewport != null && fitHeight != null ? { maxHeight: fitHeight } : undefined}
        className={`${fullHeight || fitViewport != null ? "" : maxHeight} overflow-auto [scrollbar-color:auto] [scrollbar-width:auto] [&::-webkit-scrollbar]:size-[12px] [&::-webkit-scrollbar-corner]:bg-[#F1F5F9] [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:border-2 [&::-webkit-scrollbar-thumb]:border-solid [&::-webkit-scrollbar-thumb]:border-[#F1F5F9] [&::-webkit-scrollbar-thumb]:bg-[#94A3B8] hover:[&::-webkit-scrollbar-thumb]:bg-[#64748B] [&::-webkit-scrollbar-track]:bg-[#F1F5F9] [&_thead]:sticky [&_thead]:top-0 [&_thead]:z-20`}
      >
        {children}
      </div>
    </>
  );
}
