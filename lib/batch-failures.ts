interface BatchItemLike { status: string; error_message?: string | null; stage_message?: string | null; sku?: string | null; card_name?: string | null }

/** Gom thẻ lỗi theo lý do, lý do nhiều thẻ nhất đứng trước: "10 thẻ: Thẻ chưa có ảnh tên mk0... (PBTT1223VT01C, …)". */
export function batchFailureReasons(items: readonly BatchItemLike[]): string[] {
  const byReason = new Map<string, string[]>();
  for (const item of items) {
    if (item.status !== "failed") continue;
    const reason = (item.error_message || item.stage_message || "Lỗi không rõ").trim();
    byReason.set(reason, [...(byReason.get(reason) ?? []), (item.sku || item.card_name || "?").replace(/\/+$/, "")]);
  }
  return [...byReason]
    .sort(([, left], [, right]) => right.length - left.length)
    .map(([reason, names]) => `${names.length} thẻ: ${reason} (${names.slice(0, 5).join(", ")}${names.length > 5 ? ", …" : ""})`);
}
