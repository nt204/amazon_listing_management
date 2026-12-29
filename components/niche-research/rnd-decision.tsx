"use client";

// Team R&D chọn "Làm" / "Bỏ" cho từng ý trên màn AI R&D (POST /api/rnd). Bỏ phải ghi lý do: lần sau AI đọc lại để không gợi ý sai kiểu đó.
import { useId, useState } from "react";
import { CheckCircleIcon, CircleNotchIcon, XCircleIcon } from "@phosphor-icons/react";
import type { AppIdea } from "@/lib/rnd/store-agent/app-report";
import { REASON_MAX, REASON_MIN, type IdeaChoice } from "@/lib/rnd/store-agent/choice";
import { json, sendJson, TZ } from "./scan-ui";

const btn = "inline-flex min-h-9 items-center gap-1.5 rounded-md px-3.5 text-[13px]/[20px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2D8952] disabled:cursor-not-allowed disabled:opacity-60";
export const primary = `${btn} bg-[#236E41] text-white hover:bg-[#1B5733]`;
export const danger = `${btn} bg-red-600 text-white hover:bg-red-700`;
export const plain = `${btn} border border-slate-300 bg-white text-slate-900 hover:bg-slate-50`;

/** Dấu nhỏ cạnh tên ý trong danh sách. */
export function ChoiceMark({ choice }: { choice: IdeaChoice | undefined }) {
  if (!choice) return null;
  const Mark = choice.status === "approved" ? CheckCircleIcon : XCircleIcon;
  return <Mark size={16} weight="fill" role="img" aria-label={choice.status === "approved" ? "Team chọn làm" : "Team đã bỏ"} className={`mr-1.5 inline-block align-[-3px] ${choice.status === "approved" ? "text-[#236E41]" : "text-red-600"}`} />;
}

export function DecisionBar({ storeId, idea, choice, onSaved }: { storeId: string; idea: AppIdea; choice: IdeaChoice | undefined; onSaved: (storeId: string, choices: IdeaChoice[]) => void }) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState<IdeaChoice["status"] | "undo" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reasonId = useId();

  async function save(status: IdeaChoice["status"] | null) {
    setSaving(status ?? "undo");
    setError(null);
    try {
      const res = await sendJson("/api/rnd", { storeId, niche: idea.niche, phoi: idea.phoi, status, reason: status === "rejected" ? reason : null });
      const next = await json<{ choices: IdeaChoice[] }>(res, "Không lưu được quyết định.");
      setAsking(false);
      setReason("");
      onSaved(storeId, next.choices);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Không lưu được quyết định.");
    } finally {
      setSaving(null);
    }
  }
  const spin = (which: typeof saving) => saving === which && <CircleNotchIcon size={16} aria-hidden="true" className="animate-spin" />;

  return (
    <div className="mt-3 border-t border-slate-900/10 pt-3">
      {choice ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="min-w-0 max-w-[88ch] text-[13px]/[20px] text-slate-900">
            <ChoiceMark choice={choice} />
            <span className="font-bold">{choice.status === "approved" ? "Team chọn làm" : "Team đã bỏ"}</span>
            {choice.reason && <>: {choice.reason}</>}
            <span className="text-slate-700"> ({choice.by ? `${choice.by}, ` : ""}{new Date(choice.at).toLocaleDateString("vi-VN", { timeZone: TZ })})</span>
          </p>
          <button type="button" className={plain} disabled={saving != null} onClick={() => save(null)}>{spin("undo")}Chọn lại</button>
        </div>
      ) : asking ? (
        <form onSubmit={(e) => { e.preventDefault(); void save("rejected"); }}>
          <label htmlFor={reasonId} className="text-[13px]/[20px] font-bold text-slate-900">Vì sao bỏ ý này?</label>
          <p className="text-[12px]/[16px] text-slate-700">AI đọc lý do này trước khi gợi ý lần sau.</p>
          <textarea id={reasonId} autoFocus rows={2} maxLength={REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ví dụ: đã vẽ thử tháng 8, khách chê khay nhỏ"
            className="mt-2 block w-full max-w-[640px] rounded-md border border-slate-300 bg-white px-3 py-2 text-[13px]/[20px] text-slate-900 placeholder:text-slate-500 focus:border-[#2D8952] focus:outline-none focus:ring-2 focus:ring-emerald-100" />
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="submit" className={danger} disabled={saving != null || reason.trim().length < REASON_MIN}>{spin("rejected")}Bỏ ý này</button>
            <button type="button" className={plain} disabled={saving != null} onClick={() => { setAsking(false); setError(null); }}>Quay lại</button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-1 text-[13px]/[20px] font-bold text-slate-900">Team có làm ý này không?</span>
          <button type="button" className={primary} disabled={saving != null} onClick={() => save("approved")}>{spin("approved")}Làm</button>
          <button type="button" className={plain} disabled={saving != null} onClick={() => setAsking(true)}>Bỏ</button>
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-[13px]/[20px] font-medium text-red-700">{error}</p>}
    </div>
  );
}
