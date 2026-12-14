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
  RndPortfolioConflict,
  RndPortfolioWeights,
  RndResearchJob,
  RndStoreProfile,
  RndStoreStrategicDna,
  RndToolDescriptor,
} from "@/lib/rnd/types";

type UserSection = "overview" | "store_dna" | "concepts" | "new_products" | "seasonal" | "experiments";
type SettingsTab = "config" | "sessions" | "queue" | "backtest";

function getSpecificBaseName(o: RndOpportunity): string {
  const raw = (o.targetProductType || "").trim();
  const generic = new Set(["ornament", "stone", "tumbler", "blanket", "mug", "plaque", "suncatcher", "sign", "other"]);
  if (raw && !generic.has(raw.toLowerCase()) && raw.split(/\s+/).length >= 2) {
    return raw;
  }
  const text = `${o.title} ${o.brief?.productionSpec ?? ""}`.toLowerCase();
  if (text.includes("wooden") || text.includes("gỗ")) {
    if (text.includes("2-layer") || text.includes("2 lớp")) return "2-Layer Wooden Ornament";
    if (text.includes("ornament")) return "Wooden Ornament";
    if (text.includes("sign") || text.includes("plaque")) return "Wooden Plaque / Sign";
  }
  if (text.includes("ceramic") || text.includes("gốm") || text.includes("sứ")) {
    if (text.includes("ornament")) return "Ceramic Ornament (2 mặt)";
    if (text.includes("mug")) return "Ceramic Mug";
    if (text.includes("utensil")) return "Ceramic Utensil Holder";
  }
  if (text.includes("stained glass") || text.includes("acrylic")) {
    if (text.includes("suncatcher")) return "Stained Glass Acrylic Suncatcher";
    if (text.includes("ornament")) return "Stained Glass Acrylic Ornament";
    if (text.includes("plaque")) return "Acrylic Plaque";
  }
  if (text.includes("glass") && text.includes("ornament")) return "Glass Ornament";
  if (text.includes("crochet") && text.includes("ornament")) return "Crochet Ornament";
  if (text.includes("bullet tumbler")) return "20oz Bullet Tumbler";
  if (text.includes("tumbler")) return "Stainless Steel Tumbler";
  if (text.includes("heart") && text.includes("stone")) return "Heart Keepsake Stone";
  if (text.includes("stepping stone") || text.includes("garden")) return "Garden Stepping Stone";
  if (text.includes("woven") && text.includes("blanket")) return "Woven Throw Blanket";
  return raw || o.productType;
}

function isPersonalizedOpp(o: RndOpportunity): boolean {
  const txt = `${o.title} ${o.targetProductType} ${o.brief?.winningAngle ?? ""} ${o.brief?.productionSpec ?? ""}`;
  return /\b(personaliz\w*|custom\w*|monogram\w*|add\s+name|your\s+name)\b|cá nhân hóa|khắc tên|tên riêng/i.test(txt);
}

function getFulfillmentBadge(o: RndOpportunity): { label: string; note: string; cls: string } {
  const ch = o.brief?.fulfillmentChannel;
  const note = o.brief?.fulfillmentNote;
  const isCustom = isPersonalizedOpp(o);

  if (ch === "Next Season") {
    return { label: "Mùa sau (<14d)", note: note || "Sát lễ, lưu chuẩn bị cho mùa sau.", cls: "bg-slate-100 text-slate-700 border-slate-300" };
  }
  if (isCustom || ch === "FBM Only") {
    return isCustom
      ? { label: "FBM · Personalized", note: note || "Sản phẩm Custom/Personalized → bắt buộc chạy FBM (FBA không nhận custom).", cls: "bg-amber-50 text-amber-800 border-amber-200" }
      : { label: "Chỉ FBM (14–34d)", note: note || "Không kịp FBA (35d), chạy FBM in nhanh.", cls: "bg-amber-50 text-amber-800 border-amber-200" };
  }
  if (ch === "FBA Only") {
    return { label: "FBA (Không Custom)", note: note || "Không Custom · Phôi đặc thù nên đi kho FBA.", cls: "bg-sky-50 text-sky-800 border-sky-200" };
  }
  if (ch === "FBA & FBM") {
    return { label: "FBA / FBM (Không Custom)", note: note || "Không Custom · Kịp cả kho FBA lẫn FBM.", cls: "bg-emerald-50 text-emerald-800 border-emerald-200" };
  }
  const pt = `${o.targetProductType} ${o.title}`.toLowerCase();
  const fbaOnly = pt.includes("stone") || pt.includes("lamp") || pt.includes("glass") || pt.includes("crystal") || pt.includes("set") || pt.includes("block");
  if (o.eventDate) {
    const days = Math.round((new Date(`${o.eventDate}T00:00:00Z`).getTime() - Date.now()) / 86400000);
    if (days < 14) return { label: "Mùa sau (<14d)", note: `Còn ${days} ngày — lưu chuẩn bị mùa sau.`, cls: "bg-slate-100 text-slate-700 border-slate-300" };
    if (days < 35) return fbaOnly
      ? { label: "Mùa sau (<35d FBA)", note: `Còn ${days} ngày (<35d FBA).`, cls: "bg-slate-100 text-slate-700 border-slate-300" }
      : { label: "Chỉ FBM (14–34d)", note: `Còn ${days} ngày — chỉ kịp FBM.`, cls: "bg-amber-50 text-amber-800 border-amber-200" };
  }
  return fbaOnly
    ? { label: "FBA (Không Custom)", note: "Không Custom · Phôi đặc thù/nặng nên ưu tiên FBA.", cls: "bg-sky-50 text-sky-800 border-sky-200" }
    : { label: "FBA / FBM (Không Custom)", note: "Không Custom · Chạy được cả FBA lẫn FBM.", cls: "bg-emerald-50 text-emerald-800 border-emerald-200" };
}

function getBaseArtCombo(o: RndOpportunity): { label: string; shortLabel: string; cls: string } {
  const mw = o.evidence.present.directMarket?.marketWaveMetrics ?? o.evidence.present.sourceMarket?.marketWaveMetrics;
  const kind = mw?.marketOppKind;
  if (kind === "Art Opportunity" || (!kind && o.storeHorizon === "H1" && o.horizon === "H1" && o.cardKind !== "new_product")) {
    return {
      label: "Art Opportunity",
      shortLabel: "Art Opp",
      cls: "bg-indigo-50 text-indigo-800 border-indigo-200",
    };
  }
  if (kind === "Base Opportunity" || (!kind && o.opportunityType === "emerging_trend")) {
    return {
      label: "Base Opportunity",
      shortLabel: "Base Opp",
      cls: "bg-sky-50 text-sky-800 border-sky-200",
    };
  }
  return {
    label: "Base + Art Opportunity",
    shortLabel: "Base + Art",
    cls: "bg-purple-50 text-purple-800 border-purple-200",
  };
}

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
  onPreview,
}: {
  concept: RndOpportunity;
  size?: "sm" | "lg";
  generating?: boolean;
  onGenerate?: () => void;
  onPreview?: (url: string, title: string) => void;
}) {
  const dim = size === "lg" ? "w-full sm:w-80 h-80" : "w-40 h-40 sm:w-44 sm:h-44";
  if (concept.conceptImageUrl) {
    return (
      <button
        type="button"
        onClick={(e) => {
          if (onPreview && concept.conceptImageUrl) {
            e.stopPropagation();
            onPreview(concept.conceptImageUrl, concept.title);
          }
        }}
        className={`${dim} rounded-2xl overflow-hidden border border-slate-200 bg-slate-50 shrink-0 relative block ${onPreview ? "cursor-zoom-in hover:ring-2 hover:ring-indigo-400 transition" : ""}`}
      >
        <img src={concept.conceptImageUrl} alt={concept.title} className="w-full h-full object-cover" />
      </button>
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
      className={`rounded-2xl border p-5 ${isIndirect ? "border-slate-200 bg-slate-50/80" : "border-emerald-200 bg-emerald-50/35"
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
  const [activeStoreId, setActiveStoreId] = useState<string>("company");
  const [storeProfiles, setStoreProfiles] = useState<RndStoreProfile[]>([]);
  const [portfolioConflicts, setPortfolioConflicts] = useState<RndPortfolioConflict[]>([]);
  const [savingDna, setSavingDna] = useState(false);

  const [horizonDays, setHorizonDays] = useState<number>(120);
  const [budgetToolCalls, setBudgetToolCalls] = useState<number>(12);
  const [selectedTools, setSelectedTools] = useState<string[]>([]);
  const [portfolioWeights, setPortfolioWeights] = useState<RndPortfolioWeights>({ h1: 60, h2: 25, h3: 15 });

  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [missionPrompt, setMissionPrompt] = useState("");
  const [decisionFilter, setDecisionFilter] = useState<string>("all");
  const [comboFilter, setComboFilter] = useState<"all" | "old_new" | "new_old" | "new_new">("all");
  const [gateFilter, setGateFilter] = useState<string>("all");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [selected, setSelected] = useState<RndOpportunity | null>(null);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("config");
  const [showHelpModal, setShowHelpModal] = useState(false);
  const [previewImage, setPreviewImage] = useState<{ url: string; title: string } | null>(null);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [generatingImgId, setGeneratingImgId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: "ok" | "err"; msg: string } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const qs = activeStoreId && activeStoreId !== "company" ? `?storeId=${encodeURIComponent(activeStoreId)}` : "";
      const res = await fetch(`/api/rnd${qs}`, { cache: "no-store" });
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
      setStoreProfiles(data.storeProfiles ?? []);
      setPortfolioConflicts(data.portfolioConflicts ?? []);
    } catch (e: any) {
      setToast({ type: "err", msg: e?.message ?? "Lỗi tải dữ liệu AI R&D" });
    } finally {
      setLoading(false);
    }
  }, [activeStoreId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (previewImage) {
        setPreviewImage(null);
      } else if (showHelpModal) {
        setShowHelpModal(false);
      } else if (showSettingsModal) {
        setShowSettingsModal(false);
      } else if (selected) {
        setSelected(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [previewImage, showHelpModal, showSettingsModal, selected]);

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
          storeId: activeStoreId !== "company" ? activeStoreId : null,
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

  const handleRefreshStoreDna = async (storeId: string) => {
    setSavingDna(true);
    try {
      const res = await fetch("/api/rnd", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "refresh-store-dna", storeId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Không thể cập nhật Store DNA");
      await loadData();
      setToast({ type: "ok", msg: `Đã cập nhật Observed DNA cho Store ${data.profile?.storeName ?? ""}.` });
    } catch (e: any) {
      setToast({ type: "err", msg: e?.message ?? "Lỗi cập nhật Store DNA" });
    } finally {
      setSavingDna(false);
    }
  };

  const handleUpdateStrategicDna = async (storeId: string, patch: Partial<RndStoreStrategicDna>) => {
    setSavingDna(true);
    try {
      const res = await fetch("/api/rnd", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update-store-dna", storeId, strategicDna: patch }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Không thể lưu Strategic DNA");
      setStoreProfiles((prev) => prev.map((p) => (p.storeId === storeId ? data.profile : p)));
      setToast({ type: "ok", msg: `Đã lưu định hướng chiến lược cho ${data.profile?.storeName ?? "Store"}.` });
    } catch (e: any) {
      setToast({ type: "err", msg: e?.message ?? "Lỗi lưu Strategic DNA" });
    } finally {
      setSavingDna(false);
    }
  };

  const handleAssignStore = async (opportunityId: string, storeId: string) => {
    setBusyActionId(opportunityId);
    try {
      const res = await fetch("/api/rnd", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "assign-store", opportunityId, storeId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Không thể phân bổ Store");
      await loadData();
      setToast({ type: "ok", msg: "Đã phân bổ cơ hội cho Store." });
    } catch (e: any) {
      setToast({ type: "err", msg: e?.message ?? "Lỗi phân bổ Store" });
    } finally {
      setBusyActionId(null);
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

  const conceptItems = useMemo(() => opportunities, [opportunities]);

  const newProductItems = useMemo(
    () => opportunities.filter((o) => o.cardKind === "new_product" || o.horizon === "H2" || o.horizon === "H3"),
    [opportunities]
  );

  const comboCounts = useMemo(() => {
    const c = { old_new: 0, new_old: 0, new_new: 0 };
    for (const o of conceptItems) {
      const lbl = getBaseArtCombo(o).label;
      if (lbl === "Base Opportunity") c.new_old += 1;
      else if (lbl === "Base + Art Opportunity") c.new_new += 1;
      else c.old_new += 1;
    }
    return c;
  }, [conceptItems]);

  const filteredOpps = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return conceptItems.filter((o) => {
      const lbl = getBaseArtCombo(o).label;
      if (comboFilter === "old_new" && lbl !== "Art Opportunity") return false;
      if (comboFilter === "new_old" && lbl !== "Base Opportunity") return false;
      if (comboFilter === "new_new" && lbl !== "Base + Art Opportunity") return false;
      if (decisionFilter !== "all" && o.decisionStatus !== decisionFilter) return false;
      if (gateFilter !== "all" && (o.process2026?.overallStatus ?? "HOLD") !== gateFilter) return false;
      if (typeFilter !== "all" && o.opportunityType !== typeFilter) return false;
      if (q) {
        const hay = `${o.title} ${o.niche} ${o.targetProductType} ${o.brief.artStyle} ${o.eventName ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [conceptItems, comboFilter, decisionFilter, gateFilter, typeFilter, searchQuery]);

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

        <div className="flex flex-wrap items-center gap-2.5">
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
          className={`flex items-center justify-between px-4 py-3 rounded-xl border text-sm font-medium ${toast.type === "ok"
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
            { id: "concepts" as const, label: `Ý tưởng Phôi + Art (${conceptItems.length})`, icon: Layers },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = section === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSection(tab.id)}
                className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold transition ${active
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

          {/* USER TAB 1.5: STORE DNA & GROUP ROUTING */}
          {section === "store_dna" && (
            <div className="space-y-5">
              {portfolioConflicts.filter((c) => c.status === "open").length > 0 && (
                <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 space-y-2">
                  <div className="text-sm font-bold text-amber-900 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4" />
                    Cảnh báo chồng chéo danh mục giữa các Store ({portfolioConflicts.filter((c) => c.status === "open").length})
                  </div>
                  <div className="space-y-1.5 text-sm text-amber-800">
                    {portfolioConflicts
                      .filter((c) => c.status === "open")
                      .slice(0, 5)
                      .map((c) => (
                        <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 bg-white/70 rounded-xl px-3 py-2 border border-amber-200">
                          <span>
                            <strong>{c.overlapDetail}</strong> — {c.resolutionNote}
                          </span>
                          {c.opportunityId && c.primaryStoreId && (
                            <button
                              type="button"
                              onClick={() => handleAssignStore(c.opportunityId!, c.primaryStoreId!)}
                              className="px-3 py-1 rounded-lg bg-amber-900 text-white text-xs font-semibold"
                            >
                              Chốt giao {c.primaryStoreName}
                            </button>
                          )}
                        </div>
                      ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {storeProfiles
                  .filter((sp) => activeStoreId === "company" || sp.storeId === activeStoreId)
                  .map((sp) => {
                    const obs = sp.observedDna;
                    const strat = sp.strategicDna;
                    return (
                      <div key={sp.storeId} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <div className="flex items-center gap-2">
                              <h3 className="text-lg font-bold text-slate-900">{sp.storeName}</h3>
                              <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200">
                                {strat.positioning}
                              </span>
                              <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-700">
                                {obs.lifecycleStage}
                              </span>
                            </div>
                            <p className="text-xs text-slate-500 mt-0.5">
                              {sp.marketplace} · {sp.ppcStoreId ? "Đã nối PPC Store" : "Chưa nối PPC Store"}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRefreshStoreDna(sp.storeId)}
                            disabled={savingDna}
                            className="px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${savingDna ? "animate-spin" : ""}`} />
                            Cập nhật DNA
                          </button>
                        </div>

                        <div className="grid grid-cols-4 gap-2.5 bg-slate-50 rounded-xl p-3 border border-slate-100 text-center">
                          <div>
                            <div className="text-[11px] text-slate-500">Doanh thu</div>
                            <div className="text-sm font-bold text-slate-900">${fmtInt(obs.revenueRecent)}</div>
                          </div>
                          <div>
                            <div className="text-[11px] text-slate-500">Biên lãi</div>
                            <div className="text-sm font-bold text-emerald-700">{obs.marginPct ?? "—"}%</div>
                          </div>
                          <div>
                            <div className="text-[11px] text-slate-500">ASP</div>
                            <div className="text-sm font-bold text-slate-900">{fmtMoney(obs.asp)}</div>
                          </div>
                          <div>
                            <div className="text-[11px] text-slate-500">SKU / Win</div>
                            <div className="text-sm font-bold text-slate-900">
                              {obs.activeSkus} / {obs.launchWinRatePct != null ? `${obs.launchWinRatePct}%` : "—"}
                            </div>
                          </div>
                        </div>

                        {obs.topProductTypes.length > 0 && (
                          <div className="space-y-1.5">
                            <div className="text-xs font-bold text-slate-500 uppercase">Thế mạnh theo phôi (Observed DNA)</div>
                            <div className="space-y-1.5">
                              {obs.topProductTypes.slice(0, 4).map((pt) => (
                                <div key={pt.productType} className="flex items-center gap-2 text-xs">
                                  <span className="w-32 truncate font-medium text-slate-700 capitalize">{pt.productType}</span>
                                  <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                                    <div className="h-full bg-indigo-600 rounded-full" style={{ width: `${pt.strengthScore}%` }} />
                                  </div>
                                  <span className="w-12 text-right font-semibold text-slate-800">{pt.strengthScore}/100</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {obs.aiInsights.length > 0 && (
                          <div className="bg-indigo-50/50 border border-indigo-100 rounded-xl p-3 space-y-1 text-xs text-slate-700">
                            <div className="font-bold text-indigo-900">Nhận định AI về Store:</div>
                            {obs.aiInsights.map((ins, i) => (
                              <div key={i}>• {ins}</div>
                            ))}
                          </div>
                        )}

                        <div className="border-t border-slate-100 pt-3 space-y-2.5">
                          <div className="text-xs font-bold text-slate-500 uppercase">Strategic DNA (Định hướng quản lý)</div>
                          <div className="grid grid-cols-2 gap-2.5 text-xs">
                            <label className="space-y-1">
                              <span className="text-slate-600 font-medium">Định vị</span>
                              <select
                                value={strat.positioning}
                                onChange={(e) =>
                                  handleUpdateStrategicDna(sp.storeId, {
                                    positioning: e.target.value as RndStoreStrategicDna["positioning"],
                                  })
                                }
                                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                              >
                                {["Premium", "Mass Market", "Personalized", "Gift", "Home Decor", "Niche Specialist"].map((p) => (
                                  <option key={p} value={p}>
                                    {p}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label className="space-y-1">
                              <span className="text-slate-600 font-medium">Mục tiêu chính</span>
                              <select
                                value={strat.primaryGoal}
                                onChange={(e) =>
                                  handleUpdateStrategicDna(sp.storeId, {
                                    primaryGoal: e.target.value as RndStoreStrategicDna["primaryGoal"],
                                  })
                                }
                                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                              >
                                <option value="profit">Tối ưu lợi nhuận</option>
                                <option value="volume">Tăng trưởng Volume</option>
                                <option value="expansion">Mở rộng danh mục</option>
                                <option value="brand_building">Xây thương hiệu</option>
                              </select>
                            </label>
                          </div>
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>
          )}

          {/* USER TAB 2: Ý TƯỞNG SẢN PHẨM */}
          {section === "concepts" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-2xl p-4">
                <div className="flex flex-wrap gap-2">
                  {[
                    { id: "all" as const, label: `Tất cả (${conceptItems.length})` },
                    { id: "old_new" as const, label: `Art Opportunity (${comboCounts.old_new})` },
                    { id: "new_old" as const, label: `Base Opportunity (${comboCounts.new_old})` },
                    { id: "new_new" as const, label: `Base + Art Opportunity (${comboCounts.new_new})` },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setComboFilter(f.id)}
                      className={`px-4 py-2 rounded-xl text-sm font-semibold border transition ${comboFilter === f.id
                        ? "bg-slate-900 text-white border-slate-900"
                        : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                        }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2.5 flex-wrap">
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Tìm tên phôi, art, ngách..."
                    className="px-3.5 py-2 rounded-xl border border-slate-200 text-sm w-60"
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
                        }}
                        className={`cursor-pointer bg-white rounded-2xl p-5 border transition hover:shadow-md flex flex-col justify-between gap-4 ${isReady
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
                              <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold border ${getBaseArtCombo(o).cls}`}>
                                {getBaseArtCombo(o).label}
                              </span>
                              <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold border ${getFulfillmentBadge(o).cls}`}>
                                {getFulfillmentBadge(o).label}
                              </span>
                              <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-800">
                                {getSpecificBaseName(o)}
                              </span>
                            </div>

                            <h3 className="text-lg font-bold text-slate-900 leading-snug">{o.title}</h3>
                            <div className="mt-2 space-y-1 text-[14px] text-slate-700">
                              <div className="truncate">
                                <strong className="text-slate-900">Phôi:</strong> {getSpecificBaseName(o)} ({o.storeHorizon === "H1" ? "Phôi cũ H1" : `Phôi mới ${o.storeHorizon}`})
                              </div>
                              <div className="truncate">
                                <strong className="text-slate-900">Art:</strong> {o.brief.artStyle} · {o.brief.palette}
                              </div>
                            </div>
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-3 bg-slate-50 rounded-xl p-3.5 text-center border border-slate-100">
                          <div>
                            <div className="text-xs text-slate-500">Thị trường</div>
                            <div className="text-lg font-bold text-slate-900 mt-0.5">
                              {(() => {
                                const s = o.evidence.present.directMarket?.totalMonthlySales ?? o.evidence.present.sourceMarket?.totalMonthlySales ?? null;
                                return s != null ? `${fmtInt(s)}/th` : "—";
                              })()}
                            </div>
                          </div>
                          <div>
                            <div className="text-xs text-slate-500">Keyword H10</div>
                            <div className="text-lg font-bold text-slate-900 mt-0.5">
                              {(() => {
                                const topSv = Math.max(0, ...(o.brief.keywords ?? []).map((k) => k.searchVolume ?? 0));
                                return topSv > 0 ? `${fmtInt(topSv)}/th` : "Chưa có H10";
                              })()}
                            </div>
                          </div>
                          <div>
                            <div className="text-xs text-slate-500">Nguồn sóng</div>
                            <div className="text-base font-bold text-indigo-700 mt-1">
                              {o.evidence.present.directMarket ? "Trực tiếp" : o.evidence.present.sourceMarket ? "Tham chiếu" : "Nội bộ"}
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
                            className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border ${ev.lifecycleStatus === "expired" || ev.lifecycleStatus === "late_season"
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
                  className={`px-4 py-2.5 text-sm font-semibold border-b-2 ${settingsTab === t.id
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
                            className={`flex items-start gap-3 p-3.5 rounded-xl border text-sm ${avail ? "bg-white border-slate-200 cursor-pointer" : "bg-slate-50 border-slate-200 opacity-75"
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
                                  className={`px-2 py-0.5 rounded-full text-xs font-bold ${avail ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"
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
            <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-start justify-between gap-4 bg-slate-50/70">
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`px-3 py-0.5 rounded-full text-xs font-bold border ${DECISION_META[selected.decisionStatus].cls}`}>
                    {DECISION_META[selected.decisionStatus].label}
                  </span>
                  <span className={`px-3 py-0.5 rounded-full text-xs font-bold border ${getBaseArtCombo(selected).cls}`}>
                    {getBaseArtCombo(selected).label}
                  </span>
                  <span className={`px-3 py-0.5 rounded-full text-xs font-bold border ${getFulfillmentBadge(selected).cls}`}>
                    {getFulfillmentBadge(selected).label}
                  </span>
                  {((selected.evidence.present.directMarket ?? selected.evidence.present.sourceMarket)?.marketWaveMetrics?.maturityLevel) && (
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                      {(selected.evidence.present.directMarket ?? selected.evidence.present.sourceMarket)?.marketWaveMetrics?.maturityLevel}
                    </span>
                  )}
                </div>
                <h3 className="text-xl font-bold text-slate-900 leading-snug">{selected.title}</h3>
              </div>

              <div className="flex items-center gap-2 shrink-0">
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
                  onClick={() => setShowHelpModal(true)}
                  className="p-2 rounded-xl text-slate-400 hover:text-indigo-600 hover:bg-slate-200/60"
                  title="Xem Flow AI R&D nghiên cứu"
                >
                  <HelpCircle className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  className="p-2 rounded-xl text-slate-500 hover:text-slate-800 hover:bg-slate-200/60"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="px-6 py-3 border-b border-slate-200 bg-white grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="flex items-baseline gap-2 min-w-0">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500 shrink-0">Phôi tiềm năng:</span>
                <span className="text-[15px] font-bold text-indigo-700 truncate">{getSpecificBaseName(selected)}</span>
              </div>
              <div className="flex items-baseline gap-2 min-w-0">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500 shrink-0">Art định hướng:</span>
                <span className="text-[15px] font-medium text-slate-800 leading-snug">{selected.brief.artStyle}</span>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-6 text-[16px]">
              <div className="space-y-6">
                {/* HÀNG 1 & 2: DATA NGÁCH / ĐỐI THỦ -> KEYWORD & SEARCH VOLUME H10 (FULL WIDTH THEO HÀNG) */}
                <div className="space-y-5">
                  <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-[15px] font-bold uppercase tracking-wider text-slate-700">
                        1. Data Ngách &amp; Đối thủ ({selected.evidence.present.directMarket ? "Trực tiếp" : "Tham chiếu"})
                      </div>
                      <div className="text-[16px] font-bold text-slate-900">
                        {selected.evidence.present.directMarket
                          ? `${fmtInt(selected.evidence.present.directMarket.totalMonthlySales)} sales/th`
                          : selected.evidence.present.sourceMarket
                            ? `${fmtInt(selected.evidence.present.sourceMarket.totalMonthlySales)} sales/th (tham chiếu)`
                            : "Chưa có dữ liệu"}
                      </div>
                    </div>
                    {(() => {
                      const refs = (
                        selected.evidence.present.directMarket?.refAsins ??
                        selected.evidence.present.sourceMarket?.refAsins ??
                        []
                      ).slice(0, 4);
                      if (refs.length === 0) {
                        return (
                          <div className="h-44 rounded-xl border border-dashed border-slate-200 bg-slate-50 flex items-center justify-center text-base text-slate-500">
                            Chưa có ảnh đối thủ trong kho Xray.
                          </div>
                        );
                      }
                      return (
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                          {refs.map((r) => (
                            <div key={r.asin} className="border border-slate-200 rounded-xl overflow-hidden bg-slate-50 flex flex-col">
                              <button
                                type="button"
                                onClick={() =>
                                  setPreviewImage({
                                    url: r.captureUrl || r.imageUrl || "",
                                    title: `${r.asin} · ${r.title}`,
                                  })
                                }
                                className="aspect-square bg-white overflow-hidden block w-full cursor-zoom-in"
                              >
                                <img
                                  src={r.captureUrl || r.imageUrl || ""}
                                  alt={r.asin}
                                  className="w-full h-full object-contain hover:scale-105 transition"
                                />
                              </button>
                              <div className="p-3 text-[15px]">
                                <div className="font-mono font-bold text-slate-900 truncate">{r.asin}</div>
                                <div className="text-slate-800 font-bold">
                                  {fmtInt(r.monthlySales)}/th
                                </div>
                                <div className="text-sm text-slate-500">{r.reviews ?? "—"} rv</div>
                              </div>
                            </div>
                          ))}
                        </div>
                      );
                    })()}
                    {(() => {
                      const dm = selected.evidence.present.directMarket;
                      const sm = selected.evidence.present.sourceMarket;
                      const m = dm ?? sm;
                      const mw = m?.marketWaveMetrics;
                      return (
                        <div className="space-y-2.5">
                          {mw && (
                            <div className="grid grid-cols-3 gap-2.5 text-center">
                              <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5">
                                <div className="text-xs text-slate-500">
                                  Base Market Sales ({mw.baseWave?.asins.length ?? 0} ASIN)
                                </div>
                                <div className="text-base font-bold text-slate-900">
                                  {mw.baseMarketSales != null ? `${fmtInt(mw.baseMarketSales)}/th` : "N/A"}
                                </div>
                              </div>
                              <div className="rounded-xl bg-emerald-50/60 border border-emerald-200 p-2.5">
                                <div className="text-xs text-emerald-800">Direct Niche Sales</div>
                                <div className="text-base font-bold text-emerald-900">
                                  {mw.directNicheSales != null ? `${fmtInt(mw.directNicheSales)}/th` : "N/A"}
                                </div>
                              </div>
                              <div className="rounded-xl bg-indigo-50/60 border border-indigo-200 p-2.5">
                                <div className="text-xs text-indigo-800">
                                  Art Wave Sales ({mw.artWave?.asins.length ?? 0} ASIN)
                                </div>
                                <div className="text-base font-bold text-indigo-900">
                                  {mw.artWaveSales != null ? `${fmtInt(mw.artWaveSales)}/th` : "N/A"}
                                </div>
                              </div>
                            </div>
                          )}
                          <div className="rounded-xl bg-slate-50 border border-slate-200 px-4 py-2.5 text-[15px] text-slate-800 space-y-1">
                            {mw?.waveId && (
                              <div className="flex flex-wrap items-center gap-2 pb-1">
                                <span className="font-mono text-xs px-2 py-0.5 rounded bg-slate-200 text-slate-800 font-bold">
                                  {mw.waveId}
                                </span>
                                <span className={`text-xs px-2.5 py-0.5 rounded-full font-bold border ${mw.maturityLevel === "L4" || mw.maturityLevel === "L3" ? "bg-emerald-50 text-emerald-800 border-emerald-200" : "bg-amber-50 text-amber-800 border-amber-200"}`}>
                                  {mw.maturityLabel}
                                </span>
                              </div>
                            )}
                            <div>
                              <strong>Chốt Bước 1 (Chốt Ngách &amp; Sóng):</strong>{" "}
                              {m
                                ? `Chọn ngách "${selected.niche}" trên nhóm "${selected.targetProductType}" (tín hiệu ${fmtInt(m.totalMonthlySales)} sales/th từ ${m.parentAsinsCount} Parent ASIN${m.newWinners > 0 ? `, có ${m.newWinners} mẫu mới <100 review` : ""}) để đưa sang Bước 2 kiểm chứng cầu tìm kiếm.`
                                : `Ghi nhận ngách "${selected.niche}" — chưa đủ dữ liệu ASIN đối thủ trực tiếp, cần quét thêm Xray/New Releases.`}
                            </div>
                            {mw && (
                              <div className="text-sm text-slate-700">
                                <strong>Occasion:</strong> {mw.levels.occasion} · <strong>Tăng trưởng:</strong> {mw.growthNote}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })()}
                  </div>

                  <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
                    <div className="flex items-center justify-between">
                      <div className="text-[15px] font-bold uppercase tracking-wider text-slate-700">
                        2. Keyword, Search Volume &amp; Xu hướng H10
                      </div>
                      <button
                        type="button"
                        onClick={() => handleVerifyConcept(selected.id)}
                        disabled={busyActionId === selected.id}
                        className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold inline-flex items-center gap-1.5"
                      >
                        <Search className="w-3.5 h-3.5" /> Đào H10
                      </button>
                    </div>
                    {(() => {
                      const kws = selected.brief.keywords ?? [];
                      const withSv = kws.filter((k) => (k.searchVolume ?? 0) > 0);
                      const totalSv = withSv.reduce((s, k) => s + (k.searchVolume ?? 0), 0);
                      const maxSv = withSv.length > 0 ? Math.max(...withSv.map((k) => k.searchVolume ?? 0)) : 0;
                      const trends = withSv.map((k) => k.searchVolumeTrend).filter((v): v is number => v != null);
                      const avgTrend = trends.length > 0 ? Math.round(trends.reduce((s, v) => s + v, 0) / trends.length) : null;
                      const maxTrend = trends.length > 0 ? Math.max(...trends) : null;
                      const comps = withSv.map((k) => k.competingProducts).filter((v): v is number => v != null && v > 0);
                      const minComp = comps.length > 0 ? Math.min(...comps) : null;
                      const sortedComps = [...comps].sort((a, b) => a - b);
                      const medComp = sortedComps.length > 0 ? sortedComps[Math.floor(sortedComps.length / 2)] : null;
                      const topBars = [...withSv].sort((a, b) => (b.searchVolume ?? 0) - (a.searchVolume ?? 0)).slice(0, 6);

                      if (withSv.length === 0) return null;
                      return (
                        <div className="space-y-3">
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                            <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 px-4 py-2.5">
                              <div className="text-xs font-bold uppercase text-indigo-700">Tổng SV H10 ({withSv.length} kw)</div>
                              <div className="text-xl font-bold text-slate-900">{fmtInt(totalSv)}/th</div>
                              <div className="text-xs text-slate-600">Cao nhất: {fmtInt(maxSv)}/th</div>
                            </div>
                            <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 px-4 py-2.5">
                              <div className="text-xs font-bold uppercase text-emerald-700">Xu hướng SV (30 ngày)</div>
                              <div className="text-xl font-bold text-slate-900">
                                {avgTrend != null ? `${avgTrend > 0 ? "+" : ""}${avgTrend}%` : "Chưa có dữ liệu"}
                              </div>
                              <div className="text-xs text-slate-600">
                                {maxTrend != null ? `Tăng mạnh nhất: ${maxTrend > 0 ? "+" : ""}${maxTrend}%` : "Bấm Đào H10 để lấy Trend"}
                              </div>
                            </div>
                            <div className="rounded-xl border border-amber-200 bg-amber-50/50 px-4 py-2.5">
                              <div className="text-xs font-bold uppercase text-amber-800">Mức độ cạnh tranh</div>
                              <div className="text-xl font-bold text-slate-900">
                                {medComp != null ? `Trung vị ${fmtInt(medComp)} SP` : "Chưa có dữ liệu"}
                              </div>
                              <div className="text-xs text-slate-600">
                                {minComp != null ? `Ngách nhẹ nhất: ${fmtInt(minComp)} SP` : "Chưa có số SP cạnh tranh"}
                              </div>
                            </div>
                          </div>
                          <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 space-y-2">
                            <div className="text-xs font-bold uppercase tracking-wider text-slate-600">
                              Phân bổ Search Volume &amp; Trend theo Top Keyword
                            </div>
                            {topBars.map((k, idx) => {
                              const pct = maxSv > 0 ? Math.max(4, Math.round(((k.searchVolume ?? 0) / maxSv) * 100)) : 4;
                              const tierLabel = k.tier === "base" ? "Base" : k.tier === "art" ? "Art" : "Niche";
                              return (
                                <div key={idx} className="grid grid-cols-12 items-center gap-2 text-sm">
                                  <div className="col-span-5 sm:col-span-4 truncate font-medium text-slate-800" title={k.term}>
                                    <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 mr-1.5">{tierLabel}</span>
                                    {k.term}
                                  </div>
                                  <div className="col-span-4 sm:col-span-5 bg-slate-200/80 rounded-full h-3 overflow-hidden">
                                    <div className="bg-indigo-600 h-full rounded-full" style={{ width: `${pct}%` }} />
                                  </div>
                                  <div className="col-span-3 flex items-center justify-end gap-2 font-mono text-xs">
                                    <span className="font-bold text-indigo-700">{fmtInt(k.searchVolume ?? 0)}</span>
                                    {k.searchVolumeTrend != null && (
                                      <span className={`font-bold ${k.searchVolumeTrend >= 0 ? "text-emerald-700" : "text-rose-600"}`}>
                                        {k.searchVolumeTrend > 0 ? "+" : ""}{k.searchVolumeTrend}%
                                      </span>
                                    )}
                                    {k.competingProducts != null && (
                                      <span className="text-slate-500 hidden sm:inline">· {fmtInt(k.competingProducts)} SP</span>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })()}
                    <div className="overflow-x-auto border border-slate-200 rounded-xl max-h-72 overflow-y-auto">
                      <table className="w-full text-[15px] text-left">
                        <thead className="bg-slate-50 text-slate-700 border-b border-slate-200 sticky top-0">
                          <tr>
                            <th className="px-3.5 py-2.5">Keyword</th>
                            <th className="px-3.5 py-2.5">Tầng</th>
                            <th className="px-3.5 py-2.5">SV/th</th>
                            <th className="px-3.5 py-2.5">Trend 30d</th>
                            <th className="px-3.5 py-2.5">Cạnh tranh</th>
                            <th className="px-3.5 py-2.5">IQ</th>
                            <th className="px-3.5 py-2.5">CPC</th>
                            <th className="px-3.5 py-2.5">Nguồn</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {selected.brief.keywords.map((kw, i) => {
                            const hasSv = (kw.searchVolume ?? 0) > 0;
                            const tierLabel = kw.tier === "base" ? "Base" : kw.tier === "art" ? "Art" : "Niche";
                            return (
                              <tr key={i}>
                                <td className="px-3.5 py-3 font-semibold text-slate-900">{kw.term}</td>
                                <td className="px-3.5 py-3 text-xs font-bold text-slate-700">{tierLabel}</td>
                                <td className="px-3.5 py-3 font-mono font-bold text-indigo-700">
                                  {kw.searchVolume != null ? fmtInt(kw.searchVolume) : "—"}
                                </td>
                                <td className="px-3.5 py-3 font-mono text-sm font-semibold">
                                  {kw.searchVolumeTrend != null ? (
                                    <span className={kw.searchVolumeTrend >= 0 ? "text-emerald-700" : "text-rose-600"}>
                                      {kw.searchVolumeTrend > 0 ? "+" : ""}{kw.searchVolumeTrend}%
                                    </span>
                                  ) : "—"}
                                </td>
                                <td className="px-3.5 py-3 font-mono text-slate-700">
                                  {kw.competingProducts != null ? `${fmtInt(kw.competingProducts)} SP` : "—"}
                                </td>
                                <td className="px-3.5 py-3 font-mono text-slate-700">
                                  {kw.iqScore != null ? fmtInt(kw.iqScore) : "—"}
                                </td>
                                <td className="px-3.5 py-3 font-mono text-slate-700">
                                  {kw.cpc != null && Number.isFinite(Number(kw.cpc)) ? `$${Number(kw.cpc).toFixed(2)}` : "—"}
                                </td>
                                <td className="px-3.5 py-3 text-sm font-semibold">
                                  <span className={`px-2 py-0.5 rounded-full text-xs border ${hasSv ? "bg-emerald-50 text-emerald-800 border-emerald-200" : "bg-slate-100 text-slate-600 border-slate-200"}`}>
                                    {hasSv ? "H10 Có SV ✓" : "Chưa có H10"}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    {(() => {
                      const kws = selected.brief.keywords ?? [];
                      const withSv = kws.filter((k) => (k.searchVolume ?? 0) > 0);
                      const baseCnt = withSv.filter((k) => k.tier === "base").length;
                      const nicheCnt = withSv.filter((k) => k.tier === "niche" || !k.tier).length;
                      const artCnt = withSv.filter((k) => k.tier === "art").length;
                      const totalSv = withSv.reduce((s, k) => s + (k.searchVolume ?? 0), 0);
                      const topSv = withSv.length > 0 ? Math.max(...withSv.map((k) => k.searchVolume ?? 0)) : 0;
                      const comps = withSv.map((k) => k.competingProducts).filter((v): v is number => v != null && v > 0);
                      const minComp = comps.length > 0 ? Math.min(...comps) : null;
                      const trendList = withSv.map((k) => k.searchVolumeTrend).filter((v): v is number => v != null);
                      const avgTrend = trendList.length > 0 ? Math.round(trendList.reduce((s, v) => s + v, 0) / trendList.length) : null;
                      const topKwTerm = withSv.length > 0 ? withSv.sort((a, b) => (b.searchVolume ?? 0) - (a.searchVolume ?? 0))[0].term : null;
                      return (
                        <div className="rounded-xl bg-indigo-50/60 border border-indigo-200 px-4 py-2.5 text-[15px] text-slate-800">
                          <strong>Chốt Bước 2 (Chốt Từ khóa &amp; Hướng Phôi):</strong>{" "}
                          {withSv.length > 0
                            ? `Chốt bám theo từ khóa cầu cao nhất "${topKwTerm}" (${fmtInt(topSv)} SV/th · tổng ${fmtInt(totalSv)} SV/th${avgTrend != null ? `, trend ${avgTrend > 0 ? "+" : ""}${avgTrend}%` : ""}${minComp != null ? `, cạnh tranh từ ${fmtInt(minComp)} SP` : ""}) → đủ cơ sở sang Bước 3 chốt phôi "${getSpecificBaseName(selected)}".`
                            : `Chưa chốt được hướng phôi từ H10 (${kws.length} từ khóa mới ở mức gợi ý) — bấm "Đào H10" để lấy Search Volume thật.`}
                        </div>
                      );
                    })()}
                  </div>
                </div>

                {/* HÀNG 3 & 4: CHỐT PHÔI CỤ THỂ + MOCKUP -> CHỐT ART + QUOTE + PHÂN TÍCH (FULL WIDTH THEO HÀNG) */}
                <div className="space-y-5">
                  <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col gap-4">
                    <div className="text-[15px] font-bold uppercase tracking-wider text-slate-700">
                      3. Chốt Phôi cụ thể &amp; Mockup
                    </div>
                    <div className="flex items-start gap-4">
                      <ConceptVisualBox
                        concept={selected}
                        size="sm"
                        generating={generatingImgId === selected.id}
                        onGenerate={() => handleGenerateImage(selected.id)}
                        onPreview={(url, title) => setPreviewImage({ url, title })}
                      />
                      <div className="min-w-0 space-y-2">
                        <div className="text-[15px] font-bold text-indigo-600">{getSpecificBaseName(selected)}</div>
                        <div className="text-xl font-bold text-slate-900 leading-snug">{selected.title}</div>
                        <div className="text-[15px] text-slate-600">
                          {selected.storeName ? `Store ${selected.storeName}` : "Toàn NCE"} · Ngách: {selected.niche}
                        </div>
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2.5 text-[16px] leading-relaxed">
                      <div>
                        <strong>Lý do chọn Phôi (từ SV &amp; Đối thủ):</strong>{" "}
                        {selected.brief.whyThisBase ||
                          (() => {
                            const topSv = Math.max(0, ...(selected.brief.keywords ?? []).map((k) => k.searchVolume ?? 0));
                            return topSv > 0
                              ? `Từ khóa H10 đạt ${fmtInt(topSv)} SV/th kết hợp tín hiệu thị trường trên phôi ${getSpecificBaseName(selected)}.`
                              : `Bám theo phôi ${getSpecificBaseName(selected)} đang có trong cụm đối thủ tham chiếu; cần kéo thêm SV H10 để đối chiếu các phôi thay thế.`;
                          })()}
                      </div>
                      <div><strong>Phôi &amp; Quy cách:</strong> {selected.brief.productionSpec}</div>
                      <div><strong>Hướng Art &amp; Khác biệt:</strong> {selected.brief.winningAngle}</div>
                      <div><strong>Bảng màu:</strong> {selected.brief.palette}</div>
                    </div>
                    <div className="rounded-xl bg-amber-50/70 border border-amber-200 px-4 py-2.5 text-[15px] text-slate-800 space-y-1">
                      <div><strong>Nhận xét Phôi:</strong> {getBaseArtCombo(selected).label} · Phôi {getSpecificBaseName(selected)} phù hợp với art {selected.brief.artStyle}.</div>
                      <div><strong>Kênh giao hàng (FBA/FBM):</strong> <span className="font-semibold">{getFulfillmentBadge(selected).label}</span> — {getFulfillmentBadge(selected).note}</div>
                    </div>
                  </div>

                  <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
                    <div className="text-[15px] font-bold uppercase tracking-wider text-slate-700">
                      4. Chốt Art, Quote &amp; Đánh giá nhu cầu
                    </div>
                    {(() => {
                      const ma = selected.brief.marketAssessment;
                      const items = [
                        { label: "Nhu cầu thị trường", text: ma?.demand ?? selected.evidence.present.summary },
                        { label: "Xu hướng tăng trưởng", text: ma?.growth ?? "Chưa có dữ liệu lịch sử Search Volume." },
                        { label: "Sức mua & Dải giá", text: ma?.purchasingPower ?? `Giá mục tiêu ${fmtMoney(selected.financials.targetPrice)}` },
                        { label: "Mức độ cạnh tranh", text: ma?.competition ?? "Chưa có số liệu review đối thủ trực tiếp." },
                        { label: "Xu hướng thiết kế", text: ma?.designTrend ?? selected.brief.artStyle },
                        { label: "Tính mùa vụ & Mở rộng", text: ma?.seasonality ?? selected.evidence.future.summary },
                      ];
                      return (
                        <ul className="space-y-2.5 text-[16px] text-slate-800 leading-relaxed">
                          {items.map((it, idx) => (
                            <li key={idx}>
                              <strong className="text-slate-950">• {it.label}:</strong> {it.text}
                            </li>
                          ))}
                        </ul>
                      );
                    })()}
                    <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 text-[15px] text-slate-900 space-y-1.5">
                      <div><strong>Nhận xét Art &amp; Đề xuất:</strong> {selected.brief.recommendedAction}</div>
                    </div>
                  </div>
                </div>

                {/* SHEET 3 & 4: GỢI Ý IDEA & BRIEF TRELLO 2026 */}
                <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-base font-bold text-slate-900">Gợi ý Triển khai &amp; Brief 2026 (Sheet 3–4)</div>
                      <div className="text-sm text-slate-600">
                        Công thức: <code>Idea = Proven Pattern ({selected.process2026?.idea.provenPatternCount ?? 0} refs) + Differentiated Angle</code>
                        {selected.process2026 ? ` · Test Scope: tối đa ${selected.process2026.idea.maxTestSkusAllowed} SKU` : ""}
                      </div>
                    </div>
                    <span className={`px-3 py-1 rounded-full text-xs font-bold border ${selected.process2026?.idea.formulaPass ? "bg-emerald-50 text-emerald-800 border-emerald-200" : "bg-amber-50 text-amber-800 border-amber-200"}`}>
                      {selected.process2026?.idea.formulaPass ? "Đủ 3–5 mẫu chứng minh + Khác biệt" : "Cần bổ sung 3–5 mẫu đối chứng"}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-[16px] leading-relaxed">
                    <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2">
                      <div className="font-bold text-slate-900">Art Direction &amp; Quy cách</div>
                      <p className="text-slate-700 leading-relaxed">{selected.brief.visualPrompt}</p>
                      <div><strong>Art Style:</strong> {selected.brief.artStyle} · <strong>Palette:</strong> {selected.brief.palette}</div>
                      <div><strong>Quy cách:</strong> {selected.brief.productionSpec}</div>
                    </div>
                    <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2">
                      <div className="font-bold text-slate-900">Quote gợi ý &amp; IP Note</div>
                      <ul className="list-disc pl-5 space-y-1 text-slate-700">
                        {selected.brief.quoteIdeas.map((q, i) => (
                          <li key={i}>{q}</li>
                        ))}
                      </ul>
                      <div className="pt-1 text-amber-900"><strong>IP/TM:</strong> {selected.brief.ipRiskNote}</div>
                    </div>
                  </div>

                  {selected.brief.designerBrief2026 && (
                    <div className="space-y-3 text-[16px] pt-1 leading-relaxed">
                      <div><strong>Success Cue (3 giây):</strong> {selected.brief.designerBrief2026.successCue3s}</div>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-3">
                          <div className="font-bold text-emerald-900 mb-1">Must Keep</div>
                          <ul className="list-disc pl-4 space-y-1 text-emerald-950">
                            {selected.brief.designerBrief2026.mustKeep.map((x, i) => <li key={i}>{x}</li>)}
                          </ul>
                        </div>
                        <div className="rounded-xl bg-indigo-50/70 border border-indigo-200 p-3">
                          <div className="font-bold text-indigo-900 mb-1">Must Change</div>
                          <ul className="list-disc pl-4 space-y-1 text-indigo-950">
                            {selected.brief.designerBrief2026.mustChange.map((x, i) => <li key={i}>{x}</li>)}
                          </ul>
                        </div>
                        <div className="rounded-xl bg-rose-50/70 border border-rose-200 p-3">
                          <div className="font-bold text-rose-900 mb-1">Avoid (IP / Copy)</div>
                          <ul className="list-disc pl-4 space-y-1 text-rose-950">
                            {selected.brief.designerBrief2026.avoid.map((x, i) => <li key={i}>{x}</li>)}
                          </ul>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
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
      {previewImage && (
        <div
          className="fixed inset-0 z-[70] bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPreviewImage(null)}
        >
          <div
            className="relative max-w-3xl max-h-[90vh] bg-white rounded-2xl overflow-hidden shadow-2xl flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 bg-slate-50">
              <div className="text-xs font-bold text-slate-800 truncate">{previewImage.title}</div>
              <button
                type="button"
                onClick={() => setPreviewImage(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200"
                title="Đóng (Esc)"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 overflow-auto flex items-center justify-center bg-slate-100">
              <img
                src={previewImage.url}
                alt={previewImage.title}
                className="max-h-[78vh] w-auto object-contain rounded-lg"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
