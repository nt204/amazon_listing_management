// Yêu cầu quét chọn FBM (31/12/2026): "fishing ornament" → "personalized fishing ornament". Đo trên kho 02–24/12: cụm thường
// ~20% ASIN POD là FBM, cụm personalized ~80%. Không search thêm "custom": title hàng cá nhân hoá thường có cả hai từ.

/** Thêm "personalized" ở đầu, trừ khi cụm đã có personalized / custom. */
export function fbmKeyword(keyword: string): string {
  const kw = keyword.toLowerCase().replace(/\s+/g, " ").trim();
  if (!kw || /\b(?:personali[sz]ed|custom(?:i[sz]ed)?)\b/.test(kw)) return kw;
  return `personalized ${kw}`;
}
