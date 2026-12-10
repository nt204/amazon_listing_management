// Helium 10 Xray theo lô: số bán 30 ngày + BSR của nhiều ASIN trong 1 request — cách tiện ích Chrome Helium 10 dùng
// khi bấm Xray trên trang search (đọc từ mã tiện ích bản 8.44.5, 09/12/2026). Thay cho Sales Estimator từng ASIN
// (members.helium10.com/black-box/sales-estimator, 2 request/ASIN, hay bị 429).
//   1. POST h10api.pacvue.com/rta/black-box/invocations → mở phiên Xray, nhận hash (gói Diamond: không giới hạn lượt mở)
//   2. POST h10api.pacvue.com/rta/black-box/sales {asins: JSON danh sách, hash} → số liệu từng ASIN
// Xác thực giống Cerebro/Magnet: token Pacvue lấy từ cookie H10 (members.helium10.com/api/v1/site/token).
// Đo 09/12/2026: 50 ASIN/request ~4–6 giây, 6 lô liền (cách 3 giây) không bị 429; ASIN SellerSprite thiếu số → Xray có
// số 129/150. Số "con" (childSales: riêng ASIN đó) khớp Sales Estimator cũ (trung vị 1,00) → dùng số con; số cha
// (salesHistory: gộp mọi biến thể) chỉ lưu kèm.
// Đây là API nội bộ của tiện ích (không công khai) — H10 đổi thì hàm báo lỗi rõ, nơi gọi bỏ phần bù H10 như khi H10 hỏng.

const BASE = "https://h10api.pacvue.com/rta/black-box";
/** Mã tiện ích Helium 10 trên Chrome Web Store — tiện ích gửi kèm khi mở phiên Xray. */
const EXTENSION_ID = "njmehopjdpcckochcggncklnlmikcbnb";
const US_MARKETPLACE_ID = "ATVPDKIKX0DER";
/** Tiện ích gửi cả trang search (~50–60 ASIN) một lần; giữ 50 cho chắc. */
export const XRAY_ASINS_PER_REQUEST = 50;
/** Dùng lại token + phiên Xray trong khoảng này (mở phiên tốn ~1 giây, token lấy từ trang H10). */
const SESSION_TTL_MS = 10 * 60_000;
const REQUEST_TIMEOUT_MS = 60_000;

export interface XrayAsinSales {
  asin: string;
  /** Số bán 30 ngày của riêng ASIN này (H10 "child sales"). */
  sales: number | null;
  /** Số bán 30 ngày gộp mọi biến thể cùng ASIN cha. */
  parentSales: number | null;
  bsr: number | null;
  title: string | null;
  price: number | null;
  parentAsin: string | null;
  variations: number | null;
  category: string | null;
  /** Lịch sử bán theo ngày của riêng ASIN (childSales.history, nguyên dạng H10 trả) — để tính tăng trưởng. */
  childHistory: unknown;
}

/** quota = tài khoản hết hạn mức Xray ({"status":"limit","left":0}) — khác quá tải tạm thời. */
export type XrayFailure = "unauthorized" | "rate_limited" | "quota" | "error";

export class XrayError extends Error {
  constructor(message: string, readonly kind: XrayFailure) {
    super(message);
  }
}

type Session = { cookie: string; pacvueToken: string; accountId: string; hash: string; at: number };
let session: Session | null = null;

const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);

async function post(url: string, token: string, body: unknown) {
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", "x-pacvue-token": `Bearer ${token}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
}

function failureOf(status: number, text: string): XrayError {
  if (status === 429 || /too many|rate.?limit/i.test(text)) return new XrayError(`Helium 10 Xray quá tải (HTTP ${status})`, "rate_limited");
  if (status === 401 || status === 403) return new XrayError(`Phiên Helium 10 không hợp lệ (HTTP ${status}) ${text.slice(0, 120)}`, "unauthorized");
  return new XrayError(`Helium 10 Xray lỗi HTTP ${status}: ${text.slice(0, 160)}`, "error");
}

async function openSession(cookie: string): Promise<Session> {
  if (session && session.cookie === cookie && Date.now() - session.at < SESSION_TTL_MS) return session;
  // Nạp lười: module token kéo theo playwright-core, máy quét (chỉ gọi qua server) không cần
  const { getHelium10ApiTokens } = await import("./helium10-playwright");
  let tokens: Awaited<ReturnType<typeof getHelium10ApiTokens>>;
  try {
    tokens = await getHelium10ApiTokens(cookie);
  } catch (error) {
    throw new XrayError(`Không lấy được token Helium 10: ${error instanceof Error ? error.message : String(error)}`, "unauthorized");
  }
  const res = await post(`${BASE}/invocations?accountId=${tokens.accountId}`, tokens.pacvueToken, { appId: EXTENSION_ID, platform: "amazon" });
  const text = await res.text();
  if (!res.ok) throw failureOf(res.status, text);
  const body = JSON.parse(text) as { status?: number; hash?: string; errorMsg?: string; left?: number | null };
  if (!body.hash) {
    // Gói hết lượt mở Xray: H10 trả status 403 trong body
    throw new XrayError(`Helium 10 không mở được phiên Xray: ${body.errorMsg || `status ${body.status}`}`, body.status === 403 ? "rate_limited" : "error");
  }
  session = { cookie, pacvueToken: tokens.pacvueToken, accountId: tokens.accountId, hash: body.hash, at: Date.now() };
  return session;
}

/** Phản hồi {"status":"limit","total":5000,"left":0} = tài khoản hết hạn mức Xray (không phải lỗi của ASIN). */
export function xrayQuotaError(body: { status?: unknown; total?: unknown; left?: unknown }): XrayError | null {
  if (body.status !== "limit") return null;
  return new XrayError(`Helium 10 Xray hết hạn mức (đã dùng ${body.total ?? "?"} lượt, còn ${body.left ?? 0})`, "quota");
}

/** Số liệu Xray của tối đa XRAY_ASINS_PER_REQUEST ASIN (thị trường US). ASIN H10 không có số liệu thì không có trong kết quả. */
export async function fetchXraySales(asins: string[], cookie: string): Promise<Map<string, XrayAsinSales>> {
  const { data } = await fetchXrayRaw(asins, cookie);
  const out = new Map<string, XrayAsinSales>();
  for (const [asin, entry] of Object.entries(data)) {
    const parsed = parseXray(asin, entry?.data);
    if (parsed) out.set(asin, parsed);
  }
  return out;
}

export interface XrayRawResult {
  /** Nguyên văn phản hồi theo ASIN ({ data: {...} } hoặc { data: { error } }). */
  data: Record<string, { data?: XrayRaw } | undefined>;
  /** Hạn mức Xray còn lại / tổng (khi H10 trả kèm). */
  left: number | null;
  total: number | null;
}

/** Gọi Xray, trả nguyên văn phản hồi (để lưu bộ nhớ — mỗi lượt đã tốn hạn mức thì giữ đủ dữ liệu). */
export async function fetchXrayRaw(asins: string[], cookie: string): Promise<XrayRawResult> {
  if (asins.length === 0) return { data: {}, left: null, total: null };
  if (asins.length > XRAY_ASINS_PER_REQUEST) throw new Error(`Tối đa ${XRAY_ASINS_PER_REQUEST} ASIN mỗi lần gọi Xray.`);
  for (let attempt = 0; ; attempt++) {
    const current = await openSession(cookie);
    const res = await post(`${BASE}/sales?accountId=${current.accountId}`, current.pacvueToken, {
      asins: JSON.stringify(asins),
      marketplace: US_MARKETPLACE_ID,
      hash: current.hash,
      platform: "amazon",
      version: "v2",
    });
    const text = await res.text();
    if (res.status === 401 && attempt === 0) {
      // Token / phiên Xray cũ → mở phiên mới rồi thử lại một lần
      session = null;
      continue;
    }
    if (!res.ok) throw failureOf(res.status, text);
    const body = JSON.parse(text) as { status?: string; left?: number; total?: number; data?: Record<string, { data?: XrayRaw }> };
    const quota = xrayQuotaError(body);
    if (quota) throw quota;
    if (body.status !== "success" || !body.data) throw new XrayError(`Helium 10 Xray trả dữ liệu lạ: ${text.slice(0, 160)}`, "error");
    return { data: body.data, left: num(body.left), total: num(body.total) };
  }
}

export interface XrayRaw {
  error?: unknown;
  productData?: { title?: string; bsr?: number; price?: number; parentAsin?: string; numberOfVariations?: number } | unknown[];
  salesHistory?: { last30DaysSales?: number };
  childSales?: { last30DaysSales?: number; history?: unknown };
  bsrHistory?: { history?: Record<string, number | null> };
  category?: { name?: string } | unknown[];
}

/** Một ASIN từ phản hồi Xray; null khi H10 không có số liệu ("No data available"). */
export function parseXray(asin: string, raw: XrayRaw | undefined): XrayAsinSales | null {
  if (!raw || (typeof raw.error === "string" && raw.error)) return null;
  const product = raw.productData && !Array.isArray(raw.productData) ? raw.productData : null;
  const variations = num(product?.numberOfVariations);
  const parentSales = num(raw.salesHistory?.last30DaysSales);
  // ASIN không có biến thể đôi khi thiếu childSales → số cha cũng chính là số của ASIN
  const sales = num(raw.childSales?.last30DaysSales) ?? (variations != null && variations <= 1 ? parentSales : null);
  // BSR: ưu tiên số trên trang sản phẩm, không có thì lấy ngày gần nhất trong lịch sử
  const history = Object.entries(raw.bsrHistory?.history ?? {}).filter(([, v]) => typeof v === "number").sort(([a], [b]) => (a < b ? 1 : -1));
  const bsr = num(product?.bsr) ?? (history.length ? (history[0][1] as number) : null);
  if (sales == null && parentSales == null && bsr == null) return null;
  const category = raw.category && !Array.isArray(raw.category) ? raw.category.name ?? null : null;
  return {
    asin,
    sales,
    parentSales,
    bsr,
    title: product?.title ?? null,
    price: num(product?.price),
    parentAsin: product?.parentAsin ?? null,
    variations,
    category,
    childHistory: raw.childSales?.history ?? null,
  };
}
