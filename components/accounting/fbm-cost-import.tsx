"use client";

import { useState } from "react";
import { ArrowClockwiseIcon, FileXlsIcon, FloppyDiskIcon, PlusIcon, UploadSimpleIcon, XIcon } from "@phosphor-icons/react";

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
  excluded?: number;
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
  excluded?: number;
  error: string | null;
}

interface Props {
  storeId: string;
  onSaved: () => void;
  onClose?: () => void;
}

const fmt = (n: number) => n.toLocaleString("vi-VN");

function describe(r: SaveResponse) {
  const parts = [`${fmt(r.orders)} Order ID`, `mới ${fmt(r.inserted)}`, `đổi ${fmt(r.updated)}`];
  if (r.unchanged) parts.push(`giữ nguyên ${fmt(r.unchanged)}`);
  if (r.duplicates) parts.push(`bỏ ${fmt(r.duplicates)} dòng trùng`);
  if (r.skipped) parts.push(`bỏ ${fmt(r.skipped)} dòng thiếu dữ liệu`);
  if (r.excluded) parts.push(`${fmt(r.excluded)} đơn hủy / hoàn 100% không tính basecost`);
  const match = [...r.stores.map((s) => `${s.name} ${fmt(s.orders)}`), ...(r.unmatched ? [`chưa khớp ${fmt(r.unmatched)}`] : [])];
  return `${parts.join(" · ")}${match.length ? ` — ${match.join(", ")}` : ""}`;
}

const lines = (text: string) => text.replace(/\r/g, "").split("\n");

export function FbmCostImport({ storeId, onSaved, onClose }: Props) {
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<{ ok: boolean; title: string; text: string }[]>([]);
  const [ids, setIds] = useState("");
  const [fees, setFees] = useState("");

  const push = (entry: { ok: boolean; title: string; text: string }) => setLog((prev) => [entry, ...prev].slice(0, 8));

  const [previews, setPreviews] = useState<Array<{ file: File; data?: PreviewResponse; error?: string }>>([]);

  const fileForm = (file: File, isPreview = false) => {
    const form = new FormData();
    form.set("store_id", storeId);
    form.set("file", file);
    if (isPreview) form.set("preview", "1");
    return form;
  };

  // Bước 1: chọn một hoặc nhiều file → xem trước từng file (chưa ghi gì), cho phép chọn thêm
  const loadPreviews = async (files: File[]) => {
    if (!files.length) return;
    setBusy(true);
    try {
      const existing = new Set(previews.map((p) => `${p.file.name}:${p.file.size}`));
      const fresh = files.filter((f) => !existing.has(`${f.name}:${f.size}`));
      if (!fresh.length) return;
      const results = await Promise.all(
        fresh.map(async (file) => {
          try {
            const res = await fetch("/api/accounting/inventory/fbm-pw-costs", { method: "POST", body: fileForm(file, true) });
            const data = (await res.json()) as PreviewResponse;
            if (!res.ok) throw new Error(data.error || "Không đọc được file.");
            return { file, data, error: data.error ?? undefined };
          } catch (err) {
            return { file, error: (err as Error).message };
          }
        }),
      );
      setPreviews((prev) => [...prev, ...results]);
    } finally {
      setBusy(false);
    }
  };

  const validPreviews = previews.filter((p) => p.data && !p.error);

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

  const saveAll = async () => {
    if (busy || (!validPreviews.length && !manualRows.length)) return;
    setBusy(true);
    let anySaved = false;
    try {
      if (validPreviews.length) {
        for (const { file } of validPreviews) {
          try {
            const res = await fetch("/api/accounting/inventory/fbm-pw-costs", {
              method: "POST",
              body: fileForm(file),
            });
            const saved = (await res.json()) as SaveResponse;
            if (!res.ok) throw new Error(saved.error || "Lỗi lưu file.");
            push({ ok: true, title: `${file.name} (${saved.columns})`, text: describe(saved) });
            anySaved = true;
          } catch (err) {
            push({ ok: false, title: file.name, text: (err as Error).message });
          }
        }
        setPreviews([]);
      }
      if (manualRows.length) {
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
          anySaved = true;
        } catch (err) {
          push({ ok: false, title: "Nhập tay", text: (err as Error).message });
        }
      }
      if (anySaved) onSaved();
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

      {previews.length > 0 ? (
        <MultiFilePreview
          previews={previews}
          validCount={validPreviews.length}
          busy={busy}
          onAddFiles={(files) => void loadPreviews(files)}
          onRemove={(index) => setPreviews((prev) => prev.filter((_, i) => i !== index))}
          onCancel={() => setPreviews([])}
        />
      ) : (
        <label className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 p-5 hover:border-indigo-400 hover:bg-indigo-50/20 transition cursor-pointer">
          <UploadSimpleIcon size={28} className="text-indigo-600 mb-1.5" weight="duotone" />
          <span className="text-sm font-bold text-slate-800">Chọn một hoặc nhiều file đơn (.xlsx, .csv)</span>
          <span className="text-[11px] text-slate-500 mt-0.5 text-center">Cột Order ID + Total Fee — xem trước rồi bấm Lưu</span>
          <input
            type="file"
            accept=".xlsx,.csv"
            multiple
            disabled={busy}
            onChange={(e) => {
              const files = e.target.files ? Array.from(e.target.files) : [];
              if (files.length) void loadPreviews(files);
              e.target.value = "";
            }}
            className="hidden"
          />
        </label>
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
        {manualRows.length > 0 && (
          <p className="text-right text-[11px] text-slate-500">{fmt(manualRows.length)} dòng nhập tay</p>
        )}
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

      <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 transition disabled:opacity-50 cursor-pointer"
          >
            Đóng
          </button>
        ) : (
          <span />
        )}
        <button
          type="button"
          onClick={() => void saveAll()}
          disabled={busy || (!validPreviews.length && !manualRows.length)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700 transition disabled:opacity-50 cursor-pointer"
        >
          <FloppyDiskIcon size={14} weight="bold" />
          Lưu
          {validPreviews.length > 0 && manualRows.length > 0
            ? ` (${validPreviews.length} file + ${fmt(manualRows.length)} dòng)`
            : validPreviews.length > 1
              ? ` ${validPreviews.length} file`
              : validPreviews.length === 1 && validPreviews[0].data?.orders
                ? ` ${fmt(validPreviews[0].data.orders)} đơn`
                : manualRows.length > 0
                  ? ` ${fmt(manualRows.length)} dòng`
                  : ""}
        </button>
      </div>
    </div>
  );
}

const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function MultiFilePreview({
  previews,
  validCount,
  busy,
  onAddFiles,
  onRemove,
  onCancel,
}: {
  previews: Array<{ file: File; data?: PreviewResponse; error?: string }>;
  validCount: number;
  busy: boolean;
  onAddFiles: (files: File[]) => void;
  onRemove: (index: number) => void;
  onCancel: () => void;
}) {
  const totalOrders = previews.reduce((s, p) => s + (!p.error && p.data?.orders ? p.data.orders : 0), 0);
  return (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
      <div className="space-y-2.5 max-h-[340px] overflow-y-auto pr-1">
        {previews.map(({ file, data, error }, idx) => (
          <div key={`${file.name}-${idx}`} className="space-y-2 rounded-lg border border-slate-200 bg-white p-2.5">
            <div className="flex items-center gap-2 text-xs">
              <FileXlsIcon size={16} className={`shrink-0 ${error ? "text-rose-500" : "text-emerald-700"}`} weight="bold" />
              <span className="min-w-0 truncate font-bold text-slate-800" title={file.name}>{file.name}</span>
              {data?.sheet && <span className="shrink-0 text-slate-400">· {data.sheet}</span>}
              <button
                type="button"
                disabled={busy}
                onClick={() => onRemove(idx)}
                aria-label={`Bỏ ${file.name}`}
                className="ml-auto rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <XIcon size={14} weight="bold" />
              </button>
            </div>

            {error || !data ? (
              <p className="rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-800">
                {error || "Không đọc được file."}
              </p>
            ) : (
              <>
                <table className="w-full overflow-hidden rounded-lg border border-slate-200 bg-white text-[12px]">
                  <thead className="bg-slate-100 text-[11px] font-bold text-slate-600">
                    <tr>
                      <th className="px-2.5 py-1 text-left">Order ID</th>
                      <th className="px-2.5 py-1 text-right">Total Fee</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.sample.map((r) => (
                      <tr key={r.orderId}>
                        <td className="px-2.5 py-1 font-mono">{r.orderId}</td>
                        <td className="px-2.5 py-1 text-right font-semibold tabular-nums">{money(r.totalFee)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="text-[11px] text-slate-600">
                  <strong>{fmt(data.orders ?? 0)}</strong> đơn · tổng <strong>${money(data.total ?? 0)}</strong>
                  {data.mode === "sum_lines" && " · cộng NetPrice các dòng của đơn"}
                  {data.duplicates ? ` · bỏ ${fmt(data.duplicates)} dòng trùng` : ""}
                  {data.skipped ? ` · bỏ ${fmt(data.skipped)} dòng thiếu dữ liệu` : ""}
                  {data.excluded ? (
                    <span className="font-semibold text-red-600"> · {fmt(data.excluded)} đơn hủy / hoàn 100% không tính basecost</span>
                  ) : null}
                </p>
              </>
            )}
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <span className="text-[11px] text-slate-500">
          {validCount}/{previews.length} file hợp lệ{totalOrders ? ` · ${fmt(totalOrders)} đơn` : ""}
        </span>
        <div className="flex flex-wrap gap-2">
          <label
            className={`inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-bold text-indigo-700 hover:bg-indigo-100 transition ${
              busy ? "pointer-events-none opacity-50" : "cursor-pointer"
            }`}
          >
            <PlusIcon size={13} weight="bold" />
            Thêm file
            <input
              type="file"
              accept=".xlsx,.csv"
              multiple
              disabled={busy}
              onChange={(e) => {
                const files = e.target.files ? Array.from(e.target.files) : [];
                if (files.length) onAddFiles(files);
                e.target.value = "";
              }}
              className="hidden"
            />
          </label>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
          >
            Huỷ
          </button>
        </div>
      </div>
    </div>
  );
}
