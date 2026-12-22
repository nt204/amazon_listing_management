import "server-only";

import { toAccountingStoreName } from "@/lib/accounting/lark-insight-tools";
import type { AccountingRunScope } from "@/lib/agents/accounting-reconciliation/tools";

const storeKey = (name: string) => toAccountingStoreName(name).trim().toUpperCase();

/**
 * Bot Lark chỉ được trả lời về store được tích "Hỏi đáp" (ppc_store_user_access.can_ask_lark), giống bot cũ.
 * Agent kế toán tự lọc theo quyền kế toán trên web (có thể rộng hơn) → giao thêm với danh sách Hỏi đáp,
 * và bật limitToScopeStores để câu "mọi store" cũng chỉ gom các store này (kể cả admin / kế toán xem toàn bộ).
 */
export function limitAccountingScope(scope: AccountingRunScope, larkStoreNames: string[]): AccountingRunScope {
  const allowed = new Set(larkStoreNames.map(storeKey));
  return { ...scope, stores: scope.stores.filter((store) => allowed.has(storeKey(store.name))), limitToScopeStores: true };
}
