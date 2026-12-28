"use client";

import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

type Months = Array<{ month: string; volume: number }>;
const short = (month: string) => `T${Number(month.slice(5, 7))}/${month.slice(2, 4)}`;
const count = (v: number) => v.toLocaleString("en-US");

/** Biểu đồ mở ra khi bấm vào từ khoá: lượt tìm từng tháng, dài nhất 3 năm để thấy mùa có lặp lại không. */
export function VolumeChart({ keyword, months, by }: { keyword: string; months: Months; by?: "h10" | "sellersprite" }) {
  const peak = months.reduce((a, b) => (b.volume > a.volume ? b : a));
  const low = months.reduce((a, b) => (b.volume < a.volume ? b : a));
  const source = by === "h10" ? "Helium 10" : "SellerSprite";
  const summary = `Cao nhất ${short(peak.month)}: ${count(peak.volume)}. Thấp nhất ${short(low.month)}: ${count(low.volume)}.`;
  return (
    <div className="pb-3 pt-1 text-[13px]/[20px]">
      <p className="font-medium text-slate-900"><span className="font-bold">Lượt tìm từng tháng ({source}).</span> {summary}</p>
      <div role="img" aria-label={`Lượt tìm từng tháng của ${keyword}, từ ${short(months[0].month)} tới ${short(months[months.length - 1].month)}. ${summary}`} className="mt-2 h-[220px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={months} margin={{ top: 8, right: 28, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="#e2e8f0" />
            <XAxis dataKey="month" tickFormatter={short} minTickGap={28} tickLine={false} axisLine={{ stroke: "#cbd5e1" }} tick={{ fontSize: 12, fill: "#334155" }} />
            <YAxis width={56} allowDecimals={false} tickFormatter={count} tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: "#334155" }} />
            <Tooltip isAnimationActive={false} cursor={{ stroke: "#64748b", strokeWidth: 1 }}
              content={({ active, payload }) => {
                const m = active ? (payload?.[0]?.payload as Months[number] | undefined) : undefined;
                return m ? (
                  <div className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[13px]/[18px] text-slate-900 shadow-sm">
                    <span className="font-bold tabular-nums">{count(m.volume)}</span> lượt, tháng {m.month.slice(5)}/{m.month.slice(0, 4)}
                  </div>
                ) : null;
              }} />
            <Area type="linear" dataKey="volume" stroke="#0369a1" strokeWidth={2} fill="#0369a1" fillOpacity={0.1} dot={false} activeDot={{ r: 4, fill: "#0369a1", stroke: "#fff", strokeWidth: 2 }} isAnimationActive={false} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
