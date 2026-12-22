import { NextResponse } from "next/server";
import { generateListing } from "@/lib/ai";
import { listingErrorMessage } from "@/lib/listing-error";
import {
  claimIdempotency,
  completeIdempotency,
  getBrandProfile,
  getListing,
  releaseIdempotency,
  saveGeneratedListing,
} from "@/lib/db";
import { batchListingSchema } from "@/lib/schemas";
import { prepareListingImagesForAi } from "@/lib/image-processing";
import type { ListingInput, StoredListing } from "@/lib/types";
import { authorize, dataScope, enforceRateLimit, idempotencyKey, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import type { DataScope } from "@/lib/db";

export const runtime = "nodejs";
export const maxDuration = 300;

async function resolveBrandProfile(scope: DataScope, input: ListingInput) {
  if (!input.brand_profile_id) return input;
  const profile = await getBrandProfile(scope, input.brand_profile_id);
  if (!profile) throw new Error(`Brand profile not found for ${input.internal_name}.`);
  return { ...input, brand: profile.name, brand_guidelines: profile.guidelines };
}
export async function POST(request: Request) {
  const endpoint = "/api/listings/batch";
  let scope: DataScope | undefined;
  let requestKey = "";
  let claimed = false;
  try {
    const actor = await authorize(request, "write", "listing");
    scope = dataScope(actor);
    await enforceRateLimit(actor, "ai-batch", Number(process.env.AI_BATCH_RATE_LIMIT_PER_MINUTE || 3));
    requestKey = idempotencyKey(request);
    const idempotency = await claimIdempotency(scope, endpoint, requestKey);
    if (idempotency.state === "pending") {
      return NextResponse.json({ error: "Lô listing này đang được tạo, đợi một chút." }, { status: 409 });
    }
    if (idempotency.state === "complete") {
      const stored = Array.isArray(idempotency.response.results) ? idempotency.response.results : [];
      const results = await Promise.all(stored.map(async (item) => {
        const record = item as { index: number; listing_id?: string; error?: string };
        return record.listing_id
          ? { index: record.index, listing: await getListing(scope!, record.listing_id) }
          : { index: record.index, error: record.error || "Chưa tạo được listing. Bấm tạo lại." };
      }));
      return NextResponse.json({ results }, { status: 207, headers: { "Idempotent-Replayed": "true" } });
    }
    claimed = true;
    const activeScope = scope;
    const parsed = batchListingSchema.parse(await readJsonBody(request));
    const items = actor.ruleProfile
      ? parsed.items.map((item) => ({
          ...item,
          configuration: { ...item.configuration, rule_profile: actor.ruleProfile },
        }))
      : parsed.items;
    const results: Array<
      { index: number; listing: StoredListing | null; error?: never } | { index: number; error: string; listing?: never }
    > = new Array(items.length);
    let cursor = 0;

    const worker = async () => {
      while (cursor < items.length) {
        const index = cursor;
        cursor += 1;
        try {
          const input = await prepareListingImagesForAi(
            await resolveBrandProfile(activeScope, items[index]),
          );
          const generated = await generateListing(input, { signal: request.signal });
          results[index] = { index, listing: await saveGeneratedListing(activeScope, input, generated) };
        } catch (error) {
          results[index] = {
            index,
            error: listingErrorMessage(error),
          };
        }
      }
    };

    await Promise.all(Array.from({ length: Math.min(2, items.length) }, () => worker()));
    await completeIdempotency(activeScope, endpoint, requestKey, {
      results: results.map((item) => item.listing
        ? { index: item.index, listing_id: item.listing.id }
        : { index: item.index, error: item.error }),
    }, 207);
    return NextResponse.json({ results }, { status: 207 });
  } catch (error) {
    if (claimed && scope && requestKey) await releaseIdempotency(scope, endpoint, requestKey).catch(() => undefined);
    return routeErrorResponse(error, "Chưa tạo được lô listing. Thử lại, vẫn lỗi thì nhắn admin.");
  }
}
