import "server-only";
import { getDatabaseClient } from "@/lib/db";
import { chunkRanges, mergeAdRows, type MetaInsight } from "./meta-map";

// Chỉ đọc. Token nằm ở header, không đưa vào URL để khỏi lọt vào log.
const API = "https://graph.facebook.com/v26.0";
const MAX_ATTEMPTS = 4;
const BY = "meta-api";
/** Meta còn ghi nhận thêm đơn cho quảng cáo trong 7 ngày sau lượt bấm → mỗi giờ lấy lại 8 ngày, mỗi đêm 35 ngày. */
const HOURLY_DAYS = 8;
const NIGHTLY_DAYS = 35;
const FIRST_DAYS = 365;

/** Lỗi do gọi quá nhiều / Meta đang bận: đợi rồi thử lại. */
const RETRY_CODES = new Set([1, 2, 4, 17, 32, 613, 80000, 80004]);

async function insights(token: string, account: string, since: string, until: string): Promise<MetaInsight[]> {
  const rows: MetaInsight[] = [];
  let after = "";
  do {
    const query = new URLSearchParams({
      level: "campaign", time_increment: "1", limit: "500", time_range: JSON.stringify({ since, until }),
      fields: "campaign_name,spend,action_values", ...(after && { after }),
    });
    for (let attempt = 1; ; attempt += 1) {
      const res = await fetch(`${API}/act_${account}/insights?${query}`, {
        headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(60_000),
      });
      const body = (await res.json().catch(() => null)) as {
        data?: MetaInsight[]; paging?: { next?: string; cursors?: { after: string } }; error?: { message: string; code: number };
      } | null;
      if (res.ok && body?.data) {
        rows.push(...body.data);
        after = body.paging?.next ? body.paging.cursors?.after ?? "" : "";
        break;
      }
      if (attempt >= MAX_ATTEMPTS || (body?.error && !RETRY_CODES.has(body.error.code))) {
        throw new Error(`Meta tài khoản ${account}: ${body?.error?.message ?? `lỗi ${res.status}`}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 5_000 * attempt));
    }
  } while (after);
  return rows;
}

/** Lấy ads theo ngày của mọi store có meta_ad_accounts. Một store lỗi thì giữ nguyên số cũ của store đó. */
export async function syncMetaAds({ full = false } = {}) {
  const results: { store: string; since: string; rows: number; spend: number }[] = [];
  const errors: string[] = [];
  const token = process.env.META_ADS_TOKEN;
  if (!token) return { results, errors: ["Meta: thiếu META_ADS_TOKEN trong .env"] };
  const sql = await getDatabaseClient();
  const stores = await sql<{ id: number; name: string; accounts: string[]; loaded: boolean }[]>`
    SELECT s.id, s.name, s.meta_ad_accounts AS accounts,
      EXISTS (SELECT 1 FROM shopify_ads_daily a WHERE a.store_id = s.id AND a.source = 'api') AS loaded
    FROM shopify_stores s WHERE cardinality(s.meta_ad_accounts) > 0 ORDER BY s.id`;
  for (const store of stores) {
    try {
      const ranges = chunkRanges(new Date(), store.loaded ? (full ? NIGHTLY_DAYS : HOURLY_DAYS) : FIRST_DAYS);
      const raw: MetaInsight[] = [];
      for (const account of store.accounts) {
        for (const r of ranges) raw.push(...(await insights(token, account, r.since, r.until)));
      }
      const rows = mergeAdRows(raw);
      const since = ranges[0].since;
      await sql.begin(async (tx) => {
        await tx`DELETE FROM shopify_ads_daily WHERE store_id = ${store.id} AND source = 'api' AND day >= ${since}::date`;
        for (let i = 0; i < rows.length; i += 500) {
          await tx`INSERT INTO shopify_ads_daily ${tx(rows.slice(i, i + 500).map((r) => ({
            store_id: store.id, day: r.day, campaign: r.campaign, spend: r.spend, revenue: r.revenue, source: "api", updated_by: BY,
          })))}`;
        }
      });
      results.push({ store: store.name, since, rows: rows.length, spend: rows.reduce((s, r) => s + r.spend, 0) });
    } catch (error) {
      errors.push(`${store.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { results, errors };
}
