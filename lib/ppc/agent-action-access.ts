import "server-only";

import { ApiError } from "@/lib/api-guard";
import { roleHasPermission, revalidateSessionActor } from "@/lib/auth";
import { assertActorPpcStoreActionAccess } from "@/lib/ppc/store-user-access";

export type PpcActionAccess = { ok: true; displayName: string } | { ok: false; message: string };

/**
 * Người này có được đổi bid / phủ định / lên camp của store không. Cùng luật với web: tài khoản còn hiệu lực,
 * có quyền sửa, có tính năng PPC và phụ trách store. Quyền "Hỏi đáp" chỉ để xem số, không đủ để thao tác.
 */
export async function checkPpcActionAccess(teamId: string, actorId: string, storeIdOrName: string): Promise<PpcActionAccess> {
  const actor = await revalidateSessionActor({ teamId, userId: actorId, displayName: "", role: "viewer", ruleProfile: "" });
  if (!actor) return { ok: false, message: "Tài khoản của bạn không còn hiệu lực trên NCE Hub." };
  if (!(await roleHasPermission(actor.role, "write")) || !(actor.allowedFeatures ?? []).includes("ppc")) {
    return { ok: false, message: "Tài khoản của bạn chưa có quyền thao tác PPC. Bạn vẫn hỏi số liệu được; cần thao tác thì nhờ admin cấp quyền PPC." };
  }
  try {
    await assertActorPpcStoreActionAccess(teamId, actorId, storeIdOrName);
  } catch (error) {
    if (error instanceof ApiError) return { ok: false, message: error.message };
    throw error;
  }
  return { ok: true, displayName: actor.displayName || actorId };
}
