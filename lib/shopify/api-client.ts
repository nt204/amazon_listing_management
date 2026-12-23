import "server-only";
import type { ApiOrder, ApiTransaction } from "./api-map";

// Chỉ đọc. Mã truy cập (client credentials) sống 24 giờ; mỗi lượt đồng bộ xin một mã mới nên không cần lưu.
const API_VERSION = "2026-10";
const MAX_ATTEMPTS = 5;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function connectShopify(shopDomain: string) {
  const clientId = process.env.SHOPIFY_CLIENT_ID;
  const clientSecret = process.env.SHOPIFY_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error("Thiếu SHOPIFY_CLIENT_ID hoặc SHOPIFY_CLIENT_SECRET trong .env");
  const base = `https://${shopDomain}/admin`;

  async function send(url: string, init: RequestInit): Promise<Response> {
    for (let attempt = 1; ; attempt += 1) {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
      if (res.ok) return res;
      if ((res.status === 429 || res.status >= 500) && attempt < MAX_ATTEMPTS) {
        await wait((Number(res.headers.get("retry-after")) || 2 ** attempt) * 1000);
        continue;
      }
      const body = await res.text();
      throw new Error(`Shopify trả lỗi ${res.status}: ${body.match(/Oauth error [^<]*/i)?.[0] ?? body.slice(0, 300)}`);
    }
  }

  const auth = await send(`${base}/oauth/access_token`, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: clientId, client_secret: clientSecret }),
  });
  const { access_token: token } = (await auth.json()) as { access_token: string };
  const headers = { "Content-Type": "application/json", "X-Shopify-Access-Token": token };

  async function graphql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
      const res = await send(`${base}/api/${API_VERSION}/graphql.json`, { method: "POST", headers, body: JSON.stringify({ query, variables }) });
      const json = (await res.json()) as { data?: T; errors?: { message: string; extensions?: { code?: string } }[] };
      if (!json.errors?.length && json.data) return json.data;
      if (json.errors?.some((e) => e.extensions?.code === "THROTTLED") && attempt < MAX_ATTEMPTS) {
        await wait(2 ** attempt * 1000);
        continue;
      }
      throw new Error(`Shopify GraphQL: ${json.errors?.map((e) => e.message).join("; ") ?? "không có dữ liệu"}`);
    }
  }

  async function restAll<T>(path: string, field: string, isOld?: (row: T) => boolean): Promise<T[]> {
    const rows: T[] = [];
    let url: string | undefined = `${base}/api/${API_VERSION}/${path}`;
    while (url) {
      const res: Response = await send(url, { headers });
      const page = ((await res.json()) as Record<string, T[]>)[field];
      rows.push(...page);
      // Shopify trả mới nhất trước: cả trang đã cũ hơn mốc cần lấy thì dừng
      if (isOld && page.length && page.every(isOld)) break;
      url = res.headers.get("link")?.match(/<([^>]+)>;\s*rel="next"/)?.[1];
    }
    return rows;
  }

  return {
    async timeZone() {
      return (await graphql<{ shop: { ianaTimezone: string } }>("{ shop { ianaTimezone } }")).shop.ianaTimezone;
    },
    /** Đơn tạo mới hoặc có thay đổi từ `since`; bỏ trống = toàn bộ. */
    async orders(since: Date | null): Promise<ApiOrder[]> {
      const rows: ApiOrder[] = [];
      let after: string | null = null;
      do {
        const data: { orders: { pageInfo: { hasNextPage: boolean; endCursor: string }; nodes: ApiOrder[] } } = await graphql(
          `query ($after: String, $filter: String) {
            orders(first: 20, after: $after, query: $filter, sortKey: CREATED_AT) {
              pageInfo { hasNextPage endCursor }
              nodes {
                legacyResourceId name createdAt cancelledAt test currencyCode displayFinancialStatus displayFulfillmentStatus
                subtotalPriceSet { shopMoney { amount } } totalShippingPriceSet { shopMoney { amount } }
                totalTaxSet { shopMoney { amount } } totalDiscountsSet { shopMoney { amount } }
                totalPriceSet { shopMoney { amount } } totalRefundedSet { shopMoney { amount } }
                lineItems(first: 100) {
                  pageInfo { hasNextPage }
                  nodes { sku name vendor quantity originalUnitPriceSet { shopMoney { amount } } }
                }
              }
            }
          }`,
          { after, filter: since && `updated_at:>='${since.toISOString()}'` },
        );
        rows.push(...data.orders.nodes);
        after = data.orders.pageInfo.hasNextPage ? data.orders.pageInfo.endCursor : null;
      } while (after);
      return rows;
    },
    async orderNames(ids: string[]): Promise<{ legacyResourceId: string; name: string }[]> {
      const rows: { legacyResourceId: string; name: string }[] = [];
      for (let i = 0; i < ids.length; i += 100) {
        const data = await graphql<{ nodes: ({ legacyResourceId: string; name: string } | null)[] }>(
          "query ($ids: [ID!]!) { nodes(ids: $ids) { ... on Order { legacyResourceId name } } }",
          { ids: ids.slice(i, i + 100).map((id) => `gid://shopify/Order/${id}`) },
        );
        rows.push(...data.nodes.filter((n) => n !== null));
      }
      return rows;
    },
    // GraphQL cần thêm quyền read_shopify_payments_accounts; REST chỉ cần read_shopify_payments_payouts
    transactions: (since: Date | null) =>
      restAll<ApiTransaction>("shopify_payments/balance/transactions.json?limit=250", "transactions", since ? (t) => new Date(t.processed_at) < since : undefined),
    payouts: (since: Date | null) =>
      restAll<{ id: number; date: string }>("shopify_payments/payouts.json?limit=250", "payouts", since ? (p) => new Date(p.date) < since : undefined),
  };
}
