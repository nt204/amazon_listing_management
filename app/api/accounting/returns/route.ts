import { NextRequest, NextResponse } from "next/server";
import { accessErrorResponse, authorize } from "@/lib/api-guard";
import { requireStoreAccess } from "@/lib/accounting/access";
import { auditedCellUpdate, auditedRowDelete } from "@/lib/accounting/row-audit";
import { listReturns, updateReturnCell, deleteReturn, deleteReturnBatch } from "@/lib/accounting/returns-db";

export async function GET(request: NextRequest) {
  try {
    const actor = await authorize(request, "read", "accounting");
    const { searchParams } = new URL(request.url);
    const storeId = searchParams.get("store_id") || searchParams.get("storeId");
    if (!storeId) {
      return NextResponse.json({ error: "Missing store_id" }, { status: 400 });
    }
    await requireStoreAccess(actor, storeId, undefined, "read");

    const page = parseInt(searchParams.get("page") || "1", 10);
    const limit = parseInt(searchParams.get("limit") || "50", 10);
    const search = searchParams.get("search") || "";
    const dateSort = (searchParams.get("dateSort") as "asc" | "desc") || "desc";
    const startDate = searchParams.get("startDate") || undefined;
    const endDate = searchParams.get("endDate") || undefined;
    const sku = searchParams.get("sku") || undefined;
    const orderId = searchParams.get("orderId") || undefined;
    const status = searchParams.get("status") || undefined;

    const filters: Record<string, string> = {};
    for (const [key, val] of searchParams.entries()) {
      if (key.startsWith("filter_") && val) {
        filters[key.replace("filter_", "")] = val;
      }
    }

    const data = await listReturns(storeId, {
      page,
      limit,
      search,
      dateSort,
      startDate,
      endDate,
      sku,
      orderId,
      status,
      filters,
    });

    return NextResponse.json(data);
  } catch (error: any) {
    const denied = accessErrorResponse(error);
    if (denied) return denied;
    console.error("GET /api/accounting/returns error:", error);
    return NextResponse.json(
      { error: error.message || "Failed to load returns records" },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const actor = await authorize(request, "write", "accounting");
    const body = await request.json();
    const { store_id, id, field, value } = body;
    if (!store_id || !id || !field) {
      return NextResponse.json(
        { error: "Missing store_id, id, or field" },
        { status: 400 }
      );
    }
    await requireStoreAccess(actor, store_id, undefined, "write");

    await auditedCellUpdate(actor, "accounting_returns", { storeId: store_id, id, field }, () =>
      updateReturnCell(store_id, id, field, value),
    );
    return NextResponse.json({ success: true });
  } catch (error: any) {
    const denied = accessErrorResponse(error);
    if (denied) return denied;
    console.error("PATCH /api/accounting/returns error:", error);
    return NextResponse.json(
      { error: error.message || "Failed to update return cell" },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const actor = await authorize(request, "write", "accounting");
    const { searchParams } = new URL(request.url);
    const storeId = searchParams.get("store_id");
    const id = searchParams.get("id");
    if (!storeId) {
      return NextResponse.json({ error: "Missing store_id" }, { status: 400 });
    }
    await requireStoreAccess(actor, storeId, undefined, "write");

    if (id) {
      await auditedRowDelete(actor, "accounting_returns", { storeId, ids: [id] }, () => deleteReturn(storeId, id));
      return NextResponse.json({ success: true });
    }

    const body = await request.json().catch(() => null);
    if (body && Array.isArray(body.ids) && body.ids.length > 0) {
      const count = await auditedRowDelete(actor, "accounting_returns", { storeId, ids: body.ids }, () =>
        deleteReturnBatch(storeId, body.ids),
      );
      return NextResponse.json({ success: true, count });
    }

    return NextResponse.json({ error: "Missing id or ids array" }, { status: 400 });
  } catch (error: any) {
    const denied = accessErrorResponse(error);
    if (denied) return denied;
    console.error("DELETE /api/accounting/returns error:", error);
    return NextResponse.json(
      { error: error.message || "Failed to delete return record" },
      { status: 500 }
    );
  }
}
