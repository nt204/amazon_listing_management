"use client";

import { useEffect, useRef, useState, type ClipboardEvent } from "react";
import { ArrowsClockwiseIcon, SparkleIcon, TrashIcon, UploadSimpleIcon, XIcon } from "@phosphor-icons/react";
import {
  toPresetContents,
  type PresetAiAnalysis,
  type PresetAiIdea,
  type PresetAiPrompt,
  type PresetAiWarning,
} from "../lib/mockup-preset-ai/core";
import type { MockupContentItem } from "../types/mockup-preset";

interface PresetAiDialogProps {
  label: string;
  onClose: () => void;
  /** Bấm Lưu: lúc này phôi mới vào danh sách chung của team. */
  onSave: (icon: string, contents: MockupContentItem[]) => void;
}

interface BlankImage {
  file: File;
  url: string;
}

type Step = "input" | "questions" | "ideas" | "prompts";

const MAX_IMAGES = 3;
const primaryButton =
  "rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white shadow-2xs transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50";
const secondaryButton =
  "rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 transition hover:bg-slate-100 disabled:opacity-50";
const field =
  "w-full rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20";

export function PresetAiDialog({ label, onClose, onSave }: PresetAiDialogProps) {
  const [step, setStep] = useState<Step>("input");
  const [images, setImages] = useState<BlankImage[]>([]);
  const [note, setNote] = useState("");
  const [analysis, setAnalysis] = useState<PresetAiAnalysis | null>(null);
  const [answers, setAnswers] = useState<string[]>([]);
  const [ideas, setIdeas] = useState<PresetAiIdea[]>([]);
  const [spares, setSpares] = useState<PresetAiIdea[]>([]);
  const [prompts, setPrompts] = useState<PresetAiPrompt[]>([]);
  const [warnings, setWarnings] = useState<PresetAiWarning[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [sessionId] = useState(() => crypto.randomUUID());
  const abortRef = useRef<AbortController | null>(null);
  const urlsRef = useRef<string[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      urlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    },
    [],
  );

  const addFiles = (files: File[]) => {
    const picked = files.filter((file) => /^image\/(png|jpeg|webp)$/.test(file.type));
    if (!picked.length) return;
    const added = picked.slice(0, MAX_IMAGES - images.length).map((file) => ({ file, url: URL.createObjectURL(file) }));
    urlsRef.current.push(...added.map((image) => image.url));
    setImages([...images, ...added]);
    setError(picked.length > added.length ? `Tối đa ${MAX_IMAGES} ảnh phôi.` : "");
  };

  const handlePaste = (event: ClipboardEvent) => {
    if (step !== "input" || busy) return;
    const files = Array.from(event.clipboardData.files);
    if (files.length) {
      event.preventDefault();
      addFiles(files);
    }
  };

  const notes = [
    note.trim(),
    ...(analysis?.questions ?? []).map((question, index) => (answers[index]?.trim() ? `${question} → ${answers[index].trim()}` : "")),
  ]
    .filter(Boolean)
    .join("\n");

  async function call<T>(payload: Record<string, unknown>, signal: AbortSignal): Promise<T> {
    const form = new FormData();
    form.set("data", JSON.stringify({ sessionId, label, notes, ...payload }));
    images.forEach((image) => form.append("image", image.file));
    const response = await fetch("/api/presets/ai", { method: "POST", body: form, signal });
    const data = (await response.json().catch(() => ({}))) as T & { error?: string };
    if (!response.ok) throw new Error(data.error || `AI chưa trả lời được (HTTP ${response.status}).`);
    return data;
  }

  async function run(work: (signal: AbortSignal) => Promise<void>) {
    const controller = new AbortController();
    abortRef.current = controller;
    setError("");
    try {
      await work(controller.signal);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (!controller.signal.aborted) setBusy("");
    }
  }

  const loadIdeas = async (current: PresetAiAnalysis, signal: AbortSignal) => {
    setBusy("Đang nghĩ 7 content cho phôi này…");
    const result = await call<{ contents: PresetAiIdea[]; spares: PresetAiIdea[] }>({ action: "ideas", analysis: current }, signal);
    setIdeas(result.contents);
    setSpares(result.spares);
    setStep("ideas");
  };

  const handleAnalyze = () =>
    run(async (signal) => {
      setBusy("Đang xem ảnh phôi…");
      const { analysis: result } = await call<{ analysis: PresetAiAnalysis }>({ action: "analyze" }, signal);
      setAnalysis(result);
      setAnswers(result.questions.map(() => ""));
      if (result.questions.length) setStep("questions");
      else await loadIdeas(result, signal);
    });

  const handleWrite = () =>
    run(async (signal) => {
      setBusy("Đang viết prompt…");
      const draft = await call<{ prompts: PresetAiPrompt[] }>({ action: "write", analysis, ideas }, signal);
      setPrompts(draft.prompts);
      setWarnings([]);
      setStep("prompts");
      setBusy("Đang soát lỗi…");
      const reviewed = await call<{ prompts: PresetAiPrompt[]; warnings: PresetAiWarning[] }>(
        { action: "review", analysis, ideas, prompts: draft.prompts },
        signal,
      );
      setPrompts(reviewed.prompts);
      setWarnings(reviewed.warnings);
    });

  const updateIdea = (index: number, patch: Partial<PresetAiIdea>) =>
    setIdeas(ideas.map((idea, position) => (position === index ? { ...idea, ...patch } : idea)));

  /** Đổi sang ý dự phòng; ý cũ xuống cuối hàng để bấm tiếp vẫn quay lại được. */
  const swapIdea = (index: number) => {
    const [next, ...rest] = spares;
    if (!next) return;
    setSpares([...rest, ideas[index]]);
    setIdeas(ideas.map((idea, position) => (position === index ? next : idea)));
  };

  const handleClose = () => {
    if ((ideas.length > 0 || busy) && !confirm("Bản nháp AI chưa lưu sẽ mất. Đóng?")) return;
    onClose();
  };

  const ideasReady = ideas.every((idea) => idea.name.trim() && idea.idea.trim());
  const promptsReady = prompts.every((item) => item.prompt.trim());

  return (
    <div className="fixed inset-0 z-60 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs" onPaste={handlePaste}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`AI đề xuất content cho ${label}`}
        className="flex max-h-[88vh] w-full max-w-3xl flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-6 py-4">
          <h4 className="flex min-w-0 items-center gap-2 text-sm font-black text-slate-900">
            <SparkleIcon className="h-4 w-4 shrink-0 text-indigo-600" weight="fill" />
            <span className="truncate">AI đề xuất content: {label}</span>
          </h4>
          <button type="button" onClick={handleClose} aria-label="Đóng" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <XIcon className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
          {step === "input" && (
            <>
              <div>
                <p className="mb-2 text-xs font-bold text-slate-700">Ảnh phôi (1–{MAX_IMAGES} ảnh, nền trơn là tốt nhất)</p>
                <div className="flex flex-wrap gap-3">
                  {images.map((image, index) => (
                    <div key={image.url} className="relative h-28 w-28 overflow-hidden rounded-xl border border-slate-200">
                      {/* eslint-disable-next-line @next/next/no-img-element -- ảnh xem trước từ máy người dùng */}
                      <img src={image.url} alt={`Ảnh phôi ${index + 1}`} className="h-full w-full object-contain" />
                      <button
                        type="button"
                        disabled={Boolean(busy)}
                        onClick={() => setImages(images.filter((_, position) => position !== index))}
                        aria-label={`Bỏ ảnh phôi ${index + 1}`}
                        className="absolute right-1 top-1 rounded-md bg-white/90 p-1 text-slate-500 shadow-2xs hover:text-rose-600"
                      >
                        <XIcon className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                  {images.length < MAX_IMAGES && (
                    <button
                      type="button"
                      disabled={Boolean(busy)}
                      onClick={() => fileInputRef.current?.click()}
                      onDragOver={(event) => event.preventDefault()}
                      onDrop={(event) => {
                        event.preventDefault();
                        addFiles(Array.from(event.dataTransfer.files));
                      }}
                      className="flex h-28 w-28 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-slate-300 text-center text-[11px] font-semibold text-slate-500 hover:border-indigo-400 hover:text-indigo-600"
                    >
                      <UploadSimpleIcon className="h-5 w-5" />
                      Chọn, kéo thả hoặc dán ảnh
                    </button>
                  )}
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  multiple
                  className="hidden"
                  onChange={(event) => {
                    addFiles(Array.from(event.target.files ?? []));
                    event.target.value = "";
                  }}
                />
              </div>
              <label className="block text-xs font-bold text-slate-700">
                Ghi chú (không bắt buộc)
                <textarea
                  rows={2}
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  placeholder="VD: in hai mặt, có hộp quà đi kèm"
                  className={`${field} mt-1 font-normal`}
                />
              </label>
            </>
          )}

          {step === "questions" &&
            analysis?.questions.map((question, index) => (
              <label key={question} className="block text-xs font-bold text-slate-700">
                {question}
                <input
                  type="text"
                  value={answers[index] ?? ""}
                  onChange={(event) => setAnswers(answers.map((answer, position) => (position === index ? event.target.value : answer)))}
                  placeholder="Không rõ thì để trống"
                  className={`${field} mt-1 font-normal`}
                />
              </label>
            ))}

          {step === "ideas" &&
            ideas.map((idea, index) => (
              <div key={index} className="rounded-xl border border-slate-200 p-3">
                <div className="flex items-center gap-2">
                  <span className="w-5 shrink-0 text-center text-xs font-bold text-slate-500">{index + 1}</span>
                  <input
                    type="text"
                    value={idea.name}
                    disabled={Boolean(busy)}
                    onChange={(event) => updateIdea(index, { name: event.target.value })}
                    aria-label={`Tên content ${index + 1}`}
                    className={`${field} font-bold`}
                  />
                  {index > 0 && (
                    <>
                      <button
                        type="button"
                        disabled={Boolean(busy) || !spares.length}
                        onClick={() => swapIdea(index)}
                        title="Đổi ý khác"
                        aria-label={`Đổi ý khác cho content ${index + 1}`}
                        className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-indigo-600 disabled:opacity-30"
                      >
                        <ArrowsClockwiseIcon className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(busy)}
                        onClick={() => setIdeas(ideas.filter((_, position) => position !== index))}
                        title="Bỏ content này"
                        aria-label={`Bỏ content ${index + 1}`}
                        className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <TrashIcon className="h-4 w-4" />
                      </button>
                    </>
                  )}
                </div>
                <textarea
                  rows={2}
                  value={idea.idea}
                  disabled={Boolean(busy)}
                  onChange={(event) => updateIdea(index, { idea: event.target.value })}
                  aria-label={`Ý tưởng content ${index + 1}`}
                  className={`${field} mt-2`}
                />
                {idea.why && <p className="mt-1 text-[11px] text-slate-500">{idea.why}</p>}
              </div>
            ))}

          {step === "prompts" &&
            prompts.map((item, index) => (
              <div key={item.n}>
                <label className="block text-xs font-bold text-slate-700">
                  {item.n}. {ideas[index]?.name}
                  <textarea
                    rows={6}
                    value={item.prompt}
                    disabled={Boolean(busy)}
                    onChange={(event) =>
                      setPrompts(prompts.map((current) => (current.n === item.n ? { ...current, prompt: event.target.value } : current)))
                    }
                    className={`${field} mt-1 font-normal`}
                  />
                </label>
                {warnings
                  .filter((warning) => warning.n === item.n)
                  .map((warning) => (
                    <p key={warning.message} className="mt-1 text-[11px] font-semibold text-amber-700">
                      Kiểm tra lại: {warning.message}
                    </p>
                  ))}
              </div>
            ))}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-slate-100 px-6 py-4">
          <p role="status" className={`min-w-0 text-xs font-semibold ${error ? "text-rose-600" : "text-slate-500"}`}>
            {error || busy}
          </p>
          <div className="flex shrink-0 gap-2">
            {step === "input" && (
              <button type="button" className={primaryButton} disabled={Boolean(busy) || !images.length} onClick={handleAnalyze}>
                Đề xuất content
              </button>
            )}
            {step === "questions" && analysis && (
              <button type="button" className={primaryButton} disabled={Boolean(busy)} onClick={() => run((signal) => loadIdeas(analysis, signal))}>
                Tiếp tục
              </button>
            )}
            {step === "ideas" && (
              <button type="button" className={primaryButton} disabled={Boolean(busy) || !ideasReady} onClick={handleWrite}>
                Viết prompt
              </button>
            )}
            {step === "prompts" && (
              <>
                <button type="button" className={secondaryButton} disabled={Boolean(busy)} onClick={() => setStep("ideas")}>
                  Sửa ý tưởng
                </button>
                <button
                  type="button"
                  className={primaryButton}
                  disabled={Boolean(busy) || !promptsReady}
                  onClick={() => onSave(analysis?.icon ?? "📦", toPresetContents(ideas, prompts))}
                >
                  Lưu cho cả team
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
