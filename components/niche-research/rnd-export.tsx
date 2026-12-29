"use client";

// Nút xuất file SOP R&D ở góc phải thẻ ý tưởng (GET /api/rnd/sop).
import { useState } from "react";
import { CircleNotchIcon, ExportIcon } from "@phosphor-icons/react";
import { json } from "./scan-ui";

const LABEL = "Xuất file SOP (phôi và ngách)";

export function ExportButton({ storeId, niche, phoi, draft }: { storeId: string; niche: string; phoi: string; draft?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/rnd/sop?${new URLSearchParams({ store: storeId, niche, phoi, ...(draft ? { nhap: "1" } : {}) })}`);
      if (!res.ok) await json(res, "Không xuất được file SOP.");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(await res.blob());
      a.download = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "SOP_RD.xlsx";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Không xuất được file SOP.");
    } finally {
      setBusy(false);
    }
  }
  const Mark = busy ? CircleNotchIcon : ExportIcon;
  return (
    <div className="ml-auto flex items-center gap-2">
      {error && <p role="alert" className="text-[13px]/[20px] font-medium text-red-700">{error}</p>}
      <button type="button" title={LABEL} aria-label={LABEL} disabled={busy} onClick={run}
        className="inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-900 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2D8952] disabled:cursor-not-allowed disabled:opacity-60">
        <Mark size={18} aria-hidden="true" className={busy ? "animate-spin" : ""} />
      </button>
    </div>
  );
}
