// Ảnh chụp tự động của máy quét (ô search / trang sản phẩm). GET ?size=thumb → ảnh nhỏ (chỉ trang sản phẩm có).
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { ApiError, routeErrorResponse } from "@/lib/api-guard";
import { getSnapshotBytes } from "@/lib/niche-research/snapshot-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await authorizeNicheResearch(request, "read");
    const { id } = await params;
    if (!UUID.test(id)) throw new ApiError("Không tìm thấy ảnh.", 404);
    const thumb = new URL(request.url).searchParams.get("size") === "thumb";
    const bytes = await getSnapshotBytes(id, thumb);
    if (!bytes) throw new ApiError("Không tìm thấy ảnh.", 404);
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "image/webp",
        "Content-Length": String(bytes.byteLength),
        "Cache-Control": "private, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được ảnh.", 500);
  }
}
