// Thay số kho lúc lập báo cáo bằng số kho tính lại mỗi ngày. Tính thuần, không DB.
import type { AppReport } from "./app-report";
import type { StockAlert } from "./stock";

/** notes: khoá là "ngách|phôi", giá trị là câu của stockNote. */
export interface LiveStock { alerts: StockAlert[]; notes: Record<string, string> }

export const stockKey = (p: { niche: string; phoi: string }) => `${p.niche.trim().toLowerCase()}|${p.phoi.trim().toLowerCase()}`;
/** Đúng câu stockNote in ra. */
const NOTE = /Kho \d{2}\/\d{2}: .*?Bán [\d,.]+ cái trong 30 ngày (?:trước khi hết|gần nhất còn hàng)/;

export function withStock(report: AppReport, live: LiveStock | null): AppReport {
  if (!live) return report;
  return {
    ...report, stock: live.alerts,
    ideas: report.ideas.map((i) => {
      const note = live.notes[stockKey(i)];
      return note && NOTE.test(i.gates.own.note) ? { ...i, gates: { ...i.gates, own: { ...i.gates.own, note: i.gates.own.note.replace(NOTE, () => note) } } } : i;
    }),
  };
}
