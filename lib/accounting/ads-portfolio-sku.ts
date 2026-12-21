/**
 * SKU của 1 portfolio Ads = chữ cuối tên portfolio (vd "Linh Ornament Trumpet All FBM Test HOTT1007T01C").
 * Có portfolio bị đặt nhầm ASIN thay cho SKU ("… FBM Test B0HMCYZC7T"): chữ cuối là ASIN thì tra bảng mã
 * ASIN → SKU. ASIN ứng với nhiều SKU khác nhau trong bảng mã thì không đoán (giữ nguyên ASIN) để khỏi gán nhầm.
 */

// Tag SQL của postgres.js (client hoặc transaction): chỉ dùng để dựng fragment.
type SqlTag = (strings: TemplateStringsArray, ...values: any[]) => any;

export const ASIN_PATTERN = /^B0[A-Z0-9]{8}$/i;
const ASIN_REGEX_SQL = "^B0[A-Z0-9]{8}$";

/** Ký tự thuộc phần thân của một SKU token (không phải ranh giới phân tách). */
const SKU_WORD_CHAR_RE = /[a-z0-9_-]/i;

/**
 * Kiểm tra `text` có chứa `sku` như một token độc lập (không bị dính tiền tố/hậu tố chữ, số, `_`, `-`).
 * Ví dụ: `WBPL19052026GP` KHÔNG khớp `... WBPL19052026GPR1`, nhưng vẫn khớp `... WBPL19052026GP (TOS)`.
 * `text` và `sku` nên cùng case (thường đã lowercase/uppercase sẵn).
 */
export function containsExactSkuToken(text: string, sku: string): boolean {
  const needle = sku.trim();
  if (!needle) return false;
  let idx = text.indexOf(needle);
  while (idx !== -1) {
    const before = idx === 0 ? "" : text[idx - 1];
    const afterIdx = idx + needle.length;
    const after = afterIdx >= text.length ? "" : text[afterIdx];
    if ((!before || !SKU_WORD_CHAR_RE.test(before)) && (!after || !SKU_WORD_CHAR_RE.test(after))) {
      return true;
    }
    idx = text.indexOf(needle, idx + 1);
  }
  return false;
}

/**
 * Tìm SKU đã biết trong tên portfolio theo đúng ranh giới token; ưu tiên SKU dài nhất nếu nhiều SKU cùng khớp.
 */
export function detectSkuFromPortfolio(portfolio: string, skuMap: ReadonlyMap<string, unknown>): string {
  const upper = portfolio.toUpperCase();
  let best = "";
  for (const [knownSkuKey] of skuMap) {
    if (knownSkuKey.length > best.length && containsExactSkuToken(upper, knownSkuKey)) {
      best = knownSkuKey;
    }
  }
  return best;
}

/**
 * Điều kiện SQL khớp SKU theo đúng ranh giới token trong cột portfolio (tránh khớp nhầm tiền tố/hậu tố).
 */
export function portfolioContainsSkuSql(
  sql: SqlTag & { unsafe: (s: string) => any },
  column: string,
  sku: string,
) {
  const escaped = sku.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!escaped) return sql`FALSE`;
  const pattern = `(^|[^a-z0-9_-])${escaped}([^a-z0-9_-]|$)`;
  return sql`COALESCE(${sql.unsafe(column)}, '') ~* ${pattern}`;
}

/** Chữ cuối của portfolio, viết hoa. `column` là tên cột/biểu thức portfolio đã an toàn (không lấy từ input). */
export function portfolioTailSql(sql: SqlTag & { unsafe: (s: string) => any }, column = "portfolio") {
  return sql`UPPER(substring(COALESCE(${sql.unsafe(column)}, '') from '([^ ]*)$'))`;
}

/**
 * Subquery (store_id, asin_key, sku_key): ASIN chỉ ứng với đúng 1 SKU trong bảng mã của các store đã cho.
 * `master` = "fbm" (accounting_sku_master_fbm) hoặc "fba" (accounting_sku_master).
 */
export function asinSkuMapSql(sql: SqlTag & { unsafe: (s: string) => any }, master: "fba" | "fbm", storeIds: string[]) {
  const table = sql.unsafe(master === "fbm" ? "accounting_sku_master_fbm" : "accounting_sku_master");
  return sql`
    SELECT store_id, UPPER(TRIM(asin)) AS asin_key, MIN(UPPER(TRIM(sku))) AS sku_key
    FROM ${table}
    WHERE store_id = ANY(${storeIds}::uuid[])
      AND deleted_at IS NULL
      AND UPPER(TRIM(COALESCE(asin, ''))) ~ ${ASIN_REGEX_SQL}
      AND COALESCE(TRIM(sku), '') <> ''
    GROUP BY 1, 2
    HAVING COUNT(DISTINCT UPPER(TRIM(sku))) = 1
  `;
}

/** Map ASIN (viết hoa) → SKU (viết hoa) cho code JS lúc import; ASIN nhiều SKU bị bỏ. */
export function buildAsinSkuMap(rows: Array<{ sku: string | null; asin: string | null }>): Map<string, string> {
  const skusByAsin = new Map<string, Set<string>>();
  for (const r of rows) {
    const asin = String(r.asin ?? "").trim().toUpperCase();
    const sku = String(r.sku ?? "").trim().toUpperCase();
    if (!sku || !ASIN_PATTERN.test(asin)) continue;
    const set = skusByAsin.get(asin) ?? new Set<string>();
    set.add(sku);
    skusByAsin.set(asin, set);
  }
  const map = new Map<string, string>();
  for (const [asin, skus] of skusByAsin) if (skus.size === 1) map.set(asin, [...skus][0]);
  return map;
}

/** SKU lấy từ portfolio lúc import: chữ cuối là ASIN có trong bảng mã thì đổi sang SKU tương ứng. */
export function resolvePortfolioSku(sku: string, asinToSku: Map<string, string>): string {
  const key = sku.trim().toUpperCase();
  return ASIN_PATTERN.test(key) ? asinToSku.get(key) ?? sku : sku;
}

export interface PortfolioAdRow {
  period?: string;
  portfolio_key: string;
  tail_key: string;
  spend: number;
  sales?: number;
}

export interface MatchedSkuAdTotals {
  spend: number;
  sales: number;
}

/**
 * Khớp portfolio Ads → SKU theo ranh giới token chính xác:
 * `containsExactSkuToken(LOWER(portfolio), LOWER(sku)) OR tail_key = ANY(asin_keys)`
 * gom theo portfolio duy nhất và lọc bucket 2 ký tự đầu trong RAM (~15 ms thay vì Nested Loop 15 s trên SQL).
 */
export function matchPortfolioAds(
  masterRows: Array<{ sku: string; asin: string | null }>,
  portfolioRows: PortfolioAdRow[],
): Map<string, MatchedSkuAdTotals> {
  const uniqueSkus = new Set<string>();
  const skusByUpperTrim = new Map<string, string[]>();
  for (const r of masterRows) {
    if (!r.sku) continue;
    if (!uniqueSkus.has(r.sku)) {
      uniqueSkus.add(r.sku);
      const ut = r.sku.trim().toUpperCase();
      let arr = skusByUpperTrim.get(ut);
      if (!arr) skusByUpperTrim.set(ut, (arr = []));
      arr.push(r.sku);
    }
  }

  const asinToSkuUpper = buildAsinSkuMap(masterRows);
  const asinLowerToSkus = new Map<string, string[]>();
  for (const [asinUpper, skuUpper] of asinToSkuUpper) {
    const skus = skusByUpperTrim.get(skuUpper);
    if (skus?.length) asinLowerToSkus.set(asinUpper.toLowerCase(), skus);
  }

  type SkuEntry = { sku: string; lower: string };
  const shortSkus: SkuEntry[] = [];
  const byPrefix2 = new Map<string, SkuEntry[]>();
  for (const sku of uniqueSkus) {
    const lower = sku.trim().toLowerCase();
    if (!lower) continue;
    const entry = { sku, lower };
    if (lower.length < 2) {
      shortSkus.push(entry);
    } else {
      const p2 = lower.slice(0, 2);
      let bucket = byPrefix2.get(p2);
      if (!bucket) byPrefix2.set(p2, (bucket = []));
      bucket.push(entry);
    }
  }

  const matchedByPortfolio = new Map<string, string[]>();
  const out = new Map<string, MatchedSkuAdTotals>();
  const seenPrefixes = new Set<string>();

  for (const row of portfolioRows) {
    const pk = row.portfolio_key;
    let matched = matchedByPortfolio.get(pk);
    if (!matched) {
      const set = new Set<string>();
      const asinHits = asinLowerToSkus.get(row.tail_key);
      if (asinHits) for (const s of asinHits) set.add(s);

      for (const e of shortSkus) {
        if (containsExactSkuToken(pk, e.lower)) set.add(e.sku);
      }

      seenPrefixes.clear();
      for (let i = 0; i + 1 < pk.length; i++) {
        const p2 = pk.slice(i, i + 2);
        if (seenPrefixes.has(p2)) continue;
        seenPrefixes.add(p2);
        const bucket = byPrefix2.get(p2);
        if (!bucket) continue;
        for (const e of bucket) {
          if (containsExactSkuToken(pk, e.lower)) set.add(e.sku);
        }
      }

      matched = set.size ? Array.from(set) : [];
      matchedByPortfolio.set(pk, matched);
    }

    if (!matched.length) continue;
    const spend = Number(row.spend || 0);
    const sales = Number(row.sales || 0);
    for (const sku of matched) {
      const key = row.period ? `${row.period}\0${sku}` : sku;
      let cur = out.get(key);
      if (!cur) out.set(key, (cur = { spend: 0, sales: 0 }));
      cur.spend += spend;
      cur.sales += sales;
    }
  }

  return out;
}
