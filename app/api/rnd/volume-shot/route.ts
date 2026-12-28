// Ảnh chụp biểu đồ lượt tìm Helium 10 của một từ khoá: GET ?kw=<từ khoá>&v=<lúc chụp>. v đổi khi chụp lại nên trình duyệt giữ ảnh cũ được lâu.
import { ApiError, routeErrorResponse } from "@/lib/api-guard";
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { volumeShotImage } from "@/lib/rnd/store-agent/report-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await authorizeNicheResearch(request, "read");
    const keyword = new URL(request.url).searchParams.get("kw")?.trim().toLowerCase();
    const image = keyword && keyword.length <= 200 ? await volumeShotImage(keyword) : null;
    if (!image) throw new ApiError("Chưa có ảnh cho từ khoá này.", 404);
    return new Response(new Uint8Array(image), {
      headers: {
        "Content-Type": "image/webp", "Content-Length": String(image.byteLength),
        "Cache-Control": "private, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được ảnh.");
  }
}
