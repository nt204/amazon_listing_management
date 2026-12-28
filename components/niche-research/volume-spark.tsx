"use client";

import { useState } from "react";

const W = 120;
const H = 30;
const PAD = 3;
const label = (month: string) => `T${Number(month.slice(5, 7))}/${month.slice(2, 4)}`;

/** Lượt tìm 12 tháng của một từ khoá. Nguồn khác Helium 10 thì ghi rõ, vì các cột bên cạnh là số Helium 10. Bình thường ghi tháng cao nhất, rê chuột tới tháng nào thì ghi tháng đó. */
export function VolumeSpark({ months: all, by }: { months: Array<{ month: string; volume: number }> | undefined; by?: "h10" | "sellersprite" }) {
  const [at, setAt] = useState<number | null>(null);
  const months = all?.slice(-12);
  if (!months || months.length < 2) return <span className="text-slate-700">chưa có</span>;
  const max = Math.max(...months.map((m) => m.volume), 1);
  const step = (W - PAD * 2) / (months.length - 1);
  const points = months.map((m, i) => ({ x: PAD + i * step, y: H - PAD - (m.volume / max) * (H - PAD * 2) }));
  const line = points.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join("");
  const peak = months.reduce((best, m, i) => (m.volume > months[best].volume ? i : best), 0);
  const on = at ?? peak;
  const text = `${label(months[on].month)}: ${months[on].volume.toLocaleString("en-US")}`;
  return (
    <span className="inline-flex flex-col items-end">
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" className="block touch-pan-y"
        aria-label={`Lượt tìm ${label(months[0].month)} tới ${label(months[months.length - 1].month)}, cao nhất ${label(months[peak].month)}: ${months[peak].volume.toLocaleString("en-US")}`}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          setAt(Math.min(months.length - 1, Math.max(0, Math.round(((e.clientX - box.left) / box.width * W - PAD) / step))));
        }}
        onPointerLeave={() => setAt(null)}>
        <path d={`${line}L${(W - PAD).toFixed(1)},${H - PAD}L${PAD},${H - PAD}Z`} fill="#0369a1" fillOpacity={0.12} />
        <path d={line} fill="none" stroke="#0369a1" strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={points[on].x} cy={points[on].y} r={2.75} fill="#0369a1" />
      </svg>
      <span aria-hidden="true" className="text-[12px]/[16px] text-slate-900">{at == null && "cao nhất "}{text}</span>
      {by !== "h10" && <span className="text-[12px]/[16px] text-slate-700">SellerSprite</span>}
    </span>
  );
}
