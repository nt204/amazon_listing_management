import { ApiError, authorize, routeErrorResponse } from "@/lib/api-guard";
import { hasFullAccountingAccess } from "@/lib/accounting/access";
import { syncAllSheetLinks } from "@/lib/accounting/inventory-sheet-sync";

export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * Đồng bộ lại mọi link Google Sheet (Bảng mã FBA, Bảng mã FBM, Chi tiết đi hàng, Đầu vào FBM PW) của mọi store.
 * Mac mini gọi ngay trước khi tính SKU Monthly (monthly_crawler.ts), để số tháng dùng đúng giá / Printway kế toán
 * vừa cập nhật thay vì bản đồng bộ theo lịch 4h–16h.
 */
export async function POST(request: Request) {
  try {
    const actor = await authorize(request, "write", "accounting");
    if (!hasFullAccountingAccess(actor)) throw new ApiError("Chỉ admin / kế toán được đồng bộ tất cả link.", 403);
    const startedAt = Date.now();
    const results = await syncAllSheetLinks("manual", `${actor.email || actor.displayName || actor.userId} (trước khi tính SKU Monthly)`);
    const failed = results.filter((r) => !r.ok);
    return Response.json({ ok: failed.length === 0, links: results.length, failed, ms: Date.now() - startedAt });
  } catch (error) {
    return routeErrorResponse(error, "Không đồng bộ được các link Google Sheet.");
  }
}
