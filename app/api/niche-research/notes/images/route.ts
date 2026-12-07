// Ảnh chụp đính kèm note ASIN. POST multipart { asin, file } → lưu ảnh (nén WebP), trả thông tin ảnh.
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { ApiError, dataScope, enforceRequestSize, routeErrorResponse } from "@/lib/api-guard";
import {
  addAsinNoteImage,
  MAX_NOTE_IMAGE_UPLOAD_BYTES,
  NoteImageError,
} from "@/lib/niche-research/note-images-store";
import { extractAsin } from "@/lib/niche-research/types";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const actor = await authorizeNicheResearch(request, "write");
    const scope = dataScope(actor);
    enforceRequestSize(request, MAX_NOTE_IMAGE_UPLOAD_BYTES + 100_000);
    const form = await request.formData();
    const asin = extractAsin(String(form.get("asin") ?? ""));
    if (!asin) throw new ApiError("ASIN không hợp lệ.", 400);
    const file = form.get("file");
    if (!(file instanceof Blob) || file.size === 0) throw new ApiError("Chưa có ảnh.", 400);
    if (file.size > MAX_NOTE_IMAGE_UPLOAD_BYTES) throw new ApiError("Ảnh tối đa 10 MB.", 413);
    const image = await addAsinNoteImage({
      teamId: scope.teamId,
      asin,
      bytes: Buffer.from(await file.arrayBuffer()),
      actorId: scope.actorId,
      actorName: actor.displayName || scope.actorId,
    });
    return Response.json({ image });
  } catch (error) {
    if (error instanceof NoteImageError) return Response.json({ error: error.message }, { status: 400 });
    return routeErrorResponse(error, "Không lưu được ảnh.", 500);
  }
}
