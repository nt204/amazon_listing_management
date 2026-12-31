"use client";

// Mục "Cần duyệt" trong danh sách ý: các cặp AI bỏ dù số liệu tốt. Ý mới đã vào thẳng danh sách nên ở đây chỉ còn việc soát chỗ AI bỏ oan.
import { useState } from "react";
import { CaretDownIcon, CircleNotchIcon } from "@phosphor-icons/react";
import type { Doubt, DraftInfo } from "@/lib/rnd/store-agent/draft";
import { plain, primary } from "./rnd-decision";
import { cardCls, json, sendJson, TZ } from "./scan-ui";

export const reviewId = (d: Pick<Doubt, "niche" | "phoi">) => `duyet|${d.niche}|${d.phoi}`;

export interface Review {
  at: string; list: Doubt[]; reopened: (d: Doubt) => boolean; busy: string | null; error: string | null;
  reopen: (d: Doubt) => Promise<void>; finish: () => Promise<void>;
}

export function useReview(storeId: string, draft: DraftInfo | null, onDone: () => void): Review | null {
  const [done, setDone] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!draft || draft.note.added.length || !draft.note.doubt?.length) return null;
  const send = async (key: string, body: object, after: () => void) => {
    setBusy(key);
    setError(null);
    try {
      await json(await sendJson("/api/rnd/draft", { storeId, at: draft.at, ...body }), "Không lưu được.");
      after();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Không lưu được.");
    } finally {
      setBusy(null);
    }
  };
  return {
    at: draft.at, list: draft.note.doubt, busy, error,
    reopened: (d) => Boolean(d.reopened) || done.includes(reviewId(d)),
    reopen: (d) => send(reviewId(d), { action: "reopen", niche: d.niche, phoi: d.phoi }, () => setDone((x) => [...x, reviewId(d)])),
    finish: () => send("finish", { action: "approve", reason: null }, onDone),
  };
}

const Spin = ({ on }: { on: boolean }) => on && <CircleNotchIcon size={16} aria-hidden="true" className="animate-spin" />;

export function ReviewSection({ review, current, onOpen }: { review: Review; current: string; onOpen: (id: string) => void }) {
  return (
    <details className={`group ${cardCls} overflow-hidden`}>
      <summary className="flex cursor-pointer list-none items-center gap-1.5 bg-amber-50 px-4 py-2 text-[13px]/[20px] font-bold text-amber-950 group-open:border-b group-open:border-amber-200 [&::-webkit-details-marker]:hidden">
        <CaretDownIcon size={13} weight="bold" aria-hidden="true" className="shrink-0 -rotate-90 transition-transform group-open:rotate-0" />
        <span className="flex-1">Cần duyệt: AI bỏ dù số liệu tốt</span>
        <span className="shrink-0 tabular-nums">{review.list.length}</span>
      </summary>
      <ul className="py-1.5">
        {review.list.map((d) => {
          const id = reviewId(d);
          const active = id === current;
          return (
            <li key={id}>
              <button type="button" onClick={() => onOpen(id)} aria-current={active || undefined}
                className={`flex w-full items-baseline justify-between gap-x-3 px-4 py-1.5 text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#2D8952] ${active ? "bg-[#ECFDF5]" : "hover:bg-slate-50"}`}>
                <span className={`min-w-0 text-slate-900 ${active ? "font-bold" : "font-medium"}`}>{d.niche} × {d.phoi}</span>
                {review.reopened(d) && <span className="shrink-0 whitespace-nowrap text-[12px] font-semibold text-[#1F6B3E]">Sẽ xét lại</span>}
              </button>
            </li>
          );
        })}
      </ul>
      <div className="border-t border-slate-200 px-4 py-2">
        <button type="button" className={plain} disabled={review.busy != null} onClick={() => void review.finish()}><Spin on={review.busy === "finish"} />Đã duyệt xong, ẩn mục này</button>
        {review.error && <p role="alert" className="mt-2 font-medium text-red-700">{review.error}</p>}
      </div>
    </details>
  );
}

export function ReviewDetail({ review, item }: { review: Review; item: Doubt }) {
  return (
    <article className={`${cardCls} space-y-4 px-4 py-4 sm:px-5`}>
      <h2 className="text-[16px]/[24px] font-bold text-slate-900">{item.niche} × {item.phoi} <span className="ml-1 text-[12px]/[16px] font-medium text-slate-700">Xét {new Date(item.at ?? review.at).toLocaleDateString("vi-VN", { timeZone: TZ })}</span></h2>
      <div className="max-w-[88ch] space-y-3">
        <div><h3 className="font-bold text-slate-900">Số liệu tốt ở chỗ</h3><p>{item.sign}</p></div>
        <div><h3 className="font-bold text-slate-900">Vì sao AI bỏ</h3><p>{item.reason || "Không ghi lý do."}</p></div>
      </div>
      {review.reopened(item) ? <p className="font-medium text-[#1F6B3E]">Đã ghi, lượt quét sau AI sẽ xét lại cặp này.</p> : (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <button type="button" className={primary} disabled={review.busy != null} onClick={() => void review.reopen(item)}><Spin on={review.busy === reviewId(item)} />Bỏ oan, cho AI xét lại</button>
          <p className="text-slate-700">Đồng ý với AI thì không cần bấm gì.</p>
        </div>
      )}
      {review.error && <p role="alert" className="font-medium text-red-700">{review.error}</p>}
    </article>
  );
}
