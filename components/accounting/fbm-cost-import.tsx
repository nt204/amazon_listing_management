"use client";

import { useState } from "react";
import { ArrowClockwiseIcon, FloppyDiskIcon, UploadSimpleIcon } from "@phosphor-icons/react";

// Nhập Basecost FBM: file đơn xưởng (Order ID + Total Fee, hoặc export Printway OrderName + NetPrice) hoặc dán tay
// 2 cột. Dữ liệu dùng chung mọi store FBM, khớp store theo Order ID.

interface SaveResponse {
  orders: number;
  inserted: number;
  updated: number;
  unchanged: number;
  stores: { store_id: string; name: string; orders: number }[];
  unmatched: number;
  file?: string;
  columns?: string;
  duplicates?: number;
  skipped?: number;
  error?: string;
}

interface Props {
  storeId: string;
  onSaved: () => void;
}

const fmt = (n: number) => n.toLocaleString("vi-VN");

function describe(r: SaveResponse) {
  const parts = [`${fmt(r.orders)} Order ID`, `mới ${fmt(r.inserted)}`, `đổi ${fmt(r.updated)}`];
  if (r.unchanged) parts.push(`giữ nguyên ${fmt(r.unchanged)}`);
  if (r.duplicates) parts.push(`bỏ ${fmt(r.duplicates)} dòng trùng`);
  if (r.skipped) parts.push(`bỏ ${fmt(r.skipped)} dòng thiếu dữ liệu`);
  const match = [...r.stores.map((s) => `${s.name} ${fmt(s.orders)}`), ...(r.unmatched ? [`chưa khớp ${fmt(r.unmatched)}`] : [])];
  return `${parts.join(" · ")}${match.length ? ` — ${match.join(", ")}` : ""}`;
}

const lines = (text: string) => text.replace(/\r/g, "").split("\n");

export function FbmCostImport({ storeId, onSaved }: Props) {
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<{ ok: boolean; title: string; text: string }[]>([]);
  const [ids, setIds] = useState("");
  const [fees, setFees] = useState("");

  const push = (entry: { ok: boolean; title: string; text: string }) => setLog((prev) => [entry, ...prev].slice(0, 8));

  const uploadFiles = async (files: FileList | null) => {
    if (!files?.length || busy) return;
    setBusy(true);
    for (const file of Array.from(files)) {
      const form = new FormData();
      form.set("store_id", storeId);
      form.set("file", file);
      try {
        const res = await fetch("/api/accounting/inventory/fbm-pw-costs", { method: "POST", body: form });
        const data = (await res.json()) as SaveResponse;
        if (!res.ok) throw new Error(data.error || "Lỗi nhập file.");
        push({ ok: true, title: `${file.name} (${data.columns})`, text: describe(data) });
      } catch (err) {
        push({ ok: false, title: file.name, text: (err as Error).message });
      }
    }
    setBusy(false);
    onSaved();
  };

  // Dán 2 cột (Order ID ⇥ Total Fee) vào ô Order ID thì tự tách sang ô Total Fee
  const pasteIds = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const text = e.clipboardData.getData("text");
    if (!text.includes("\t")) return;
    e.preventDefault();
    const rows = lines(text).filter((l) => l.trim()).map((l) => l.split("\t"));
    setIds(rows.map((r) => (r[0] ?? "").trim()).join("\n"));
    setFees(rows.map((r) => (r[1] ?? "").trim()).join("\n"));
  };

  const manualRows = (() => {
    const a = lines(ids);
    const b = lines(fees);
    return Array.from({ length: Math.max(a.length, b.length) }, (_, i) => ({ orderId: (a[i] ?? "").trim(), totalFee: (b[i] ?? "").trim() }))
      .filter((r) => r.orderId || r.totalFee);
  })();

  const saveManual = async () => {
    if (!manualRows.length || busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/accounting/inventory/fbm-pw-costs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ store_id: storeId, rows: manualRows }),
      });
      const data = (await res.json()) as SaveResponse;
      if (!res.ok) throw new Error(data.error || "Lỗi lưu.");
      push({ ok: true, title: "Nhập tay", text: describe(data) });
      setIds("");
      setFees("");
      onSaved();
    } catch (err) {
      push({ ok: false, title: "Nhập tay", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const textareaClass =
    "h-36 w-full resize-none rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-[12px] leading-5 text-slate-800 focus:border-indigo-500 focus:outline-hidden";

  return (
    <div className="space-y-4">
      <p className="text-[11px] text-slate-500">
        Dùng chung mọi store FBM, tự khớp store theo Order ID. Order ID đã có sẽ lấy Total Fee mới.
      </p>

      <label className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 p-5 hover:border-indigo-400 hover:bg-indigo-50/20 transition cursor-pointer">
        <UploadSimpleIcon size={28} className="text-indigo-600 mb-1.5" weight="duotone" />
        <span className="text-sm font-bold text-slate-800">Chọn file đơn (.xlsx, .csv)</span>
        <span className="text-[11px] text-slate-500 mt-0.5 text-center">
          Cột mã đơn (Order ID / Order Number / OrderName…) + cột phí (Total Fee / NetPrice / Total Cost…)
        </span>
        <input
          type="file"
          multiple
          accept=".xlsx,.csv"
          disabled={busy}
          onChange={(e) => {
            void uploadFiles(e.target.files);
            e.target.value = "";
          }}
          className="hidden"
        />
      </label>

      <div className="space-y-1.5">
        <div className="grid grid-cols-[1fr_8rem] gap-2 text-xs font-bold text-slate-700">
          <label htmlFor="fbm-manual-ids">Order ID</label>
          <label htmlFor="fbm-manual-fees">Total Fee</label>
        </div>
        <div className="grid grid-cols-[1fr_8rem] gap-2">
          <textarea
            id="fbm-manual-ids"
            value={ids}
            onChange={(e) => setIds(e.target.value)}
            onPaste={pasteIds}
            placeholder={"111-1234567-1234567\n112-7654321-7654321"}
            spellCheck={false}
            wrap="off"
            className={textareaClass}
          />
          <textarea
            id="fbm-manual-fees"
            value={fees}
            onChange={(e) => setFees(e.target.value)}
            placeholder={"9.10\n12.50"}
            spellCheck={false}
            wrap="off"
            className={`${textareaClass} text-right`}
          />
        </div>
        <div className="flex items-center justify-end gap-2">
          {manualRows.length > 0 && <span className="text-[11px] text-slate-500">{fmt(manualRows.length)} dòng</span>}
          <button
            type="button"
            onClick={saveManual}
            disabled={busy || !manualRows.length}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-indigo-700 transition disabled:opacity-50 cursor-pointer"
          >
            <FloppyDiskIcon size={14} weight="bold" />
            Lưu
          </button>
        </div>
      </div>

      {busy && (
        <div className="flex items-center justify-center gap-2 text-xs font-bold text-indigo-700">
          <ArrowClockwiseIcon size={16} className="animate-spin" />
          Đang lưu...
        </div>
      )}

      {log.length > 0 && (
        <ul className="space-y-1.5">
          {log.map((entry, i) => (
            <li
              key={i}
              className={`rounded-lg border px-2.5 py-1.5 text-[11px] ${
                entry.ok ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-rose-200 bg-rose-50 text-rose-800"
              }`}
            >
              <span className="font-bold">{entry.title}:</span> {entry.text}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
