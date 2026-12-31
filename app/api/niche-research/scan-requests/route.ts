// Yêu cầu quét ngách (lib/niche-research/scan-requests.ts).
// GET ?mine=1 → yêu cầu của tài khoản đang đăng nhập (30 ngày); thêm &others=1 → kèm yêu cầu của người khác (cờ mine
//     trên từng dòng); không có mine → hàng chờ của team. Kèm `unseen`. Thêm &known=<mã các phần đang giữ> → trả `parts`
//     thay cho `requests`, chỉ kèm dòng của phần đã đổi (request-parts.ts).
// POST { keywords: string[] } → thêm cụm từ (mỗi dòng / dấu phẩy một cụm) vào danh sách theo dõi rồi đưa vào hàng chờ
//      cùng một đợt (cụm trùng keyword đang có thì dùng keyword đó; keyword quét xong ≤ 3 ngày thì dùng luôn kết quả); POST { ids } → đưa ngách đã có vào hàng chờ; POST { seen: true } → đánh dấu đã xem kết quả.
// PATCH { id, keyword } → sửa cụm từ (chưa bắt đầu quét, chỉ người gửi); { id, move: up|down|first } → xếp lại hàng
//       riêng; { id, pin: true|false } → đưa lên đầu / bỏ ưu tiên ở hàng chờ chung.
// DELETE ?id= → huỷ yêu cầu đang chờ.
import { createHash } from "node:crypto";
import { compressedJson } from "@/lib/compressed-json";
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { ApiError, dataScope, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import {
  cancelAllWaitingScanRequests,
  cancelScanRequest,
  countUnseenScanRequests,
  createScanRequests,
  editScanRequest,
  getNicheLarkSetting,
  listLiveRunsWithoutRequest,
  listScanRequests,
  markScanRequestsSeen,
  moveScanRequest,
  pinOpenRequestsOfItems,
  pinScanRequest,
  previewRequestKeywords,
  resolveRequestKeywords,
  REUSE_FRESH_DAYS,
  ScanRequestError,
  setNicheLarkSetting,
} from "@/lib/niche-research/scan-requests";
import { dedupeBatchKeywords } from "@/lib/niche-research/request-dedupe";
import { changedParts } from "@/lib/niche-research/request-parts";
import { productHeadsCached } from "@/lib/niche-research/product-heads";
import { addWatchItems, listWatchItems } from "@/lib/niche-research/watch-store";
import { normalizeWatchKeyword } from "@/lib/niche-research/watch";

export const runtime = "nodejs";

const MAX_IDS = 500;
const MAX_KEYWORDS = 1000;
const UUID_RE = /^[0-9a-f-]{36}$/i;

export async function GET(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "read"));
    const params = new URL(request.url).searchParams;
    // Menu chỉ cần số "mới" — không tải cả danh sách
    if (params.get("summary") === "unseen") {
      return Response.json({ unseen: await countUnseenScanRequests(scope.teamId, scope.actorId) });
    }
    const mine = params.get("mine") === "1";
    const [list, unseen, lark, liveRuns] = await Promise.all([
      listScanRequests(scope.teamId, { actorId: scope.actorId, mine, others: params.get("others") === "1" }),
      countUnseenScanRequests(scope.teamId, scope.actorId),
      getNicheLarkSetting(scope.teamId, scope.actorId),
      listLiveRunsWithoutRequest(scope.teamId),
    ]);
    // Trang tự tải lại mỗi 5–30 giây, ~0,8 MB mỗi lần khi xem cả team → chỉ gửi phần đã đổi, rồi nén
    const known = params.get("known");
    if (known != null) {
      const hash = (text: string) => createHash("sha1").update(text).digest("hex").slice(0, 12);
      return compressedJson(request, { parts: changedParts(list.requests, known, Date.now(), hash), queue: list.queue, unseen, lark, liveRuns });
    }
    return compressedJson(request, { ...list, unseen, lark, liveRuns });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được hàng chờ quét.", 500);
  }
}

/** "a, b\nc" → ["a","b","c"] (chữ thường, bỏ trùng, giữ thứ tự nhập). */
function parseKeywords(raw: unknown): string[] {
  const parts = (Array.isArray(raw) ? raw : [raw]).flatMap((v) => (typeof v === "string" ? v.split(/[\n,;]/) : []));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of parts) {
    const keyword = normalizeWatchKeyword(part);
    if (keyword.length < 3 || keyword.length > 120 || seen.has(keyword)) continue;
    seen.add(keyword);
    out.push(keyword);
  }
  return out;
}

export async function POST(request: Request) {
  try {
    const actor = await authorizeNicheResearch(request, "write");
    const scope = dataScope(actor);
    const actorRef = { id: scope.actorId, name: actor.displayName || scope.actorId };
    const body = (await readJsonBody(request, 250_000)) as {
      ids?: unknown;
      keywords?: unknown;
      preview?: unknown;
      historyIds?: unknown;
      recrawlIds?: unknown;
      /** Đưa luôn lên đầu hàng chờ (chỉ khi gửi ids). */
      pin?: unknown;
      seen?: unknown;
      larkNotify?: unknown;
    };

    if (typeof body.larkNotify === "boolean") {
      await setNicheLarkSetting(scope.teamId, scope.actorId, body.larkNotify);
      return Response.json({ ok: true, larkNotify: body.larkNotify });
    }
    if (body.seen === true) {
      return Response.json({ seen: await markScanRequestsSeen(scope.teamId, scope.actorId) });
    }

    if (body.preview === true && body.keywords !== undefined) {
      const keywords = parseKeywords(body.keywords);
      if (keywords.length === 0) throw new ApiError("Nhập ít nhất một cụm từ (từ 3 ký tự).", 400);
      if (keywords.length > MAX_KEYWORDS) throw new ApiError(`Mỗi lần gửi tối đa ${MAX_KEYWORDS} cụm từ.`, 400);
      return Response.json(await previewRequestKeywords(scope.teamId, keywords));
    }

    let items: Array<{ id: string; keyword: string }>;
    let mergedInBatch: Array<{ keyword: string; into: string }> = [];
    if (body.keywords !== undefined) {
      const keywords = parseKeywords(body.keywords);
      if (keywords.length === 0) throw new ApiError("Nhập ít nhất một cụm từ (từ 3 ký tự).", 400);
      if (keywords.length > MAX_KEYWORDS) throw new ApiError(`Mỗi lần gửi tối đa ${MAX_KEYWORDS} cụm từ.`, 400);
      // Cụm trùng keyword đang có (chỉ khác gift/gifts, gift for, số ít/nhiều: "gift for sister" ~ "sister") → dùng keyword đó
      const existing = await resolveRequestKeywords(scope.teamId, keywords);
      // Cụm từ mới → gộp trùng ngay trong cùng 1 đợt gửi trước khi tạo ngách quét một lần
      const fresh = keywords.filter((k) => !existing.has(k));
      const batchRep = fresh.length ? dedupeBatchKeywords(fresh, await productHeadsCached()) : new Map<string, string>();
      const uniqueFresh = Array.from(new Set(batchRep.values()));
      if (uniqueFresh.length) {
        await addWatchItems({
          teamId: scope.teamId,
          actorId: actorRef.id,
          actorName: actorRef.name,
          frequency: "once",
          items: uniqueFresh.map((keyword) => ({ keyword })),
        });
      }
      const byKeyword = uniqueFresh.length ? new Map((await listWatchItems(scope.teamId)).map((i) => [i.keyword, i])) : new Map();
      const claimedByWatchId = new Map<string, string>();
      items = keywords.flatMap((keyword) => {
        const rep = batchRep.get(keyword) ?? keyword;
        const item = existing.get(keyword) ?? byKeyword.get(rep);
        if (!item) return [];
        const claimedBy = claimedByWatchId.get(item.id);
        // Hai cụm cùng một keyword trong một lần gửi → một yêu cầu
        if (claimedBy) {
          mergedInBatch.push({ keyword, into: claimedBy });
          return [];
        }
        claimedByWatchId.set(item.id, keyword);
        return [{ id: item.id, keyword }];
      });
    } else {
      const ids = Array.isArray(body.ids) ? body.ids.filter((v): v is string => typeof v === "string" && UUID_RE.test(v)) : [];
      if (ids.length === 0) throw new ApiError("Chưa chọn ngách nào.", 400);
      if (ids.length > MAX_IDS) throw new ApiError(`Mỗi lần tối đa ${MAX_IDS} ngách.`, 400);
      // Giữ thứ tự người dùng gửi (thêm trước quét trước); chỉ ngách của team
      const byId = new Map((await listWatchItems(scope.teamId)).map((i) => [i.id, i]));
      items = ids.flatMap((id) => {
        const item = byId.get(id);
        return item ? [{ id, keyword: item.keyword }] : [];
      });
    }
    const historyIds = new Set(
      Array.isArray(body.historyIds) ? body.historyIds.filter((v): v is string => typeof v === "string" && UUID_RE.test(v)) : [],
    );
    const recrawlIds = new Set(
      Array.isArray(body.recrawlIds) ? body.recrawlIds.filter((v): v is string => typeof v === "string" && UUID_RE.test(v)) : [],
    );
    const { created, reused, batchId, alreadyOpen } = await createScanRequests(scope.teamId, items, actorRef, {
      // Gõ cụm từ: keyword vừa quét xong trong 3 ngày thì dùng luôn kết quả (trừ khi người dùng chọn quét lại). Bấm "Quét lại" (ids) thì quét thật.
      reuseFreshDays: body.keywords !== undefined ? REUSE_FRESH_DAYS : undefined,
      forceReuseItemIds: historyIds.size ? historyIds : undefined,
      forceRecrawlItemIds: recrawlIds.size ? recrawlIds : undefined,
    });
    // Ngách đã có người khác yêu cầu thì đưa chính yêu cầu đó lên đầu
    if (body.pin === true && body.keywords === undefined) {
      await pinOpenRequestsOfItems(scope.teamId, items.map((i) => i.id));
    }
    return Response.json({
      created,
      reused,
      already: items.length - created - reused + mergedInBatch.length,
      batchId,
      mergedInBatch,
      alreadyOpen,
    });
  } catch (error) {
    return routeErrorResponse(error, "Không đưa được vào hàng chờ quét.", 500);
  }
}

export async function PATCH(request: Request) {
  try {
    const actor = await authorizeNicheResearch(request, "write");
    const scope = dataScope(actor);
    const body = (await readJsonBody(request, 10_000)) as { id?: unknown; keyword?: unknown; move?: unknown; pin?: unknown };
    const id = typeof body.id === "string" && UUID_RE.test(body.id) ? body.id : null;
    if (!id) throw new ApiError("Thiếu yêu cầu.", 400);
    try {
      if (typeof body.keyword === "string") {
        return Response.json(
          await editScanRequest(scope.teamId, { id: scope.actorId, name: actor.displayName || scope.actorId }, id, body.keyword),
        );
      }
      if (body.move === "up" || body.move === "down" || body.move === "first") {
        await moveScanRequest(scope.teamId, scope.actorId, id, body.move);
        return Response.json({ ok: true });
      }
      if (typeof body.pin === "boolean") {
        if (!(await pinScanRequest(scope.teamId, id, body.pin))) throw new ApiError("Yêu cầu không còn trong hàng chờ.", 409);
        return Response.json({ ok: true });
      }
    } catch (error) {
      if (error instanceof ScanRequestError) throw new ApiError(error.message, 409);
      throw error;
    }
    throw new ApiError("Không rõ thao tác.", 400);
  } catch (error) {
    return routeErrorResponse(error, "Không cập nhật được yêu cầu.", 500);
  }
}

export async function DELETE(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "write"));
    const params = new URL(request.url).searchParams;
    if (params.get("allWaiting") === "1") {
      const cancelled = await cancelAllWaitingScanRequests(scope.teamId, scope.actorId);
      return Response.json({ ok: true, cancelled });
    }
    const id = params.get("id") ?? "";
    if (!UUID_RE.test(id)) throw new ApiError("Thiếu yêu cầu cần huỷ.", 400);
    if (!(await cancelScanRequest(scope.teamId, id))) throw new ApiError("Yêu cầu không còn trong hàng chờ.", 409);
    return Response.json({ ok: true });
  } catch (error) {
    return routeErrorResponse(error, "Không huỷ được.", 500);
  }
}
