import { ApiError, authorize, routeErrorResponse } from "@/lib/api-guard";
import { importBrandAssets, searchBrandVideos } from "@/lib/ppc/brand-assets";

export const runtime = "nodejs";
export const maxDuration = 120;

/** GET ?store=TÊN&q=từ khoá&ids=ID1,ID2 — tìm video theo tên asset của brand thuộc store (ids: tra thêm các Asset ID đang dùng). */
export async function GET(request: Request) {
  try {
    await authorize(request, "read", "ppc");
    const p = new URL(request.url).searchParams;
    const store = (p.get("store") || "").trim();
    if (!store) throw new ApiError("Thiếu tên store.", 400);
    const ids = (p.get("ids") || "").split(",").map((x) => x.trim()).filter(Boolean).slice(0, 20);
    const data = await searchBrandVideos(store, p.get("q") || "", ids, Math.min(Math.max(Number(p.get("limit") ?? 30) || 0, 0), 100));
    return Response.json({ success: true, data }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return routeErrorResponse(error, "Không tìm được video.", 500);
  }
}

/** POST multipart file=bulk-….xlsx — nạp sheet Brand Assets Data (thay mới asset của brand có trong file). */
export async function POST(request: Request) {
  try {
    await authorize(request, "write", "ppc");
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw new ApiError("Chưa chọn file.", 400);
    if (file.size > 30 * 1024 * 1024) throw new ApiError("File quá lớn (tối đa 30 MB).", 413);
    try {
      return Response.json({ success: true, data: await importBrandAssets(Buffer.from(await file.arrayBuffer())) });
    } catch (e) {
      throw new ApiError(e instanceof Error ? e.message : "File không đọc được.", 400);
    }
  } catch (error) {
    return routeErrorResponse(error, "Không nạp được file Brand Asset.", 500);
  }
}
