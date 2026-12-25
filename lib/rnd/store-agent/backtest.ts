// Vòng học của agent R&D: ra đề "quay ngược thời gian" từ sản phẩm thật của store, rồi chấm dự đoán. Không đụng DB / AI.
// Đề của một đợt lên kệ chỉ được thấy kết quả store đã có TRƯỚC tháng đó; điểm so các mẫu trong cùng một đợt (cùng tuổi, cùng mùa).
import { SKU_WIN_CRITERIA } from "../../accounting/sku-win-criteria";

export type Split = "hoc" | "kiem" | "thi";
/** Một mẫu của store; sales: "YYYY-MM" → số bán, lãi, giá vốn. */
export interface CaseItem {
  id: string; sku: string; niche: string; phoi: string; listing: string; image: string | null;
  sales: Record<string, { q: number; profit: number; basecost: number }>;
}
export type Outcome = "win" | "co_lai" | "lo" | "khong_ban" | "moi";
export const OUTCOME_VI: Record<Outcome, string> = { win: "WIN", co_lai: "có lãi, chưa win", lo: "lỗ", khong_ban: "không bán", moi: "mới, chưa rõ" };

/** Đợt học: kết quả tính tới T5/2026 (đã biết trước khi đợt thi lên kệ). Đợt kiểm và đợt thi: kết quả tới T11/2026. */
export const SPLITS: Record<Split, { cohorts: string[]; asOf: string }> = {
  hoc: { cohorts: ["2025-04", "2025-06", "2025-07", "2025-08", "2025-09", "2025-10", "2025-11", "2026-01", "2026-02"], asOf: "2026-05" },
  kiem: { cohorts: ["2026-03", "2026-04", "2026-05"], asOf: "2026-11" },
  thi: { cohorts: ["2026-06", "2026-07"], asOf: "2026-11" },
};

const index = (ym: string) => Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7));
export function prevMonth(ym: string): string {
  const n = index(ym) - 2;
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;
}

/** Kết quả cộng dồn của một mẫu tính tới hết tháng asOf, theo tiêu chí WIN của team. */
export function outcomeAt(item: CaseItem, asOf: string): { outcome: Outcome; q: number; profit: number } {
  let q = 0; let profit = 0; let basecost = 0;
  for (const [month, s] of Object.entries(item.sales)) if (month <= asOf) { q += s.q; profit += s.profit; basecost += Math.abs(s.basecost); }
  const win = q > SKU_WIN_CRITERIA.minSales && profit > SKU_WIN_CRITERIA.minProfit && basecost > 0 && profit / basecost > SKU_WIN_CRITERIA.minRoi;
  const outcome: Outcome = win ? "win" : index(asOf) - index(item.listing) < 3 ? "moi" : q <= 0 ? "khong_ban" : profit > 0 ? "co_lai" : "lo";
  return { outcome, q, profit };
}

export interface HistoryRow { id: string; niche: string; phoi: string; listing: string; outcome: Outcome; q: number; profit: number }
/** Điều store đã biết ngay trước khi đợt `cohort` lên kệ. */
export function historyBefore(items: CaseItem[], cohort: string): HistoryRow[] {
  const asOf = prevMonth(cohort);
  return items.filter((i) => i.listing < cohort).map((i) => ({ id: i.id, niche: i.niche, phoi: i.phoi, listing: i.listing, ...outcomeAt(i, asOf) }));
}

/** Đối thủ của AI: tỷ lệ win cũ của phôi và của ngách, kéo về mức chung khi ít mẫu. */
export function formulaScore(history: HistoryRow[], item: Pick<CaseItem, "niche" | "phoi">): number {
  const done = history.filter((h) => h.outcome !== "moi");
  const prior = done.length ? done.filter((h) => h.outcome === "win").length / done.length : 0.5;
  const rate = (rows: HistoryRow[]) => (rows.filter((h) => h.outcome === "win").length + 2 * prior) / (rows.length + 2);
  return (rate(done.filter((h) => h.phoi === item.phoi)) + rate(done.filter((h) => h.niche === item.niche))) / 2;
}

export interface Scored { cohort: string; niche: string; phoi: string; win: boolean; score: number }
/** Bốc một mẫu win và một mẫu không win trong cùng đợt: bao nhiêu % lần điểm xếp đúng mẫu win lên trên (50% = đoán mò). */
export function rankAccuracy(rows: Scored[]): number | null {
  let right = 0; let pairs = 0;
  for (const cohort of new Set(rows.map((r) => r.cohort))) {
    const wins = rows.filter((r) => r.cohort === cohort && r.win);
    const rest = rows.filter((r) => r.cohort === cohort && !r.win);
    for (const w of wins) for (const o of rest) { pairs += 1; right += w.score > o.score ? 1 : w.score === o.score ? 0.5 : 0; }
  }
  return pairs ? right / pairs : null;
}
/** Nếu mỗi đợt chỉ làm một phần ba số mẫu điểm cao nhất thì bao nhiêu % là win. Mẫu bằng điểm ở mép được chia đều. */
export function topThird(rows: Scored[]): { rate: number; base: number; picked: number } {
  let wins = 0; let picked = 0;
  for (const cohort of new Set(rows.map((r) => r.cohort))) {
    const list = rows.filter((r) => r.cohort === cohort).sort((a, b) => b.score - a.score);
    const k = Math.max(1, Math.round(list.length / 3));
    const edge = list[k - 1].score;
    const above = list.filter((r) => r.score > edge);
    const tied = list.filter((r) => r.score === edge);
    wins += above.filter((r) => r.win).length + ((k - above.length) * tied.filter((r) => r.win).length) / tied.length;
    picked += k;
  }
  return { rate: wins / picked, base: rows.filter((r) => r.win).length / rows.length, picked };
}

/** Khoảng tin cậy 90% của (a − b), bốc lại theo cụm ngách × phôi vì các mẫu cùng dòng thường win hoặc lỗ cùng nhau. */
export function diffRange(a: Scored[], b: Scored[], rounds = 2000, seed = 7): [number, number] | null {
  const clusters = new Map<string, number[]>();
  a.forEach((r, i) => { const key = `${r.cohort}|${r.niche}|${r.phoi}`; clusters.set(key, [...(clusters.get(key) ?? []), i]); });
  const groups = [...clusters.values()];
  let state = seed;
  const random = () => { state = (state * 1103515245 + 12345) % 2147483648; return state / 2147483648; };
  const diffs: number[] = [];
  for (let r = 0; r < rounds; r += 1) {
    const pick = Array.from({ length: groups.length }, () => groups[Math.floor(random() * groups.length)]).flat();
    const x = rankAccuracy(pick.map((i) => a[i])); const y = rankAccuracy(pick.map((i) => b[i]));
    if (x != null && y != null) diffs.push(x - y);
  }
  if (diffs.length < rounds / 2) return null;
  diffs.sort((p, q) => p - q);
  return [diffs[Math.floor(diffs.length * 0.05)], diffs[Math.floor(diffs.length * 0.95)]];
}

export interface Prediction {
  id: string; p: number; vi_sao_mua: string; suy_luan: string; nguoc_lai: string;
  minh_chung: Array<{ id: string; ket_qua: string }>;
}
/** Minh chứng phải là mẫu có thật trong lịch sử đã đưa, và kết quả ghi kèm phải đúng. */
export function checkEvidence(prediction: Prediction, history: HistoryRow[]): { total: number; valid: number; errors: string[] } {
  const by = new Map(history.map((h) => [h.id, h]));
  const errors: string[] = [];
  for (const e of prediction.minh_chung) {
    const h = by.get(e.id);
    if (!h) errors.push(`${e.id}: không có trong lịch sử`);
    else if (h.outcome !== e.ket_qua) errors.push(`${e.id}: ghi ${e.ket_qua}, thật ra ${h.outcome}`);
  }
  return { total: prediction.minh_chung.length, valid: prediction.minh_chung.length - errors.length, errors };
}

/** Đọc JSON AI trả; thiếu mẫu, trùng mẫu hoặc p ngoài 0–100 đều là lỗi. */
export function parsePredictions(text: string, ids: string[]): Prediction[] {
  const start = text.indexOf("["); const end = text.lastIndexOf("]");
  if (start < 0 || end < start) throw new Error("AI không trả JSON");
  const rows = JSON.parse(text.slice(start, end + 1)) as Partial<Prediction>[];
  const by = new Map(rows.map((r) => [String(r.id), r]));
  const missing = ids.filter((id) => !by.has(id));
  if (missing.length || rows.length !== ids.length) throw new Error(`Thiếu hoặc thừa mẫu: ${missing.join(", ") || `${rows.length}/${ids.length}`}`);
  return ids.map((id) => {
    const r = by.get(id)!;
    const p = Number(r.p);
    if (!Number.isFinite(p) || p < 0 || p > 100) throw new Error(`${id}: p không hợp lệ`);
    return {
      id, p, vi_sao_mua: String(r.vi_sao_mua ?? ""), suy_luan: String(r.suy_luan ?? ""), nguoc_lai: String(r.nguoc_lai ?? ""),
      minh_chung: Array.isArray(r.minh_chung) ? r.minh_chung.map((e) => ({ id: String(e.id), ket_qua: String(e.ket_qua) })) : [],
    };
  });
}
