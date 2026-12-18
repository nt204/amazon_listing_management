import { ApiError, authorize, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { getAccountingAccess } from "@/lib/accounting/access";
import {
  listRndRankKpis,
  listRndRanks,
  RND_RANKS,
  saveRndRankKpis,
  setRndRank,
  type RndRank,
  type RndRankKpi,
} from "@/lib/accounting/rnd-ranks-db";

async function assertCanEditRnd(actor: Awaited<ReturnType<typeof authorize>>) {
  const access = await getAccountingAccess(actor);
  const canEditAnyFba = access.full || [...access.stores.values()].some((s) => s.editChannels.includes("FBA"));
  if (!canEditAnyFba) {
    throw new ApiError("Bạn không có quyền chỉnh sửa Rank R&D.", 403);
  }
}

export async function GET(request: Request) {
  try {
    await authorize(request, "read", "accounting");
    const [ranks, kpis] = await Promise.all([listRndRanks(), listRndRankKpis()]);
    return Response.json({ ranks, kpis });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được Rank R&D.", 500);
  }
}

export async function PUT(request: Request) {
  try {
    const actor = await authorize(request, "write", "accounting");
    await assertCanEditRnd(actor);

    const body = (await readJsonBody(request, 2_000)) as {
      person_key?: string;
      display_name?: string;
      rank?: string | null;
    };

    const personKey = body?.person_key?.trim() || "";
    if (!personKey || personKey === "(trống)" || personKey.length > 120) {
      return Response.json({ error: "person_key không hợp lệ." }, { status: 400 });
    }

    const rawRank = body?.rank?.trim() || "";
    const rank: RndRank | null = rawRank ? (RND_RANKS.includes(rawRank as RndRank) ? (rawRank as RndRank) : null) : null;
    if (rawRank && !rank) {
      return Response.json({ error: "Rank phải là Intern, Fresher, Junior hoặc Senior." }, { status: 400 });
    }

    const displayName = (body?.display_name ?? "").trim().slice(0, 120);
    await setRndRank(personKey, displayName, rank, actor.displayName || actor.userId);
    return Response.json({ success: true, person_key: personKey, rank });
  } catch (error) {
    return routeErrorResponse(error, "Không lưu được Rank R&D.", 500);
  }
}

function parseOptionalNumber(v: unknown, { min, max, integer }: { min: number; max?: number; integer?: boolean }): number | null {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n) || n < min || (max != null && n > max)) {
    throw new ApiError("Giá trị KPI không hợp lệ.", 400);
  }
  if (integer && !Number.isInteger(n)) {
    throw new ApiError("Số SKU test/tháng phải là số nguyên ≥ 0.", 400);
  }
  return n;
}

export async function PATCH(request: Request) {
  try {
    const actor = await authorize(request, "write", "accounting");
    await assertCanEditRnd(actor);

    const body = (await readJsonBody(request, 5_000)) as {
      kpis?: Array<{
        rank?: string;
        sku_test_per_month?: number | string | null;
        win_rate_pct?: number | string | null;
        min_roi_pct?: number | string | null;
        net_ref_usd?: number | string | null;
      }>;
    };

    if (!Array.isArray(body?.kpis) || body.kpis.length === 0) {
      return Response.json({ error: "Thiếu danh sách KPI theo Rank." }, { status: 400 });
    }

    const normalized: RndRankKpi[] = [];
    for (const item of body.kpis) {
      const r = item?.rank?.trim() as RndRank;
      if (!RND_RANKS.includes(r)) {
        return Response.json({ error: `Rank không hợp lệ: ${String(item?.rank)}` }, { status: 400 });
      }
      normalized.push({
        rank: r,
        sku_test_per_month: parseOptionalNumber(item.sku_test_per_month, { min: 0, max: 100_000, integer: true }),
        win_rate_pct: parseOptionalNumber(item.win_rate_pct, { min: 0, max: 100 }),
        min_roi_pct: parseOptionalNumber(item.min_roi_pct, { min: 0, max: 10_000 }),
        net_ref_usd: parseOptionalNumber(item.net_ref_usd, { min: 0, max: 100_000_000 }),
      });
    }

    const kpis = await saveRndRankKpis(normalized, actor.displayName || actor.userId);
    return Response.json({ success: true, kpis });
  } catch (error) {
    return routeErrorResponse(error, "Không lưu được KPI theo Rank.", 500);
  }
}
