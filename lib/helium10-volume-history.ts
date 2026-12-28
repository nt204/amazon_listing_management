// Lịch sử lượt tìm Helium 10 của từng từ khoá: đúng số trong biểu đồ hiện ra khi bấm cạnh cột Search Volume ở Magnet / Cerebro.
// Mỗi tuần một điểm, gần 3 năm; mỗi điểm là lượt tìm 30 ngày tính tới ngày đó (điểm cuối bằng số "Search Volume" đang hiện).
// Đây là đọc biểu đồ, không tạo lượt tìm Magnet.
import {
  buildHelium10CookieHeader, getHelium10ApiTokens, getHelium10PlaywrightConfig, parseHelium10Cookies, type Helium10Account,
} from "./helium10-playwright";

export interface VolumePoint { timestamp: number; exact: number | null }
export const H10_HISTORY_SOURCE = "helium10_history";

/** Số của một tháng = điểm cuối cùng trong tháng đó, vì điểm ấy phủ gần trọn tháng. */
export function monthlyVolume(points: VolumePoint[]): Array<{ month: string; volume: number }> {
  const last = new Map<string, number>();
  for (const p of [...points].sort((a, b) => a.timestamp - b.timestamp)) {
    if (typeof p.exact === "number" && p.exact >= 0) last.set(new Date(p.timestamp * 1000).toISOString().slice(0, 7), Math.round(p.exact));
  }
  return Array.from(last, ([month, volume]) => ({ month, volume }));
}

/** Gọi `onKeyword` cho từng từ lấy được. Helium 10 từ chối phiên hoặc chặn vì gọi nhiều (401, 403, 429) thì dừng hẳn. */
export async function fetchVolumeHistory(keywords: string[], onKeyword: (keyword: string, points: VolumePoint[]) => void, account: Helium10Account = "xray"): Promise<string[]> {
  const config = await getHelium10PlaywrightConfig(account);
  const { token, pacvueToken, accountId } = await getHelium10ApiTokens(buildHelium10CookieHeader(parseHelium10Cookies(config.cookies)), config.accountId);
  const queue = [...keywords];
  const failed: string[] = [];
  let blocked: string | null = null;
  await Promise.all(Array.from({ length: 3 }, async () => {
    for (let keyword = queue.shift(); keyword && !blocked; keyword = queue.shift()) {
      const query = new URLSearchParams({ keyword, marketplace: "ATVPDKIKX0DER", moduleId: "xray", accountId });
      const res = await fetch(`https://h10api.pacvue.com/rta/keywords-api/search-volume/chart?${query}`, {
        headers: { authorization: `Bearer ${token}`, "x-pacvue-token": `Bearer ${pacvueToken}`, referer: `https://members.helium10.com/magnet?accountId=${accountId}`, accept: "application/json" },
        signal: AbortSignal.timeout(20_000),
      }).catch(() => null);
      if (res && [401, 403, 429].includes(res.status)) { blocked = `Helium 10 trả ${res.status}`; break; }
      const history = res?.ok ? ((await res.json().catch(() => null)) as { results?: { history?: VolumePoint[] } } | null)?.results?.history : null;
      if (history?.length) onKeyword(keyword, history); else failed.push(keyword);
    }
  }));
  if (blocked) throw new Error(`${blocked}, đã dừng. Số lấy được trước đó vẫn giữ.`);
  return failed;
}
