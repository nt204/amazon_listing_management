// Store tách FBA / FBM trên AI R&D (bảng rnd_store_channels, view rnd_stores). Tính thuần, dùng được ở client.

/** "FASTPEACE-FBM" → "FASTPEACE": tên thật bên kế toán, quảng cáo và sheet phân ngách. */
export const baseStore = (name: string): string => name.replace(/-FB[AM]$/i, "");
/** Tên hiện trên màn hình: "FASTPEACE FBM". */
export const storeLabel = (name: string): string => name.replace(/-(FB[AM])$/i, " $1");
