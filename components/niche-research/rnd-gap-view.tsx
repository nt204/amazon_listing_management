"use client";

// Tab "Cặp trống phôi × design" của AI R&D (API app/api/rnd/gaps, logic lib/rnd/gap-scout*.ts).
// Thẻ gợi ý: ảnh mẫu ngách + phôi đích, Phôi / Art do AI viết, số liệu do code dựng. Chi tiết: biểu đồ search volume
// theo tháng, số bán/ngày (Xray), ngách bán trên các phôi, ảnh chụp ô tìm kiếm Amazon làm minh chứng.
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowSquareOut,
  CheckCircle,
  Question,
  WarningCircle,
  CircleNotch as Loader2,
  MagicWand,
  ArrowsClockwise as RefreshCw,
  Gear,
  Sparkle,
  MagnifyingGlass as Search,
  X,
  XCircle,
} from "@phosphor-icons/react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { PRESET_VI, type ScoutPreset } from "@/lib/rnd/gap-config";
import { argumentSteps, GAP_KIND_VI } from "@/lib/rnd/gap-scout";
import type { GapDecision, GapDetail, GapIdea, GapListItem, GapRunSummary } from "@/lib/rnd/gap-store";
import { decodeEntities, ImageViewer } from "./product-columns";

type ViewItem = { src: string; alt: string; caption: string; download?: string };
/** Ảnh tham khảo của Amazon cỡ lớn để phóng to. */
const refItem = (a: { image: string; title: string; sales: number; salesBasis?: string }): ViewItem => ({
  src: thumb(a.image, 1200),
  alt: decodeEntities(a.title),
  caption: `${salesText(a)} đơn/tháng · ${decodeEntities(a.title)}`,
});

interface GapsResponse {
  run: GapRunSummary | null;
  running: GapRunSummary | null;
  lastFailed: GapRunSummary | null;
  items: GapListItem[];
  imageJobs: Record<string, ImageJob>;
  canRun: boolean;
}

type Filter = "all" | "Làm ngay" | "Chuẩn bị mùa" | "Để dành mùa sau" | "Theo dõi" | "make" | "skip";

const NICHE_COLOR = "#4f46e5";
const BASELINE_COLOR = "#d97706";
const fmt = (n: number | null | undefined) => (n == null ? "—" : Math.round(n).toLocaleString("en-US"));
const fmtDateTime = (iso: string) => new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const thumb = (url: string, size = 300) => url.replace(/\._[^/]*_\.(jpg|png)$/i, `._AC_UL${size}_.$1`);
const snapshotUrl = (id: string) => `/api/niche-research/snapshots/${id}`;
const gapImageUrl = (id: string) => `/api/rnd/gaps/images/${id}`;

/** Số bán kèm dấu nguồn: ≥ = nhãn "bought" (tối thiểu), ~ = ước thô từ số nhóm biến thể. */
const salesText = (a: { sales: number; salesBasis?: string }) =>
  `${a.salesBasis === "floor" ? "≥" : a.salesBasis === "rough" ? "~" : ""}${fmt(a.sales)}`;
const BASIS_VI: Record<string, string> = { xray: "Xray", asin: "SellerSprite 1 biến thể", floor: "nhãn bought", rough: "ước thô" };
function basisSummary(asins: Array<{ salesBasis?: string }>) {
  const counts = new Map<string, number>();
  for (const a of asins) counts.set(a.salesBasis ?? "cũ", (counts.get(a.salesBasis ?? "cũ") ?? 0) + 1);
  return [...counts].map(([k, n]) => `${n} ${BASIS_VI[k] ?? "SellerSprite (lượt cũ)"}`).join(" · ");
}
/** Hệ số Xray đã nhân vào số dự kiến; null = chưa kiểm Xray (số thô). Lượt cũ không lưu → tính lại như lúc chấm. */
const appliedVerify = (g: GapIdea): number | null => {
  const r = g.evidence.xray?.verifyRatio;
  return g.verifyApplied ?? (r != null ? Math.min(1.5, Math.max(0.1, r)) : null);
};
/** Chưa kiểm Xray → số dự kiến chưa xác minh. */
const noXray = (g: GapIdea) => appliedVerify(g) == null;
/** Ghi chú đối chiếu Xray: số dự kiến sau đối chiếu bằng bao nhiêu % số thô (mức giữa trước đối chiếu). */
function xrayNote(g: GapIdea) {
  const applied = appliedVerify(g);
  if (applied == null) return ", chưa đối chiếu số bán — số chưa xác minh";
  const x = g.evidence.xray;
  const bought = x?.bought ?? 0;
  const src = !bought ? "Xray" : bought >= (x?.checked ?? 0) ? "nhãn bought" : "Xray + nhãn bought";
  if (Math.abs(applied - 1) < 0.05) return `, ${src} xác nhận`;
  return `, sau đối chiếu ${src} = ${Math.round(applied * 100)}% số thô`;
}
/** Số dự kiến dựa trên gì (theo hướng). */
function estimateBasis(g: GapIdea) {
  if (g.kind === "deepen") return `Bằng mức giữa của các mẫu "${g.nicheLabel}" đang bán trên ${g.phoiLabel}`;
  if (g.kind === "emerging") return `Bằng mức giữa của các mẫu "${g.nicheLabel}" trên ${g.phoiLabel} (ít mẫu, số còn dao động)`;
  return `Bằng mức giữa của các mẫu "${g.nicheLabel}" ra trong 1 năm`;
}

const KIND_STYLE: Record<string, string> = {
  transfer: "bg-indigo-50 text-indigo-800 border-indigo-200",
  deepen: "bg-emerald-50 text-emerald-800 border-emerald-300",
  emerging: "bg-fuchsia-50 text-fuchsia-800 border-fuchsia-200",
};
/** Chip hướng + độ tin: "Chuyển phôi · Có căn cứ". Lượt cũ (không có kind) không hiện. */
function KindBadge({ idea }: { idea: GapIdea }) {
  if (!idea.kind) return null;
  const tip = idea.kind === "deepen"
    ? "Cặp chủ đề × phôi đang bán tốt — làm thêm art khác trên đúng cặp này"
    : idea.kind === "emerging"
      ? "Mẫu mới ra (≤ 90 ngày) đã bán nhanh — làm theo sớm, rủi ro cao hơn"
      : "Chủ đề đang bán chạy, phôi này còn trống — đưa chủ đề sang phôi này";
  return (
    <span title={idea.unverified?.length ? `${tip}. Chưa kiểm: ${idea.unverified.join(", ")}` : tip} className={`inline-flex px-3 py-1 rounded-full border text-sm font-semibold whitespace-nowrap ${KIND_STYLE[idea.kind]}`}>
      {GAP_KIND_VI[idea.kind]} · {idea.confidence === "proven" ? "Có căn cứ" : "Thử nghiệm"}
    </span>
  );
}

const LABEL_STYLE: Record<string, string> = {
  "Làm ngay": "bg-emerald-50 text-emerald-800 border-emerald-300",
  "Chuẩn bị mùa": "bg-amber-50 text-amber-900 border-amber-300",
  "Để dành mùa sau": "bg-indigo-50 text-indigo-800 border-indigo-200",
  "Theo dõi": "bg-slate-100 text-slate-700 border-slate-300",
};

function LabelBadge({ label }: { label: string }) {
  return <span className={`inline-flex px-3 py-1 rounded-full border text-sm font-semibold whitespace-nowrap ${LABEL_STYLE[label] ?? LABEL_STYLE["Theo dõi"]}`}>{label}</span>;
}

function DecisionButtons({ item, onDecide, busy }: { item: GapListItem; onDecide: (item: GapListItem, d: GapDecision | null) => void; busy: boolean }) {
  const btn = (d: GapDecision, label: string, Icon: typeof CheckCircle, on: string) => {
    const active = item.decision === d;
    return (
      <button
        type="button"
        disabled={busy}
        onClick={(e) => {
          e.stopPropagation();
          onDecide(item, active ? null : d);
        }}
        className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl border text-base font-semibold transition disabled:opacity-50 ${active ? on : "bg-white border-slate-300 text-slate-800 hover:bg-slate-50"}`}
        title={active ? "Bấm lần nữa để bỏ chọn" : undefined}
      >
        <Icon className="w-5 h-5" weight={active ? "fill" : "regular"} />
        {label}
      </button>
    );
  };
  return (
    <div className="flex gap-2">
      {btn("make", "Làm", CheckCircle, "bg-emerald-600 border-emerald-600 text-white")}
      {btn("skip", "Bỏ", XCircle, "bg-slate-700 border-slate-700 text-white")}
    </div>
  );
}

const STEP_STYLE = {
  ok: { Icon: CheckCircle, icon: "text-emerald-600", box: "border-emerald-200 bg-emerald-50/60", note: "Có số liệu ủng hộ" },
  warn: { Icon: WarningCircle, icon: "text-amber-600", box: "border-amber-300 bg-amber-50", note: "Cần lưu ý" },
  missing: { Icon: Question, icon: "text-slate-400", box: "border-slate-200 bg-slate-50", note: "Chưa có số liệu" },
} as const;

/** 4 bước lập luận dựng từ số thật — mỗi bước một ô, màu theo mức chắc chắn. */
function EvidenceTiles({ idea, twoColumns = false }: { idea: GapIdea; twoColumns?: boolean }) {
  const steps = argumentSteps(idea);
  return (
    <ol className={`grid sm:grid-cols-2 gap-3 ${twoColumns ? "" : "xl:grid-cols-4"}`}>
      {steps.map((step, i) => {
        const st = STEP_STYLE[step.status];
        return (
          <li key={step.title} className={`rounded-xl border p-3 ${st.box}`}>
            <div className="flex items-center gap-2 mb-1">
              <st.Icon className={`w-5 h-5 shrink-0 ${st.icon}`} weight="fill" aria-label={st.note} />
              <span className="text-sm font-bold text-slate-900">
                {i + 1}. {step.title}
              </span>
            </div>
            <div className="text-sm text-slate-700 leading-snug">{step.text}</div>
          </li>
        );
      })}
    </ol>
  );
}

type ImageJob = { generating: boolean; error?: string };

/** Ô kết quả: ảnh minh hoạ AI (hoặc nút tạo) + số đơn dự kiến của một mẫu. */
function IdeaPanel({ item, job, onGenerate }: { item: GapListItem; job: ImageJob | undefined; onGenerate: (item: GapListItem) => void }) {
  const g = item.idea;
  const image = item.images[0];
  const generating = Boolean(job?.generating);
  return (
    <div className="rounded-2xl border-2 border-emerald-300 bg-emerald-50 p-3 flex flex-col gap-3 min-w-0">
      <div className="text-base font-bold text-emerald-900">= Sản phẩm mới</div>
      <div className="relative aspect-square w-full rounded-xl bg-white border border-emerald-200 overflow-hidden flex items-center justify-center">
        {image ? (
          <a href={gapImageUrl(image.id)} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} title="Mở ảnh lớn">
            <img src={gapImageUrl(image.id)} alt={`Ảnh minh hoạ AI: ${g.nicheLabel} trên ${g.phoiLabel}`} className="w-full h-full object-contain" />
          </a>
        ) : (
          <div className="text-center px-4 text-[15px] text-slate-500">{generating ? "AI đang vẽ, khoảng 1 phút…" : "Chưa có ảnh minh hoạ"}</div>
        )}
        {generating && image && (
          <div className="absolute inset-0 bg-white/70 flex items-center justify-center text-[15px] text-slate-700">AI đang vẽ ảnh mới…</div>
        )}
      </div>
      <button
        type="button"
        disabled={generating}
        onClick={(e) => {
          e.stopPropagation();
          onGenerate(item);
        }}
        className="inline-flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-emerald-700 text-white text-base font-semibold hover:bg-emerald-800 disabled:opacity-60"
      >
        {generating ? <Loader2 className="w-5 h-5 animate-spin" /> : <MagicWand className="w-5 h-5" />}
        {image ? "Tạo ảnh khác" : "Tạo ảnh minh hoạ AI"}
      </button>
      {job?.error && <div className="text-sm text-rose-700">Lỗi tạo ảnh: {job.error}</div>}
      <div className="border-t border-emerald-200 pt-2">
        <div className="text-sm text-emerald-900">Dự kiến mỗi mẫu bán</div>
        <div className="text-3xl font-bold text-emerald-950 tabular-nums leading-tight" title={`${estimateBasis(g)}${xrayNote(g)}`}>
          {g.estimate != null ? `~${fmt(g.estimate)}` : "—"}
        </div>
        <div className="text-sm text-emerald-900">đơn/tháng{noXray(g) ? " · chưa đối chiếu số bán" : ""}</div>
      </div>
    </div>
  );
}

const Operator = ({ sign }: { sign: string }) => (
  <div className="hidden lg:flex items-center justify-center text-4xl font-light text-slate-400 select-none" aria-hidden>
    {sign}
  </div>
);

/** Design bán chạy + Phôi bán chạy = Sản phẩm mới. */
function EquationRow({ item, job, onGenerate }: { item: GapListItem; job: ImageJob | undefined; onGenerate: (item: GapListItem) => void }) {
  const g = item.idea;
  const blank = g.phoiTop[0];
  const designSales = g.nicheSales;
  const designs = g.nicheTop.slice(0, 4);
  const viewItems: ViewItem[] = [...designs.map(refItem), ...(blank ? [{ ...refItem(blank), caption: `Phôi bán chạy (chủ đề khác) · ${refItem(blank).caption}` }] : [])];
  const [view, setView] = useState<number | null>(null);
  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(0,2fr)_28px_minmax(0,1fr)_28px_minmax(0,1.15fr)]">
      <div className="rounded-2xl border border-indigo-200 bg-indigo-50 p-3 min-w-0">
        <div className="text-base font-bold text-indigo-900">Design &quot;{g.nicheLabel}&quot;</div>
        <div className="text-[15px] text-indigo-900 mb-2">
          {g.kind === "deepen" || g.kind === "emerging"
            ? `${g.cellAsins} mẫu trên phôi này · ${fmt(g.cellSales)} đơn/tháng`
            : `${fmt(designSales)} đơn/tháng · bán tốt trên ${g.provenPhoi.length} phôi khác`}
        </div>
        <div className="grid grid-cols-2 gap-2">
          {designs.map((a, i) => (
            <figure key={a.asin} className="bg-white rounded-xl border border-indigo-100 p-1">
              <button type="button" onClick={() => setView(i)} title="Bấm để phóng to" className="block w-full cursor-zoom-in">
                <img src={thumb(a.image)} alt={a.title} loading="lazy" className="w-full aspect-square object-contain rounded-lg" />
              </button>
              <figcaption className="text-sm text-slate-700 text-center tabular-nums">{salesText(a)} đơn/th</figcaption>
            </figure>
          ))}
        </div>
      </div>
      <Operator sign="+" />
      <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3 min-w-0 flex flex-col">
        <div className="text-base font-bold text-amber-950">Phôi {g.phoiLabel}</div>
        <div className="text-[15px] text-amber-950 mb-2">
          {g.phoiAsins != null ? `${fmt(g.phoiAsins)} mẫu · ${fmt(g.phoiSales)} đơn/tháng` : "Phôi bán nhiều nhất"}
        </div>
        {blank && (
          <figure className="bg-white rounded-xl border border-amber-200 p-1">
            <button type="button" onClick={() => setView(designs.length)} title="Bấm để phóng to" className="block w-full cursor-zoom-in">
              <img src={thumb(blank.image)} alt={blank.title} loading="lazy" className="w-full aspect-square object-contain rounded-lg" />
            </button>
            <figcaption className="text-sm text-slate-600 text-center">Bán chạy nhất (chủ đề khác)</figcaption>
          </figure>
        )}
      </div>
      <Operator sign="=" />
      <IdeaPanel item={item} job={job} onGenerate={onGenerate} />
      {view != null && viewItems[view] && (
        <ImageViewer title={`${g.nicheLabel} trên ${g.phoiLabel}`} items={viewItems} index={view} onIndex={setView} onClose={() => setView(null)} />
      )}
    </div>
  );
}

function AiText({ idea, withRisk = false }: { idea: GapIdea; withRisk?: boolean }) {
  if (!idea.ai) return null;
  const ai = idea.ai;
  const variants = ai.variants;
  const rows: Array<[string, React.ReactNode]> = variants
    ? [
      ["Phôi", ai.phoi],
      ["Art", variants.length ? <ArtVariants idea={idea} /> : "Chưa đủ mẫu đang bán để ghép art có căn cứ"],
      ["Tránh", ai.avoid ?? ""],
    ]
    : ai.change
      ? [["Phôi", ai.phoi], ["Giữ", ai.keep ?? ""], ["Đổi", ai.change], ["Tránh", ai.avoid ?? ""]]
      : [["Phôi", ai.phoi], ["Art", ai.art]];
  if (withRisk && ai.risk) rows.push(["Rủi ro", ai.risk]);
  return (
    <dl className="grid grid-cols-[minmax(0,1fr)] sm:grid-cols-[64px_minmax(0,1fr)] gap-x-3 gap-y-2 text-base rounded-xl bg-slate-50 border border-slate-200 p-3">
      {rows.filter(([, v]) => v).map(([k, v]) => (
        <Fragment key={k}>
          <dt className="font-bold text-slate-600">{k}</dt>
          <dd className="text-slate-900 leading-snug">{v}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

/** 3 biến thể art: mỗi phần ghi mẫu nguồn đang bán (ảnh nhỏ + số bán); cụm chữ kèm lượt tìm. */
function ArtVariants({ idea }: { idea: GapIdea }) {
  const sources = new Map((idea.ai?.sources ?? []).map((s) => [s.asin, s]));
  return (
    <ol className="space-y-3">
      {(idea.ai?.variants ?? []).map((v, i) => (
        <li key={i}>
          <div className="font-semibold">
            {i + 1}. {v.headline}
          </div>
          {(v.quote || v.searchPhrase) && (
            <div className="text-sm text-slate-600">
              {v.quote && <span className="italic">“{v.quote}”</span>}
              {v.searchPhrase && (
                <span className="ml-1">
                  · {v.phrase ? `“${v.phrase.keyword}” ${fmt(v.phrase.volume)} lượt tìm/tháng` : `“${v.searchPhrase}” chưa có lượt tìm`}
                </span>
              )}
            </div>
          )}
          <ul className="mt-1 space-y-1">
            {v.parts.map((p, j) => {
              const src = sources.get(p.asin);
              return (
                <li key={j} className="flex items-center gap-2 text-sm">
                  {src && <img src={thumb(src.image, 80)} alt={src.title} title={src.title} className="w-8 h-8 shrink-0 object-contain rounded border border-slate-200 bg-white" />}
                  <span className="min-w-0">
                    {p.what && <span className="text-slate-500">{p.what}: </span>}
                    {p.text}
                    {src && (
                      <span className="text-slate-500">
                        {" "}— mẫu {fmt(src.sales)}/th{src.onTarget ? "" : ` trên ${src.phoiLabel}`}
                      </span>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </li>
      ))}
    </ol>
  );
}

function CardHeader({ item, big = false }: { item: GapListItem; big?: boolean }) {
  const g = item.idea;
  return (
    <div className="flex-1 min-w-[220px]">
      <h3 className={`${big ? "text-2xl" : "text-xl"} font-bold text-slate-900 leading-tight`}>
        <span className="text-indigo-700">{g.nicheLabel}</span>
        <span className="text-slate-400 font-normal"> + </span>
        <span className="text-amber-800">{g.phoiLabel}</span>
      </h3>
      {shortTiming(g) && <div className="text-base text-slate-600 mt-1">{shortTiming(g)}</div>}
    </div>
  );
}

/** Dòng hạn ngắn cho hàng: "Lên mẫu trước dd/mm/yyyy"; "Làm ngay" thì không cần (nhãn đã nói). Đủ câu ở chi tiết. */
function shortTiming(g: GapIdea) {
  const due = g.timing.match(/lên mẫu trước (\d{2}\/\d{2}\/\d{4})/);
  if (due) return `Lên mẫu trước ${due[1]}`;
  return g.label === "Làm ngay" ? "" : g.timing;
}

/** Tag của card — tối đa 2, mỗi tag trả lời một câu: khi nào làm (luôn có, màu theo nhãn) · độ chắc (chỉ khi rủi ro).
 *  Hướng (Chuyển phôi / Đào sâu / Mới nổi) là cách hệ thống tìm ra ý tưởng → để ở trang chi tiết. */
function cardTags(g: GapIdea): Array<{ text: string; cls: string; tip: string }> {
  const tags = [{ text: shortTiming(g) || g.label, cls: LABEL_STYLE[g.label] ?? LABEL_STYLE["Theo dõi"], tip: g.timing }];
  const risk = g.confidence !== "proven" && g.kind ? "Thử nghiệm" : noXray(g) ? "Chưa kiểm Xray" : "";
  if (risk) {
    tags.push({
      text: risk,
      cls: "bg-amber-50 text-amber-900 border-amber-300",
      tip: risk === "Thử nghiệm" ? "Ít mẫu làm căn cứ — rủi ro cao hơn" : "Số dự kiến chưa đối chiếu Xray",
    });
  }
  return tags;
}

/** Dòng phụ: tên art mới ngắn (AI viết); lượt cũ chưa có thì cắt câu Đổi 1 dòng. Câu đầy đủ ở trang chi tiết. */
const ideaLine = (g: GapIdea) => g.ai?.headline || g.ai?.change || g.ai?.art || "";

/** Nút Làm / Bỏ gọn (chỉ biểu tượng) cho hàng trong danh sách. */
function DecisionIcons({ item, onDecide, busy }: { item: GapListItem; onDecide: (item: GapListItem, d: GapDecision | null) => void; busy: boolean }) {
  const btn = (d: GapDecision, label: string, Icon: typeof CheckCircle, on: string) => {
    const active = item.decision === d;
    return (
      <button
        type="button"
        disabled={busy}
        onClick={(e) => {
          e.stopPropagation();
          onDecide(item, active ? null : d);
        }}
        aria-label={label}
        title={active ? `${label} — bấm lần nữa để bỏ chọn` : label}
        className={`p-1.5 rounded-lg border transition disabled:opacity-50 ${active ? on : "bg-white border-slate-300 text-slate-700 hover:bg-slate-50"}`}
      >
        <Icon className="w-5 h-5" weight={active ? "fill" : "regular"} />
      </button>
    );
  };
  return (
    <div className="flex gap-1.5">
      {btn("make", "Làm", CheckCircle, "bg-emerald-600 border-emerald-600 text-white")}
      {btn("skip", "Bỏ", XCircle, "bg-slate-700 border-slate-700 text-white")}
    </div>
  );
}

/** Một card gợi ý: ảnh minh hoạ AI + 3 mẫu đang bán, cặp chủ đề + phôi, nhãn, một dòng ý tưởng, số dự kiến, nút.
 *  Giữ / Đổi / Tránh đầy đủ ở trang chi tiết. */
function GapRow({ item, job, onOpen, onDecide, onGenerate, busy }: { item: GapListItem; job: ImageJob | undefined; onOpen: () => void; onDecide: (item: GapListItem, d: GapDecision | null) => void; onGenerate: (item: GapListItem) => void; busy: boolean }) {
  const g = item.idea;
  const image = item.images[0];
  const generating = Boolean(job?.generating);
  const line = ideaLine(g);
  const [view, setView] = useState<number | null>(null);
  const samples = g.nicheTop.slice(0, 3);
  const viewItems: ViewItem[] = [
    ...(image ? [{ src: gapImageUrl(image.id), alt: `Ảnh minh hoạ AI: ${g.nicheLabel} trên ${g.phoiLabel}`, caption: "Ảnh minh hoạ AI (mẫu thử)", download: `${g.nicheLabel}-${g.phoiLabel}.png` }] : []),
    ...samples.map(refItem),
  ];
  return (
    <article
      className={`bg-white border rounded-2xl p-4 flex flex-col gap-3 ${item.decision === "skip" ? "opacity-60" : ""} ${item.decision === "make" ? "border-emerald-400 bg-emerald-50/30" : "border-slate-200"}`}
    >
      <div className="grid grid-cols-4 gap-2">
        <div className={`relative aspect-square rounded-xl overflow-hidden bg-slate-50 ${image ? "border-[3px] border-emerald-500 ring-4 ring-emerald-200 shadow-md shadow-emerald-200" : "border border-dashed border-slate-300"}`}>
          {image ? (
            <button type="button" onClick={() => setView(0)} title="Ảnh minh hoạ AI (mẫu thử) — bấm để phóng to" className="w-full h-full cursor-zoom-in">
              <img src={gapImageUrl(image.id)} alt={`Ảnh minh hoạ AI: ${g.nicheLabel} trên ${g.phoiLabel}`} className="w-full h-full object-cover" />
            </button>
          ) : (
            <button
              type="button"
              disabled={generating}
              onClick={() => onGenerate(item)}
              title="Tạo ảnh minh hoạ AI (khoảng 1 phút)"
              className="w-full h-full flex flex-col items-center justify-center gap-1 text-slate-500 text-xs font-semibold hover:bg-slate-100 disabled:opacity-80"
            >
              {generating ? <Loader2 className="w-5 h-5 animate-spin" /> : <MagicWand className="w-5 h-5" />}
              {generating ? "Đang vẽ…" : "Ảnh AI"}
            </button>
          )}
          {generating && image && (
            <span className="absolute inset-0 bg-white/70 flex items-center justify-center">
              <Loader2 className="w-5 h-5 animate-spin text-slate-600" />
            </span>
          )}
          <span className="absolute top-1 left-1 min-w-6 h-6 px-1 rounded-full bg-slate-900 text-white text-xs font-bold flex items-center justify-center tabular-nums">{item.rank}</span>
        </div>
        {samples.map((a, i) => (
          <figure key={a.asin} className="min-w-0">
            <button type="button" onClick={() => setView((image ? 1 : 0) + i)} title={`${a.title} — bấm để phóng to`} className="block w-full cursor-zoom-in">
              <img
                src={thumb(a.image, 200)}
                alt={a.title}
                loading="lazy"
                className="w-full aspect-square object-contain rounded-xl bg-white border border-slate-200 hover:border-slate-400"
              />
            </button>
            <figcaption className="text-xs text-slate-500 text-center tabular-nums mt-0.5">{salesText(a)}/th</figcaption>
          </figure>
        ))}
      </div>

      <div className="min-w-0">
        <button type="button" onClick={onOpen} className="text-left text-lg font-bold leading-snug hover:underline">
          <span className="text-indigo-700">{g.nicheLabel}</span>
          <span className="text-slate-400 font-normal"> trên </span>
          <span className="text-amber-800">{g.phoiLabel}</span>
        </button>
        {line && <p className={`mt-0.5 text-[15px] text-slate-700 leading-snug ${g.ai?.headline ? "" : "truncate"}`} title={g.ai?.change || line}>{line}</p>}
        <div className="mt-2 flex flex-wrap gap-1.5">
          {cardTags(g).map((t) => (
            <span key={t.text} title={t.tip} className={`px-2 py-0.5 rounded-full border text-xs font-semibold whitespace-nowrap ${t.cls}`}>{t.text}</span>
          ))}
        </div>
        {job?.error && <div className="text-sm text-rose-700">Lỗi tạo ảnh: {job.error}</div>}
      </div>

      <div className="mt-auto pt-3 border-t border-slate-100 flex items-center gap-3">
        <div className="mr-auto" title={`Dự kiến mỗi mẫu bán. ${estimateBasis(g)}${xrayNote(g)}`}>
          <span className="text-2xl font-bold text-slate-900 tabular-nums">{g.estimate != null ? `~${fmt(g.estimate)}` : "—"}</span>
          <span className="ml-1 text-sm text-slate-500">đơn/tháng/mẫu</span>
        </div>
        <DecisionIcons item={item} onDecide={onDecide} busy={busy} />
        <button type="button" onClick={onOpen} className="text-sm font-semibold text-indigo-700 hover:underline whitespace-nowrap">
          Chi tiết →
        </button>
      </div>
      {view != null && viewItems[view] && (
        <ImageViewer title={`${g.nicheLabel} trên ${g.phoiLabel}`} items={viewItems} index={view} onIndex={setView} onClose={() => setView(null)} />
      )}
    </article>
  );
}

function ChartBox({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 min-w-0">
      <div className="text-lg font-bold text-slate-900">{title}</div>
      {note && <div className="text-sm text-slate-500 mb-3">{note}</div>}
      {children}
    </div>
  );
}

const fmtK = (v: number) =>
  v >= 1_000_000 ? `${Math.round(v / 100_000) / 10}M` : v >= 1000 ? `${Math.round(v / 100) / 10}k` : String(v);

/** Có lượt tìm theo tháng của chính ngách (mùa chung loại sản phẩm quá rộng → không vẽ). */
const hasSeason = (d: GapDetail) => d.season.months.length > 0 && d.season.basis !== "baseline";
const peakMonth = (d: GapDetail) =>
  Number(d.season.months.reduce((best, m) => (m.volume > best.volume ? m : best), d.season.months[0]).month.slice(5));
function SeasonChart({ detail }: { detail: GapDetail }) {
  const { months, basis, keyword } = detail.season;
  // Mùa chung của cả loại sản phẩm quá rộng, không nói gì về ngách này → không vẽ
  if (!months.length || basis === "baseline") {
    return <div className="text-sm text-slate-500 py-8 text-center">Chưa có lượt tìm theo tháng của ngách này.</div>;
  }
  const name = basis === "related" ? `Keyword chứa "${keyword}"` : `"${keyword}"`;
  return (
    <ResponsiveContainer width="100%" height={260}>
      <LineChart data={months} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
        <CartesianGrid stroke="#eef0f3" vertical={false} />
        <XAxis dataKey="month" tick={{ fontSize: 13, fill: "#475569" }} tickFormatter={(m: string) => `${m.slice(5)}/${m.slice(2, 4)}`} minTickGap={16} />
        <YAxis tick={{ fontSize: 13, fill: "#475569" }} tickFormatter={fmtK} width={52} />
        <Tooltip formatter={(v) => [`${fmt(Number(v))} lượt`, name]} labelFormatter={(m) => `Tháng ${String(m).slice(5)}/${String(m).slice(0, 4)}`} />
        <Line type="linear" dataKey="volume" stroke={NICHE_COLOR} strokeWidth={2} dot={{ r: 3 }} />
      </LineChart>
    </ResponsiveContainer>
  );
}

/** Tiêu đề = kết luận: tổng lượt tìm của cụm keyword ngách (+ tháng đỉnh nếu có số theo tháng). */
function demandTitle(d: GapDetail) {
  const k = d.keywords;
  const peak = hasSeason(d) ? ` · đỉnh tháng ${peakMonth(d)}` : "";
  return k?.count ? `Nhu cầu tìm: ${fmtK(k.total)} lượt/tháng · ${k.count} keyword${peak}` : `Nhu cầu tìm: chưa có số${peak}`;
}
const demandNote = (d: GapDetail) =>
  hasSeason(d) ? "Lượt tìm/tháng: Helium 10 · theo tháng: SellerSprite" : "Lượt tìm/tháng: Helium 10";

function SearchDemand({ detail }: { detail: GapDetail }) {
  const k = detail.keywords;
  const table = k?.top.length ? (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-left text-slate-500">
          <th className="font-medium pb-1">Keyword</th>
          <th className="font-medium pb-1 text-right">Lượt tìm</th>
          <th className="font-medium pb-1 text-right">30 ngày</th>
          <th className="font-medium pb-1 text-right">Sản phẩm</th>
        </tr>
      </thead>
      <tbody>
        {k.top.map((r) => (
          <tr key={r.keyword} className="border-t border-slate-100">
            <td className="py-1 pr-2 text-slate-800">{r.keyword}</td>
            <td className="py-1 text-right tabular-nums">{fmt(r.searchVolume)}</td>
            <td className={`py-1 text-right tabular-nums ${r.trend == null ? "text-slate-400" : r.trend >= 0 ? "text-emerald-700" : "text-rose-700"}`}>
              {r.trend == null ? "—" : `${r.trend >= 0 ? "+" : ""}${Math.round(r.trend)}%`}
            </td>
            <td className="py-1 text-right tabular-nums text-slate-600">{r.competing == null ? "—" : fmt(r.competing)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  ) : (
    <div className="text-sm text-slate-500 py-8 text-center">Chưa có keyword của ngách này trong kho Helium 10.</div>
  );
  if (!hasSeason(detail)) return table;
  return (
    <div className="grid lg:grid-cols-2 gap-4">
      <SeasonChart detail={detail} />
      <div>{table}</div>
    </div>
  );
}

function PhoiBars({ idea }: { idea: GapIdea }) {
  const rows = [
    // Đào sâu / Mới nổi: phôi đích cũng nằm trong provenPhoi → chỉ vẽ một lần (dòng phôi đích)
    ...idea.provenPhoi.filter((p) => p.key !== idea.phoi).map((p) => ({ label: p.label, sales: p.sales, asins: p.asins, target: false })),
    { label: idea.phoiLabel, sales: idea.cellSales, asins: idea.cellAsins, target: true },
  ];
  const max = Math.max(...rows.map((r) => r.sales), 1);
  return (
    <div className="space-y-2">
      {rows.map((r) => (
        <div key={r.label} className="grid grid-cols-[minmax(0,200px)_minmax(0,1fr)_auto] items-center gap-3 text-base">
          <div className={`truncate ${r.target ? "font-bold text-indigo-700" : "text-slate-700"}`} title={r.label}>
            {r.target ? "→ " : ""}{r.label}
          </div>
          <div className="h-4 rounded-full bg-slate-100 overflow-hidden">
            <div className="h-full rounded-full" style={{ width: `${Math.max(1, (r.sales / max) * 100)}%`, background: r.target ? BASELINE_COLOR : NICHE_COLOR }} />
          </div>
          <div className="tabular-nums text-slate-700 text-right whitespace-nowrap">
            {fmt(r.sales)} · {r.asins} mẫu
          </div>
        </div>
      ))}
    </div>
  );
}

function EvidenceNumbers({ idea }: { idea: GapIdea }) {
  const e = idea.evidence;
  const items: Array<[string, string]> = [
    ["Keyword ngách (H10)", e.nicheKeyword ? `"${e.nicheKeyword.keyword}" · ${fmt(e.nicheKeyword.searchVolume)} lượt/tháng` : "Chưa có"],
    ["Sản phẩm cạnh tranh (keyword ngách)", fmt(e.nicheKeyword?.competingProducts)],
    ["Keyword cặp ghép (ngách + chất liệu)", e.comboKeyword ? `"${e.comboKeyword.keyword}" · ${fmt(e.comboKeyword.searchVolume)} lượt/tháng · ${fmt(e.comboKeyword.competingProducts)} sản phẩm` : "Chưa có số"],
    ["Sales ngách (riêng ASIN, listing ≤1 năm)", `${fmt(idea.nicheSales)}/tháng · ${fmt(idea.nicheAsins)} mẫu`],
    ["Nguồn số bán (top mẫu)", basisSummary(idea.nicheTop)],
    ["Xray mẫu mức giữa (số riêng ASIN)", e.xray?.xraySales != null ? `${fmt(e.xray.xraySales)}/tháng · ${e.xray.checked} ASIN` : "Chưa tra"],
    ["Đối chiếu Xray", appliedVerify(idea) != null
      ? `Xray ÷ số lúc ghép: ${e.xray?.verifyRatio != null ? `${Math.round(e.xray.verifyRatio * 100)}% (mức giữa từng mẫu)` : "—"} → số dự kiến = ${Math.round((appliedVerify(idea) ?? 1) * 100)}% số thô`
      : "Chưa kiểm — số dự kiến là số thô"],
    ["Đà 14 ngày", e.xray?.momentum != null ? `${e.xray.momentum >= 0 ? "+" : ""}${e.xray.momentum}%${e.season?.seasonal ? " (theo mùa, không tính điểm)" : ""}` : "—"],
    ["Mùa vụ", e.season ? `${e.season.seasonal ? "Theo mùa" : "Quanh năm"} · đỉnh tháng ${e.season.peakMonth} · đỉnh/TB ${e.season.peakToMean}×${e.season.basis === "baseline" ? ` (mùa chung ${idea.productType})` : e.season.basis === "related" ? " (keyword liên quan)" : ""}` : "Chưa có số"],
    ["Sức chứa phôi đích (cả thị trường)", `${fmt(idea.capacity ?? idea.expectedSales)} đơn/tháng — nếu design bán trên phôi này như mức chung của phôi`],
  ];
  return (
    <dl className="grid sm:grid-cols-2 gap-x-8 gap-y-3 text-base">
      {items.map(([k, v]) => (
        <div key={k} className="flex flex-col">
          <dt className="text-sm text-slate-500">{k}</dt>
          <dd className="text-slate-900">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function EvidenceShots({ idea, detail }: { idea: GapIdea; detail: GapDetail | null }) {
  const [viewer, setViewer] = useState<{ title: string; items: ViewItem[]; index: number } | null>(null);
  const groups = [
    { title: idea.kind === "deepen" || idea.kind === "emerging" ? `Mẫu "${idea.nicheLabel}" đang bán trên ${idea.phoiLabel}` : `Design "${idea.nicheLabel}" đang bán chạy`, asins: idea.nicheTop },
    { title: `Phôi ${idea.phoiLabel} đang bán chạy (chủ đề khác)`, asins: idea.phoiTop },
  ];
  return (
    <div className="space-y-4">
      {groups.map((group) => {
        const viewItems: ViewItem[] = group.asins.map((a) => {
          const shot = detail?.snapshots[a.asin]?.[0];
          return shot
            ? {
              src: snapshotUrl(shot.id),
              alt: decodeEntities(a.title),
              caption: `${a.asin} · Ảnh chụp lúc quét ${new Date(shot.capturedAt).toLocaleDateString("vi-VN")} · ${salesText(a)}/th`,
              download: `${a.asin}-snapshot.png`,
            }
            : refItem(a);
        });
        return (
          <div key={group.title}>
            <div className="text-base font-bold text-slate-900 mb-2">{group.title}</div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {group.asins.map((a, idx) => {
                const shot = detail?.snapshots[a.asin]?.[0];
                if (shot) {
                  return (
                    <div key={a.asin} className="border border-slate-200 rounded-xl p-2 bg-white flex flex-col">
                      <button
                        type="button"
                        onClick={() => setViewer({ title: group.title, items: viewItems, index: idx })}
                        title={`${decodeEntities(a.title)} — bấm để phóng to`}
                        className="block w-full cursor-zoom-in rounded-lg overflow-hidden bg-white"
                      >
                        <img
                          src={snapshotUrl(shot.id)}
                          alt={decodeEntities(a.title)}
                          loading="lazy"
                          className="w-full h-auto object-contain rounded-lg bg-white"
                        />
                      </button>
                      <div className="mt-auto pt-2 flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-slate-600 tabular-nums">
                          Chụp {new Date(shot.capturedAt).toLocaleDateString("vi-VN")}
                        </span>
                        <a
                          href={`https://www.amazon.com/dp/${a.asin}`}
                          target="_blank"
                          rel="noreferrer"
                          title={decodeEntities(a.title)}
                          className="inline-flex items-center gap-1 font-semibold text-indigo-700 hover:underline whitespace-nowrap"
                        >
                          Amazon
                          <ArrowSquareOut className="w-3 h-3" />
                        </a>
                      </div>
                    </div>
                  );
                }
                return (
                  <div key={a.asin} className="border border-slate-200 rounded-xl p-2 bg-white flex flex-col">
                    <a href={`https://www.amazon.com/dp/${a.asin}`} target="_blank" rel="noreferrer" title="Mở trang Amazon">
                      <img src={thumb(a.image, 400)} alt={a.title} loading="lazy" className="w-full aspect-square object-contain rounded-lg bg-white" />
                      <div className="mt-1.5 text-sm text-slate-800 line-clamp-2 hover:underline">{a.title}</div>
                    </a>
                    <div className="mt-1 text-sm text-slate-700 tabular-nums">
                      {salesText(a)}/th · ${a.price ?? "?"} · {fmt(a.reviews)} rv · {a.ageDays != null ? `${a.ageDays} ngày` : "?"}
                    </div>
                    <div className="mt-auto pt-1.5">
                      <span className="text-sm text-slate-400">{detail ? "Chưa có ảnh chụp" : "Đang tải ảnh chụp..."}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
      {viewer && viewer.items[viewer.index] && (
        <ImageViewer
          title={viewer.title}
          items={viewer.items}
          index={viewer.index}
          onIndex={(i) => setViewer((prev) => (prev ? { ...prev, index: i } : null))}
          onClose={() => setViewer(null)}
        />
      )}
    </div>
  );
}

function GapDetailModal({ item, runId, job, onClose, onDecide, onGenerate, busy }: { item: GapListItem; runId: string; job: ImageJob | undefined; onClose: () => void; onDecide: (item: GapListItem, d: GapDecision | null) => void; onGenerate: (item: GapListItem) => void; busy: boolean }) {
  const g = item.idea;
  const [detail, setDetail] = useState<GapDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const params = new URLSearchParams({ detail: "1", run: runId, niche: g.niche, phoi: g.phoi });
    fetch(`/api/rnd/gaps?${params}`)
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || "Không tải được chi tiết");
        setDetail(json);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [runId, g.niche, g.phoi]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-[60] bg-slate-900/40 flex justify-end" onClick={onClose}>
      <div className="w-full max-w-5xl h-full overflow-y-auto bg-slate-50 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-5 py-4 flex items-start gap-3">
          <CardHeader item={item} big />
          <LabelBadge label={g.label} />
          <KindBadge idea={g} />
          <DecisionButtons item={item} onDecide={onDecide} busy={busy} />
          <button type="button" onClick={onClose} className="p-2 rounded-lg hover:bg-slate-100" aria-label="Đóng">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-5 space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <EquationRow item={item} job={job} onGenerate={onGenerate} />
            <AiText idea={g} withRisk />
            <EvidenceTiles idea={g} twoColumns />
          </div>
          <details className="bg-white border border-slate-200 rounded-xl p-4">
            <summary className="cursor-pointer text-lg font-bold text-slate-900">Số liệu gốc</summary>
            <div className="text-sm text-slate-500 mt-1 mb-3">Số bán: Xray số riêng ASIN → SellerSprite (1 biến thể) → nhãn “bought” (tối thiểu) → số nhóm ÷ biến thể (thô). Lượt tìm: Helium 10 Magnet. AI không viết số.</div>
            <EvidenceNumbers idea={g} />
          </details>
          {error && <div className="text-sm text-rose-700">{error}</div>}
          {!detail ? (
            <div className="h-[200px] flex items-center justify-center"><Loader2 className="w-5 h-5 animate-spin text-slate-400" /></div>
          ) : (
            <ChartBox title={demandTitle(detail)} note={demandNote(detail)}>
              <SearchDemand detail={detail} />
            </ChartBox>
          )}
          <ChartBox title="Bán trên phôi nào" note="Đơn/tháng · cam = phôi gợi ý">
            <PhoiBars idea={g} />
          </ChartBox>
          <ChartBox title="Ảnh minh chứng" note="Bấm ảnh để mở Amazon">
            <EvidenceShots idea={g} detail={detail} />
          </ChartBox>
        </div>
      </div>
    </div>
  );
}

export function RndGapView({ onOpenSettings, onOpenHelp }: { onOpenSettings?: () => void; onOpenHelp?: () => void } = {}) {
  const [data, setData] = useState<GapsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [log, setLog] = useState<string[] | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/rnd/gaps", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Không tải được gợi ý");
      setData(json);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Tải lần đầu khi mở tab (setState sau fetch)
    void load();
  }, [load]);

  // Đang có lượt chạy / ảnh đang tạo → hỏi lại định kỳ
  const imageGenerating = Object.values(data?.imageJobs ?? {}).some((j) => j.generating);
  useEffect(() => {
    if (!data?.running && !imageGenerating) return;
    const timer = setInterval(() => void load(), imageGenerating ? 5_000 : 15_000);
    return () => clearInterval(timer);
  }, [data?.running, imageGenerating, load]);

  const keyOf = (i: GapListItem) => `${i.idea.niche}|${i.idea.phoi}`;
  const items = useMemo(() => (data?.items ?? []).filter((i) => !i.rejected), [data]);
  const rejected = useMemo(() => (data?.items ?? []).filter((i) => i.rejected), [data]);
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: items.length, make: 0, skip: 0 };
    for (const i of items) {
      c[i.idea.label] = (c[i.idea.label] ?? 0) + 1;
      if (i.decision) c[i.decision] += 1;
    }
    return c;
  }, [items]);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((i) => {
      if (filter === "make" || filter === "skip") {
        if (i.decision !== filter) return false;
      } else if (filter !== "all" && i.idea.label !== filter) return false;
      if (!q) return true;
      return [i.idea.nicheLabel, i.idea.phoiLabel, i.idea.ai?.art ?? "", i.idea.ai?.phoi ?? "", i.idea.ai?.keep ?? ""].some((t) => t.toLowerCase().includes(q));
    });
  }, [items, filter, query]);
  const openItem = openKey ? items.find((i) => keyOf(i) === openKey) ?? null : null;

  const decide = async (item: GapListItem, decision: GapDecision | null) => {
    const key = keyOf(item);
    setBusyKey(key);
    setData((d) => d && { ...d, items: d.items.map((i) => (keyOf(i) === key ? { ...i, decision } : i)) });
    try {
      const res = await fetch("/api/rnd/gaps", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "decide", niche: item.idea.niche, phoi: item.idea.phoi, decision }),
      });
      if (!res.ok) throw new Error((await res.json()).error || "Không lưu được");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      void load();
    } finally {
      setBusyKey(null);
    }
  };

  const generateImage = async (item: GapListItem) => {
    if (!data?.run) return;
    const key = keyOf(item);
    setData((d) => d && { ...d, imageJobs: { ...d.imageJobs, [key]: { generating: true } } });
    try {
      const res = await fetch("/api/rnd/gaps", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "image", run: data.run.id, niche: item.idea.niche, phoi: item.idea.phoi }),
      });
      if (!res.ok && res.status !== 409) throw new Error((await res.json()).error || "Không tạo được ảnh");
    } catch (e) {
      setData((d) => d && { ...d, imageJobs: { ...d.imageJobs, [key]: { generating: false, error: e instanceof Error ? e.message : String(e) } } });
    }
  };

  const [preset, setPreset] = useState<ScoutPreset>("balanced");
  const runNow = async () => {
    setStarting(true);
    try {
      const res = await fetch("/api/rnd/gaps", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "run", preset }) });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Không chạy được");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setStarting(false);
    }
  };

  const showLog = async (runId: string) => {
    const res = await fetch(`/api/rnd/gaps?log=${runId}`);
    const json = await res.json();
    setLog(json.log ?? []);
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-slate-600">
        <Loader2 className="w-6 h-6 animate-spin mr-2" /> Đang tải...
      </div>
    );
  }

  const run = data?.run;
  const FILTERS: Array<[Filter, string]> = [
    ["all", "Tất cả"], ["Làm ngay", "Làm ngay"], ["Chuẩn bị mùa", "Chuẩn bị mùa"], ["Để dành mùa sau", "Để dành mùa sau"], ["Theo dõi", "Theo dõi"], ["make", "Đã chọn làm"], ["skip", "Đã bỏ"],
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 bg-white border border-slate-200 rounded-2xl px-4 py-3">
        <Sparkle className="w-6 h-6 text-indigo-600 shrink-0" weight="fill" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <h2 className="text-lg font-bold text-slate-900">AI R&amp;D</h2>
            {onOpenHelp && (
              <button type="button" onClick={onOpenHelp} className="p-0.5 text-slate-400 hover:text-indigo-600" title="Hướng dẫn">
                <Question className="w-4 h-4" />
              </button>
            )}
          </div>
          <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-2">
            <span>
              {run
                ? `Lượt ${fmtDateTime(run.finishedAt ?? run.startedAt)}${run.preset ? ` · ${PRESET_VI[run.preset]}` : ""} · ${fmt(run.stats?.asinCount)} ASIN · ${fmt(run.stats?.candidates)} ý tưởng · ${fmt(run.stats?.verified)} kiểm chứng H10`
                : "Chưa có lượt nào."}
            </span>
            {run && (
              <button type="button" onClick={() => void showLog(run.id)} className="text-indigo-700 hover:underline">Nhật ký</button>
            )}
            {data?.running && (
              <span className="text-indigo-700 inline-flex items-center gap-1">
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Đang chạy (từ {fmtDateTime(data.running.startedAt)})
              </span>
            )}
            {data?.lastFailed && !data.running && (
              <span className="text-rose-700">
                Lượt {fmtDateTime(data.lastFailed.startedAt)} lỗi: {data.lastFailed.error}{" "}
                <button type="button" className="underline" onClick={() => void showLog(data.lastFailed!.id)}>Nhật ký</button>
              </span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2 max-sm:flex-wrap">
          {items.length > 0 && (
            <div className="relative w-52">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Tìm ngách, phôi, art..."
                className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-slate-200 text-sm"
              />
            </div>
          )}
          {data?.canRun && (
            <>
              <select
                value={preset}
                onChange={(e) => setPreset(e.target.value as ScoutPreset)}
                disabled={starting || Boolean(data.running)}
                className="px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-sm text-slate-700"
                title="Bộ ngưỡng cho lượt chạy mới"
              >
                {(Object.keys(PRESET_VI) as ScoutPreset[]).map((p) => (
                  <option key={p} value={p}>{PRESET_VI[p]}</option>
                ))}
              </select>
              <button
                type="button"
                disabled={starting || Boolean(data.running)}
                onClick={() => void runNow()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-sm font-semibold disabled:opacity-50"
                title="Chạy lại toàn bộ: ghép, tra Helium 10, AI viết gợi ý"
              >
                <RefreshCw className={`w-4 h-4 ${data.running ? "animate-spin" : ""}`} />
                Chạy lượt mới
              </button>
            </>
          )}
          {onOpenSettings && (
            <button type="button" onClick={onOpenSettings} className="p-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50" title="Cài đặt & Admin">
              <Gear className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {items.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {FILTERS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilter(id)}
              className={`px-3 py-1.5 rounded-lg text-sm font-semibold border ${filter === id ? "bg-slate-900 text-white border-slate-900" : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"}`}
            >
              {label} ({counts[id] ?? 0})
            </button>
          ))}
        </div>
      )}

      {error && <div className="bg-rose-50 border border-rose-200 text-rose-800 text-sm rounded-xl px-4 py-2">{error}</div>}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {visible.map((item) => (
          <GapRow
            key={keyOf(item)}
            item={item}
            job={data?.imageJobs?.[keyOf(item)]}
            onOpen={() => setOpenKey(keyOf(item))}
            onDecide={decide}
            onGenerate={generateImage}
            busy={busyKey === keyOf(item)}
          />
        ))}
      </div>
      {items.length > 0 && visible.length === 0 && <div className="text-sm text-slate-500 text-center py-10">Không có gợi ý khớp bộ lọc.</div>}

      {rejected.length > 0 && (
        <details className="bg-white border border-slate-200 rounded-xl p-4 text-sm text-slate-600">
          <summary className="cursor-pointer font-semibold">Bị loại {rejected.length} cặp (không làm được, phôi không tương thích, bản quyền)</summary>
          <ul className="mt-2 space-y-1">
            {rejected.map((i) => (
              <li key={keyOf(i)}>{i.idea.nicheLabel} → {i.idea.phoiLabel}: {i.idea.ai?.rejectReason}</li>
            ))}
          </ul>
        </details>
      )}

      {openItem && run && (
        <GapDetailModal
          item={openItem}
          runId={run.id}
          job={data?.imageJobs?.[keyOf(openItem)]}
          onClose={() => setOpenKey(null)}
          onDecide={decide}
          onGenerate={generateImage}
          busy={busyKey === keyOf(openItem)}
        />
      )}

      {log && (
        <div className="fixed inset-0 z-[60] bg-slate-900/40 flex items-center justify-center p-4" onClick={() => setLog(null)}>
          <div className="bg-white rounded-2xl max-w-3xl w-full max-h-[80vh] overflow-auto p-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-2">
              <div className="font-bold">Nhật ký lượt chạy</div>
              <button type="button" onClick={() => setLog(null)} aria-label="Đóng"><X className="w-5 h-5" /></button>
            </div>
            <pre className="text-xs whitespace-pre-wrap text-slate-700">{log.join("\n") || "(trống)"}</pre>
          </div>
        </div>
      )}
    </div>
  );
}
