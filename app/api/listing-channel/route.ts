import { authorize, routeErrorResponse } from "@/lib/api-guard";
import { getDatabaseClient } from "@/lib/db";
import { defaultListingChannel } from "@/lib/listing-channel";
import { getUiPreferences } from "@/lib/ui-preferences";

export const runtime = "nodejs";

/** Kênh FBA / FBM mở sẵn và các lựa chọn đã lưu của tài khoản ở màn Listing. Lần chọn tay lưu qua PUT /api/settings/ui-preferences. */
export async function GET(request: Request) {
  try {
    const actor = await authorize(request, "read", "listing");
    const sql = await getDatabaseClient();
    const [grants, preferences] = await Promise.all([
      sql<{ store_team: string }[]>`
        SELECT store_team FROM accounting_user_access
        WHERE team_id = ${actor.teamId} AND actor_id = ${actor.userId}
      `,
      getUiPreferences(actor),
    ]);
    return Response.json({
      channel: defaultListingChannel(grants.map((grant) => grant.store_team), preferences.listingChannel),
      options: preferences.listingOptions,
    });
  } catch (error) {
    return routeErrorResponse(error, "Không thể tải kênh FBA/FBM.", 500);
  }
}
