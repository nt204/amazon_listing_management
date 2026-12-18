import { authorize, routeErrorResponse } from "@/lib/api-guard";
import { canAccessStore, getAccountingAccess } from "@/lib/accounting/access";
import { getStoreById } from "@/lib/accounting/accounting-db";
import { storeHasTeam } from "@/lib/accounting/store-teams";
import { getDatabaseClient } from "@/lib/db";

/**
 * Đếm nhẹ số dòng hiển thị badge trên thanh tab Inventory trong 1 request duy nhất,
 * chỉ đếm các kênh mà user có quyền xem (FBA / FBM).
 */
export async function GET(request: Request) {
  try {
    const actor = await authorize(request, "read", "accounting");
    const { searchParams } = new URL(request.url);
    const storeId = searchParams.get("store_id");
    if (!storeId) {
      return Response.json({ error: "store_id is required" }, { status: 400 });
    }

    const [access, store] = await Promise.all([
      getAccountingAccess(actor),
      getStoreById(storeId),
    ]);

    const canFba = canAccessStore(access, storeId, "FBA");
    const canFbm = canAccessStore(access, storeId, "FBM") && storeHasTeam(store?.team, "FBM");

    if (!canFba && !canFbm) {
      return Response.json({ fbaSku: 0, fbmSku: 0, inbound: 0, checkShipment: 0 });
    }

    const sql = await getDatabaseClient();
    const [row] = await sql<{
      fba_sku: number;
      fbm_sku: number;
      inbound: number;
      check_shipment: number;
    }[]>`
      SELECT
        CASE WHEN ${canFba} THEN (SELECT COUNT(*)::int FROM accounting_sku_master WHERE store_id = ${storeId} AND deleted_at IS NULL) ELSE 0 END AS fba_sku,
        CASE WHEN ${canFbm} THEN (SELECT COUNT(*)::int FROM accounting_sku_master_fbm WHERE store_id = ${storeId} AND deleted_at IS NULL) ELSE 0 END AS fbm_sku,
        CASE WHEN ${canFba} THEN (SELECT COUNT(*)::int FROM accounting_inbound_shipments WHERE store_id = ${storeId} AND deleted_at IS NULL) ELSE 0 END AS inbound,
        CASE WHEN ${canFba} THEN (SELECT COUNT(*)::int FROM accounting_amazon_check_shipments WHERE store_id = ${storeId} AND deleted_at IS NULL) ELSE 0 END AS check_shipment
    `;

    return Response.json({
      fbaSku: row?.fba_sku ?? 0,
      fbmSku: row?.fbm_sku ?? 0,
      inbound: row?.inbound ?? 0,
      checkShipment: row?.check_shipment ?? 0,
    });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được số lượng tab Inventory.", 500);
  }
}
