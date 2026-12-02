"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";

export function ScrollableResultsTable({
  label,
  children,
  summary,
  resetVerticalOn,
  fullHeight = false,
}: {
  label: string;
  children: ReactNode;
  summary?: string;
  resetVerticalOn?: string;
  /** Không giới hạn chiều cao (bảng có dòng xổ ra) — chỉ cuộn ngang, cuộn dọc theo trang. */
  fullHeight?: boolean;
}) {
  const regionId = useId();
  const regionRef = useRef<HTMLDivElement>(null);
  const sliderRef = useRef<HTMLInputElement>(null);
  const [overflows, setOverflows] = useState(false);

  function syncSlider() {
    const region = regionRef.current;
    const slider = sliderRef.current;
    if (!region || !slider) return;
    const maxScroll = region.scrollWidth - region.clientWidth;
    slider.valueAsNumber = maxScroll > 0 ? Math.round((region.scrollLeft / maxScroll) * 100) : 0;
  }

  useEffect(() => {
    const region = regionRef.current;
    const table = region?.firstElementChild;
    if (!region || !table) return;

    const observer = new ResizeObserver(() => {
      setOverflows(region.scrollWidth > region.clientWidth);
      syncSlider();
    });
    observer.observe(region);
    observer.observe(table);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (regionRef.current) regionRef.current.scrollTop = 0;
  }, [resetVerticalOn]);

  return (
    <>
      <div hidden={!overflows && !summary} className="border-b border-slate-200 bg-slate-50 px-3 sm:px-4">
        <div className="flex min-h-[36px] flex-wrap items-center justify-between gap-x-5 text-[13px]/[18px] text-slate-700">
          {summary && <p aria-live="polite" className="py-1.5 font-medium tabular-nums">{summary}</p>}
          <div hidden={!overflows} className="min-w-[180px] flex-1">
            <label className="flex items-center gap-2 font-semibold">
              Cuộn ngang
              <input
                ref={sliderRef}
                type="range"
                min={0}
                max={100}
                defaultValue={0}
                aria-label={`Cuộn ngang ${label.toLowerCase()}`}
                aria-controls={regionId}
                onChange={(event) => {
                  const region = regionRef.current;
                  if (region) {
                    const maxScroll = region.scrollWidth - region.clientWidth;
                    region.scrollLeft = (event.currentTarget.valueAsNumber / 100) * maxScroll;
                  }
                }}
                className="h-8 min-w-0 flex-1 cursor-ew-resize accent-indigo-600 focus-visible:outline-2 focus-visible:outline-indigo-500"
              />
            </label>
          </div>
        </div>
      </div>
      <div
        id={regionId}
        ref={regionRef}
        role="region"
        aria-label={label}
        tabIndex={0}
        onScroll={syncSlider}
        className={`${fullHeight ? "" : "max-h-[64dvh]"} overflow-auto thin-scrollbar [&_thead]:sticky [&_thead]:top-0 [&_thead]:z-20`}
      >
        {children}
      </div>
    </>
  );
}
