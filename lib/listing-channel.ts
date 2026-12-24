import type { ListingTemplateSummary, SalesChannel } from "@/lib/types";

const FBM_KEY_SUFFIX = "--fbm";

/**
 * Kênh mở sẵn: lần chọn tay gần nhất của tài khoản. Chưa chọn bao giờ thì theo team được phân bên Kế toán
 * (accounting_user_access.store_team: "FBA 1", "FBM"…); thuộc cả hai hoặc chưa phân → FBA.
 */
export function defaultListingChannel(teams: string[], lastChoice: SalesChannel | null): SalesChannel {
  if (lastChoice) return lastChoice;
  const fba = teams.some((team) => /^fba\b/i.test(team.trim()));
  const fbm = teams.some((team) => /^fbm$/i.test(team.trim()));
  if (fba !== fbm) return fbm ? "FBM" : "FBA";
  return "FBA";
}

/** Cùng một phôi có thể có hai template (FBA và FBM) → khoá phôi của bản FBM mang đuôi riêng để không ghi đè nhau. */
export function channelPhoiKey(phoiKey: string, channel: SalesChannel) {
  return channel === "FBM" ? `${phoiKey}${FBM_KEY_SUFFIX}` : phoiKey;
}

export function basePhoiKey(phoiKey: string) {
  return phoiKey.endsWith(FBM_KEY_SUFFIX) ? phoiKey.slice(0, -FBM_KEY_SUFFIX.length) : phoiKey;
}

/**
 * Template nạp trước khi có switch chưa ghi kênh → hiện ở cả hai bên để không ai mất template đang dùng,
 * cho tới khi shop đó có bản riêng của kênh cho cùng phôi.
 */
export function templatesForChannel<T extends Pick<ListingTemplateSummary, "metadata" | "shop_id" | "phoi_key">>(
  templates: readonly T[],
  channel: SalesChannel,
): T[] {
  const slot = (template: T) => `${template.shop_id}::${basePhoiKey(template.phoi_key)}`;
  const own = templates.filter((template) => template.metadata?.sales_channel === channel);
  const covered = new Set(own.map(slot));
  return templates.filter((template) =>
    template.metadata?.sales_channel ? template.metadata.sales_channel === channel : !covered.has(slot(template)),
  );
}
