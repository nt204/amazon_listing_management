// Trần đổi bid mỗi lần khi thao tác qua agent / bot Lark. Hàm thuần.

export const AGENT_MAX_BID_CHANGE = 0.2;

/** Bid nằm trong ±20% so với bid hiện tại (sai số dưới 0,01 cent do số thực). */
export function isWithinAgentBidLimit(currentBid: number, newBid: number) {
  return currentBid > 0 && newBid > 0 && Math.abs(newBid - currentBid) <= currentBid * AGENT_MAX_BID_CHANGE + 1e-6;
}

/**
 * Kéo bid muốn đặt về trong ±20%, làm tròn cent về phía bid hiện tại để không vượt trần.
 * null = không biết bid hiện tại nên không giới hạn được.
 */
export function limitAgentBid(currentBid: number, wantedBid: number): { bid: number; limited: boolean } | null {
  if (!(currentBid > 0) || !(wantedBid > 0)) return null;
  if (isWithinAgentBidLimit(currentBid, wantedBid)) return { bid: wantedBid, limited: false };
  const bid = wantedBid > currentBid
    ? Math.floor(currentBid * (1 + AGENT_MAX_BID_CHANGE) * 100 + 1e-6) / 100
    : Math.ceil(currentBid * (1 - AGENT_MAX_BID_CHANGE) * 100 - 1e-6) / 100;
  return { bid, limited: true };
}

// Trần camp Sale KW tạo qua agent / bot Lark (chủ hệ thống chốt 22/12/2026). Muốn cao hơn thì lên camp trên web.
export const AGENT_MAX_SALE_KW_BUDGET = 20;
export const AGENT_MAX_SALE_KW_BID = 2;

const capped = (wanted: number, fallback: number, max: number) => Math.min(wanted > 0 ? wanted : fallback, max);

/** Ngân sách / ngày và default bid sau khi chặn trần; notes = câu báo cho người dùng khi bị hạ xuống. */
export function limitAgentSaleKw(wantedBudget: number, wantedBid: number) {
  const budget = capped(wantedBudget, 5, AGENT_MAX_SALE_KW_BUDGET);
  const bid = capped(wantedBid, 1, AGENT_MAX_SALE_KW_BID);
  const notes: string[] = [];
  if (wantedBudget > budget) notes.push(`Ngân sách $${wantedBudget}/ngày vượt mức tối đa, nên đặt $${budget}/ngày mỗi camp.`);
  if (wantedBid > bid) notes.push(`Bid $${wantedBid} vượt mức tối đa, nên đặt $${bid}.`);
  return { budget, bid, notes };
}

/** Bid thật ghi vào file cho các keyword của một SKU: CPC trung bình, không có thì default bid; không vượt trần. */
export function saleKwKeywordBid(items: Array<{ spend?: number; clicks?: number }>, defaultBid: number) {
  const spend = items.reduce((sum, item) => sum + (item.spend || 0), 0);
  const clicks = items.reduce((sum, item) => sum + (item.clicks || 0), 0);
  const cpc = clicks > 0 ? Math.round((spend / clicks) * 100) / 100 : 0;
  return Math.min(cpc > 0 ? cpc : defaultBid, AGENT_MAX_SALE_KW_BID);
}
