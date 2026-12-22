import { NextRequest, NextResponse } from "next/server";
import { accessErrorResponse, authorize } from "@/lib/api-guard";
import { storeNameAccess } from "@/lib/accounting/access";
import { syncLatestFilesForAllStores } from "@/lib/accounting/accounting-file-service";

export async function POST(request: NextRequest) {
  try {
    const actor = await authorize(request, "write", "accounting");
    const body = await request.json().catch(() => ({}));
    const type = body.type as string;

    const allowedTypes = [
      "07_SHIPMENTS",
      "02_ALL_ORDERS",
      "05_CAMPAIGNS",
      "01_PORTFOLIOS",
      "03_RETURNS",
      "04_SERVICE_FEES",
    ];
    if (!allowedTypes.includes(type)) {
      return NextResponse.json(
        { error: `type không hợp lệ. Chỉ chấp nhận: ${allowedTypes.join(", ")}` },
        { status: 400 }
      );
    }

    const result = await syncLatestFilesForAllStores(
      type as "07_SHIPMENTS" | "02_ALL_ORDERS" | "05_CAMPAIGNS" | "01_PORTFOLIOS" | "03_RETURNS" | "04_SERVICE_FEES",
      // Người chỉ được phân một số store thì chỉ nạp các store được sửa
      await storeNameAccess(actor, "write"),
    );

    const typeLabel =
      type === "07_SHIPMENTS"
        ? "Check Shipment"
        : type === "02_ALL_ORDERS"
        ? "Đầu vào Order"
        : type === "03_RETURNS"
        ? "Dữ liệu Return"
        : type === "04_SERVICE_FEES"
        ? "Dữ liệu Service Fee"
        : "Báo cáo Ads";
    const message = `Đã tự động nạp file ${typeLabel} mới nhất cho ${result.totalStores} Store (tổng ${result.totalIngested} dòng dữ liệu).`;

    return NextResponse.json({
      ...result,
      message,
    });
  } catch (error: unknown) {
    const denied = accessErrorResponse(error);
    if (denied) return denied;
    console.error("POST /api/accounting/files/sync-latest error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Lỗi khi đồng bộ file mới nhất cho các Store" },
      { status: 500 }
    );
  }
}
