"use client";

import { useMemo, useState } from "react";
import { CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { AsinRecord } from "@/lib/niche-research/asin-refresh";

// Biểu đồ lịch sử số liệu của một ASIN trong popup Chi tiết ASIN (bố cục học theo biểu đồ Helium 10:
// 3-4 tab số liệu, các khoảng thời gian, đường trung bình, đường xu hướng, khung giá trị khi rê chuột).
// Số liệu là của hệ thống: mỗi chấm là MỘT lần quét hoặc crawl lại đã lưu (thường hằng tuần), không phải số từng ngày,
// nên vẽ đường gấp khúc có chấm tại điểm thật chứ không làm mượt.

type MetricId = "sales" | "bsr" | "reviews" | "price";

const METRICS: Array<{
  id: MetricId;
  tab: string;
  label: string;
  pick: (record: AsinRecord) => number | null | undefined;
  format: (value: number) => string;
  /** BSR: số nhỏ là tốt nên đảo trục để xu hướng tốt đi lên. */
  lowerIsBetter?: boolean;
}> = [
  {
    id: "sales",
    tab: "Sales",
    label: "Sales/tháng (ước tính)",
    pick: (r) => r.row.metrics?.monthlySales,
    format: (v) => Math.round(v).toLocaleString("en-US"),
  },
  {
    id: "bsr",
    tab: "BSR",
    label: "BSR (rank thấp = tốt)",
    pick: (r) => r.row.metrics?.bsr,
    format: (v) => `#${Math.round(v).toLocaleString("en-US")}`,
    lowerIsBetter: true,
  },
  {
    id: "reviews",
    tab: "Review",
    label: "Số review",
    pick: (r) => r.row.metrics?.reviews,
    format: (v) => Math.round(v).toLocaleString("en-US"),
  },
  {
    id: "price",
    tab: "Giá",
    label: "Giá",
    pick: (r) => r.row.metrics?.price,
    format: (v) => `$${v.toFixed(2)}`,
  },
];

const RANGES: Array<{ id: string; label: string; days: number | null }> = [
  { id: "30", label: "30 ngày", days: 30 },
  { id: "90", label: "90 ngày", days: 90 },
  { id: "365", label: "1 năm", days: 365 },
  { id: "all", label: "Tất cả", days: null },
];

const MIN_POINTS = 3;
const MIN_POINTS_FOR_AVERAGE = 5;
const AVERAGE_WINDOW = 3;
const DAY_MS = 86_400_000;

interface Point {
  t: number;
  value: number;
  average?: number;
  trend?: number;
}

const dateOnly = (t: number) => new Date(t).toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit", timeZone: "Asia/Ho_Chi_Minh" });
const dateTime = (t: number) =>
  new Date(t).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Ho_Chi_Minh" });

/** Đường xu hướng tuyến tính (bình phương tối thiểu) theo thời gian tính bằng ngày. */
function withTrend(points: Point[]): Point[] {
  const n = points.length;
  if (n < MIN_POINTS) return points;
  const x0 = points[0].t;
  const xs = points.map((p) => (p.t - x0) / DAY_MS);
  const meanX = xs.reduce((a, b) => a + b, 0) / n;
  const meanY = points.reduce((a, p) => a + p.value, 0) / n;
  let num = 0;
  let den = 0;
  xs.forEach((x, i) => {
    num += (x - meanX) * (points[i].value - meanY);
    den += (x - meanX) ** 2;
  });
  if (den === 0) return points;
  const slope = num / den;
  return points.map((p, i) => ({ ...p, trend: meanY + slope * (xs[i] - meanX) }));
}

/** Trung bình trượt AVERAGE_WINDOW điểm gần nhất; chỉ có ý nghĩa khi đủ nhiều điểm. */
function withAverage(points: Point[]): Point[] {
  if (points.length < MIN_POINTS_FOR_AVERAGE) return points;
  return points.map((p, i) => {
    if (i < AVERAGE_WINDOW - 1) return p;
    const slice = points.slice(i - AVERAGE_WINDOW + 1, i + 1);
    return { ...p, average: slice.reduce((a, s) => a + s.value, 0) / slice.length };
  });
}

export function AsinHistoryChart({ records, loading }: { records: AsinRecord[]; loading: boolean }) {
  const [metricId, setMetricId] = useState<MetricId>("sales");
  const [rangeId, setRangeId] = useState("all");
  // Mốc "bây giờ" cố định lúc mở popup, để các khoảng 30 / 90 ngày không đổi giữa các lần vẽ lại.
  const [now] = useState(() => Date.now());
  const metric = METRICS.find((m) => m.id === metricId) ?? METRICS[0];
  const range = RANGES.find((r) => r.id === rangeId) ?? RANGES[3];

  const points = useMemo(() => {
    const since = range.days == null ? -Infinity : now - range.days * DAY_MS;
    const raw: Point[] = [];
    for (const record of records) {
      const value = metric.pick(record);
      const t = new Date(record.capturedAt).getTime();
      if (value == null || value < 0 || !Number.isFinite(t) || t < since) continue;
      raw.push({ t, value });
    }
    raw.sort((a, b) => a.t - b.t);
    return withTrend(withAverage(raw));
  }, [records, metric, range, now]);

  const hasAverage = points.some((p) => p.average != null);
  const hasTrend = points.some((p) => p.trend != null);

  return (
    <section className="rounded-lg border border-[#DBEAFE] bg-white">
      <h3 className="rounded-t-lg bg-[#DBEAFE] px-4 py-2 text-[13px]/[18px] font-semibold text-[#1E40AF]">
        Lịch sử số liệu <span className="font-medium tabular-nums text-[#2563EB]">{records.length ? `${records.length} lần ghi` : ""}</span>
      </h3>
      <div className="px-4 pb-4 pt-3">
        <div role="group" aria-label="Chọn số liệu" className="mx-auto flex max-w-xl rounded-full bg-slate-200 p-1">
          {METRICS.map((m) => (
            <button
              key={m.id}
              type="button"
              aria-pressed={m.id === metricId}
              onClick={() => setMetricId(m.id)}
              className={`min-h-[32px] flex-1 rounded-full px-3 text-[13px] font-medium transition-colors duration-150 ${
                m.id === metricId ? "bg-white text-[#0F172A] shadow-sm" : "text-slate-600 hover:text-[#0F172A]"
              }`}
            >
              {m.tab}
            </button>
          ))}
        </div>
        <div role="group" aria-label="Khoảng thời gian" className="mt-3 flex justify-center gap-4 text-[13px]">
          {RANGES.map((r) => (
            <button
              key={r.id}
              type="button"
              aria-pressed={r.id === rangeId}
              onClick={() => setRangeId(r.id)}
              className={`underline underline-offset-2 transition-colors duration-150 ${
                r.id === rangeId ? "font-semibold text-[#2563EB]" : "text-slate-600 hover:text-[#0F172A]"
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>

        {loading ? (
          <p className="py-10 text-center text-slate-500">Đang tải lịch sử…</p>
        ) : points.length < MIN_POINTS ? (
          <p className="py-10 text-center text-slate-500">
            Chưa đủ dữ liệu: cần ít nhất {MIN_POINTS} lần quét có {metric.tab} trong khoảng này (hiện có {points.length}).
            <br />
            <span className="text-[13px]">Bấm ↻ ở thanh trên để crawl lại, hoặc chọn khoảng &ldquo;Tất cả&rdquo;.</span>
          </p>
        ) : (
          <>
            <div role="img" aria-label={`Biểu đồ ${metric.label} theo thời gian, ${points.length} điểm`} className="mt-2 h-[260px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={points} margin={{ top: 10, right: 16, left: 0, bottom: 4 }}>
                  <CartesianGrid vertical={false} stroke="#E2E8F0" />
                  <XAxis
                    dataKey="t"
                    type="number"
                    scale="time"
                    domain={["dataMin", "dataMax"]}
                    tickFormatter={dateOnly}
                    tick={{ fontSize: 12, fill: "#64748B" }}
                    tickLine={false}
                    padding={{ left: 8, right: 8 }}
                  />
                  <YAxis
                    reversed={metric.lowerIsBetter}
                    domain={metric.id === "bsr" ? ["auto", "auto"] : [0, "auto"]}
                    tickFormatter={(v: number) => metric.format(v)}
                    tick={{ fontSize: 12, fill: "#64748B" }}
                    axisLine={false}
                    tickLine={false}
                    width={64}
                  />
                  <Tooltip
                    cursor={{ stroke: "#94A3B8", strokeDasharray: "3 3" }}
                    content={({ active, payload }) => {
                      const p = active ? (payload?.[0]?.payload as Point | undefined) : undefined;
                      if (!p) return null;
                      return (
                        <div className="rounded-md border border-slate-300 bg-white px-3 py-2 text-[13px]/[18px] shadow-md">
                          <p className="font-semibold tabular-nums">{dateTime(p.t)}</p>
                          <p className="tabular-nums">
                            <span aria-hidden="true" className="mr-1.5 inline-block size-2 rounded-full bg-[#2563EB]" />
                            {metric.tab}: <b>{metric.format(p.value)}</b>
                          </p>
                          {p.average != null && (
                            <p className="tabular-nums">
                              <span aria-hidden="true" className="mr-1.5 inline-block size-2 rounded-full bg-[#16A34A]" />
                              Trung bình {AVERAGE_WINDOW} lần: <b>{metric.format(p.average)}</b>
                            </p>
                          )}
                        </div>
                      );
                    }}
                  />
                  <Line type="linear" dataKey="value" name={metric.tab} stroke="#2563EB" strokeWidth={2} dot={{ r: 3, fill: "#2563EB" }} activeDot={{ r: 5 }} isAnimationActive={false} />
                  {hasAverage && (
                    <Line type="linear" dataKey="average" name="Trung bình" stroke="#16A34A" strokeWidth={2} dot={false} connectNulls isAnimationActive={false} />
                  )}
                  {hasTrend && (
                    <Line type="linear" dataKey="trend" name="Xu hướng" stroke="#94A3B8" strokeWidth={1.5} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
                  )}
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <ul className="mt-1 flex flex-wrap justify-center gap-x-5 gap-y-1 text-[12px] text-slate-600">
              <li className="flex items-center gap-1.5">
                <span aria-hidden="true" className="inline-block h-0.5 w-4 bg-[#2563EB]" />
                {metric.tab}
              </li>
              {hasTrend && (
                <li className="flex items-center gap-1.5">
                  <span aria-hidden="true" className="inline-block w-4 border-t-2 border-dashed border-slate-400" />
                  Xu hướng
                </li>
              )}
              {hasAverage && (
                <li className="flex items-center gap-1.5">
                  <span aria-hidden="true" className="inline-block h-0.5 w-4 bg-[#16A34A]" />
                  Trung bình {AVERAGE_WINDOW} lần gần nhất
                </li>
              )}
            </ul>
          </>
        )}
        <p className="mt-2 text-center text-[12px] text-slate-500">
          Mỗi chấm là một lần quét hoặc crawl lại đã lưu, không phải số từng ngày. Sales là ước tính của SellerSprite / Helium 10.
        </p>
      </div>
    </section>
  );
}
