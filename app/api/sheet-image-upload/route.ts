import { NextResponse } from "next/server";
import { publicRequestOrigin } from "@/lib/amazon-listing-image-publisher";
import {
  ApiError,
  authorize,
  enforceRateLimit,
  enforceRequestSize,
  routeErrorResponse,
} from "@/lib/api-guard";
import { uploadSheetMockupImage } from "@/lib/sheet-image-storage";

export const runtime = "nodejs";

const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

export async function POST(request: Request) {
  try {
    enforceRequestSize(request, MAX_UPLOAD_BYTES + 256 * 1024);
    const actor = await authorize(request, "write");
    await enforceRateLimit(actor, "sheet-image-upload", 60, 60);

    const formData = await request.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      throw new ApiError("Vui lòng chọn tệp ảnh hợp lệ.", 400);
    }
    if (file.size === 0) {
      throw new ApiError("Tệp ảnh đang rỗng.", 400);
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      throw new ApiError("Ảnh vượt quá giới hạn 20 MB.", 413);
    }

    const rawBytes = Buffer.from(await file.arrayBuffer());
    const uploaded = await uploadSheetMockupImage({
      rawBytes,
      publicOrigin: publicRequestOrigin(request),
    });

    return NextResponse.json({
      fileName: file.name || "mockup.png",
      ...uploaded,
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes("PNG, JPEG hoặc WEBP")) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    return routeErrorResponse(error, "Không thể tải ảnh lên. Vui lòng thử lại.", 500);
  }
}
