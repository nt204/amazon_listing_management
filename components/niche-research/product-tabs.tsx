"use client";

// Thanh tab phôi của bảng Thị trường: hiện đủ mọi phôi trên một hàng; nhiều phôi thì cuộn ngang
// (lăn chuột hoặc kéo), "Tất cả phôi" cố định bên phải. Tab đang chọn tự cuộn vào khung nhìn.
import { useEffect, useRef } from "react";

/** Giá trị đặc biệt: "" = tất cả phôi; FREE_KEYWORD = keyword tự gõ (không ghép phôi). */
export const FREE_KEYWORD = "__free";

function tabLabel(key: string) {
  return key === FREE_KEYWORD ? "Keyword tự do" : key;
}

export function ProductTabs({
  tabs,
  value,
  onChange,
}: {
  /** [phôi, số ngách], đã xếp nhiều ngách trước. */
  tabs: Array<[string, number]>;
  value: string;
  onChange: (value: string) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const allCount = tabs.reduce((sum, [, n]) => sum + n, 0);

  // Tab đang chọn nằm ngoài khung (khi có nhiều phôi) → cuộn tới
  useEffect(() => {
    scroller.current?.querySelector<HTMLElement>('[aria-current="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [value]);

  const tabClass = (active: boolean) =>
    `-mb-px shrink-0 whitespace-nowrap border-b-2 px-3 py-2 ${
      active ? "border-indigo-600 text-indigo-800" : "border-transparent text-slate-500 hover:text-slate-900"
    }`;

  return (
    <nav aria-label="Phôi" className="flex items-end border-b border-slate-100 px-3 pt-2 text-[14px] font-semibold">
      <div
        ref={scroller}
        // Lăn chuột dọc trên thanh tab → cuộn ngang
        onWheel={(e) => {
          const el = scroller.current;
          if (el && el.scrollWidth > el.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) el.scrollLeft += e.deltaY;
        }}
        className="thin-scrollbar flex min-w-0 flex-1 gap-1 overflow-x-auto"
      >
        {tabs.map(([key, count]) => (
          <button
            key={key}
            type="button"
            aria-current={value === key ? "true" : undefined}
            onClick={() => onChange(key)}
            className={`${tabClass(value === key)} ${key === FREE_KEYWORD ? "" : "capitalize"}`}
          >
            {tabLabel(key)}
            <span className="ml-1.5 font-normal text-slate-400">{count.toLocaleString("en-US")}</span>
          </button>
        ))}
      </div>
      <button
        type="button"
        aria-current={value === "" ? "true" : undefined}
        onClick={() => onChange("")}
        className={`${tabClass(value === "")} ml-2 border-l border-l-slate-100 pl-4`}
      >
        Tất cả phôi
        <span className="ml-1.5 font-normal text-slate-400">{allCount.toLocaleString("en-US")}</span>
      </button>
    </nav>
  );
}
