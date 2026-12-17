"use client";

// Tab phụ trong hộp "Tiến độ & hàng chờ của tôi": xem nhanh hàng chờ bên kia (Ngách ↔ Store) mà không phải đổi trang.
import { useEffect, useState } from "react";
import { XIcon } from "@phosphor-icons/react";
import type { ScanRequestView } from "@/lib/niche-research/scan-requests";
import type { StoreRequestView } from "@/lib/niche-research/store-requests";
import { clock, json, num } from "./scan-ui";

export type QueueKind = "niche" | "store";

const API: Record<QueueKind, string> = {
  niche: "/api/niche-research/scan-requests",
  store: "/api/niche-research/store-requests",
};

type Row = {
  id: string;
  name: string;
  stage: string;
  position: number | null;
  etaMinutes: number | null;
  progress: string | null;
  createdAt: string;
};

const eta = (m: number | null) => (m == null ? "" : m < 60 ? `~${m}p` : `~${Math.floor(m / 60)}g${m % 60 ? `${m % 60}p` : ""}`);

function toRows(kind: QueueKind, requests: Array<ScanRequestView | StoreRequestView>): Row[] {
  return requests
    .filter((r) => r.mine && (r.stage === "waiting" || r.stage === "running" || r.stage === "crawled"))
    .map((r) => ({
      id: r.id,
      name: kind === "niche" ? (r as ScanRequestView).keyword : (r as StoreRequestView).storeName || (r as StoreRequestView).sellerId,
      stage: r.stage,
      position: r.position,
      etaMinutes: r.etaMinutes,
      progress: r.progress,
      createdAt: r.createdAt,
    }))
    .sort((a, b) => (a.stage === "waiting" ? 1 : 0) - (b.stage === "waiting" ? 1 : 0) || (a.position ?? 0) - (b.position ?? 0));
}

/** Số yêu cầu đang chờ/đang quét của tôi ở bên kia (cho nhãn tab). */
export function useOtherQueueCount(kind: QueueKind): number | null {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch(`${API[kind]}?mine=1`, { cache: "no-store" })
      .then((r) => json<{ requests: Array<ScanRequestView | StoreRequestView> }>(r, ""))
      .then((b) => !cancelled && setCount(toRows(kind, b.requests).length))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [kind]);
  return count;
}

export function OtherQueueList({ kind }: { kind: QueueKind }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const body = await json<{ requests: Array<ScanRequestView | StoreRequestView> }>(
          await fetch(`${API[kind]}?mine=1`, { cache: "no-store" }),
          "Không tải được hàng chờ.",
        );
        if (cancelled) return;
        setRows(toRows(kind, body.requests));
        setError(null);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      }
      if (!cancelled) timer = setTimeout(load, 10_000);
    };
    void load();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [kind, tick]);

  async function cancel(r: Row) {
    if (!window.confirm(`Huỷ yêu cầu "${r.name}"?`)) return;
    setBusyId(r.id);
    try {
      await json(await fetch(`${API[kind]}?id=${r.id}`, { method: "DELETE" }), "Không huỷ được.");
      setTick((t) => t + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  }

  const unit = kind === "niche" ? "cụm từ" : "store";
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      {error && <p role="alert" className="px-4 py-2 text-[13px] text-rose-700">{error}</p>}
      {!rows ? (
        <p className="px-4 py-8 text-center text-[13px] text-slate-500">Đang tải…</p>
      ) : rows.length === 0 ? (
        <p className="px-4 py-8 text-center text-[13px] text-slate-500">Không có {unit} nào đang chờ hoặc đang quét.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center gap-3 px-4 py-2.5 text-[13px]">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold text-slate-900">{r.name}</span>
                <span className="block truncate text-[11px] text-slate-400">
                  {clock(r.createdAt)}
                  {r.stage !== "waiting" && r.progress ? ` · ${r.progress}` : ""}
                </span>
              </span>
              {r.stage === "waiting" ? (
                <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[12px] font-semibold tabular-nums text-amber-800">
                  Chờ #{num(r.position ?? 0)} {eta(r.etaMinutes)}
                </span>
              ) : (
                <span className="shrink-0 rounded-full bg-[#D1FAE5] px-2 py-0.5 text-[12px] font-semibold text-[#236E41]">Đang quét</span>
              )}
              {r.stage === "waiting" ? (
                <button
                  type="button"
                  disabled={busyId === r.id}
                  onClick={() => void cancel(r)}
                  aria-label={`Huỷ ${r.name}`}
                  title="Huỷ"
                  className="rounded-md p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
                >
                  <XIcon size={14} weight="bold" />
                </button>
              ) : (
                <span className="w-[27px]" />
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Hai tab Ngách / Store ngay dưới tiêu đề hộp tiến độ. */
export function QueueKindTabs({
  value,
  ownKind,
  ownCount,
  onChange,
}: {
  value: QueueKind;
  ownKind: QueueKind;
  ownCount: number;
  onChange: (k: QueueKind) => void;
}) {
  const otherKind: QueueKind = ownKind === "niche" ? "store" : "niche";
  const otherCount = useOtherQueueCount(otherKind);
  const count = (k: QueueKind) => (k === ownKind ? ownCount : otherCount);
  return (
    <div className="flex gap-1 border-b border-slate-200 px-4 pt-2" role="tablist">
      {(["niche", "store"] as const).map((k) => (
        <button
          key={k}
          type="button"
          role="tab"
          aria-selected={value === k}
          onClick={() => onChange(k)}
          className={`-mb-px inline-flex items-center gap-1.5 border-b-2 px-3 py-1.5 text-[13px] font-semibold ${value === k ? "border-[#2D8952] text-[#2D8952]" : "border-transparent text-slate-500 hover:text-slate-800"}`}
        >
          {k === "niche" ? "Ngách" : "Store"}
          {count(k) != null && count(k)! > 0 && (
            <span className="rounded-full bg-slate-100 px-1.5 text-[11px] tabular-nums text-slate-600">{num(count(k)!)}</span>
          )}
        </button>
      ))}
    </div>
  );
}
