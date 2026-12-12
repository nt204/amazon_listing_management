"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Warning as AlertTriangle,
  Calendar,
  CheckCircle as CheckCircle2,
  Compass,
  Flask as FlaskConical,
  Gear as SettingsIcon,
  Question as HelpCircle,
  Image as ImageIcon,
  Stack as Layers,
  CircleNotch as Loader2,
  Palette,
  ArrowsClockwise as RefreshCw,
  MagnifyingGlass as Search,
  PaperPlaneTilt as Send,
  ShieldWarning as ShieldAlert,
  Sparkle as Sparkles,
  TrendUp as TrendingUp,
  X,
  XCircle,
} from "@phosphor-icons/react";
import type {
  RndAgentMemoryItem,
  RndBacktestReport,
  RndCheckState,
  RndDecisionStatus,
  RndDiscoveryRunReport,
  RndEventCalendarEntry,
  RndExperiment,
  RndExperimentOutcomeStatus,
  RndLearningStats,
  RndMarketEvidenceBlock,
  RndMission,
  RndOpportunity,
  RndPortfolioWeights,
  RndResearchJob,
  RndToolDescriptor,
} from "@/lib/rnd/types";

type UserSection = "overview" | "concepts" | "new_products" | "seasonal" | "experiments";
type SettingsTab = "config" | "sessions" | "queue" | "backtest";
type WorkspaceTab = "idea" | "evidence" | "finance" | "design" | "validation";

const DECISION_META: Record<RndDecisionStatus, { label: string; cls: string }> = {
  ready: { label: "Sẵn sàng làm mẫu", cls: "bg-emerald-50 text-emerald-800 border-emerald-300" },
  need_research: { label: "Cần kiểm chứng", cls: "bg-amber-50 text-amber-800 border-amber-300" },
  research_approved: { label: "Đang nghiên cứu phôi", cls: "bg-indigo-50 text-indigo-800 border-indigo-300" },
  upcoming: { label: "Sắp tới", cls: "bg-sky-50 text-sky-800 border-sky-300" },
  watchlist: { label: "Theo dõi", cls: "bg-slate-100 text-slate-800 border-slate-300" },
  blocked: { label: "Tạm khóa", cls: "bg-rose-50 text-rose-800 border-rose-300" },
  approved: { label: "Đã duyệt", cls: "bg-indigo-50 text-indigo-800 border-indigo-300" },
  rejected: { label: "Đã bỏ qua", cls: "bg-slate-100 text-slate-600 border-slate-300" },
};

const TYPE_LABELS: Record<string, string> = {
  evergreen: "Evergreen",
  upcoming_event: "Sự kiện",
  revival: "Làm mới mẫu cũ",
  cross_niche: "Cross-Niche",
  cross_product: "Cross-Product",
  emerging_trend: "Xu hướng mới",
};

const CHECK_STATE_BADGE: Record<RndCheckState, { label: string; cls: string }> = {
  pass: { label: "PASS", cls: "bg-emerald-50 text-emerald-800 border-emerald-300" },
  fail: { label: "FAIL", cls: "bg-rose-50 text-rose-800 border-rose-300" },
  blocked: { label: "BLOCKED", cls: "bg-rose-50 text-rose-800 border-rose-300" },
  unknown: { label: "UNKNOWN", cls: "bg-amber-50 text-amber-800 border-amber-300" },
  not_applicable: { label: "N/A", cls: "bg-slate-100 text-slate-700 border-slate-300" },
};

function fmtMoney(v: number | null | undefined): string {
  if (v == null || Number.isNaN(v)) return "—";
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtInt(v: number | null | undefined): string {
  if (v == null || Number.isNaN(v)) return "—";
  return Math.round(v).toLocaleString("en-US");
}

function ConceptVisualBox({
  concept,
  size = "sm",
  generating,
  onGenerate,
}: {
  concept: RndOpportunity;
  size?: "sm" | "lg";
  generating?: boolean;
  onGenerate?: () => void;
}) {
  const dim = size === "lg" ? "w-full sm:w-80 h-80" : "w-36 h-36 sm:w-40 sm:h-40";
  if (concept.conceptImageUrl) {
    return (
      <div className={`${dim} rounded-2xl overflow-hidden border border-slate-200 bg-slate-50 shrink-0 relative`}>
        <img src={concept.conceptImageUrl} alt={concept.title} className="w-full h-full object-cover" />
      </div>
    );
  }

  return (
    <div
      className={`${dim} rounded-2xl border border-dashed border-slate-300 bg-slate-50 text-slate-500 p-3 flex flex-col items-center justify-center text-center shrink-0 gap-2`}
    >
      <ImageIcon className={size === "lg" ? "w-10 h-10 text-slate-400" : "w-8 h-8 text-slate-400"} />
      <span className="text-xs font-medium text-slate-500">Chưa có ảnh</span>
      {onGenerate && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onGenerate();
          }}
          disabled={generating}
          className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5 shadow-2xs disabled:opacity-50"
        >
          {generating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5 text-indigo-600" />}
          {size === "lg" ? "Tạo ảnh Concept" : "Tạo ảnh"}
        </button>
      )}
    </div>
  );
}

function MarketBlockView({
  title,
  block,
  isIndirect,
}: {
  title: string;
  block: RndMarketEvidenceBlock | null;
  isIndirect?: boolean;
}) {
  if (!block) {
    return (
      <div className="rounded-2xl border border-dashed border-amber-300 bg-amber-50/70 p-5 text-[15px] text-amber-900">
        <div className="font-bold mb-1">{title}</div>
        <div>Chưa có dữ liệu thị trường trực tiếp.</div>
      </div>
    );
  }
  return (
    <div
      className={`rounded-2xl border p-5 ${
        isIndirect ? "border-slate-200 bg-slate-50/80" : "border-emerald-200 bg-emerald-50/35"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <span className="text-base font-bold text-slate-900">{title}</span>
        <span className="text-sm text-slate-600">
          {block.source} {block.snapshotAt ? `· ${block.snapshotAt.slice(0, 10)}` : ""}
        </span>
      </div>
      {block.dedupNote && (
        <div className="text-sm bg-white border border-emerald-200 text-emerald-900 rounded-xl px-4 py-2.5 mb-3">
          {block.dedupNote}
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mb-4">
        <div className="bg-white rounded-xl border border-slate-200 p-3.5">
          <div className="text-xs text-slate-500">Tổng sales/tháng</div>
          <div className="text-xl font-bold text-slate-900 mt-0.5">{fmtInt(block.totalMonthlySales)}</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3.5">
          <div className="text-xs text-slate-500">Median/Parent</div>
          <div className="text-xl font-bold text-slate-900 mt-0.5">{fmtInt(block.medianSales)}</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3.5">
          <div className="text-xs text-slate-500">Giá trung vị</div>
          <div className="text-xl font-bold text-slate-900 mt-0.5">{fmtMoney(block.medianPrice)}</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3.5">
          <div className="text-xs text-slate-500">Parent ASIN</div>
          <div className="text-xl font-bold text-slate-900 mt-0.5">
            {block.parentAsinsCount ?? block.clusterAsinCount}
            <span className="text-xs font-normal text-slate-500 ml-1">({block.childAsinsCount ?? block.clusterAsinCount} dòng)</span>
          </div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3.5">
          <div className="text-xs text-slate-500">New Winners / NR</div>
          <div className="text-xl font-bold text-slate-900 mt-0.5">
            {block.newWinners} / {block.nrHits}
          </div>
        </div>
      </div>

      {block.refAsins.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {block.refAsins.map((a) => (
            <div key={a.asin} className="flex items-center gap-3.5 bg-white border border-slate-200 rounded-xl p-3">
              {a.imageUrl ? (
                <img src={a.imageUrl} alt={a.asin} className="w-16 h-16 rounded-lg object-cover shrink-0 bg-slate-100" />
              ) : (
                <div className="w-16 h-16 rounded-lg bg-slate-100 shrink-0 flex items-center justify-center text-xs text-slate-500">
                  ASIN
                </div>
              )}
              <div className="min-w-0 flex-1">
                <a
                  href={`https://www.amazon.com/dp/${a.asin}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-sm font-semibold text-slate-900 hover:text-indigo-700 line-clamp-2"
                >
                  {a.title}
                </a>
                <div className="text-xs text-slate-600 flex flex-wrap gap-2.5 mt-1">
                  <span className="font-mono">
                    {a.asin}
                    {a.parentAsin && a.parentAsin !== a.asin ? ` (Parent ${a.parentAsin})` : ""}
                  </span>
                  <span className="font-bold text-emerald-700">{fmtInt(a.monthlySales)}/th</span>
                  <span>{fmtMoney(a.price)}</span>
                  <span>{a.reviews != null ? `${a.reviews} rev` : "—"}</span>
                  {a.bsr != null && <span>BSR #{fmtInt(a.bsr)}</span>}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function NewProductFinancialSimulator({ initialPrice }: { initialPrice: number | null }) {
  const [price, setPrice] = useState<number>(initialPrice ?? 29.99);
  const [blankCost, setBlankCost] = useState<number>(7.5);
  const [processingCost, setProcessingCost] = useState<number>(3.0);
  const [shippingCost, setShippingCost] = useState<number>(5.0);
  const [platformPct, setPlatformPct] = useState<number>(15);
  const [tacosPct, setTacosPct] = useState<number>(20);
  const [refundPct, setRefundPct] = useState<number>(4);

  const contribution =
    price -
    blankCost -
    processingCost -
    shippingCost -
    (price * (platformPct + tacosPct + refundPct)) / 100;
  const marginPct = price > 0 ? (contribution / price) * 100 : 0;
  const breakEvenUnits = contribution > 0 ? Math.ceil(150 / contribution) : null;
  const profit100 = contribution * 100 - 150;

  return (
    <div className="rounded-2xl border border-indigo-200 bg-indigo-50/35 p-5 space-y-4">
      <div className="text-base font-bold text-slate-900">Mô phỏng tài chính phôi mới</div>
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
        {[
          { label: "Giá bán ($)", val: price, set: setPrice },
          { label: "Giá phôi ($)", val: blankCost, set: setBlankCost },
          { label: "Gia công ($)", val: processingCost, set: setProcessingCost },
          { label: "Ship/FFM ($)", val: shippingCost, set: setShippingCost },
          { label: "Phí sàn (%)", val: platformPct, set: setPlatformPct },
          { label: "TACOS (%)", val: tacosPct, set: setTacosPct },
          { label: "Refund (%)", val: refundPct, set: setRefundPct },
        ].map((f) => (
          <label key={f.label} className="block bg-white rounded-xl border border-slate-200 p-3">
            <span className="text-xs font-medium text-slate-600 block mb-1">{f.label}</span>
            <input
              type="number"
              step="0.5"
              value={f.val}
              onChange={(e) => f.set(Number(e.target.value) || 0)}
              className="w-full text-base font-bold text-slate-900 focus:outline-none"
            />
          </label>
        ))}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-sm text-slate-600">Lãi/đơn</div>
          <div className={`text-xl font-bold mt-1 ${contribution > 0 ? "text-emerald-700" : "text-rose-700"}`}>
            {fmtMoney(contribution)}
          </div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-sm text-slate-600">Biên lãi</div>
          <div className="text-xl font-bold text-slate-900 mt-1">{marginPct.toFixed(1)}%</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-sm text-slate-600">Hòa vốn ($150)</div>
          <div className="text-xl font-bold text-slate-900 mt-1">
            {breakEvenUnits != null ? `${breakEvenUnits} đơn` : "Lỗ/đơn"}
          </div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-sm text-slate-600">Lãi 100 đơn</div>
          <div className={`text-xl font-bold mt-1 ${profit100 > 0 ? "text-emerald-700" : "text-rose-700"}`}>
            {fmtMoney(profit100)}
          </div>
        </div>
      </div>
    </div>
  );
}

export function RndView() {
  const [section, setSection] = useState<UserSection>("concepts");
  const [opportunities, setOpportunities] = useState<RndOpportunity[]>([]);
  const [experiments, setExperiments] = useState<RndExperiment[]>([]);
  const [learning, setLearning] = useState<RndLearningStats | null>(null);
  const [events, setEvents] = useState<RndEventCalendarEntry[]>([]);
  const [researchJobs, setResearchJobs] = useState<RndResearchJob[]>([]);
  const [discoveryReport, setDiscoveryReport] = useState<RndDiscoveryRunReport | null>(null);
  const [tools, setTools] = useState<RndToolDescriptor[]>([]);
  const [missions, setMissions] = useState<RndMission[]>([]);
  const [agentMemory, setAgentMemory] = useState<RndAgentMemoryItem[]>([]);
  const [backtest, setBacktest] = useState<RndBacktestReport | null>(null);

  const [horizonDays, setHorizonDays] = useState<number>(120);
  const [budgetToolCalls, setBudgetToolCalls] = useState<number>(12);
  const [selectedTools, setSelectedTools] = useState<string[]>([]);
  const [portfolioWeights, setPortfolioWeights] = useState<RndPortfolioWeights>({ h1: 60, h2: 25, h3: 15 });

  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [missionPrompt, setMissionPrompt] = useState("");
  const [decisionFilter, setDecisionFilter] = useState<string>("all");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [selected, setSelected] = useState<RndOpportunity | null>(null);
  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>("idea");
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("config");
  const [showHelpModal, setShowHelpModal] = useState(false);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [generatingImgId, setGeneratingImgId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: "ok" | "err"; msg: string } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/rnd", { cache: "no-store" });
      if (!res.ok) throw new Error(await res.text());
      const data = await res.json();
      setOpportunities(data.opportunities ?? []);
      setExperiments(data.experiments ?? []);
      setLearning(data.learning ?? null);
      setEvents(data.events ?? []);
      setResearchJobs(data.researchJobs ?? []);
      setDiscoveryReport(data.discoveryReport ?? null);
      const regTools: RndToolDescriptor[] = data.tools ?? [];
      setTools(regTools);
      setSelectedTools((prev) => (prev.length ? prev : regTools.filter((t) => t.capabilityStatus === "available").map((t) => t.name)));
      setMissions(data.missions ?? []);
      setAgentMemory(data.agentMemory ?? []);
      setBacktest(data.backtest ?? null);
    } catch (e: any) {
      setToast({ type: "err", msg: e?.message ?? "Lỗi tải dữ liệu AI R&D" });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleRunAnalysis = async (mode: "autonomous" | "mission" = "autonomous") => {
    setRunning(true);
    setToast(null);
    try {
      const res = await fetch("/api/rnd", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "start-mission",
          mode,
          goalPrompt:
            mode === "mission" && missionPrompt.trim().length >= 3
              ? missionPrompt.trim()
              : "Tìm sản phẩm Evergreen, sự kiện trong 120 ngày tới và phôi mới tiềm năng",
          horizonDays,
          budgetToolCalls,
          allowedTools: selectedTools,
          portfolioWeights,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Chạy phân tích thất bại");
      setMissionPrompt("");
      await loadData();
      setToast({
        type: "ok",
        msg: data.mission?.executiveBrief ?? "Đã hoàn tất phân tích AI R&D.",
      });
    } catch (e: any) {
      setToast({ type: "err", msg: e?.message ?? "Lỗi phân tích" });
    } finally {
      setRunning(false);
    }
  };

  const handleGenerateImage = async (conceptId: string) => {
    setGeneratingImgId(conceptId);
    try {
      const res = await fetch("/api/rnd", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "generate-image", id: conceptId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Không thể tạo ảnh");
      if (data.concept) {
        setOpportunities((prev) => prev.map((c) => (c.id === conceptId ? data.concept : c)));
        if (selected?.id === conceptId) setSelected(data.concept);
      }
      setToast({ type: "ok", msg: "Đã tạo ảnh Concept." });
    } catch (e: any) {
      setToast({ type: "err", msg: e?.message ?? "Lỗi tạo ảnh" });
    } finally {
      setGeneratingImgId(null);
    }
  };

  const handleVerifyConcept = async (conceptId: string) => {
    setBusyActionId(conceptId);
    try {
      const res = await fetch("/api/rnd", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "verify-concept", conceptId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Kiểm chứng thất bại");
      await loadData();
      if (data.concept) setSelected(data.concept);
      setToast({ type: "ok", msg: data.job?.resultRefs?.note ?? "Đã kiểm chứng xong" });
    } catch (e: any) {
      setToast({ type: "err", msg: e?.message ?? "Lỗi kiểm chứng" });
    } finally {
      setBusyActionId(null);
    }
  };

  const handleRunJob = async (jobId: string) => {
    setBusyActionId(jobId);
    try {
      const res = await fetch("/api/rnd", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "run-job", jobId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Chạy job thất bại");
      await loadData();
      setToast({ type: "ok", msg: data.job?.resultRefs?.note ?? "Đã chạy job xong" });
    } catch (e: any) {
      setToast({ type: "err", msg: e?.message ?? "Lỗi chạy job" });
    } finally {
      setBusyActionId(null);
    }
  };

  const handleApprove = async (id: string, kind: "approve" | "approve-research" = "approve") => {
    setBusyActionId(id);
    try {
      const res = await fetch("/api/rnd", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: kind, id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Không thể duyệt");
      await loadData();
      setSelected(null);
      setToast({
        type: "ok",
        msg: kind === "approve-research" ? "Đã duyệt nghiên cứu phôi mới." : "Đã duyệt làm mẫu.",
      });
    } catch (e: any) {
      setToast({ type: "err", msg: e?.message ?? "Lỗi duyệt" });
    } finally {
      setBusyActionId(null);
    }
  };

  const handleReject = async (id: string) => {
    setBusyActionId(id);
    try {
      const res = await fetch("/api/rnd", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reject", id, reason: "Bỏ qua trên dashboard" }),
      });
      if (!res.ok) throw new Error(await res.text());
      await loadData();
      setSelected(null);
      setToast({ type: "ok", msg: "Đã bỏ qua cơ hội." });
    } catch (e: any) {
      setToast({ type: "err", msg: e?.message ?? "Lỗi" });
    } finally {
      setBusyActionId(null);
    }
  };

  const handleUpdateExperiment = async (
    id: string,
    patch: { outcomeStatus?: RndExperimentOutcomeStatus; actualOrders?: number; actualProfit?: number; sku?: string }
  ) => {
    setBusyActionId(id);
    try {
      const res = await fetch("/api/rnd", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update-experiment", id, ...patch }),
      });
      if (!res.ok) throw new Error(await res.text());
      await loadData();
    } catch (e: any) {
      setToast({ type: "err", msg: e?.message ?? "Lỗi cập nhật" });
    } finally {
      setBusyActionId(null);
    }
  };

  const conceptItems = useMemo(
    () => opportunities.filter((o) => o.cardKind !== "new_product"),
    [opportunities]
  );

  const newProductItems = useMemo(
    () => opportunities.filter((o) => o.cardKind === "new_product" || o.horizon === "H2" || o.horizon === "H3"),
    [opportunities]
  );

  const filteredOpps = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return conceptItems.filter((o) => {
      if (decisionFilter !== "all" && o.decisionStatus !== decisionFilter) return false;
      if (typeFilter !== "all" && o.opportunityType !== typeFilter) return false;
      if (q) {
        const hay = `${o.title} ${o.niche} ${o.targetProductType} ${o.eventName ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [conceptItems, decisionFilter, typeFilter, searchQuery]);

  const counts = useMemo(() => {
    const c = { ready: 0, need_research: 0, upcoming: 0, watchlist: 0, blocked: 0, approved: 0 };
    for (const o of conceptItems) {
      if (o.decisionStatus in c) {
        c[o.decisionStatus as keyof typeof c] += 1;
      }
    }
    return c;
  }, [conceptItems]);

  return (
    <div className="space-y-5 text-[15px] text-slate-800">
      {/* Clean User Header + Admin Settings Gear */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-indigo-50 border border-indigo-200 text-indigo-700 flex items-center justify-center shrink-0">
            <Sparkles className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-xl font-bold text-slate-900">AI R&amp;D</h2>
              <span className="px-2.5 py-0.5 text-xs font-bold rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                BETA
              </span>
              <button
                type="button"
                onClick={() => setShowHelpModal(true)}
                className="p-1 text-slate-400 hover:text-indigo-600 rounded-full hover:bg-slate-100"
                title="Hướng dẫn"
              >
                <HelpCircle className="w-5 h-5" />
              </button>
            </div>
            <p className="text-sm text-slate-500">Đề xuất ý tưởng sản phẩm &amp; phôi mới dựa trên dữ liệu bán hàng NCE</p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setShowSettingsModal(true)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-sm font-semibold"
          >
            <SettingsIcon className="w-4 h-4" />
            Cài đặt &amp; Admin
          </button>
          <button
            type="button"
            onClick={() => handleRunAnalysis("autonomous")}
            disabled={running}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold shadow-2xs disabled:opacity-60"
          >
            {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
            {running ? "Đang nghiên cứu..." : "Tìm ý tưởng mới"}
          </button>
        </div>
      </div>

      {toast && (
        <div
          className={`flex items-center justify-between px-4 py-3 rounded-xl border text-sm font-medium ${
            toast.type === "ok"
              ? "bg-emerald-50 border-emerald-200 text-emerald-900"
              : "bg-rose-50 border-rose-200 text-rose-900"
          }`}
        >
          <span>{toast.msg}</span>
          <button type="button" onClick={() => setToast(null)}>
            <X className="w-5 h-5" />
          </button>
        </div>
      )}

      {/* 5 Clean User Tabs + Flow Help (?) */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
        <div className="flex flex-wrap gap-2">
          {[
            { id: "overview" as const, label: "Tổng quan", icon: TrendingUp },
            { id: "concepts" as const, label: `Ý tưởng sản phẩm (${conceptItems.length})`, icon: Layers },
            { id: "new_products" as const, label: `Khám phá phôi mới (${newProductItems.length})`, icon: Compass },
            { id: "seasonal" as const, label: "Mùa vụ", icon: Calendar },
            { id: "experiments" as const, label: `Theo dõi mẫu (${experiments.length})`, icon: FlaskConical },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = section === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSection(tab.id)}
                className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold transition ${
                  active
                    ? "bg-slate-900 text-white shadow-2xs"
                    : "bg-white text-slate-700 border border-slate-200 hover:bg-slate-50"
                }`}
              >
                <Icon className="w-4 h-4" />
                {tab.label}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          onClick={() => setShowHelpModal(true)}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
          title="Xem Flow AI R&D nghiên cứu"
        >
          <HelpCircle className="w-4 h-4 text-indigo-600" />
          Flow AI nghiên cứu
        </button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20 text-base text-slate-600">
          <Loader2 className="w-6 h-6 animate-spin mr-2.5" /> Đang tải dữ liệu...
        </div>
      ) : (
        <>
          {/* USER TAB 1: TỔNG QUAN */}
          {section === "overview" && (
            <div className="space-y-5">
              {/* Simple Mission Prompt for Users */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs space-y-3">
                <div className="text-base font-bold text-slate-900">Bạn muốn AI R&amp;D tìm sản phẩm gì?</div>
                <div className="flex flex-col sm:flex-row gap-3">
                  <input
                    type="text"
                    value={missionPrompt}
                    onChange={(e) => setMissionPrompt(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleRunAnalysis("mission")}
                    placeholder='Ví dụ: "Tìm sản phẩm cho người nuôi mèo" hoặc "Tìm phôi mới cho Valentine 2027"...'
                    className="flex-1 px-4 py-3 rounded-xl border border-slate-300 text-[15px] focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={() => handleRunAnalysis("mission")}
                    disabled={running || missionPrompt.trim().length < 3}
                    className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold disabled:opacity-50"
                  >
                    {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                    Nghiên cứu
                  </button>
                </div>
              </div>

              {missions[0]?.executiveBrief && (
                <div className="bg-indigo-50/60 border border-indigo-200 rounded-2xl p-5">
                  <div className="text-sm font-bold text-indigo-950 mb-1">Tóm tắt AI mới nhất</div>
                  <p className="text-[15px] text-slate-800 leading-relaxed">{missions[0].executiveBrief}</p>
                </div>
              )}

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white border border-emerald-200 rounded-2xl p-5">
                  <div className="text-sm font-semibold text-emerald-700">Sẵn sàng làm mẫu</div>
                  <div className="text-3xl font-bold text-slate-900 mt-1.5">{counts.ready}</div>
                </div>
                <div className="bg-white border border-indigo-200 rounded-2xl p-5">
                  <div className="text-sm font-semibold text-indigo-700">Phôi mới tiềm năng</div>
                  <div className="text-3xl font-bold text-slate-900 mt-1.5">{newProductItems.length}</div>
                </div>
                <div className="bg-white border border-amber-200 rounded-2xl p-5">
                  <div className="text-sm font-semibold text-amber-700">Cần kiểm chứng</div>
                  <div className="text-3xl font-bold text-slate-900 mt-1.5">{counts.need_research}</div>
                </div>
                <div className="bg-white border border-slate-200 rounded-2xl p-5">
                  <div className="text-sm font-semibold text-slate-600">Đang theo dõi mẫu</div>
                  <div className="text-3xl font-bold text-slate-900 mt-1.5">{experiments.length}</div>
                </div>
              </div>
            </div>
          )}

          {/* USER TAB 2: Ý TƯỞNG SẢN PHẨM */}
          {section === "concepts" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-2xl p-4">
                <div className="flex flex-wrap gap-2">
                  {[
                    { id: "all", label: `Tất cả (${conceptItems.length})` },
                    { id: "ready", label: `Sẵn sàng (${counts.ready})` },
                    { id: "need_research", label: `Cần kiểm chứng (${counts.need_research})` },
                    { id: "upcoming", label: `Sắp tới (${counts.upcoming})` },
                    { id: "watchlist", label: `Theo dõi (${counts.watchlist})` },
                    { id: "blocked", label: `Tạm khóa (${counts.blocked})` },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setDecisionFilter(f.id)}
                      className={`px-3.5 py-2 rounded-xl text-sm font-semibold border transition ${
                        decisionFilter === f.id
                          ? "bg-slate-900 text-white border-slate-900"
                          : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2.5">
                  <select
                    value={typeFilter}
                    onChange={(e) => setTypeFilter(e.target.value)}
                    className="px-3.5 py-2 rounded-xl border border-slate-200 text-sm bg-white"
                  >
                    <option value="all">Mọi loại</option>
                    {Object.entries(TYPE_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Tìm tên sản phẩm, phôi..."
                    className="px-3.5 py-2 rounded-xl border border-slate-200 text-sm w-56"
                  />
                </div>
              </div>

              {filteredOpps.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center text-base text-slate-600">
                  Không có ý tưởng phù hợp bộ lọc.
                </div>
              ) : (
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                  {filteredOpps.map((o) => {
                    const dec = DECISION_META[o.decisionStatus] ?? DECISION_META.need_research;
                    const isNeedResearch = o.decisionStatus === "need_research";
                    const isReady = o.decisionStatus === "ready";
                    const isBlocked = o.decisionStatus === "blocked";

                    return (
                      <div
                        key={o.id}
                        onClick={() => {
                          setSelected(o);
                          setWorkspaceTab("idea");
                        }}
                        className={`cursor-pointer bg-white rounded-2xl p-5 border transition hover:shadow-md flex flex-col justify-between gap-4 ${
                          isReady
                            ? "border-emerald-300"
                            : isNeedResearch
                            ? "border-amber-300 border-dashed"
                            : isBlocked
                            ? "border-rose-200 bg-rose-50/15"
                            : "border-slate-200"
                        }`}
                      >
                        <div className="flex gap-4">
                          <ConceptVisualBox
                            concept={o}
                            size="sm"
                            generating={generatingImgId === o.id}
                            onGenerate={() => handleGenerateImage(o.id)}
                          />

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2 mb-2">
                              <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold border ${dec.cls}`}>
                                {dec.label}
                              </span>
                              <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-indigo-50 text-indigo-700">
                                {o.targetProductType}
                              </span>
                            </div>

                            <h3 className="text-lg font-bold text-slate-900 leading-snug">{o.title}</h3>
                            <p className="text-[15px] text-slate-600 line-clamp-2 mt-1.5 leading-relaxed">
                              {o.brief.winningAngle}
                            </p>
                          </div>
                        </div>

                        <div className="grid grid-cols-4 gap-3 bg-slate-50 rounded-xl p-3.5 text-center border border-slate-100">
                          <div>
                            <div className="text-xs text-slate-500">Điểm cơ hội</div>
                            <div className="text-lg font-bold text-slate-900 mt-0.5">
                              {isNeedResearch || o.opportunityScore == null ? "—" : `${o.opportunityScore}/100`}
                            </div>
                          </div>
                          <div>
                            <div className="text-xs text-slate-500">Tin cậy</div>
                            <div className="text-lg font-bold text-slate-900 mt-0.5">{o.confidenceScore}/100</div>
                          </div>
                          <div>
                            <div className="text-xs text-slate-500">Lãi/đơn phôi</div>
                            <div className="text-lg font-bold text-emerald-700 mt-0.5">
                              {fmtMoney(o.estimatedProfitPerUnit)}
                            </div>
                          </div>
                          <div>
                            <div className="text-xs text-slate-500">Dự báo 90d</div>
                            <div className="text-lg font-bold text-slate-900 mt-0.5">
                              {o.forecast.scenarios ? `${o.forecast.scenarios[1].units90d} đơn` : "—"}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center justify-end gap-2 pt-1" onClick={(e) => e.stopPropagation()}>
                          {isReady && o.status === "pending" ? (
                            <button
                              type="button"
                              onClick={() => handleApprove(o.id, "approve")}
                              disabled={busyActionId === o.id}
                              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold inline-flex items-center gap-1.5"
                            >
                              <CheckCircle2 className="w-4 h-4" /> Duyệt làm mẫu
                            </button>
                          ) : isNeedResearch ? (
                            <button
                              type="button"
                              onClick={() => handleVerifyConcept(o.id)}
                              disabled={busyActionId === o.id}
                              className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold inline-flex items-center gap-1.5"
                            >
                              {busyActionId === o.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                              Kiểm chứng lại
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setSelected(o);
                                setWorkspaceTab("idea");
                              }}
                              className="px-4 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 text-sm font-semibold"
                            >
                              Xem chi tiết
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* USER TAB 3: KHÁM PHÁ PHÔI MỚI */}
          {section === "new_products" && (
            <div className="space-y-4">
              {newProductItems.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center text-base text-slate-600">
                  Chưa có phôi mới nào được phát hiện.
                </div>
              ) : (
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                  {newProductItems.map((o) => {
                    const isApprovedResearch = o.decisionStatus === "research_approved";
                    return (
                      <div
                        key={o.id}
                        onClick={() => {
                          setSelected(o);
                          setWorkspaceTab("idea");
                        }}
                        className="cursor-pointer bg-white rounded-2xl p-5 border border-indigo-200 hover:shadow-md transition flex flex-col justify-between gap-4"
                      >
                        <div className="flex gap-4">
                          <ConceptVisualBox
                            concept={o}
                            size="sm"
                            generating={generatingImgId === o.id}
                            onGenerate={() => handleGenerateImage(o.id)}
                          />

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2 mb-2">
                              <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-indigo-50 text-indigo-800 border border-indigo-200">
                                {o.horizon === "H3" ? "Phôi mới" : "Phôi mở rộng"}
                              </span>
                              <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                                {isApprovedResearch ? "Đang nghiên cứu NCC" : "Cần sourcing"}
                              </span>
                            </div>

                            <h3 className="text-lg font-bold text-slate-900 leading-snug">{o.title}</h3>
                            <p className="text-[15px] text-slate-600 line-clamp-2 mt-1.5 leading-relaxed">
                              {o.brief.winningAngle}
                            </p>
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-3 bg-slate-50 rounded-xl p-3.5 text-center border border-slate-100">
                          <div>
                            <div className="text-xs text-slate-500">Thị trường</div>
                            <div className="text-lg font-bold text-emerald-700 mt-0.5">
                              {o.marketOpportunityScore ?? "—"}/100
                            </div>
                          </div>
                          <div>
                            <div className="text-xs text-slate-500">Sẵn sàng vận hành</div>
                            <div className="text-lg font-bold text-amber-700 mt-0.5">
                              {o.operationalReadinessScore ?? "—"}/100
                            </div>
                          </div>
                          <div>
                            <div className="text-xs text-slate-500">Giá thị trường</div>
                            <div className="text-lg font-bold text-slate-900 mt-0.5">
                              {fmtMoney(o.evidence.present.directMarket?.medianPrice)}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center justify-end gap-2 pt-1" onClick={(e) => e.stopPropagation()}>
                          {!isApprovedResearch && o.decisionStatus !== "blocked" ? (
                            <button
                              type="button"
                              onClick={() => handleApprove(o.id, "approve-research")}
                              disabled={busyActionId === o.id}
                              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold inline-flex items-center gap-1.5"
                            >
                              <Compass className="w-4 h-4" /> Duyệt nghiên cứu phôi
                            </button>
                          ) : (
                            <span className="text-sm font-semibold text-indigo-700">Đã chuyển tìm NCC</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* USER TAB 4: MÙA VỤ */}
          {section === "seasonal" && (
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-[15px] text-left">
                  <thead className="bg-slate-50 text-slate-700 border-b border-slate-200 text-sm">
                    <tr>
                      <th className="px-4 py-3.5">Sự kiện</th>
                      <th className="px-4 py-3.5">Ngày lễ</th>
                      <th className="px-4 py-3.5">Còn lại</th>
                      <th className="px-4 py-3.5">Hạn chót Launch</th>
                      <th className="px-4 py-3.5">Trạng thái</th>
                      <th className="px-4 py-3.5">Ý tưởng</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {events.map((ev) => (
                      <tr
                        key={ev.eventId}
                        className={
                          ev.lifecycleStatus === "expired" || ev.lifecycleStatus === "late_season"
                            ? "bg-rose-50/30 text-slate-400"
                            : ""
                        }
                      >
                        <td className="px-4 py-3.5 font-semibold text-slate-900">{ev.name}</td>
                        <td className="px-4 py-3.5 font-mono">{ev.eventDate}</td>
                        <td className="px-4 py-3.5 font-semibold">
                          {ev.daysUntil < 0 ? `Đã qua ${Math.abs(ev.daysUntil)} ngày` : `${ev.daysUntil} ngày`}
                        </td>
                        <td className="px-4 py-3.5 font-mono">{ev.launchDeadline}</td>
                        <td className="px-4 py-3.5">
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border ${
                              ev.lifecycleStatus === "expired" || ev.lifecycleStatus === "late_season"
                                ? "bg-rose-50 text-rose-700 border-rose-200"
                                : ev.lifecycleStatus === "active_window"
                                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                : "bg-sky-50 text-sky-700 border-sky-200"
                            }`}
                          >
                            {ev.lifecycleStatus}
                          </span>
                        </td>
                        <td className="px-4 py-3.5">{ev.conceptCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* USER TAB 5: THEO DÕI MẪU */}
          {section === "experiments" && (
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              {experiments.length === 0 ? (
                <div className="p-12 text-center text-base text-slate-500">
                  Chưa có mẫu nào được duyệt theo dõi.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-[15px] text-left">
                    <thead className="bg-slate-50 text-slate-700 border-b border-slate-200 text-sm">
                      <tr>
                        <th className="px-4 py-3.5">Sản phẩm</th>
                        <th className="px-4 py-3.5">Phôi</th>
                        <th className="px-4 py-3.5">SKU</th>
                        <th className="px-4 py-3.5">Trạng thái</th>
                        <th className="px-4 py-3.5">Đơn thực tế</th>
                        <th className="px-4 py-3.5">Lãi thực tế</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {experiments.map((exp) => (
                        <tr key={exp.id}>
                          <td className="px-4 py-3.5 font-semibold text-slate-900">{exp.title}</td>
                          <td className="px-4 py-3.5">{exp.productType}</td>
                          <td className="px-4 py-3.5 font-mono">{exp.sku ?? "—"}</td>
                          <td className="px-4 py-3.5">
                            <select
                              value={exp.outcomeStatus}
                              onChange={(e) =>
                                handleUpdateExperiment(exp.id, {
                                  outcomeStatus: e.target.value as RndExperimentOutcomeStatus,
                                })
                              }
                              className="px-3 py-1.5 rounded-lg border border-slate-200 text-sm bg-white"
                            >
                              <option value="approved">approved</option>
                              <option value="designing">designing</option>
                              <option value="launched">launched</option>
                              <option value="testing">testing</option>
                              <option value="win">win</option>
                              <option value="fail">fail</option>
                              <option value="ops_issue">ops_issue</option>
                              <option value="inconclusive">inconclusive</option>
                            </select>
                          </td>
                          <td className="px-4 py-3.5">{fmtInt(exp.actualOrders)}</td>
                          <td className="px-4 py-3.5 font-semibold text-emerald-700">{fmtMoney(exp.actualProfit)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* ADMIN SETTINGS MODAL (Config, Tool Registry, Discovery Report, Sessions, Queue, Backtesting) */}
      {showSettingsModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-[96vw] max-w-6xl h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div>
                <h3 className="text-lg font-bold text-slate-900">Cài đặt &amp; Quản trị AI R&amp;D (Admin)</h3>
                <p className="text-sm text-slate-500">Cấu hình nguồn lực, Tool Registry, nhật ký Agent và Backtesting</p>
              </div>
              <button
                type="button"
                onClick={() => setShowSettingsModal(false)}
                className="p-2 rounded-xl text-slate-500 hover:bg-slate-200/70"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="px-6 pt-2 border-b border-slate-200 flex gap-4 bg-white">
              {[
                { id: "config" as const, label: "Cấu hình & Tools" },
                { id: "sessions" as const, label: `Nhật ký Agent (${missions.length})` },
                { id: "queue" as const, label: `Research Queue (${researchJobs.length})` },
                { id: "backtest" as const, label: "Backtesting & Memory" },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSettingsTab(t.id)}
                  className={`px-4 py-2.5 text-sm font-semibold border-b-2 ${
                    settingsTab === t.id
                      ? "border-slate-900 text-slate-900"
                      : "border-transparent text-slate-500 hover:text-slate-800"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5 text-[15px]">
              {settingsTab === "config" && (
                <div className="space-y-5">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    {[
                      { key: "h1" as const, title: "Horizon 1 · Phôi hiện tại" },
                      { key: "h2" as const, title: "Horizon 2 · Phôi mở rộng" },
                      { key: "h3" as const, title: "Horizon 3 · Phôi mới" },
                    ].map((h) => (
                      <div key={h.key} className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-sm font-bold text-slate-900">{h.title}</span>
                          <span className="text-base font-bold text-indigo-700">{portfolioWeights[h.key]}%</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          step={5}
                          value={portfolioWeights[h.key]}
                          onChange={(e) =>
                            setPortfolioWeights((prev) => ({ ...prev, [h.key]: Number(e.target.value) }))
                          }
                          className="w-full accent-slate-900"
                        />
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <label className="flex items-center justify-between bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm">
                      <span className="font-semibold text-slate-700">Tầm nhìn mùa vụ (ngày)</span>
                      <input
                        type="number"
                        value={horizonDays}
                        onChange={(e) => setHorizonDays(Number(e.target.value) || 120)}
                        className="w-24 text-right font-bold text-slate-900 bg-transparent focus:outline-none"
                      />
                    </label>
                    <label className="flex items-center justify-between bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm">
                      <span className="font-semibold text-slate-700">Giới hạn Tool Calls / Mission</span>
                      <input
                        type="number"
                        value={budgetToolCalls}
                        onChange={(e) => setBudgetToolCalls(Number(e.target.value) || 12)}
                        className="w-24 text-right font-bold text-slate-900 bg-transparent focus:outline-none"
                      />
                    </label>
                  </div>

                  <div>
                    <div className="text-base font-bold text-slate-900 mb-3">Tool Registry</div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {tools.map((t) => {
                        const avail = t.capabilityStatus === "available";
                        const checked = selectedTools.includes(t.name);
                        return (
                          <label
                            key={t.name}
                            className={`flex items-start gap-3 p-3.5 rounded-xl border text-sm ${
                              avail ? "bg-white border-slate-200 cursor-pointer" : "bg-slate-50 border-slate-200 opacity-75"
                            }`}
                          >
                            <input
                              type="checkbox"
                              disabled={!avail}
                              checked={avail && checked}
                              onChange={() =>
                                setSelectedTools((prev) =>
                                  prev.includes(t.name) ? prev.filter((x) => x !== t.name) : [...prev, t.name]
                                )
                              }
                              className="mt-1 accent-slate-900"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-slate-900">{t.label}</span>
                                <span
                                  className={`px-2 py-0.5 rounded-full text-xs font-bold ${
                                    avail ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"
                                  }`}
                                >
                                  {avail ? "AVAILABLE" : "UNAVAILABLE"}
                                </span>
                              </div>
                              <div className="text-xs text-slate-600 mt-0.5">
                                {avail ? t.dataSource : t.unavailableReason}
                              </div>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {settingsTab === "sessions" && (
                <div className="space-y-4">
                  {discoveryReport && (
                    <div className="border border-slate-200 rounded-2xl p-4 space-y-3">
                      <div className="text-base font-bold text-slate-900">Discovery Report gần nhất</div>
                      <p className="text-sm text-slate-700">{discoveryReport.summary}</p>
                      <table className="w-full text-sm text-left">
                        <thead className="bg-slate-50 text-slate-700 border-b border-slate-200">
                          <tr>
                            <th className="px-3 py-2">Nguồn</th>
                            <th className="px-3 py-2">Đã đọc</th>
                            <th className="px-3 py-2">Tín hiệu</th>
                            <th className="px-3 py-2">Đã loại</th>
                            <th className="px-3 py-2">Ghi chú</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {discoveryReport.sourcesReport.map((sr, i) => (
                            <tr key={i}>
                              <td className="px-3 py-2 font-semibold">{sr.source}</td>
                              <td className="px-3 py-2">{fmtInt(sr.rowsScanned)}</td>
                              <td className="px-3 py-2 text-emerald-700 font-bold">{sr.signalsDetected}</td>
                              <td className="px-3 py-2 text-rose-700">{sr.rejectedCount}</td>
                              <td className="px-3 py-2 text-slate-600">{sr.note}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {missions.map((m) => (
                    <div key={m.id} className="border border-slate-200 rounded-2xl p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="font-bold text-slate-900">{m.goalPrompt}</div>
                        <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700">
                          {m.status} · {m.toolCallsUsed}/{m.budgetToolCalls} tools
                        </span>
                      </div>
                      {m.steps && (
                        <table className="w-full text-xs text-left">
                          <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                            <tr>
                              <th className="px-2.5 py-2">#</th>
                              <th className="px-2.5 py-2">Giai đoạn</th>
                              <th className="px-2.5 py-2">Tool</th>
                              <th className="px-2.5 py-2">Trạng thái</th>
                              <th className="px-2.5 py-2">Kết quả</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {m.steps.map((st) => (
                              <tr key={st.id}>
                                <td className="px-2.5 py-2">{st.stepOrder}</td>
                                <td className="px-2.5 py-2 font-semibold">{st.phase}</td>
                                <td className="px-2.5 py-2 font-mono">{st.toolName}</td>
                                <td className="px-2.5 py-2">{st.toolStatus}</td>
                                <td className="px-2.5 py-2">{st.outputSummary}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {settingsTab === "queue" && (
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl">
                  {researchJobs.length === 0 ? (
                    <div className="p-8 text-center text-slate-500">Trống.</div>
                  ) : (
                    researchJobs.map((job) => (
                      <div key={job.id} className="p-4 flex items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="font-bold text-slate-900 truncate">
                            {job.conceptTitle || job.missionPrompt}
                          </div>
                          <div className="text-xs text-slate-600 mt-0.5">
                            {job.status} ({job.attempts}/{job.maxAttempts}) · {job.queries.join(", ")}
                          </div>
                        </div>
                        {job.status !== "exhausted" && (
                          <button
                            type="button"
                            onClick={() => handleRunJob(job.id)}
                            disabled={busyActionId === job.id}
                            className="px-3.5 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-semibold"
                          >
                            Chạy lại
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}

              {settingsTab === "backtest" && (
                <div className="space-y-5">
                  {backtest && (
                    <div className="border border-slate-200 rounded-2xl p-4 space-y-3">
                      <div className="text-base font-bold text-slate-900">
                        Backtesting ({backtest.totalHistoricalSkus} SKU lịch sử · Hòa vốn {backtest.overallBreakEvenRatePct}% · Thắng &gt;$500: {backtest.overallWin500RatePct}%)
                      </div>
                      <table className="w-full text-sm text-left">
                        <thead className="bg-slate-50 text-slate-700 border-b border-slate-200">
                          <tr>
                            <th className="px-3 py-2">Phôi</th>
                            <th className="px-3 py-2">Tổng SKU</th>
                            <th className="px-3 py-2">0 đơn</th>
                            <th className="px-3 py-2">Hòa vốn</th>
                            <th className="px-3 py-2">Thắng &gt;$500</th>
                            <th className="px-3 py-2">Median 90d</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {backtest.byProductType.map((b) => (
                            <tr key={b.productType}>
                              <td className="px-3 py-2 font-semibold">{b.productType}</td>
                              <td className="px-3 py-2">{b.totalSkus}</td>
                              <td className="px-3 py-2 text-rose-700">{b.zeroOrderRatePct}%</td>
                              <td className="px-3 py-2 text-emerald-700">{b.breakEvenRatePct}%</td>
                              <td className="px-3 py-2 text-indigo-700">{b.win500RatePct}%</td>
                              <td className="px-3 py-2">{b.median90dUnits}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {agentMemory.length > 0 && (
                    <div className="border border-slate-200 rounded-2xl p-4 space-y-2">
                      <div className="text-base font-bold text-slate-900">Agent Memory</div>
                      {agentMemory.map((mem) => (
                        <div key={mem.id} className="text-sm text-slate-700 py-1.5 border-b border-slate-100 last:border-0">
                          <span className="font-semibold text-slate-900">[{mem.memoryType}]</span> {mem.summary}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* PRODUCT DOSSIER MODAL */}
      {selected && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-2 sm:p-5">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-[96vw] max-w-7xl h-[92vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 mb-1">
                  <span className={`px-3 py-0.5 rounded-full text-xs font-bold border ${DECISION_META[selected.decisionStatus].cls}`}>
                    {DECISION_META[selected.decisionStatus].label}
                  </span>
                  <span className="px-3 py-0.5 rounded-full text-xs font-semibold bg-indigo-50 text-indigo-800">
                    {selected.targetProductType}
                  </span>
                </div>
                <h3 className="text-xl font-bold text-slate-900 truncate">{selected.title}</h3>
              </div>

              <div className="flex items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => handleVerifyConcept(selected.id)}
                  disabled={busyActionId === selected.id}
                  className="px-4 py-2 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-sm font-semibold inline-flex items-center gap-1.5"
                >
                  {busyActionId === selected.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                  Kiểm chứng lại
                </button>
                {selected.status === "pending" && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleReject(selected.id)}
                      disabled={busyActionId === selected.id}
                      className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-sm font-semibold"
                    >
                      Bỏ qua
                    </button>
                    {selected.cardKind === "new_product" && selected.decisionStatus !== "blocked" && (
                      <button
                        type="button"
                        onClick={() => handleApprove(selected.id, "approve-research")}
                        disabled={busyActionId === selected.id}
                        className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold"
                      >
                        Duyệt nghiên cứu phôi
                      </button>
                    )}
                    {selected.decisionStatus === "ready" && (
                      <button
                        type="button"
                        onClick={() => handleApprove(selected.id, "approve")}
                        disabled={busyActionId === selected.id}
                        className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold"
                      >
                        Duyệt làm mẫu
                      </button>
                    )}
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  className="p-2 rounded-xl text-slate-500 hover:text-slate-800 hover:bg-slate-200/60"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="px-6 pt-2 border-b border-slate-200 flex items-center justify-between gap-4 bg-white">
              <div className="flex gap-4">
                {[
                  { id: "idea" as const, label: "1. Ý tưởng" },
                  { id: "evidence" as const, label: "2. Bằng chứng" },
                  { id: "finance" as const, label: "3. Tài chính" },
                  { id: "design" as const, label: "4. Thiết kế" },
                  { id: "validation" as const, label: "5. Kiểm chứng" },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setWorkspaceTab(t.id)}
                    className={`px-4 py-3 text-[15px] font-semibold border-b-2 transition ${
                      workspaceTab === t.id
                        ? "border-slate-900 text-slate-900"
                        : "border-transparent text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setShowHelpModal(true)}
                className="p-1.5 rounded-full text-slate-400 hover:text-indigo-600 hover:bg-slate-100"
                title="Xem Flow AI R&D nghiên cứu"
              >
                <HelpCircle className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5 text-[15px]">
              {workspaceTab === "idea" && (
                <div className="space-y-5">
                  <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col sm:flex-row gap-6">
                    <ConceptVisualBox
                      concept={selected}
                      size="lg"
                      generating={generatingImgId === selected.id}
                      onGenerate={() => handleGenerateImage(selected.id)}
                    />
                    <div className="flex-1 space-y-4">
                      <div>
                        <div className="text-xl font-bold text-slate-900">{selected.title}</div>
                        <p className="text-slate-700 mt-1.5 leading-relaxed">{selected.brief.targetAudience}</p>
                      </div>
                      <div>
                        <div className="text-xs font-bold uppercase tracking-wider text-slate-500">Điểm khác biệt</div>
                        <p className="text-slate-800 mt-1 leading-relaxed">{selected.brief.winningAngle}</p>
                      </div>
                      <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
                        <div className="font-bold text-slate-900 mb-1">Khuyến nghị</div>
                        <div className="text-slate-700 leading-relaxed">{selected.brief.recommendedAction}</div>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
                      <div className="font-bold text-slate-900 mb-1">Thị trường</div>
                      <div className="text-slate-700">{selected.evidence.present.summary}</div>
                    </div>
                    <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
                      <div className="font-bold text-slate-900 mb-1">Nội bộ NCE</div>
                      <div className="text-slate-700">{selected.evidence.past.summary}</div>
                    </div>
                    <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
                      <div className="font-bold text-slate-900 mb-1">Thời điểm</div>
                      <div className="text-slate-700">{selected.evidence.future.summary}</div>
                    </div>
                  </div>
                </div>
              )}

              {workspaceTab === "evidence" && (
                <div className="space-y-5">
                  {selected.evidenceAudit && (
                    <div
                      className={`rounded-2xl border p-4 ${
                        selected.evidenceAudit.ppcEvidenceKind === "direct"
                          ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                          : selected.evidenceAudit.ppcEvidenceKind === "generic_indirect"
                          ? "bg-amber-50 border-amber-200 text-amber-900"
                          : "bg-slate-50 border-slate-200 text-slate-700"
                      }`}
                    >
                      <div className="font-bold mb-1">
                        Tín hiệu PPC Search Terms ({selected.evidenceAudit.ppcEvidenceKind === "direct" ? "Khớp trực tiếp" : selected.evidenceAudit.ppcEvidenceKind === "generic_indirect" ? "Từ khóa chung (Gián tiếp)" : "Chưa có"})
                      </div>
                      <div className="text-sm">{selected.evidenceAudit.ppcNote}</div>
                    </div>
                  )}

                  {selected.evidenceAudit && selected.evidenceAudit.similarSkus.length > 0 && (
                    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                      <div className="p-4 border-b border-slate-100 font-bold text-slate-900">
                        SKU nội bộ tương đồng (Lịch sử &amp; Rủi ro tự cạnh tranh)
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm text-left">
                          <thead className="bg-slate-50 text-slate-700 border-b border-slate-200">
                            <tr>
                              <th className="px-4 py-3">SKU</th>
                              <th className="px-4 py-3">Thời gian bán</th>
                              <th className="px-4 py-3">Tổng đơn / Lãi</th>
                              <th className="px-4 py-3">3th gần vs 3th trước</th>
                              <th className="px-4 py-3">Xu hướng</th>
                              <th className="px-4 py-3">Đánh giá cạnh tranh nội bộ</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {selected.evidenceAudit.similarSkus.map((s) => (
                              <tr key={s.sku}>
                                <td className="px-4 py-3 font-mono font-semibold text-slate-900">{s.sku}</td>
                                <td className="px-4 py-3">{s.monthsActive} tháng (median {s.medianMonthlyOrders}/th)</td>
                                <td className="px-4 py-3">{fmtInt(s.totalOrders)} đơn · ${fmtInt(s.totalProfit)}</td>
                                <td className="px-4 py-3">{s.recent3mOrders} vs {s.prior3mOrders} đơn</td>
                                <td className="px-4 py-3 font-semibold">
                                  {s.trendDirection === "insufficient"
                                    ? "Chưa đủ 6 tháng"
                                    : `${s.trendDirection} (${s.trendPct != null && s.trendPct > 0 ? "+" : ""}${s.trendPct}%)`}
                                </td>
                                <td className="px-4 py-3 text-slate-700">{s.cannibalizationNote}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  <MarketBlockView
                    title={`Thị trường trực tiếp (${selected.targetProductType})`}
                    block={selected.evidence.present.directMarket}
                  />
                  {selected.evidence.present.sourceMarket && (
                    <MarketBlockView
                      title={`Tham khảo từ phôi gốc (${selected.sourceProductType ?? selected.evidence.present.sourceMarket.productType})`}
                      block={selected.evidence.present.sourceMarket}
                      isIndirect
                    />
                  )}

                  {selected.evidenceAudit && selected.evidenceAudit.dataProvenance.length > 0 && (
                    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                      <div className="p-4 border-b border-slate-100 font-bold text-slate-900">
                        Nguồn gốc số liệu &amp; Công thức tính (Data Provenance)
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm text-left">
                          <thead className="bg-slate-50 text-slate-700 border-b border-slate-200">
                            <tr>
                              <th className="px-4 py-3">Chỉ số</th>
                              <th className="px-4 py-3">Nguồn</th>
                              <th className="px-4 py-3">Kỳ dữ liệu</th>
                              <th className="px-4 py-3">Sample Size</th>
                              <th className="px-4 py-3">Công thức</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {selected.evidenceAudit.dataProvenance.map((dp, i) => (
                              <tr key={i}>
                                <td className="px-4 py-3 font-semibold text-slate-900">{dp.metric}</td>
                                <td className="px-4 py-3">{dp.source}</td>
                                <td className="px-4 py-3">{dp.period}</td>
                                <td className="px-4 py-3">{dp.sampleSize}</td>
                                <td className="px-4 py-3 text-slate-600">{dp.formula}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {workspaceTab === "finance" && (
                <div className="space-y-5">
                  {selected.cardKind === "new_product" ? (
                    <NewProductFinancialSimulator initialPrice={selected.financials.targetPrice} />
                  ) : (
                    <>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        <div className="bg-slate-50 rounded-xl border border-slate-200 p-4">
                          <div className="text-sm text-slate-600">Giá tham chiếu</div>
                          <div className="text-xl font-bold text-slate-900 mt-1">{fmtMoney(selected.financials.targetPrice)}</div>
                        </div>
                        <div className="bg-slate-50 rounded-xl border border-slate-200 p-4">
                          <div className="text-sm text-slate-600">Lãi lịch sử/đơn</div>
                          <div className="text-xl font-bold text-emerald-700 mt-1">{fmtMoney(selected.financials.historicalProfitPerUnit)}</div>
                        </div>
                        <div className="bg-slate-50 rounded-xl border border-slate-200 p-4">
                          <div className="text-sm text-slate-600">Biên lợi nhuận</div>
                          <div className="text-xl font-bold text-slate-900 mt-1">
                            {selected.financials.marginPct != null ? `${selected.financials.marginPct}%` : "—"}
                          </div>
                        </div>
                        <div className="bg-slate-50 rounded-xl border border-slate-200 p-4">
                          <div className="text-sm text-slate-600">Tồn SKU</div>
                          <div className="text-xl font-bold text-slate-900 mt-1">{fmtInt(selected.financials.blankInventory)}</div>
                        </div>
                      </div>

                      <div className="rounded-2xl border border-slate-200 bg-white p-5">
                        <div className="text-base font-bold text-slate-900 mb-3">Dự báo 90 ngày</div>
                        {selected.forecast.scenarios ? (
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                            {selected.forecast.scenarios.map((sc) => (
                              <div key={sc.label} className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                                <div className="text-sm font-semibold text-slate-600">{sc.label}</div>
                                <div className="text-2xl font-bold text-slate-900 mt-1">{sc.units90d} đơn</div>
                                <div className="text-base font-semibold text-emerald-700 mt-0.5">{fmtMoney(sc.profit90d)}</div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="rounded-xl border border-dashed border-amber-300 bg-amber-50 p-4 text-amber-900">
                            {selected.forecast.nullReason}
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}

              {workspaceTab === "design" && (
                <div className="space-y-5">
                  <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-5 flex flex-col sm:flex-row gap-6">
                    <ConceptVisualBox
                      concept={selected}
                      size="lg"
                      generating={generatingImgId === selected.id}
                      onGenerate={() => handleGenerateImage(selected.id)}
                    />
                    <div className="space-y-3 flex-1">
                      <div className="text-base font-bold text-slate-900 flex items-center gap-2">
                        <Palette className="w-5 h-5 text-indigo-600" /> Art Direction
                      </div>
                      <p className="text-slate-700 leading-relaxed">{selected.brief.visualPrompt}</p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                        <div><strong>Art Style:</strong> {selected.brief.artStyle}</div>
                        <div><strong>Bảng màu:</strong> {selected.brief.palette}</div>
                        <div><strong>Quy cách:</strong> {selected.brief.productionSpec}</div>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="bg-white border border-slate-200 rounded-2xl p-4">
                      <div className="font-bold text-slate-900 mb-2">Quote đề xuất</div>
                      <ul className="list-disc pl-5 space-y-1.5 text-slate-700">
                        {selected.brief.quoteIdeas.map((q, i) => (
                          <li key={i}>{q}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="bg-white border border-slate-200 rounded-2xl p-4">
                      <div className="font-bold text-slate-900 mb-2">Từ khóa</div>
                      <div className="flex flex-wrap gap-2">
                        {selected.brief.keywords.map((kw, i) => (
                          <span key={i} className="px-3 py-1 rounded-lg border border-slate-200 bg-slate-50 text-sm">
                            {kw.term}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                    <div className="font-bold text-slate-900 mb-1 flex items-center gap-2">
                      <ShieldAlert className="w-5 h-5 text-amber-600" /> Lưu ý IP / Trademark
                    </div>
                    <p className="text-slate-700">{selected.brief.ipRiskNote}</p>
                  </div>
                </div>
              )}

              {workspaceTab === "validation" && (
                <div className="space-y-3">
                  {selected.riskChecks.checklist.map((item) => {
                    const badge = CHECK_STATE_BADGE[item.state] ?? CHECK_STATE_BADGE.unknown;
                    return (
                      <div
                        key={item.key}
                        className="flex items-start justify-between gap-3 bg-white border border-slate-200 rounded-xl p-4"
                      >
                        <div className="flex items-start gap-3">
                          {item.state === "pass" ? (
                            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                          ) : item.state === "fail" || item.state === "blocked" ? (
                            <XCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                          ) : (
                            <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
                          )}
                          <div>
                            <div className="font-semibold text-slate-900">{item.label}</div>
                            <div className="text-sm text-slate-600 mt-0.5">{item.detail}</div>
                          </div>
                        </div>
                        <span className={`px-3 py-0.5 rounded-full text-xs font-bold border ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Flow & Help Modal */}
      {showHelpModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-3xl w-full max-h-[88vh] overflow-y-auto p-6 shadow-xl border border-slate-200 space-y-5 text-[15px]">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-xl font-bold text-slate-900">Flow AI R&amp;D nghiên cứu &amp; kiểm chứng</h3>
              <button type="button" onClick={() => setShowHelpModal(false)} className="p-1.5 rounded-lg hover:bg-slate-100">
                <X className="w-5 h-5 text-slate-500" />
              </button>
            </div>

            <div className="space-y-3">
              <div className="text-base font-bold text-slate-900">Quy trình 5 bước của AI R&amp;D</div>
              <ol className="list-decimal pl-5 space-y-2.5 text-slate-700 leading-relaxed">
                <li>
                  <strong>Lập kế hoạch &amp; Đọc đa nguồn:</strong> AI nhận mục tiêu (hoặc tự chạy định kỳ), kiểm tra các công cụ khả dụng gồm <em>Accounting &amp; Orders</em>, <em>PPC Search Terms</em>, <em>Niche Research / Xray</em>, <em>Hot New Releases</em>, <em>Store Research</em> và <em>Lịch sự kiện</em>. Công cụ nào chưa kết nối sẽ báo <code>UNAVAILABLE</code>, tuyệt đối không bịa số liệu.
                </li>
                <li>
                  <strong>Phát hiện cơ hội theo 3 Horizon (H1 / H2 / H3):</strong>
                  <ul className="list-disc pl-5 mt-1 space-y-1 text-sm text-slate-600">
                    <li><strong>H1 (Ý tưởng sản phẩm):</strong> Mẫu thiết kế / ngách mới trên các phôi NCE đang kinh doanh.</li>
                    <li><strong>H2 &amp; H3 (Khám phá phôi mới):</strong> Dòng sản phẩm, vật liệu hoặc công nghệ mới ngoài danh mục Accounting để tìm nguồn hàng mới.</li>
                    <li><strong>Loại trùng Parent ASIN:</strong> Các biến thể dùng chung Parent ASIN chỉ tính doanh số 1 lần để tránh thổi phồng quy mô thị trường.</li>
                  </ul>
                </li>
                <li>
                  <strong>Kiểm chứng &amp; Phản biện mâu thuẫn:</strong> Tự đối chiếu với các SKU nội bộ tương đồng (cảnh báo nếu có rủi ro tự cạnh tranh doanh số), tách riêng từ khóa PPC chung chung khỏi bằng chứng trực tiếp của phôi đích, và tự động chặn các sự kiện đã qua hạn chót launch (trước ngày lễ 35 ngày).
                </li>
                <li>
                  <strong>Tính tài chính &amp; Dự báo 90 ngày:</strong> Dùng hiệu suất thực tế 90 ngày đầu của các SKU cùng phôi đã từng launch tại NCE (tính cả các SKU 0 đơn). Nếu thiếu dữ liệu trực tiếp hoặc thiếu cohort đủ tin cậy, hệ thống hiển thị <code>—</code> (Chưa đủ dữ liệu) thay vì tự đoán.
                </li>
                <li>
                  <strong>Duyệt triển khai &amp; Tự học (D7–D90):</strong> Quản lý duyệt làm mẫu (H1) hoặc duyệt tìm nhà cung cấp (H2/H3), sau đó theo dõi đơn hàng &amp; lợi nhuận thực tế ở tab <em>Theo dõi mẫu</em> để hiệu chỉnh thuật toán.
                </li>
              </ol>
            </div>

            <div className="space-y-2.5 border-t border-slate-200 pt-4">
              <div className="text-base font-bold text-slate-900">Ý nghĩa các trạng thái thẻ</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-sm">
                <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 text-emerald-950">
                  <strong>Sẵn sàng làm mẫu:</strong> Đủ bằng chứng nhu cầu trực tiếp, lãi phôi dương và qua hết Gate kiểm tra.
                </div>
                <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 text-amber-950">
                  <strong>Cần kiểm chứng:</strong> Thiếu dữ liệu thị trường trực tiếp cho phôi đích; bấm <em>Kiểm chứng lại</em> để AI quét bổ sung.
                </div>
                <div className="p-3 rounded-xl bg-sky-50/70 border border-sky-200 text-sky-950">
                  <strong>Sắp tới:</strong> Cơ hội gắn với sự kiện còn xa (&gt;120 ngày), phù hợp chuẩn bị trước.
                </div>
                <div className="p-3 rounded-xl bg-rose-50/70 border border-rose-200 text-rose-950">
                  <strong>Tạm khóa (Blocked):</strong> Đã quá hạn launch mùa vụ hoặc có cảnh báo rủi ro IP / trùng lặp cao.
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
