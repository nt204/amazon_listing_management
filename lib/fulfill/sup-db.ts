import "server-only";

import { randomBytes } from "node:crypto";
import { ApiError } from "@/lib/api-guard";
import { getDatabaseClient } from "@/lib/db";
import { authorizeFulfill } from "./authorize";
import { fulfillStoreScope } from "./lot-access";
import { lotNameOf } from "./lot-state";
import { lotKey, summarizeLot, toLotLine, type RawRow } from "./lots-db";
import type { FulfillLot, FulfillLotLine } from "./types";

// Tài khoản xưởng (bảng fulfill_sup_accounts) và dữ liệu trang /sup — CHỈ ĐỌC.
// Xem db/migrations/175_fulfill_sup_accounts.sql cho các lớp bảo vệ.

export interface SupAccount {
  id: string;
  /** Chỉ để nhận biết / liên hệ (đăng nhập bằng link) — có thể trống */
  email: string | null;
  display_name: string | null;
  sup_names: string[];
  is_active: boolean;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  last_seen_at: string | null;
  /** Đã tạo link đăng nhập (fulfill.ncehub.net/sup?k=…) chưa — mã không trả về trong danh sách */
  has_link?: boolean;
  /** Người trong team xem trước trang xưởng (không ghi nhật ký của xưởng) */
  preview?: boolean;
  /** Xem trước của team: chỉ các store team được phân (null = Admin / Kế toán, mọi store) */
  previewStoreIds?: string[] | null;
}

const ACCOUNT_COLUMNS = `id, email, display_name, sup_names, is_active, notes, created_by,
  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at, to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at, to_char(last_seen_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS last_seen_at,
  (link_token IS NOT NULL) AS has_link`;

const normEmail = (email: string) => email.trim().toLowerCase();
const normSup = (sup: string) => sup.normalize("NFC").trim().toLowerCase();

// ---------------- Quản lý tài khoản (nội bộ) ----------------

export async function listSupAccounts(): Promise<SupAccount[]> {
  const sql = await getDatabaseClient();
  return sql.unsafe<SupAccount[]>(`SELECT ${ACCOUNT_COLUMNS} FROM fulfill_sup_accounts ORDER BY lower(coalesce(display_name, email, '')), created_at`);
}

/** Danh sách Sup trong CHI TIẾT ĐI HÀNG kèm số lô / tiền, để gán cho tài khoản. */
export async function listSupSummaries(storeIds: string[] | null = null): Promise<Array<{ sup: string; rows: number; lots: number; amount: number; last_request: string | null }>> {
  const sql = await getDatabaseClient();
  const rows = await sql<{ sup: string; rows: number; lots: number; amount: number; last_request: string | null }[]>`
    SELECT btrim(sup) AS sup, count(*)::int AS rows,
      count(DISTINCT (store_id, COALESCE(NULLIF(btrim(ten_lo_hang), ''), ngay_request)))::int AS lots,
      COALESCE(sum(COALESCE(total_basecost, final_basecost * quantity)), 0)::float AS amount,
      max(ngay_request) AS last_request
    FROM accounting_inbound_shipments
    WHERE deleted_at IS NULL AND NULLIF(btrim(sup), '') IS NOT NULL
      AND (${storeIds === null} OR store_id = ANY(${storeIds ?? []}::uuid[]))
    GROUP BY btrim(sup)
    ORDER BY max(ngay_request) DESC NULLS LAST
  `;
  return rows;
}

export interface SupAccountInput {
  email?: string | null;
  display_name?: string | null;
  sup_names: string[];
  is_active?: boolean;
  notes?: string | null;
}

function cleanInput(input: SupAccountInput) {
  const email = input.email?.trim() ? normEmail(input.email) : null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError("Enter a valid email.", 400);
  const supNames = [...new Map(input.sup_names.map((s) => s.trim()).filter(Boolean).map((s) => [normSup(s), s])).values()];
  if (!supNames.length) throw new ApiError("Choose at least one supplier.", 400);
  return { email, supNames, displayName: input.display_name?.trim() || null, notes: input.notes?.trim() || null };
}

/** Email xưởng không được trùng tài khoản nội bộ — tránh gộp quyền nội bộ với quyền xưởng. */
async function assertNotInternalUser(email: string | null) {
  if (!email) return;
  const sql = await getDatabaseClient();
  const [hit] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM app_users WHERE lower(username) = ${email}`;
  if (hit?.n) throw new ApiError("This email belongs to an internal user. Use a separate email for the supplier.", 409);
}

export async function createSupAccount(input: SupAccountInput, actor: string): Promise<SupAccount> {
  const { email, supNames, displayName, notes } = cleanInput(input);
  await assertNotInternalUser(email);
  const sql = await getDatabaseClient();
  try {
    const [row] = await sql.unsafe<SupAccount[]>(
      `INSERT INTO fulfill_sup_accounts (email, display_name, sup_names, is_active, notes, created_by)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${ACCOUNT_COLUMNS}`,
      [email, displayName, supNames, input.is_active ?? true, notes, actor],
    );
    return row;
  } catch (error) {
    if ((error as { code?: string }).code === "23505") throw new ApiError("This email already has a supplier account.", 409);
    throw error;
  }
}

export async function updateSupAccount(id: string, input: SupAccountInput): Promise<SupAccount> {
  const { email, supNames, displayName, notes } = cleanInput(input);
  await assertNotInternalUser(email);
  const sql = await getDatabaseClient();
  try {
    const [row] = await sql.unsafe<SupAccount[]>(
      `UPDATE fulfill_sup_accounts
       SET email = $2, display_name = $3, sup_names = $4, is_active = $5, notes = $6, updated_at = NOW()
       WHERE id = $1 RETURNING ${ACCOUNT_COLUMNS}`,
      [id, email, displayName, supNames, input.is_active ?? true, notes],
    );
    if (!row) throw new ApiError("Supplier account not found.", 404);
    return row;
  } catch (error) {
    if ((error as { code?: string }).code === "23505") throw new ApiError("This email already has a supplier account.", 409);
    throw error;
  }
}

/**
 * Copy link trên dòng Sup (tab Suppliers): link của tài khoản chỉ gồm đúng Sup này (tài khoản cũ nhất nếu có nhiều);
 * chưa có thì tự tạo tài khoản không email. renew = tạo mã mới (link cũ ngừng hoạt động).
 */
export async function getSupLinkForSup(sup: string, renew: boolean, actor: string): Promise<{ url: string; accountId: string }> {
  const name = sup.trim();
  if (!name) throw new ApiError("Choose a supplier.", 400);
  const sql = await getDatabaseClient();
  const [existing] = await sql<{ id: string }[]>`
    SELECT id FROM fulfill_sup_accounts
    WHERE is_active AND cardinality(sup_names) = 1 AND lower(btrim(sup_names[1])) = ${normSup(name)}
    ORDER BY created_at LIMIT 1
  `;
  const id = existing?.id ?? (await createSupAccount({ email: null, display_name: name, sup_names: [name] }, actor)).id;
  return { url: renew ? await regenerateSupLink(id) : await getSupLink(id), accountId: id };
}

export async function deleteSupAccount(id: string) {
  const sql = await getDatabaseClient();
  const res = await sql`DELETE FROM fulfill_sup_accounts WHERE id = ${id}`;
  if (!res.count) throw new ApiError("Supplier account not found.", 404);
}

export async function listSupAccessLog(accountId: string, limit = 50) {
  const sql = await getDatabaseClient();
  return sql<{ action: string; detail: string | null; at: string }[]>`
    SELECT action, detail, to_char(at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS at FROM fulfill_sup_access_log
    WHERE account_id = ${accountId} ORDER BY at DESC LIMIT ${limit}
  `;
}

// ---------------- Link đăng nhập của xưởng ----------------

/** Cookie giữ mã link sau khi xưởng mở link lần đầu (httpOnly). */
export const SUP_LINK_COOKIE = "sup_key";
/** Trang xưởng; link đăng nhập = trang này + ?k=<mã>. */
export const SUP_PORTAL_URL = process.env.NEXT_PUBLIC_SUP_PORTAL_URL || "https://fulfill.ncehub.net/sup";
/** Tên miền chỉ dành cho xưởng: ở đây không nhận diện nhân viên nội bộ / chế độ xem trước. */
const SUP_PORTAL_HOST = new URL(SUP_PORTAL_URL).host.toLowerCase();

export function isSupPortalHost(headers: Headers): boolean {
  return (headers.get("host") ?? "").toLowerCase() === SUP_PORTAL_HOST;
}

/** 32 byte ngẫu nhiên (base64url, 43 ký tự) — không đoán được. */
const newLinkToken = () => randomBytes(32).toString("base64url");
const isLinkToken = (token: string) => /^[A-Za-z0-9_-]{43}$/.test(token);

export const supLinkUrl = (token: string) => `${SUP_PORTAL_URL}?k=${token}`;

/** Link hiện tại của tài khoản; chưa có thì tạo. */
export async function getSupLink(id: string): Promise<string> {
  const sql = await getDatabaseClient();
  const [row] = await sql<{ link_token: string | null }[]>`SELECT link_token FROM fulfill_sup_accounts WHERE id = ${id}`;
  if (!row) throw new ApiError("Supplier account not found.", 404);
  return row.link_token ? supLinkUrl(row.link_token) : regenerateSupLink(id);
}

/** Tạo mã mới: link cũ và các trình duyệt đã đăng nhập bằng mã cũ mất quyền ngay. */
export async function regenerateSupLink(id: string): Promise<string> {
  const sql = await getDatabaseClient();
  const token = newLinkToken();
  const res = await sql`
    UPDATE fulfill_sup_accounts SET link_token = ${token}, link_token_at = NOW(), updated_at = NOW() WHERE id = ${id}
  `;
  if (!res.count) throw new ApiError("Supplier account not found.", 404);
  return supLinkUrl(token);
}

// ---------------- Nhận diện xưởng (trang /sup) ----------------

const cookieValue = (headers: Headers, name: string) =>
  headers.get("cookie")?.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`))?.[1] ?? null;

/** Tài khoản đang hoạt động ứng với mã link (dùng cả khi mở link lẫn mỗi request sau đó qua cookie). */
export async function resolveSupAccountByToken(token: string | null): Promise<SupAccount | null> {
  if (!token || !isLinkToken(token)) return null;
  const sql = await getDatabaseClient();
  const [account] = await sql.unsafe<SupAccount[]>(
    // Kiểm tra lại mỗi lần: email đã thành user nội bộ (kể cả sau khi tạo tài khoản xưởng) thì không vào trang xưởng
    `SELECT ${ACCOUNT_COLUMNS} FROM fulfill_sup_accounts a
     WHERE a.link_token = $1 AND a.is_active
       AND NOT EXISTS (SELECT 1 FROM app_users u WHERE lower(btrim(u.username)) = lower(btrim(a.email)))`,
    [token],
  );
  return account?.sup_names.length ? account : null;
}

/**
 * Xưởng đang xem: mã link trong cookie sup_key. Không còn nhận email Cloudflare Access (đã bỏ OTP).
 * Máy local: thêm header `x-dev-sup-email` / cookie `dev_sup_email` (đặt qua /api/sup/dev-login), CHỈ khi không phải production.
 */
export async function resolveSupAccount(headers: Headers): Promise<SupAccount | null> {
  let account = await resolveSupAccountByToken(cookieValue(headers, SUP_LINK_COOKIE));
  if (!account && process.env.NODE_ENV !== "production") {
    const cookie = cookieValue(headers, "dev_sup_email");
    const dev = (headers.get("x-dev-sup-email") || (cookie ? decodeURIComponent(cookie) : "")).trim().toLowerCase();
    if (dev) {
      const sql = await getDatabaseClient();
      const [row] = await sql.unsafe<SupAccount[]>(
        `SELECT ${ACCOUNT_COLUMNS} FROM fulfill_sup_accounts a WHERE lower(btrim(a.email)) = $1 AND a.is_active`,
        [dev],
      );
      account = row?.sup_names.length ? row : null;
    }
  }
  if (!account) return null;
  const sql = await getDatabaseClient();
  await sql`
    UPDATE fulfill_sup_accounts SET last_seen_at = NOW()
    WHERE id = ${account.id} AND (last_seen_at IS NULL OR last_seen_at < NOW() - interval '5 minutes')
  `;
  return account;
}

export const SUP_PREVIEW_COOKIE = "sup_preview";

export function supPreviewId(headers: Headers): string | null {
  const id = headers.get("cookie")?.match(new RegExp(`(?:^|;\\s*)${SUP_PREVIEW_COOKIE}=([0-9a-fA-F-]{36})`))?.[1];
  return id ?? null;
}

export async function getSupAccountById(id: string): Promise<SupAccount | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const sql = await getDatabaseClient();
  const [account] = await sql.unsafe<SupAccount[]>(`SELECT ${ACCOUNT_COLUMNS} FROM fulfill_sup_accounts WHERE id = $1`, [id]);
  return account ?? null;
}

export async function requireSupAccount(request: Request): Promise<SupAccount> {
  // Team xem trước: cookie sup_preview + quyền Đi hàng nội bộ (kiểm tra lại ở mỗi request).
  // Không áp dụng trên tên miền của xưởng (ở đó không có Cloudflare Access để nhận diện nhân viên).
  const previewId = isSupPortalHost(request.headers) ? null : supPreviewId(request.headers);
  if (previewId) {
    const actor = await authorizeFulfill(request, "read");
    const preview = await getSupAccountById(previewId);
    if (!preview) throw new ApiError("Supplier account not found.", 404);
    return { ...preview, preview: true, previewStoreIds: await fulfillStoreScope(actor) };
  }
  const account = await resolveSupAccount(request.headers);
  if (!account) throw new ApiError("No supplier access for this account.", 403);
  return account;
}

export async function logSupAccess(accountId: string, action: string, detail?: string) {
  const sql = await getDatabaseClient();
  await sql`INSERT INTO fulfill_sup_access_log (account_id, action, detail) VALUES (${accountId}, ${action}, ${detail ?? null})`;
}

// ---------------- Dữ liệu cho xưởng: transaction READ ONLY + role chỉ đọc ----------------

async function loadSupRows(account: SupAccount, storeId?: string): Promise<RawRow[]> {
  const sql = await getDatabaseClient();
  const names = account.sup_names.map(normSup);
  const scope = account.previewStoreIds ?? null;
  return sql.begin("read only", async (tx) => {
    await tx`SET LOCAL ROLE fulfill_sup_reader`;
    return tx<RawRow[]>`
      SELECT * FROM fulfill_sup_lines
      WHERE lower(btrim(sup)) = ANY(${names}::text[])
        AND (${scope === null} OR store_id = ANY(${scope ?? []}::uuid[]))
        AND (${storeId ?? null}::uuid IS NULL OR store_id = ${storeId ?? null}::uuid)
      ORDER BY store_id, ngay_request, row_order, created_at
    `;
  }) as Promise<RawRow[]>;
}

/** Xưởng chỉ nhận dữ liệu của sheet gửi xưởng: bỏ thanh toán, trạng thái nội bộ (Phát triển/Test/Hủy), số Amazon nhận. */
function forSupplierLot(lot: FulfillLot): FulfillLot {
  return { ...lot, paid_amount: 0, auto_paid_amount: 0, units_expected: 0, units_located: 0 };
}
function forSupplierLine(line: FulfillLotLine): FulfillLotLine {
  return { ...line, ngay_thanh_toan: null, status: null, so_luong_amazon_nhan: null, trang_thai: null, source: null, shipping_fee: null };
}

export async function listSupLots(account: SupAccount): Promise<FulfillLot[]> {
  const rows = await loadSupRows(account);
  const groups = new Map<string, { name: string; generated: boolean; rows: RawRow[] }>();
  for (const row of rows) {
    const { name, generated } = lotNameOf(row);
    const key = lotKey(row.store_id, name);
    const group = groups.get(key) ?? { name, generated, rows: [] };
    group.rows.push(row);
    groups.set(key, group);
  }
  return [...groups.entries()]
    .map(([key, g]) => forSupplierLot(summarizeLot(key, g.name, g.generated, g.rows)))
    .sort((a, b) => (b.first_request ?? "").localeCompare(a.first_request ?? "") || a.lot_name.localeCompare(b.lot_name));
}

export async function getSupLot(
  account: SupAccount,
  storeId: string,
  lotName: string,
): Promise<{ lot: FulfillLot; lines: FulfillLotLine[] } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(storeId)) return null;
  const rows = (await loadSupRows(account, storeId)).filter((row) => lotNameOf(row).name === lotName);
  if (!rows.length) return null;
  return {
    lot: forSupplierLot(summarizeLot(lotKey(storeId, lotName), lotName, lotNameOf(rows[0]).generated, rows)),
    lines: rows.map((row) => forSupplierLine(toLotLine(row))),
  };
}

/** URL mockup của 1 dòng — chỉ khi dòng thuộc xưởng đang đăng nhập (đọc qua role chỉ đọc). */
export async function supLineMockup(account: SupAccount, lineId: string): Promise<string | null> {
  if (!/^[0-9a-f-]{36}$/i.test(lineId)) return null;
  const sql = await getDatabaseClient();
  const names = account.sup_names.map(normSup);
  const scope = account.previewStoreIds ?? null;
  const rows = (await sql.begin("read only", async (tx) => {
    await tx`SET LOCAL ROLE fulfill_sup_reader`;
    return tx<{ mockup: string | null; sku_mockup: string | null }[]>`
      SELECT mockup, sku_mockup FROM fulfill_sup_lines
      WHERE id = ${lineId} AND lower(btrim(sup)) = ANY(${names}::text[])
        AND (${scope === null} OR store_id = ANY(${scope ?? []}::uuid[]))
    `;
  })) as { mockup: string | null; sku_mockup: string | null }[];
  const url = rows[0]?.mockup?.trim() || rows[0]?.sku_mockup?.trim() || "";
  return /^https?:\/\//i.test(url) ? url : null;
}
