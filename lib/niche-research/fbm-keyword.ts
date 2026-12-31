// Yêu cầu quét chọn FBM (31/12/2026): "fishing ornament" → "personalized fishing ornament". Đo trên kho 02–24/12: cụm thường
// ~20% ASIN POD là FBM, cụm personalized ~80%. Không search thêm "custom": title hàng cá nhân hoá thường có cả hai từ.

import type { NicheResearchRow } from "./types";

const FBM_WORD = /\b(?:personali[sz]ed|custom(?:i[sz]ed)?)\b/i;

/**
 * Hàng cá nhân hoá (AI gắn nhãn, hoặc tên có personalized / custom) hoặc đã rõ là FBM. Search "personalized …" Amazon vẫn trả
 * ~70% hàng in sẵn (31/12/2026: 33 ngách, 1.802 / 6.426 ASIN đúng ngách là cá nhân hoá).
 */
export function isPersonalizedOrFbm(
  row: { hit: Pick<NicheResearchRow["hit"], "title">; metrics?: { title?: string | null } | null; classification?: { personalized?: boolean } | null },
  model: string,
): boolean {
  return model === "POD-FBM" || row.classification?.personalized === true || FBM_WORD.test(row.metrics?.title || row.hit.title);
}

/** Thêm "personalized" ở đầu, trừ khi cụm đã có personalized / custom. */
export function fbmKeyword(keyword: string): string {
  const kw = keyword.toLowerCase().replace(/\s+/g, " ").trim();
  if (!kw || FBM_WORD.test(kw)) return kw;
  return `personalized ${kw}`;
}
