"use client";

// Thanh duyệt bản nháp do lượt chạy tự động gửi lên (POST /api/rnd/draft). Duyệt thì các ý mới vào bản đang dùng; bỏ phải ghi lý do.
import { useId, useState } from "react";
import { CircleNotchIcon, FileTextIcon } from "@phosphor-icons/react";
import type { DraftAction, DraftInfo } from "@/lib/rnd/store-agent/draft";
import { REASON_MAX, REASON_MIN } from "@/lib/rnd/store-agent/choice";
import { danger, plain, primary } from "./rnd-decision";
import { json, sendJson, TZ } from "./scan-ui";

export function DraftBar({ storeId, draft, open, onOpen, onSettled }: { storeId: string; draft: DraftInfo; open: boolean; onOpen: (open: boolean) => void; onSettled: () => void }) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState<DraftAction["action"] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reasonId = useId();
  const { added, same } = draft.note;

  async function settle(action: DraftAction["action"]) {
    setSaving(action);
    setError(null);
    try {
      await json(await sendJson("/api/rnd/draft", { storeId, at: draft.at, action, reason: action === "discard" ? reason : null }), "Không lưu được quyết định.");
      onSettled();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Không lưu được quyết định.");
      setSaving(null);
    }
  }
  const spin = (which: typeof saving) => saving === which && <CircleNotchIcon size={16} aria-hidden="true" className="animate-spin" />;

  return (
    <section aria-label="Bản nháp chờ duyệt" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-[13px]/[20px] text-slate-900 sm:px-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <p className="flex min-w-0 flex-1 items-start gap-2 sm:items-center">
          <FileTextIcon size={18} aria-hidden="true" className="mt-px shrink-0 text-amber-900 sm:mt-0" />
          <span><span className="font-bold">{open ? `Đang xem bản nháp: ${added.length} ý mới` : `Có bản nháp ${added.length} ý mới chờ duyệt`}</span>, gửi ngày {new Date(draft.at).toLocaleDateString("vi-VN", { timeZone: TZ })}</span>
        </p>
        {!open ? <button type="button" className={primary} onClick={() => onOpen(true)}>Xem bản nháp</button> : !asking && (
          <div className="flex flex-wrap gap-2">
            <button type="button" className={primary} disabled={saving != null} onClick={() => settle("approve")}>{spin("approve")}Duyệt, đưa vào bản đang dùng</button>
            <button type="button" className={plain} disabled={saving != null} onClick={() => setAsking(true)}>Bỏ bản nháp</button>
            <button type="button" className={plain} disabled={saving != null} onClick={() => onOpen(false)}>Quay lại bản đang dùng</button>
          </div>
        )}
      </div>
      {open && same.length > 0 && (
        <p className="mt-2 max-w-[100ch]"><span className="font-bold">Trùng với store khác:</span> {same.map((s) => `${s.niche} × ${s.phoi} (${s.store})`).join(", ")}</p>
      )}
      {open && asking && (
        <form className="mt-3 border-t border-amber-300 pt-3" onSubmit={(e) => { e.preventDefault(); void settle("discard"); }}>
          <label htmlFor={reasonId} className="font-bold">Vì sao bỏ cả {added.length} ý?</label>
          <p className="text-[12px]/[16px] text-slate-700">AI đọc lý do này trước khi gợi ý lần sau. Chỉ muốn bỏ vài ý thì duyệt bản nháp rồi bấm Bỏ ở từng ý.</p>
          <textarea id={reasonId} autoFocus rows={2} maxLength={REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value)}
            className="mt-2 block w-full max-w-[640px] rounded-md border border-slate-300 bg-white px-3 py-2 text-[13px]/[20px] text-slate-900 focus:border-[#2D8952] focus:outline-none focus:ring-2 focus:ring-[#2D8952]/20" />
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="submit" className={danger} disabled={saving != null || reason.trim().length < REASON_MIN}>{spin("discard")}Bỏ bản nháp</button>
            <button type="button" className={plain} disabled={saving != null} onClick={() => { setAsking(false); setError(null); }}>Quay lại</button>
          </div>
        </form>
      )}
      {error && <p role="alert" className="mt-2 font-medium text-red-700">{error}</p>}
    </section>
  );
}
