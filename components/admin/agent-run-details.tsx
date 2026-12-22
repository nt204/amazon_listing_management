"use client";

import { CheckCircleIcon, WarningCircleIcon } from "@phosphor-icons/react";

export type RunDetail = {
  id: string;
  agent: string;
  agentTitle: string;
  sessionId: string;
  channel: string;
  status: string;
  user: string;
  question: string;
  input: string;
  answer: string | null;
  error: string | null;
  model: string | null;
  steps: Array<{ tool: string; label: string; input: unknown; ok: boolean; ms: number; outputChars: number; truncated?: boolean; error?: string }>;
  checks: { grounding?: { ungrounded: string[] }; period?: { mismatched: string[]; actual: string } } | null;
  /** Câu agent này giao cho agent khác. */
  children: Array<{ id: string; agentTitle: string; question: string; status: string; latencyMs: number | null }>;
  usage: { promptTokens: number; completionTokens: number; modelCalls: number } | null;
  latencyMs: number | null;
  feedback: number | null;
  feedbackNote: string | null;
  createdAt: string;
};

export const API = "/api/admin/agents";

export const num = (value: number) => value.toLocaleString("vi-VN");
export const seconds = (ms: number | null) => (ms == null ? "—" : `${(ms / 1000).toFixed(1)}s`);
export const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
    : "—";

export async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Lỗi tải dữ liệu.");
  return body as T;
}

export function StatusBadge({ status }: { status: string }) {
  const style =
    status === "done" ? "bg-emerald-50 text-emerald-700" : status === "error" ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-700";
  const label = status === "done" ? "Xong" : status === "error" ? "Lỗi" : "Đang chạy";
  return <span className={`inline-flex rounded-md px-1.5 py-0.5 text-[11px] font-bold ${style}`}>{label}</span>;
}

export function ChannelBadge({ channel }: { channel: string }) {
  return (
    <span className={`inline-flex rounded-md px-1.5 py-0.5 text-[11px] font-bold ${channel === "lark" ? "bg-sky-50 text-sky-700" : "bg-slate-100 text-slate-600"}`}>
      {channel === "lark" ? "Lark" : channel === "web" ? "Web" : channel === "delegate" ? "Agent khác giao" : channel}
    </span>
  );
}

export function AgentRunMetadata({ run }: { run: RunDetail }) {
  const tokens = run.usage ? run.usage.promptTokens + run.usage.completionTokens : null;
  return (
    <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 break-all text-[12px] text-slate-500">
      <span>{when(run.createdAt)}</span>
      <span>{run.user}</span>
      <ChannelBadge channel={run.channel} />
      <StatusBadge status={run.status} />
      <span className="font-mono">{run.model ?? "—"}</span>
      <span>{seconds(run.latencyMs)}</span>
      {tokens != null ? <span>{num(tokens)} token · {run.usage?.modelCalls} lần gọi model</span> : null}
    </p>
  );
}

export function AgentRunDetails({ run, onOpenRun }: { run: RunDetail; onOpenRun?: (id: string) => void }) {
  const wrongNumbers = run.checks?.grounding?.ungrounded ?? [];
  const wrongPeriod = run.checks?.period;
  return (
    <div className="min-w-0 space-y-5 break-words">
      <section>
        <h3 className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">Câu hỏi</h3>
        <p className="whitespace-pre-wrap rounded-xl bg-slate-50 px-3.5 py-2.5 text-slate-800">{run.question}</p>
      </section>

      <section>
        <h3 className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">Các bước ({run.steps.length})</h3>
        {run.steps.length === 0 ? (
          <p className="text-slate-500">Không gọi tool nào.</p>
        ) : (
          <ol className="space-y-1.5">
            {run.steps.map((step, index) => (
              <li key={index} className="rounded-xl border border-slate-200">
                <details>
                  <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-3 py-2">
                    <span className="w-5 text-right font-mono text-[11px] text-slate-400">{index + 1}</span>
                    {step.ok ? (
                      <CheckCircleIcon size={15} weight="fill" className="text-emerald-600" />
                    ) : (
                      <WarningCircleIcon size={15} weight="fill" className="text-rose-600" />
                    )}
                    <span className="font-bold text-slate-800">{step.label}</span>
                    <span className="text-slate-400">{step.ms} ms · {num(step.outputChars)} ký tự{step.truncated ? " · đã cắt" : ""}</span>
                    {step.error ? <span className="basis-full pl-7 text-rose-700">{step.error}</span> : null}
                  </summary>
                  <pre className="overflow-x-auto border-t border-slate-100 bg-slate-50 px-3 py-2 font-mono text-[11.5px] leading-5 text-slate-700">
                    {JSON.stringify(step.input, null, 2)}
                  </pre>
                </details>
              </li>
            ))}
          </ol>
        )}
      </section>

      {run.children.length ? (
        <section>
          <h3 className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">Đã hỏi agent khác</h3>
          <ul className="space-y-1.5">
            {run.children.map((child) => (
              <li key={child.id}>
                <button
                  type="button"
                  disabled={!onOpenRun}
                  onClick={() => onOpenRun?.(child.id)}
                  className="flex w-full flex-wrap items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-left enabled:cursor-pointer enabled:hover:bg-slate-50"
                >
                  <span className="font-bold text-slate-800">{child.agentTitle}</span>
                  <StatusBadge status={child.status} />
                  <span className="text-slate-400">{seconds(child.latencyMs)}</span>
                  <span className="basis-full text-slate-600">{child.question}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section>
        <h3 className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">Trả lời</h3>
        {run.error ? <p className="mb-2 rounded-xl bg-rose-50 px-3.5 py-2.5 font-semibold text-rose-800">{run.error}</p> : null}
        <p className="whitespace-pre-wrap rounded-xl border border-slate-200 px-3.5 py-2.5 leading-6 text-slate-800">{run.answer ?? "—"}</p>
        {wrongNumbers.length || wrongPeriod?.mismatched.length ? (
          <div className="mt-2 rounded-xl bg-amber-50 px-3.5 py-2.5 text-amber-900">
            {wrongNumbers.length ? <p><b>Số không có trong dữ liệu:</b> {wrongNumbers.join(", ")}</p> : null}
            {wrongPeriod?.mismatched.length ? <p><b>Sai kỳ:</b> {wrongPeriod.mismatched.join(", ")}. Dữ liệu thật là của {wrongPeriod.actual}</p> : null}
          </div>
        ) : null}
        {run.feedback ? (
          <p className={`mt-2 font-semibold ${run.feedback === 1 ? "text-emerald-700" : "text-rose-700"}`}>
            {run.feedback === 1 ? "👍 Người hỏi đánh giá tốt" : "👎 Người hỏi đánh giá chưa tốt"}
            {run.feedbackNote ? `: ${run.feedbackNote}` : ""}
          </p>
        ) : null}
      </section>

      {run.input !== run.question ? (
        <details>
          <summary className="cursor-pointer text-[12px] font-bold text-slate-500">Tin gửi cho model (kèm bối cảnh màn hình)</summary>
          <pre className="mt-2 whitespace-pre-wrap rounded-xl bg-slate-50 px-3.5 py-2.5 font-mono text-[11.5px] text-slate-700">{run.input}</pre>
        </details>
      ) : null}
      <p className="font-mono text-[11px] text-slate-400">run {run.id} · phiên {run.sessionId}</p>
    </div>
  );
}
