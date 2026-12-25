"use client";

// Màn AI R&D: báo cáo mới nhất của từng store (API app/api/rnd, số do lib/rnd/store-agent tính).
import { Fragment, useEffect, useState } from "react";
import { CircleNotchIcon } from "@phosphor-icons/react";
import { ideaSections, type AppIdea, type AppPair, type AppReport, type AppSample } from "@/lib/rnd/store-agent/app-report";
import { STRONG_SALES, VERDICT_VI, type Gate, type IdeaDecision } from "@/lib/rnd/store-agent/core";
import type { ReportStore } from "@/lib/rnd/store-agent/report-store";
import { cardCls, FilterSelect, json, NicheChristmasShell, pageCls, PageHeader, theadCls, TZ } from "./scan-ui";

interface RndResponse { stores: ReportStore[]; storeId: string | null; report: AppReport | null }

const n = (v: number | null | undefined) => (v == null ? "–" : Math.round(v).toLocaleString("en-US"));
const money = (v: number | null | undefined, digits = 0) =>
  v == null ? "–" : `${v < 0 ? "−" : ""}$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
const day = (iso: string) => new Date(iso).toLocaleDateString("vi-VN", { timeZone: TZ });
const shortDay = (date: string | null) => (date ? date.slice(5).split("-").reverse().join("/") : "–");
const idOf = (i: AppIdea) => `rnd-${`${i.direction}-${i.niche}-${i.phoi}`.replace(/[^a-z0-9]+/gi, "-")}`;
const sold = (a: AppSample) => `${a.basis === "rough" ? "~" : a.basis === "floor" ? "≥ " : ""}${n(a.sales)}`;
const ageText = (days: number | null) =>
  days == null ? "chưa rõ tuổi" : days <= 365 ? `${Math.max(1, Math.round(days / 30))} tháng tuổi` : `${(days / 365).toFixed(1)} năm tuổi`;
const thumb = (url: string) => url.replace(/\._[^/]*_\.(jpg|png)$/i, "._AC_UL200_.$1");

const DECISION_CLS: Record<IdeaDecision, string> = {
  "Nên làm": "bg-[#D1FAE5] text-[#236E41]", "Test nhỏ": "bg-amber-100 text-amber-900", "Chưa đủ căn cứ": "bg-slate-100 text-slate-700",
};
const GATE: Record<Gate["state"], { cls: string; text: string }> = {
  pass: { cls: "bg-[#2D8952]", text: "Đạt" }, weak: { cls: "bg-amber-500", text: "Yếu" }, fail: { cls: "bg-red-600", text: "Chưa đạt" },
};

function GateTitle({ title, gate }: { title: string; gate: Gate }) {
  return (
    <>
      <h4 className="flex items-center gap-2 font-semibold text-slate-900">
        <span className={`size-2.5 shrink-0 rounded-full ${GATE[gate.state].cls}`} aria-hidden="true" />
        {title}
        <span className="font-normal text-slate-500">{GATE[gate.state].text}</span>
      </h4>
      <p className="mt-1 text-slate-600">{gate.note}.</p>
    </>
  );
}

function seasonText(i: AppIdea) {
  if (!i.season) return "Chưa đủ số theo tháng để kết luận mùa.";
  const launch = !i.launch ? "" : i.launch.late ? ` Đã trễ mốc lên kệ ${i.launch.by}.` : ` Lên kệ trước tháng ${i.launch.by}.`;
  return `${i.season.seasonal ? "Theo mùa" : "Có người tìm quanh năm"}: "${i.seasonKeyword}" đỉnh tháng ${i.season.peakMonth} (${n(i.season.peak)} lượt), tháng thường ${n(i.season.usual)}.${launch}`;
}

function Samples({ samples }: { samples: AppSample[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? samples : samples.slice(0, 10);
  return (
    <>
      <ul className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-3">
        {shown.map((a) => (
          <li key={a.asin}>
            <a href={`https://www.amazon.com/dp/${a.asin}`} target="_blank" rel="noreferrer" title={a.title} className="group block">
              {a.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={thumb(a.image)} alt="" loading="lazy" className="aspect-square w-full rounded-lg border border-slate-200 bg-white object-contain" />
              ) : (
                <span className="flex aspect-square w-full items-center justify-center rounded-lg border border-slate-200 text-[13px] text-slate-500">{a.asin}</span>
              )}
              <span className="mt-1.5 block font-semibold tabular-nums text-slate-900">{sold(a)} cái/tháng</span>
              <span className="block text-[13px] text-slate-500">{a.price == null ? "" : `${money(a.price, 2)} · `}{ageText(a.age)}{a.sales >= STRONG_SALES && a.age != null && a.age <= 365 && <b className="text-[#236E41]"> mới</b>}</span>
              <span className="block text-[13px] text-slate-500">{a.reviews == null ? "chưa rõ review" : `${n(a.reviews)} review`}</span>
              <span className="line-clamp-2 text-[13px] text-slate-600 group-hover:underline">{a.title}</span>
            </a>
          </li>
        ))}
      </ul>
      {samples.length > 10 && (
        <button type="button" onClick={() => setAll(!all)} className="mt-3 font-semibold text-[#236E41] hover:underline">
          {all ? "Thu gọn" : `Xem đủ ${samples.length} mẫu`}
        </button>
      )}
    </>
  );
}

const baseText = (p: AppPair) =>
  `${p.niche} × ${p.phoi}: ${VERDICT_VI[p.verdict]}, bán ${n(p.q)}, lãi ${money(p.profit)} (${money(p.perItem, 2)}/cái), 3 tháng gần nhất lãi ${money(p.recentProfit)}`;

/** So sức bán hiện tại của cặp với mẫu đứng đầu thị trường. */
function roomText(i: AppIdea) {
  const own = i.base.find((p) => p.niche === i.niche && p.phoi === i.phoi);
  const lead = i.samples[0];
  return own && lead
    ? `Ba tháng gần nhất store bán ${n(own.recentQ / 3)} cái/tháng với ${own.skus} mẫu; riêng mẫu đứng đầu thị trường bán ${sold(lead)} cái/tháng` : null;
}

function IdeaCard({ idea }: { idea: AppIdea }) {
  const room = roomText(idea);
  const { phoi, niche } = idea.record;
  return (
    <article id={idOf(idea)} className={`${cardCls} scroll-mt-4 space-y-5 px-4 py-5 sm:px-6`}>
      <header className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="text-[19px]/[26px] font-bold text-slate-900">{idea.niche} × {idea.phoi}</h3>
        <span className={`rounded-md px-2.5 py-1 font-semibold ${DECISION_CLS[idea.decision]}`}>{idea.label}</span>
      </header>
      <p className="max-w-[75ch] text-[15px]/[23px] text-slate-800">{idea.reason}</p>
      <div className="grid gap-5 lg:grid-cols-2">
        <section>
          <GateTitle title="Số bán của store" gate={idea.gates.own} />
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {idea.base.map((p) => <li key={`${p.niche}|${p.phoi}`}>{baseText(p)}</li>)}
            {room && <li>{room}</li>}
            {phoi.tested > 0 && <li>Phôi {idea.phoi}: win {phoi.win}/{phoi.tested} ngách đã thử ở store này</li>}
            {niche.tested > 0 && <li>Ngách {idea.niche}: win {niche.win}/{niche.tested} phôi đã thử ở store này</li>}
          </ul>
        </section>
        <section className="min-w-0">
          <GateTitle title="Khách có tìm không (Helium 10)" gate={idea.gates.search} />
          <div className="mt-2 overflow-x-auto">
            <table className="w-full tabular-nums">
              <thead className="text-[13px] text-slate-500">
                <tr><th className="py-1 text-left font-medium">Keyword</th>{["Tháng thường", "Lúc tra", "Sản phẩm", "Ngày tra"].map((h) => <th key={h} className="py-1 pl-3 text-right font-medium">{h}</th>)}</tr>
              </thead>
              <tbody>
                {idea.keywords.map((k) => (
                  <tr key={k.keyword} className="border-t border-slate-200 [&>td+td]:pl-3 [&>td+td]:text-right">
                    <td className="py-1.5">{k.keyword}</td><td className="font-semibold">{n(k.usual)}</td><td>{n(k.volume)}</td><td>{n(k.competing)}</td>
                    <td className="text-slate-500">{shortDay(k.fetchedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-slate-600">{seasonText(idea)}</p>
        </section>
      </div>
      <section>
        <GateTitle title="Thị trường có nhu cầu không (crawl Amazon)" gate={idea.gates.market} />
        <p className="text-slate-600">
          Tìm thấy {n(idea.listings)} mẫu.{idea.excluded > 0 && ` Đã bỏ ${idea.excluded} mẫu khớp chữ nhưng không đúng loại.`}
          {idea.marketPrice != null && ` Mẫu bán tốt có giá giữa ${money(idea.marketPrice, 2)}${idea.ownPrice == null ? "" : `, store đang bán phôi này giá ${money(idea.ownPrice, 2)}`}.`}
        </p>
        <Samples samples={idea.samples} />
      </section>
      {idea.plan.length > 0 && (
        <div className="grid gap-5 border-t border-slate-200 pt-4 md:grid-cols-[2fr_1fr]">
          <section>
            <h4 className="font-semibold text-slate-900">Triển khai</h4>
            <ol className="mt-1 list-decimal space-y-1 pl-5">{idea.plan.map((p) => <li key={p}>{p}</li>)}</ol>
          </section>
          <section>
            <h4 className="font-semibold text-slate-900">Rủi ro</h4>
            <p className="mt-1">{idea.risk}</p>
          </section>
        </div>
      )}
    </article>
  );
}

function SummaryTable({ report }: { report: AppReport }) {
  return (
    <div className={`${cardCls} overflow-x-auto`}>
      <table className="w-full">
        <thead className={theadCls}>
          <tr>
            <th className="px-4 py-2.5">Ngách × phôi</th><th className="px-3 py-2.5">Kết luận</th>
            <th className="hidden px-3 py-2.5 text-right md:table-cell" title={`Mẫu bán từ ${STRONG_SALES} cái/tháng trên Amazon`}>Mẫu bán tốt</th>
            <th className="hidden px-3 py-2.5 text-right md:table-cell">Giá thị trường</th><th className="hidden px-3 py-2.5 text-right md:table-cell">Giá store</th>
            <th className="hidden px-4 py-2.5 text-right md:table-cell" title="Lượt tìm của keyword lớn nhất vào tháng không lễ">Lượt tìm tháng thường</th>
          </tr>
        </thead>
        <tbody>
          {ideaSections(report.ideas).map((section) => (
            <Fragment key={section.title}>
              <tr className="border-t border-slate-200 bg-slate-100"><th colSpan={6} className="px-4 py-2 text-left font-semibold text-slate-900">{section.title}</th></tr>
              {section.ideas.map((i) => (
                <tr key={idOf(i)} className="border-t border-slate-200 tabular-nums">
                  <td className="px-4 py-2.5">
                    <button type="button" onClick={() => document.getElementById(idOf(i))?.scrollIntoView({ block: "start" })} className="text-left font-semibold text-[#236E41] hover:underline">
                      {i.niche} × {i.phoi}
                    </button>
                  </td>
                  <td className="px-3 py-2.5"><span className={`inline-block rounded-md px-2 py-0.5 text-[13px] font-semibold ${DECISION_CLS[i.decision]}`}>{i.label}</span></td>
                  <td className="hidden px-3 py-2.5 text-right md:table-cell">{n(i.strong)}</td>
                  <td className="hidden px-3 py-2.5 text-right md:table-cell">{money(i.marketPrice, 2)}</td>
                  <td className="hidden px-3 py-2.5 text-right md:table-cell">{money(i.ownPrice, 2)}</td>
                  <td className="hidden px-4 py-2.5 text-right md:table-cell">{n(Math.max(0, ...i.keywords.map((k) => k.usual)))}</td>
                </tr>
              ))}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Mở đầu một nhóm ý: phôi (hoặc ngách) này đang win ở đâu, bán được vì sao, hợp với ai. */
function GroupHead({ report, name, kind }: { report: AppReport; name: string; kind: "phoi" | "niche" }) {
  const wins = report.wins.filter((w) => w[kind] === name);
  const portrait = kind === "phoi" ? report.phoi.find((p) => p.phoi.trim().toLowerCase() === name) : undefined;
  const other = kind === "phoi" ? "niche" : "phoi";
  return (
    <div className="max-w-[90ch] space-y-1 pt-2">
      <h3 className="text-[17px]/[24px] font-bold text-slate-900">{kind === "phoi" ? "Phôi" : "Ngách"} {name}</h3>
      <p>
        {wins.length ? `Đang win ở ${wins.slice(0, 6).map((w) => `${w[other]} (lãi ${money(w.profit)})`).join(", ")}${wins.length > 6 ? ` và ${wins.length - 6} cặp nữa` : ""}.` : "Chưa có cặp nào đang win."}
      </p>
      {portrait && <p>{portrait.why} <b>Hợp:</b> {portrait.fit.join(", ")}. <b>Không hợp:</b> {portrait.unfit.join(", ")}.</p>}
    </div>
  );
}

function Sections({ report }: { report: AppReport }) {
  return ideaSections(report.ideas).map((section, index) => {
    const names = index === 0 && section.title === "Cái đang có" ? [null] : Array.from(new Set(section.ideas.map((i) => i.group)));
    return (
      <section key={section.title} className="space-y-4 pt-4">
        <h2 className="text-[21px]/[28px] font-bold text-slate-900">{section.title}</h2>
        {names.map((name) => (
          <Fragment key={name ?? "all"}>
            {name && <GroupHead report={report} name={name} kind={section.ideas[0].direction === "phoi_moi" ? "niche" : "phoi"} />}
            {section.ideas.filter((i) => name == null || i.group === name).map((i) => <IdeaCard key={idOf(i)} idea={i} />)}
          </Fragment>
        ))}
      </section>
    );
  });
}

const Fold = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <details className={cardCls}>
    <summary className="cursor-pointer px-4 py-3 font-semibold text-slate-900">{title}</summary>
    <div className="overflow-x-auto border-t border-slate-200 px-4 py-3">{children}</div>
  </details>
);

function Report({ report }: { report: AppReport }) {
  const p = report.products;
  return (
    <>
      <div className={`${cardCls} space-y-2 px-4 py-4`}>
        <p className="text-slate-600">
          {n(p.total)} SKU: {p.win} đang WIN, {p.win_weak} win nhưng đang yếu, {p.profit} có lãi chưa win, {p.lose + p.no_sale} lỗ hoặc không bán, {p.new} mới.
          {" "}Số bán của store tới T{report.lastMonth}/{report.year}, {report.marketDate && `thị trường tới ${shortDay(report.marketDate)}, `}lập ngày {day(report.generatedAt)}.
        </p>
        {report.notes && <p className="max-w-[90ch] text-[15px]/[23px] text-slate-900">{report.notes}</p>}
      </div>
      <SummaryTable report={report} />
      <Sections report={report} />
      <Fold title="Vì sao phôi bán được, hợp với ai">
        <ul className="space-y-3">
          {report.phoi.map((x) => (
            <li key={x.phoi} className="max-w-[90ch]">
              <b className="text-slate-900">{x.phoi}</b>: {x.why} <b>Hợp:</b> {x.fit.join(", ")}. <b>Không hợp:</b> {x.unfit.join(", ")}.
            </li>
          ))}
        </ul>
      </Fold>
      <Fold title={`Mọi cặp ngách × phôi đang WIN (${report.wins.length})`}>
        <table className="w-full min-w-[640px] tabular-nums">
          <thead className="text-left text-[13px] text-slate-500">
            <tr><th className="py-1.5 pr-3 font-medium">Ngách × phôi</th>{["SKU win/đã test", "Bán", "Lãi", "Lãi/cái", "ROI", "Lãi 3 tháng"].map((h) => <th key={h} className="py-1.5 pl-3 text-right font-medium">{h}</th>)}</tr>
          </thead>
          <tbody>
            {report.wins.map((w) => (
              <tr key={`${w.niche}|${w.phoi}`} className="border-t border-slate-200 [&>td+td]:pl-3 [&>td+td]:text-right">
                <td className="py-1.5">{w.niche} × {w.phoi}</td><td>{w.winSkus}/{w.tested}</td><td>{n(w.q)}</td><td>{money(w.profit)}</td><td>{money(w.perItem, 2)}</td>
                <td>{w.roi == null ? "–" : `${Math.round(w.roi * 100)}%`}</td><td>{money(w.recentProfit)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Fold>
      {report.rejected.length > 0 && (
        <Fold title={`Đã xét và loại (${report.rejected.length})`}>
          <ul className="list-disc space-y-1.5 pl-5">{report.rejected.map((r) => <li key={`${r.niche}|${r.phoi}`}><b className="text-slate-900">{r.niche} × {r.phoi}</b>: {r.reason}</li>)}</ul>
        </Fold>
      )}
    </>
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
          : !data || (data.report && data.storeId !== storeId) ? <p className={`${cardCls} flex items-center gap-2 px-4 py-6 text-slate-600`}><CircleNotchIcon size={18} className="animate-spin" /> Đang tải báo cáo…</p>
            : data.report ? <Report key={data.storeId} report={data.report} />
              : <p className={`${cardCls} px-4 py-6 text-slate-600`}>Chưa có store nào có báo cáo R&D.</p>}
      </div>
    </NicheChristmasShell>
  );
}
