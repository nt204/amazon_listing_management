"use client";

// Màn AI R&D: báo cáo mới nhất của từng store (API app/api/rnd, số do lib/rnd/store-agent tính).
import { useEffect, useRef, useState } from "react";
import { CaretLeftIcon, CircleNotchIcon, LightbulbIcon, ListChecksIcon, MagnifyingGlassIcon, ScalesIcon, ShoppingCartIcon, StorefrontIcon, TagIcon, WarningIcon, type Icon } from "@phosphor-icons/react";
import { ideaSections, type AppIdea, type AppReport, type AppSample } from "@/lib/rnd/store-agent/app-report";
import { EDGE_SOURCE, MATERIAL_VI, measured, soldText, STRONG_SALES, VERDICT_VI, type Gate, type IdeaDecision } from "@/lib/rnd/store-agent/core";
import type { ReportStore } from "@/lib/rnd/store-agent/report-store";
import { cardCls, FilterSelect, json, NicheChristmasShell, pageCls, PageHeader, TZ } from "./scan-ui";

interface RndResponse { stores: ReportStore[]; storeId: string | null; report: AppReport | null }

const n = (v: number | null | undefined) => (v == null ? "–" : Math.round(v).toLocaleString("en-US"));
const money = (v: number | null | undefined, digits = 0) =>
  v == null ? "–" : `${v < 0 ? "−" : ""}$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
const day = (iso: string) => new Date(iso).toLocaleDateString("vi-VN", { timeZone: TZ });
const shortDay = (date: string | null) => (date ? date.slice(5).split("-").reverse().join("/") : "–");
const idOf = (i: AppIdea) => `rnd-${`${i.direction}-${i.niche}-${i.phoi}`.replace(/[^a-z0-9]+/gi, "-")}`;
const ageText = (days: number | null) =>
  days == null ? "chưa rõ tuổi" : days <= 365 ? `${Math.max(1, Math.round(days / 30))} tháng tuổi` : `${(days / 365).toFixed(1)} năm tuổi`;
const thumb = (url: string) => url.replace(/\._[^/]*_\.(jpg|png)$/i, "._AC_UL200_.$1");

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
/** Mỗi mục một màu riêng để cuộn tới đâu biết đang đọc mục nào. */
const TONE = {
  plan: "border-emerald-200 bg-emerald-50 text-emerald-900", risk: "border-red-200 bg-red-50 text-red-900",
  store: "border-violet-200 bg-violet-50 text-violet-900", search: "border-sky-200 bg-sky-50 text-sky-900", amazon: "border-orange-200 bg-orange-50 text-orange-900",
  edge: "border-teal-200 bg-teal-50 text-teal-900", ref: "border-indigo-200 bg-indigo-50 text-indigo-900",
};
/** Màu tiêu đề ba nhóm ở danh sách ý. */
const GROUP_TONE = { store: TONE.store, niche: TONE.search, phoi: TONE.amazon };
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
const Part = ({ title, icon: Mark, tone, gate, tag, children }: { title: string; icon: Icon; tone: keyof typeof TONE; gate?: Gate; /** Nhãn xám cho mục không chấm điểm. */ tag?: string; children: React.ReactNode }) => (
  <section className={`${cardCls} min-w-0 overflow-hidden`}>
    <h4 className={`flex items-center gap-2 border-b px-4 py-2.5 text-[15px]/[20px] font-bold sm:px-5 ${TONE[tone]}`}>
      <Mark size={18} aria-hidden="true" className="shrink-0" />
      <span className="min-w-0 flex-1">{title}</span>
      {gate && <Pill cls={GATE[gate.state].pill}>{GATE[gate.state].text}</Pill>}
      {tag && <Pill cls={NEUTRAL}>{tag}</Pill>}
    </h4>
    <div className="px-4 py-4 sm:px-5">{children}</div>
  </section>
);

/** Bảng số: cột đầu là tên, các cột sau canh phải. */
function NumberTable({ head, rows, minWidth = "" }: { head: string[]; rows: Array<{ key: string; cells: React.ReactNode[] }>; minWidth?: string }) {
  return (
    <div className="overflow-x-auto">
      <table className={`w-full ${minWidth} text-[12px]/[20px] tabular-nums sm:text-[13px]/[20px]`}>
        <thead className="text-[12px]/[16px] text-slate-700">
          <tr>{head.map((h, c) => <th key={h} className={`py-2 font-semibold ${c ? "pl-2 text-right sm:w-28 sm:whitespace-nowrap sm:pl-4" : "text-left"}`}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-t border-slate-100">
              {r.cells.map((cell, c) => <td key={head[c]} className={`py-2 ${c ? "whitespace-nowrap pl-2 text-right font-medium text-slate-900 sm:pl-4" : "font-medium text-slate-900"}`}>{cell}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** "ornament sứ", "mug sứ"; nến thì chất liệu ghi trong dữ liệu là cái cốc đựng nên bỏ. */
const itemText = (a: AppSample) => [a.pt, a.pt === "candle" ? null : MATERIAL_VI[a.material ?? ""]].filter(Boolean).join(" ");
/** Nhãn "50+ bought in past month" của Amazon lên trước vì người đọc đối chiếu được ngay; số quét cao hơn thì ghi kèm. */
const boughtNote = (a: AppSample) => `theo nhãn Amazon${measured(a) && a.sales > a.bought! ? `, quét được ${n(a.sales)}` : ""}`;

function Samples({ samples }: { samples: AppSample[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? samples : samples.slice(0, 10);
  return (
    <>
      <ul className="mt-3 grid grid-cols-2 gap-x-3 gap-y-4 text-[12px]/[16px] text-slate-700 sm:grid-cols-5">
        {shown.map((a) => (
          <li key={a.asin}>
            <a href={`https://www.amazon.com/dp/${a.asin}`} target="_blank" rel="noreferrer" title={a.title} className="group block">
              {a.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={thumb(a.image)} alt="" loading="lazy" className="aspect-square w-full rounded-lg border border-slate-200 bg-white object-contain" />
              ) : (
                <span className="flex aspect-square w-full items-center justify-center rounded-lg border border-slate-200">{a.asin}</span>
              )}
              {a.pt && <span className="mt-2 block font-semibold text-indigo-900">{itemText(a)}</span>}
              <span className={`${a.pt ? "" : "mt-2 "}block text-[13px]/[20px] font-bold tabular-nums text-slate-900`}>{a.bought ? `${n(a.bought)}+ cái/tháng` : soldText(a)}</span>
              {a.bought && <span className="block tabular-nums">{boughtNote(a)}</span>}
              <span className="block">{a.price == null ? "" : `${money(a.price, 2)}${a.pt && a.age == null ? "" : ", "}`}{a.pt && a.age == null ? "" : ageText(a.age)}{measured(a) && a.sales >= STRONG_SALES && a.age != null && a.age <= 365 && <span className="text-[#236E41]"> (mới)</span>}</span>
              {(a.reviews != null || !a.pt) && <span className="block">{a.reviews == null ? "chưa rõ review" : `${n(a.reviews)} review`}</span>}
              <span className="line-clamp-2 text-slate-900 group-hover:underline">{a.title}</span>
            </a>
          </li>
        ))}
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

function priceText(i: AppIdea) {
  if (i.marketPrice == null && i.anyPrice != null) return `Giá giữa của các mẫu tìm thấy trên Amazon ${money(i.anyPrice, 2)}, ${i.ownPrice == null ? "chưa có giá store để so" : `store bán ${money(i.ownPrice, 2)}`}`;
  if (i.marketPrice == null) return i.ownPrice == null ? "Chưa có giá để so" : `Store bán ${money(i.ownPrice, 2)}, chưa có giá thị trường để so`;
  return `Mẫu bán tốt trên Amazon giá ${money(i.marketPrice, 2)}, ${i.ownPrice == null ? "chưa có giá store để so" : `store bán ${money(i.ownPrice, 2)}`}`;
}

function seasonText(i: AppIdea) {
  if (!i.season) return "Chưa đủ số theo tháng để kết luận mùa.";
  const launch = !i.launch ? "" : i.launch.late ? ` Đã trễ mốc lên kệ ${i.launch.by}.` : ` Lên kệ trước tháng ${i.launch.by}.`;
  return `${i.season.seasonal ? "Theo mùa" : "Có người tìm quanh năm"}: "${i.seasonKeyword}" đỉnh tháng ${i.season.peakMonth} (${n(i.season.peak)} lượt), tháng thường ${n(i.season.usual)}.${launch}`;
}

/** Bản 1 không ghi căn cứ (undefined) nên in số như cũ. */
const usualText = (usual: number, basis?: "nam" | "uoc" | null) => (basis === null ? "chưa đủ 12 tháng" : `${basis === "uoc" ? "~" : ""}${n(usual)}`);
const yearText = (year?: number | null) => (year == null ? "chưa đủ 12 tháng" : n(year));
const DEMAND_VI = { pass: { cls: "bg-emerald-100 text-emerald-900", text: "Đạt" }, fail: { cls: "bg-amber-100 text-amber-900", text: "Chưa tới" }, unknown: { cls: NEUTRAL, text: "Chưa đủ số" } };
const verdictCls = (v: AppIdea["base"][number]["verdict"]) => (v === "win" ? "bg-emerald-100 text-emerald-900" : v === "win_weak" ? "bg-amber-100 text-amber-900" : "bg-slate-100 text-slate-900");

/** Thứ tự đọc: kết luận → bốn điểm chấm → làm gì, rủi ro → số liệu làm chứng (store, khách tìm, Amazon). */
function IdeaDetail({ report, idea }: { report: AppReport; idea: AppIdea }) {
  const checks: Array<{ ask: string; icon: Icon; card: string; pill: string; text: string; found: string }> = [
    { ask: "Store đã bán được chưa", icon: StorefrontIcon, ...GATE[idea.gates.own.state], found: idea.gates.own.note },
    { ask: "Khách có tìm không", icon: MagnifyingGlassIcon, ...GATE[idea.gates.search.state], found: idea.gates.search.note },
    idea.gates.crowd ? { ask: "Còn ít người bán không", icon: ShoppingCartIcon, ...GATE[idea.gates.crowd.state], found: idea.gates.crowd.note }
      : { ask: "Amazon có bán chạy không", icon: ShoppingCartIcon, ...GATE[idea.gates.market.state], found: idea.gates.market.note },
    { ask: "Giá", icon: TagIcon, card: "border-slate-200 bg-white", pill: NEUTRAL, text: "Tham khảo", found: priceText(idea) },
  ];
  const room = roomText(idea);
  // Từ khoá gọi đúng tên món lên trước, từ khoá tìm quà chung cho ngách ở sau
  const keywords = [...idea.keywords].sort((a, b) => Number(b.close ?? false) - Number(a.close ?? false) || (a.close != null ? (b.year ?? b.usual) - (a.year ?? a.usual) || (b.volume ?? 0) - (a.volume ?? 0) : 0));
  const look = DECISION[idea.decision];
  return (
    <article className="space-y-3">
      <header className={`rounded-lg border px-4 py-4 sm:px-5 ${look.card}`}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h3 className="text-[18px]/[24px] font-bold text-slate-900">{idea.niche} × {idea.phoi}</h3>
          <Pill cls={look.pill}>{idea.label}</Pill>
        </div>
        <p className="mt-2 max-w-[88ch] text-[14px]/[22px] font-medium text-slate-900">{idea.reason}</p>
      </header>
      <ul aria-label="Vì sao kết luận vậy" className="grid gap-3 sm:grid-cols-2 min-[1800px]:grid-cols-4">
        {checks.map((c) => (
          <li key={c.ask} className={`rounded-lg border px-4 py-3 ${c.card}`}>
            <p className="flex items-center gap-2 font-bold text-slate-900">
              <c.icon size={18} aria-hidden="true" className="shrink-0" />
              <span className="min-w-0 flex-1">{c.ask}</span>
              <Pill cls={c.pill}>{c.text}</Pill>
            </p>
            <p className="mt-1.5 font-medium text-slate-900">{c.found}</p>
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
      <Part title="Số bán của store" icon={StorefrontIcon} tone="store" gate={idea.gates.own}>
        {idea.like && idea.like.tested > 0 && <LikeBlock like={idea.like} />}
        <NumberTable head={["Cặp gốc của store", "Kết quả", "Bán", "Lãi", "Lãi/cái", "Lãi 3 tháng"]}
          rows={idea.base.map((p) => ({ key: `${p.niche}|${p.phoi}`, cells: [
            `${p.niche} × ${p.phoi}`, <Pill key="v" cls={verdictCls(p.verdict)}>{VERDICT_VI[p.verdict]}</Pill>, n(p.q), money(p.profit), money(p.perItem, 2), money(p.recentProfit),
          ] }))} />
        {room && <div className={lineCls}><span className="font-semibold">Sức bán hiện tại</span><p>{room}</p></div>}
        <GroupLine report={report} idea={idea} kind="phoi" />
        <GroupLine report={report} idea={idea} kind="niche" />
      </Part>
      <Part title="Lượt tìm của khách" icon={MagnifyingGlassIcon} tone="search" gate={idea.gates.search}>
        {idea.demand && (
          <div className="mb-4">
            <NumberTable head={["Cộng cả nhóm từ khóa", "Trung bình năm", "Số từ đã cộng", "Từ chưa cộng, lúc tra", "Store cần", "Kết quả"]}
              rows={([["Ngách + tên món", idea.demand.item], ["Ngách + quà (gift, present, decor…)", idea.demand.gift]] as const).map(([name, g]) => ({ key: name, cells: [
                name, g.known ? n(g.year) : "chưa có số", `${n(g.known)}/${n(g.words)}`, g.rest ? n(g.rest) : "không có", n(g.min), <Pill key="s" cls={DEMAND_VI[g.state].cls}>{DEMAND_VI[g.state].text}</Pill>,
              ] }))} />
            <p className="mt-1 font-medium text-slate-900">Đạt một trong hai nhóm là đủ. Từ khóa chưa đủ 12 tháng để riêng một cột, không cộng chung, vì số tra vào mùa lễ cao hơn ngày thường.</p>
          </div>
        )}
        {idea.targets && (
          <div className="mb-4">
            <NumberTable head={["Mẫu nên thêm", idea.demand ? "Trung bình năm" : "Tháng thường", ...(idea.gates.crowd ? ["Đang có người bán"] : []), `Mẫu bán từ ${STRONG_SALES}`]}
              rows={idea.targets.map((t) => ({ key: t.name, cells: [<><span className="font-bold">{t.name}:</span> {t.keyword}</>, idea.demand ? yearText(t.year) : usualText(t.usual, t.basis), ...(idea.gates.crowd ? [`${n(t.crowd ?? 0)} mẫu`] : []), n(t.strong)] }))} />
          </div>
        )}
        <NumberTable head={["Keyword (Helium 10)", idea.demand ? "Trung bình năm" : "Tháng thường", "Lúc tra", "Sản phẩm", "Ngày tra"]}
          rows={keywords.map((k) => ({ key: k.keyword, cells: [
            k.keyword,
            idea.demand ? yearText(k.year) : usualText(k.usual, k.basis), n(k.volume), n(k.competing), shortDay(k.fetchedAt),
          ] }))} />
        {keywords.some((k) => k.basis === "uoc") && (
          <p className="mb-2 mt-1 text-[12px]/[16px] text-slate-700">Dấu ~ là ước tính.</p>
        )}
        <div className={lineCls}>
          <span className="font-semibold">Mùa (SellerSprite)</span>
          <p>{seasonText(idea)}{idea.season && <span className="text-slate-700"> {idea.demand ? "Trung bình năm lấy từ SellerSprite, cột lúc tra lấy từ Helium 10, hai nguồn đếm khác nhau." : "Hai nguồn đếm khác nhau, cột tháng thường ở trên lấy số thấp hơn."}</span>}</p>
        </div>
      </Part>
      <Part title="Mẫu đang bán trên Amazon" icon={ShoppingCartIcon} tone="amazon" gate={idea.gates.crowd ?? idea.gates.market}>
        <p>
          {idea.crowd != null && idea.gates.crowd
            ? `Hàng của người khác, không phải của store. Dữ liệu quét có ${n(idea.crowd)} mẫu cho ngách này tính mọi chất liệu, trong đó ${n(idea.listings)} mẫu đúng chất liệu và cùng tầm giá với store. Amazon thật có nhiều hơn số quét được.`
            : `Hàng của người khác, không phải của store. Tìm thấy ${n(idea.listings)} mẫu.`}
          {idea.excluded > 0 && ` Đã bỏ ${idea.excluded} mẫu khớp chữ nhưng không đúng loại.`}
        </p>
        <Samples samples={idea.samples} />
      </Part>
      {idea.refs && idea.refs.same.length + idea.refs.other.length > 0 && (
        <Part title="Tham khảo để redesign" icon={LightbulbIcon} tone="ref" tag="Không tính điểm">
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

function IdeaList({ report, current, onOpen }: { report: AppReport; current: string; onOpen: (id: string) => void }) {
  return (
    <nav aria-label="Danh sách ý" className="space-y-3 [scrollbar-width:thin] lg:max-h-[calc(100dvh-76px)] lg:overflow-y-auto">
      {ideaSections(report.ideas).map((section) => (
        <section key={section.key} className={`${cardCls} overflow-hidden`}>
          <h2 className={`border-b px-4 py-2 text-[13px]/[20px] font-bold ${GROUP_TONE[section.key]}`}>{section.title}</h2>
          <ul className="py-1.5">
            {section.ideas.map((i) => {
              const id = idOf(i);
              const active = id === current;
              return (
                <li key={id}>
                  <button type="button" onClick={() => onOpen(id)} aria-current={active || undefined} title={i.label}
                    className={`flex w-full items-baseline justify-between gap-x-3 px-4 py-1.5 text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#2D8952] ${active ? "bg-[#ECFDF5]" : "hover:bg-slate-50"}`}>
                    <span className={`min-w-0 text-slate-900 ${active ? "font-bold" : "font-medium"}`}>{i.niche} × {i.phoi}</span>
                    <span className={`shrink-0 whitespace-nowrap text-[12px] font-semibold ${DECISION_TEXT[i.decision]}`}>{SHORT_LABEL[i.label] ?? i.label}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </nav>
  );
}

const Fold = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <details className={cardCls}>
    <summary className={`cursor-pointer px-4 py-3 sm:px-5 ${headCls}`}>{title}</summary>
    <div className="overflow-x-auto border-t border-slate-200 px-4 py-3 sm:px-5">{children}</div>
  </details>
);

function Report({ report }: { report: AppReport }) {
  const p = report.products;
  const counts: Array<[string, number]> = [
    ["Tổng SKU", p.total], ["Đang WIN", p.win], ["Win, đang yếu", p.win_weak], ["Có lãi, chưa win", p.profit], ["Lỗ hoặc không bán", p.lose + p.no_sale], ["Mới", p.new],
  ];
  const ideas = ideaSections(report.ideas).flatMap((s) => s.ideas);
  // Máy tính luôn mở sẵn ý đầu; điện thoại hiện danh sách trước, bấm mới mở chi tiết
  const [openId, setOpenId] = useState<string | null>(null);
  const [listOnPhone, setListOnPhone] = useState(true);
  const idea = ideas.find((i) => idOf(i) === openId) ?? ideas[0];
  const detail = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (openId && detail.current && detail.current.getBoundingClientRect().top < 0) detail.current.scrollIntoView({ block: "start" });
  }, [openId, listOnPhone]);
  return (
    <div className="space-y-3 text-[13px]/[20px] text-slate-900">
      <div className={`${cardCls} grid gap-x-10 gap-y-3 px-4 py-4 sm:px-5 xl:grid-cols-[minmax(0,1fr)_auto]`}>
        <div>
          {report.notes && <p className="max-w-[100ch] text-slate-900">{report.notes}</p>}
          <p className="mt-1 text-[12px]/[16px] text-slate-700">
            Số bán của store tới T{report.lastMonth}/{report.year}, {report.marketDate && `thị trường tới ${shortDay(report.marketDate)}, `}lập ngày {day(report.generatedAt)}
          </p>
        </div>
        <dl className="flex flex-wrap gap-x-6 gap-y-2">
          {counts.map(([label, value]) => (
            <div key={label}>
              <dt className="text-[12px]/[16px] text-slate-700">{label}</dt>
              <dd className="text-[16px]/[24px] font-semibold tabular-nums text-slate-900">{n(value)}</dd>
            </div>
          ))}
        </dl>
      </div>
      {idea && (
        <div className="grid items-start gap-3 lg:grid-cols-[320px_minmax(0,1fr)] xl:grid-cols-[384px_minmax(0,1fr)]">
          <div className={`min-w-0 lg:sticky lg:top-3 ${listOnPhone ? "" : "hidden lg:block"}`}><IdeaList report={report} current={idOf(idea)} onOpen={(id) => { setOpenId(id); setListOnPhone(false); }} /></div>
          <div ref={detail} className={`min-w-0 scroll-mt-3 ${listOnPhone ? "hidden lg:block" : ""}`}>
            <button type="button" onClick={() => setListOnPhone(true)} className="mb-2 inline-flex items-center gap-1 py-1 font-medium text-[#236E41] lg:hidden">
              <CaretLeftIcon size={14} aria-hidden="true" /> Danh sách ý
            </button>
            <IdeaDetail key={idOf(idea)} report={report} idea={idea} />
          </div>
        </div>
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
      <Fold title={`Mọi cặp ngách × phôi đang WIN (${report.wins.length})`}>
        <NumberTable minWidth="min-w-[640px]" head={["Ngách × phôi", "SKU win/đã test", "Bán", "Lãi", "Lãi/cái", "ROI", "Lãi 3 tháng"]}
          rows={report.wins.map((w) => ({ key: `${w.niche}|${w.phoi}`, cells: [
            `${w.niche} × ${w.phoi}`, `${w.winSkus}/${w.tested}`, n(w.q), money(w.profit), money(w.perItem, 2), w.roi == null ? "–" : `${Math.round(w.roi * 100)}%`, money(w.recentProfit),
          ] }))} />
      </Fold>
      {report.rejected.length > 0 && (
        <Fold title={`Đã xét và loại (${report.rejected.length})`}>
          <ul className="space-y-1.5">{report.rejected.map((r) => <li key={`${r.niche}|${r.phoi}`} className="max-w-[100ch]"><span className="font-medium text-slate-900">{r.niche} × {r.phoi}:</span> {r.reason}</li>)}</ul>
        </Fold>
      )}
    </div>
  );
}

export function RndView() {
  const [wanted, setWanted] = useState<string | null>(null);
  const [data, setData] = useState<RndResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    fetch(`/api/rnd${wanted ? `?store=${wanted}` : ""}`, { cache: "no-store", signal: abort.signal })
      .then((res) => json<RndResponse>(res, "Không tải được báo cáo R&D."))
      .then((next) => { setData(next); setError(null); })
      .catch((e) => { if (!abort.signal.aborted) setError(e instanceof Error ? e.message : "Không tải được báo cáo R&D."); });
    return () => abort.abort();
  }, [wanted]);

  const storeId = wanted ?? data?.storeId ?? "";
  return (
    <NicheChristmasShell>
      <div className={pageCls}>
        <PageHeader title="AI R&D">
          {data && data.stores.length > 0 && (
            <FilterSelect label="Chọn store" value={storeId} options={data.stores.map((s) => [s.id, s.name] as const)} onChange={setWanted} className="w-48" />
          )}
        </PageHeader>
        {error ? <p role="alert" className={`${cardCls} px-4 py-6 text-red-700`}>{error}</p>
          : !data || (data.report && data.storeId !== storeId) ? <p className={`${cardCls} flex items-center gap-2 px-4 py-6 text-slate-800`}><CircleNotchIcon size={18} className="animate-spin" /> Đang tải báo cáo…</p>
            : data.report ? <Report key={data.storeId} report={data.report} />
              : <p className={`${cardCls} px-4 py-6 text-slate-800`}>Chưa có store nào có báo cáo R&D.</p>}
      </div>
    </NicheChristmasShell>
  );
}
