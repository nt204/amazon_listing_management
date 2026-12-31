"use client";

// Ô điền giá vốn và phí FBA cho phôi mới chưa tính được P/L (POST /api/rnd/cost). Điền một lần, mọi ý cùng phôi của store dùng chung.
import { useId, useState } from "react";
import { CircleNotchIcon } from "@phosphor-icons/react";
import { readMoney, type PhoiFill } from "@/lib/rnd/store-agent/phoi-fill";
import { json, sendJson, TZ } from "./scan-ui";

const LABEL = { base: "Giá vốn về kho ($/cái)", fba: "Phí FBA ($/cái)" } as const;
const show = (v: number | null | undefined) => (v == null ? "" : v.toFixed(2));

export function CostForm({ storeId, phoi, fbm, ask, fill, onSaved }: { /** Giá vốn FBM gồm cả giao tới khách. */ fbm?: boolean; storeId: string; phoi: string; ask: Array<"base" | "fba">; fill: PhoiFill | undefined; onSaved: (storeId: string, fills: PhoiFill[]) => void }) {
  const [text, setText] = useState({ base: show(fill?.base), fba: show(fill?.fba) });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const value = { base: readMoney(text.base), fba: readMoney(text.fba) };
  const same = value.base === (fill?.base ?? null) && value.fba === (fill?.fba ?? null);

  async function save() {
    const bad = ask.find((k) => value[k] === undefined);
    if (bad) { setError(`${LABEL[bad].split(" (")[0]} phải là số lớn hơn 0, ví dụ 5.30.`); return; }
    setSaving(true);
    setError(null);
    try {
      const next = await json<{ fills: PhoiFill[] }>(await sendJson("/api/rnd/cost", { storeId, phoi, base: value.base, fba: value.fba }), "Không lưu được giá vốn.");
      onSaved(storeId, next.fills);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Không lưu được giá vốn.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="mb-3 rounded-lg bg-slate-50 px-3 py-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="flex flex-wrap items-end gap-3">
        {ask.map((k) => (
          <div key={k}>
            <label htmlFor={`${id}-${k}`} className="block text-[13px]/[20px] font-bold text-slate-900">{fbm && k === "base" ? "Giá vốn gồm giao hàng ($/cái)" : LABEL[k]}</label>
            <input id={`${id}-${k}`} inputMode="decimal" autoComplete="off" maxLength={10} value={text[k]} placeholder="Chưa có" onChange={(e) => setText((t) => ({ ...t, [k]: e.target.value }))}
              className="mt-1 block h-9 w-44 rounded-md border border-slate-300 bg-white px-3 text-[13px]/[20px] tabular-nums text-slate-900 placeholder:text-slate-500 focus:border-[#2D8952] focus:outline-none focus:ring-2 focus:ring-emerald-100" />
          </div>
        ))}
        <button type="submit" disabled={saving || same}
          className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[#236E41] px-3.5 text-[13px]/[20px] font-semibold text-white hover:bg-[#1B5733] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2D8952] disabled:cursor-not-allowed disabled:opacity-60">
          {saving && <CircleNotchIcon size={16} aria-hidden="true" className="animate-spin" />}Lưu
        </button>
      </div>
      <p className="mt-2 text-[12px]/[16px] text-slate-700">
        Dùng chung cho mọi ý {phoi} của store.{fill && ` ${fill.by ? `${fill.by} điền` : "Điền"} ngày ${new Date(fill.at).toLocaleDateString("vi-VN", { timeZone: TZ })}.`}
      </p>
      {error && <p role="alert" className="mt-2 text-[13px]/[20px] font-medium text-red-700">{error}</p>}
    </form>
  );
}
