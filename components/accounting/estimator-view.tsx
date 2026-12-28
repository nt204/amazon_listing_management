"use client";

import { useState, type ReactNode } from "react";
import { QuestionIcon } from "@phosphor-icons/react";
import { CATEGORIES, estimatePhoi, type CategoryName } from "@/lib/accounting/fba-estimate";
import { MAX_PLAN_DAYS } from "@/lib/accounting/storage-fee-plan";

type Units = "metric" | "imperial";
const UNIT = {
  metric: { size: "cm", weight: "gram", perIn: 2.54, perLb: 453.59237 },
  imperial: { size: "inch", weight: "lb", perIn: 1, perLb: 1 },
} as const;
const FIELDS = ["long", "wide", "high", "weight", "price", "baseCost", "qty", "days"] as const;
type Field = (typeof FIELDS)[number];

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const int = new Intl.NumberFormat("en-US");
const input = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[15px]! text-slate-900 focus:border-indigo-500 focus:outline-hidden";
const parse = (s: string) => {
  const n = Number(s.trim().replace(",", "."));
  return s.trim() === "" || !Number.isFinite(n) || n < 0 ? null : n;
};

function Labeled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-[14px] font-semibold text-slate-900">
      {label}
      {children}
    </label>
  );
}

const HELP = (
  <>
    <p><b>Cân tính phí:</b> số lớn hơn giữa cân thật và cân quy đổi (dài × rộng × cao theo inch, chia 139). Cỡ Small standard dùng cân thật.</p>
    <p><b>Phí chia kho</b> (placement): Amazon thu để chuyển hàng sang các kho khác. Lấy mức cao nhất theo cỡ hàng và cân tính phí. Gửi từ 5 thùng giống nhau trở lên và để Amazon chia kho thì không mất.</p>
    <p><b>Phí sàn</b> (referral): phần trăm giá bán theo ngành hàng, đa số ngành ít nhất $0.30. Quần áo: đến $15 là 5%, đến $20 là 10%, trên $20 là 17%.</p>
    <p><b>Phí giao hàng FBA:</b> theo cỡ hàng, cân tính phí, giá bán và ngành hàng (quần áo có bảng giá riêng), đã cộng 3.5% nhiên liệu. Bảng giá Amazon 15/01–14/10/2027, mùa cao điểm từ 15/10 sẽ cao hơn.</p>
    <p><b>Phí lưu kho:</b> thể tích × đơn giá tháng, cộng theo từng ngày. Hàng Standard: tháng 1–9 $0.78, tháng 10–12 $2.40 mỗi cu.ft.</p>
    <p><b>Phí hàng tồn lâu:</b> thu thêm từ ngày 181, nằm càng lâu giá càng cao.</p>
    <p><b>Phí rút / hủy hàng</b> (removal): trả một lần, theo cân tính phí. Quần áo, giày, trang sức, đồng hồ có thể bị thu cao hơn.</p>
    <p><b>Tiền thanh lý nhận về:</b> 5% giá bán − 15% Amazon thu trên số đó − phí xử lý. Số âm là lỗ.</p>
    <p><b>Chưa gồm:</b> quảng cáo, phí đóng đơn của sách và đĩa, hàng khách trả, cước gửi sang Mỹ (trừ khi đã nằm trong giá vốn).</p>
  </>
);

interface CostRow {
  name: string;
  value: number | null | undefined;
}
interface CostGroup {
  title: string;
  bar: string;
  rows: CostRow[];
}

export function EstimatorView() {
  const [units, setUnits] = useState<Units>("metric");
  const [category, setCategory] = useState<CategoryName | "">("");
  const [start, setStart] = useState(() => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10));
  const [showHelp, setShowHelp] = useState(false);
  const [form, setForm] = useState<Record<Field, string>>({ long: "", wide: "", high: "", weight: "", price: "", baseCost: "", qty: "100", days: "90" });

  const switchUnits = (next: Units) => {
    if (next === units) return;
    const convert = (s: string, from: number, to: number) => {
      const n = parse(s);
      return n == null ? s : String(Number(((n / from) * to).toFixed(4)));
    };
    const [a, b] = [UNIT[units], UNIT[next]];
    setForm((f) => ({ ...f, long: convert(f.long, a.perIn, b.perIn), wide: convert(f.wide, a.perIn, b.perIn), high: convert(f.high, a.perIn, b.perIn), weight: convert(f.weight, a.perLb, b.perLb) }));
    setUnits(next);
  };

  const v = Object.fromEntries(FIELDS.map((k) => [k, parse(form[k])])) as Record<Field, number | null>;
  const u = UNIT[units];
  const qty = Math.floor(v.qty ?? 0);
  const days = Math.min(Math.floor(v.days ?? 0), MAX_PLAN_DAYS);
  const ready = !!(v.long && v.wide && v.high && v.weight && v.price && category && start);
  const est = ready && category
    ? estimatePhoi({
        sidesIn: [v.long! / u.perIn, v.wide! / u.perIn, v.high! / u.perIn],
        unitLb: v.weight! / u.perLb,
        price: v.price!,
        baseCost: v.baseCost,
        days,
        start,
        category,
      })
    : null;

  const field = (key: Field, label: string) => (
    <Labeled label={label}>
      <input inputMode="decimal" value={form[key]} onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))} className={input} />
    </Labeled>
  );
  const lb = est ? `${est.size.shipLb.toFixed(2)} lb` : "";
  // Thêm khoản ước tính mới: thêm một dòng vào đúng nhóm
  const costs: CostGroup[] = [
    {
      title: "Đưa hàng vào kho Amazon",
      bar: "bg-amber-200",
      rows: [
        { name: "Giá vốn", value: est?.baseCost },
        { name: "Phí chia kho", value: est?.placement },
      ],
    },
    {
      title: "Bán được hàng",
      bar: "bg-sky-200",
      rows: [
        { name: est ? `Phí sàn (${Number(((est.referral / v.price!) * 100).toFixed(1))}%)` : "Phí sàn", value: est?.referral },
        { name: "Phí giao hàng FBA", value: est?.fulfillment },
      ],
    },
    {
      title: "Hàng nằm trong kho",
      bar: "bg-violet-200",
      rows: [
        { name: "Phí lưu kho", value: est?.storage },
        { name: "Phí hàng tồn lâu", value: est?.aged },
      ],
    },
  ];
  const unsold: CostGroup = {
    title: "Nếu không bán được, chọn một trong hai",
    bar: "bg-rose-200",
    rows: [
      { name: "Phí rút / hủy hàng", value: est?.removal },
      { name: "Tiền thanh lý nhận về", value: est?.liquidation },
    ],
  };
  const amount = (n: number | null | undefined, extra = "") => (
    <td className={`whitespace-nowrap px-4 py-3 text-right align-top text-[15px]! ${extra} ${n != null && n < 0 ? "text-rose-700!" : ""}`}>{n == null ? "–" : usd.format(n)}</td>
  );
  const group = (g: CostGroup) => (
    <tbody key={g.title}>
      <tr>
        <th colSpan={3} scope="colgroup" className={`${g.bar} px-4 py-2 text-left text-[15px]! font-bold text-slate-900`}>{g.title}</th>
      </tr>
      {g.rows.map((r) => (
        <tr key={r.name} className="border-b border-slate-200">
          <td className="px-4 py-3 align-top text-[15px]! font-semibold! text-slate-900">{r.name}</td>
          {amount(r.value, "font-semibold")}
          {amount(r.value == null ? null : r.value * qty)}
        </tr>
      ))}
    </tbody>
  );
  const heading = (title: string) => <h2 className="mb-3 border-b border-slate-200 pb-1.5 text-[15px] font-bold text-slate-900">{title}</h2>;
  const noBase = !!est && est.baseCost == null;

  return (
    <div className="h-full overflow-auto p-4 pb-24">
      <div className="mx-auto grid max-w-[1240px] items-start gap-4 lg:grid-cols-[380px_minmax(0,1fr)]">
        <section aria-label="Thông tin phôi" className="space-y-6 rounded-xl border border-slate-300 bg-white p-5 lg:sticky lg:top-0">
          <div>
            <div className="mb-3 flex items-center justify-between border-b border-slate-200 pb-1.5">
              <h2 className="text-[15px] font-bold text-slate-900">Phôi đã đóng gói</h2>
              <div role="group" aria-label="Đơn vị đo" className="flex rounded-lg bg-slate-100 p-0.5">
                {(["metric", "imperial"] as const).map((k) => (
                  <button key={k} type="button" aria-pressed={units === k} onClick={() => switchUnits(k)} className={`cursor-pointer rounded-md px-2.5 py-1 text-[13px] font-semibold ${units === k ? "bg-white text-slate-900 shadow-xs" : "text-slate-700 hover:text-slate-900"}`}>
                    {UNIT[k].size}, {UNIT[k].weight}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              {field("long", `Dài (${u.size})`)}
              {field("wide", `Rộng (${u.size})`)}
              {field("high", `Cao (${u.size})`)}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3">{field("weight", `Cân nặng (${u.weight})`)}</div>
          </div>
          <div>
            {heading("Ngành hàng và giá")}
            <Labeled label="Ngành hàng">
              <select value={category} onChange={(e) => setCategory(e.target.value as CategoryName | "")} className={`${input} cursor-pointer`}>
                <option value="">Chọn ngành hàng</option>
                {Object.keys(CATEGORIES).map((name) => (
                  <option key={name} value={name}>{name}</option>
                ))}
              </select>
            </Labeled>
            <div className="mt-3 grid grid-cols-2 gap-3">
              {field("price", "Giá bán ($)")}
              {field("baseCost", "Giá vốn ($)")}
            </div>
          </div>
          <div>
            {heading("Kế hoạch nhập kho")}
            <div className="grid grid-cols-2 gap-3">
              {field("qty", "Số lượng")}
              {field("days", "Nằm kho (ngày)")}
              <Labeled label="Ngày nhập kho">
                <input type="date" value={start} onChange={(e) => setStart(e.target.value)} className={input} />
              </Labeled>
            </div>
          </div>
        </section>

        <section aria-label="Chi phí ước tính" className="relative overflow-hidden rounded-xl border border-slate-300 bg-white">
          <div className="flex items-start justify-between gap-4 border-b border-slate-300 px-5 py-4">
            {est ? (
              <div>
                <div className="flex flex-wrap items-end gap-x-5 gap-y-2 tabular-nums text-slate-900">
                  {[
                    { label: "Giá bán", text: usd.format(v.price!), tone: "" },
                    { label: "−" },
                    { label: noBase ? "Chi phí, chưa có giá vốn" : "Tổng chi phí", text: usd.format(est.total), tone: "" },
                    { label: "=" },
                    { label: "Còn lại mỗi cái", text: est.left == null ? "Nhập giá vốn" : usd.format(est.left), tone: est.left == null ? "text-slate-700" : est.left < 0 ? "text-rose-700" : "text-emerald-700" },
                  ].map((x) =>
                    x.text ? (
                      <div key={x.label}>
                        <div className="text-[14px] text-slate-800">{x.label}</div>
                        <div className={`text-[26px] font-bold leading-tight ${x.tone}`}>{x.text}</div>
                      </div>
                    ) : (
                      <div key={x.label} aria-hidden className="text-[26px] leading-tight text-slate-700">{x.label}</div>
                    ),
                  )}
                </div>
                <p className="mt-2 text-[14px] text-slate-800">
                  Cỡ {est.size.tier}, {est.size.cuft.toFixed(3)} cu.ft, tính phí theo {lb}
                  {est.left != null && `. Còn lại ${((est.left / v.price!) * 100).toFixed(1)}% giá bán`}
                </p>
              </div>
            ) : (
              <p role={ready ? "alert" : undefined} className={`py-2 text-[15px] font-semibold ${ready ? "text-rose-700" : "text-slate-900"}`}>
                {ready ? "Phôi này thuộc cỡ Oversize, app chưa có bảng giá cho cỡ này." : "Nhập kích thước, cân nặng, ngành hàng và giá bán để ra số cho các khoản dưới đây."}
              </p>
            )}
            <button type="button" onClick={() => setShowHelp((s) => !s)} aria-label="Cách tính" aria-expanded={showHelp} title="Cách tính" className="shrink-0 cursor-pointer rounded p-1 text-slate-700 hover:bg-slate-100">
              <QuestionIcon size={22} weight="bold" />
            </button>
          </div>
          {showHelp && <div className="absolute right-4 top-14 z-20 max-h-[calc(100%-4.5rem)] w-[640px] max-w-[calc(100%-2rem)] space-y-2.5 overflow-auto rounded-lg border border-slate-300 bg-white p-5 text-[14px] leading-normal text-slate-900 shadow-lg">{HELP}</div>}
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-slate-900 tabular-nums">
              <thead>
                <tr className="text-[14px]! text-slate-900">
                  <th className="px-4 py-2.5 text-left text-[14px]! font-semibold">Khoản</th>
                  <th className="w-[160px] px-4 py-2.5 text-right text-[14px]! font-semibold">1 cái</th>
                  <th className="w-[180px] px-4 py-2.5 text-right text-[14px]! font-semibold">{int.format(qty)} cái</th>
                </tr>
              </thead>
              {costs.map(group)}
              <tbody>
                <tr className="bg-slate-100 font-bold">
                  <td className="px-4 py-3 text-[15px]! font-bold!">{noBase ? "Tổng chi phí, chưa có giá vốn" : "Tổng chi phí"}</td>
                  {amount(est?.total, "font-bold")}
                  {amount(est ? est.total * qty : null, "font-bold")}
                </tr>
                <tr className="bg-slate-100 font-bold">
                  <td className="px-4 py-3 text-[15px]! font-bold!">Còn lại nếu bán hết</td>
                  {amount(est?.left, "font-bold")}
                  {amount(est?.left == null ? null : est.left * qty, "font-bold")}
                </tr>
              </tbody>
              {group(unsold)}
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
