"use client";

import { useEffect, useRef, useState } from "react";
import { XIcon } from "@phosphor-icons/react";
import type { ShopifyStore } from "@/lib/shopify/types";
import { ErrorNote, StoreSelect, primaryButtonClass } from "./shopify-shared";

export type PasteKind = "ads" | "basecost" | "skumap";

const PASTE_HELP: Record<PasteKind, { columns: string; example: string; note: string }> = {
  basecost: { columns: "Order ID · NetPrice", example: "rv1001\t6,4\nrv1006\t6,3\nrv1006\t7,1", note: "Dán lại một mã đơn sẽ thay base cost cũ của mã đó." },
  ads: { columns: "Ngày · Chi phí · Campaign (không bắt buộc)", example: "20/12/2026\t312,45\n21/12/2026\t298,10", note: "Dán lại cùng ngày và campaign sẽ thay số cũ." },
  skumap: { columns: "SKU · Mockup · PIC MKT · PIC Idea", example: "ID031126RV-CP01\tCap Black\tThuanTT\tCuong", note: "Dán lại một SKU sẽ thay thông tin cũ." },
};
const COUNT_LABELS: Record<string, string> = {
  orders: "đơn", transactions: "giao dịch", basecost: "dòng base cost", ads: "dòng ads", skumap: "SKU",
};

export function ShopifyImportDialog({ stores, defaultStoreId, paste, onClose, onSaved }: {
  stores: ShopifyStore[];
  defaultStoreId: number | null;
  /** Có = dán từ Excel; không có = chọn file. */
  paste: PasteKind | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [storeId, setStoreId] = useState<number | null>(defaultStoreId ?? stores[0]?.id ?? null);
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  const save = async () => {
    if (!storeId) return;
    setSaving(true);
    setError("");
    try {
      let res: Response;
      if (paste) {
        res = await fetch("/api/shopify/entries", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: paste, storeId, text }),
        });
      } else {
        const form = new FormData();
        form.set("file", file!);
        form.set("store_id", String(storeId));
        res = await fetch("/api/shopify/import", { method: "POST", body: form });
      }
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `Không lưu được (${res.status})`);
      onSaved(`Đã lưu ${Object.entries(body.counts as Record<string, number>).map(([k, n]) => `${n} ${COUNT_LABELS[k] ?? k}`).join(", ")}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không lưu được.");
      setSaving(false);
    }
  };

  const help = paste ? PASTE_HELP[paste] : null;
  return (
    <dialog
      ref={ref}
      aria-labelledby="shopify-import-title"
      onCancel={(e) => { if (saving) e.preventDefault(); }}
      onClose={onClose}
      className="m-auto w-[min(560px,calc(100vw-2rem))] rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 shadow-2xl backdrop:bg-slate-900/40"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 id="shopify-import-title" className="text-base font-bold">{paste ? "Dán từ Excel" : "Nhập file"}</h2>
        <button type="button" onClick={() => ref.current?.close()} disabled={saving} aria-label="Đóng" className="cursor-pointer rounded-lg p-1.5 text-slate-500 hover:bg-slate-100">
          <XIcon size={16} weight="bold" />
        </button>
      </div>
      <div className="mt-3 space-y-3 text-[13px]">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-slate-600">Store</span>
          <StoreSelect stores={stores} value={storeId} onChange={setStoreId} allLabel={null} />
        </div>
        {help ? (
          <>
            <p className="text-slate-600">Cột theo thứ tự: <b className="text-slate-900">{help.columns}</b>. {help.note}</p>
            <textarea
              autoFocus
              aria-label="Dữ liệu dán từ Excel"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={help.example}
              rows={10}
              className="w-full rounded-lg border border-slate-300 p-2.5 font-mono text-[13px] focus-visible:outline-2 focus-visible:outline-indigo-500"
            />
          </>
        ) : (
          <>
            <p className="text-slate-600">
              Nhận file export <b className="text-slate-900">Orders</b> hoặc <b className="text-slate-900">Payment transactions</b> của Shopify (.csv),
              hoặc cả sheet kế toán (.xlsx). Nạp lại file cũ không bị trùng dữ liệu.
            </p>
            <input
              type="file"
              accept=".csv,.xlsx"
              aria-label="Chọn file"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="block w-full cursor-pointer rounded-lg border border-slate-300 p-2 text-[13px] file:mr-3 file:cursor-pointer file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:font-semibold"
            />
          </>
        )}
        {error && <ErrorNote>{error}</ErrorNote>}
        <div className="flex justify-end">
          <button type="button" onClick={() => void save()} disabled={saving || !storeId || (paste ? !text.trim() : !file)} className={primaryButtonClass}>
            {saving ? "Đang lưu…" : "Lưu"}
          </button>
        </div>
      </div>
    </dialog>
  );
}
