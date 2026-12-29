// Số liệu cho file SOP R&D (tab 1 nghiên cứu phôi, tab 2 nghiên cứu ngách), lấy từ báo cáo đang hiện trên màn AI R&D. Tính thuần: không DB, không đọc file.
// Chấm theo mốc ghi trong file SOP, không theo mức riêng của store. Thiếu số thì để null, người điền tiếp.
import type { AppIdea, AppReport } from "./app-report";
import type { IdeaChoice } from "./choice";
import { samePair } from "./choice";
import { iqOf } from "./core";
import { quoteOf } from "./phoi-cost";
import { feeText, orderText, scaleText, WORD_LINE, wordsText } from "./phoi-facts";
import { filledPlan, phoiKey, type PhoiFill } from "./phoi-fill";

/** SOP: 10–20 ngách, mỗi ngách 10–20 từ khoá, tối đa 5 đối thủ làm cùng phôi. */
export const SOP_NICHES = 20, SOP_WORDS_MIN = 10, SOP_WORDS_MAX = 20, SOP_RIVALS = 5;

export interface SopMoney { price: number | null; base: number | null; fba: number | null }
export interface SopPhoi {
  name: string; test: SopMoney; win: SopMoney;
  /** Chữ ghi cạnh từng mục, theo cột của file. */
  notes: { money: string; demand: string; make: string; fba: string; unique: string; scale: string };
  score: { demand: number | null; make: number | null; fba: number | null; unique: number | null; scale: number | null };
}
export interface SopNiche {
  niche: string; words: Array<{ keyword: string; volume: number; iq: number | null }>; wordsNote: string;
  trend: string; price: string; insight: string;
  score: { trend: number | null; price: number | null; insight: number | null };
}
export interface SopData { store: string; phoi: string; targetPrice: number | null; base: SopPhoi; niches: SopNiche[] }

const usd = (v: number) => `$${v.toFixed(2)}`;
const n = (v: number) => Math.round(v).toLocaleString("en-US");
const day = (d: string) => d.slice(0, 10).split("-").reverse().join("/");
const NONE = "chưa có";
const lines = (...list: Array<string | false | null | undefined>) => list.filter(Boolean).join("\n");

/** Số ngày sản xuất sup ghi. Chỉ ghi một khoảng ("30-45 ngày") thì không rõ đã gồm đi hàng chưa, lấy số nhỏ. */
export function makeDays(lead: string | null | undefined): { days: number; split: boolean } | null {
  const own = /SX\D*(\d+)/i.exec(lead ?? "");
  const any = own ?? /(\d+)/.exec(lead ?? "");
  return any ? { days: Number(any[1]), split: Boolean(own) } : null;
}

function phoiOf(ideas: AppIdea[], opened: AppIdea, fill: PhoiFill | undefined): SopPhoi {
  // Tab 1 nói về cả phôi nên ưu tiên bản P/L tính trên cả phôi, không phải riêng một cặp
  const whole = ideas.find((i) => i.cost?.facts?.plan.cases[0]?.label.includes("cả phôi"));
  const from = whole ?? (opened.cost ? opened : ideas.find((i) => i.cost) ?? opened);
  const { cost } = from, facts = cost?.facts;
  const plan = filledPlan(from, fill);
  const real = plan?.cases.find((c) => c.kind === "real");
  const test = plan?.cases.find((c) => c.kind === "test") ?? real, win = plan?.cases.find((c) => c.kind === "win") ?? test;
  const fba = facts?.fee?.fba ?? fill?.fba ?? null;
  const loose = { price: from.phoiPrice?.mid ?? from.marketPrice ?? from.anyPrice ?? from.ownPrice ?? null, base: (cost ? quoteOf(cost)?.price : null) ?? fill?.base ?? null };
  const money = (c: typeof test): SopMoney => ({ price: c?.price ?? loose.price, base: c?.base ?? loose.base, fba });
  const m = money(test);
  const missing = [m.base == null && "giá vốn", m.fba == null && "phí FBA", m.price == null && "giá bán"].filter(Boolean);

  const sups = cost?.sups ?? [];
  const used = cost?.lots[0]?.sup ?? cost?.trial?.sup;
  const maker = sups.find((s) => s.sup === used && s.lead) ?? sups.find((s) => s.lead);
  const make = makeDays(maker?.lead);
  const top = facts?.words?.top ?? [];
  const big = top.filter((k) => k.volume >= WORD_LINE).length;
  const niches = facts?.scale?.niches;
  const o = facts?.options;
  return {
    name: opened.phoi, test: m, win: money(win),
    notes: {
      money: lines(
        missing.length > 0 && `Còn thiếu: ${missing.join(", ")}. Điền vào cột C, D là bảng tự tính.`,
        real ? `Giá bán, basecost: trung bình ${real.label.replace(/^Thật, /, "")} theo Báo Cáo Tháng.` : plan?.from ? `Giá bán: ${plan.from.price.toLowerCase()}. Basecost: ${plan.from.base}.` : null,
        real && `Kết quả thật mỗi cái: quảng cáo ${usd(real.ads)}, lãi ${usd(real.profit)}${real.roi == null ? "" : `, ROI ${Math.round(real.roi * 100)}%`}.`,
        ...(cost?.lots ?? []).map((l) => `Lô gần nhất ở ${l.sup}: ${n(l.qty)} cái, ${usd(l.landed ?? l.price)}/cái${l.date ? ` (${day(l.date)})` : ""}.`),
        ...sups.slice(0, 6).map((s) => `${s.sup}, ${s.name}: giá báo ${s.price == null ? NONE : usd(s.price)}, MOQ ${s.moq ?? NONE}.`),
        "Amz fee ở đây chỉ là phí FBA, hoa hồng nằm dòng dưới.",
      ),
      demand: facts?.words ? wordsText(facts.words) : `Từ khoá của phôi: ${NONE}.`,
      make: lines(maker ? `${maker.sup} ghi: ${maker.lead}${make?.split ? "" : " (chưa tách riêng sản xuất và đi hàng)"}.` : `Thời gian sản xuất: ${NONE}, cần hỏi sup.`, facts?.lead && `Thực tế: ${orderText(facts.lead, null)}`),
      fba: lines(facts?.fee ? feeText(facts.fee) : fill?.fba != null ? `${usd(fill.fba)}, số team điền.` : `Phí FBA: ${NONE}.`, ...Array.from(new Set(sups.flatMap((s) => [s.size && `Cỡ (${s.sup}): ${s.size}`, s.weight && `Nặng (${s.sup}): ${s.weight}`]).filter(Boolean)))),
      unique: o ? lines(`Cá nhân hoá: ${o.personal}`, `Đóng gói: ${o.pack}`, `Gộp bộ: ${o.bundle}`, "Điểm này AI chấm nháp, R&D xem lại.") : `Hướng cải tiến phôi: ${NONE}, R&D tự chấm.`,
      scale: facts?.scale ? scaleText(facts.scale) : `Số ngách mở rộng: ${NONE}.`,
    },
    score: {
      demand: top.length ? (big >= 3 ? 5 : big ? 4 : 3) : null,
      make: make ? (make.days < 14 ? 5 : 4) : null,
      fba: fba == null ? null : fba < 5 ? 5 : 4,
      unique: o ? 4 : null,
      scale: niches == null ? null : niches > 10 ? 5 : niches >= 5 ? 4 : 3,
    },
  };
}

const EVENT = /christmas|xmas|valentine|mother'?s? day|father'?s? day|halloween|graduation|thanksgiving|easter/i;

function nicheOf(i: AppIdea, target: number | null): SopNiche {
  // IQ 0 = Helium 10 chưa đếm được số sản phẩm cạnh tranh, để trống thay vì kéo trung bình xuống
  const word = (k: { keyword: string; volume: number | null; iq?: number | null }, rivals: number | null) => ({ keyword: k.keyword, volume: k.volume ?? 0, iq: (k.iq ?? iqOf(k.volume, rivals)) || null });
  const d = i.demand;
  const item = d ? d.item.list.map((k) => word(k, k.products)) : i.keywords.filter((k) => k.volume).map((k) => word(k, k.competing));
  const gift = d ? d.gift.list.map((k) => word(k, k.products)) : [];
  // SOP ưu tiên từ khoá ngách + sản phẩm, phần còn chỗ mới tới gift, decor
  const first = item.slice(0, Math.max(SOP_WORDS_MIN, SOP_WORDS_MAX - gift.length));
  const seen = new Set<string>();
  const words = [...first, ...gift].filter((k) => !seen.has(k.keyword) && seen.add(k.keyword)).slice(0, SOP_WORDS_MAX);
  const when = d?.from && d.to ? (d.from === d.to ? `, tra ${day(d.to)}` : `, tra ${day(d.from)}–${day(d.to)}`) : "";

  const event = words.find((k) => EVENT.test(k.keyword));
  const s = i.season;
  const market = i.phoiPrice?.mid ?? i.marketPrice ?? i.anyPrice ?? null;
  const over = market && target ? target / market - 1 : null;
  const scope = i.phoiPrice?.mid != null ? (i.phoiPrice.scope === "niche" ? "mẫu cùng phôi trong ngách" : "mẫu cùng phôi, mọi ngách") : "mẫu trong ngách, có lẫn phôi khác";
  const e = i.edge;
  const rivals = i.crowd == null ? `Đối thủ: ${NONE} số đếm.` : `Đối thủ: ${i.crowd} mẫu cùng loại hàng trong dữ liệu quét, ${i.crowd <= SOP_RIVALS ? "đạt" : "vượt"} mức ${SOP_RIVALS} của SOP${i.crowd <= SOP_RIVALS ? "." : e?.ours ? ", chỉ làm khi giữ được điểm khác ở trên." : ", chưa nêu được mẫu của mình khác gì: không đạt."}`;
  return {
    niche: i.niche, words,
    wordsNote: words.length ? `Tổng ${words.length} từ khoá${when}${words.length < SOP_WORDS_MIN ? ` (SOP cần ${SOP_WORDS_MIN}–${SOP_WORDS_MAX})` : ""}` : "Chưa có từ khoá, cần tra Helium 10",
    trend: s ? `Tháng cao nhất: T${s.peakMonth}, ${n(s.peak)} lượt. Tháng thường: ${n(s.usual)}.${i.seasonKeyword ? ` Theo “${i.seasonKeyword}”.` : ""}` : event ? `Có dịp: “${event.keyword}”. Chưa đủ lịch sử 12 tháng.` : "Chưa đủ lịch sử 12 tháng.",
    price: market == null ? `Giá thị trường: ${NONE}` : `Giá giữa ${usd(market)} (${scope}).${over == null ? "" : ` Mình ${over >= 0 ? "cao" : "thấp"} hơn ${Math.round(Math.abs(over) * 100)}%.`}`,
    insight: lines(i.reason, e && `Đang bán: ${e.seen}`, e && `Còn thiếu: ${e.gap}`, e && `Mẫu của mình khác: ${e.ours}`, e?.worth && `Vì sao khách trả giá này: ${e.worth}`, rivals),
    score: {
      // "Tăng dần theo thời gian" phải nhìn biểu đồ nên không tự cho 5
      trend: s?.seasonal || event ? 4 : s ? 3 : null,
      price: over == null ? null : over < 0.15 ? 5 : over < 0.3 ? 4 : 3,
      insight: e?.gap && e.ours ? (e.quotes?.length ? 5 : 4) : null,
    },
  };
}

/** Mốc của SOP cho hai cột tính từ bảng từ khoá. */
export const volumeScore = (total: number) => (total > 3000 ? 5 : total >= 1000 ? 4 : 3);
export const iqScore = (iq: number) => (iq > 500 ? 5 : iq > 100 ? 4 : 3);
export const WEIGHTS = { volume: 0.3, iq: 0.15, trend: 0.1, price: 0.15, insight: 0.3 } as const;
const volumeOf = (x: SopNiche) => x.words.reduce((s, k) => s + k.volume, 0);
export function nicheTotal(x: SopNiche): number | null {
  const iq = x.words.flatMap((k) => (k.iq == null ? [] : [k.iq]));
  const { trend, price, insight } = x.score;
  if (!x.words.length || !iq.length || trend == null || price == null || insight == null) return null;
  return volumeScore(volumeOf(x)) * WEIGHTS.volume + iqScore(iq.reduce((a, b) => a + b, 0) / iq.length) * WEIGHTS.iq + trend * WEIGHTS.trend + price * WEIGHTS.price + insight * WEIGHTS.insight;
}

/** null = báo cáo không còn ý này. Ngách đang mở đứng đầu, sau đó tới các ngách khác cùng phôi, điểm cao trước, bằng điểm thì nhiều lượt tìm trước. */
export function sopData(report: AppReport, pair: { niche: string; phoi: string }, fills: PhoiFill[] = [], choices: IdeaChoice[] = []): SopData | null {
  const opened = report.ideas.find((i) => samePair(i, pair));
  if (!opened) return null;
  const same = report.ideas.filter((i) => phoiKey(i.phoi) === phoiKey(opened.phoi));
  const base = phoiOf(same, opened, fills.find((f) => f.phoi === phoiKey(opened.phoi)));
  const target = base.test.price;
  const dropped = (i: AppIdea) => choices.some((c) => c.status === "rejected" && samePair(c, i));
  // Cặp store đang bán không phải ngách tiềm năng mới; ý chưa đủ căn cứ hoặc team đã bỏ thì không đưa vào
  const rest = same.filter((i) => i !== opened && i.direction !== "hien_co" && i.decision !== "Chưa đủ căn cứ" && !dropped(i))
    .map((i) => nicheOf(i, target)).sort((a, b) => (nicheTotal(b) ?? -1) - (nicheTotal(a) ?? -1) || volumeOf(b) - volumeOf(a));
  return { store: report.store, phoi: opened.phoi, targetPrice: target, base, niches: [nicheOf(opened, target), ...rest].slice(0, SOP_NICHES) };
}
