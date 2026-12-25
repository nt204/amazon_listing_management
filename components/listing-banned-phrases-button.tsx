"use client";

import { ProhibitIcon, XIcon } from "@phosphor-icons/react";
import { useEffect, useState, type FormEvent } from "react";
import { BANNED_PHRASE_MAX_LENGTH } from "@/lib/title-banned-phrases";

async function requestPhrases(method: "GET" | "POST" | "DELETE", phrase?: string): Promise<string[]> {
  const response = await fetch("/api/listings/banned-phrases", {
    method,
    cache: "no-store",
    ...(phrase === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify({ phrase }) }),
  });
  const body = (await response.json().catch(() => ({}))) as { phrases?: string[]; error?: string };
  if (!response.ok || !body.phrases) throw new Error(body.error || "Không tải được danh sách từ cấm.");
  return body.phrases;
}

/** Danh sách cụm từ AI không được viết trong title, cả team dùng chung. */
export function ListingBannedPhrasesButton() {
  const [open, setOpen] = useState(false);
  const [phrases, setPhrases] = useState<string[] | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (method: "GET" | "POST" | "DELETE", phrase?: string) => {
    setBusy(true);
    setError(null);
    try {
      setPhrases(await requestPhrases(method, phrase));
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không lưu được danh sách từ cấm.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [open]);

  const handleAdd = async (event: FormEvent) => {
    event.preventDefault();
    if (await run("POST", draft)) setDraft("");
  };

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          void run("GET");
        }}
        className="flex items-center gap-2 rounded-2xl border border-slate-200/80 bg-white px-3.5 py-2.5 text-xs font-bold text-slate-700 shadow-2xs hover:bg-slate-50 hover:border-slate-300 transition duration-150 cursor-pointer"
        title="Các cụm từ AI không được viết trong title"
      >
        <ProhibitIcon className="h-4 w-4 text-rose-600" weight="bold" />
        <span>Từ cấm title</span>
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
          onMouseDown={(event) => event.target === event.currentTarget && setOpen(false)}
        >
          <div role="dialog" aria-modal="true" aria-labelledby="banned-phrases-title" className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="mb-1 flex items-center justify-between">
              <h3 id="banned-phrases-title" className="text-sm font-extrabold text-slate-900">Từ cấm trong title</h3>
              <button type="button" aria-label="Đóng" onClick={() => setOpen(false)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 cursor-pointer">
                <XIcon className="h-4 w-4" />
              </button>
            </div>
            <p className="mb-4 text-xs text-slate-500">AI không viết đúng nguyên cụm này trong title. Cả team dùng chung.</p>

            <form onSubmit={(event) => void handleAdd(event)} className="mb-4 flex gap-2">
              <input
                type="text"
                autoFocus
                value={draft}
                maxLength={BANNED_PHRASE_MAX_LENGTH}
                onChange={(event) => setDraft(event.target.value)}
                aria-label="Cụm từ cần cấm"
                placeholder="Ví dụ: Anniversary Gifts"
                className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3.5 py-2.5 text-xs text-slate-900 outline-none focus:border-sky-500"
              />
              <button type="submit" disabled={busy || draft.trim().length < 3} className="rounded-xl bg-sky-600 px-4 py-2 text-xs font-bold text-white hover:bg-sky-700 disabled:opacity-50 cursor-pointer">
                Thêm
              </button>
            </form>

            {error && <p role="alert" className="mb-3 text-xs font-semibold text-rose-600">{error}</p>}
            {!phrases && !error && <p className="text-xs text-slate-500">Đang tải...</p>}
            {phrases?.length === 0 && <p className="text-xs text-slate-500">Chưa có cụm nào.</p>}
            <ul className="flex max-h-64 flex-wrap gap-2 overflow-y-auto">
              {phrases?.map((phrase) => (
                <li key={phrase} className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 py-1 pl-2.5 pr-1 text-xs font-semibold text-slate-800">
                  <span className="break-all">{phrase}</span>
                  <button type="button" disabled={busy} aria-label={`Xoá ${phrase}`} onClick={() => void run("DELETE", phrase)} className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50 cursor-pointer">
                    <XIcon className="h-3 w-3" weight="bold" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}
