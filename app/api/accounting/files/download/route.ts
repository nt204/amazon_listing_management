import { ApiError, authorize, routeErrorResponse } from "@/lib/api-guard";
import { storeNameAccess } from "@/lib/accounting/access";
import { getAccountingDownloadUrl, storeNameFromR2Key } from "@/lib/accounting/accounting-file-service";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const actor = await authorize(request, "read", "accounting");
    const url = new URL(request.url);
    const r2Key = url.searchParams.get("r2Key");
    const fileName = url.searchParams.get("fileName") || undefined;

    if (!r2Key) {
      return Response.json({ error: "Thiếu r2Key." }, { status: 400 });
    }
    // Bucket chứa cả dữ liệu khác: chỉ ký link cho file báo cáo kế toán của store được xem
    const storeName = storeNameFromR2Key(r2Key);
    if (!storeName) throw new ApiError("Đường dẫn file không hợp lệ.", 400);
    if (!(await storeNameAccess(actor, "read"))(storeName)) {
      throw new ApiError("Bạn không được phân quyền xem store này.", 403);
    }

    const downloadUrl = await getAccountingDownloadUrl(r2Key, fileName);
    if (!downloadUrl) {
      return Response.json({ error: "Không thể tạo liên kết tải file." }, { status: 404 });
    }

    return Response.json({
      success: true,
      downloadUrl,
    });
  } catch (error) {
    return routeErrorResponse(error, "Lỗi khi lấy đường dẫn tải file.", 500);
  }
}
