"use client";

// Tab "New Releases" của Quản lý quét: bật/tắt, quét ngay từng danh mục (hoặc nhiều danh mục), xem lượt quét + log.
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLineUpIcon, ArrowSquareOutIcon } from "@phosphor-icons/react";
import type { NrCategory, NrRunSummary } from "@/lib/niche-research/new-releases-store";
import {
  FilterSelect,
  NoticeBar,
  SearchBox,
  Tile,
  ago,
  blueHeadCls,
  cardCls,
  clock,
  elapsed,
  fullTime,
  json,
  num,
  seconds,
  sendJson,
  theadCls,
  tileValue,
  useAutoReload,
  type Notice,
} from "./scan-ui";

const API = "/api/niche-research/new-releases";

type CatState = "running" | "queued" | "due" | "failed" | "done" | "off";
const STATE_LABEL: Record<CatState, string> = {
  running: "Đang quét",
  queued: "Chờ quét",
  due: "Tới hạn",
  failed: "Lỗi",
  done: "Xong",
  off: "Đã tắt",
};
const STATE_CLS: Record<CatState, string> = {
  running: "bg-[#D1FAE5] text-[#236E41]",
  queued: "bg-amber-50 text-amber-700",
  due: "bg-amber-50 text-amber-700",
  failed: "bg-rose-50 text-rose-700",
  done: "bg-emerald-50 text-emerald-700",
  off: "bg-slate-100 text-slate-500",
};
const STATE_FILTER = [
  ["all", "Mọi trạng thái"],
  ["running", "Đang quét"],
  ["queued", "Chờ quét"],
  ["due", "Tới hạn"],
  ["failed", "Lỗi"],
  ["done", "Xong"],
  ["off", "Đã tắt"],
] as const;

function catState(c: NrCategory, now: number): CatState {
  if (c.running) return "running";
  if (!c.active) return "off";
  if (c.priorityAt || !c.lastRunAt) return "queued";
  if (c.lastStatus === "failed") return "failed";
  if (c.nextDueAt && Date.parse(c.nextDueAt) <= now) return "due";
  return "done";
}

const RUN_LABEL: Record<NrRunSummary["status"], string> = { running: "Đang quét", completed: "Xong", failed: "Lỗi" };
const RUN_CLS: Record<NrRunSummary["status"], string> = {
  running: STATE_CLS.running,
  completed: STATE_CLS.done,
  failed: STATE_CLS.failed,
};

function Pill({ cls, children }: { cls: string; children: React.ReactNode }) {
  return <span className={`inline-block rounded-full px-2 py-0.5 text-[12px] font-semibold ${cls}`}>{children}</span>;
}

function ActiveSwitch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors ${checked ? "bg-[#2D8952]" : "bg-slate-300"}`}
    >
      <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow-xs transition-transform ${checked ? "translate-x-4" : "translate-x-0.5"}`} />
    </button>
  );
}

export function NrScanPage() {
  const [cats, setCats] = useState<NrCategory[] | null>(null);
  const [runs, setRuns] = useState<NrRunSummary[]>([]);
  const [now, setNow] = useState(0);
  const [notice, setNotice] = useState<Notice>(null);
  const [query, setQuery] = useState("");
  const [state, setState] = useState<(typeof STATE_FILTER)[number][0]>("all");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [openLog, setOpenLog] = useState<{ id: string; lines: string[] | null } | null>(null);
  const [reloadKey, reload] = useAutoReload(20_000);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch(API).then((r) => json<{ categories: NrCategory[] }>(r, "Không tải được danh mục.")),
      fetch(`${API}?runs=1`).then((r) => json<{ runs: NrRunSummary[] }>(r, "Không tải được lượt quét.")),
    ])
      .then(([c, r]) => {
        if (cancelled) return;
        setCats(c.categories);
        setRuns(r.runs);
        setNow(Date.now());
      })
      .catch((e: Error) => !cancelled && setNotice({ tone: "error", text: e.message }));
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const patch = useCallback(
    async (nodes: string[], body: { scanNow?: true; active?: boolean }, ok: string) => {
      try {
        await json(await sendJson(API, { nodes, ...body }, "PATCH"), "Không cập nhật được.");
        setNotice({ tone: "ok", text: ok });
        setSelected(new Set());
        reload();
      } catch (e) {
        setNotice({ tone: "error", text: (e as Error).message });
      }
    },
    [reload],
  );

  const toggleLog = useCallback(
    (id: string) => {
      if (openLog?.id === id) return setOpenLog(null);
      setOpenLog({ id, lines: null });
      fetch(`${API}?log=${id}`)
        .then((r) => json<{ log: string[] }>(r, "Không tải được log."))
        .then((r) => setOpenLog((cur) => (cur?.id === id ? { id, lines: r.log } : cur)))
        .catch(() => setOpenLog((cur) => (cur?.id === id ? { id, lines: ["Không tải được log."] } : cur)));
    },
    [openLog],
  );

  const withState = useMemo(() => (cats ?? []).map((c) => ({ c, s: catState(c, now) })), [cats, now]);
  const counts = useMemo(() => {
    const out: Record<CatState, number> = { running: 0, queued: 0, due: 0, failed: 0, done: 0, off: 0 };
    for (const { s } of withState) out[s]++;
    return out;
  }, [withState]);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return withState.filter(({ c, s }) => (state === "all" || s === state) && (!q || `${c.name} ${c.path}`.toLowerCase().includes(q)));
  }, [withState, query, state]);
  const totalKept = useMemo(() => (cats ?? []).reduce((sum, c) => sum + (c.kept ?? 0), 0), [cats]);
  const lastDone = runs.find((r) => r.status === "completed");
  const allVisibleSelected = visible.length > 0 && visible.every(({ c }) => selected.has(c.nodeId));
  const sel = [...selected];

  return (
    <div className="space-y-4">
      <NoticeBar notice={notice} onClose={() => setNotice(null)} />

      <div className={`${cardCls} grid grid-cols-2 divide-slate-200 sm:grid-cols-3 lg:grid-cols-6 lg:divide-x`}>
        <Tile label="Đang bật">
          <p className={tileValue}>
            {num((cats?.length ?? 0) - counts.off)}
            <span className="text-[15px] font-semibold text-slate-400"> / {num(cats?.length ?? 0)}</span>
          </p>
        </Tile>
        <Tile label="Đang quét">
          <p className={tileValue}>{num(counts.running)}</p>
        </Tile>
        <Tile label="Chờ quét">
          <p className={tileValue}>{num(counts.queued + counts.due)}</p>
        </Tile>
        <Tile label="Lỗi">
          <p className={`${tileValue} ${counts.failed ? "text-rose-600" : ""}`}>{num(counts.failed)}</p>
        </Tile>
        <Tile label="ASIN POD">
          <p className={tileValue}>{num(totalKept)}</p>
        </Tile>
        <Tile label="Xong gần nhất">
          <p className={tileValue}>{lastDone ? clock(lastDone.finishedAt) : "–"}</p>
          {lastDone && <p className="text-[13px] text-slate-500">{ago(lastDone.finishedAt, now)}</p>}
        </Tile>
      </div>

      <section className={`${cardCls} overflow-hidden`}>
        <div className={blueHeadCls}>
          <h2 className="font-semibold">Danh mục</h2>
          <span className="text-[13px] text-white/80">Quét lại Thứ 2 &amp; Thứ 5, 4h30 sáng</span>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-3">
          <SearchBox value={query} onChange={setQuery} placeholder="Tìm danh mục" />
          <FilterSelect label="Trạng thái" value={state} options={STATE_FILTER} onChange={setState} />
          {sel.length > 0 && (
            <div className="flex items-center gap-2">
              <span className="text-[13px] font-semibold text-slate-600">Đã chọn {sel.length}</span>
              <button type="button" onClick={() => patch(sel, { scanNow: true }, `Đã đưa ${sel.length} danh mục lên đầu hàng chờ.`)} className="h-8 rounded-lg bg-[#2D8952] px-3 text-[13px] font-semibold text-white hover:bg-[#236E41]">
                Quét ngay
              </button>
              <button type="button" onClick={() => patch(sel, { active: true }, `Đã bật ${sel.length} danh mục.`)} className="h-8 rounded-lg border border-slate-300 px-3 text-[13px] font-semibold hover:bg-slate-50">
                Bật
              </button>
              <button type="button" onClick={() => patch(sel, { active: false }, `Đã tắt ${sel.length} danh mục.`)} className="h-8 rounded-lg border border-slate-300 px-3 text-[13px] font-semibold hover:bg-slate-50">
                Tắt
              </button>
            </div>
          )}
          <span className="ml-auto text-[13px] text-slate-500">{num(visible.length)} danh mục</span>
        </div>
        <div className="max-h-[560px] overflow-auto thin-scrollbar">
          <table className="w-full min-w-[880px]">
            <thead className={`${theadCls} sticky top-0 z-10`}>
              <tr>
                <th className="w-10 px-4 py-2.5">
                  <input
                    type="checkbox"
                    aria-label="Chọn tất cả"
                    checked={allVisibleSelected}
                    onChange={(e) => setSelected(e.target.checked ? new Set(visible.map(({ c }) => c.nodeId)) : new Set())}
                  />
                </th>
                <th className="px-3 py-2.5">Danh mục</th>
                <th className="px-3 py-2.5">Trạng thái</th>
                <th className="px-3 py-2.5">Quét lúc</th>
                <th className="px-3 py-2.5 text-right">POD / ASIN</th>
                <th className="px-3 py-2.5">Lần tới</th>
                <th className="px-3 py-2.5">Bật</th>
                <th className="px-3 py-2.5 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {cats == null ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                    Đang tải…
                  </td>
                </tr>
              ) : (
                visible.map(({ c, s }) => {
                  const parts = c.path.split(" > ");
                  return (
                    <tr key={c.nodeId} className="hover:bg-slate-50">
                      <td className="px-4 py-2">
                        <input
                          type="checkbox"
                          aria-label={`Chọn ${c.name}`}
                          checked={selected.has(c.nodeId)}
                          onChange={(e) =>
                            setSelected((cur) => {
                              const next = new Set(cur);
                              if (e.target.checked) next.add(c.nodeId);
                              else next.delete(c.nodeId);
                              return next;
                            })
                          }
                        />
                      </td>
                      <td className="max-w-[340px] px-3 py-2">
                        <p className="truncate font-semibold text-slate-900">{c.name}</p>
                        <p className="truncate text-[12px] text-slate-500" title={c.path}>
                          {parts.slice(0, -1).join(" › ")}
                        </p>
                      </td>
                      <td className="px-3 py-2">
                        <Pill cls={STATE_CLS[s]}>{STATE_LABEL[s]}</Pill>
                        {s === "failed" && c.lastError && (
                          <p className="mt-0.5 max-w-[220px] truncate text-[12px] text-rose-600" title={c.lastError}>
                            {c.lastError}
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-2 tabular-nums" title={fullTime(c.lastRunAt)}>
                        {clock(c.lastRunAt)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {c.kept == null ? "–" : (
                          <>
                            <span className="font-semibold text-slate-900">{num(c.kept)}</span>
                            <span className="text-slate-400"> / {num(c.totalFound ?? 0)}</span>
                          </>
                        )}
                      </td>
                      <td className="px-3 py-2 tabular-nums text-slate-600" title={fullTime(c.nextDueAt)}>
                        {c.active ? (c.nextDueAt ? clock(c.nextDueAt) : "Ngay") : "–"}
                      </td>
                      <td className="px-3 py-2">
                        <ActiveSwitch
                          checked={c.active}
                          label={`Bật quét ${c.name}`}
                          onChange={(v) => patch([c.nodeId], { active: v }, `${v ? "Đã bật" : "Đã tắt"} ${c.name}.`)}
                        />
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex justify-end gap-1">
                          <button
                            type="button"
                            title="Quét ngay"
                            aria-label={`Quét ngay ${c.name}`}
                            disabled={c.running || !!c.priorityAt}
                            onClick={() => patch([c.nodeId], { scanNow: true }, `Đã đưa ${c.name} lên đầu hàng chờ.`)}
                            className="rounded p-1.5 text-slate-500 hover:bg-[#ECFDF5] hover:text-[#2D8952] disabled:opacity-30"
                          >
                            <ArrowLineUpIcon size={15} weight="bold" />
                          </button>
                          <a
                            href={c.url}
                            target="_blank"
                            rel="noreferrer"
                            title="Mở trên Amazon"
                            aria-label={`Mở ${c.name} trên Amazon`}
                            className="rounded p-1.5 text-slate-500 hover:bg-[#ECFDF5] hover:text-[#2D8952]"
                          >
                            <ArrowSquareOutIcon size={15} weight="bold" />
                          </a>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className={`${cardCls} overflow-hidden`}>
        <div className={blueHeadCls}>
          <h2 className="font-semibold">Lịch sử quét</h2>
          <span className="text-[13px] text-white/80">{num(runs.length)} lượt gần nhất · bấm dòng để xem log</span>
        </div>
        <div className="max-h-[520px] overflow-auto thin-scrollbar">
          <table className="w-full min-w-[820px]">
            <thead className={`${theadCls} sticky top-0 z-10`}>
              <tr>
                <th className="px-4 py-2.5">Bắt đầu</th>
                <th className="px-3 py-2.5">Danh mục</th>
                <th className="px-3 py-2.5">Luồng</th>
                <th className="px-3 py-2.5">Trạng thái</th>
                <th className="px-3 py-2.5 text-right">POD / ASIN</th>
                <th className="px-3 py-2.5 text-right">Thời gian</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {runs.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    Chưa có lượt nào.
                  </td>
                </tr>
              )}
              {runs.map((r) => {
                const duration = r.finishedAt
                  ? seconds(Math.round((Date.parse(r.finishedAt) - Date.parse(r.startedAt)) / 1000))
                  : elapsed(r.startedAt, now);
                const open = openLog?.id === r.id;
                return (
                  <FragmentRow key={r.id}>
                    <tr onClick={() => toggleLog(r.id)} className={`cursor-pointer ${open ? "bg-[#ECFDF5]" : "hover:bg-slate-50"}`}>
                      <td className="px-4 py-2 tabular-nums" title={fullTime(r.startedAt)}>
                        {clock(r.startedAt)}
                      </td>
                      <td className="px-3 py-2 font-semibold text-slate-900">{r.name}</td>
                      <td className="px-3 py-2 text-slate-500">{r.scannerHost?.replace(/^nceminipc\/?/, "") || "main"}</td>
                      <td className="px-3 py-2">
                        <Pill cls={RUN_CLS[r.status]}>{RUN_LABEL[r.status]}</Pill>
                        {r.error && (
                          <p className="mt-0.5 max-w-[360px] truncate text-[12px] text-rose-600" title={r.error}>
                            {r.error}
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {r.kept == null || r.status === "running" ? "–" : `${num(r.kept)} / ${num(r.totalFound ?? 0)}`}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-slate-600">{duration}</td>
                    </tr>
                    {open && (
                      <tr>
                        <td colSpan={6} className="bg-slate-50 px-4 py-3">
                          <pre className="max-h-72 overflow-auto whitespace-pre-wrap text-[12px]/[18px] text-slate-700 thin-scrollbar">
                            {openLog.lines == null ? "Đang tải…" : openLog.lines.length ? openLog.lines.join("\n") : "Không có log."}
                          </pre>
                        </td>
                      </tr>
                    )}
                  </FragmentRow>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function FragmentRow({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
