// Xác thực cho API "Nghiên cứu ngách": như quyền Đào Keyword (sellersprite) + phải nằm trong danh sách Beta.
import "server-only";

import { ApiError, authorize } from "../api-guard";
import type { Permission } from "../auth";
import { canUseNicheResearch } from "./access";

export async function authorizeNicheResearch(request: Request, permission: Permission) {
  const actor = await authorize(request, permission, "sellersprite");
  if (!canUseNicheResearch(actor)) {
    throw new ApiError("Nghiên cứu ngách đang thử nghiệm (Beta), tài khoản của bạn chưa được mở.", 403);
  }
  return actor;
}
