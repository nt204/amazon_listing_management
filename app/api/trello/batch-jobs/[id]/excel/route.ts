import { NextRequest, NextResponse } from "next/server";
import { accessErrorResponse, authorize } from "@/lib/api-guard";
import { batchFilesBuilding, getListingBatchDetail, generateAndSaveBatchExcel, readyBatchFiles } from "@/lib/trello-listing-batches";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    await authorize(request, "read");
    const { id: batchId } = await params;
    if (!batchId) {
      return NextResponse.json({ error: "Thiếu mã batch." }, { status: 400 });
    }

    const { batch } = await getListingBatchDetail(batchId);
    if (!batch) {
      return NextResponse.json({ error: "Không tìm thấy batch listing." }, { status: 404 });
    }

    if (batchFilesBuilding.has(batchId)) {
      return new Response("File của batch đang được dựng. Đợi vài phút rồi bấm tải lại.", {
        status: 503,
        headers: { "Content-Type": "text/plain; charset=utf-8", "Retry-After": "60" },
      });
    }

    const readyUrl = (await readyBatchFiles([batchId])).get(batchId);
    if (readyUrl) return NextResponse.redirect(readyUrl, 302);

    // Trình duyệt hết giờ chờ thì server vẫn dựng xong và lưu; bấm lại trong lúc đó không dựng trùng.
    batchFilesBuilding.add(batchId);
    const result = await generateAndSaveBatchExcel(batchId).finally(() => batchFilesBuilding.delete(batchId));
    if (result.publicUrl && result.publicUrl.startsWith("https://") && !result.publicUrl.includes(request.nextUrl.pathname)) {
      return NextResponse.redirect(result.publicUrl, 302);
    }

    return new Response(Buffer.from(result.bytes), {
      headers: {
        "Content-Type": result.contentType,
        "Content-Disposition": `attachment; filename="${result.fileName}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error: any) {
    const denied = accessErrorResponse(error);
    if (denied) return denied;
    console.error("Lỗi khi tải file Excel tổng hợp batch:", error);
    return NextResponse.json(
      { error: error?.message || "Không thể tạo file Excel tổng hợp." },
      { status: 500 },
    );
  }
}
