"use client";

// Khung Agent R&D ở Cài đặt → AI Agent: máy đang làm gì, từng store ra bao nhiêu ý, chỉnh số đợt và cấu hình.
import { Fragment, useCallback, useEffect, useState } from "react";
import { ArrowUpIcon, CaretDownIcon, MinusIcon, PlusIcon } from "@phosphor-icons/react";
import { AUTO_EFFORTS, AUTO_MODELS, AUTO_RANGE, DAY_NAMES, OFFLINE_MS, type AutoConfig } from "@/lib/rnd/store-agent/auto";
import { storeLabel } from "@/lib/rnd/store-agent/store-channel";
import type { AutoOverview, AutoStore } from "@/lib/rnd/store-agent/auto-store";
import { getJson, num, when } from "./agent-run-details";

const API = "/api/admin/agents/rnd";
const TH = "whitespace-nowrap px-3 py-2 text-right text-[11px] font-bold uppercase tracking-wide text-slate-500 first:text-left";
const TD = "whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-slate-700 first:text-left";
const FIELD = "h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-[13px] font-semibold text-slate-800";
const ICON = "grid h-7 w-7 cursor-pointer place-items-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40";
const usd = (v: number | null) => (v == null ? "—" : `$${v.toFixed(2)}`);
const sum = (list: Array<number | null>) => list.reduce<number>((t, v) => t + (v ?? 0), 0);
const minutes = (from: string, to: string) => Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 60_000));

function statusOf({ state, now, config }: AutoOverview): { text: string; tone: string } {
  if (!state || Date.parse(now) - Date.parse(state.at) > OFFLINE_MS) return { text: state ? `Máy chạy mất kết nối từ ${when(state.at)}` : "Máy chạy chưa kết nối", tone: "bg-rose-50 text-rose-700" };
  const r = state.running;
  if (r) return { text: [`${storeLabel(r.store)}: ${r.step}`, r.pairs && `${r.pairs} cặp`, r.since && `${minutes(r.since, now)} phút`, !config.enabled && "xong đợt này thì dừng"].filter(Boolean).join(" · "), tone: "bg-emerald-50 text-emerald-700" };
  return { text: state.idle ?? "Sắp mở đợt mới", tone: "bg-slate-100 text-slate-700" };
}

export function RndAgentCard() {
  const [data, setData] = useState<AutoOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [config, setConfig] = useState(false);

  const call = useCallback(async (body?: object) => {
    try {
      setData(await getJson<AutoOverview>(API, body && { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
      setError(null);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    }
  }, []);
  useEffect(() => {
    const first = window.setTimeout(() => void call(), 0);
    const timer = window.setInterval(() => { if (!document.hidden) void call(); }, 20_000);
    return () => { window.clearTimeout(first); window.clearInterval(timer); };
  }, [call]);
  const save = async (body: object) => { setBusy(true); const ok = await call(body); setBusy(false); return ok; };

  const status = data && statusOf(data);
  const stores = data?.stores ?? [];
  const raise = (index: number) => {
    const ids = stores.map((s) => s.id);
    [ids[index - 1], ids[index]] = [ids[index], ids[index - 1]];
    void save({ order: ids });
  };

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="text-base font-extrabold text-slate-900">Agent R&D</h2>
          {status && <span role="status" className={`rounded-md px-2 py-0.5 text-[12px] font-bold ${status.tone}`}>{status.text}</span>}
          {data?.state?.week != null && <span className="text-[12px] font-semibold text-slate-600">Hạn mức tuần {data.state.week}%</span>}
        </div>
        {data && (
          <div className="flex items-center gap-2">
            <button type="button" aria-expanded={config} onClick={() => setConfig(!config)} className="cursor-pointer rounded-lg border border-slate-200 px-3 py-1.5 text-[13px] font-bold text-slate-700 hover:bg-slate-50 aria-expanded:bg-slate-100">Cấu hình</button>
            <button type="button" disabled={busy} onClick={() => void save({ enabled: !data.config.enabled })}
              className={`cursor-pointer rounded-lg px-3 py-1.5 text-[13px] font-bold disabled:opacity-60 ${data.config.enabled ? "border border-slate-200 text-slate-700 hover:bg-slate-50" : "bg-indigo-600 text-white hover:bg-indigo-700"}`}>
              {data.config.enabled ? "Tạm dừng" : "Bật chạy"}
            </button>
          </div>
        )}
      </div>
      {error && <p role="alert" className="border-b border-rose-100 bg-rose-50 px-4 py-2.5 text-[13px] font-semibold text-rose-800 sm:px-5">{error}</p>}
      {data && config && <ConfigForm key={JSON.stringify(data.config)} config={data.config} busy={busy} onSave={save} />}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[1080px] text-[13px]">
          <thead className="bg-slate-50/70">
            <tr className="border-b border-slate-200">
              {["Store", `Lịch ${data ? `${data.config.startAt}h` : ""}`, "Đợt cần chạy", "Đợt xong", "Cặp đã xét", "Ý giữ", "Team làm / bỏ / chưa chọn", "Phút / đợt", "Chi phí / đợt", "Cặp còn lại"].map((h) => <th key={h} className={TH}>{h}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {!stores.length && <tr><td colSpan={10} className="px-3 py-8 text-center text-slate-500">{data ? "Máy chạy chưa gửi số liệu." : error ? "Không tải được." : "Đang tải..."}</td></tr>}
            {stores.map((s, index) => (
              <StoreRows key={s.id} s={s} busy={busy} open={open === s.id} running={data?.state?.running?.store === s.name}
                onOpen={() => setOpen(open === s.id ? null : s.id)} onTodo={(todo) => void save({ storeId: s.id, todo })} onDays={(days) => void save({ storeId: s.id, days })} onRaise={index ? () => raise(index) : null} />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function StoreRows({ s, busy, open, running, onOpen, onTodo, onDays, onRaise }: { onDays: (days: number[]) => void; s: AutoStore; busy: boolean; open: boolean; running: boolean; onOpen: () => void; onTodo: (todo: number) => void; onRaise: (() => void) | null }) {
  const done = s.batches.filter((b) => b.finishedAt), checked = sum(done.map((b) => b.pairs)), kept = sum(done.map((b) => b.kept));
  const mean = (key: "minutes" | "cost") => { const list = done.filter((b) => b[key]); return list.length ? sum(list.map((b) => b[key])) / list.length : null; };
  const time = mean("minutes");
  return (
    <Fragment>
      <tr className={running ? "bg-emerald-50/50" : ""}>
        <td className={TD}>
          <button type="button" aria-expanded={open} onClick={onOpen} className="inline-flex cursor-pointer items-center gap-1.5 font-bold text-slate-900">
            <CaretDownIcon size={13} weight="bold" aria-hidden="true" className={`transition-transform ${open ? "" : "-rotate-90"}`} />{storeLabel(s.name)}
          </button>
          {s.note && <span className={`block max-w-[260px] truncate pl-5 text-[12px] font-semibold ${s.blocked ? "text-rose-700" : "text-amber-800"}`} title={s.note}>{s.note}</span>}
          {s.blocked && <button type="button" disabled={busy} onClick={() => onTodo(Math.max(1, s.todo))} className="ml-5 cursor-pointer text-[12px] font-bold text-indigo-700 hover:underline">Thử lại</button>}
        </td>
        <td className={TD}>
          <span className="inline-flex gap-0.5" role="group" aria-label={`Lịch chạy ${s.name}`}>
            {DAY_NAMES.map((name, i) => {
              const on = s.days.includes(i + 1);
              return <button key={name} type="button" aria-pressed={on} disabled={busy} onClick={() => onDays(on ? s.days.filter((d) => d !== i + 1) : [...s.days, i + 1])}
                className={`h-7 w-7 cursor-pointer rounded-md text-[11px] font-bold disabled:cursor-wait ${on ? "bg-indigo-600 text-white hover:bg-indigo-700" : "text-slate-500 hover:bg-slate-100"}`}>{name}</button>;
            })}
          </span>
        </td>
        <td className={TD}>
          <span className="inline-flex items-center gap-1">
            <button type="button" className={ICON} disabled={busy || !onRaise} onClick={() => onRaise?.()} aria-label={`Cho ${s.name} chạy trước`} title="Chạy trước"><ArrowUpIcon size={14} weight="bold" /></button>
            <button type="button" className={ICON} disabled={busy || s.todo <= 0} onClick={() => onTodo(s.todo - 1)} aria-label={`Bớt một đợt của ${s.name}`}><MinusIcon size={14} weight="bold" /></button>
            <span className="w-7 text-center font-bold text-slate-900">{s.todo}</span>
            <button type="button" className={ICON} disabled={busy || s.todo >= 50} onClick={() => onTodo(s.todo + 1)} aria-label={`Thêm một đợt cho ${s.name}`}><PlusIcon size={14} weight="bold" /></button>
          </span>
        </td>
        <td className={TD}>{num(done.length)}</td>
        <td className={TD}>{num(checked)}</td>
        <td className={`${TD} font-bold`}>{num(kept)}{checked > 0 && <span className="ml-1 font-medium text-slate-500">({Math.round((kept / checked) * 100)}%)</span>}</td>
        <td className={TD}>{num(s.approved)} / {num(s.rejected)} / {num(Math.max(0, s.tips - s.approved - s.rejected))}</td>
        <td className={TD}>{time == null ? "—" : num(Math.round(time))}</td>
        <td className={TD}>{usd(mean("cost"))}</td>
        <td className={TD}>{s.rest == null ? "—" : num(s.rest)}</td>
      </tr>
      {open && (
        <tr><td colSpan={10} className="bg-slate-50/60 px-4 py-3 sm:px-8">
          {!s.batches.length ? <p className="text-slate-600">Chưa chạy đợt nào.</p> : (
            <table className="w-full max-w-[760px] text-[13px]">
              <thead><tr>{["Bắt đầu", "Xong", "Cặp", "Ý giữ", "Để sau", "Phút AI", "Chi phí"].map((h) => <th key={h} className={TH}>{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-slate-200">
                {s.batches.map((b) => (
                  <tr key={b.startedAt}>
                    <td className={TD}>{when(b.startedAt)}</td><td className={TD}>{b.finishedAt ? when(b.finishedAt) : running ? "Đang chạy" : "Làm dở"}</td><td className={TD}>{num(b.pairs)}</td>
                    <td className={`${TD} font-bold`}>{b.kept ?? "—"}</td><td className={TD}>{b.later ?? "—"}</td><td className={TD}>{b.minutes == null ? "—" : Math.round(b.minutes)}</td><td className={TD}>{usd(b.cost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </td></tr>
      )}
    </Fragment>
  );
}

function ConfigForm({ config, busy, onSave }: { config: AutoConfig; busy: boolean; onSave: (patch: Partial<AutoConfig>) => Promise<boolean> }) {
  const [draft, setDraft] = useState(config);
  const [text, setText] = useState({ cap: String(config.cap), usd: String(config.usd), maxWaiting: String(config.maxWaiting), weekPct: String(config.weekPct) });
  const value = { ...draft, ...Object.fromEntries(Object.entries(text).map(([k, v]) => [k, v.trim() === "" ? NaN : Number(v)])) } as AutoConfig;
  const valid = (Object.keys(text) as Array<keyof typeof text>).every((k) => Number.isInteger(value[k]) && value[k] >= AUTO_RANGE[k][0] && value[k] <= AUTO_RANGE[k][1]);
  const patch = Object.fromEntries((Object.keys(value) as Array<keyof AutoConfig>).filter((k) => value[k] !== config[k]).map((k) => [k, value[k]])) as Partial<AutoConfig>;
  const field = (key: keyof typeof text, label: string, unit: string) => (
    <label className="block text-[12px] font-semibold text-slate-600">{label}
      <span className="mt-1 flex items-center gap-1.5"><input type="number" min={AUTO_RANGE[key][0]} max={AUTO_RANGE[key][1]} value={text[key]} onChange={(e) => setText({ ...text, [key]: e.target.value })} className={`${FIELD} w-20 text-right tabular-nums`} />{unit}</span>
    </label>
  );
  const pick = (key: "model" | "effort", label: string, options: Record<string, string>) => (
    <label className="block text-[12px] font-semibold text-slate-600">{label}
      <select value={draft[key]} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} className={`${FIELD} mt-1 block`}>{Object.entries(options).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
    </label>
  );
  const hour = (key: "from" | "to" | "startAt", label: string) => (
    <select aria-label={label} value={draft[key]} onChange={(e) => setDraft({ ...draft, [key]: Number(e.target.value) })} className={FIELD}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{h}h</option>)}</select>
  );
  const allDay = draft.from === draft.to;
  return (
    <form className="flex flex-wrap items-end gap-x-6 gap-y-4 border-b border-slate-200 bg-slate-50/60 px-4 py-4 sm:px-5" onSubmit={(e) => { e.preventDefault(); if (valid && Object.keys(patch).length) void onSave(patch); }}>
      <fieldset className="text-[12px] font-semibold text-slate-600"><legend>Giờ được chạy</legend>
        <span className="mt-1 flex items-center gap-1.5">
          <select aria-label="Giờ được chạy" value={allDay ? "day" : "range"} onChange={(e) => setDraft({ ...draft, ...(e.target.value === "day" ? { from: 0, to: 0 } : { from: 19, to: 7 }) })} className={FIELD}><option value="day">Cả ngày</option><option value="range">Theo giờ</option></select>
          {!allDay && <>{hour("from", "Từ")} tới {hour("to", "Đến")}</>}
        </span>
      </fieldset>
      <fieldset className="text-[12px] font-semibold text-slate-600"><legend>Lịch bắt đầu</legend><span className="mt-1 block">{hour("startAt", "Lịch bắt đầu lúc")}</span></fieldset>
      {field("cap", "Mỗi đợt", "cặp")}
      {field("usd", "Tối đa mỗi đợt", "$")}
      {field("weekPct", "Dừng khi hạn mức tuần tới", "%")}
      {field("maxWaiting", "Nghỉ lịch khi ý chưa duyệt quá", value.maxWaiting === 0 ? "ý (0 = không nghỉ)" : "ý")}
      {pick("model", "Model", AUTO_MODELS)}
      {pick("effort", "Mức suy nghĩ", AUTO_EFFORTS)}
      <label className="flex h-9 items-center gap-2 text-[13px] font-semibold text-slate-700"><input type="checkbox" checked={draft.bestFirst} onChange={(e) => setDraft({ ...draft, bestFirst: e.target.checked })} className="h-4 w-4 accent-indigo-600" />Cặp tốt trước</label>
      <button type="submit" disabled={busy || !valid || !Object.keys(patch).length} className="h-9 cursor-pointer rounded-lg bg-indigo-600 px-4 text-[13px] font-bold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500">Lưu</button>
    </form>
  );
}
