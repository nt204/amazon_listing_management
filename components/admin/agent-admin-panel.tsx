"use client";

// Cài đặt → AI Agent (chỉ admin): bật agent mới trên bot Lark, danh sách agent + số liệu 7 ngày,
// chi tiết từng agent (lượt chạy, tool, lời dặn, cấu hình) và xem từng lượt chạy tới từng bước gọi tool.
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowsClockwiseIcon,
  CheckCircleIcon,
  RobotIcon,
  ThumbsDownIcon,
  ThumbsUpIcon,
  WarningCircleIcon,
  XIcon,
} from "@phosphor-icons/react";
import type { AgentOverview, AgentRunListItem } from "@/lib/agents/admin";
import type { AgentSettings, LarkRouterMode } from "@/lib/agents/settings";

type Overview = {
  settings: AgentSettings;
  agents: AgentOverview[];
  statsDays: number;
  routingRules: Array<{ when: string; examples: string; to: string }>;
};

type RunDetail = {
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
  steps: Array<{ tool: string; input: unknown; ok: boolean; ms: number; outputChars: number; truncated?: boolean; error?: string }>;
  usage: { promptTokens: number; completionTokens: number; modelCalls: number } | null;
  latencyMs: number | null;
  feedback: number | null;
  feedbackNote: string | null;
  createdAt: string;
};

const API = "/api/admin/agents";

const MODES: Array<{ id: LarkRouterMode; label: string; hint: string }> = [
  { id: "off", label: "Tắt", hint: "Mọi câu do bot cũ trả lời" },
  { id: "admin", label: "Chỉ admin", hint: "Admin dùng thử trước" },
  { id: "all", label: "Mọi người", hint: "Mọi tài khoản đã liên kết" },
];

const TABS = [
  { id: "runs", label: "Lượt chạy" },
  { id: "tools", label: "Tool" },
  { id: "prompt", label: "Lời dặn" },
  { id: "config", label: "Cấu hình" },
] as const;
type DetailTab = (typeof TABS)[number]["id"];

const CARD = "overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm";
const CARD_HEAD = "flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-5";
const TH = "px-3 py-2 text-left text-[11px] font-bold uppercase tracking-wide text-slate-500";
const TD = "px-3 py-2.5 align-top";

const num = (value: number) => value.toLocaleString("vi-VN");
const seconds = (ms: number | null) => (ms == null ? "—" : `${(ms / 1000).toFixed(1)}s`);
const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
    : "—";

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Lỗi tải dữ liệu.");
  return body as T;
}

function StatusBadge({ status }: { status: string }) {
  const style =
    status === "done" ? "bg-emerald-50 text-emerald-700" : status === "error" ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-700";
  const label = status === "done" ? "Xong" : status === "error" ? "Lỗi" : "Đang chạy";
  return <span className={`inline-flex rounded-md px-1.5 py-0.5 text-[11px] font-bold ${style}`}>{label}</span>;
}

function ChannelBadge({ channel }: { channel: string }) {
  return (
    <span className={`inline-flex rounded-md px-1.5 py-0.5 text-[11px] font-bold ${channel === "lark" ? "bg-sky-50 text-sky-700" : "bg-slate-100 text-slate-600"}`}>
      {channel === "lark" ? "Lark" : channel === "web" ? "Web" : channel}
    </span>
  );
}

function Switch({ on, disabled, onChange, label }: { on: boolean; disabled?: boolean; onChange: (value: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation();
        onChange(!on);
      }}
      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${on ? "bg-indigo-600" : "bg-slate-300"}`}
    >
      <span className={`absolute left-0 top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${on ? "translate-x-[18px]" : "translate-x-[2px]"}`} />
    </button>
  );
}

export function AgentAdminPanel() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [selected, setSelected] = useState<string>("");
  const [tab, setTab] = useState<DetailTab>("runs");
  const [openRunId, setOpenRunId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setOverview(await getJson<Overview>(API));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const patch = async (key: string, body: Record<string, unknown>) => {
    setSaving(key);
    setError(null);
    try {
      const result = await getJson<{ settings: AgentSettings }>(API, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      setOverview((current) =>
        current
          ? {
              ...current,
              settings: result.settings,
              agents: current.agents.map((agent) => ({ ...agent, larkEnabled: !result.settings.larkDisabled.includes(agent.name) })),
            }
          : current,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(null);
    }
  };

  const setMode = (mode: LarkRouterMode) => {
    if (!overview || overview.settings.larkRouter.mode === mode) return;
    if (mode === "all" && !window.confirm("Bật agent mới cho MỌI người trên bot Lark?")) return;
    void patch("mode", { larkRouterMode: mode });
  };

  const selectedAgent = overview?.agents.find((agent) => agent.name === selected) ?? null;
  const router = overview?.settings.larkRouter;

  return (
    <div className="space-y-5">
      {error ? (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[13px] font-semibold text-rose-800">
          <WarningCircleIcon size={17} weight="fill" /> {error}
        </div>
      ) : null}

      {/* 1. Bot Lark → agent mới */}
      <section className={CARD}>
        <div className={CARD_HEAD}>
          <div className="flex items-center gap-3">
            <div className="grid h-9 w-9 place-items-center rounded-xl bg-indigo-50 text-indigo-600">
              <RobotIcon size={19} weight="fill" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-slate-900">Bot Lark dùng agent mới</h2>
              <p className="mt-0.5 text-[13px] font-medium text-slate-500">
                Câu hỏi cách dùng và giải thích số đi qua agent mới; câu còn lại bot cũ vẫn trả lời. Agent lỗi thì bot cũ trả lời thay.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
          >
            <ArrowsClockwiseIcon size={14} weight="bold" /> Tải lại
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-4 px-4 py-4 sm:px-5">
          <div className="inline-flex rounded-xl bg-slate-100 p-1" role="radiogroup" aria-label="Phạm vi bật agent mới trên Lark">
            {MODES.map((mode) => {
              const active = router?.mode === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={!overview || saving === "mode"}
                  onClick={() => setMode(mode.id)}
                  title={mode.hint}
                  className={`rounded-lg px-3.5 py-1.5 text-[13px] font-bold transition cursor-pointer disabled:cursor-wait ${
                    active ? "bg-white text-indigo-700 shadow-sm" : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {mode.label}
                </button>
              );
            })}
          </div>
          <p className="text-[13px] font-medium text-slate-500">
            {router
              ? router.source === "env"
                ? "Đang theo biến môi trường LARK_AGENT_ROUTER (chưa chỉnh ở đây)."
                : `Chỉnh lần cuối ${when(router.updatedAt)}${router.updatedBy ? ` bởi ${router.updatedBy}` : ""}. Có hiệu lực trong 30 giây.`
              : "Đang tải..."}
          </p>
        </div>
        {overview ? (
          <details className="border-t border-slate-100 px-4 py-3 sm:px-5">
            <summary className="cursor-pointer text-[13px] font-bold text-slate-700">Câu nào đi agent nào</summary>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[640px] text-[13px]">
                <thead>
                  <tr className="border-b border-slate-200">
                    <th className={TH}>Khi</th>
                    <th className={TH}>Ví dụ</th>
                    <th className={TH}>Đi tới</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {overview.routingRules.map((rule) => (
                    <tr key={rule.when}>
                      <td className={`${TD} font-semibold text-slate-800`}>{rule.when}</td>
                      <td className={`${TD} text-slate-500`}>{rule.examples}</td>
                      <td className={`${TD} font-semibold text-indigo-700`}>{rule.to}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        ) : null}
      </section>

      {/* 2. Danh sách agent */}
      <section className={CARD}>
        <div className={CARD_HEAD}>
          <div>
            <h2 className="text-base font-extrabold text-slate-900">Agent</h2>
            <p className="mt-0.5 text-[13px] font-medium text-slate-500">
              Số liệu {overview?.statsDays ?? 7} ngày gần nhất. Bấm một dòng để xem chi tiết.
            </p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-[13px]">
            <thead className="bg-slate-50/70">
              <tr className="border-b border-slate-200">
                <th className={TH}>Agent</th>
                <th className={TH}>Model</th>
                <th className={`${TH} text-right`}>Lượt</th>
                <th className={`${TH} text-right`}>Lỗi</th>
                <th className={`${TH} text-right`}>Trễ TB</th>
                <th className={`${TH} text-right`}>Token</th>
                <th className={`${TH} text-right`}>Đánh giá</th>
                <th className={`${TH} text-center`}>Trên Lark</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {!overview ? (
                <tr>
                  <td colSpan={8} className="px-3 py-8 text-center text-slate-400">Đang tải...</td>
                </tr>
              ) : (
                overview.agents.map((agent) => {
                  const active = agent.name === selected;
                  return (
                    <tr
                      key={agent.name}
                      onClick={() => setSelected(active ? "" : agent.name)}
                      className={`cursor-pointer transition ${active ? "bg-indigo-50/70" : "hover:bg-slate-50"}`}
                    >
                      <td className={TD}>
                        <div className="flex items-center gap-2">
                          <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${agent.group === "Phân tích" ? "bg-violet-50 text-violet-700" : "bg-slate-100 text-slate-600"}`}>
                            {agent.group}
                          </span>
                          <span className="font-bold text-slate-900">{agent.title}</span>
                        </div>
                        <span className="mt-0.5 block font-mono text-[11px] text-slate-400">{agent.name}</span>
                      </td>
                      <td className={TD}>
                        <span className={`font-mono text-[12px] ${agent.model.error ? "text-rose-600" : "text-slate-700"}`} title={agent.model.error ?? undefined}>
                          {agent.model.main}
                        </span>
                        {agent.model.fallback ? <span className="block font-mono text-[11px] text-slate-400">dự phòng: {agent.model.fallback}</span> : null}
                      </td>
                      <td className={`${TD} text-right font-semibold tabular-nums text-slate-800`}>
                        {num(agent.stats.runs)}
                        {agent.stats.runs ? (
                          <span className="block text-[11px] font-medium text-slate-400">Lark {agent.stats.lark} · Web {agent.stats.web}</span>
                        ) : null}
                      </td>
                      <td className={`${TD} text-right tabular-nums ${agent.stats.errors ? "font-bold text-rose-600" : "text-slate-400"}`}>{num(agent.stats.errors)}</td>
                      <td className={`${TD} text-right tabular-nums text-slate-700`}>{seconds(agent.stats.avgMs)}</td>
                      <td className={`${TD} text-right tabular-nums text-slate-700`}>{num(agent.stats.promptTokens + agent.stats.completionTokens)}</td>
                      <td className={`${TD} text-right tabular-nums`}>
                        <span className="text-emerald-700">{agent.stats.up}</span>
                        <span className="text-slate-300"> / </span>
                        <span className={agent.stats.down ? "font-bold text-rose-600" : "text-slate-400"}>{agent.stats.down}</span>
                      </td>
                      <td className={`${TD} text-center`}>
                        <Switch
                          on={agent.larkEnabled}
                          disabled={saving === agent.name}
                          label={`Bật ${agent.title} trên Lark`}
                          onChange={(value) => void patch(agent.name, { agent: agent.name, larkEnabled: value })}
                        />
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* 3. Chi tiết */}
      <section className={CARD}>
        <div className={CARD_HEAD}>
          <div>
            <h2 className="text-base font-extrabold text-slate-900">{selectedAgent ? selectedAgent.title : "Mọi agent"}</h2>
            {selectedAgent ? (
              <p className="mt-0.5 font-mono text-[12px] text-slate-400">{selectedAgent.name}</p>
            ) : (
              <p className="mt-0.5 text-[13px] font-medium text-slate-500">Lượt chạy của mọi agent. Bấm một agent ở bảng trên để xem tool, lời dặn, cấu hình.</p>
            )}
          </div>
          <div className="inline-flex rounded-xl bg-slate-100 p-1">
            {TABS.map((item) => {
              const disabled = !selectedAgent && item.id !== "runs";
              const active = (disabled ? "runs" : tab) === item.id && (selectedAgent || item.id === "runs");
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => setTab(item.id)}
                  className={`rounded-lg px-3 py-1.5 text-[13px] font-bold transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 ${
                    active ? "bg-white text-indigo-700 shadow-sm" : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>
        {!selectedAgent || tab === "runs" ? (
          <RunList key={selected} agent={selected} showAgent={!selectedAgent} agents={overview?.agents ?? []} onOpen={setOpenRunId} />
        ) : tab === "tools" ? (
          <ToolList agent={selectedAgent} />
        ) : tab === "prompt" ? (
          <PromptView key={selectedAgent.name} agent={selectedAgent.name} />
        ) : (
          <ConfigView agent={selectedAgent} />
        )}
      </section>

      {openRunId ? <RunModal id={openRunId} onClose={() => setOpenRunId(null)} /> : null}
    </div>
  );
}

function RunList({
  agent,
  showAgent,
  agents,
  onOpen,
}: {
  agent: string;
  showAgent: boolean;
  agents: AgentOverview[];
  onOpen: (id: string) => void;
}) {
  const [filter, setFilter] = useState({ channel: "", status: "", feedback: "" });
  const [items, setItems] = useState<AgentRunListItem[] | null>(null);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const query = useCallback(
    (before?: string) => {
      const params = new URLSearchParams({ view: "runs" });
      if (agent) params.set("agent", agent);
      for (const [key, value] of Object.entries(filter)) if (value) params.set(key, value);
      if (before) params.set("before", before);
      return getJson<{ items: AgentRunListItem[]; nextBefore: string | null }>(`${API}?${params}`);
    },
    [agent, filter],
  );

  useEffect(() => {
    let cancelled = false;
    query()
      .then((result) => {
        if (cancelled) return;
        setItems(result.items);
        setNextBefore(result.nextBefore);
        setError(null);
      })
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [query]);

  const more = async () => {
    if (!nextBefore) return;
    setLoadingMore(true);
    try {
      const result = await query(nextBefore);
      setItems((current) => [...(current ?? []), ...result.items]);
      setNextBefore(result.nextBefore);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingMore(false);
    }
  };

  const titleOf = (name: string) => agents.find((a) => a.name === name)?.title ?? name;
  const select = (key: keyof typeof filter, options: Array<[string, string]>) => (
    <select
      value={filter[key]}
      onChange={(event) => {
        setItems(null);
        setFilter((current) => ({ ...current, [key]: event.target.value }));
      }}
      className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-[13px] font-semibold text-slate-700"
    >
      {options.map(([value, label]) => (
        <option key={value} value={value}>
          {label}
        </option>
      ))}
    </select>
  );

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3 sm:px-5">
        {select("channel", [["", "Mọi kênh"], ["lark", "Lark"], ["web", "Web"]])}
        {select("status", [["", "Mọi trạng thái"], ["done", "Xong"], ["error", "Lỗi"]])}
        {select("feedback", [["", "Mọi đánh giá"], ["down", "👎 Chưa tốt"], ["up", "👍 Tốt"]])}
      </div>
      {error ? <p className="px-5 py-4 text-[13px] font-semibold text-rose-700">{error}</p> : null}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px] text-[13px]">
          <thead className="bg-slate-50/70">
            <tr className="border-b border-slate-200">
              <th className={TH}>Lúc</th>
              {showAgent ? <th className={TH}>Agent</th> : null}
              <th className={TH}>Người hỏi</th>
              <th className={TH}>Câu hỏi</th>
              <th className={TH}>Tool</th>
              <th className={`${TH} text-right`}>Trễ</th>
              <th className={TH}>Kết quả</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {items === null ? (
              <tr>
                <td colSpan={7} className="px-3 py-8 text-center text-slate-400">Đang tải...</td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-3 py-8 text-center text-slate-400">Chưa có lượt chạy nào.</td>
              </tr>
            ) : (
              items.map((run) => (
                <tr key={run.id} onClick={() => onOpen(run.id)} className="cursor-pointer hover:bg-slate-50">
                  <td className={`${TD} whitespace-nowrap tabular-nums text-slate-500`}>{when(run.createdAt)}</td>
                  {showAgent ? <td className={`${TD} whitespace-nowrap font-semibold text-slate-700`}>{titleOf(run.agent)}</td> : null}
                  <td className={`${TD} whitespace-nowrap text-slate-700`}>
                    {run.user} <ChannelBadge channel={run.channel} />
                  </td>
                  <td className={`${TD} max-w-[360px] text-slate-800`}>
                    <span className="line-clamp-2">{run.question}</span>
                  </td>
                  <td className={`${TD} max-w-[200px] font-mono text-[11px] text-slate-500`}>{run.tools.join(", ") || "—"}</td>
                  <td className={`${TD} text-right tabular-nums text-slate-600`}>{seconds(run.latencyMs)}</td>
                  <td className={`${TD} whitespace-nowrap`}>
                    <StatusBadge status={run.status} />
                    {run.feedback === 1 ? <ThumbsUpIcon className="ml-1.5 inline text-emerald-600" size={14} weight="fill" /> : null}
                    {run.feedback === -1 ? <ThumbsDownIcon className="ml-1.5 inline text-rose-600" size={14} weight="fill" /> : null}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {nextBefore ? (
        <div className="border-t border-slate-100 px-5 py-3 text-center">
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => void more()}
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-[13px] font-bold text-slate-600 hover:bg-slate-50 cursor-pointer disabled:opacity-60"
          >
            {loadingMore ? "Đang tải..." : "Xem thêm"}
          </button>
        </div>
      ) : null}
    </div>
  );
}

const PERMISSION_LABEL: Record<string, string> = { read: "Chỉ đọc", propose: "Đề xuất (chờ duyệt)", execute: "Thực thi" };

function ToolList({ agent }: { agent: AgentOverview }) {
  if (!agent.tools.length) return <p className="px-5 py-6 text-[13px] text-slate-500">Agent này không dùng tool (chỉ trả lời từ tài liệu hướng dẫn).</p>;
  return (
    <ul className="divide-y divide-slate-100">
      {agent.tools.map((tool) => (
        <li key={tool.name} className="px-4 py-3 sm:px-5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[13px] font-bold text-slate-900">{tool.name}</span>
            <span className="text-[13px] font-semibold text-slate-600">{tool.label}</span>
            <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-bold ${tool.permission === "read" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
              {PERMISSION_LABEL[tool.permission] ?? tool.permission}
            </span>
          </div>
          <p className="mt-1 max-w-4xl text-[13px] leading-5 text-slate-500">{tool.description}</p>
        </li>
      ))}
    </ul>
  );
}

function PromptView({ agent }: { agent: string }) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    getJson<{ instructions: string }>(`${API}?view=instructions&agent=${encodeURIComponent(agent)}`)
      .then((result) => !cancelled && setText(result.instructions))
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [agent]);
  return (
    <div className="px-4 py-4 sm:px-5">
      <p className="mb-3 text-[13px] text-slate-500">
        Lời dặn agent nhận ở đầu mỗi lượt, dựng như khi <b>bạn</b> là người hỏi (store, quyền, ngày dữ liệu theo tài khoản của bạn). Sửa trong code: lib/agents/{agent}/agent.ts.
      </p>
      {error ? <p className="text-[13px] font-semibold text-rose-700">{error}</p> : null}
      <pre className="max-h-[560px] overflow-auto whitespace-pre-wrap rounded-xl border border-slate-200 bg-slate-50 p-4 font-mono text-[12px] leading-5 text-slate-800">
        {text ?? (error ? "" : "Đang tải...")}
      </pre>
    </div>
  );
}

function ConfigView({ agent }: { agent: AgentOverview }) {
  const rows: Array<[string, React.ReactNode]> = [
    ["Model chính", <span key="m" className="font-mono">{agent.model.main}</span>],
    ["Model dự phòng", <span key="f" className="font-mono">{agent.model.fallback ?? "—"}</span>],
    ["Đổi model", <span key="e" className="font-mono text-slate-500">{agent.envPrefix}_MODEL, {agent.envPrefix}_FALLBACK_MODEL (file .env trên server)</span>],
    ["Quyền tool tối đa", agent.permissions.map((p) => PERMISSION_LABEL[p] ?? p).join(", ")],
    ["Số vòng gọi model tối đa", agent.maxSteps],
    ["Temperature", agent.temperature ?? "mặc định"],
    ["Ai được hỏi", agent.accessNote ?? `Tài khoản có quyền tính năng "${agent.feature}"`],
    ["Trên Lark", agent.larkEnabled ? "Bật" : "Tắt (câu của agent này về bot cũ)"],
  ];
  return (
    <div className="px-4 py-4 sm:px-5">
      {agent.model.error ? (
        <p className="mb-3 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[13px] font-semibold text-rose-800">
          <WarningCircleIcon size={16} weight="fill" /> {agent.model.error}
        </p>
      ) : null}
      <dl className="grid gap-x-6 gap-y-2.5 text-[13px] sm:grid-cols-[220px_1fr]">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="font-semibold text-slate-500">{label}</dt>
            <dd className="text-slate-800">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function RunModal({ id, onClose }: { id: string; onClose: () => void }) {
  const [run, setRun] = useState<RunDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getJson<RunDetail>(`${API}?view=run&id=${encodeURIComponent(id)}`)
      .then((result) => !cancelled && setRun(result))
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => {
      cancelled = true;
      window.removeEventListener("keydown", onKey);
    };
  }, [id, onClose]);

  if (typeof document === "undefined") return null;
  const tokens = run?.usage ? run.usage.promptTokens + run.usage.completionTokens : null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Chi tiết lượt chạy agent"
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
      onClick={(event) => event.target === event.currentTarget && onClose()}
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-slate-900/10">
        <header className="flex items-start justify-between gap-4 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-base font-black text-slate-900">{run ? run.agentTitle : "Lượt chạy"}</h2>
            {run ? (
              <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-slate-500">
                <span>{when(run.createdAt)}</span>
                <span>{run.user}</span>
                <ChannelBadge channel={run.channel} />
                <StatusBadge status={run.status} />
                <span className="font-mono">{run.model ?? "—"}</span>
                <span>{seconds(run.latencyMs)}</span>
                {tokens != null ? <span>{num(tokens)} token · {run.usage?.modelCalls} lần gọi model</span> : null}
              </p>
            ) : null}
          </div>
          <button type="button" onClick={onClose} aria-label="Đóng" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600">
            <XIcon size={18} />
          </button>
        </header>
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5 text-[13px]">
          {error ? <p className="font-semibold text-rose-700">{error}</p> : null}
          {!run && !error ? <p className="text-slate-400">Đang tải...</p> : null}
          {run ? (
            <>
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
                            <span className="font-mono font-bold text-slate-800">{step.tool}</span>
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

              <section>
                <h3 className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">Trả lời</h3>
                {run.error ? <p className="mb-2 rounded-xl bg-rose-50 px-3.5 py-2.5 font-semibold text-rose-800">{run.error}</p> : null}
                <p className="whitespace-pre-wrap rounded-xl border border-slate-200 px-3.5 py-2.5 leading-6 text-slate-800">{run.answer ?? "—"}</p>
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
            </>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}
