"use client";

import { useState } from "react";
import { ArrowClockwiseIcon, FileXlsIcon, FloppyDiskIcon, UploadSimpleIcon } from "@phosphor-icons/react";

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

interface PreviewResponse {
  file: string;
  sheet: string;
  headers: string[];
  orderCol: number | null;
  feeCol: number | null;
  sample: { orderId: string; totalFee: number }[];
  orders?: number;
  total?: number;
  mode?: "dedupe" | "sum_lines";
  duplicates?: number;
  skipped?: number;
  error: string | null;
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

  const [preview, setPreview] = useState<{ file: File; data: PreviewResponse } | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const fileForm = (file: File, columns?: { order: number | null; fee: number | null }, isPreview = false) => {
    const form = new FormData();
    form.set("store_id", storeId);
    form.set("file", file);
    if (columns?.order != null && columns.fee != null) {
      form.set("order_col", String(columns.order));
      form.set("fee_col", String(columns.fee));
    }
    if (isPreview) form.set("preview", "1");
    return form;
  };

  // Bước 1: chọn file → xem trước 3 đơn đầu (chưa ghi gì); đổi cột thì xem lại
  const loadPreview = async (file: File, columns?: { order: number | null; fee: number | null }) => {
    setBusy(true);
    setPreviewError(null);
    try {
      const res = await fetch("/api/accounting/inventory/fbm-pw-costs", { method: "POST", body: fileForm(file, columns, true) });
      const data = (await res.json()) as PreviewResponse;
      if (!res.ok) throw new Error(data.error || "Không đọc được file.");
      // Chỉ đổi 1 trong 2 cột (cột kia chưa chọn) thì giữ lựa chọn trên màn hình
      setPreview({ file, data: { ...data, orderCol: columns?.order ?? data.orderCol, feeCol: columns?.fee ?? data.feeCol } });
    } catch (err) {
      setPreview(null);
      setPreviewError(`${file.name}: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const changeColumn = (key: "order" | "fee", value: string) => {
    if (!preview) return;
    const col = value === "" ? null : Number(value);
    const columns = {
      order: key === "order" ? col : preview.data.orderCol,
      fee: key === "fee" ? col : preview.data.feeCol,
    };
    if (columns.order == null || columns.fee == null) {
      setPreview({ ...preview, data: { ...preview.data, orderCol: columns.order, feeCol: columns.fee, sample: [], orders: undefined, error: "Chọn đủ cột mã đơn và cột phí." } });
      return;
    }
    void loadPreview(preview.file, columns);
  };

  // Bước 2: Lưu
  const saveFile = async () => {
    if (!preview || busy || preview.data.error) return;
    setBusy(true);
    const { file, data } = preview;
    try {
      const res = await fetch("/api/accounting/inventory/fbm-pw-costs", {
        method: "POST",
        body: fileForm(file, { order: data.orderCol, fee: data.feeCol }),
      });
      const saved = (await res.json()) as SaveResponse;
      if (!res.ok) throw new Error(saved.error || "Lỗi lưu file.");
      push({ ok: true, title: `${file.name} (${saved.columns})`, text: describe(saved) });
      setPreview(null);
      onSaved();
    } catch (err) {
      push({ ok: false, title: file.name, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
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

      {preview ? (
        <FilePreview
          preview={preview.data}
          busy={busy}
          onColumn={changeColumn}
          onCancel={() => setPreview(null)}
          onSave={saveFile}
        />
      ) : (
        <label className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 p-5 hover:border-indigo-400 hover:bg-indigo-50/20 transition cursor-pointer">
          <UploadSimpleIcon size={28} className="text-indigo-600 mb-1.5" weight="duotone" />
          <span className="text-sm font-bold text-slate-800">Chọn file đơn (.xlsx, .csv)</span>
          <span className="text-[11px] text-slate-500 mt-0.5 text-center">Xem trước rồi mới lưu. Cột mã đơn + cột phí tự nhận, chọn lại được.</span>
          <input
            type="file"
            accept=".xlsx,.csv"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void loadPreview(file);
              e.target.value = "";
            }}
            className="hidden"
          />
        </label>
      )}
      {previewError && !preview && (
        <p className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-800">{previewError}</p>
      )}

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

const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function FilePreview({
  preview,
  busy,
  onColumn,
  onCancel,
  onSave,
}: {
  preview: PreviewResponse;
  busy: boolean;
  onColumn: (key: "order" | "fee", value: string) => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  const selectClass =
    "h-8 w-full rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-800 focus:border-indigo-500 focus:outline-hidden cursor-pointer";
  const columnSelect = (key: "order" | "fee", value: number | null, label: string) => (
    <label className="flex min-w-0 flex-1 flex-col gap-1 text-[11px] font-bold text-slate-600">
      {label}
      <select value={value ?? ""} onChange={(e) => onColumn(key, e.target.value)} disabled={busy} className={selectClass}>
        <option value="">— Chọn cột —</option>
        {preview.headers.map((h, i) => (
          <option key={i} value={i}>
            {h || `Cột ${i + 1}`}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
      <div className="flex items-center gap-2 text-xs">
        <FileXlsIcon size={16} className="shrink-0 text-emerald-700" weight="bold" />
        <span className="min-w-0 truncate font-bold text-slate-800" title={preview.file}>{preview.file}</span>
        {preview.sheet && <span className="shrink-0 text-slate-400">· {preview.sheet}</span>}
      </div>

      <div className="flex gap-2">
        {columnSelect("order", preview.orderCol, "Cột mã đơn")}
        {columnSelect("fee", preview.feeCol, "Cột phí")}
      </div>

      {preview.error ? (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">{preview.error}</p>
      ) : (
        <>
          <table className="w-full overflow-hidden rounded-lg border border-slate-200 bg-white text-[12px]">
            <thead className="bg-slate-100 text-[11px] font-bold text-slate-600">
              <tr>
                <th className="px-2.5 py-1.5 text-left">Order ID</th>
                <th className="px-2.5 py-1.5 text-right">Total Fee</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {preview.sample.map((r) => (
                <tr key={r.orderId}>
                  <td className="px-2.5 py-1.5 font-mono">{r.orderId}</td>
                  <td className="px-2.5 py-1.5 text-right font-semibold tabular-nums">{money(r.totalFee)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-[11px] text-slate-600">
            <strong>{fmt(preview.orders ?? 0)}</strong> đơn · tổng <strong>${money(preview.total ?? 0)}</strong>
            {preview.mode === "sum_lines" && " · cộng NetPrice các dòng của đơn"}
            {preview.duplicates ? ` · bỏ ${fmt(preview.duplicates)} dòng trùng` : ""}
            {preview.skipped ? ` · bỏ ${fmt(preview.skipped)} dòng thiếu dữ liệu` : ""}
          </p>
        </>
      )}

      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
        >
          Huỷ
        </button>
        <button
          type="button"
          onClick={onSave}
          disabled={busy || Boolean(preview.error)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-indigo-700 transition disabled:opacity-50 cursor-pointer"
        >
          <FloppyDiskIcon size={14} weight="bold" />
          Lưu {preview.orders ? `${fmt(preview.orders)} đơn` : ""}
        </button>
      </div>
    </div>
  );
}
