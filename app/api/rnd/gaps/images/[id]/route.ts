// Ảnh minh hoạ AI của cặp trống phôi × design (lib/rnd/gap-image.ts).
import { ApiError, routeErrorResponse } from "@/lib/api-guard";
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { getGapImageBytes } from "@/lib/rnd/gap-image";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await authorizeNicheResearch(request, "read");
    const { id } = await params;
    if (!UUID.test(id)) throw new ApiError("Không tìm thấy ảnh.", 404);
    const bytes = await getGapImageBytes(id);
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
