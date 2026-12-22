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
