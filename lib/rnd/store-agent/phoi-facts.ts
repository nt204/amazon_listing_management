// Hồ sơ của phôi in trong mục "Phôi và giá vốn": P/L mỗi cái, phí FBA, hạn đặt hàng, từ khoá, số ngách. Tính thuần: không DB, không đọc file.
// Màn hình cũng dùng file này nên không import dữ liệu thị trường ở đây (phần đếm nằm ở phoi-cost.ts).

// ---------- P/L mỗi cái ----------

/** Dùng cho phôi store chưa bán đủ. Công thức P/L của SOP R&D 2026 (tab "1. NGHIÊN CỨU PHÔI", dòng 18–29). TACOS là mức SOP đặt sẵn, không phải số đo. */
export const SOP = { referral: 0.15, tacosTest: 0.3, tacosWin: 0.25, taxOnAds: 0.1, taxOnPrice: 0.01, taxOnReferral: 0.1, otherOnPrice: 0.03 } as const;
/** Store bán từ chừng này cái của phôi trong năm thì mới lấy giá vốn và quảng cáo thật để tính. */
export const ENOUGH_SOLD = 100;

export interface UnitMoney { price: number; base: number; /** FBA + hoa hồng. */ amazon: number; ads: number; other: number; profit: number; /** Lãi / giá vốn, như SOP. */ roi: number | null }
export interface PlCase extends UnitMoney { kind: "real" | "test" | "win"; label: string }
/** Tổng tiền trong Báo Cáo Tháng (SKU Monthly) của một nhóm SKU. */
export interface Sold { q: number; revenue: number; amazon: number; base: number; ads: number; profit: number; /** Tháng cuối có số. */ to: number }
export interface Plan { cases: PlCase[]; /** Thiếu gì nên chưa tính được cột dự tính. */ missing: string[];
  /** Tháng chưa chốt sổ mà bảng "Số bán của store" có tính, còn P/L thì chưa. */ open?: number;
  /** Phôi store chưa bán đủ: giá bán, giá vốn lấy ở đâu. */ from?: { price: string; base: string };
  /** Hàng FBM: không có phí FBA, giá vốn gồm cả giao hàng. */ fbm?: true }

const cents = (v: number) => Math.round(v * 100) / 100;
export function planned(price: number, base: number, fba: number, tacos: number): UnitMoney {
  const referral = price * SOP.referral;
  const ads = cents(price * tacos);
  const amazon = cents(fba + referral);
  const other = cents(ads * SOP.taxOnAds + price * SOP.taxOnPrice + referral * SOP.taxOnReferral + price * SOP.otherOnPrice);
  const profit = cents(price - base - amazon - ads - other);
  return { price: cents(price), base: cents(base), amazon, ads, other, profit, roi: base > 0 ? profit / base : null };
}
/** Số thật chia đều cho mỗi cái. "Khác" là phần còn lại của Báo Cáo Tháng: thuế, lưu kho, placement, hàng trả. */
export function perUnit(s: Sold): UnitMoney {
  const [price, base, amazon, ads, profit] = [s.revenue, Math.abs(s.base), Math.abs(s.amazon), Math.abs(s.ads), s.profit].map((v) => cents(v / s.q));
  return { price, base, amazon, ads, profit, other: cents(price - base - amazon - ads - profit), roi: base > 0 ? profit / base : null };
}
export const addSold = (list: Sold[]): Sold | null => (list.length ? list.reduce((a, b) => ({
  q: a.q + b.q, revenue: a.revenue + b.revenue, amazon: a.amazon + b.amazon, base: a.base + b.base, ads: a.ads + b.ads, profit: a.profit + b.profit, to: Math.max(a.to, b.to),
})) : null);

export interface PlanInput {
  year: number;
  /** pair: đúng cặp ngách × phôi; phoi: mọi ngách trên phôi này. */
  pair: Sold | null; phoi: Sold | null;
  /** Cặp đang bán, chỉ xét còn nên nuôi không: in số thật là đủ. */
  running: boolean;
  ownPrice: number | null; marketPrice: number | null; fba: number | null;
  /** Giá bán store, giá vốn, phí FBA chỉ dùng khi store chưa bán đủ phôi này. quote: lô gần nhất, hoặc giá sup báo. bulk = giá khi đặt nhiều, nếu file có ghi. */
  quote: { price: number; bulk: number | null; from: string } | null;
  /** Mục FBM của store: quote phải là giá đã gồm giao hàng, fba bỏ qua. */
  fbm?: boolean;
  /** Tháng chưa chốt sổ đang được cộng tạm vào số bán. */
  openMonth?: number | null;
}
export function plPlan(x: PlanInput): Plan {
  return x.fbm ? { ...planOf({ ...x, fba: 0 }), fbm: true } : planOf(x);
}
function planOf(x: PlanInput): Plan {
  const enough = (s: Sold | null) => (s && s.q >= ENOUGH_SOLD ? s : null);
  const market = x.marketPrice != null && x.marketPrice > 0 ? x.marketPrice : null;
  const pair = enough(x.pair);
  const sold = pair ?? enough(x.phoi);
  if (sold) {
    // Phôi đã bán: phí thật hay cao hơn công thức SOP (ly 14oz: công thức ra lãi $3,8, sổ ghi $1,6), nên cột test giữ mọi khoản thật, chỉ đổi quảng cáo
    const real = perUnit(sold);
    const cases: PlCase[] = [{ kind: "real", label: `Thật, ${pair ? "cặp này" : "cả phôi"} T1–T${sold.to}/${x.year}`, ...real }];
    const open = x.openMonth && x.openMonth > sold.to ? { open: x.openMonth } : {};
    if (x.running) return { cases, missing: [], ...open };
    const tacos = Math.max(SOP.tacosTest, real.price > 0 ? real.ads / real.price : 0);
    const ads = cents(real.price * tacos);
    const other = cents(real.other + (ads - real.ads) * SOP.taxOnAds);
    const profit = cents(real.price - real.base - real.amazon - ads - other);
    cases.push({ kind: "test", label: "Dự tính khi test", ...real, ads, other, profit, roi: real.base > 0 ? profit / real.base : null });
    return { cases, missing: [], ...open };
  }
  if (x.running) return { cases: [], missing: [] };
  // Phôi mới, hoặc bán chưa đủ: chưa chứng minh được khách trả giá cao nên lấy giá thấp hơn trong hai giá (SOP tab 1.2)
  const own = x.ownPrice != null && x.ownPrice > 0 ? x.ownPrice : null;
  const price = own != null && market != null ? Math.min(own, market) : market ?? own;
  const missing = [price == null && "giá bán", x.quote == null && "giá vốn", x.fba == null && "phí FBA"].filter((m): m is string => Boolean(m));
  if (price == null || x.quote == null || x.fba == null) return { cases: [], missing };
  const { price: base, bulk, from } = x.quote;
  return {
    missing, from: { price: price === market ? "Giá giữa của mẫu trên Amazon" : "Giá store đang bán", base: from },
    cases: [
      { kind: "test", label: "Dự tính khi test", ...planned(price, base, x.fba, SOP.tacosTest) },
      { kind: "win", label: "Dự tính khi win", ...planned(price, bulk ?? base, x.fba, SOP.tacosWin) },
    ],
  };
}

const usd = (v: number) => `${v < 0 ? "−" : ""}$${Math.abs(v).toFixed(2)}`;
export const PL_ROWS: Array<{ name: string; show: (c: UnitMoney) => string }> = [
  { name: "Giá bán", show: (c) => usd(c.price) },
  { name: "Giá vốn", show: (c) => usd(c.base) },
  { name: "Phí Amazon (FBA, hoa hồng)", show: (c) => usd(c.amazon) },
  { name: "Quảng cáo", show: (c) => `${usd(c.ads)}${c.price > 0 ? ` (${Math.round((c.ads / c.price) * 100)}%)` : ""}` },
  { name: "Thuế, phí khác", show: (c) => usd(c.other) },
  { name: "Lãi mỗi cái", show: (c) => usd(c.profit) },
  { name: "ROI", show: (c) => (c.roi == null ? "–" : `${c.roi < 0 ? "−" : ""}${Math.abs(Math.round(c.roi * 100))}%`) },
];
export const planNote = (p: Plan): string | null => (p.missing.length ? `Chưa tính được P/L dự tính, còn thiếu: ${p.missing.map((m) => (p.fbm && m === "giá vốn" ? "giá vốn gồm giao hàng" : m)).join(", ")}.` : null);

/** Bảng "Cách tính" mở từ nút hỏi ở mục Phôi và giá vốn: số lấy từ đâu, từng dòng của từng cột tính ra sao. */
export interface PlanWhy { intro: string; rows: Array<{ name: string; how: string[] }>; note: string }
export function planWhy(p: Plan): PlanWhy | null {
  if (!p.cases.length) return null;
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const real = p.cases.find((c) => c.kind === "real");
  const minus = (v: number) => (v < 0 ? ` + ${usd(-v)}` : ` − ${usd(v)}`);
  const ends = (c: PlCase) => [
    `${usd(c.price)}${[c.base, c.amazon, c.ads, c.other].map(minus).join("")} = ${usd(c.profit)}`,
    c.roi == null ? "Chưa có giá vốn nên không tính" : `Lãi ${usd(c.profit)} ÷ giá vốn ${usd(c.base)} = ${PL_ROWS[6].show(c)}`,
  ];
  const how = (c: PlCase): string[] => {
    if (c.kind === "real") return [
      `Doanh thu ÷ số cái bán = ${usd(c.price)}`, `Basecost ÷ số cái bán = ${usd(c.base)}`,
      `Tiền Amazon trừ trên đơn (${p.fbm ? "" : "FBA, "}hoa hồng, giảm giá) ÷ số cái bán = ${usd(c.amazon)}`, `Tiền quảng cáo ÷ số cái bán = ${usd(c.ads)}`,
      `Phần còn lại: thuế, lưu kho, placement, hàng trả, rút hàng = ${usd(c.other)}`, ...ends(c),
    ];
    if (real) {
      const more = cents(c.ads - real.ads);
      return [
        "Như cột thật", "Như cột thật", "Như cột thật",
        more > 0 ? `${pct(SOP.tacosTest)} × ${usd(c.price)} = ${usd(c.ads)}` : `Như cột thật, vì đã từ ${pct(SOP.tacosTest)} giá bán`,
        more > 0 ? `${usd(real.other)} + thuế ${pct(SOP.taxOnAds)} trên ${usd(more)} quảng cáo tăng thêm = ${usd(c.other)}` : "Như cột thật", ...ends(c),
      ];
    }
    const tacos = c.kind === "win" ? SOP.tacosWin : SOP.tacosTest;
    const base = p.from ? p.from.base.charAt(0).toUpperCase() + p.from.base.slice(1) : "Giá vốn về kho";
    return [
      `${p.from?.price ?? "Giá bán dự tính"}: ${usd(c.price)}`,
      `${c.kind === "win" && c.base !== p.cases[0].base ? "Giá khi đặt nhiều" : base}: ${usd(c.base)}`,
      `${p.fbm ? "Hoa hồng" : `FBA ${usd(cents(c.amazon - c.price * SOP.referral))} + hoa hồng`} ${pct(SOP.referral)} giá bán = ${usd(c.amazon)}`,
      `${pct(tacos)} × ${usd(c.price)} = ${usd(c.ads)}`,
      `Thuế ${pct(SOP.taxOnAds)} quảng cáo, ${pct(SOP.taxOnReferral)} hoa hồng, ${pct(SOP.taxOnPrice)} giá bán; phí khác ${pct(SOP.otherOnPrice)} giá bán = ${usd(c.other)}`, ...ends(c),
    ];
  };
  const cells = p.cases.map(how);
  // Nhãn cột đã ghi số thuộc cặp này hay cả phôi, và từ tháng nào tới tháng nào
  const span = real?.label.match(/T\d+–T\d+\/\d+/)?.[0];
  const intro = !real ? `Store chưa bán đủ ${ENOUGH_SOLD} cái của phôi này nên chưa có số thật, các cột dưới là dự tính.`
    : `Cột thật lấy từ Báo Cáo Tháng trong Accounting${span ? `, ${span}` : ""}${p.open ? `, T${p.open} chưa chốt sổ nên chưa tính` : ""}. ${real.label.startsWith("Thật, cặp này") ? "Cộng mọi SKU đúng ngách và phôi này" : `Cặp này chưa bán đủ ${ENOUGH_SOLD} cái nên cộng mọi SKU dùng phôi này, ở mọi ngách`}, rồi chia cho số cái đã bán.`;
  return { intro, rows: PL_ROWS.map((r, i) => ({ name: p.fbm && r.name.startsWith("Phí Amazon") ? "Phí Amazon (hoa hồng)" : r.name, how: cells.map((c) => c[i]) })), note: "Báo Cáo Tháng chia lãi cho tổng chi phí nên ROI ở đó ra số khác." };
}

// ---------- Phí FBA, cân nặng ----------

export interface PhoiFee {
  fba: number; lo: number; hi: number; skus: number; lb: number | null;
  /** Amazon cân các SKU cùng phôi lệch nhau nhiều thì in cả khoảng (bỏ 10% nhẹ nhất và nặng nhất). */
  lbRange?: [number, number];
  /** Store cho số. null = chính store này. Mượn store khác thì chỉ mượn phí và cân nặng, không mượn số bán. */
  from: string[] | null;
}
/** Mốc phí FBA trong SOP. */
export const FBA_LINE = 5;
export function feeText(f: PhoiFee | null | undefined): string {
  if (!f) return "chưa có, chưa store nào bán phôi này.";
  const range = f.hi - f.lo >= 0.3 ? `, tuỳ mẫu ${usd(f.lo)}–${usd(f.hi)}` : "";
  const weight = f.lb == null ? "chưa có cân nặng" : f.lbRange ? `Amazon cân các SKU từ ${f.lbRange[0]} tới ${f.lbRange[1]} lb` : `nặng ${f.lb} lb (${Math.round(f.lb * 453.592)} g)`;
  return `${usd(f.fba)}/cái (${f.fba < FBA_LINE ? "dưới" : "từ"} $${FBA_LINE}${f.fba < FBA_LINE ? "" : " trở lên"})${range}; ${weight}. Theo ${f.skus} SKU ${f.from ? `ở ${f.from.join(", ")}, vì store chưa bán phôi này` : "của store"}.`;
}

// ---------- Hạn đặt hàng ----------

export interface PhoiLead { mid: number; slow: number; lots: number; scope: "phoi" | "store" }
/** Ít lô hơn mức này thì lấy chung cả store. */
const ENOUGH_LOTS = 5;
export function leadOf(lots: Array<{ phoi: string; days: number }>, phoi: string): PhoiLead | null {
  const own = lots.filter((l) => l.phoi === phoi);
  const use = own.length >= ENOUGH_LOTS ? own : lots;
  if (use.length < ENOUGH_LOTS) return null;
  const days = use.map((l) => l.days).sort((a, b) => a - b);
  const at = (p: number) => days[Math.max(0, Math.ceil(days.length * p) - 1)];
  return { mid: at(0.5), slow: at(0.9), lots: days.length, scope: use === own ? "phoi" : "store" };
}
/** launch = "8/2027": hàng phải có ở kho đầu tháng đó. safe: lô chậm vẫn kịp; last: lô bình thường mới kịp. */
export interface OrderBy { launch: string; safe: string; last: string; late: "safe" | "last" | null; /** Đã trễ: đặt ngay hôm lập báo cáo thì khoảng ngày nào có hàng. */ arrive?: string }
export function orderBy(launch: string | null, lead: PhoiLead | null, today: Date): OrderBy | null {
  const hit = /^(\d{1,2})\/(\d{4})$/.exec(launch ?? "");
  if (!hit || !lead) return null;
  const before = (days: number) => new Date(Date.UTC(Number(hit[2]), Number(hit[1]) - 1, 1 - days)).toISOString().slice(0, 10);
  const [safe, last, now] = [before(lead.slow), before(lead.mid), today.toISOString().slice(0, 10)];
  if (last < now) return { launch: launch!, safe, last, late: "last", arrive: new Date(Date.parse(now) + lead.mid * 864e5).toISOString().slice(0, 10) };
  return { launch: launch!, safe, last, late: safe < now ? "safe" : null };
}
/** Kế hoạch chỉ ghi "tháng 8": lần tháng 8 tới. */
export const nextMonth = (month: number, now: Date) => `${month}/${now.getFullYear() + (month < now.getMonth() + 1 ? 1 : 0)}`;
const vnDate = (d: string) => d.split("-").reverse().join("/");
export function orderText(lead: PhoiLead | null | undefined, o: OrderBy | null | undefined): string {
  if (!lead) return "chưa đủ lô có ngày đặt và ngày về để tính.";
  const took = `${lead.scope === "phoi" ? "Phôi này" : "Hàng của store"} mất khoảng ${lead.mid} ngày từ lúc đặt tới lúc vào kho, lô chậm ${lead.slow} ngày (${lead.lots} lô trong một năm).`;
  if (!o) return took;
  const when = o.late === "last" ? `muốn có hàng đầu tháng ${o.launch} thì phải đặt từ ${vnDate(o.last)}, nay đã trễ${o.arrive ? `: đặt ngay thì khoảng ${vnDate(o.arrive)} mới vào kho` : ""}.`
    : `muốn có hàng đầu tháng ${o.launch} thì đặt ${o.safe === o.last ? "" : `trước ${vnDate(o.safe)}${o.late === "safe" ? " (đã qua)" : ""}, `}trễ nhất ${vnDate(o.last)}.`;
  return `${when} ${took}`;
}

// ---------- Từ khoá, số ngách, cách làm khác đi ----------

export interface PhoiWord { keyword: string; volume: number; date: string | null }
export interface PhoiWords { /** Tên loại hàng đã dùng để tìm. */ kind: string; top: PhoiWord[]; /** Từ lớn nhất gọi đúng tên phôi. */ exact: PhoiWord | null; /** exact không kèm cỡ: phôi "34oz bullet tumbler", khách chỉ gõ "bullet tumbler". */ noSize?: boolean }
/** SOP: 3 từ khoá lớn nhất của phôi trên 10.000. Stone đang lãi mà không đạt, nên chỉ in ra để tham khảo. */
export const WORD_LINE = 10_000;
const num = (v: number) => Math.round(v).toLocaleString("en-US");
export function wordsText(w: PhoiWords): string {
  const one = (k: PhoiWord) => `“${k.keyword}” ${num(k.volume)}`;
  const big = w.top.filter((k) => k.volume >= WORD_LINE).length;
  const top = w.top.length ? `${w.top.map(one).join(", ")} lượt/tháng lúc tra (loại hàng ${w.kind}; ${big}/${w.top.length} từ đạt ${num(WORD_LINE)}, chỉ để tham khảo).` : `chưa có từ khoá nào của loại hàng ${w.kind}.`;
  return `${top} ${w.exact ? `Gọi đúng tên phôi${w.noSize ? " (không kèm cỡ)" : ""}: ${one(w.exact)}.` : "Chưa thấy từ khoá nào gọi đúng tên phôi."}`;
}

export interface PhoiScale {
  /** Loại hàng đã đếm, kèm chất liệu nếu tên phôi có ghi. */
  kind: string;
  /** Ngách có mẫu cùng loại, đúng chất liệu, bán từ 50 cái/tháng trong dữ liệu quét. */
  niches: number; strong: number;
  /** Trong số mẫu bán tốt đó, tiêu đề có nhắc cá nhân hoá / bán theo bộ / hộp quà. */
  personal: number; sets: number; boxed: number;
  tried: number; won: number;
}
export const scaleText = (s: PhoiScale) =>
  `${num(s.niches)} ngách có mẫu ${s.kind} bán từ 50 cái/tháng trong dữ liệu quét. ${s.tried ? `Store có kết quả ở ${s.tried} ngách, win ${s.won}.` : "Store chưa có kết quả ở ngách nào."}`;
/** AI trả lời ba câu của SOP cho từng phôi; không kèm số. */
export interface PhoiOptions { personal: string; pack: string; bundle: string }
export const optionsText = (s: PhoiScale) =>
  `trong ${num(s.strong)} mẫu ${s.kind} bán tốt, tiêu đề có nhắc cá nhân hoá ở ${num(s.personal)} mẫu, bán theo bộ ở ${num(s.sets)} mẫu, hộp quà ở ${num(s.boxed)} mẫu.`;

export interface PhoiFacts {
  plan: Plan; fee: PhoiFee | null; lead: PhoiLead | null; order: OrderBy | null; words: PhoiWords | null; scale: PhoiScale | null; options?: PhoiOptions | null;
}
/** Các dòng chữ dưới bảng, đúng thứ tự in ở màn và ở file HTML. */
export function factLines(f: PhoiFacts): Array<{ name: string; text: string }> {
  return [
    ...(f.plan.fbm ? [{ name: "Giao hàng", text: "FBM, không gửi hàng vào kho Amazon nên không có phí FBA và hạn đặt hàng." }]
      : [{ name: "Phí FBA, cân nặng", text: feeText(f.fee) }, { name: "Hạn đặt hàng", text: orderText(f.lead, f.order) }]),
    ...(f.words ? [{ name: "3 từ khoá lớn nhất", text: wordsText(f.words) }] : []),
    ...(f.scale ? [{ name: "Mở rộng ngách", text: scaleText(f.scale) }] : []),
    ...(f.scale && f.scale.strong > 0 ? [{ name: "Làm khác đi", text: optionsText(f.scale) }] : []),
    ...(f.options ? [{ name: "Cá nhân hoá", text: f.options.personal }, { name: "Đóng gói", text: f.options.pack }, { name: "Gộp bộ", text: f.options.bundle }] : []),
  ];
}
