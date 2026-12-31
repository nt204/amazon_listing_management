"use client";

// Màn AI R&D: báo cáo mới nhất của từng store (API app/api/rnd, số do lib/rnd/store-agent tính).
import { createContext, Fragment, useContext, useEffect, useId, useRef, useState } from "react";
import { CaretDownIcon, CaretLeftIcon, CircleNotchIcon, LightbulbIcon, ListChecksIcon, MagnifyingGlassIcon, PackageIcon, QuestionIcon, ScalesIcon, ShoppingCartIcon, StorefrontIcon, TagIcon, WarningIcon, type Icon } from "@phosphor-icons/react";
import { firstWords, freshTips, ideaSections, sourceText, splitIdeas, type AppIdea, type AppReport, type AppSample } from "@/lib/rnd/store-agent/app-report";
import { EDGE_SOURCE, iqOf, MATERIAL_VI, measured, soldText, STRONG_SALES, VERDICT_VI, type Demand, type DemandGroup, type DemandWord, type Gate, type IdeaDecision } from "@/lib/rnd/store-agent/core";
import { canDecide, samePair, type IdeaChoice } from "@/lib/rnd/store-agent/choice";
import type { DraftInfo } from "@/lib/rnd/store-agent/draft";
import { storeLabel } from "@/lib/rnd/store-agent/store-channel";
import type { ReportStore, VolumeShot } from "@/lib/rnd/store-agent/report-store";
import { factLines, PL_ROWS, planNote, planWhy, type Plan } from "@/lib/rnd/store-agent/phoi-facts";
import { fillable, filledPlan, phoiKey, type PhoiFill } from "@/lib/rnd/store-agent/phoi-fill";
import { laterOrders, lotText, noteLines, trialText } from "@/lib/rnd/store-agent/report";
import { LOW_DAYS, stockState, type StockAlert } from "@/lib/rnd/store-agent/stock";
import { CostForm } from "./rnd-cost-form";
import { ChoiceMark, DecisionBar } from "./rnd-decision";
import { DraftBar } from "./rnd-draft";
import { ReviewDetail, reviewId, ReviewSection, useReview, type Review } from "./rnd-review";
import { ExportButton } from "./rnd-export";
import { NEW_LISTING_DAYS } from "./product-grid";
import { cardCls, FilterSelect, json, NicheChristmasShell, pageCls, PageHeader, TZ } from "./scan-ui";

interface RndResponse { /** Có bản nháp chờ duyệt; isDraft = report đang là phần ý mới của bản nháp đó. */ draft: DraftInfo | null; isDraft: boolean; stores: ReportStore[]; storeId: string | null; report: AppReport | null; choices: IdeaChoice[]; fills: PhoiFill[]; shots: Record<string, VolumeShot>; /** "ngách|phôi" → ngày xét, của mục Để sau và Đã loại. */ reviewed?: Record<string, string> }

/** Từ khoá đã có ảnh chụp biểu đồ Helium 10. */
const Shots = createContext<Record<string, VolumeShot>>({});

/** Quyết định và số team điền đi kèm báo cáo, và chỗ nhận lại khi vừa lưu. */
interface Choices { storeId: string; choices: IdeaChoice[]; onSaved: (storeId: string, choices: IdeaChoice[]) => void; fills: PhoiFill[]; onFilled: (storeId: string, fills: PhoiFill[]) => void; /** Đang xem bản nháp: chưa chọn Làm / Bỏ, chưa điền giá. */ draft?: boolean }

const n = (v: number | null | undefined) => (v == null ? "–" : Math.round(v).toLocaleString("en-US"));
const money = (v: number | null | undefined, digits = 0) =>
  v == null ? "–" : `${v < 0 ? "−" : ""}$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
const day = (iso: string) => new Date(iso).toLocaleDateString("vi-VN", { timeZone: TZ });
/** Bản lập trước 28/12/2026 chưa ghi sẵn IQ: tính từ lượt tìm và số sản phẩm ngay trong bảng. */
const iqText = (iq: number | null | undefined) => (iq == null ? "chưa có" : n(iq));
const shortDay = (date: string | null) => (date ? date.slice(5).split("-").reverse().join("/") : "–");
const fullDay = (date: string | null) => (date ? date.split("-").reverse().join("/") : "–");
const idOf = (i: AppIdea) => `rnd-${`${i.direction}-${i.niche}-${i.phoi}`.replace(/[^a-z0-9]+/gi, "-")}`;
const ageText = (days: number | null) =>
  days == null ? "chưa rõ tuổi" : days <= 365 ? `${Math.max(1, Math.round(days / 30))} tháng tuổi` : `${(days / 365).toFixed(1)} năm tuổi`;
const thumb = (url: string) => url.replace(/\._[^/]*_\.(jpg|png)$/i, "._AC_UL400_.$1");

const NewTag = () => <span className="ml-1 align-super text-[9px]/[9px] font-bold text-red-600">NEW</span>;
const DECISION_ORDER: IdeaDecision[] = ["Nên làm", "Test nhỏ", "Chưa đủ căn cứ"];
const lastThree = (month: number) => (month > 3 ? `T${month - 2}–T${month}` : "3 tháng");
/** Khoảng ngày quét của các mẫu đang hiện; bản cũ không ghi từng mẫu thì dùng ngày quét chung. */
function scanText(samples: AppSample[], market: string | null): string | null {
  const days = samples.flatMap((a) => (a.scannedAt ? [a.scannedAt] : [])).sort();
  if (!days.length) return market && `Quét tới ${shortDay(market)}`;
  const [from, to] = [shortDay(days[0]), shortDay(days.at(-1)!)];
  return from === to ? `Quét ${from}` : `Quét ${from} – ${to}`;
}
const DateOf = ({ at }: { at?: string }) => at && <span className="ml-1.5 whitespace-nowrap text-[12px] text-slate-700">{day(at)}</span>;

/** Màu có nghĩa: xanh = đạt / nên làm, vàng = yếu / test nhỏ, đỏ = chưa đạt / rủi ro, xám = tham khảo. */
const GOOD = "bg-[#236E41] text-white";
const WARN = "bg-amber-400 text-amber-950";
const BAD = "bg-red-600 text-white";
const NEUTRAL = "bg-slate-200 text-slate-900";
const DECISION: Record<IdeaDecision, { card: string; pill: string }> = {
  "Nên làm": { card: "border-emerald-300 bg-emerald-50", pill: GOOD },
  "Test nhỏ": { card: "border-amber-300 bg-amber-50", pill: WARN },
  "Chưa đủ căn cứ": { card: "border-slate-300 bg-slate-100", pill: NEUTRAL },
};
const DECISION_TEXT: Record<IdeaDecision, string> = { "Nên làm": "text-[#236E41]", "Test nhỏ": "text-amber-900", "Chưa đủ căn cứ": "text-slate-700" };
const GATE: Record<Gate["state"], { card: string; pill: string; text: string }> = {
  pass: { card: "border-emerald-200 bg-emerald-50", pill: GOOD, text: "Đạt" },
  weak: { card: "border-amber-200 bg-amber-50", pill: WARN, text: "Yếu" },
  fail: { card: "border-red-200 bg-red-50", pill: BAD, text: "Chưa đạt" },
};
const INFO = { card: "border-slate-200 bg-white", pill: NEUTRAL, text: "Tham khảo" };
/** Mỗi mục một màu riêng để cuộn tới đâu biết đang đọc mục nào. */
const TONE = {
  plan: "border-emerald-200 bg-emerald-50 text-emerald-900", risk: "border-red-200 bg-red-50 text-red-900",
  store: "border-violet-200 bg-violet-50 text-violet-900", search: "border-sky-200 bg-sky-50 text-sky-900", amazon: "border-orange-200 bg-orange-50 text-orange-900",
  edge: "border-teal-200 bg-teal-50 text-teal-900", ref: "border-indigo-200 bg-indigo-50 text-indigo-900", cost: "border-fuchsia-200 bg-fuchsia-50 text-fuchsia-900",
};
/** Màu tiêu đề ba nhóm ở danh sách ý. */
const GROUP_TONE = { store: TONE.store, niche: TONE.search, phoi: TONE.amazon, cuu: TONE.store };
/** Kết luận rút gọn cho danh sách một dòng; câu đủ nằm ở phần chi tiết. */
const SHORT_LABEL: Record<string, string> = {
  "Nên thêm mẫu": "Thêm mẫu", "Có nhu cầu, thị trường nhỏ": "Thị trường nhỏ", "Store bán được, crawl có ít mẫu": "Crawl ít mẫu",
};

/** Cỡ chữ theo Accounting (13px) nhưng chữ gần đen, đậm ở số, kết luận và tiêu đề: người dùng chê chữ xám nhạt khó đọc. */
const headCls = "text-[14px]/[20px] font-bold text-slate-900";
const lineCls = "grid gap-x-6 gap-y-0.5 border-t border-slate-100 py-2 sm:grid-cols-[176px_minmax(0,1fr)]";

const Pill = ({ cls, children }: { cls: string; children: React.ReactNode }) => (
  <span className={`shrink-0 whitespace-nowrap rounded-md px-2 py-0.5 text-[12px]/[16px] font-semibold ${cls}`}>{children}</span>
);

/** Một mục của ý: thanh tiêu đề có màu, kèm kết quả chấm của chính mục đó. */
const Part = ({ title, icon: Mark, tone, gate, tag, date, help, children }: { /** Số liệu tính tới lúc nào. */ date?: string | null; title: string; icon: Icon; tone: keyof typeof TONE; gate?: Gate; /** Nhãn xám cho mục không chấm điểm. */ tag?: string; /** Nút hỏi ở góc phải; bảng giải thích thò ra ngoài khung nên khung không được cắt. */ help?: React.ReactNode; children: React.ReactNode }) => (
  <section className={`${cardCls} min-w-0 ${help ? "" : "overflow-hidden"}`}>
    <div className={`relative flex items-center gap-2 rounded-t-[7px] border-b px-4 py-2.5 text-[15px]/[20px] font-bold sm:px-5 ${TONE[tone]}`}>
      <Mark size={18} aria-hidden="true" className="shrink-0" />
      <h4 className="min-w-0 flex-1">{title}{date && <span className="ml-2 inline-block text-[12px]/[16px] font-medium">{date}</span>}</h4>
      {gate && <Pill cls={GATE[gate.state].pill}>{GATE[gate.state].text}</Pill>}
      {tag && <Pill cls={NEUTRAL}>{tag}</Pill>}
      {help}
    </div>
    <div className="px-4 py-4 sm:px-5">{children}</div>
  </section>
);

/** Các dòng đang mở trong một bảng; bấm lại thì đóng. */
function useOpenRows() {
  const [open, setOpen] = useState<string[]>([]);
  return { isOpen: (key: string) => open.includes(key), toggle: (key: string) => setOpen((now) => (now.includes(key) ? now.filter((k) => k !== key) : [...now, key])) };
}
/** Tên ở cột đầu, bấm vào để mở phần chi tiết ngay dưới dòng. */
const RowToggle = ({ open, onClick, children }: { open: boolean; onClick: () => void; children: React.ReactNode }) => (
  <button type="button" aria-expanded={open} onClick={onClick} className="group inline-flex items-center gap-1.5 rounded text-left font-medium text-slate-900 hover:text-sky-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700">
    <CaretDownIcon size={14} weight="bold" aria-hidden="true" className={`shrink-0 text-sky-700 transition-transform duration-150 motion-reduce:transition-none ${open ? "" : "-rotate-90"}`} />
    <span className="underline-offset-2 group-hover:underline">{children}</span>
  </button>
);
/** Phần mở ra rộng bằng khung nhìn thấy chứ không bằng cả bảng, nên trên điện thoại không phải vuốt ngang mới xem hết biểu đồ. */
const DetailRow = ({ span, children }: { span: number; children: React.ReactNode }) => (
  <tr><td colSpan={span} className="p-0"><div className="sticky left-0 w-[100cqw]">{children}</div></td></tr>
);
const scrollCls = "overflow-x-auto [container-type:inline-size]";
/** Ảnh chụp biểu đồ Search Volume trên trang Helium 10. Bấm vào ảnh để xem cỡ lớn, trên điện thoại chữ trong ảnh nhỏ. */
function shotOf(shots: Record<string, VolumeShot>, keyword: string) {
  const shot = shots[keyword];
  if (!shot) return undefined;
  const src = `/api/rnd/volume-shot?kw=${encodeURIComponent(keyword)}&v=${Date.parse(shot.at)}`;
  return (
    <a href={src} target="_blank" rel="noreferrer" className="mb-3 mt-1 block w-fit rounded-lg border border-slate-200 bg-white p-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} width={shot.width} height={shot.height} alt={`Biểu đồ lượt tìm "${keyword}" trên Helium 10, chụp ngày ${day(shot.at)}`} className="h-auto w-full max-w-[600px]" />
      <span className="block px-1 pt-1 text-[12px]/[16px] text-slate-700">Chụp {day(shot.at)}</span>
    </a>
  );
}

/** Bảng số: cột đầu là tên, các cột sau canh phải. Dòng có `detail` thì bấm vào tên để mở. */
function NumberTable({ head, rows, minWidth = "" }: { head: string[]; rows: Array<{ key: string; cells: React.ReactNode[]; detail?: React.ReactNode }>; minWidth?: string }) {
  const { isOpen, toggle } = useOpenRows();
  return (
    <div className={scrollCls}>
      <table className={`w-full ${minWidth} text-[12px]/[20px] tabular-nums sm:text-[13px]/[20px]`}>
        <thead className="text-[12px]/[16px] text-slate-700">
          <tr>{head.map((h, c) => <th key={h} className={`py-2 font-semibold ${c ? "pl-2 text-right sm:w-28 sm:whitespace-nowrap sm:pl-4" : "text-left"}`}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <Fragment key={r.key}>
              <tr className="border-t border-slate-100">
                {r.cells.map((cell, c) => <td key={head[c]} className={`py-2 ${c ? "whitespace-nowrap pl-2 text-right font-medium text-slate-900 sm:pl-4" : "font-medium text-slate-900"}`}>{!c && r.detail ? <RowToggle open={isOpen(r.key)} onClick={() => toggle(r.key)}>{cell}</RowToggle> : cell}</td>)}
              </tr>
              {r.detail && isOpen(r.key) && <DetailRow span={head.length}>{r.detail}</DetailRow>}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** "ornament sứ", "mug sứ"; nến thì chất liệu ghi trong dữ liệu là cái cốc đựng nên bỏ. */
const itemText = (a: AppSample) => [a.pt, a.pt === "candle" ? null : MATERIAL_VI[a.material ?? ""]].filter(Boolean).join(" ");
/** Số to trên thẻ: nhãn "50+ bought" của Amazon lên trước vì người đọc đối chiếu được ngay. Số cả nhóm biến thể thì nói rõ là cả nhóm và không tô xanh. */
function soldParts(a: AppSample): { value: string; unit: string; note?: string; group?: boolean } {
  if (a.bought) return { value: `${n(a.bought)}+`, unit: "bought/tháng", note: measured(a) && a.sales > a.bought ? `quét được ${n(a.sales)}` : undefined };
  if (a.group) return { value: n(a.group.sales), unit: "/tháng", note: (a.group.variations ?? 1) > 1 ? `cả nhóm ${a.group.variations} biến thể` : "số cả nhóm", group: true };
  return { value: `${a.basis === "rough" ? "~" : ""}${n(a.sales)}${a.basis === "floor" ? "+" : ""}`, unit: "/tháng" };
}

/** Thẻ mẫu, cùng kiểu với lưới ASIN bên Khám phá ngách (product-grid.tsx). Bấm thẻ mở trang Amazon. */
function SampleCard({ a }: { a: AppSample }) {
  const sold = soldParts(a);
  return (
    <a href={`https://www.amazon.com/dp/${a.asin}`} target="_blank" rel="noreferrer" title={a.title}
      className="flex h-full flex-col overflow-hidden rounded-xl border border-slate-200 bg-white transition-colors duration-150 hover:border-[#2D8952] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2D8952]">
      <div className="relative aspect-square w-full shrink-0 bg-white">
        {a.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={thumb(a.image)} alt="" loading="lazy" className="absolute inset-0 size-full object-contain p-1" />
        ) : <div className="absolute inset-0 bg-slate-100" />}
        {a.pt && <span className="absolute left-1.5 top-1.5 rounded-md bg-indigo-100 px-1.5 py-0.5 text-[12px]/[16px] font-semibold text-indigo-900">{itemText(a)}</span>}
        {a.price != null && <span className="absolute bottom-1.5 left-1.5 rounded-md bg-slate-900/85 px-1.5 py-0.5 text-[13px] font-bold tabular-nums text-white">{money(a.price, 2)}</span>}
        {a.age != null && a.age <= NEW_LISTING_DAYS && <span className="absolute bottom-1.5 right-1.5 rounded-md bg-emerald-600 px-1.5 py-0.5 text-[11px] font-bold text-white">Mới</span>}
      </div>
      <div className="flex flex-1 flex-col gap-1 border-t border-slate-100 p-2.5 text-[13px]/[18px]">
        <p className="tabular-nums">
          <span className={`text-[16px]/[22px] font-bold ${sold.group ? "text-slate-900" : "text-[#236E41]"}`}>{sold.value}</span>
          <span className="ml-1 text-[12px] font-medium text-slate-700">{sold.unit}{sold.note && `, ${sold.note}`}</span>
        </p>
        <p className="line-clamp-2 font-medium text-slate-900">{a.title}</p>
        <p className="tabular-nums text-slate-700">{a.reviews == null ? "Chưa rõ review" : `${n(a.reviews)} review`}</p>
        <p className="mt-auto flex flex-wrap items-center justify-between gap-x-2 pt-1 text-[12px]/[16px] text-slate-700">
          <span className="font-mono">{a.asin}</span>
          <span>{ageText(a.age)}</span>
        </p>
      </div>
    </a>
  );
}

function Samples({ samples }: { samples: AppSample[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? samples : samples.slice(0, 10);
  return (
    <>
      <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 min-[100rem]:grid-cols-5">
        {shown.map((a) => <li key={a.asin}><SampleCard a={a} /></li>)}
      </ul>
      {samples.length > 10 && (
        <button type="button" onClick={() => setAll(!all)} className="mt-3 font-medium text-[#236E41] hover:underline">
          {all ? "Thu gọn" : `Xem đủ ${samples.length} mẫu`}
        </button>
      )}
    </>
  );
}

/** So sức bán hiện tại của cặp với mẫu đứng đầu thị trường. */
function roomText(i: AppIdea) {
  const own = i.base.find((p) => p.niche === i.niche && p.phoi === i.phoi);
  const lead = i.samples.find(measured);
  return own && lead
    ? `Ba tháng gần nhất store bán ${n(own.recentQ / 3)} cái/tháng với ${own.skus} mẫu. Mẫu bán nhiều nhất đo được trên thị trường: ${soldText(lead)}.` : null;
}

/** Câu ở ô Giá. Bản lập trước 28/12/2026 chưa có giá theo phôi nên vẫn đọc giá theo ngách. */
function priceText(i: AppIdea) {
  const own = i.ownPrice == null ? "chưa có giá store để so" : `store bán ${money(i.ownPrice, 2)}`;
  const p = i.phoiPrice, phoi = `${i.phoi}${i.fbmOnly ? " FBM cá nhân hoá" : ""}`;
  if (p) {
    if (p.mid == null) return `Mới thấy ${p.count} mẫu ${phoi} bán tốt trên Amazon, chưa đủ để so giá${p.cheap ? ` (không tính ${n(p.cheap)} mẫu rẻ hơn nửa giá store)` : ""}; ${own}`;
    return `${p.scope === "niche" ? `${n(p.count)} mẫu ${phoi} cho ${i.niche}` : `Ngách này chưa đủ mẫu để so nên lấy mọi ngách: ${n(p.count)} mẫu ${phoi}`} bán tốt trên Amazon ${p.trimmed ? "phần lớn " : ""}từ ${money(p.low, 2)} tới ${money(p.high, 2)}, giá giữa ${money(p.mid, 2)}${i.fbmOnly && p.cheap > p.count ? `, chưa tính ${n(p.cheap)} mẫu rẻ hơn nửa giá store` : ""}; ${own}`;
  }
  if (i.marketPrice == null && i.anyPrice == null) return i.ownPrice == null ? "Chưa có giá để so" : `Store bán ${money(i.ownPrice, 2)}, chưa có giá thị trường để so`;
  return `${i.marketPrice == null ? "Giá giữa của các mẫu tìm thấy trên Amazon" : `Giá giữa của ${i.strong} mẫu bán tốt cùng ngách trên Amazon`} ${money(i.marketPrice ?? i.anyPrice, 2)}, ${own}`;
}

/** Giải thích ô Giá: lấy mẫu nào, tính ra sao, giá store từ đâu. */
function PriceWhy({ i, year, scanned }: { i: AppIdea; year: number; scanned: string | null }) {
  const p = i.phoiPrice;
  const pair = i.base.find((b) => b.niche === i.niche && b.phoi === i.phoi && b.price != null);
  const old = i.samples.filter((a) => a.price != null && (i.marketPrice == null || (measured(a) && a.sales >= STRONG_SALES)));
  const list = p ? p.list : old.slice(0, 8).sort((a, b) => a.price! - b.price!);
  const total = p ? p.count : old.length;
  return (
    <>
      <p className="font-bold">Giá này lấy thế nào{scanned && <span className="ml-2 font-medium text-slate-700">{scanned}</span>}</p>
      <p className="mt-1">
        {i.fbmOnly && "Chỉ xem hàng FBM có personalized hoặc custom. Giá trên Amazon là giá khởi điểm, khách chọn cỡ lớn hay thêm người thường trả cao hơn. "}
        {p?.scope === "niche" ? <>Lấy các mẫu <b>{i.phoi}</b> đúng ngách <b>{i.niche}</b>, bán từ {STRONG_SALES} cái/tháng. </>
          : p ? <>Ngách <b>{i.niche}</b> {p.near.length ? `mới có ${p.near.length} mẫu ${i.phoi}` : `chưa có mẫu ${i.phoi} nào`} bán từ {STRONG_SALES} cái/tháng{p.near.length > 0 && ` (${p.near.map((a) => money(a.price, 2)).join(", ")})`}, nên lấy mẫu <b>{i.phoi}</b> ở mọi ngách. Số này chỉ cho biết mặt bằng giá của phôi. </> : i.marketPrice != null ? <>Lấy các mẫu cùng ngách bán từ {STRONG_SALES} cái/tháng, có lẫn loại khác với phôi của store. </> : <>Chưa có mẫu nào đo được bán từ {STRONG_SALES} cái/tháng, nên lấy mọi mẫu tìm thấy. </>}
        {p && p.mid == null ? "Cần ít nhất 3 listing khác nhau mới so giá."
          : "Xếp theo giá rồi lấy số đứng giữa, không phải trung bình cộng, để một mẫu quá đắt hay quá rẻ không kéo lệch."}
        {p?.mid != null && p.trimmed && " Khoảng giá là của nửa số mẫu nằm giữa."}
      </p>
      {list.length > 0 && (
        <table className="mt-2 w-full tabular-nums">
          <thead className="text-[12px]/[16px] text-slate-700">
            <tr><th className="py-1 text-left font-semibold">{total > list.length ? `${list.length} mẫu bán nhiều nhất trong ${n(total)}` : "Mẫu"}</th><th className="py-1 pl-3 text-right font-semibold">Bán/tháng</th><th className="py-1 pl-3 text-right font-semibold">Giá</th></tr>
          </thead>
          <tbody>
            {list.map((a) => (
              <tr key={a.asin} className="border-t border-slate-100">
                <td className="w-full max-w-0 truncate py-1"><a href={`https://www.amazon.com/dp/${a.asin}`} target="_blank" rel="noreferrer" title={a.title} className="text-[#236E41] hover:underline">{a.title}</a></td>
                <td className="whitespace-nowrap py-1 pl-3 text-right">{n(a.sales)}{a.basis === "floor" ? "+" : ""}</td>
                <td className="whitespace-nowrap py-1 pl-3 text-right font-bold">{money(a.price, 2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {p && <p className="mt-2">Biến thể cùng listing, cùng giá tính một lần; khác giá thì tính riêng.{p.packs > 0 && ` Đã bỏ ${n(p.packs)} mẫu bán theo bộ nhiều cái.`}{p.cheap > 0 && ` Đã bỏ ${n(p.cheap)} mẫu rẻ hơn nửa giá store.`}</p>}
      {i.ownPrice != null && <p className="mt-2"><b>Store {money(i.ownPrice, 2)}:</b> doanh thu {year} chia số cái đã bán, {pair ? `đúng cặp này (${n(pair.q)} cái)` : "cộng mọi ngách trên phôi này"}.</p>}
    </>
  );
}

/** Câu có giải thích: di chuột, bấm hoặc Tab tới thì hiện bảng, Esc để đóng. Bảng nằm sát câu nên đưa chuột vào bấm link được. */
function Explained({ text, corner, children }: { text: React.ReactNode; /** Nút ở góc phải thanh tiêu đề; bảng canh theo thanh đó. */ corner?: boolean; children: React.ReactNode }) {
  // Mở về phía còn nhiều chỗ hơn, và không cao quá chỗ còn lại
  const [open, setOpen] = useState<{ up: boolean; room: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  const show = () => setOpen((now) => {
    if (now || !button.current) return now;
    const { top, bottom } = button.current.getBoundingClientRect();
    const below = window.innerHeight - bottom;
    const up = below < 420 && top > below;
    return { up, room: Math.max(160, (up ? top : below) - 24) };
  });
  const hide = () => setOpen(null);
  return (
    <div className={corner ? "-my-2.5 flex shrink-0 items-center self-stretch" : "relative mt-1.5"} onMouseEnter={show} onMouseLeave={hide}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) hide(); }} onKeyDown={(e) => { if (e.key === "Escape") hide(); }}>
      <button ref={button} type="button" aria-expanded={open != null} aria-controls={id} onFocus={show} onClick={show}
        className={`cursor-help focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2D8952] ${corner ? "flex items-center gap-1 py-1 text-[13px]/[20px] font-semibold" : "text-left font-medium text-slate-900 underline decoration-slate-400 decoration-dotted underline-offset-4"}`}>{text}</button>
      <div id={id} hidden={!open} className={`absolute right-0 z-40 w-full ${corner ? "text-[13px]/[20px] sm:max-w-[640px]" : "sm:min-w-[440px]"} ${open?.up ? "bottom-full pb-2" : "top-full pt-2"}`}>
        <div style={{ maxHeight: open?.room }} className="overflow-y-auto rounded-lg border border-slate-300 bg-white p-4 font-medium text-slate-900 shadow-lg">{children}</div>
      </div>
    </div>
  );
}

function seasonText(i: AppIdea) {
  if (!i.season) return "Chưa đủ số theo tháng để kết luận mùa.";
  const launch = !i.launch ? "" : i.launch.late ? ` Đã trễ mốc lên kệ ${i.launch.by}.` : ` Lên kệ trước tháng ${i.launch.by}.`;
  return `${i.season.seasonal ? "Theo mùa" : "Có người tìm quanh năm"}: "${i.seasonKeyword}" đỉnh tháng ${i.season.peakMonth} (${n(i.season.peak)} lượt), tháng thường ${n(i.season.usual)}.${launch}`;
}

/** Bản 1 không ghi căn cứ (undefined) nên in số như cũ. */
const usualText = (usual: number, basis?: "nam" | "uoc" | null) => (basis === null ? "chưa đủ 12 tháng" : `${basis === "uoc" ? "~" : ""}${n(usual)}`);
const DEMAND_VI = { pass: { cls: "bg-emerald-100 text-emerald-900", text: "Đạt" }, fail: { cls: "bg-amber-100 text-amber-900", text: "Chưa tới" }, unknown: { cls: NEUTRAL, text: "Chưa có số" } };
const verdictCls = (v: AppIdea["base"][number]["verdict"]) => (v === "win" ? "bg-emerald-100 text-emerald-900" : v === "win_weak" ? "bg-amber-100 text-amber-900" : "bg-slate-100 text-slate-900");

/** Một nhóm từ khoá: đã tìm chữ gì, từng từ được cộng, ngày tra, dòng cuối là tổng. Thu gọn thì vẫn ghi phần còn lại để cộng khớp. */
function DemandTable({ title, searched, list, group }: { title: string; searched: string; list: DemandWord[]; group?: DemandGroup }) {
  const [all, setAll] = useState(false);
  const { isOpen, toggle } = useOpenRows();
  const shots = useContext(Shots);
  const shown = all ? list : firstWords(list);
  const rest = list.slice(shown.length);
  const cell = "whitespace-nowrap py-1.5 pl-2 text-right sm:pl-4";
  return (
    <section className="mt-3 overflow-hidden rounded-lg border border-slate-200">
      <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 ${group ? "bg-sky-50" : "bg-slate-50"}`}>
        <h5 className={`${headCls} min-w-0 flex-1 basis-40`}>{title}</h5>
        {group && <span className="font-bold tabular-nums text-slate-900">{group.words ? n(group.total) : "chưa có số"} <span className="font-medium text-slate-700">/ cần {n(group.min)}</span></span>}
        {group && <Pill cls={DEMAND_VI[group.state].cls}>{DEMAND_VI[group.state].text}</Pill>}
      </div>
      <div className="px-3 pb-2 pt-2">
        <p className="font-medium text-slate-900">{searched}{group && !group.words && <span className="font-bold"> Kho chưa có từ nào như vậy.</span>}</p>
        {list.length > 0 && (
          <div className={scrollCls}>
          <table className="mt-1 w-full min-w-[520px] text-[12px]/[20px] font-medium tabular-nums text-slate-900 sm:text-[13px]/[20px]">
            <thead className="text-[12px]/[16px] text-slate-700">
              <tr>
                <th className="py-2 text-left font-semibold">Từ khóa</th>
                <th className="py-2 pl-2 text-right font-semibold sm:w-32 sm:pl-4">Lượt tìm/tháng</th>
                <th className="py-2 pl-2 text-right font-semibold sm:w-20 sm:pl-4">IQ</th>
                <th className="py-2 pl-2 text-right font-semibold sm:w-32 sm:pl-4">Sản phẩm</th>
                <th className="py-2 pl-2 text-right font-semibold sm:w-28 sm:pl-4">Ngày tra</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((w) => { const chart = shotOf(shots, w.keyword); return (
                <Fragment key={w.keyword}>
                <tr className="border-t border-slate-100">
                  <td className="py-1.5 [overflow-wrap:anywhere]">{chart ? <RowToggle open={isOpen(w.keyword)} onClick={() => toggle(w.keyword)}>{w.keyword}</RowToggle> : w.keyword}</td>
                  <td className={cell}>{n(w.volume)}</td><td className={cell}>{iqText(w.iq ?? iqOf(w.volume, w.products || null))}</td><td className={cell}>{n(w.products || null)}</td><td className={cell}>{fullDay(w.date)}</td>
                </tr>
                {chart && isOpen(w.keyword) && <DetailRow span={5}>{chart}</DetailRow>}
                </Fragment>
              ); })}
              {rest.length > 0 && (
                <tr className="border-t border-slate-100">
                  <td className="py-1.5">{n(rest.length)} từ khóa còn lại</td><td className={cell}>{n(rest.reduce((s, w) => s + w.volume, 0))}</td><td colSpan={3} />
                </tr>
              )}
              {group && (
                <tr className="border-t-2 border-slate-300 font-bold">
                  <td className="py-2">Cộng {n(group.words)} từ khóa</td><td className={cell}>{n(group.total)}</td><td colSpan={3} />
                </tr>
              )}
            </tbody>
          </table>
          </div>
        )}
        {list.length > 11 && (
          <button type="button" onClick={() => setAll(!all)} className="mt-1 font-medium text-[#236E41] hover:underline">{all ? "Thu gọn" : `Xem đủ ${n(list.length)} từ khóa`}</button>
        )}
      </div>
    </section>
  );
}
const quoted = (words: string[]) => words.map((w) => `“${w}”`).join(", ");
function DemandBlock({ demand }: { demand: Demand }) {
  const { item, gift, not } = demand.terms;
  const searched = (g: DemandGroup, words: string[]) => `Từ khóa có ${g.called.length > 1 ? "một trong các cụm " : ""}${quoted(g.called)}, đi cùng ${words.length > 1 ? "một trong các chữ" : "chữ"} ${quoted(words)}.${not.length ? ` Bỏ từ có ${quoted(not)}.` : ""}`;
  return (
    <div className="mb-4">
      <p className="font-medium text-slate-900">
        <span className="font-bold">Nguồn:</span> Helium 10{demand.to && `, tra từ ${fullDay(demand.from)} tới ${fullDay(demand.to)}`}. Tra vào mùa lễ thì số cao hơn ngày thường. Đạt một trong hai nhóm là đủ. Cách gọi ngách do AI chọn theo tiêu đề mẫu trên Amazon, chỉ ghi cách gọi có từ khóa thật.
      </p>
      <DemandTable title="Ngách + tên món" searched={searched(demand.item, item)} list={demand.item.list} group={demand.item} />
      <DemandTable title="Ngách + quà" searched={searched(demand.gift, gift)} list={demand.gift.list} group={demand.gift} />
      {demand.other.length > 0 && <DemandTable title="Đã tra nhưng không cộng" searched="Các từ này thiếu tên ngách, hoặc thiếu chữ gọi món và chữ tìm quà." list={demand.other} />}
    </div>
  );
}

/** Crawl bỏ hàng của mọi store nhà, nên cặp đang bán phải ghi tách hai bên, không thì đọc thành "Amazon không ai mua". */
function bothSides({ gates, base }: AppIdea): string {
  const month = gates.own.note.match(/Bán ([\d.,]+ cái trong 30 ngày[^.]*)/)?.[1] ?? `khoảng ${n(base.reduce((t, b) => t + b.recentQ, 0) / 3)} cái/tháng trong ba tháng gần nhất`;
  const { note } = gates.market;
  return `Của mình: bán ${month}. Người khác: ${note.charAt(0).toLowerCase()}${note.slice(1)}`;
}

/** Thứ tự đọc: kết luận → bốn điểm chấm → làm gì, rủi ro → số liệu làm chứng (store, khách tìm, Amazon). */
function IdeaDetail({ report, idea, fresh, team }: { fresh: boolean; report: AppReport; idea: AppIdea; team: Choices }) {
  // Gợi ý thêm sau ngày lập báo cáo mà không ghi ngày thì không mượn ngày của báo cáo
  const { sales, market } = idea.asOf ?? (idea.tip ? { sales: null, market: null } : { sales: report.openTo ?? null, market: report.marketDate });
  const selling = idea.direction === "hien_co" || idea.direction === "them_mau";
  // Cặp đang win mà ít người khác bán chạy thì không phải điểm trừ
  const marketInfo = selling && idea.gates.own.state === "pass" && idea.gates.market.state === "fail";
  const checks: Array<{ ask: string; icon: Icon; card: string; pill: string; text: string; found: string; why?: React.ReactNode }> = [
    { ask: "Store đã bán được chưa", icon: StorefrontIcon, ...GATE[idea.gates.own.state], found: idea.gates.own.note },
    { ask: "Khách có tìm không", icon: MagnifyingGlassIcon, ...GATE[idea.gates.search.state], found: idea.gates.search.note },
    idea.gates.crowd ? { ask: "Còn ít người bán không", icon: ShoppingCartIcon, ...GATE[idea.gates.crowd.state], found: idea.gates.crowd.note }
      : { ask: "Amazon có bán chạy không", icon: ShoppingCartIcon, ...(marketInfo ? INFO : GATE[idea.gates.market.state]), found: selling ? bothSides(idea) : idea.gates.market.note },
    { ask: "Giá", icon: TagIcon, ...INFO, found: priceText(idea), why: <PriceWhy i={idea} year={report.year} scanned={scanText(idea.samples, market)} /> },
  ];
  const room = roomText(idea);
  // Từ khoá gọi đúng tên món lên trước, từ khoá tìm quà chung cho ngách ở sau
  const keywords = [...idea.keywords].sort((a, b) => Number(b.close ?? false) - Number(a.close ?? false) || (a.close != null ? b.usual - a.usual || (b.volume ?? 0) - (a.volume ?? 0) : 0));
  const shots = useContext(Shots);
  const look = DECISION[idea.decision];
  // Gợi ý đời đầu không ghi ngày: để trống, không lấy ngày của báo cáo
  const studied = idea.tipAt ?? (idea.tip ? null : report.generatedAt);
  const choice = team.choices.find((c) => samePair(c, idea));
  return (
    <article className="space-y-3">
      <header className={`rounded-lg border px-4 py-4 sm:px-5 ${look.card}`}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h3 className="text-[18px]/[24px] font-bold text-slate-900">{idea.niche} × {idea.phoi}</h3>
          <Pill cls={look.pill}>{idea.label}</Pill>
          {idea.tip && !choice && (fresh ? <NewTag /> : <span className="text-[12px]/[16px] text-slate-700">Gợi ý</span>)}
          {studied && <span className="text-[12px]/[16px] text-slate-700">Nghiên cứu ngày {day(studied)}</span>}
          <ExportButton key={`${idea.niche}|${idea.phoi}`} storeId={team.storeId} niche={idea.niche} phoi={idea.phoi} draft={team.draft} />
        </div>
        <p className="mt-2 max-w-[88ch] text-[14px]/[22px] font-medium text-slate-900">{idea.reason}</p>
        {idea.source && idea.direction === "phoi_moi" && <p className="mt-1 text-[13px]/[20px] text-slate-700">{sourceText(idea.source)}</p>}
        {canDecide(idea) && !team.draft && <DecisionBar storeId={team.storeId} idea={idea} choice={choice} onSaved={team.onSaved} />}
      </header>
      <ul aria-label="Vì sao kết luận vậy" className="grid gap-3 sm:grid-cols-2 min-[1800px]:grid-cols-4">
        {checks.map((c) => (
          <li key={c.ask} className={`rounded-lg border px-4 py-3 ${c.card}`}>
            <p className="flex items-center gap-2 font-bold text-slate-900">
              <c.icon size={18} aria-hidden="true" className="shrink-0" />
              <span className="min-w-0 flex-1">{c.ask}</span>
              <Pill cls={c.pill}>{c.text}</Pill>
            </p>
            {c.why ? <Explained key={idOf(idea)} text={c.found}>{c.why}</Explained> : <p className="mt-1.5 font-medium text-slate-900">{c.found}</p>}
          </li>
        ))}
      </ul>
      {idea.edge && <EdgePart edge={idea.edge} />}
      {idea.plan.length > 0 && (
        <div className="grid items-start gap-3 xl:grid-cols-[3fr_2fr]">
          <Part title="Nên làm gì" icon={ListChecksIcon} tone="plan">
            <ol className="list-decimal space-y-1.5 pl-5 font-medium marker:font-bold marker:text-emerald-800">{idea.plan.map((p) => <li key={p}>{p}</li>)}</ol>
            {report.stopRule && <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 font-medium text-amber-950"><span className="font-bold">Khi nào dừng:</span> {report.stopRule}</p>}
          </Part>
          <Part title="Rủi ro" icon={WarningIcon} tone="risk"><p className="font-medium">{idea.risk}</p></Part>
        </div>
      )}
      {idea.cost && <CostPart idea={idea} cost={idea.cost} team={team} />}
      <Part title="Số bán của store" icon={StorefrontIcon} tone="store" date={`T1–T${report.lastMonth}/${report.year}${sales ? `, tới ${shortDay(sales)}` : ""}`} gate={idea.gates.own}>
        {idea.like && idea.like.tested > 0 && <LikeBlock like={idea.like} />}
        <NumberTable head={["Cặp gốc của store", "Kết quả", "Bán", "Lãi", "Lãi/cái", `Lãi ${lastThree(report.lastMonth)}`]}
          rows={idea.base.map((p) => ({ key: `${p.niche}|${p.phoi}`, cells: [
            `${p.niche} × ${p.phoi}`, <Pill key="v" cls={verdictCls(p.verdict)}>{VERDICT_VI[p.verdict]}</Pill>, n(p.q), money(p.profit), money(p.perItem, 2), money(p.recentProfit),
          ] }))} />
        {room && <div className={lineCls}><span className="font-semibold">Sức bán hiện tại</span><p>{room}</p></div>}
        <GroupLine report={report} idea={idea} kind="phoi" />
        <GroupLine report={report} idea={idea} kind="niche" />
      </Part>
      <Part title="Lượt tìm của khách" icon={MagnifyingGlassIcon} tone="search" gate={idea.gates.search}>
        {idea.demand && <DemandBlock demand={idea.demand} />}
        {idea.targets && (
          <div className="mb-4">
            <NumberTable head={["Mẫu nên thêm", "Tháng thường", ...(idea.gates.crowd ? ["Đang có người bán"] : []), `Mẫu bán từ ${STRONG_SALES}`]}
              rows={idea.targets.map((t) => ({ key: t.name, cells: [<><span className="font-bold">{t.name}:</span> {t.keyword}</>, usualText(t.usual, t.basis), ...(idea.gates.crowd ? [`${n(t.crowd ?? 0)} mẫu`] : []), n(t.strong)] }))} />
          </div>
        )}
        {!idea.demand && <NumberTable head={["Keyword (Helium 10)", "Tháng thường", "Lúc tra", "IQ", "Sản phẩm", "Ngày tra"]} minWidth="min-w-[560px]"
          rows={keywords.map((k) => ({ key: k.keyword, detail: shotOf(shots, k.keyword), cells: [
            k.keyword,
            usualText(k.usual, k.basis), n(k.volume), iqText(k.iq ?? iqOf(k.volume, k.competing)), n(k.competing), shortDay(k.fetchedAt),
          ] }))} />}
        {!idea.demand && keywords.some((k) => k.basis === "uoc") && (
          <p className="mb-2 mt-1 text-[12px]/[16px] text-slate-700">Dấu ~ là ước tính.</p>
        )}
        <div className={lineCls}>
          <span className="font-semibold">Mùa (SellerSprite{idea.seasonSpan && `, ${idea.seasonSpan.map((m) => m.split("-").reverse().join("/")).join(" tới ")}`})</span>
          <p>{seasonText(idea)}{idea.season && <span className="text-slate-700"> {idea.demand ? "SellerSprite đếm khác Helium 10 nên số không bằng bảng trên." : "Hai nguồn đếm khác nhau, cột tháng thường ở trên lấy số thấp hơn."}</span>}</p>
        </div>
      </Part>
      <Part title="Mẫu đang bán trên Amazon" icon={ShoppingCartIcon} tone="amazon" date={scanText(idea.samples, market)} gate={idea.gates.crowd ?? (marketInfo ? undefined : idea.gates.market)} tag={!idea.gates.crowd && marketInfo ? INFO.text : undefined}>
        <p>
          {idea.crowd != null && idea.gates.crowd
            ? `Hàng của người khác, không phải của store. Dữ liệu quét có ${n(idea.crowd)} mẫu cho ngách này tính mọi chất liệu, trong đó ${n(idea.listings)} mẫu ${idea.fbmOnly ? "FBM cá nhân hoá, " : ""}đúng chất liệu và cùng tầm giá với store. Amazon thật có nhiều hơn số quét được.`
            : `Hàng của người khác, không phải của store. Tìm thấy ${n(idea.listings)} mẫu${idea.fbmOnly ? " FBM có personalized hoặc custom" : ""}.`}
          {idea.excluded > 0 && ` Đã bỏ ${idea.excluded} mẫu khớp chữ nhưng không đúng loại.`}
        </p>
        <Samples samples={idea.samples} />
      </Part>
      {idea.refs && idea.refs.same.length + idea.refs.other.length > 0 && (
        <Part title="Tham khảo để redesign" icon={LightbulbIcon} tone="ref" date={scanText([...idea.refs.same, ...idea.refs.other], market)} tag="Không tính điểm">
          <p>
            Mẫu bán từ {STRONG_SALES} cái/tháng, để xem có vẽ lại lên {idea.phoi} được không. Giá vốn và lãi khác nên không đưa vào phần chấm ở trên.
          </p>
          {[{ title: "Cùng loại món, khác chất liệu hoặc ngách sát bên", list: idea.refs.same }, { title: "Phôi khác, đúng ngách này", list: idea.refs.other }].filter((g) => g.list.length > 0).map((g) => (
            <div key={g.title} className="mt-4 border-t border-slate-200 pt-3">
              <h5 className={headCls}>{g.title} <span className="font-medium text-slate-700">({g.list.length} mẫu)</span></h5>
              <Samples samples={g.list} />
            </div>
          ))}
        </Part>
      )}
    </article>
  );
}

/** Giải thích bảng P/L: số từ đâu, từng dòng tính ra sao. */
function PlanHelp({ plan }: { plan: Plan }) {
  const why = planWhy(plan);
  return why && (
    <Explained corner text={<>Cách tính <QuestionIcon size={18} weight="bold" aria-hidden="true" /></>}>
      <p>{why.intro}</p>
      <table className="mt-2 w-full">
        <thead className="text-[12px]/[16px] text-slate-700">
          <tr><th className="py-1 text-left font-semibold">Mỗi cái</th>{plan.cases.map((c) => <th key={c.kind} className="py-1 pl-3 text-left font-semibold">{c.label.split(",")[0]}</th>)}</tr>
        </thead>
        <tbody>
          {why.rows.map((r) => (
            <tr key={r.name} className="border-t border-slate-100 align-top">
              <th scope="row" className="py-1.5 text-left font-bold">{r.name}</th>
              {r.how.map((h, i) => <td key={plan.cases[i].kind} className="py-1.5 pl-3 tabular-nums">{h}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2">{why.note}</p>
    </Explained>
  );
}

/** Bảng P/L ít cột: rộng vừa đủ để số nằm sát tên dòng, theo số cột đang có. */
const PL_WIDTH = ["", "sm:max-w-[400px]", "sm:max-w-[560px]", "sm:max-w-[720px]"];
/** Mỗi cái lãi bao nhiêu, ai làm được phôi này, đặt trước ngày nào. Số lấy từ sổ kế toán, file sup của team và lô store đã nhập. */
function CostPart({ idea, cost, team }: { idea: AppIdea; cost: NonNullable<AppIdea["cost"]>; team: Choices }) {
  const facts = [...cost.lots.map(lotText), ...(cost.trial ? [trialText(cost.trial)] : [])];
  // Phôi mới chưa có giá vốn hoặc phí FBA thì để ô cho team điền, điền đủ là ra P/L
  const ask = canDecide(idea) ? fillable(idea) : [];
  const fill = team.fills.find((f) => f.phoi === phoiKey(idea.phoi));
  const plan = filledPlan(idea, fill);
  const cases = plan?.cases ?? [];
  const note = plan && planNote(plan);
  return (
    <Part title="Phôi và giá vốn" icon={PackageIcon} tone="cost" help={cases.length > 0 && <PlanHelp plan={plan!} />}>
      {ask.length > 0 && !team.draft && <CostForm key={`${fill?.at}`} storeId={team.storeId} phoi={idea.phoi} fbm={plan?.fbm} ask={ask} fill={fill} onSaved={team.onFilled} />}
      {cases.length > 0 && (
        <div className={PL_WIDTH[cases.length]}>
          <NumberTable head={["P/L mỗi cái", ...cases.map((c) => c.label)]}
            rows={PL_ROWS.map((r) => ({ key: r.name, cells: [plan?.fbm && r.name.startsWith("Phí Amazon") ? "Phí Amazon (hoa hồng)" : r.name, ...cases.map((c) => r.show(c))].map((cell, i) => (r.name === "Lãi mỗi cái" || r.name === "ROI" ? <span key={i} className="font-bold">{cell}</span> : cell)) }))} />
        </div>
      )}
      {note && <p className="mb-3 mt-1 max-w-[100ch] text-slate-700">{note}</p>}
      {cost.sups.length > 0 ? (
        <div className={`sm:max-w-[920px] ${cases.length || note ? "mt-3 border-t border-slate-200 pt-2" : ""}`}>
          <NumberTable minWidth="min-w-[720px]" head={["Sup", "Giá vốn/cái", "MOQ", "Cân nặng", "Kích thước", "Thời gian", "Cập nhật"]}
            rows={cost.sups.map((s, i) => ({ key: `${s.sup}|${s.name}|${i}`, cells: [
              <><span className="font-bold">{s.sup}:</span> {s.name}{s.status && s.status !== "Đang bán" && ` (${s.status.toLowerCase()})`}</>,
              money(s.price, 2), n(s.moq), s.weight ?? "–", s.size ?? "Chưa ghi", s.lead ?? "–", fullDay(s.updated),
            ] }))} />
        </div>
      ) : <p className="font-medium">File sup chưa có phôi này.</p>}
      {facts.length > 0 && <ul className="mt-2 space-y-1 border-t border-slate-100 pt-2 font-medium">{facts.map((f) => <li key={f}>{f}</li>)}</ul>}
      {cost.facts && (
        <dl className="mt-3 space-y-1.5 border-t border-slate-100 pt-3">
          {factLines(cost.facts).map((l) => (
            <div key={l.name} className="sm:grid sm:grid-cols-[150px_1fr] sm:gap-3">
              <dt className="font-bold text-slate-900">{l.name}</dt>
              <dd className="max-w-[100ch] font-medium text-slate-900">{l.text.charAt(0).toUpperCase() + l.text.slice(1)}</dd>
            </div>
          ))}
        </dl>
      )}
    </Part>
  );
}

/** Đã có người bán thì khách mua của mình vì gì: viết từ ảnh mẫu bán chạy và lời khách chê. */
function EdgePart({ edge }: { edge: NonNullable<AppIdea["edge"]> }) {
  const rows = [["Mẫu đang bán trông thế nào", edge.seen], ["Còn thiếu hoặc bị chê gì", edge.gap], ["Mẫu của mình khác ở đâu", edge.ours], ["Vì sao khách trả giá của store", edge.worth]];
  return (
    <Part title="Mẫu của mình khác gì" icon={ScalesIcon} tone="edge">
      <dl className="grid gap-x-8 gap-y-3 md:grid-cols-2">
        {rows.map(([ask, answer]) => <div key={ask}><dt className="font-bold text-slate-900">{ask}</dt><dd className="mt-0.5 font-medium">{answer}</dd></div>)}
      </dl>
      {edge.quotes && edge.quotes.length > 0 && (
        <div className="mt-3 border-t border-slate-200 pt-3">
          <p className="font-bold text-slate-900">Lời khách trên Amazon về hàng cùng loại</p>
          <ul className="mt-1 space-y-1">
            {edge.quotes.map((c) => (
              <li key={c.text}>“{c.text}” <a href={`https://www.amazon.com/dp/${c.asin}`} target="_blank" rel="noreferrer" className="font-medium text-[#236E41] hover:underline">{c.title ?? c.asin}</a></li>
            ))}
          </ul>
        </div>
      )}
      <p className="mt-3 text-[12px]/[16px] text-slate-700">{EDGE_SOURCE}</p>
    </Part>
  );
}

/** Mọi ngách (hoặc mẫu) cùng kiểu store đã làm trên phôi này, nêu cả thứ không win. */
function LikeBlock({ like }: { like: NonNullable<AppIdea["like"]> }) {
  const isWin = (m: (typeof like.members)[number]) => m.verdict.startsWith("win");
  const groups = [
    { label: "Win", list: like.members.filter(isWin) },
    { label: "Không win", list: like.members.filter((m) => !isWin(m)) },
  ].filter((g) => g.list.length);
  return (
    <div className="mb-4 space-y-2">
      <p className="font-bold text-slate-900">Cùng kiểu “{like.name}”: win {like.win}/{like.tested}, lãi giữa {money(like.medianProfit)}</p>
      {groups.map((g) => (
        <div key={g.label} className="grid gap-x-3 gap-y-1 sm:grid-cols-[72px_minmax(0,1fr)]">
          <span className="font-semibold">{g.label}</span>
          <ul className="flex flex-wrap gap-1.5">
            {g.list.map((m) => <li key={m.name} className={`rounded-md px-2 py-0.5 text-[12px]/[16px] font-medium tabular-nums ${isWin(m) ? "bg-emerald-100 text-emerald-950" : m.profit > 0 ? "bg-amber-100 text-amber-950" : "bg-red-100 text-red-950"}`}>{m.name} <span className="font-bold">{money(m.profit)}</span></li>)}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** Thành tích của phôi (hoặc ngách) ở store; phôi/ngách gốc của ý mới thì kèm nơi đang win và hợp với ai. */
function GroupLine({ report, idea, kind }: { report: AppReport; idea: AppIdea; kind: "phoi" | "niche" }) {
  const { tested, win } = idea.record[kind];
  const isRoot = (idea.direction === "phoi_moi" || idea.direction === "ghep_win" ? "niche" : "phoi") === kind && idea.direction !== "hien_co" && idea.direction !== "them_mau";
  if (!tested && !isRoot) return null;
  const name = isRoot ? idea.group : idea[kind];
  const other = kind === "phoi" ? "niche" : "phoi";
  const wins = report.wins.filter((w) => w[kind] === name);
  const portrait = isRoot && kind === "phoi" ? report.phoi.find((p) => p.phoi.trim().toLowerCase() === name) : undefined;
  return (
    <div className={lineCls}>
      <span className="font-semibold">{kind === "phoi" ? "Phôi" : "Ngách"} {name}</span>
      <div className="max-w-[88ch] space-y-1">
        <p>
          {tested > 0 && `Win ${win}/${tested} ${kind === "phoi" ? "ngách" : "phôi"} đã thử ở store này. `}
          {isRoot && (wins.length ? `Đang win ở ${wins.slice(0, 6).map((w) => `${w[other]} (lãi ${money(w.profit)})`).join(", ")}${wins.length > 6 ? ` và ${wins.length - 6} cặp nữa` : ""}.` : "Chưa có cặp nào đang win.")}
        </p>
        {portrait && <><p>{portrait.why}</p><FitText portrait={portrait} /></>}
      </div>
    </div>
  );
}

const FitText = ({ portrait }: { portrait: AppReport["phoi"][number] }) => (
  <p><span className="font-bold text-slate-900">Hợp:</span> {portrait.fit.join(", ")}. <span className="font-bold text-slate-900">Không hợp:</span> {portrait.unfit.join(", ")}.</p>
);

function IdeaList({ split, fresh, review, choices, current, onOpen }: { split: ReturnType<typeof splitIdeas>; fresh: Set<AppIdea>; review: Review | null; choices: IdeaChoice[]; current: string; onOpen: (id: string) => void }) {
  // Nên làm trước, Test nhỏ sau; cùng nhãn thì ý mới đứng trước. "Store đang bán" giữ thứ tự theo lãi
  const rank = (i: AppIdea) => DECISION_ORDER.indexOf(i.decision) * 2 + (fresh.has(i) ? 0 : 1);
  const sections = ideaSections(split.main).map((s) => (s.key === "store" ? s : { ...s, ideas: [...s.ideas].sort((a, b) => rank(a) - rank(b)) }));
  // Vừa bấm đứng đầu, để đổi ý thì thấy ngay
  const chosenAt = (i: AppIdea) => choices.find((c) => samePair(c, i))?.at ?? "";
  const folds = [
    { title: "Đã chọn", ideas: [...split.decided].sort((a, b) => chosenAt(b).localeCompare(chosenAt(a))) },
    { title: "Ý cũ, quá 4 tuần chưa chọn", ideas: [...split.old].sort((a, b) => rank(a) - rank(b)) },
  ].filter((f) => f.ideas.length);
  // Đặt ngay dưới "Thêm phôi cho ngách đang win"; store chưa có mục đó thì xuống cuối
  const after = sections.some((s) => s.key === "phoi") ? "phoi" : sections.at(-1)?.key;
  const rows = (ideas: AppIdea[]) => (
    <ul className="py-1.5">
      {ideas.map((i) => {
        const id = idOf(i);
        const active = id === current;
        const choice = choices.find((c) => samePair(c, i));
        return (
          <li key={id}>
            <button type="button" onClick={() => onOpen(id)} aria-current={active || undefined} title={i.label}
              className={`flex w-full items-baseline justify-between gap-x-3 px-4 py-1.5 text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#2D8952] ${active ? "bg-[#ECFDF5]" : "hover:bg-slate-50"}`}>
              <span className={`min-w-0 text-slate-900 ${active ? "font-bold" : "font-medium"}`}><ChoiceMark choice={choice} />{i.niche} × {i.phoi}{i.tip && !choice && (fresh.has(i) ? <NewTag /> : <span className="ml-1.5 text-[11px] font-normal text-slate-700">Gợi ý</span>)}</span>
              <span className={`shrink-0 whitespace-nowrap text-[12px] font-semibold ${DECISION_TEXT[i.decision]}`}>{SHORT_LABEL[i.label] ?? i.label}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
  return (
    <nav aria-label="Danh sách ý" className="space-y-3 [scrollbar-width:thin] lg:max-h-[calc(100dvh-76px)] lg:overflow-y-auto">
      {sections.map((section, idx) => (
        <Fragment key={section.key}>
        <details open={idx === 0} className={`group ${cardCls} overflow-hidden`}>
          <summary className={`flex cursor-pointer list-none items-center gap-1.5 px-4 py-2 text-[13px]/[20px] font-bold group-open:border-b ${GROUP_TONE[section.key]} [&::-webkit-details-marker]:hidden`}>
            <CaretDownIcon size={13} weight="bold" aria-hidden="true" className="shrink-0 -rotate-90 transition-transform group-open:rotate-0" />
            <span className="flex-1">{section.title}</span>
            <span className="shrink-0 tabular-nums">{section.ideas.length}</span>
          </summary>
          {rows(section.ideas)}
        </details>
        {review && section.key === after && <ReviewSection review={review} current={current} onOpen={onOpen} />}
        </Fragment>
      ))}
      {review && !after && <ReviewSection review={review} current={current} onOpen={onOpen} />}
      {folds.map((f) => (
        <details key={f.title} className={`group ${cardCls} overflow-hidden`}>
          <summary className="flex cursor-pointer list-none items-center gap-1.5 px-4 py-2 text-[13px]/[20px] font-bold text-slate-900 hover:bg-slate-50 [&::-webkit-details-marker]:hidden">
            <CaretDownIcon size={13} weight="bold" aria-hidden="true" className="shrink-0 -rotate-90 transition-transform group-open:rotate-0" />
            <span className="flex-1">{f.title}</span>
            <span className="shrink-0 tabular-nums">{f.ideas.length}</span>
          </summary>
          <div className="border-t border-slate-200">{rows(f.ideas)}</div>
        </details>
      ))}
    </nav>
  );
}

const Fold = ({ title, date, children }: { title: string; date?: string | null; children: React.ReactNode }) => (
  <details className={cardCls}>
    <summary className={`cursor-pointer px-4 py-3 sm:px-5 ${headCls}`}>{title}{date && <span className="ml-2 inline-block text-[12px]/[16px] font-medium text-slate-700">{date}</span>}</summary>
    <div className="overflow-x-auto border-t border-slate-200 px-4 py-3 sm:px-5">{children}</div>
  </details>
);

/** Mẫu ra tiền mà hết hoặc sắp hết hàng: nhập lại một mẫu đang win chắc ăn hơn thử một ý mới. */
function StockFold({ stock }: { stock: StockAlert[] }) {
  const groups: Array<[string, StockAlert[]]> = [
    [`Nên nhập ngay: đã hết hoặc còn dưới ${LOW_DAYS} ngày bán`, stock.filter((x) => x.kind === "now")],
    ["Hết trước Noel, chỉ mới thấy bán cuối năm: mùa sau nhập nhiều hơn", stock.filter((x) => x.kind === "next")],
  ];
  return (
    <Fold title={`Mẫu có lãi mà hết hoặc sắp hết hàng (${stock.length})`} date={`Kho ${shortDay(stock[0].asOf)}`}>
      <div className="space-y-5">
        {groups.map(([title, list]) => list.length > 0 && (
          <section key={title}>
            <h4 className="font-semibold text-slate-900">{title} ({list.length})</h4>
            <ul className="mt-1 sm:hidden">
              {list.map((x) => (
                <li key={x.sku} className="border-t border-slate-100 py-2 text-[12px]/[18px] tabular-nums">
                  <span className="flex justify-between gap-3 text-[13px]/[20px] font-medium"><span>{x.niche} × {x.phoi}</span><span className="shrink-0">{stockState(x)}</span></span>
                  <span className="block text-slate-700">{x.sku}{/hủy/i.test(x.status ?? "") && " · Bảng mã ghi Hủy"}</span>
                  <span className="block text-slate-700">Còn {n(x.on + x.held)}, đang về {n(x.inbound)} · bán 30 ngày {n(x.sold30)}{x.usual != null && `, tháng thường ${n(x.usual)}`}{x.perItem != null && ` · lãi $${x.perItem.toFixed(2)}/cái`}</span>
                </li>
              ))}
            </ul>
            <div className="hidden sm:block"><NumberTable minWidth="min-w-[760px]" head={["Mẫu", "Kho", "Còn", "Đang về", "Bán 30 ngày", "Tháng thường", "Lãi/cái"]}
              rows={list.map((x) => ({
                key: x.sku,
                cells: [
                  <><span className="block">{x.niche} × {x.phoi}</span><span className="block text-[12px]/[16px] font-normal text-slate-700">{x.sku}{/hủy/i.test(x.status ?? "") && " · Bảng mã ghi Hủy"}</span></>,
                  stockState(x), n(x.on + x.held), n(x.inbound), n(x.sold30), n(x.usual), x.perItem == null ? "–" : `$${x.perItem.toFixed(2)}`,
                ],
              }))} /></div>
          </section>
        ))}
      </div>
      <p className="mt-3 max-w-[100ch] text-[12px]/[16px] text-slate-700">
        Tồn FBA và AWD ngày {shortDay(stock[0].asOf)}, gồm cả hàng Amazon đang giữ. Mẫu đã hết thì &quot;Bán 30 ngày&quot; là 30 ngày trước khi hết. &quot;Tháng thường&quot; là mức giữa của các tháng 3 tới 8 có đủ hàng; dấu – là khi đó chưa lên kệ hoặc không có hàng. Số ngày còn đủ bán tính theo tháng thường, không theo nhịp Noel. Mẫu có in năm thì nhập bản năm mới.
      </p>
    </Fold>
  );
}

function Report({ report, reviewed, draft, onReviewed, team }: { report: AppReport; reviewed: Record<string, string>; draft: DraftInfo | null; onReviewed: () => void; team: Choices }) {
  const [now] = useState(() => Date.now());
  const fresh = freshTips(report.ideas, now);
  const review = useReview(team.storeId, draft, onReviewed);
  const { same = [], goods = [] } = (!draft?.note.added.length && draft?.note) || {};
  const p = report.products;
  const counts: Array<[string, number]> = [
    ["Tổng SKU", p.total], ["Đang WIN", p.win], ["Win, đang yếu", p.win_weak], ["Có lãi, chưa win", p.profit], ["Lỗ hoặc không bán", p.lose + p.no_sale], ...(p.past ? [[`Năm ${report.year - 1} bán được, nay yếu`, p.past] as [string, number]] : []), ["Mới", p.new],
  ];
  const split = splitIdeas(report, team.choices, now);
  const ideas = [split.main, split.decided, split.old].flatMap((list) => ideaSections(list).flatMap((s) => s.ideas));
  const notes = noteLines(report.notes);
  // Máy tính luôn mở sẵn ý đầu; điện thoại hiện danh sách trước, bấm mới mở chi tiết
  // Ý mở sẵn cũng ghi tên lại: bấm Làm / Bỏ xong nó rời danh sách chính nhưng phần chi tiết vẫn đứng yên
  const [openId, setOpenId] = useState<string | null>(() => (ideas[0] ? idOf(ideas[0]) : null));
  const [listOnPhone, setListOnPhone] = useState(true);
  const idea = ideas.find((i) => idOf(i) === openId) ?? ideas[0];
  const doubt = review?.list.find((d) => reviewId(d) === openId);
  const detail = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (openId && detail.current && detail.current.getBoundingClientRect().top < 0) detail.current.scrollIntoView({ block: "start" });
  }, [openId, listOnPhone]);
  return (
    <div className="space-y-3 text-[13px]/[20px] text-slate-900">
      <div className={`${cardCls} space-y-4 px-4 py-4 sm:px-5`}>
        <dl className="flex flex-wrap gap-x-8 gap-y-2">
          {counts.map(([label, value]) => (
            <div key={label}>
              <dt className="text-[12px]/[16px] text-slate-700">{label}</dt>
              <dd className="text-[16px]/[24px] font-semibold tabular-nums text-slate-900">{n(value)}</dd>
            </div>
          ))}
        </dl>
        {notes.length > 1 ? (
          <div>
            <h3 className={headCls}>Nên làm trước <span className="ml-1 text-[12px]/[16px] font-medium text-slate-700">{day(report.generatedAt)}</span></h3>
            <ol className="mt-2 max-w-[100ch] list-decimal space-y-1.5 pl-5">{notes.map((x) => <li key={x}>{x}</li>)}</ol>
          </div>
        ) : notes.length === 1 && <p className="max-w-[100ch]">{notes[0]}</p>}
        <p className="text-[12px]/[16px] text-slate-700">
          Số bán của store tới {report.openTo ? `${fullDay(report.openTo)} (tháng ${report.lastMonth} chưa chốt sổ, lãi tạm tính)` : `T${report.lastMonth}/${report.year}`}, {report.marketDate && `thị trường tới ${shortDay(report.marketDate)}, `}lập ngày {day(report.generatedAt)}
        </p>
      </div>
      {!!report.stock?.length && <StockFold stock={report.stock} />}
      {idea && (
        <div className="grid items-start gap-3 lg:grid-cols-[320px_minmax(0,1fr)] xl:grid-cols-[384px_minmax(0,1fr)]">
          <div className={`min-w-0 lg:sticky lg:top-3 ${listOnPhone ? "" : "hidden lg:block"}`}><IdeaList split={split} fresh={fresh} review={review} choices={team.choices} current={doubt ? reviewId(doubt) : idOf(idea)} onOpen={(id) => { setOpenId(id); setListOnPhone(false); }} /></div>
          <div ref={detail} className={`min-w-0 scroll-mt-3 ${listOnPhone ? "hidden lg:block" : ""}`}>
            <button type="button" onClick={() => setListOnPhone(true)} className="mb-2 inline-flex items-center gap-1 py-1 font-medium text-[#236E41] lg:hidden">
              <CaretLeftIcon size={14} aria-hidden="true" /> Danh sách ý
            </button>
            {review && doubt ? <ReviewDetail review={review} item={doubt} /> : <IdeaDetail key={idOf(idea)} report={report} idea={idea} fresh={fresh.has(idea)} team={team} />}
          </div>
        </div>
      )}
      {same.length > 0 && (
        <Fold title={`Ý mới trùng với store khác (${same.length})`}>
          <ul className="space-y-1.5">{same.map((s) => <li key={`${s.niche}|${s.phoi}|${s.store}`}><span className="font-medium text-slate-900">{s.niche} × {s.phoi}:</span> {s.store} cũng đang có</li>)}</ul>
        </Fold>
      )}
      {goods.length > 0 && (
        <Fold title={`Món khách có mua, máy chưa quét (${goods.length})`}>
          <p className="max-w-[100ch]">{goods.map((g) => `${g.pt} (${g.niches.join(", ")})`).join("; ")}. Món nào xưởng làm được thì báo để thêm vào lượt quét.</p>
        </Fold>
      )}
      <Fold title="Vì sao phôi bán được, hợp với ai">
        <ul className="space-y-3">
          {report.phoi.map((x) => (
            <li key={x.phoi} className="max-w-[90ch]">
              <p><span className="font-medium text-slate-900">{x.phoi}:</span> {x.why}</p>
              <FitText portrait={x} />
            </li>
          ))}
        </ul>
      </Fold>
      <Fold title={`Mọi cặp ngách × phôi đang WIN (${report.wins.length})`} date={`T1–T${report.lastMonth}/${report.year}${report.openTo ? `, tới ${shortDay(report.openTo)}` : ""}`}>
        <NumberTable minWidth="min-w-[640px]" head={["Ngách × phôi", "SKU win/đã test", "Bán", "Lãi", "Lãi/cái", "ROI", `Lãi ${lastThree(report.lastMonth)}`]}
          rows={report.wins.map((w) => ({ key: `${w.niche}|${w.phoi}`, cells: [
            `${w.niche} × ${w.phoi}`, `${w.winSkus}/${w.tested}`, n(w.q), money(w.profit), money(w.perItem, 2), w.roi == null ? "–" : `${Math.round(w.roi * 100)}%`, money(w.recentProfit),
          ] }))} />
      </Fold>
      {!!report.later?.length && (
        <Fold title={`Để sau, còn thiếu thông tin (${report.later.length})`}>
          <ul className="space-y-1.5">{report.later.map((r) => (
            <li key={`${r.niche}|${r.phoi}`} className="max-w-[100ch]">
              <span className="font-medium text-slate-900">{r.niche} × {r.phoi}:</span> {r.reason}{r.orders ? ` ${laterOrders(r.orders)}` : ""} <span className="font-bold text-slate-900">Còn thiếu:</span> {r.missing}<DateOf at={reviewed[`${r.niche}|${r.phoi}`]} />
            </li>
          ))}</ul>
        </Fold>
      )}
      {report.rejected.length > 0 && (
        <Fold title={`Đã xét và loại (${report.rejected.length})`}>
          <ul className="space-y-1.5">{report.rejected.map((r) => <li key={`${r.niche}|${r.phoi}`} className="max-w-[100ch]"><span className="font-medium text-slate-900">{r.niche} × {r.phoi}:</span> {r.reason}<DateOf at={reviewed[`${r.niche}|${r.phoi}`]} /></li>)}</ul>
        </Fold>
      )}
      {report.about && <Fold title="Số liệu lấy từ đâu, đọc thế nào"><p className="max-w-[100ch]">{report.about}</p></Fold>}
    </div>
  );
}

export function RndView() {
  const [wanted, setWanted] = useState<string | null>(null);
  const [draft, setDraft] = useState(false);
  const [reload, setReload] = useState(0);
  const [data, setData] = useState<RndResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    const query = new URLSearchParams({ ...(wanted && { store: wanted }), ...(draft && { nhap: "1" }) }).toString();
    fetch(`/api/rnd${query && `?${query}`}`, { cache: "no-store", signal: abort.signal })
      .then((res) => json<RndResponse>(res, "Không tải được báo cáo R&D."))
      .then((next) => { setData(next); setError(null); })
      .catch((e) => { if (!abort.signal.aborted) setError(e instanceof Error ? e.message : "Không tải được báo cáo R&D."); });
    return () => abort.abort();
  }, [wanted, draft, reload]);

  const storeId = wanted ?? data?.storeId ?? "";
  const onSaved = (id: string, choices: IdeaChoice[]) => setData((d) => (d?.storeId === id ? { ...d, choices } : d));
  const onFilled = (id: string, fills: PhoiFill[]) => setData((d) => (d?.storeId === id ? { ...d, fills } : d));
  const ready = data && data.storeId === storeId;
  return (
    <NicheChristmasShell>
      <div className={pageCls}>
        <PageHeader title="AI R&D">
          {data && data.stores.length > 0 && (
            <FilterSelect label="Chọn store" value={storeId} options={data.stores.map((s) => [s.id, storeLabel(s.name)] as const)} onChange={(id) => { setWanted(id); setDraft(false); }} className="w-48" />
          )}
        </PageHeader>
        {!error && ready && data.draft && data.draft.note.added.length > 0 && (
          <DraftBar key={data.draft.at} storeId={storeId} draft={data.draft} open={data.isDraft} onOpen={setDraft} onSettled={() => { setDraft(false); setReload((k) => k + 1); }} />
        )}
        {error ? <p role="alert" className={`${cardCls} px-4 py-6 text-red-700`}>{error}</p>
          : !data || (data.report && !ready) ? <p className={`${cardCls} flex items-center gap-2 px-4 py-6 text-slate-800`}><CircleNotchIcon size={18} className="animate-spin" /> Đang tải báo cáo…</p>
            : data.report ? <Shots value={data.shots}><Report key={`${data.storeId}${data.isDraft ? data.draft?.at : ""}`} report={data.report} reviewed={data.reviewed ?? {}} draft={data.draft} onReviewed={() => setReload((k) => k + 1)} team={{ storeId, choices: data.choices, onSaved, fills: data.fills, onFilled, draft: data.isDraft }} /></Shots>
              : <p className={`${cardCls} px-4 py-6 text-slate-800`}>Chưa có store nào có báo cáo R&D.</p>}
      </div>
    </NicheChristmasShell>
  );
}
