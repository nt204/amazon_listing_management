"use client";

// Cột "Tồn" + "Giá trị tồn" real time (Tồn = FBA available) dùng chung cho tab Manual Bid, SKU, Đề xuất & Auto bid.
// Nguồn: /api/ppc/live-stock (accounting_live_inventory, crawler kế toán nạp lúc 16h10 mỗi ngày).
import { useEffect, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { Package } from "@phosphor-icons/react";
import { createPortal } from "react-dom";

/** total = FBA available (cột Tồn); fbaInbound / fbaReserved / awd chỉ hiện trong popup, không cộng vào Tồn */
export type SkuStock = {
  available: number;
  fbaInbound: number;
  fbaReserved: number;
  awd: number;
  total: number;
  unitCost: number | null;
  value: number | null;
};
export type StockMeta = { fbaAt: string | null; awdAt: string | null; fbaLabel: string | null; awdLabel: string | null };
export type LiveStockData = { meta: StockMeta | null; bySku: Map<string, SkuStock> };

const int = (n: number) => n.toLocaleString("en-US");
const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const stockKey = (sku: string) => sku.trim().toUpperCase();

function fmtStockTime(iso: string | null): string {
  if (!iso) return "chưa có";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" });
}

export function stockMetaTitle(meta: StockMeta | null | undefined): string {
  const base = "Tồn = FBA available (báo cáo FBA Inventory — Manage Inventory Health), như cột Available now bên Kế toán.\nKhông cộng hàng đang đến, reserved, AWD (rê chuột vào ô Tồn để xem).\nGiá trị tồn = Tồn × Giá TB năm (như Bảng mã).";
  if (!meta) return `${base}\nChưa có dữ liệu tồn — crawler kế toán nạp lúc 16h10 mỗi ngày.`;
  return `${base}\nNạp FBA: ${fmtStockTime(meta.fbaAt)}${meta.fbaLabel ? ` (file ${meta.fbaLabel})` : ""}\nNạp AWD: ${fmtStockTime(meta.awdAt)}${meta.awdLabel ? ` (file ${meta.awdLabel})` : ""}`;
}

const liveStockCache = new Map<string, Promise<LiveStockData>>();

async function fetchLiveStock(storeName: string): Promise<LiveStockData> {
  const res = await fetch(`/api/ppc/live-stock?storeName=${encodeURIComponent(storeName)}`, { cache: "no-store" });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.success) throw new Error(json?.error || "Không tải được tồn kho");
  return { meta: json.meta ?? null, bySku: new Map(Object.entries((json.items ?? {}) as Record<string, SkuStock>)) };
}

/** Tồn real time của 1 store PPC (bỏ qua khi "ALL"). Cache theo store trong phiên trang. */
export function useLiveStock(storeName: string | null | undefined): LiveStockData | null {
  const [state, setState] = useState<{ store: string; data: LiveStockData } | null>(null);
  useEffect(() => {
    if (!storeName || storeName === "ALL") return;
    let cancelled = false;
    let p = liveStockCache.get(storeName);
    if (!p) {
      p = fetchLiveStock(storeName);
      liveStockCache.set(storeName, p);
      p.catch(() => liveStockCache.delete(storeName));
    }
    p.then((data) => !cancelled && setState({ store: storeName, data })).catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [storeName]);
  return state && state.store === storeName ? state.data : null;
}

/** Quá chừng này chưa nạp tồn mới (crawler kế toán chạy 16h10 mỗi ngày) → tô vàng. */
const STOCK_STALE_MS = 30 * 3_600_000;

/** Ô "Tồn · 07/12 16:15" ở góc phải trên các tab PPC: lần nạp tồn FBA / AWD mới nhất của store đang chọn. */
export function PpcStockUpdatedNote({ storeName }: { storeName: string | null | undefined }) {
  const live = useLiveStock(storeName);
  // Mốc "bây giờ" lấy 1 lần lúc gắn (không gọi Date.now() mỗi lần render)
  const [now] = useState(() => Date.now());
  const meta = live?.meta;
  // Cột Tồn chỉ lấy FBA available → mốc cần theo dõi là lần nạp FBA (AWD không còn ảnh hưởng số Tồn)
  const latest = meta?.fbaAt ?? null;
  if (!latest) return null;
  const stale = now > 0 && now - new Date(latest).getTime() > STOCK_STALE_MS;
  const staleNote = stale ? "\nĐã hơn 30 giờ chưa nạp tồn FBA mới — kiểm tra crawler kế toán." : "";
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold whitespace-nowrap ${
        stale ? "border-amber-200 bg-amber-50 text-amber-800" : "border-slate-200 bg-white text-slate-500"
      }`}
      title={`${stockMetaTitle(meta)}${staleNote}`}
    >
      <Package size={12} weight="bold" />
      Tồn · {fmtStockTime(latest)}
    </span>
  );
}

const POPUP_WIDTH = 192;

/** 2 ô Tồn + Giá trị tồn; rê chuột vào một trong hai ô xem từng kho + hàng đang đến + giá vốn.
 *  Popup vẽ qua portal (position: fixed) để header dính / khung cuộn của bảng không che (hàng đầu, hàng cuối). */
export function StockCells({ info, cellClassName = "px-3 py-1.5" }: { info: SkuStock | null | undefined; cellClassName?: string }) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  useEffect(() => {
    if (!anchor) return;
    // Cuộn bảng / trang thì toạ độ cũ sai → đóng popup
    const close = () => setAnchor(null);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [anchor]);

  if (!info) {
    return (
      <>
        <td className={`${cellClassName} text-right text-slate-300`} title="Không có trong file tồn FBA">—</td>
        <td className={`${cellClassName} text-right text-slate-300`}>—</td>
      </>
    );
  }
  const costNote = info.unitCost != null ? `Giá TB năm $${info.unitCost.toFixed(2)}` : "Chưa có giá vốn trong Bảng mã";
  const line = (label: string, value: number, cls = "text-slate-800") => (
    <div className="flex justify-between gap-4">
      <span className="text-slate-500">{label}</span>
      <span className={`font-semibold tabular-nums ${cls}`}>{int(value)}</span>
    </div>
  );
  // Chỉ 2 ô này bật popup (không dùng class "group" vì hàng bảng cũng có "group" → rê đâu trên hàng cũng hiện).
  const show = (e: MouseEvent<HTMLTableCellElement>) => setAnchor(e.currentTarget.getBoundingClientRect());
  const hide = () => setAnchor(null);

  let popup: ReactNode = null;
  if (anchor && typeof document !== "undefined") {
    // Bên trái ô, đỉnh popup ngang đỉnh ô; ô ở nửa dưới màn hình thì lật lên (đáy popup ngang đáy ô).
    const nearBottom = anchor.top > window.innerHeight * 0.6;
    const left = Math.max(8, anchor.left - POPUP_WIDTH - 4);
    const style: CSSProperties = nearBottom
      ? { position: "fixed", left, bottom: window.innerHeight - anchor.bottom, width: POPUP_WIDTH }
      : { position: "fixed", left, top: anchor.top, width: POPUP_WIDTH };
    popup = createPortal(
      <div
        style={style}
        className="pointer-events-none z-[1000] space-y-1 rounded-lg border border-slate-200 bg-white p-2.5 text-left text-[12px] font-normal normal-case tracking-normal shadow-xl"
      >
        <div className="flex justify-between gap-4">
          <span className="font-semibold text-slate-700">Tồn (FBA available)</span>
          <span className="font-bold tabular-nums text-slate-900">{int(info.total)}</span>
        </div>
        {(info.fbaInbound > 0 || info.fbaReserved > 0 || info.awd > 0) && (
          <div className="space-y-1 border-t border-slate-100 pt-1">
            <div className="text-[10.5px] leading-snug text-slate-400">Không cộng vào Tồn:</div>
            {info.fbaInbound > 0 && line("FBA đang đến", info.fbaInbound, "text-sky-700")}
            {info.fbaReserved > 0 && line("FBA reserved", info.fbaReserved, "text-slate-500")}
            {info.awd > 0 && line("AWD", info.awd, "text-slate-500")}
          </div>
        )}
        <div className="text-[10.5px] leading-snug text-slate-400">{costNote}</div>
      </div>,
      document.body,
    );
  }
  return (
    <>
      <td onMouseEnter={show} onMouseLeave={hide} className={`${cellClassName} text-right tabular-nums`}>
        <span className={`cursor-default font-semibold ${info.total > 0 ? "text-slate-800" : "text-rose-500"}`}>{int(info.total)}</span>
      </td>
      <td onMouseEnter={show} onMouseLeave={hide} className={`${cellClassName} text-right tabular-nums text-slate-600`}>
        {info.value != null ? money(info.value) : <span className="text-slate-300">—</span>}
      </td>
      {popup}
    </>
  );
}
