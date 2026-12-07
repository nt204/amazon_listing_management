"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  ArrowLeftIcon,
  ArrowsClockwiseIcon,
  CaretRightIcon,
  ClockCounterClockwiseIcon,
  XIcon,
} from "@phosphor-icons/react";
import type { AgentOverview, AgentRunListItem, AgentWorkspaceActivity } from "@/lib/agents/admin";
import { AgentRunDetails, AgentRunMetadata, API, ChannelBadge, getJson, num, seconds, StatusBadge, when, type RunDetail } from "./agent-run-details";
import styles from "./agent-workspace.module.css";

const ART = "/agent-workspace";

// Logical isometric diorama dimensions (must match scripts/generate-agent-workspace-art.mts)
const STAGE_W = 616;
const STAGE_H = 388;
const ROOM_OX = 308;
const ROOM_OY = 94;
const DESK_W = 96;

type WorkspaceState = "unknown" | "idle" | "waiting" | "processing" | "typing" | "done" | "error";
type IdleRow = 0 | 1 | 2 | 3;

interface StationBlueprint {
  art: string;
  deskCol: number;
  facing: "se" | "sw";
  gx: number;
  gy: number;
  zone: string;
  shortLabel?: string;
  labelDx?: number;
  labelDy?: number;
}

const STATE_META: Record<WorkspaceState, { label: string; row: number | null; active: boolean }> = {
  unknown: { label: "Đang lấy trạng thái", row: 0, active: false },
  idle: { label: "Đang nghỉ", row: null, active: false },
  waiting: { label: "Đang trao đổi model", row: 6, active: true },
  processing: { label: "Đang xử lý dữ liệu", row: 5, active: true },
  typing: { label: "Đang gõ trả lời", row: 4, active: true },
  done: { label: "Vừa hoàn thành", row: 7, active: false },
  error: { label: "Lượt vừa lỗi", row: 8, active: false },
};

const IDLE_EMOTES: ReadonlyArray<{ row: 1 | 2 | 3; durationMs: number; label: string }> = [
  { row: 1, durationMs: 2250, label: "Đang nhâm nhi cà phê" },
  { row: 2, durationMs: 1950, label: "Đang xoay ghế thư giãn" },
  { row: 3, durationMs: 2300, label: "Đang vươn vai" },
];

// Spatial floorplan clustered naturally by business domain (Finance, PPC Growth, Creative & Listing)
const STATION_BY_AGENT: Readonly<Record<string, StationBlueprint>> = {
  // Cluster 1: Phân tích & Tài chính (Sage rug, prominent central-north leader zone)
  "business-analyst": { art: "analyst", deskCol: 1, facing: "se", gx: 24, gy: 28, zone: "Phân tích & Tài chính", shortLabel: "Phân tích KD", labelDx: 10, labelDy: 29 },
  "accounting-reconciliation": { art: "ledger", deskCol: 0, facing: "se", gx: 20, gy: 62, zone: "Phân tích & Tài chính", shortLabel: "Đối soát KT", labelDx: -10, labelDy: 26 },
  // Agent Hướng dẫn: 1 agent cho mọi màn (PPC, Mockup, Listing, Dashboard kế toán)
  guide: { art: "general", deskCol: 10, facing: "sw", gx: 82, gy: 44, zone: "Hướng dẫn & Vận hành", shortLabel: "Hướng dẫn", labelDx: -4, labelDy: 24 },
};

const FALLBACK_SLOTS: ReadonlyArray<{ gx: number; gy: number; facing: "se" | "sw" }> = [
  { gx: 82, gy: 74, facing: "se" },
  { gx: 52, gy: 82, facing: "se" },
];

const ZONE_WHISPERS: ReadonlyArray<{ id: string; label: string; left: string; top: string; tone: "sage" | "blue" | "peach" | "cream" }> = [
  { id: "finance", label: "Phân tích & Kế toán", left: "24.5%", top: "49%", tone: "sage" },
  { id: "ppc", label: "PPC Growth", left: "73.5%", top: "68.5%", tone: "blue" },
  { id: "creative", label: "Creative & Listing", left: "22.5%", top: "74%", tone: "peach" },
  { id: "lounge", label: "Lounge", left: "58.5%", top: "86.5%", tone: "cream" },
];

// Ambient coffee steam wisps (espresso bar & lounge coffee table)
const STEAM_SPOTS: ReadonlyArray<{ id: string; left: string; top: string; delay: string }> = [
  { id: "espresso", left: "13.3%", top: "45.6%", delay: "0ms" },
  { id: "lounge-mug", left: "47.2%", top: "70.4%", delay: "-1150ms" },
];

function isoToScreen(gx: number, gy: number): [number, number] {
  return [ROOM_OX + (gx - gy) * 2, ROOM_OY + (gx + gy)];
}

function resolveBlueprint(agent: AgentOverview, fallbackIndex: number): StationBlueprint {
  const known = STATION_BY_AGENT[agent.name];
  if (known) return known;
  const slot = FALLBACK_SLOTS[fallbackIndex % FALLBACK_SLOTS.length];
  return {
    art: "general",
    deskCol: 10,
    facing: slot.facing,
    gx: slot.gx,
    gy: slot.gy,
    zone: agent.group,
  };
}

const shortTitle = (agent: AgentOverview, blueprint: StationBlueprint) =>
  blueprint.shortLabel ?? agent.title.replace(/^(?:Trợ lý hướng dẫn|Agent|AI)\s+/i, "");

const isActive = (activity: AgentWorkspaceActivity | undefined) =>
  !!activity && activity.state !== "done" && activity.state !== "error";

interface IdleEmoteState {
  row: IdleRow;
  nonce: number;
  label?: string;
}

function IsometricStation({
  agent,
  blueprint,
  activity,
  idleEmote,
  ready,
  staggerIndex,
  onOpen,
}: {
  agent: AgentOverview;
  blueprint: StationBlueprint;
  activity?: AgentWorkspaceActivity;
  idleEmote?: IdleEmoteState;
  ready: boolean;
  staggerIndex: number;
  onOpen: (button: HTMLButtonElement) => void;
}) {
  const state: WorkspaceState = activity?.state ?? (ready ? "idle" : "unknown");
  const meta = STATE_META[state];
  const isEmoting = state === "idle" && idleEmote && idleEmote.row !== 0;
  const spriteRow = meta.row ?? (idleEmote?.row ?? 0);
  const statusCopy = isEmoting && idleEmote.label ? idleEmote.label : meta.label;
  const [sx, sy] = isoToScreen(blueprint.gx, blueprint.gy);

  const stationStyle = {
    left: `${((sx - DESK_W / 2) / STAGE_W) * 100}%`,
    top: `${((sy - 46) / STAGE_H) * 100}%`,
    zIndex: Math.round(sy),
    "--desk-col": blueprint.deskCol,
    "--desk-active": meta.active ? 1 : 0,
    "--sprite-row": spriteRow,
    "--stagger": `${-380 * (staggerIndex % 5)}ms`,
  } as CSSProperties;

  const animMode =
    state === "unknown"
      ? "still"
      : state === "done"
        ? "once-done"
        : state === "error"
          ? "slow-loop"
          : meta.active
            ? state
            : isEmoting
              ? "emote"
              : "blink";

  const spriteKey =
    state === "done"
      ? `done-${activity?.runId ?? agent.name}`
      : isEmoting
        ? `emote-${idleEmote.nonce}`
        : `base-${agent.name}`;

  return (
    <button
      type="button"
      className={styles.station}
      style={stationStyle}
      data-station=""
      data-state={state}
      data-anim={animMode}
      data-facing={blueprint.facing}
      aria-label={`${agent.title} (${blueprint.zone}), ${statusCopy}. Nhấp để xem thông tin và lịch sử hoạt động`}
      onClick={(event) => onOpen(event.currentTarget)}
    >
      <span className={styles.hoverFloorGlow} aria-hidden="true" />
      <span className={styles.spriteGroup} aria-hidden="true">
        <span className={styles.charWindow}>
          {/* Native lazy loading preserves crisp lossless WebP pixel art sprites */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            key={spriteKey}
            className={styles.charSheet}
            src={`${ART}/char-${blueprint.art}.webp`}
            width={396}
            height={594}
            alt=""
            loading="lazy"
            decoding="async"
          />
        </span>
        <span className={styles.deskWindow}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            className={styles.deskSheet}
            src={`${ART}/desks-sheet.webp`}
            width={1056}
            height={160}
            alt=""
            loading="lazy"
            decoding="async"
          />
        </span>
      </span>

      <span className={styles.tooltip} aria-hidden="true">
        <span className={styles.tooltipZone}>{blueprint.zone}</span>
        <span className={styles.tooltipTitle}>{agent.title}</span>
        <span className={styles.tooltipStatus}>
          <i />
          {statusCopy}
        </span>
      </span>
    </button>
  );
}

export default function AgentWorkspace({
  agents,
  onReloadAgents,
}: {
  agents: AgentOverview[] | null;
  onReloadAgents: () => Promise<void>;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const drawerTrigger = useRef<HTMLButtonElement>(null);
  const [pageVisible, setPageVisible] = useState(() => (typeof document === "undefined" ? true : !document.hidden));
  const [sceneVisible, setSceneVisible] = useState(true);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [activity, setActivity] = useState<AgentWorkspaceActivity[] | null>(null);
  const [activityError, setActivityError] = useState(false);
  const [reload, setReload] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [idleEmotes, setIdleEmotes] = useState<Record<string, IdleEmoteState>>({});

  const selectedAgent = agents?.find((agent) => agent.name === selected);
  const awake = pageVisible && (sceneVisible || !!selectedAgent);
  const animateScene = pageVisible && sceneVisible && !selectedAgent && !reducedMotion;

  useEffect(() => {
    const updateVisibility = () => setPageVisible(!document.hidden);
    document.addEventListener("visibilitychange", updateVisibility);
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const updateMotion = () => setReducedMotion(mq.matches);
    updateMotion();
    mq.addEventListener("change", updateMotion);
    return () => {
      document.removeEventListener("visibilitychange", updateVisibility);
      mq.removeEventListener("change", updateMotion);
    };
  }, []);

  useEffect(() => {
    const element = stageRef.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.target === element) setSceneVisible(entry.isIntersecting);
        }
      },
      { threshold: 0.05 },
    );
    observer.observe(element);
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

  const byAgent = useMemo(() => new Map(activity?.map((item) => [item.agent, item])), [activity]);
  const byAgentRef = useRef(byAgent);
  useEffect(() => {
    byAgentRef.current = byAgent;
  }, [byAgent]);

  // Randomized organic idle scheduler: triggers coffee sip, chair swivel, and stretching independently across idle agents
  useEffect(() => {
    if (!animateScene || !agents?.length) return;
    const agentNames = agents.map((a) => a.name);
    const activeTimers = new Set<number>();
    let nonce = 1;
    let cancelled = false;

    const triggerRandomIdle = () => {
      if (cancelled) return;
      const idleCandidates = agentNames.filter((name) => {
        const current = byAgentRef.current.get(name);
        return !current;
      });

      if (idleCandidates.length > 0) {
        const pickCount = idleCandidates.length >= 6 && Math.random() < 0.4 ? 2 : 1;
        const picked: string[] = [];
        const pool = [...idleCandidates];
        for (let i = 0; i < pickCount && pool.length > 0; i++) {
          const idx = Math.floor(Math.random() * pool.length);
          picked.push(pool.splice(idx, 1)[0]);
        }

        for (const name of picked) {
          const emote = IDLE_EMOTES[Math.floor(Math.random() * IDLE_EMOTES.length)];
          const token = ++nonce;
          setIdleEmotes((prev) => ({
            ...prev,
            [name]: { row: emote.row, nonce: token, label: emote.label },
          }));
          const resetTimer = window.setTimeout(() => {
            activeTimers.delete(resetTimer);
            setIdleEmotes((prev) => {
              if (prev[name]?.nonce !== token) return prev;
              const next = { ...prev };
              delete next[name];
              return next;
            });
          }, emote.durationMs + 120);
          activeTimers.add(resetTimer);
        }
      }

      const nextDelay = 2400 + Math.floor(Math.random() * 2400);
      const nextTimer = window.setTimeout(() => {
        activeTimers.delete(nextTimer);
        triggerRandomIdle();
      }, nextDelay);
      activeTimers.add(nextTimer);
    };

    const initialTimer = window.setTimeout(() => {
      activeTimers.delete(initialTimer);
      triggerRandomIdle();
    }, 1100);
    activeTimers.add(initialTimer);

    return () => {
      cancelled = true;
      for (const timer of activeTimers) window.clearTimeout(timer);
      activeTimers.clear();
    };
  }, [animateScene, agents]);

  const placedAgents = useMemo(() => {
    if (!agents) return [];
    let fallbackIdx = 0;
    return agents
      .map((agent, idx) => {
        const isKnown = Boolean(STATION_BY_AGENT[agent.name]);
        const blueprint = resolveBlueprint(agent, isKnown ? 0 : fallbackIdx++);
        const [, sy] = isoToScreen(blueprint.gx, blueprint.gy);
        return { agent, blueprint, sy, idx };
      })
      .sort((a, b) => a.sy - b.sy);
  }, [agents]);

  const activeCount = agents?.filter((agent) => isActive(byAgent.get(agent.name))).length ?? 0;

  return (
    <section className={styles.workspace} aria-labelledby="agent-workspace-title">
      <header className={styles.header}>
        <div>
          <h2 id="agent-workspace-title">Agent Workspace</h2>
          <p>Không gian làm việc của đội ngũ AI Agent. Nhấp vào nhân vật để xem thông tin và lịch sử hoạt động.</p>
        </div>
        <div className={styles.headerActions}>
          {agents && activity && (
            <span className={styles.activityCount} data-active={activeCount > 0}>
              <i aria-hidden="true" />
              {activeCount}/{agents.length} đang hoạt động
            </span>
          )}
          <button
            type="button"
            className={styles.iconButton}
            aria-label="Làm mới Workspace"
            title="Làm mới Workspace"
            onClick={() => {
              setReload((value) => value + 1);
              void onReloadAgents();
            }}
          >
            <ArrowsClockwiseIcon size={17} weight="bold" />
          </button>
        </div>
      </header>

      {activityError && (
        <p className={styles.activityError} role="status">
          Chưa cập nhật được trạng thái. Workspace sẽ tự thử lại.
        </p>
      )}

      <div ref={stageRef} className={styles.stageViewport} data-awake={animateScene}>
        {!agents ? (
          <div className={styles.emptyState} role="status">
            <div className={styles.skeletonRoom} aria-hidden="true" />
            <p>Đang chuẩn bị không gian làm việc…</p>
          </div>
        ) : !agents.length ? (
          <p className={styles.empty}>Hệ thống chưa có agent.</p>
        ) : (
          <div className={styles.stageScroll}>
            <div className={styles.stage}>
              {/* Unified Cozy Isometric Pixel Art Office Room */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                className={styles.roomBackdrop}
                src={`${ART}/office-room.webp`}
                width={STAGE_W}
                height={STAGE_H}
                alt="Sơ đồ văn phòng isometric của các AI Agent"
                decoding="async"
              />

              {/* Subtle ambient coffee steam sprite strips */}
              {STEAM_SPOTS.map((spot) => (
                <span
                  key={spot.id}
                  className={styles.steamSpot}
                  style={{ left: spot.left, top: spot.top, "--steam-delay": spot.delay } as CSSProperties}
                  aria-hidden="true"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    className={styles.steamSheet}
                    src={`${ART}/ambient-sheet.webp`}
                    width={144}
                    height={24}
                    alt=""
                    loading="lazy"
                    decoding="async"
                  />
                </span>
              ))}

              {/* Subtle architectural zone whispers */}
              {ZONE_WHISPERS.map((zone) => (
                <span
                  key={zone.id}
                  className={styles.zoneTag}
                  data-tone={zone.tone}
                  style={{ left: zone.left, top: zone.top }}
                  aria-hidden="true"
                >
                  {zone.label}
                </span>
              ))}

              {/* Depth-sorted interactive isometric workstations */}
              {placedAgents.map(({ agent, blueprint, idx }) => (
                <IsometricStation
                  key={agent.name}
                  agent={agent}
                  blueprint={blueprint}
                  activity={byAgent.get(agent.name)}
                  idleEmote={idleEmotes[agent.name]}
                  ready={activity !== null}
                  staggerIndex={idx}
                  onOpen={(button) => {
                    drawerTrigger.current = button;
                    setSelected(agent.name);
                  }}
                />
              ))}

              {/* Unobstructed foreground nameplate layer (never clipped behind neighboring desks) */}
              {placedAgents.map(({ agent, blueprint }) => {
                const state: WorkspaceState = byAgent.get(agent.name)?.state ?? (activity !== null ? "idle" : "unknown");
                const [sx, sy] = isoToScreen(blueprint.gx, blueprint.gy);
                const lx = sx + (blueprint.labelDx ?? 0);
                const ly = sy + (blueprint.labelDy ?? 23);
                return (
                  <span
                    key={`label-${agent.name}`}
                    className={styles.nameplate}
                    data-state={state}
                    style={{ left: `${(lx / STAGE_W) * 100}%`, top: `${(ly / STAGE_H) * 100}%` }}
                    aria-hidden="true"
                  >
                    <i className={styles.statusDot} />
                    <span className={styles.nameplateText}>{shortTitle(agent, blueprint)}</span>
                  </span>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {selectedAgent && (
        <AgentWorkspaceDrawer
          key={selectedAgent.name}
          agent={selectedAgent}
          art={STATION_BY_AGENT[selectedAgent.name]?.art ?? "general"}
          zone={STATION_BY_AGENT[selectedAgent.name]?.zone ?? selectedAgent.group}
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

function AgentWorkspaceDrawer({
  agent,
  art,
  zone,
  activity,
  onClose,
}: {
  agent: AgentOverview;
  art: string;
  zone: string;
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
          return {
            items: [...result.items, ...current.items.filter((item) => !ids.has(item.id))],
            nextBefore: current.nextBefore,
          };
        });
        setHistoryError(null);
      })
      .catch((error: Error) => {
        if (!controller.signal.aborted) setHistoryError(error.message);
      });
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
      .catch((error: Error) => {
        if (!controller.signal.aborted) setDetailError(error.message);
      });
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
      const page = await getJson<RunPage>(`${listUrl}&before=${encodeURIComponent(history.nextBefore)}`, {
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setHistory((current) => {
        const ids = new Set(current?.items.map((item) => item.id));
        return {
          items: [...(current?.items ?? []), ...page.items.filter((item) => !ids.has(item.id))],
          nextBefore: page.nextBefore,
        };
      });
      setHistoryError(null);
    } catch (error) {
      if (!controller.signal.aborted) {
        setHistoryError(error instanceof Error ? error.message : "Không tải được lịch sử.");
      }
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
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div className={styles.drawerInner}>
        <header className={styles.drawerHeader}>
          <div className={styles.drawerIdentity}>
            <span className={styles.drawerAvatar} aria-hidden="true">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`${ART}/portrait-${art}.webp`} width={64} height={64} alt="" decoding="async" />
            </span>
            <div className="min-w-0">
              <div className={styles.drawerTitleRow}>
                <h2 id="agent-workspace-drawer-title">{agent.title}</h2>
                <span className={styles.drawerStateBadge} data-state={activity?.state ?? "idle"}>
                  <i aria-hidden="true" />
                  {STATE_META[activity?.state ?? "idle"].label}
                </span>
              </div>
              <p>
                {zone} · {agent.group} · <span className="break-all font-mono">{agent.model.main}</span>
              </p>
            </div>
          </div>
          <button type="button" className={styles.iconButton} aria-label="Đóng lịch sử agent" onClick={close}>
            <XIcon size={18} />
          </button>
        </header>
        <div ref={body} className={styles.drawerBody}>
          {!runId && (
            <dl className={styles.drawerStats}>
              <div>
                <dt>Model</dt>
                <dd className="font-mono break-all">{agent.model.main}</dd>
              </div>
              <div>
                <dt>Tool gần nhất</dt>
                <dd className="font-mono break-all">
                  {history?.items[0]?.tools.length
                    ? history.items[0].tools.join(", ")
                    : agent.tools.length
                      ? agent.tools.map((t) => t.name).slice(0, 2).join(", ")
                      : "Không dùng tool"}
                </dd>
              </div>
              <div>
                <dt>7 ngày qua</dt>
                <dd>
                  {num(agent.stats.runs)} lượt
                  {agent.stats.errors > 0 ? <span className={styles.statError}> · {num(agent.stats.errors)} lỗi</span> : " · 0 lỗi"}
                </dd>
              </div>
              <div>
                <dt>Hiệu năng</dt>
                <dd>
                  {seconds(agent.stats.avgMs)} · {num(agent.stats.promptTokens + agent.stats.completionTokens)} token
                </dd>
              </div>
            </dl>
          )}
          {runId ? (
            <>
              <button type="button" className={styles.back} onClick={() => openRun(null)}>
                <ArrowLeftIcon size={15} /> Lịch sử hoạt động
              </button>
              {detailError && (
                <p className={styles.drawerError} role="alert">
                  {detailError}
                </p>
              )}
              {detail ? (
                <div className="space-y-5">
                  <AgentRunMetadata run={detail} />
                  <AgentRunDetails run={detail} />
                </div>
              ) : (
                !detailError && <p role="status">Đang tải lượt chạy…</p>
              )}
            </>
          ) : (
            <>
              <h3 className={styles.historyTitle}>
                <ClockCounterClockwiseIcon size={17} /> Lịch sử hoạt động
              </h3>
              {historyError && (
                <p className={styles.drawerError} role="alert">
                  {historyError}
                </p>
              )}
              {!history && !historyError && <p role="status">Đang tải lịch sử…</p>}
              {history?.items.length === 0 && <p>Agent này chưa có lượt chạy.</p>}
              {history && history.items.length > 0 && (
                <ul className={styles.history}>
                  {history.items.map((item) => (
                    <li key={item.id}>
                      <button type="button" className={styles.historyEntry} onClick={() => openRun(item.id)}>
                        <span className={styles.historyCopy}>
                          <span className={styles.historyMeta}>
                            {when(item.createdAt)} <ChannelBadge channel={item.channel} /> <StatusBadge status={item.status} />
                          </span>
                          <span className={styles.question}>{item.question}</span>
                          <span className={styles.historyMeta}>
                            {item.user} · {seconds(item.latencyMs)}
                            {item.tokens != null ? ` · ${num(item.tokens)} token` : ""}
                          </span>
                        </span>
                        <CaretRightIcon size={16} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {history?.nextBefore && (
                <button type="button" className={styles.more} disabled={loadingMore} onClick={() => void loadMore()}>
                  {loadingMore ? "Đang tải…" : "Xem thêm"}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}
