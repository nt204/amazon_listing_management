"use client";

// Phần dùng chung của các trang quản lý máy quét ngách (Danh sách ngách, Lượt quét, Máy quét, Cài đặt).
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { H10BackfillOverview } from "@/lib/niche-research/h10-backfill";
import { ArrowClockwiseIcon, CaretDownIcon, MagnifyingGlassIcon, XIcon } from "@phosphor-icons/react";
import type { ScanStatus } from "@/lib/niche-research/watch-store";
import { CONNECTION_LABEL, scannerConnection } from "@/lib/niche-research/scanner-connection";

export const TZ = "Asia/Ho_Chi_Minh";

/** Ô tiêu đề thẻ tô xanh đặc (cùng kiểu hàng tiêu đề bảng). */
export const blueHeadCls = "flex flex-wrap items-center gap-x-3 gap-y-1 bg-[#2D8952] px-4 py-2.5 text-white";

export const num = (n: number) => n.toLocaleString("en-US");
export const usd = (n: number) => `$${n < 10 ? n.toFixed(2) : Math.round(n).toLocaleString("en-US")}`;
const dayKey = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: TZ });

/** Hôm nay → "14:32", ngày khác → "02/12 14:32" (giờ VN). */
export function clock(iso: string | null | undefined) {
  if (!iso) return "–";
  const d = new Date(iso);
  const hm = d.toLocaleTimeString("vi-VN", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
  if (dayKey(d) === dayKey(new Date())) return hm;
  return `${d.toLocaleDateString("vi-VN", { timeZone: TZ, day: "2-digit", month: "2-digit" })} ${hm}`;
}

export function fullTime(iso: string | null | undefined) {
  return iso ? new Date(iso).toLocaleString("vi-VN", { timeZone: TZ }) : undefined;
}

export function ago(iso: string | null | undefined, now: number) {
  if (!iso || !now) return "";
  const minutes = Math.round((now - new Date(iso).getTime()) / 60_000);
  if (minutes < 60) return `${Math.max(1, minutes)} phút trước`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} giờ trước` : `${Math.round(hours / 24)} ngày trước`;
}

export function elapsed(fromIso: string | null | undefined, now: number) {
  if (!fromIso || !now) return "";
  return seconds(Math.max(0, Math.round((now - new Date(fromIso).getTime()) / 1000)));
}

/** 75 → "1 phút 15s", 3700 → "1 giờ 2 phút". */
export function seconds(total: number | null | undefined) {
  if (total == null) return "–";
  if (total < 60) return `${total}s`;
  const minutes = Math.floor(total / 60);
  if (minutes < 60) return `${minutes} phút${total % 60 ? ` ${total % 60}s` : ""}`;
  return `${Math.floor(minutes / 60)} giờ ${minutes % 60} phút`;
}

export async function json<T>(res: Response, fallback: string): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error || fallback);
  return body as T;
}

export function sendJson(url: string, body: unknown, method = "POST") {
  return fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

/** Tải lại định kỳ (30 giây) khi tab đang hiện: trả về khoá tăng dần để gắn vào useEffect tải dữ liệu. */
export function useAutoReload(intervalMs = 30_000) {
  const [key, setKey] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") setKey((k) => k + 1);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return [key, () => setKey((k) => k + 1)] as const;
}

export type ScanStatusWithPause = ScanStatus & { scannerPaused?: boolean; h10Backfill?: H10BackfillOverview | null };

/** Trạng thái máy quét: kết nối (Connected / Connecting / Disconnected) hoặc Paused, kèm việc đang làm. */
export function machineState(status: ScanStatusWithPause | null, loadedAt: number | null) {
  if (!status) return null;
  const activity = status.running ? "đang quét" : "đang nghỉ";
  if (status.scannerPaused) {
    return { label: "Paused", activity: "", dot: "bg-amber-500", tone: "bg-amber-50 text-amber-800 ring-amber-200" };
  }
  const conn = scannerConnection(status.scanner?.at, loadedAt ?? Date.now());
  // Server đang chạy một lượt thì coi như đã kết nối dù máy quét chưa báo lại
  if (conn === "connected" || status.running) {
    return {
      label: CONNECTION_LABEL.connected,
      activity,
      dot: status.running ? "bg-emerald-500 animate-pulse" : "bg-emerald-500",
      tone: "bg-emerald-50 text-emerald-800 ring-emerald-200",
    };
  }
  if (conn === "connecting") {
    return { label: CONNECTION_LABEL.connecting, activity: "", dot: "bg-amber-500 animate-pulse", tone: "bg-amber-50 text-amber-800 ring-amber-200" };
  }
  return { label: CONNECTION_LABEL.disconnected, activity: "", dot: "bg-rose-500", tone: "bg-rose-50 text-rose-700 ring-rose-200" };
}

export function MachinePill({ status, loadedAt }: { status: ScanStatusWithPause | null; loadedAt: number | null }) {
  const machine = machineState(status, loadedAt);
  if (!machine) return null;
  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-[13px] font-bold ring-1 ${machine.tone}`}
      title={status?.scanner?.note}
    >
      <span className={`size-2 rounded-full ${machine.dot}`} />
      {machine.label}
      {machine.activity && <span className="font-semibold">· {machine.activity}</span>}
      {status?.scanner && (
        <span className="font-semibold opacity-80">
          · {status.scanner.host} · {clock(status.scanner.at)}
        </span>
      )}
    </span>
  );
}

export function NicheChristmasShell({ children }: { children: ReactNode }) {
  return (
    <div className="relative">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 z-0 h-[120px] overflow-hidden bg-gradient-to-b from-[#b91c1c] from-70% to-slate-50 sm:h-[132px] min-[1500px]:h-[156px]"
      >
        <picture className="block h-full w-full">
          <source media="(min-width: 1500px)" srcSet="/niche-christmas-header-wide.webp" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/niche-christmas-header.webp?v=6"
            alt=""
            width={1672}
            height={185}
            decoding="async"
            fetchPriority="high"
            className="h-full w-full object-cover object-bottom"
          />
        </picture>
        <div className="absolute inset-x-0 bottom-0 h-8 bg-gradient-to-b from-transparent to-slate-50" />
      </div>
      <div className="relative z-10 px-3 pt-2 sm:px-4 sm:pt-2.5 md:px-6">{children}</div>
    </div>
  );
}

export function PageHeader({
  title,
  badge,
  loadedAt,
  onReload,
  children,
}: {
  /** Không có tiêu đề = trang nằm trong tab của trang khác: chỉ còn một dòng trạng thái + nút bên phải. */
  title?: string;
  badge?: ReactNode;
  loadedAt?: number | null;
  onReload?: () => void;
  children?: ReactNode;
}) {
  return (
    <header
      className={`flex flex-wrap items-center justify-between gap-3 ${title ? "px-1 pb-7 pt-0 text-white sm:px-0 sm:pb-12 sm:pt-0 min-[1500px]:pb-[82px]" : ""
        }`}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        {title && (
          <h1 className="text-[22px]/[28px] font-bold tracking-tight text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.65)] sm:text-[27px]/[34px]">
            {title}
          </h1>
        )}
        {badge}
      </div>
      <div className={`flex items-center gap-2 text-[13px] ${title ? "text-white" : "text-slate-500"}`}>
        {children}
        {onReload && (
          <>
            {loadedAt !== undefined && (
              <span
                className={`tabular-nums ${title ? "drop-shadow-[0_1px_2px_rgba(0,0,0,0.5)]" : ""}`}
                title="Tự cập nhật mỗi 30 giây"
              >
                Cập nhật {loadedAt ? clock(new Date(loadedAt).toISOString()) : "–"}
              </span>
            )}
            <button
              type="button"
              onClick={onReload}
              aria-label="Tải lại"
              title="Tải lại"
              className="flex size-9 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            >
              <ArrowClockwiseIcon size={17} />
            </button>
          </>
        )}
      </div>
    </header>
  );
}

/** Tab lớn dưới tiêu đề trang (gạch chân xanh). */
export function PageTabs<T extends string>({
  value,
  tabs,
  onChange,
  label,
}: {
  value: T;
  tabs: ReadonlyArray<readonly [T, string]>;
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <nav aria-label={label} className="flex gap-1 border-b border-slate-200 text-[15px] font-semibold">
      {tabs.map(([key, text]) => (
        <button
          key={key}
          type="button"
          aria-current={value === key ? "page" : undefined}
          onClick={() => onChange(key)}
          className={`-mb-px border-b-2 px-4 py-2.5 transition-colors ${value === key ? "border-[#2D8952] text-[#236E41]" : "border-transparent text-slate-500 hover:text-slate-900"
            }`}
        >
          {text}
        </button>
      ))}
    </nav>
  );
}

export function Meter({ value, max }: { value: number; max: number }) {
  const pct = max ? Math.min(100, (100 * value) / max) : 0;
  return (
    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#D1FAE5]" aria-hidden="true">
      <div className="h-full rounded-full bg-[#2D8952]" style={{ width: `${value ? Math.max(pct, 1) : 0}%` }} />
    </div>
  );
}

export function Tile({ label, children, title }: { label: string; children: ReactNode; title?: string }) {
  return (
    <div className="min-w-0 px-4 py-3" title={title}>
      <p className="text-[13px]/[18px] font-semibold text-slate-600">{label}</p>
      {children}
    </div>
  );
}

export const tileValue = "mt-0.5 text-[22px]/[28px] font-bold tabular-nums text-slate-950";

export type Notice = { tone: "ok" | "error"; text: string } | null;

export function NoticeBar({ notice, onClose }: { notice: Notice; onClose: () => void }) {
  if (!notice) return null;
  return (
    <div
      role={notice.tone === "error" ? "alert" : "status"}
      className={`flex items-center justify-between gap-3 rounded-lg px-4 py-2.5 font-semibold ${notice.tone === "error" ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-800"
        }`}
    >
      {notice.text}
      <button type="button" onClick={onClose} aria-label="Đóng" className="rounded p-1 hover:bg-black/5">
        <XIcon size={14} weight="bold" />
      </button>
    </div>
  );
}

/** Nhóm nút chọn một (segmented). */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  counts,
}: {
  value: T;
  options: ReadonlyArray<readonly [T, string]>;
  onChange: (value: T) => void;
  counts?: Partial<Record<T, number>>;
}) {
  return (
    <div className="flex rounded-lg bg-[#F1F5F9] p-0.5 text-[13px] font-semibold">
      {options.map(([key, label]) => (
        <button
          key={key}
          type="button"
          aria-pressed={value === key}
          onClick={() => onChange(key)}
          className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 ${value === key ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-800"}`}
        >
          {label}
          {counts?.[key] != null && (
            <span
              className={`rounded-full px-1.5 text-[12px] tabular-nums ${value === key ? "bg-[#D1FAE5] text-[#236E41]" : "bg-white/70 text-slate-500"}`}
            >
              {num(counts[key]!)}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

export const pageCls = "mx-auto w-full min-w-0 max-w-[1680px] space-y-4 pb-8 text-[14px]/[20px] text-slate-800";
export const cardCls = "rounded-lg border border-slate-200 bg-white";
export const theadCls = "bg-[#2D8952] text-left text-[13px]/[18px] font-semibold text-white";

/** Ô tìm kiếm dùng chung cho các bảng (luôn đứng đầu thanh lọc). */
export function SearchBox({
  value,
  onChange,
  placeholder = "Tìm ngách",
  className = "w-56",
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}) {
  return (
    <label className={`relative block overflow-hidden rounded-lg bg-white ${className}`}>
      <span className="sr-only">{placeholder}</span>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/search-snow-accent.webp"
        alt=""
        width={238}
        height={120}
        decoding="async"
        className="pointer-events-none absolute bottom-0 right-1 z-0 h-[30px] w-auto object-contain opacity-65"
      />
      <MagnifyingGlassIcon size={16} className="pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 text-slate-400" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="relative z-10 h-9 w-full rounded-lg border border-slate-300 bg-transparent pl-9 pr-14 text-[14px] text-slate-900 shadow-2xs placeholder:text-slate-400 hover:border-slate-400 focus-visible:border-[#2D8952] focus-visible:outline-3 focus-visible:outline-[#2D8952]/20"
      />
    </label>
  );
}

/**
 * Dropdown lọc dùng chung. Giá trị đầu tiên của options là "tất cả" (không lọc);
 * chọn giá trị khác thì viền xanh để biết đang lọc.
 */
export function FilterSelect<T extends string>({
  label,
  value,
  options,
  onChange,
  className = "",
}: {
  label: string;
  value: T;
  options: ReadonlyArray<readonly [T, string]>;
  onChange: (value: T) => void;
  className?: string;
}) {
  const active = options.length > 0 && value !== options[0][0];
  return (
    <label className={`relative inline-flex ${className}`}>
      <span className="sr-only">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        className={`h-9 w-full cursor-pointer appearance-none truncate rounded-lg border pl-3 pr-8 text-[14px] font-medium shadow-2xs focus-visible:outline-3 focus-visible:outline-[#2D8952]/20 ${active
            ? "border-[#2D8952] bg-[#ECFDF5] text-[#236E41]"
            : "border-slate-300 bg-white text-slate-700 hover:border-slate-400"
          }`}
      >
        {options.map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
      <CaretDownIcon
        size={14}
        weight="bold"
        className={`pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 ${active ? "text-[#2D8952]" : "text-slate-400"}`}
      />
    </label>
  );
}

/** Nút "?" góc phải: bấm mở bảng giải thích (thay cho chú thích viết sẵn ngoài giao diện). */
export function HelpPopover({
  title,
  items,
  align = "right",
  onDark = false,
}: {
  title: string;
  items: ReadonlyArray<readonly [string, ReactNode]>;
  align?: "left" | "right";
  /** Nằm trên nền màu đậm (ô tiêu đề tô màu) → nút viền trắng. */
  onDark?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        aria-expanded={open}
        aria-label={`Giải thích: ${title}`}
        title="Giải thích"
        onClick={() => setOpen((v) => !v)}
        className={`flex size-7 items-center justify-center rounded-full border text-[13px] font-bold transition-colors ${onDark
            ? open
              ? "border-white bg-white text-[#236E41]"
              : "border-white/50 bg-white/10 text-white hover:border-white hover:bg-white/20"
            : open
              ? "border-[#6EE7B7] bg-[#D1FAE5] text-[#236E41]"
              : "border-slate-300 bg-white text-slate-500 hover:border-[#2D8952] hover:text-[#2D8952]"
          }`}
      >
        ?
      </button>
      {open && (
        <div
          role="dialog"
          aria-label={title}
          className={`absolute top-9 z-40 w-[min(440px,calc(100vw-2rem))] rounded-xl border border-slate-200 bg-white p-4 text-[13px]/[19px] shadow-xl ${align === "right" ? "right-0" : "left-0"
            }`}
        >
          <div className="mb-2 flex items-center justify-between gap-3">
            <h3 className="text-[14px] font-bold text-slate-900">{title}</h3>
            <button type="button" onClick={() => setOpen(false)} aria-label="Đóng" className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-800">
              <XIcon size={14} weight="bold" />
            </button>
          </div>
          <dl className="space-y-2">
            {items.map(([term, text]) => (
              <div key={term}>
                <dt className="font-semibold text-slate-800">{term}</dt>
                <dd className="text-slate-600">{text}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </div>
  );
}
