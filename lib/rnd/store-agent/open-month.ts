// Tháng chưa chốt sổ và năm trước: hai phần số liệu của store không nằm trong bảng tháng của kế toán. Không đụng DB.
import type { MonthCell } from "./core";

export interface SkuMoney { sku: string; q: number; revenue: number; profit: number; basecost: number }

/**
 * Số tạm tính của tháng chưa chốt, theo từng SKU.
 * Số bán, doanh thu, quảng cáo, giá vốn tính từ đơn thì khớp sổ; lãi thì thường cao hơn sổ, vì phí lưu kho, phí nhập kho và hàng trả về
 * muộn chỉ có khi chốt tháng (đo T11/2026: LIMIMA cao hơn sổ 31%, MALFIRST 0,4%). Nên trừ đi đúng phần chênh của chính SKU đó ở tháng vừa chốt.
 * Chênh theo chiều ngược lại thì không cộng vào: thà báo thiếu lãi còn hơn báo win nhầm.
 */
export function openMonthCells(month: number, open: SkuMoney[], closedLive: SkuMoney[], closedBook: Map<string, number>): Map<string, MonthCell> {
  const sum = (rows: SkuMoney[]) => {
    const by = new Map<string, SkuMoney>();
    for (const r of rows) {
      const o = by.get(r.sku);
      by.set(r.sku, o ? { sku: r.sku, q: o.q + r.q, revenue: o.revenue + r.revenue, profit: o.profit + r.profit, basecost: o.basecost + r.basecost } : r);
    }
    return by;
  };
  const before = sum(closedLive);
  return new Map(Array.from(sum(open).values()).filter((r) => r.q > 0 || r.profit !== 0).map((r) => {
    const late = Math.max(0, (before.get(r.sku)?.profit ?? 0) - (closedBook.get(r.sku) ?? 0));
    return [r.sku, { month, q: r.q, revenue: r.revenue, profit: r.profit - late, basecost: r.basecost, open: true }];
  }));
}
