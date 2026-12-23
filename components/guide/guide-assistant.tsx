"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BookOpenTextIcon, CaretDownIcon, HandPointingIcon, PlayIcon } from "@phosphor-icons/react";
import { AgentChatPanel } from "@/components/agents/agent-chat-panel";
import { GuideFab } from "@/components/guide/guide-fab";
import { extractTourIds, stripTourMarkers, type GuideTour } from "@/lib/guide/types";
import type { GuideTourMode } from "@/components/guide/guide-tour-runner";
import type { GuideScreenId } from "@/lib/agents/guide/types";

// Trợ lý hướng dẫn sử dụng (THỬ NGHIỆM): nút chat nổi (kéo thả, components/guide/guide-fab.tsx) → hỏi AI cách dùng màn hình → AI gắn kịch bản
// [[tour:<id>]] → nút "Xem mình làm" chạy hướng dẫn ngay trên màn hình (components/guide/guide-tour-runner.ts).
// Lịch sử chat lưu theo tài khoản (agent_runs) như mọi agent khác.

export interface GuideAssistantProps {
  /** Màn đang đứng → agent Hướng dẫn nạp đúng gói kiến thức của màn này; lịch sử chat cũng tách theo màn. */
  screen: GuideScreenId;
  title: string;
  tours: GuideTour[];
  /** Bối cảnh màn hình gửi kèm câu hỏi (store, kỳ dữ liệu…). */
  context?: Record<string, unknown> | null;
  contextChips?: string[];
  suggestions?: string[];
  /** Màn có agent số liệu: hiện thanh chuyển "Cách dùng | Số liệu" trong khung chat. */
  dataAgent?: { agent: string; title: string; label: string; suggestions: string[] };
}

export function GuideAssistant({ screen, title, tours, context, contextChips, suggestions, dataAgent }: GuideAssistantProps) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"guide" | "data">("guide");
  const [running, setRunning] = useState<string | null>(null);
  const [showTours, setShowTours] = useState(false);
  const stopRef = useRef<(() => void) | null>(null);
  const tourById = useCallback((id: string) => tours.find((t) => t.id === id) ?? null, [tours]);

  // Rời màn hình khi đang chạy hướng dẫn → dừng, trả lại giao diện
  useEffect(() => () => stopRef.current?.(), []);

  const play = useCallback(
    async (tour: GuideTour, mode: GuideTourMode) => {
      if (running) return;
      setRunning(tour.id);
      try {
        const { runGuideTour } = await import("@/components/guide/guide-tour-runner");
        stopRef.current = runGuideTour(tour, {
          mode,
          onEnd: () => {
            stopRef.current = null;
            setRunning(null);
          },
        });
      } catch (error) {
        console.error("[guide] Không chạy được hướng dẫn:", error);
        setRunning(null);
      }
    },
    [running],
  );

  const tourCard = (tour: GuideTour) => (
    <div key={tour.id} className="mt-2 w-full max-w-[95%] rounded-xl border border-indigo-200 bg-indigo-50/60 px-3 py-2">
      <div className="text-[12px] font-bold text-indigo-900">{tour.title}</div>
      <div className="mt-0.5 text-[11px] text-slate-600">{tour.summary}</div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <button
          type="button"
          disabled={Boolean(running)}
          onClick={() => play(tour, "auto")}
          className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-indigo-700 disabled:cursor-wait disabled:opacity-50"
        >
          <PlayIcon size={12} weight="fill" /> Xem mình làm
        </button>
        <button
          type="button"
          disabled={Boolean(running)}
          onClick={() => play(tour, "manual")}
          className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-indigo-200 bg-white px-2.5 py-1 text-[11px] font-bold text-indigo-700 hover:bg-indigo-50 disabled:cursor-wait disabled:opacity-50"
        >
          <HandPointingIcon size={12} weight="bold" /> Đi từng bước
        </button>
      </div>
    </div>
  );

  const renderAnswerExtras = (text: string) => {
    const found = extractTourIds(text).map(tourById).filter((t): t is GuideTour => Boolean(t));
    return found.length ? <>{found.map(tourCard)}</> : null;
  };

  // Chức năng chính của màn (luồng ra kết quả) ở trên; tùy chọn thêm (lọc, giải thích, mẹo) ở dưới.
  const mainTours = tours.filter((t) => t.kind === "main");
  const extraTours = tours.filter((t) => t.kind !== "main");

  /** Chức năng chính: dòng nổi bật, bấm cả dòng = xem làm mẫu, nút tay = tự đi từng bước. */
  const mainRow = (tour: GuideTour) => (
    <div key={tour.id} className="flex items-stretch overflow-hidden rounded-lg border border-indigo-200 bg-white">
      <button
        type="button"
        disabled={Boolean(running)}
        onClick={() => {
          setShowTours(false);
          void play(tour, "auto");
        }}
        title={tour.summary}
        className="group flex min-w-0 flex-1 cursor-pointer items-center gap-2 px-2.5 py-2 text-left text-[12.5px] font-bold text-indigo-900 hover:bg-indigo-50 disabled:cursor-wait disabled:opacity-50"
      >
        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-white">
          <PlayIcon size={10} weight="fill" />
        </span>
        <span className="min-w-0 flex-1 truncate">{tour.title}</span>
      </button>
      <button
        type="button"
        disabled={Boolean(running)}
        onClick={() => {
          setShowTours(false);
          void play(tour, "manual");
        }}
        title="Đi từng bước (tự bấm Tiếp)"
        aria-label={`Đi từng bước: ${tour.title}`}
        className="flex shrink-0 cursor-pointer items-center border-l border-indigo-100 px-2.5 text-indigo-500 hover:bg-indigo-50 hover:text-indigo-700 disabled:cursor-wait disabled:opacity-50"
      >
        <HandPointingIcon size={14} weight="bold" />
      </button>
    </div>
  );

  /** Tùy chọn thêm: dòng nhỏ. */
  const extraRow = (tour: GuideTour) => (
    <button
      key={tour.id}
      type="button"
      disabled={Boolean(running)}
      onClick={() => {
        setShowTours(false);
        void play(tour, "auto");
      }}
      title={tour.summary}
      className="group flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] font-semibold text-slate-600 hover:bg-slate-50 hover:text-indigo-800 disabled:opacity-50"
    >
      <PlayIcon size={10} weight="fill" className="shrink-0 text-slate-400 group-hover:text-indigo-600" />
      <span className="min-w-0 flex-1 truncate">{tour.title}</span>
    </button>
  );

  const tourLists = (
    <div className="space-y-3">
      {mainTours.length > 0 && (
        <div>
          <div className="mb-1.5 text-[11px] font-extrabold uppercase tracking-wide text-indigo-900">Chức năng chính</div>
          <div className="space-y-1.5">{mainTours.map(mainRow)}</div>
        </div>
      )}
      {extraTours.length > 0 && (
        <div>
          <div className="mb-0.5 px-2 text-[11px] font-semibold text-slate-400">Tùy chọn thêm</div>
          {extraTours.map(extraRow)}
        </div>
      )}
    </div>
  );

  // Khi đã có hội thoại: thanh gọn để mở lại hướng dẫn bất cứ lúc nào
  const toursBar = (
    <div className="border-b border-slate-100 px-4 py-2">
      <button
        type="button"
        onClick={() => setShowTours((v) => !v)}
        aria-expanded={showTours}
        className="flex w-full cursor-pointer items-center gap-1.5 text-[11.5px] font-bold text-indigo-700"
      >
        <BookOpenTextIcon size={14} weight="bold" />
        Hướng dẫn sử dụng ({tours.length})
        <CaretDownIcon size={12} weight="bold" className={`ml-auto transition-transform ${showTours ? "rotate-180" : ""}`} />
      </button>
      {showTours && <div className="mt-2 pb-1">{tourLists}</div>}
    </div>
  );

  const welcome = (
    <div className="space-y-3 pb-1">
      {tourLists}
      {suggestions?.length ? <div className="px-2 pt-1 text-[11px] font-semibold text-slate-400">Hoặc hỏi</div> : null}
    </div>
  );

  const tabs = dataAgent && (
    <div role="group" aria-label="Chọn trợ lý" className="flex shrink-0 gap-1 border-b border-slate-100 px-4 pb-2">
      {([["guide", "Cách dùng"], ["data", dataAgent.label]] as const).map(([value, label]) => (
        <button
          key={value}
          type="button"
          aria-pressed={mode === value}
          onClick={() => setMode(value)}
          className={`flex-1 cursor-pointer rounded-lg px-2.5 py-1.5 text-[12px] font-bold ${mode === value ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-100"}`}
        >
          {label}
        </button>
      ))}
    </div>
  );

  return (
    <>
      {open && dataAgent && mode === "data" && (
        <AgentChatPanel
          key="data"
          agent={dataAgent.agent}
          title={dataAgent.title}
          variant="floating"
          tabs={tabs}
          context={context}
          contextChips={contextChips}
          suggestions={dataAgent.suggestions}
          placeholder="Hỏi về số liệu…"
          onClose={() => setOpen(false)}
        />
      )}
      {open && !(dataAgent && mode === "data") && (
        <AgentChatPanel
          key="guide"
          agent="guide"
          tabs={tabs}
          historyParams={{ screen }}
          title={title}
          variant="floating"
          hidden={Boolean(running)}
          context={{ ...(context ?? {}), screen }}
          contextChips={contextChips}
          suggestions={suggestions}
          welcome={tours.length > 0 ? welcome : undefined}
          banner={tours.length > 0 ? toursBar : undefined}
          bannerWhenEmpty={false}
          placeholder="Hỏi hoặc dán ảnh…"
          formatAnswer={stripTourMarkers}
          renderAnswerExtras={renderAnswerExtras}
          onClose={() => setOpen(false)}
        />
      )}
      {!running && !open && <GuideFab open={false} onToggle={() => setOpen(true)} />}
    </>
  );
}
