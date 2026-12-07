// Một ảnh note ASIN: GET → nội dung ảnh (cho thẻ <img>), DELETE → xoá.
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { ApiError, dataScope, routeErrorResponse } from "@/lib/api-guard";
import { deleteAsinNoteImage, getAsinNoteImageBytes } from "@/lib/niche-research/note-images-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "read"));
    const { id } = await params;
    if (!UUID.test(id)) throw new ApiError("Không tìm thấy ảnh.", 404);
    const image = await getAsinNoteImageBytes(scope.teamId, id);
    if (!image) throw new ApiError("Không tìm thấy ảnh.", 404);
    return new Response(new Uint8Array(image.bytes), {
      headers: {
        "Content-Type": image.mimeType,
        "Content-Length": String(image.bytes.byteLength),
        // Ảnh không đổi sau khi lưu (id mới cho mỗi ảnh) → cache lâu trong trình duyệt của người đã đăng nhập
        "Cache-Control": "private, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được ảnh.", 500);
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "write"));
    const { id } = await params;
    if (!UUID.test(id) || !(await deleteAsinNoteImage(scope.teamId, id))) throw new ApiError("Không tìm thấy ảnh.", 404);
    return Response.json({ ok: true });
  } catch (error) {
    return routeErrorResponse(error, "Không xoá được ảnh.", 500);
  }
}
