"use client";

import { useState } from "react";
import { QuestionIcon, XIcon } from "@phosphor-icons/react";
import type { InventoryTonRow } from "@/lib/accounting/inventory-ton-db";
import { sumKnown } from "@/lib/accounting/aged-inventory";
import { addDays, linesFromStock, MAX_PLAN_DAYS, planCost, type PlanCost, type PlanLine } from "@/lib/accounting/storage-fee-plan";
import { AccountingAnimatedModal } from "./accounting-skeleton";

interface Props {
  isOpen: boolean;
  onClose: () => void;
  stock: InventoryTonRow[];
  stockDate: string;
  lines: PlanLine[];
  onLinesChange: (lines: PlanLine[]) => void;
}

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const int = new Intl.NumberFormat("en-US");
const money = (n: number | null) => (n == null ? "Thiếu số" : usd.format(n));
const unit = (n: number | null, digits: number, suffix: string) => (n == null ? "Thiếu số" : `${n.toFixed(digits)} ${suffix}`);
const INFO: { label: string; value: (l: PlanLine) => string }[] = [
  { label: "Số lượng", value: (l) => (l.units == null ? "Thiếu số" : int.format(l.units)) },
  { label: "Đã nằm kho", value: (l) => (l.ageLabel ? `${l.ageLabel} ngày` : "Thiếu số") },
  { label: "Volume 1 cái", value: (l) => unit(l.volume, 3, "cu.ft") },
  { label: "Cân nặng 1 cái", value: (l) => unit(l.weight, 2, "lb") },
  { label: "Giá bán", value: (l) => money(l.price) },
];
const COSTS: { label: string; value: (c: PlanCost) => number | null; strong?: boolean }[] = [
  { label: "Phí lưu kho thường", value: (c) => c.storage },
  { label: "Phí thêm hàng >180 ngày", value: (c) => c.aged },
  { label: "Tổng phí nếu giữ", value: (c) => (c.storage == null || c.aged == null ? null : c.storage + c.aged), strong: true },
  { label: "Removal fee", value: (c) => c.removal, strong: true },
  { label: "Tiền thanh lý nhận về", value: (c) => c.liquidation, strong: true },
];
const inputClass = "rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[15px] text-slate-900 focus:border-indigo-500 focus:outline-hidden";
const cell = "whitespace-nowrap border-b border-r border-slate-300 px-3 py-3 text-[15px]!";
const head = "border-b border-r border-slate-400 px-3 py-3 text-center text-[15px]! font-bold leading-tight text-black";

const HELP = (
  <>
    <p><b>Số lượng:</b> hàng sẵn bán (Available) ở FBA, coi như không bán được cái nào trong lúc giữ. Bấm vào số để đổi số lượng dự tính.</p>
    <p><b>Đã nằm kho:</b> Amazon chỉ cho khoảng ngày, app tính theo ngày cao nhất của khoảng (0–90 tính là 90).</p>
    <p><b>Phí lưu kho thường:</b> số lượng × volume × đơn giá, cộng theo từng ngày. Tháng 1–9 $0.78, tháng 10–12 $2.40 mỗi cu.ft một tháng.</p>
    <p><b>Phí thêm hàng &gt;180 ngày:</b> đến 31/01/2027 thu vào ngày 15 hằng tháng, $0.50–$7.90 mỗi cu.ft tùy tuổi hàng. Từ 01/02/2027 theo giá mới, tính theo ngày:</p>
    <table className="w-full">
      <tbody>
        {[["181–270 ngày", "$2.00/cu.ft"], ["271–365 ngày", "$5.90/cu.ft"], ["366–455 ngày", "$6.90/cu.ft (ít nhất $0.30/cái)"], ["456+ ngày", "$7.90/cu.ft (ít nhất $0.35/cái)"]].map(([age, rate]) => (
          <tr key={age}>
            <td className="whitespace-nowrap border-0! pr-3 text-[15px]!">{age}</td>
            <td className="text-[15px]!">{rate}</td>
          </tr>
        ))}
      </tbody>
    </table>
    <p><b>Removal fee:</b> phí 1 cái theo cân nặng × số lượng.</p>
    <p><b>Tiền thanh lý nhận về:</b> 5% giá bán − 15% Amazon thu trên số đó − phí xử lý. Số âm là lỗ.</p>
  </>
);

/** Nhìn như số thường, bấm vào thì sửa được. Để trống rồi rời ô → giữ số cũ. */
function UnitsInput({ line, onChange }: { line: PlanLine; onChange: (units: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      inputMode="numeric"
      aria-label={`Số lượng dự tính ${line.code}`}
      title="Bấm để đổi số lượng dự tính"
      value={draft ?? (line.units == null ? "" : int.format(line.units))}
      onFocus={(e) => {
        setDraft(line.units == null ? "" : String(line.units));
        const el = e.currentTarget;
        requestAnimationFrame(() => el.select());
      }}
      onChange={(e) => {
        const text = e.target.value.replace(/\D/g, "").slice(0, 7);
        setDraft(text);
        if (text) onChange(Number(text));
      }}
      onBlur={() => setDraft(null)}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
      className="w-20 cursor-pointer rounded border border-transparent bg-transparent px-1.5 py-0.5 text-right text-[15px]! text-slate-900 hover:border-slate-400 focus:cursor-text focus:border-indigo-500 focus:bg-white focus:outline-hidden"
    />
  );
}

export function StorageFeePlanModal({ isOpen, onClose, stock, stockDate, lines, onLinesChange }: Props) {
  const [codes, setCodes] = useState("");
  const [daysText, setDaysText] = useState("90");
  const [notFound, setNotFound] = useState<string[]>([]);
  const [showHelp, setShowHelp] = useState(false);
  const days = Math.min(Math.max(0, Math.floor(Number(daysText) || 0)), MAX_PLAN_DAYS);

  const addCodes = () => {
    const next = [...lines];
    const unknown: string[] = [];
    for (const code of new Set(codes.toUpperCase().split(/[\s,;]+/).filter(Boolean))) {
      const found = stock.filter((r) => r.sku.trim().toUpperCase() === code || r.asin?.trim().toUpperCase() === code);
      if (!found.length) unknown.push(code);
      for (const l of found.flatMap(linesFromStock)) if (!next.some((x) => x.id === l.id)) next.push(l);
    }
    onLinesChange(next);
    setNotFound(unknown);
    setCodes("");
  };

  const costs = lines.map((l) => planCost(l, stockDate, days));

  return (
    <AccountingAnimatedModal isOpen={isOpen} onClose={onClose} maxWidthClass="max-w-[1500px]">
      <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
        <h2 className="text-lg font-bold text-slate-900">Dự toán phí kho FBA</h2>
        <div className="flex items-center gap-1">
          <button type="button" onClick={() => setShowHelp((v) => !v)} aria-label="Cách tính" aria-expanded={showHelp} title="Cách tính" className="cursor-pointer rounded p-1 text-slate-700 hover:bg-slate-100">
            <QuestionIcon size={20} weight="bold" />
          </button>
          <button type="button" onClick={onClose} aria-label="Đóng" className="cursor-pointer rounded p-1 text-slate-700 hover:bg-slate-100">
            <XIcon size={18} weight="bold" />
          </button>
        </div>
      </div>
      {showHelp && (
        <div className="absolute right-4 top-12 z-20 max-h-[calc(100%-4rem)] w-[620px] max-w-[calc(100%-2rem)] space-y-3 overflow-auto rounded-lg border border-slate-300 bg-white p-5 text-[15px] leading-normal text-slate-900 shadow-lg">{HELP}</div>
      )}
      <form
        className="flex flex-wrap items-end gap-3 border-b border-slate-200 px-5 py-3 text-[15px] text-slate-900"
        onSubmit={(e) => {
          e.preventDefault();
          addCodes();
        }}
      >
        <label className="flex flex-col gap-1 font-semibold">
          ASIN hoặc SKU
          <input autoFocus value={codes} onChange={(e) => setCodes(e.target.value)} placeholder="Dán một hoặc nhiều mã" className={`${inputClass} w-64`} />
        </label>
        <button type="submit" disabled={!codes.trim()} className="cursor-pointer rounded-lg bg-indigo-600 px-4 py-1.5 font-semibold text-white hover:bg-indigo-700 disabled:cursor-default disabled:opacity-50">
          Thêm
        </button>
        <label className="ml-2 flex flex-col gap-1 font-semibold">
          Giữ thêm (ngày)
          <input type="number" min={0} max={MAX_PLAN_DAYS} value={daysText} onChange={(e) => setDaysText(e.target.value)} className={`${inputClass} w-24`} />
        </label>
        {stockDate && <p className="pb-1.5">đến <b>{addDays(stockDate, days).split("-").reverse().join("/")}</b></p>}
        {notFound.length > 0 && <p role="alert" className="w-full font-semibold text-rose-600">Không có trong store này: {notFound.join(", ")}</p>}
      </form>
      <div className="min-h-[460px] flex-1 overflow-auto px-5 py-4">
        {lines.length === 0 ? (
          <p className="py-10 text-center text-sm text-slate-700">Nhập ASIN hoặc SKU để xem dự toán.</p>
        ) : (
          <table className="acc-ton-grid w-full border-separate border-spacing-0 border-l border-t border-slate-300 text-[15px] text-slate-900 tabular-nums">
            <thead>
              <tr>
                <th className={`${head} bg-[#ff9900]`}>SKU</th>
                {INFO.map((c) => <th key={c.label} className={`${head} bg-[#ff9900]`}>{c.label}</th>)}
                {COSTS.map((c) => <th key={c.label} className={`${head} bg-[#ffff00]`}>{c.label}</th>)}
                <th className={`${head} w-9 bg-[#ffff00]`} aria-label="Bỏ" />
              </tr>
              <tr>
                <td className={`${cell} bg-[#fff2cc] font-bold`}>Tổng</td>
                {INFO.map((c, i) => (
                  <td key={c.label} className={`${cell} bg-[#fff2cc] text-right font-bold`}>{i === 0 ? int.format(sumKnown(lines.map((l) => l.units)) ?? 0) : ""}</td>
                ))}
                {COSTS.map((c) => {
                  const total = sumKnown(costs.map(c.value));
                  return <td key={c.label} className={`${cell} bg-[#fff2cc] text-right font-bold ${total != null && total < 0 ? "text-rose-600!" : ""}`}>{money(total)}</td>;
                })}
                <td className={`${cell} bg-[#fff2cc]`} />
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={l.id}>
                  <td className={`${cell} font-bold`}>{l.code}</td>
                  {INFO.map((c, n) => (
                    <td key={c.label} className={`${cell} text-right`}>
                      {n === 0 ? <UnitsInput line={l} onChange={(units) => onLinesChange(lines.map((x) => (x.id === l.id ? { ...x, units } : x)))} /> : c.value(l)}
                    </td>
                  ))}
                  {COSTS.map((c) => {
                    const v = c.value(costs[i]);
                    return <td key={c.label} className={`${cell} text-right ${c.strong ? "font-bold" : ""} ${v != null && v < 0 ? "text-rose-600!" : ""}`}>{money(v)}</td>;
                  })}
                  <td className={`${cell} text-center`}>
                    <button type="button" aria-label={`Bỏ ${l.code}`} title="Bỏ" onClick={() => onLinesChange(lines.filter((x) => x.id !== l.id))} className="cursor-pointer rounded p-0.5 text-slate-700 hover:text-rose-600">
                      <XIcon size={12} weight="bold" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </AccountingAnimatedModal>
  );
}
