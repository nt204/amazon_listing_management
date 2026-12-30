"use client";

// Cài đặt → AI Agent (chỉ admin): ai được hỏi trên Lark, bật / tắt từng agent, hạn mức token, chế độ đối chiếu số,
// và xem lại từng câu trả lời tới từng bước lấy dữ liệu.
import { useCallback, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { createPortal } from "react-dom";
import {
  ArrowsClockwiseIcon,
  BuildingsIcon,
  ListBulletsIcon,
  ThumbsDownIcon,
  ThumbsUpIcon,
  WarningCircleIcon,
  XIcon,
} from "@phosphor-icons/react";
import { AgentRunDetails, AgentRunMetadata, API, ChannelBadge, getJson, num, seconds, StatusBadge, when, type RunDetail } from "./agent-run-details";
import { RndAgentCard } from "./rnd-agent-card";
import type { AgentOverview, AgentRunListItem } from "@/lib/agents/admin";
import type { AgentSettings, LarkRouterMode, NumberCheckMode } from "@/lib/agents/settings";
import type { AutoOverview } from "@/lib/rnd/store-agent/auto-store";

type Overview = {
  settings: AgentSettings;
  agents: AgentOverview[];
  statsDays: number;
  routingRules: Array<{ when: string; examples: string; to: string }>;
};

const AgentWorkspace = dynamic(() => import("./agent-workspace"), {
  ssr: false,
  loading: () => <div className="min-h-64 animate-pulse rounded-2xl border border-sky-100 bg-sky-50 motion-reduce:animate-none" role="status" aria-label="Đang tải Agent Workspace" />,
});

const MODES: Array<{ id: LarkRouterMode; label: string }> = [
  { id: "off", label: "Tắt" },
  { id: "admin", label: "Chỉ admin" },
  { id: "all", label: "Mọi người" },
];

const TABS = [
  { id: "runs", label: "Lượt chạy" },
  { id: "config", label: "Cấu hình" },
] as const;
type DetailTab = (typeof TABS)[number]["id"];

const CARD = "overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm";
const CARD_HEAD = "flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-5";
const TH = "whitespace-nowrap px-3 py-2 text-left text-[11px] font-bold uppercase tracking-wide text-slate-500";
const TD = "px-3 py-2.5 align-top";

const MILLION = 1_000_000;
/** 1234567 → "1,2 tr"; dưới 1 triệu → "350k". */
const compactTokens = (value: number) =>
  value >= MILLION
    ? `${(value / MILLION).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} tr`
    : value >= 1000
      ? `${Math.round(value / 1000)}k`
      : num(value);

/** Cấu hình hiện tại làm câu nào trên Lark không được trả lời. */
function offNotice(overview: Overview): string | null {
  if (overview.settings.larkRouter.mode === "off") return "Bot Lark chỉ gửi báo cáo, không trả lời câu hỏi.";
  if (overview.settings.larkDisabled.includes("business-analyst")) return "Agent Điều phối đang tắt: câu hỏi số liệu chung trên Lark không được trả lời.";
  if (overview.settings.larkDisabled.includes("ppc")) return "Agent PPC đang tắt: câu hỏi và lệnh PPC trên Lark không được trả lời.";
  return null;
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
  const [rnd, setRnd] = useState<AutoOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [selected, setSelected] = useState<string>("");
  const [tab, setTab] = useState<DetailTab>("runs");
  const [openRunId, setOpenRunId] = useState<string | null>(null);
  const [view, setView] = useState<"table" | "workspace">("table");

  const load = useCallback(async () => {
    setError(null);
    try {
      const [overviewResult, rndResult] = await Promise.all([
        getJson<Overview>(API),
        getJson<AutoOverview>("/api/admin/agents/rnd").catch(() => null),
      ]);
      setOverview(overviewResult);
      setRnd(rndResult);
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
      setOverview(
        await getJson<Overview>(API, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(null);
    }
  };

  const setMode = (mode: LarkRouterMode) => {
    if (!overview || overview.settings.larkRouter.mode === mode) return;
    if (mode === "all" && !window.confirm("Cho MỌI người hỏi agent trên bot Lark?")) return;
    void patch("mode", { larkRouterMode: mode });
  };

  const selectedAgent = overview?.agents.find((agent) => agent.name === selected) ?? null;
  const router = overview?.settings.larkRouter;
  const notice = overview ? offNotice(overview) : null;

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-white p-1 w-fit" role="group" aria-label="Chế độ xem AI Agent">
        <button type="button" aria-pressed={view === "table"} onClick={() => setView("table")} className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-[13px] font-bold text-slate-600 hover:bg-slate-50 aria-pressed:bg-sky-100 aria-pressed:text-sky-900">
          <ListBulletsIcon size={17} weight="bold" /> Bảng quản lý
        </button>
        <button type="button" aria-pressed={view === "workspace"} onClick={() => { setOpenRunId(null); setView("workspace"); }} className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-[13px] font-bold text-slate-600 hover:bg-slate-50 aria-pressed:bg-sky-100 aria-pressed:text-sky-900">
          <BuildingsIcon size={17} weight="bold" /> Agent Workspace
        </button>
      </div>
      {error ? (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[13px] font-semibold text-rose-800">
          <WarningCircleIcon size={17} weight="fill" /> {error}
        </div>
      ) : null}

      {view === "workspace" ? <AgentWorkspace agents={overview?.agents ?? null} onReloadAgents={load} /> : (
      <>
      <section className={CARD}>
        <div className={CARD_HEAD}>
          <h2 className="text-base font-extrabold text-slate-900">Agent</h2>
          <div className="flex flex-wrap items-center gap-3">
            <span id="lark-mode-label" className="text-[13px] font-semibold text-slate-600">Ai được hỏi trên Lark</span>
            <div className="inline-flex rounded-xl bg-slate-100 p-1" role="radiogroup" aria-labelledby="lark-mode-label">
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
                    className={`rounded-lg px-3 py-1.5 text-[13px] font-bold transition cursor-pointer disabled:cursor-wait ${
                      active ? "bg-white text-indigo-700 shadow-sm" : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {mode.label}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => void load()}
              aria-label="Tải lại"
              title="Tải lại"
              className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
            >
              <ArrowsClockwiseIcon size={15} weight="bold" />
            </button>
          </div>
        </div>
        {notice ? (
          <p className="flex items-center gap-2 border-b border-amber-100 bg-amber-50 px-4 py-2.5 text-[13px] font-semibold text-amber-900 sm:px-5">
            <WarningCircleIcon size={16} weight="fill" className="shrink-0" /> {notice}
          </p>
        ) : null}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-[13px]">
            <thead className="bg-slate-50/70">
              <tr className="border-b border-slate-200">
                <th className={TH}>Agent</th>
                <th className={`${TH} text-right`}>Lượt {overview?.statsDays ?? 7} ngày</th>
                <th className={`${TH} text-right`}>Lỗi</th>
                <th className={`${TH} text-right`}>Số không khớp</th>
                <th className={`${TH} text-right`}>Bị chê</th>
                <th className={`${TH} text-right`}>Thời gian TB</th>
                <th className={`${TH} text-right`}>Token hôm nay / hạn mức</th>
                <th className={`${TH} text-center`}>Trên Lark</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {!overview ? (
                <tr>
                  <td colSpan={8} className="px-3 py-8 text-center text-slate-400">{error ? "Không tải được." : "Đang tải..."}</td>
                </tr>
              ) : (
                overview.agents.map((agent) => {
                  const active = agent.name === selected;
                  const limit = agent.limits?.total ?? 0;
                  const nearLimit = limit > 0 && agent.todayTokens >= limit * 0.8;
                  const bad = (value: number) => `${TD} text-right tabular-nums ${value ? "font-bold text-rose-600" : "text-slate-400"}`;
                  return (
                    <tr
                      key={agent.name}
                      onClick={() => setSelected(active ? "" : agent.name)}
                      className={`cursor-pointer transition ${active ? "bg-indigo-50/70" : "hover:bg-slate-50"}`}
                    >
                      <td className={TD}>
                        <button type="button" aria-expanded={active} className="cursor-pointer text-left font-bold text-slate-900">{agent.title}</button>
                        <span className="block text-slate-500">{agent.summary}</span>
                        {agent.model.error ? <span className="block font-semibold text-rose-600">{agent.model.error}</span> : null}
                      </td>
                      <td className={`${TD} text-right font-semibold tabular-nums text-slate-800`}>{num(agent.stats.runs)}</td>
                      <td className={bad(agent.stats.errors)}>{num(agent.stats.errors)}</td>
                      <td className={bad(agent.stats.mismatched)}>{agent.numberCheck ? num(agent.stats.mismatched) : "—"}</td>
                      <td className={bad(agent.stats.down)}>{num(agent.stats.down)}</td>
                      <td className={`${TD} text-right tabular-nums text-slate-700`}>{seconds(agent.stats.avgMs)}</td>
                      <td className={`${TD} whitespace-nowrap text-right tabular-nums ${nearLimit ? "font-bold text-rose-600" : "text-slate-700"}`}>
                        {compactTokens(agent.todayTokens)} / {limit ? compactTokens(limit) : "không giới hạn"}
                      </td>
                      <td className={`${TD} text-center`}>
                        <Switch
                          on={agent.larkEnabled}
                          disabled={saving === agent.name || router?.mode === "off"}
                          label={`Bật ${agent.title} trên Lark`}
                          onChange={(value) => void patch(agent.name, { agent: agent.name, larkEnabled: value })}
                        />
                      </td>
                    </tr>
                  );
                })
              )}
              {overview && (
                <tr
                  onClick={() => setSelected(selected === "rnd" ? "" : "rnd")}
                  className={`cursor-pointer transition ${selected === "rnd" ? "bg-indigo-50/70" : "hover:bg-slate-50"}`}
                >
                  <td className={TD}>
                    <button type="button" aria-expanded={selected === "rnd"} className="cursor-pointer text-left font-bold text-slate-900">Agent R&amp;D</button>
                    <span className="block text-slate-500">
                      Tìm ý tưởng phôi × ngách theo store
                      {rnd?.state?.running ? ` · Đang chạy ${rnd.state.running.store}` : ""}
                    </span>
                  </td>
                  <td className={`${TD} text-right font-semibold tabular-nums text-slate-800`}>
                    {rnd ? num(rnd.stores.reduce((sum, s) => sum + s.batches.filter((b) => b.finishedAt).length, 0)) : "—"}
                  </td>
                  <td className={`${TD} text-right tabular-nums text-slate-400`}>—</td>
                  <td className={`${TD} text-right tabular-nums text-slate-400`}>—</td>
                  <td className={`${TD} text-right tabular-nums text-slate-400`}>—</td>
                  <td className={`${TD} text-right tabular-nums text-slate-700`}>
                    {(() => {
                      const mins = rnd?.stores.flatMap((s) => s.batches.filter((b) => b.finishedAt && b.minutes != null).map((b) => b.minutes!)) ?? [];
                      return mins.length ? `${Math.round(mins.reduce((a, b) => a + b, 0) / mins.length)}m` : "—";
                    })()}
                  </td>
                  <td className={`${TD} whitespace-nowrap text-right tabular-nums text-slate-700`}>
                    {rnd?.state?.week != null ? `Tuần ${rnd.state.week}%` : "—"}
                  </td>
                  <td className={`${TD} text-center text-[12px] font-semibold text-slate-400`}>Chạy đợt</td>
                </tr>
              )}
            </tbody>
          </table>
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
                      <td className={`${TD} font-semibold text-slate-800`}>{rule.to}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        ) : null}
      </section>

      {selected === "rnd" ? (
        <RndAgentCard />
      ) : (
        <section className={CARD}>
          <div className={CARD_HEAD}>
            <h2 className="text-base font-extrabold text-slate-900">{selectedAgent ? selectedAgent.title : "Lượt chạy gần đây"}</h2>
            {selectedAgent ? (
              <div className="inline-flex rounded-xl bg-slate-100 p-1">
                {TABS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={tab === item.id}
                    onClick={() => setTab(item.id)}
                    className={`rounded-lg px-3 py-1.5 text-[13px] font-bold transition cursor-pointer ${
                      tab === item.id ? "bg-white text-indigo-700 shadow-sm" : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          {selectedAgent && tab === "config" ? (
            <ConfigView
              key={selectedAgent.name}
              agent={selectedAgent}
              saving={saving === `config:${selectedAgent.name}`}
              onSave={(values) => patch(`config:${selectedAgent.name}`, { agent: selectedAgent.name, ...values })}
            />
          ) : (
            <RunList key={selected} agent={selected} showAgent={!selectedAgent} agents={overview?.agents ?? []} onOpen={setOpenRunId} />
          )}
        </section>
      )}

      {openRunId ? <RunModal key={openRunId} id={openRunId} onOpenRun={setOpenRunId} onClose={() => setOpenRunId(null)} /> : null}
      </>
      )}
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
  const [filter, setFilter] = useState({ channel: "", issue: "" });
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
  const select = (key: keyof typeof filter, label: string, options: Array<[string, string]>) => (
    <select
      aria-label={label}
      value={filter[key]}
      onChange={(event) => {
        setItems(null);
        setFilter((current) => ({ ...current, [key]: event.target.value }));
      }}
      className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-[13px] font-semibold text-slate-700"
    >
      {options.map(([value, text]) => (
        <option key={value} value={value}>
          {text}
        </option>
      ))}
    </select>
  );

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3 sm:px-5">
        {select("channel", "Kênh", [["", "Mọi kênh"], ["lark", "Lark"], ["web", "Web"], ["delegate", "Agent khác giao"]])}
        {select("issue", "Kết quả", [["", "Mọi kết quả"], ["error", "Lỗi"], ["mismatch", "Số không khớp"], ["down", "Bị chê"]])}
      </div>
      {error ? <p className="px-5 py-4 text-[13px] font-semibold text-rose-700">{error}</p> : null}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-[13px]">
          <thead className="bg-slate-50/70">
            <tr className="border-b border-slate-200">
              <th className={TH}>Lúc</th>
              {showAgent ? <th className={TH}>Agent</th> : null}
              <th className={TH}>Người hỏi</th>
              <th className={TH}>Câu hỏi</th>
              <th className={`${TH} text-right`}>Thời gian</th>
              <th className={TH}>Kết quả</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {items === null ? (
              <tr>
                <td colSpan={showAgent ? 6 : 5} className="px-3 py-8 text-center text-slate-400">Đang tải...</td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={showAgent ? 6 : 5} className="px-3 py-8 text-center text-slate-400">Không có lượt chạy nào.</td>
              </tr>
            ) : (
              items.map((run) => (
                <tr key={run.id} onClick={() => onOpen(run.id)} className="cursor-pointer hover:bg-slate-50">
                  <td className={`${TD} whitespace-nowrap tabular-nums text-slate-500`}>{when(run.createdAt)}</td>
                  {showAgent ? <td className={`${TD} whitespace-nowrap font-semibold text-slate-700`}>{titleOf(run.agent)}</td> : null}
                  <td className={`${TD} whitespace-nowrap text-slate-700`}>
                    {run.user} <ChannelBadge channel={run.channel} />
                  </td>
                  <td className={`${TD} max-w-[520px] text-slate-800`}>
                    <span className="line-clamp-2">{run.question}</span>
                  </td>
                  <td className={`${TD} text-right tabular-nums text-slate-600`}>{seconds(run.latencyMs)}</td>
                  <td className={`${TD} whitespace-nowrap`}>
                    <StatusBadge status={run.status} />
                    {run.mismatched ? <span className="ml-1.5 inline-flex rounded-md bg-amber-50 px-1.5 py-0.5 text-[11px] font-bold text-amber-800">Số không khớp</span> : null}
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

const PERMISSION_LABEL: Record<string, string> = { read: "Chỉ đọc", propose: "Đề xuất, chờ duyệt", execute: "Thực thi" };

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
    <div className="mt-3">
      {error ? <p className="text-[13px] font-semibold text-rose-700">{error}</p> : null}
      <pre className="max-h-[560px] overflow-auto whitespace-pre-wrap rounded-xl border border-slate-200 bg-slate-50 p-4 font-mono text-[12px] leading-5 text-slate-800">
        {text ?? (error ? "" : "Đang tải...")}
      </pre>
    </div>
  );
}

const FIELD = "h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-[13px] font-semibold text-slate-800";

function ConfigView({
  agent,
  saving,
  onSave,
}: {
  agent: AgentOverview;
  saving: boolean;
  onSave: (values: { tokensPerUser?: number; tokensTotal?: number; numberCheck?: NumberCheckMode }) => Promise<void>;
}) {
  const [perUser, setPerUser] = useState(String((agent.limits?.perUser ?? 0) / MILLION));
  const [total, setTotal] = useState(String((agent.limits?.total ?? 0) / MILLION));
  const [numberCheck, setNumberCheck] = useState<NumberCheckMode | null>(agent.numberCheck);
  const [showPrompt, setShowPrompt] = useState(false);

  const tokens = (text: string) => (text.trim() === "" ? NaN : Math.round(Number(text) * MILLION));
  const valid = [perUser, total].every((text) => tokens(text) >= 0 && tokens(text) <= 1000 * MILLION);
  // Chỉ gửi phần đã đổi: phần chưa chỉnh vẫn theo mặc định của hệ thống.
  const changes = {
    ...(agent.limits && tokens(perUser) !== agent.limits.perUser ? { tokensPerUser: tokens(perUser) } : {}),
    ...(agent.limits && tokens(total) !== agent.limits.total ? { tokensTotal: tokens(total) } : {}),
    ...(numberCheck && numberCheck !== agent.numberCheck ? { numberCheck } : {}),
  };
  const dirty = Object.keys(changes).length > 0;

  const limitInput = (id: string, label: string, value: string, set: (value: string) => void) => (
    <>
      <label htmlFor={id} className="font-semibold text-slate-600">{label}</label>
      <div className="flex items-center gap-2 text-slate-500">
        <input id={id} type="number" min={0} max={1000} step={0.1} value={value} onChange={(event) => set(event.target.value)} className={`${FIELD} w-24 text-right tabular-nums`} />
        triệu token{tokens(value) === 0 ? " (không giới hạn)" : ""}
      </div>
    </>
  );

  return (
    <div>
      <form
        className="px-4 py-4 sm:px-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (valid && dirty) void onSave(changes);
        }}
      >
        <div className="grid items-center gap-x-6 gap-y-3 text-[13px] sm:grid-cols-[220px_1fr]">
          {agent.limits ? (
            <>
              {limitInput("agent-limit-user", "Hạn mức mỗi người / ngày", perUser, setPerUser)}
              {limitInput("agent-limit-total", "Hạn mức cả công ty / ngày", total, setTotal)}
            </>
          ) : null}
          {agent.numberCheck ? (
            <>
              <label htmlFor="agent-number-check" className="font-semibold text-slate-600">Khi số không khớp dữ liệu</label>
              <select id="agent-number-check" value={numberCheck ?? "enforce"} onChange={(event) => setNumberCheck(event.target.value as NumberCheckMode)} className={`${FIELD} w-fit`}>
                <option value="enforce">Bắt trả lời lại, vẫn sai thì bỏ số đó</option>
                <option value="log">Vẫn trả lời, chỉ đánh dấu để xem lại</option>
              </select>
            </>
          ) : null}
          <span className="font-semibold text-slate-600">Ai được hỏi</span>
          <span className="text-slate-800">{agent.accessNote ?? `Tài khoản có quyền "${agent.feature}"`}</span>
          <span className="font-semibold text-slate-600">Model</span>
          <span className="text-slate-800">{agent.model.main}{agent.model.fallback ? `, dự phòng ${agent.model.fallback}` : ""}</span>
        </div>
        <button
          type="submit"
          disabled={!dirty || !valid || saving}
          className="mt-4 rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-bold text-white hover:bg-indigo-700 cursor-pointer disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500"
        >
          {saving ? "Đang lưu..." : "Lưu"}
        </button>
      </form>
      {agent.tools.length ? (
        <details className="border-t border-slate-100 px-4 py-3 text-[13px] sm:px-5">
          <summary className="cursor-pointer font-bold text-slate-700">Agent làm được gì ({agent.tools.length})</summary>
          <ul className="mt-2 divide-y divide-slate-100">
            {agent.tools.map((tool) => (
              <li key={tool.name} className="flex items-center justify-between gap-4 py-2">
                <span className="text-slate-800">{tool.label}</span>
                <span className={`shrink-0 font-semibold ${tool.permission === "read" ? "text-slate-500" : "text-amber-700"}`}>{PERMISSION_LABEL[tool.permission] ?? tool.permission}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <details className="border-t border-slate-100 px-4 py-3 text-[13px] sm:px-5" onToggle={(event) => event.currentTarget.open && setShowPrompt(true)}>
        <summary className="cursor-pointer font-bold text-slate-700">Lời dặn cho agent</summary>
        {showPrompt ? <PromptView agent={agent.name} /> : null}
      </details>
    </div>
  );
}

function RunModal({ id, onOpenRun, onClose }: { id: string; onOpenRun: (id: string) => void; onClose: () => void }) {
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
              <AgentRunMetadata run={run} />
            ) : null}
          </div>
          <button type="button" onClick={onClose} aria-label="Đóng" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600">
            <XIcon size={18} />
          </button>
        </header>
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5 text-[13px]">
          {error ? <p className="font-semibold text-rose-700">{error}</p> : null}
          {!run && !error ? <p className="text-slate-400">Đang tải...</p> : null}
          {run ? <AgentRunDetails run={run} onOpenRun={onOpenRun} /> : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}
