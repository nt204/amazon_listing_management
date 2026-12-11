// Quét Amazon "Hot New Releases" theo danh mục (lib/niche-research/new-releases-store.ts).
// GET → danh sách danh mục + lượt gần nhất; GET ?node=<id>[&run=<id>] → ASIN POD của lượt hoàn tất gần nhất (hoặc lượt chỉ định).
// PATCH { node, scanNow?: true, active?: boolean } → đưa lên đầu hàng chờ máy quét / bật–tắt quét hằng tuần.
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { ApiError, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { getNrRun, listNrCategories, updateNrCategory } from "@/lib/niche-research/new-releases-store";

export const runtime = "nodejs";

const NODE_RE = /^\d{1,20}$/;
const UUID_RE = /^[0-9a-f-]{36}$/i;

export async function GET(request: Request) {
  try {
    await authorizeNicheResearch(request, "read");
    const params = new URL(request.url).searchParams;
    const node = params.get("node");
    if (node) {
      if (!NODE_RE.test(node)) throw new ApiError("Mã danh mục không hợp lệ.", 400);
      const run = params.get("run");
      if (run && !UUID_RE.test(run)) throw new ApiError("Mã lượt không hợp lệ.", 400);
      return Response.json({ run: await getNrRun(node, run ?? undefined) });
    }
    return Response.json({ categories: await listNrCategories() });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được New Releases.", 500);
  }
}

export async function PATCH(request: Request) {
  try {
    await authorizeNicheResearch(request, "write");
    const body = (await readJsonBody(request, 10_000)) as { node?: unknown; scanNow?: unknown; active?: unknown };
    const node = typeof body.node === "string" && NODE_RE.test(body.node) ? body.node : null;
    if (!node) throw new ApiError("Thiếu mã danh mục.", 400);
    const ok = await updateNrCategory(node, {
      scanNow: body.scanNow === true,
      active: typeof body.active === "boolean" ? body.active : undefined,
    });
    if (!ok) throw new ApiError("Không tìm thấy danh mục.", 404);
    return Response.json({ ok: true });
  } catch (error) {
    return routeErrorResponse(error, "Không cập nhật được danh mục.", 500);
  }
}
