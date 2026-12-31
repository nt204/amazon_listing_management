// Danh sách theo dõi của "Nghiên cứu ngách": chọn ngách + phôi hoặc keyword tự do để worker chạy lại định kỳ.
// GET ?taxonomy=1 → từ điển ngách; GET → danh sách theo dõi.
// POST { items, keywords, frequency } → thêm; POST { runNow: id } → chạy ngay một keyword;
// POST { retryFailed: true } → đưa mọi ngách lỗi lên đầu hàng đợi máy quét.
// POST { bulk: { ids, action, frequency? } } → nhiều ngách cùng lúc: pause | resume | retry | frequency | remove.
// PATCH { id, active?, frequency? }; DELETE ?id= → bỏ theo dõi (không còn ai theo dõi thì xoá).
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { after } from "next/server";
import { ApiError, dataScope, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { NicheRunBusyError, startNicheRun } from "@/lib/niche-research/store";
import { createScanRequests } from "@/lib/niche-research/scan-requests";
import { type WatchFrequency } from "@/lib/niche-research/watch";
import { getScannerSettings, runOptionsFromSettings } from "@/lib/niche-research/scanner-settings";
import { listDictionaryProductTypes } from "@/lib/niche-research/dictionary";
import {
  addWatchItems,
  bulkUpdateWatchItems,
  seedWatchFromTaxonomy,
  getWatchItem,
  listTaxonomy,
  listWatchItems,
  unfollowWatchItem,
  retryFailedWatchItems,
  updateWatchItem,
  type WatchInput,
} from "@/lib/niche-research/watch-store";

export const runtime = "nodejs";
export const maxDuration = 3600;

const MAX_ITEMS_PER_REQUEST = 200;
const MAX_BULK_IDS = 50_000;
const BULK_ACTIONS = ["pause", "resume", "retry", "frequency", "remove"] as const;
type BulkAction = (typeof BULK_ACTIONS)[number];

function parseFrequency(value: unknown): WatchFrequency | undefined {
  return value === "once" || value === "daily" || value === "weekly" ? value : undefined;
}

const text = (value: unknown, max: number) => {
  const v = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  return v && v.length <= max ? v : null;
};

export async function GET(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "read"));
    // Phôi gợi ý cho ô "Phôi": phôi của Accounting + phôi tự thêm ở trang Từ điển
    if (new URL(request.url).searchParams.get("productTypes") === "1") {
      return Response.json({ productTypes: await listDictionaryProductTypes() });
    }
    if (new URL(request.url).searchParams.get("taxonomy") === "1") {
      return Response.json({ taxonomy: await listTaxonomy() });
    }
    return Response.json({ items: await listWatchItems(scope.teamId), me: scope.actorId });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được danh sách theo dõi.", 500);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await authorizeNicheResearch(request, "write");
    const scope = dataScope(actor);
    const body = (await readJsonBody(request, 2_500_000)) as {
      runNow?: string;
      retryFailed?: boolean;
      bulk?: { ids?: unknown; action?: unknown; frequency?: unknown };
      seedTaxonomy?: { productType?: unknown; groups?: unknown; excludeGroups?: unknown; fbm?: unknown };
      items?: Array<{ niche?: unknown; group?: unknown; productType?: unknown; fbm?: unknown }>;
      keywords?: unknown[];
      frequency?: unknown;
    };

    // Nạp cả từ điển (hoặc vài nhóm) × phôi: vd mọi ngách × "ornament", bỏ U.S. CITIES
    if (body.seedTaxonomy) {
      const productType = text(body.seedTaxonomy.productType, 40);
      if (!productType) throw new ApiError("Thiếu phôi để ghép với ngách.", 400);
      const list = (value: unknown) =>
        Array.isArray(value) ? value.map((v) => text(v, 80)).filter((v): v is string => Boolean(v)) : [];
      const actorName = actor.displayName || scope.actorId;
      const { added, unscanned } = await seedWatchFromTaxonomy({
        teamId: scope.teamId,
        actorId: scope.actorId,
        actorName,
        productType,
        frequency: parseFrequency(body.frequency) ?? "once",
        groups: list(body.seedTaxonomy.groups),
        excludeGroups: list(body.seedTaxonomy.excludeGroups),
        fbm: body.seedTaxonomy.fbm === true,
      });
      // Ai bấm quét cũng phải có yêu cầu mang tên mình (Ngách của tôi, hàng chờ), không chỉ nạp vào danh sách theo dõi
      const { created } = await createScanRequests(scope.teamId, unscanned, { id: scope.actorId, name: actorName });
      return Response.json({ added, requested: created });
    }

    if (body.bulk) {
      const action = body.bulk.action as BulkAction;
      if (!BULK_ACTIONS.includes(action)) throw new ApiError("Thao tác không hợp lệ.", 400);
      const ids = Array.isArray(body.bulk.ids)
        ? body.bulk.ids.filter((id): id is string => typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id))
        : [];
      if (ids.length === 0) throw new ApiError("Chưa chọn ngách nào.", 400);
      if (ids.length > MAX_BULK_IDS) throw new ApiError(`Mỗi lần tối đa ${MAX_BULK_IDS} ngách.`, 400);
      if (action === "remove") {
        for (const id of ids) await unfollowWatchItem(scope.teamId, id, scope.actorId);
        return Response.json({ changed: ids.length });
      }
      const frequency = parseFrequency(body.bulk.frequency);
      if (action === "frequency" && !frequency) throw new ApiError("Thiếu tần suất.", 400);
      const changed = await bulkUpdateWatchItems(scope.teamId, ids, action, frequency);
      // Người dùng bấm quét lại = yêu cầu người dùng: vào hàng chờ mang tên họ, xen kẽ với người khác
      if (action === "retry") {
        const picked = new Set(ids);
        const items = (await listWatchItems(scope.teamId)).filter((i) => i.active && picked.has(i.id));
        await createScanRequests(scope.teamId, items, { id: scope.actorId, name: actor.displayName || scope.actorId });
      }
      return Response.json({ changed });
    }

    // Đưa mọi ngách lỗi lên đầu hàng đợi của máy quét
    if (body.retryFailed) {
      const failed = await retryFailedWatchItems(scope.teamId);
      await createScanRequests(scope.teamId, failed, { id: scope.actorId, name: actor.displayName || scope.actorId });
      return Response.json({ retried: failed.length });
    }

    if (body.runNow) {
      const item = await getWatchItem(scope.teamId, String(body.runNow));
      if (!item) throw new ApiError("Không tìm thấy keyword theo dõi.", 404);
      const { runId, execute } = await startNicheRun({
        teamId: scope.teamId,
        actorId: scope.actorId,
        seedKeyword: item.keyword,
        options: { ...runOptionsFromSettings(await getScannerSettings()), productType: item.productType ?? undefined },
        watchItemId: item.id,
      });
      after(execute);
      return Response.json({ runId });
    }

    const inputs: WatchInput[] = [];
    for (const raw of body.items ?? []) {
      const niche = text(raw?.niche, 80);
      const productType = text(raw?.productType, 40);
      if (niche && productType) inputs.push({ niche, nicheGroup: text(raw?.group, 80), productType, fbm: raw?.fbm === true });
    }
    for (const raw of body.keywords ?? []) {
      for (const part of typeof raw === "string" ? raw.split(/[\n,]/) : []) {
        const keyword = text(part, 120);
        if (keyword && keyword.length >= 3) inputs.push({ keyword });
      }
    }
    if (inputs.length === 0) throw new ApiError("Chọn ít nhất một ngách + phôi, hoặc nhập keyword.", 400);
    if (inputs.length > MAX_ITEMS_PER_REQUEST) {
      throw new ApiError(`Mỗi lần thêm tối đa ${MAX_ITEMS_PER_REQUEST} keyword.`, 400);
    }
    const added = await addWatchItems({
      teamId: scope.teamId,
      actorId: scope.actorId,
      actorName: actor.displayName || scope.actorId,
      frequency: parseFrequency(body.frequency) ?? "once",
      items: inputs,
    });
    return Response.json({ added });
  } catch (error) {
    if (error instanceof NicheRunBusyError) return Response.json({ error: error.message }, { status: 409 });
    return routeErrorResponse(error, "Không thêm được vào danh sách theo dõi.", 500);
  }
}

export async function PATCH(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "write"));
    const body = (await readJsonBody(request, 10_000)) as { id?: string; active?: unknown; frequency?: unknown };
    if (!body.id) throw new ApiError("Thiếu id.", 400);
    await updateWatchItem(scope.teamId, String(body.id), {
      active: typeof body.active === "boolean" ? body.active : undefined,
      frequency: parseFrequency(body.frequency),
    });
    return Response.json({ ok: true });
  } catch (error) {
    return routeErrorResponse(error, "Không cập nhật được keyword theo dõi.", 500);
  }
}

export async function DELETE(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "write"));
    const id = new URL(request.url).searchParams.get("id");
    if (!id) throw new ApiError("Thiếu id.", 400);
    await unfollowWatchItem(scope.teamId, id, scope.actorId);
    return Response.json({ ok: true });
  } catch (error) {
    return routeErrorResponse(error, "Không bỏ theo dõi được.", 500);
  }
}
