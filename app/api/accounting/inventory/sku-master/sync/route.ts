import crypto from "node:crypto";
import { z } from "zod";
import { readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { listStores } from "@/lib/accounting/accounting-db";
import { syncExternalSkuMaster, type ExternalSkuSyncItem } from "@/lib/accounting/sku-master-sync";

function verifySyncApiKey(request: Request): Response | null {
  const expected = process.env.SKU_MASTER_SYNC_API_KEY?.trim();
  if (!expected) {
    return Response.json(
      { error: "SKU_MASTER_SYNC_API_KEY chưa được cấu hình trên server." },
      { status: 503 },
    );
  }
  const auth = request.headers.get("authorization") || "";
  const bearer = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
  const provided = request.headers.get("x-api-key")?.trim() || bearer;
  if (!provided) {
    return Response.json({ error: "Thiếu API Key (x-api-key hoặc Authorization: Bearer)." }, { status: 401 });
  }
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return Response.json({ error: "API Key không hợp lệ." }, { status: 401 });
  }
  return null;
}

const syncItemSchema = z.object({
  external_id: z.union([z.string(), z.number()]).nullable().optional(),
  trello_id: z.string().nullable().optional(),
  store_id: z.string().nullable().optional(),
  store_name: z.string().nullable().optional(),
  sku: z.string().trim().min(1),
  brand: z.string().nullable().optional(),
  asin: z.string().nullable().optional(),
  fnsku: z.string().nullable().optional(),
  product_type: z.string().nullable().optional(),
  niche: z.string().nullable().optional(),
  event: z.string().nullable().optional(),
  status: z.string().nullable().optional(),
  trang_thai: z.string().nullable().optional(),
  tinh_trang: z.string().nullable().optional(),
  loai: z.string().nullable().optional(),
  loai_fba_fbm: z.string().nullable().optional(),
  pic_idea: z.string().nullable().optional(),
  pic_mkt: z.string().nullable().optional(),
  design_pic: z.string().nullable().optional(),
  mockup: z.string().nullable().optional(),
  mockup_url: z.string().nullable().optional(),
  amazon_fee: z.union([z.number(), z.string()]).nullable().optional(),
  referral_fee_pct: z.union([z.number(), z.string()]).nullable().optional(),
  referal_pct: z.union([z.number(), z.string()]).nullable().optional(),
  basecost_tb: z.union([z.number(), z.string()]).nullable().optional(),
  basecost: z.union([z.number(), z.string()]).nullable().optional(),
  thang_listing: z.string().nullable().optional(),
  fba_date: z.string().nullable().optional(),
  created_at: z.string().nullable().optional(),
  updated_at: z.string().nullable().optional(),
});

const syncBodySchema = z.object({
  mode: z.enum(["fill_empty", "update_non_empty"]).optional().default("fill_empty"),
  default_store_id: z.string().optional(),
  default_store_name: z.string().optional(),
  brand_store_map: z.record(z.string(), z.string()).optional(),
  source: z.string().max(100).optional(),
  dry_run: z.boolean().optional().default(false),
  items: z.array(syncItemSchema).min(1, "Danh sách items không được rỗng").max(5000, "Tối đa 5000 SKU mỗi lượt"),
});

/**
 * GET /api/accounting/inventory/sku-master/sync
 * Kiểm tra kết nối API Key và lấy danh sách Store hợp lệ để map từ nguồn ngoài.
 */
export async function GET(request: Request) {
  const denied = verifySyncApiKey(request);
  if (denied) return denied;
  try {
    const stores = await listStores();
    return Response.json({
      ok: true,
      stores: stores.map((s) => ({ id: s.id, name: s.name, team: s.team })),
    });
  } catch (error) {
    return routeErrorResponse(error, "Không lấy được danh sách store.", 500);
  }
}

/**
 * POST /api/accounting/inventory/sku-master/sync
 * Luồng nhận đồng bộ SKU độc lập từ h10-dashboard / nceglobal.store về accounting_sku_master.
 */
export async function POST(request: Request) {
  const denied = verifySyncApiKey(request);
  if (denied) return denied;

  try {
    const raw = await readJsonBody(request, 10 * 1024 * 1024);
    const parsed = syncBodySchema.safeParse(raw);
    if (!parsed.success) {
      return Response.json(
        { error: "Dữ liệu gửi lên không hợp lệ.", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const { items, mode, default_store_id, default_store_name, brand_store_map, source, dry_run } = parsed.data;
    const summary = await syncExternalSkuMaster(items as ExternalSkuSyncItem[], {
      mode,
      defaultStoreId: default_store_id,
      defaultStoreName: default_store_name,
      brandStoreMap: brand_store_map,
      source: source || "api:h10-dashboard",
      dryRun: dry_run,
    });

    return Response.json({ ok: true, ...summary });
  } catch (error) {
    return routeErrorResponse(error, "Đồng bộ Bảng mã thất bại.", 500);
  }
}

