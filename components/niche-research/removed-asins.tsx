"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowCounterClockwiseIcon, XIcon } from "@phosphor-icons/react";

// Kho "Đã loại": ASIN người dùng bấm X "Lạc đề" trong keyword của lượt đang xem — hoàn tác từng ASIN.

export interface RemovedAsin {
  asin: string;
  title: string;
  niche: string | null;
  image: string | null;
  createdAt: string;
}

export async function fetchRemovedAsins(runId: string): Promise<RemovedAsin[]> {
  const res = await fetch(`/api/niche-research/relevance-feedback?runId=${runId}`, { cache: "no-store" });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Không tải được kho đã loại.");
  return body.items ?? [];
}

export async function sendRelevanceFeedback(method: "POST" | "DELETE", runId: string, asin: string) {
  const res = await fetch("/api/niche-research/relevance-feedback", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ runId, asin }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || (method === "POST" ? "Không loại được ASIN." : "Không hoàn tác được."));
  }
}

export function RemovedAsinsDialog({
  open,
  items,
  onClose,
  onRestore,
}: {
  open: boolean;
  items: RemovedAsin[];
  onClose: () => void;
  onRestore: (asin: string) => Promise<void>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  async function restore(asin: string) {
    setBusy(asin);
    setError(null);
    try {
      await onRestore(asin);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Không hoàn tác được.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-labelledby="removed-asins-title"
      className="m-auto w-[min(92vw,560px)] max-w-none rounded-2xl bg-white p-0 text-[14px]/[20px] text-slate-900 shadow-xl backdrop:bg-slate-950/55"
    >
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
        <h2 id="removed-asins-title" className="font-semibold">Đã loại ({items.length})</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Đóng"
          className="flex size-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100"
        >
          <XIcon size={16} weight="bold" />
        </button>
      </div>
      {error && <p role="alert" className="border-b border-rose-200 bg-rose-50 px-4 py-2 text-rose-700">{error}</p>}
      {items.length === 0 ? (
        <p className="px-4 py-8 text-center text-slate-500">Chưa loại ASIN nào trong ngách này.</p>
      ) : (
        <ul className="max-h-[60vh] divide-y divide-slate-100 overflow-y-auto">
          {items.map((item) => (
            <li key={item.asin} className="flex items-center gap-3 px-4 py-2.5">
              {item.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={item.image} alt="" loading="lazy" className="size-12 shrink-0 rounded border border-slate-200 object-contain" />
              ) : (
                <div className="size-12 shrink-0 rounded bg-slate-100" />
              )}
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 font-medium">{item.title || item.asin}</p>
                <p className="text-[12px] text-slate-500">
                  <span className="font-mono">{item.asin}</span>
                  {item.niche ? ` · ${item.niche}` : ""}
                </p>
              </div>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void restore(item.asin)}
                className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 font-semibold text-slate-700 hover:border-[#2D8952] hover:text-[#2D8952] disabled:opacity-50"
              >
                <ArrowCounterClockwiseIcon aria-hidden="true" size={14} weight="bold" />
                {busy === item.asin ? "Đang trả…" : "Hoàn tác"}
              </button>
            </li>
          ))}
        </ul>
      )}
    </dialog>
  );
}
