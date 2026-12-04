"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  ArrowLeftIcon,
  ArrowsClockwiseIcon,
  CaretRightIcon,
  CheckIcon,
  ClockCounterClockwiseIcon,
  WarningCircleIcon,
  XIcon,
} from "@phosphor-icons/react";
import type { AgentOverview, AgentRunListItem, AgentWorkspaceActivity } from "@/lib/agents/admin";
import { AgentRunDetails, AgentRunMetadata, API, ChannelBadge, getJson, num, seconds, StatusBadge, when, type RunDetail } from "./agent-run-details";
import styles from "./agent-workspace.module.css";

const ART = "/agent-workspace";

const STATES = {
  unknown: { label: "Đang lấy trạng thái", row: 0 },
  idle: { label: "Đang nghỉ", row: 0 },
  waiting: { label: "Đang chờ model", row: 1 },
  processing: { label: "Đang xử lý", row: 2 },
  typing: { label: "Đang viết trả lời", row: 3 },
  done: { label: "Vừa hoàn thành", row: 4 },
  error: { label: "Lượt vừa lỗi", row: 0 },
};

// The registry/API supplies the roster. These mappings only choose artwork.
const ART_BY_AGENT: Readonly<Record<string, string>> = {
  "accounting-reconciliation": "ledger",
  "business-analyst": "analyst",
  "ppc-autobid-guide": "autobid",
  "ppc-manualbid-guide": "manualbid",
  "ppc-negative-guide": "negative",
  "ppc-salekw-guide": "salekw",
  "ppc-newcamp-guide": "newcamp",
  "auto-mockup-guide": "mockup",
  "listing-guide": "listing",
  "acc-dashboard-guide": "dashboard",
};
const ART_BY_FEATURE: Readonly<Record<string, string>> = {
  accounting: "ledger",
  ppc: "autobid",
  mockups: "mockup",
  listing: "listing",
};

const getArt = ({ name, feature }: AgentOverview) => ART_BY_AGENT[name] ?? ART_BY_FEATURE[feature] ?? "general";
const shortTitle = ({ title }: AgentOverview) => title.replace(/^(?:Trợ lý hướng dẫn|Agent)\s+/i, "");
const isActive = (activity: AgentWorkspaceActivity | undefined) =>
  !!activity && activity.state !== "done" && activity.state !== "error";

function Desk({ agent, activity, ready, onOpen }: {
  agent: AgentOverview;
  activity?: AgentWorkspaceActivity;
  ready: boolean;
  onOpen: (button: HTMLButtonElement) => void;
}) {
  const state = activity?.state ?? (ready ? "idle" : "unknown");
  const { label, row } = STATES[state];
  const art = getArt(agent);

  return (
    <button
      type="button"
      className={styles.desk}
      data-desk=""
      data-state={state}
      aria-label={`${agent.title}, ${label}. Xem lịch sử hoạt động`}
      onClick={(event) => onOpen(event.currentTarget)}
    >
      <span className={styles.artwork} aria-hidden="true">
        {/* Native lazy loading preserves the original low-resolution/WebP sprite pixels. */}
        {/* eslint-disable @next/next/no-img-element */}
        <img className={styles.deskImage} src={`${ART}/${art}-desk.webp`} width={124} height={92} alt="" loading="lazy" decoding="async" />
        <span className={styles.spriteWindow} style={{ "--sprite-row": row } as CSSProperties}>
          <img
            key={activity?.runId ?? agent.name}
            className={styles.sprite}
            src={`${ART}/${art}-sprite.webp`}
            width={192}
            height={240}
            alt=""
            loading="lazy"
            decoding="async"
          />
        </span>
        {/* eslint-enable @next/next/no-img-element */}
        {state === "done" && <CheckIcon className={styles.dataIcon} size={16} weight="bold" />}
        {state === "error" && <WarningCircleIcon className={styles.dataIcon} size={18} weight="fill" />}
      </span>
      <span className={styles.deskLabel}>
        <span className={styles.name}>{shortTitle(agent)}</span>
        <span className={styles.deskState}><i aria-hidden="true" />{label}</span>
      </span>
    </button>
  );
}

export default function AgentWorkspace({ agents, onReloadAgents }: {
  agents: AgentOverview[] | null;
  onReloadAgents: () => Promise<void>;
}) {
  const scene = useRef<HTMLDivElement>(null);
  const drawerTrigger = useRef<HTMLButtonElement>(null);
  const [pageVisible, setPageVisible] = useState(() => !document.hidden);
  const [sceneVisible, setSceneVisible] = useState(false);
  const [activity, setActivity] = useState<AgentWorkspaceActivity[] | null>(null);
  const [activityError, setActivityError] = useState(false);
  const [reload, setReload] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const selectedAgent = agents?.find((agent) => agent.name === selected);
  const awake = pageVisible && (sceneVisible || !!selectedAgent);

  useEffect(() => {
    const updateVisibility = () => setPageVisible(!document.hidden);
    document.addEventListener("visibilitychange", updateVisibility);
    return () => document.removeEventListener("visibilitychange", updateVisibility);
  }, []);

  useEffect(() => {
    const element = scene.current;
    if (!element) return;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.target === element) setSceneVisible(entry.isIntersecting);
        else (entry.target as HTMLElement).dataset.visible = String(entry.isIntersecting);
      }
    });
    observer.observe(element);
    element.querySelectorAll("[data-desk]").forEach((desk) => observer.observe(desk));
    return () => observer.disconnect();
  }, [agents]);

  useEffect(() => {
    if (!awake || !agents?.length) return;
    const controller = new AbortController();
    let timer: number;

    const refresh = async () => {
      try {
        const result = await getJson<AgentWorkspaceActivity[]>(`${API}?view=activity`, { signal: controller.signal });
        if (!controller.signal.aborted) {
          setActivity(result);
          setActivityError(false);
        }
      } catch {
        if (!controller.signal.aborted) setActivityError(true);
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(refresh, 4_000);
      }
    };
    void refresh();

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [awake, agents?.length, reload]);

  const byAgent = new Map(activity?.map((item) => [item.agent, item]));
  const activeCount = agents?.filter((agent) => isActive(byAgent.get(agent.name))).length ?? 0;

  return (
    <section className={styles.workspace} aria-labelledby="agent-workspace-title">
      <header className={styles.header}>
        <div>
          <h2 id="agent-workspace-title">Agent Workspace</h2>
          <p>Chọn một agent để xem lịch sử hoạt động.</p>
        </div>
        <div className={styles.headerActions}>
          {agents && activity && <span className={styles.activityCount}><i aria-hidden="true" data-active={activeCount > 0} />{activeCount}/{agents.length} đang hoạt động</span>}
          <button
            type="button"
            className={styles.iconButton}
            aria-label="Làm mới Workspace"
            title="Làm mới Workspace"
            onClick={() => { setReload((value) => value + 1); void onReloadAgents(); }}
          >
            <ArrowsClockwiseIcon size={17} weight="bold" />
          </button>
        </div>
      </header>
      {activityError && <p className={styles.activityError} role="status">Chưa cập nhật được trạng thái. Workspace sẽ tự thử lại.</p>}
      <div ref={scene} className={styles.scene} data-awake={pageVisible && sceneVisible && !selectedAgent}>
        <div className={styles.windows} aria-hidden="true" />
        {!agents ? (
          <p className={styles.empty} role="status">Đang tải danh sách agent…</p>
        ) : !agents.length ? (
          <p className={styles.empty}>Hệ thống chưa có agent.</p>
        ) : (
          <div className={styles.floor}>
            {agents.map((agent) => (
              <Desk
                key={agent.name}
                agent={agent}
                activity={byAgent.get(agent.name)}
                ready={activity !== null}
                onOpen={(button) => {
                  drawerTrigger.current = button;
                  setSelected(agent.name);
                }}
              />
            ))}
          </div>
        )}
      </div>
      {selectedAgent && (
        <AgentWorkspaceDrawer
          key={selectedAgent.name}
          agent={selectedAgent}
          activity={byAgent.get(selectedAgent.name)}
          onClose={() => {
            setSelected(null);
            drawerTrigger.current?.focus({ preventScroll: true });
          }}
        />
      )}
    </section>
  );
}

type RunPage = { items: AgentRunListItem[]; nextBefore: string | null };

function AgentWorkspaceDrawer({ agent, activity, onClose }: {
  agent: AgentOverview;
  activity?: AgentWorkspaceActivity;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const loadMoreRequest = useRef<AbortController | null>(null);
  const [history, setHistory] = useState<RunPage | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [runId, setRunId] = useState<string | null>(null);
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const activityId = activity?.runId;
  const active = isActive(activity);
  const listUrl = `${API}?view=runs&limit=12&agent=${encodeURIComponent(agent.name)}`;

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => {
      element?.close();
      loadMoreRequest.current?.abort();
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    getJson<RunPage>(listUrl, { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return;
        setHistory((current) => {
          if (!current || current.items.length <= 12 || !result.items.length) return result;
          const ids = new Set(result.items.map((item) => item.id));
          return { items: [...result.items, ...current.items.filter((item) => !ids.has(item.id))], nextBefore: current.nextBefore };
        });
        setHistoryError(null);
      })
      .catch((error: Error) => { if (!controller.signal.aborted) setHistoryError(error.message); });
    return () => controller.abort();
  }, [listUrl, activityId, active]);

  useEffect(() => {
    if (!runId) return;
    const controller = new AbortController();
    getJson<RunDetail>(`${API}?view=run&id=${encodeURIComponent(runId)}`, { signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) {
          setDetail(result);
          setDetailError(null);
        }
      })
      .catch((error: Error) => { if (!controller.signal.aborted) setDetailError(error.message); });
    return () => controller.abort();
  }, [runId, activityId, active]);

  const openRun = (id: string | null) => {
    setDetail(null);
    setDetailError(null);
    setRunId(id);
    body.current?.scrollTo(0, 0);
  };

  const close = () => {
    dialog.current?.close();
    onClose();
  };

  const loadMore = async () => {
    if (!history?.nextBefore || loadMoreRequest.current) return;
    const controller = new AbortController();
    loadMoreRequest.current = controller;
    setLoadingMore(true);
    try {
      const page = await getJson<RunPage>(`${listUrl}&before=${encodeURIComponent(history.nextBefore)}`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setHistory((current) => {
        const ids = new Set(current?.items.map((item) => item.id));
        return { items: [...(current?.items ?? []), ...page.items.filter((item) => !ids.has(item.id))], nextBefore: page.nextBefore };
      });
      setHistoryError(null);
    } catch (error) {
      if (!controller.signal.aborted) setHistoryError(error instanceof Error ? error.message : "Không tải được lịch sử.");
    } finally {
      loadMoreRequest.current = null;
      if (!controller.signal.aborted) setLoadingMore(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      className={styles.drawer}
      aria-labelledby="agent-workspace-drawer-title"
      onCancel={(event) => { event.preventDefault(); close(); }}
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}
    >
      <div className={styles.drawerInner}>
        <header className={styles.drawerHeader}>
          <div>
            <h2 id="agent-workspace-drawer-title">{agent.title}</h2>
            <p>{agent.group} · <span className="break-all font-mono">{agent.model.main}</span></p>
          </div>
          <button type="button" className={styles.iconButton} aria-label="Đóng lịch sử agent" onClick={close}><XIcon size={18} /></button>
        </header>
        <div ref={body} className={styles.drawerBody}>
          {runId ? (
            <>
              <button type="button" className={styles.back} onClick={() => openRun(null)}><ArrowLeftIcon size={15} /> Lịch sử hoạt động</button>
              {detailError && <p className={styles.drawerError} role="alert">{detailError}</p>}
              {detail ? (
                <div className="space-y-5">
                  <AgentRunMetadata run={detail} />
                  <AgentRunDetails run={detail} />
                </div>
              ) : !detailError && <p role="status">Đang tải lượt chạy…</p>}
            </>
          ) : (
            <>
              <h3 className={styles.historyTitle}><ClockCounterClockwiseIcon size={17} /> Lịch sử hoạt động</h3>
              {historyError && <p className={styles.drawerError} role="alert">{historyError}</p>}
              {!history && !historyError && <p role="status">Đang tải lịch sử…</p>}
              {history?.items.length === 0 && <p>Agent này chưa có lượt chạy.</p>}
              {history && history.items.length > 0 && (
                <ul className={styles.history}>
                  {history.items.map((item) => (
                    <li key={item.id}>
                      <button type="button" className={styles.historyEntry} onClick={() => openRun(item.id)}>
                        <span className={styles.historyCopy}>
                          <span className={styles.historyMeta}>{when(item.createdAt)} <ChannelBadge channel={item.channel} /> <StatusBadge status={item.status} /></span>
                          <span className={styles.question}>{item.question}</span>
                          <span className={styles.historyMeta}>{item.user} · {seconds(item.latencyMs)}{item.tokens != null ? ` · ${num(item.tokens)} token` : ""}</span>
                        </span>
                        <CaretRightIcon size={16} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {history?.nextBefore && <button type="button" className={styles.more} disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? "Đang tải…" : "Xem thêm"}</button>}
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}
