// Chạy "tìm cặp trống phôi × design" (logic ở gap-scout.ts): tải ASIN thị trường → tầng 1 ghép → tầng 2 tra H10
// (Magnet search volume, Xray sales riêng + đà 14 ngày, mùa vụ từ keyword_volume_monthly) → tầng 3 chấm → tầng 4 AI
// xem ảnh, loại cặp không làm được và viết Phôi / Art / Rủi ro. Số liệu trong câu "Vì sao" do code dựng, AI không viết số.
import "server-only";

import { createModelClient, resolveModelConfig } from "../agent-core/model-gateway";
import { getDatabaseClient } from "../db";
import { getXraySales } from "../helium10-xray-cache";
import { estimateAvailableDays } from "../niche-research/asin-age";
import { parseBoughtPastMonth } from "../niche-research/types";
import { amazonThumbnail } from "../niche-research/classify-vision";
import { normalizeVolumeKeyword } from "../niche-research/market-history";
import { runWithConcurrency } from "../run-with-concurrency";
import { artSources, buildVariants, parseInventory, phraseLikePattern, variantSummary, type ArtSource, type ArtVariant } from "./gap-art";
import { PRESET_VI, resolveScoutConfig, type DeepPartial, type ScoutConfig, type ScoutPreset } from "./gap-config";
import {
  findIdeas,
  GAP_KIND_VI,
  gapKeywords,
  nicheKey,
  pickComboKeyword,
  pickForVerify,
  storedEvidence,
  scoutSales,
  scoreCandidate,
  seasonalityOf,
  type Evidence,
  type GapCandidate,
  type KeywordEvidence,
  type ScoredGap,
  type ScoutAsin,
  type Seasonality,
} from "./gap-scout";

type Sql = Awaited<ReturnType<typeof getDatabaseClient>>;

export interface ScoutRunOptions {
  /** Bộ ngưỡng dựng sẵn (lib/rnd/gap-config.ts), mặc định Cân bằng; config ghi đè từng ngưỡng. */
  preset?: ScoutPreset;
  config?: DeepPartial<ScoutConfig>;
  useH10: boolean;
  useAi: boolean;
  log?: (line: string) => void;
  /** Chạy so sánh nhiều bộ ngưỡng trên CÙNG dữ liệu: ASIN đã tải sẵn + cache bài AI theo cặp. */
  asins?: ScoutAsin[];
  aiCache?: Map<string, AiIdea | null>;
}

export const DEFAULT_SCOUT_OPTIONS: ScoutRunOptions = { useH10: true, useAi: true };

export interface AiIdea {
  feasible: boolean;
  rejectReason: string | null;
  phoi: string;
  /** Lượt trước 16/12/2026: mô tả art. Từ 16/12 = change (để tìm kiếm / ảnh AI dùng chung). */
  art: string;
  risk: string;
  /** Khung thẻ Trello (SOP Phụ lục 4): điểm chung mẫu đang bán phải giữ / góc khác biệt / điều phải tránh. */
  keep?: string;
  change?: string;
  avoid?: string;
  /** Một dòng ≤ 12 chữ tóm art mới — hiện ở danh sách thay cho cả câu Giữ / Đổi (từ 16/12/2026). */
  headline?: string;
  /**
   * Từ 16/12/2026 (lượt sau): 3 biến thể art ghép từ mẫu đang bán, mỗi phần dẫn mẫu nguồn. Mảng rỗng = không đủ mẫu
   * để ghép art có căn cứ. Lượt cũ không có → dùng keep / change.
   */
  variants?: ArtVariant[];
  /** Mẫu nguồn đã gửi AI (để hiện ảnh + số bán cạnh từng phần). */
  sources?: ArtSource[];
}

export interface ScoutResult {
  generatedAt: string;
  preset: ScoutPreset;
  config: ScoutConfig;
  asinCount: number;
  candidates: number;
  verified: number;
  ideas: Array<ScoredGap & { ai: AiIdea | null }>;
  rejected: Array<ScoredGap & { ai: AiIdea | null }>;
}

interface AsinRow {
  asin: string;
  parent_asin: string | null;
  title: string | null;
  image: string | null;
  niche: string | null;
  product_type: string | null;
  material: string | null;
  form: string | null;
  design_type: string | null;
  sales: string | null;
  sales_source: string | null;
  sales_level: string | null;
  variations: string | null;
  bought_text: string | null;
  reviews: string | null;
  price: string | null;
  available_days: string | null;
  at: Date;
}

const num = (v: string | null) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

/** ASIN POD đúng chủ đề có sales, lượt mới nhất của mỗi ASIN (quét ngách + New Release). Chỉ đọc các trường cần. */
export async function loadScoutAsins(sql: Sql, days: number): Promise<ScoutAsin[]> {
  const fields = `
    i.asin,
    i.data->'metrics'->>'parentAsin' AS parent_asin,
    COALESCE(i.data->'metrics'->>'title', i.data->'hit'->>'title') AS title,
    COALESCE(NULLIF(i.data->'hit'->>'image', ''), i.data->'metrics'->>'image') AS image,
    i.data->'classification'->>'niche' AS niche,
    i.data->'classification'->>'productType' AS product_type,
    i.data->'classification'->>'material' AS material,
    i.data->'classification'->>'form' AS form,
    i.data->'classification'->>'designType' AS design_type,
    i.data->'metrics'->>'monthlySales' AS sales,
    i.data->'metrics'->>'salesSource' AS sales_source,
    i.data->'metrics'->>'salesLevel' AS sales_level,
    i.data->'metrics'->>'variations' AS variations,
    i.data->'hit'->>'boughtText' AS bought_text,
    i.data->'metrics'->>'reviews' AS reviews,
    i.data->'metrics'->>'price' AS price,
    i.data->'metrics'->>'availableDays' AS available_days,
    x.at`;
  const where = `
    r.status = 'completed' AND r.finished_at > NOW() - make_interval(days => $1::int)
    AND i.data->'classification'->>'production' = 'pod'
    AND COALESCE((i.data->>'offTopic')::boolean, false) = false
    AND (COALESCE((i.data->'metrics'->>'monthlySales')::numeric, 0) > 0 OR COALESCE(i.data->'hit'->>'boughtText', '') <> '')`;
  const query = (items: string, runs: string) =>
    sql.unsafe<AsinRow[]>(
      `SELECT ${fields}
       FROM (
         SELECT DISTINCT ON (i.asin) i.run_id, i.asin, r.finished_at AS at
         FROM ${items} i JOIN ${runs} r ON r.id = i.run_id
         WHERE ${where}
         ORDER BY i.asin, r.finished_at DESC
       ) x
       JOIN ${items} i ON i.run_id = x.run_id AND i.asin = x.asin`,
      [days],
    );
  const niche = await query("niche_research_items", "niche_research_runs");
  const nr = await query("nr_items", "nr_runs");
  const latest = new Map<string, AsinRow>();
  for (const row of [...niche, ...nr]) {
    const prev = latest.get(row.asin);
    if (!prev || row.at > prev.at) latest.set(row.asin, row);
  }
  // Số con Xray đã tra (hàng chờ số con của máy quét) — thay số cả nhóm SellerSprite
  const asinList = Array.from(latest.keys());
  const childRows = asinList.length
    ? await sql<{ asin: string; child_sales: number; checked_at: Date }[]>`
        SELECT asin, child_sales, checked_at FROM niche_asin_child_sales
        WHERE status = 'done' AND child_sales IS NOT NULL AND asin = ANY(${asinList})
          AND checked_at > NOW() - make_interval(days => ${Math.max(days, 30)}::int)
      `
    : [];
  const child = new Map(childRows.map((r) => [r.asin, Number(r.child_sales)]));
  const childAt = new Map(childRows.map((r) => [r.asin, r.checked_at.getTime()]));
  const out: ScoutAsin[] = [];
  for (const r of latest.values()) {
    const resolved = scoutSales({
      monthlySales: num(r.sales),
      salesSource: r.sales_source,
      salesLevel: r.sales_level,
      variations: num(r.variations),
      boughtText: r.bought_text,
      childSales: child.get(r.asin) ?? null,
    });
    if (!resolved || resolved.sales <= 0) continue;
    out.push({
      asin: r.asin,
      parentAsin: r.parent_asin,
      title: r.title ?? "",
      image: r.image ?? "",
      niche: nicheKey(r.niche ?? ""),
      nicheLabel: (r.niche ?? "").trim().toLowerCase(),
      productType: (r.product_type ?? "").trim().toLowerCase(),
      material: r.material ?? "unknown",
      form: r.form ?? "unknown",
      designType: r.design_type ?? "unknown",
      sales: resolved.sales,
      // Số ước thô (nhóm ÷ biến thể) vẫn bỏ trùng theo nhóm; các nguồn khác là số riêng ASIN
      childLevel: resolved.basis !== "rough",
      salesBasis: resolved.basis,
      reviews: num(r.reviews),
      price: num(r.price),
      ageDays: num(r.available_days) ?? estimateAvailableDays(r.asin, r.at.getTime()),
      boughtFloor: parseBoughtPastMonth(r.bought_text ?? ""),
      seenAt: r.at.getTime(),
      xrayAt: resolved.basis === "xray" ? (childAt.get(r.asin) ?? r.at.getTime()) : null,
    });
  }
  return out;
}

// ---------- Tầng 2: H10 ----------

/** Magnet (H10) cho một keyword gốc, có cache trong lượt; kết quả lưu vào kho keyword chung. */
async function magnetKeywords(sql: Sql, seed: string, magnetCache: Map<string, KeywordEvidence[]>, log: (line: string) => void) {
  let found = magnetCache.get(seed);
  if (found) return found;
  found = [];
  try {
    const { mineHelium10Keywords } = await import("../helium10-playwright");
    const res = await mineHelium10Keywords({ account: "xray", keyword: seed, marketplace: "US", limit: 200, directApiOnly: true });
    found = res.keywords.map((k) => ({
      keyword: normalizeVolumeKeyword(k.keyword),
      searchVolume: k.search_volume,
      competingProducts: k.competing_products,
      source: "helium10_magnet",
    }));
    // Lưu vào kho chung (lần sau đọc lại, có cả lịch sử theo tháng)
    const { upsertVolumes } = await import("../ppc/search-volume");
    await upsertVolumes(sql, "US", "helium10_magnet", res.keywords).catch(() => undefined);
    log(`  Magnet "${seed}": ${found.length} keyword`);
  } catch (error) {
    log(`  Magnet "${seed}" lỗi: ${error instanceof Error ? error.message : String(error)}`);
  }
  magnetCache.set(seed, found);
  return found;
}

/** Mỗi lượt chạy tối đa từng này lượt Magnet cho cụm tìm kiếm của art (kho keyword đủ thì không tốn lượt). */
const PHRASE_MAGNET_BUDGET = 30;

/**
 * Lượt tìm của cụm chữ trong art (nguồn 3): keyword lớn nhất chứa đủ các chữ của cụm — kho keyword (≤ 90 ngày)
 * trước, thiếu thì Magnet đúng cụm đó (còn lượt). null = chưa có số.
 */
async function phraseEvidence(
  sql: Sql,
  phrase: string,
  useH10: boolean,
  magnetCache: Map<string, KeywordEvidence[]>,
  budget: { left: number },
  log: (line: string) => void,
): Promise<{ keyword: string; volume: number } | null> {
  const like = phraseLikePattern(phrase);
  if (!like) return null;
  const [row] = await sql<{ keyword_norm: string; search_volume: number }[]>`
    SELECT keyword_norm, search_volume FROM keyword_search_volumes
    WHERE marketplace = 'US' AND search_volume > 0 AND fetched_at > NOW() - INTERVAL '90 days'
      AND replace(keyword_norm, '''', '') LIKE ${like}
    ORDER BY search_volume DESC LIMIT 1
  `;
  if (row) return { keyword: row.keyword_norm, volume: Number(row.search_volume) };
  const seed = normalizeVolumeKeyword(phrase);
  if (!useH10 || (!magnetCache.has(seed) && budget.left <= 0)) return null;
  if (!magnetCache.has(seed)) budget.left -= 1;
  const re = new RegExp(`^${like.replace(/%/g, ".*")}$`);
  const best = (await magnetKeywords(sql, seed, magnetCache, log))
    .filter((k) => (k.searchVolume ?? 0) > 0 && re.test(k.keyword.replace(/'/g, "")))
    .sort((a, b) => (b.searchVolume ?? 0) - (a.searchVolume ?? 0))[0];
  return best ? { keyword: best.keyword, volume: best.searchVolume ?? 0 } : null;
}

/** Search volume keyword: kho keyword_search_volumes (≤ 30 ngày) trước, thiếu thì Magnet (1 lượt / keyword ngách). */
async function keywordEvidence(
  sql: Sql,
  keywords: string[],
  useH10: boolean,
  magnetCache: Map<string, KeywordEvidence[]>,
  log: (line: string) => void,
  /** Chỉ để gom keyword liên quan (tìm keyword cặp ghép): mọi keyword chứa cả hai chuỗi này. */
  related: { niche: string; productType: string },
): Promise<{ exact: Map<string, KeywordEvidence>; related: KeywordEvidence[] }> {
  const norms = keywords.map(normalizeVolumeKeyword);
  const out = new Map<string, KeywordEvidence>();
  type Row = { keyword_norm: string; search_volume: number | null; competing_products: number | null; source: string };
  const toEvidence = (r: Row): KeywordEvidence => ({ keyword: r.keyword_norm, searchVolume: r.search_volume, competingProducts: r.competing_products, source: r.source });
  const rows = await sql<Row[]>`
    SELECT keyword_norm, search_volume, competing_products, source FROM keyword_search_volumes
    WHERE marketplace = 'US' AND keyword_norm IN ${sql(norms)} AND search_volume > 0
      AND fetched_at > NOW() - INTERVAL '30 days'
  `;
  for (const r of rows) out.set(r.keyword_norm, toEvidence(r));
  const relatedRows = await sql<Row[]>`
    SELECT keyword_norm, search_volume, competing_products, source FROM keyword_search_volumes
    WHERE marketplace = 'US' AND search_volume > 0 AND fetched_at > NOW() - INTERVAL '90 days'
      AND keyword_norm LIKE ${`%${normalizeVolumeKeyword(related.niche)}%`} AND keyword_norm LIKE ${`%${related.productType}%`}
    LIMIT 500
  `;
  const relatedList = relatedRows.map(toEvidence);
  const seed = norms[0];
  if (!useH10 || out.has(seed)) return { exact: out, related: relatedList };
  const found = await magnetKeywords(sql, seed, magnetCache, log);
  for (const k of found) if (norms.includes(k.keyword) && !out.has(k.keyword)) out.set(k.keyword, k);
  return { exact: out, related: [...relatedList, ...found] };
}

const toSeries = (rows: Array<{ month: Date; volume: number }>) =>
  rows.map((r) => ({ month: r.month.toISOString().slice(0, 7), volume: Number(r.volume) }));

/**
 * Mùa chung của một loại sản phẩm: tổng lượt tìm theo tháng của các keyword chứa tên loại đó.
 * Chỉ tính tháng đủ dữ liệu (≥ 90% số keyword của tháng nhiều nhất, tổng > 0) và chỉ cộng keyword có số ở MỌI
 * tháng đó — tránh tháng thiếu keyword trông như mùa thấp. Tối đa 12 tháng gần nhất.
 */
export async function baselineSeries(
  sql: Sql,
  productType: string,
  /** Có thì chỉ cộng keyword chứa cả cụm này (keyword của ngách), không phải mọi keyword của loại sản phẩm. */
  nichePhrase?: string,
): Promise<Array<{ month: string; volume: number }>> {
  const nicheLike = nichePhrase ? `%${nichePhrase}%` : "%";
  const rows = await sql<{ month: Date; volume: string }[]>`
    WITH src AS (
      SELECT keyword_norm, month, search_volume FROM keyword_volume_monthly
      WHERE marketplace = 'US' AND source = 'sellersprite' AND keyword_norm LIKE ${`%${productType}%`}
        AND keyword_norm LIKE ${nicheLike}
        AND month > NOW() - INTERVAL '25 months'
    ),
    per_month AS (SELECT month, COUNT(*) AS kws, SUM(search_volume) AS vol FROM src GROUP BY month),
    good AS (
      SELECT month FROM per_month
      WHERE vol > 0 AND kws >= 0.9 * (SELECT MAX(kws) FROM per_month)
      ORDER BY month DESC LIMIT 12
    ),
    panel AS (
      SELECT keyword_norm FROM src WHERE month IN (SELECT month FROM good)
      GROUP BY keyword_norm HAVING COUNT(*) = (SELECT COUNT(*) FROM good)
    )
    SELECT month, SUM(search_volume)::bigint AS volume FROM src
    WHERE month IN (SELECT month FROM good) AND keyword_norm IN (SELECT keyword_norm FROM panel)
    GROUP BY month ORDER BY month
  `;
  return rows.map((r) => ({ month: r.month.toISOString().slice(0, 7), volume: Number(r.volume) }));
}

/** Mùa vụ của keyword ngách; thiếu số thì mùa chung của loại sản phẩm. */
async function seasonEvidence(sql: Sql, keyword: string, productType: string, baseline: Map<string, Seasonality | null>, threshold: number) {
  const rows = await sql<{ month: Date; volume: number }[]>`
    SELECT month, search_volume AS volume FROM keyword_volume_monthly
    WHERE marketplace = 'US' AND keyword_norm = ${normalizeVolumeKeyword(keyword)} AND source = 'sellersprite'
    ORDER BY month
  `;
  const own = seasonalityOf(toSeries(rows), threshold);
  if (own) return { ...own, basis: "niche" as const };
  // Keyword ngách thiếu số → tổng các keyword chứa cả tên ngách lẫn loại sản phẩm (vd "new parents baby ornament")
  const phrase = normalizeVolumeKeyword(keyword.replace(new RegExp(`\\s*${productType}$`), ""));
  if (phrase && phrase !== productType) {
    const related = seasonalityOf(await baselineSeries(sql, productType, phrase), threshold);
    if (related) return { ...related, basis: "related" as const };
  }
  if (!baseline.has(productType)) {
    const s = seasonalityOf(await baselineSeries(sql, productType), threshold);
    baseline.set(productType, s ? { ...s, basis: "baseline" } : null);
  }
  return baseline.get(productType) ?? null;
}

// ---------- Tầng 4: AI ----------

/** Model soạn art (người dùng chọn GPT 6.3 cho rẻ); lỗi / quá giờ thì dùng model dự phòng rẻ đã thử với bước này. */
const RND_ART_MODEL = "gpt-6.3-astra";
const RND_ART_FALLBACK_MODEL = "gemini-3.5-flash-lite";

export function parseIdea(
  content: string,
  sources: ArtSource[] = [],
  ctx: { nicheLabel: string; productType: string; phoiLabel?: string } = { nicheLabel: "", productType: "" },
  /** Lý do biến thể bị loại (để hỏi lại AI). */
  rejected: string[] = [],
): AiIdea | null {
  const raw = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
  try {
    const j = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
    const text = (v: unknown) => String(v ?? "").trim();
    if (Array.isArray(j.variants)) {
      const inventory = parseInventory(j.samples, sources);
      const variants = buildVariants(j.variants, sources, inventory, ctx, rejected);
      // Mẫu trên phôi đích đều lạc nghĩa ngách (vd "squishy hunting" trong ngách "hunting") → căn cứ của ý tưởng sai
      const target = sources.filter((s) => s.onTarget && inventory.has(s.id));
      const offNiche = target.length > 0 && target.every((s) => !inventory.get(s.id)!.matchesNiche);
      const themes = Array.from(new Set(target.map((s) => inventory.get(s.id)!.theme).filter(Boolean))).join(", ");
      return {
        feasible: j.feasible !== false && !offNiche,
        rejectReason: offNiche
          ? `Lạc chủ đề: mẫu bán trên phôi đích là "${themes}", không phải "${ctx.nicheLabel}"`
          : typeof j.reject_reason === "string" && j.reject_reason.trim() ? j.reject_reason.trim() : null,
        phoi: text(j.phoi),
        art: variants[0] ? variantSummary(variants[0]) : "",
        risk: text(j.risk),
        keep: "",
        change: variants[0] ? variantSummary(variants[0]) : "",
        avoid: text(j.avoid),
        headline: variants[0]?.headline ?? "",
        variants,
        sources,
      };
    }
    const change = text(j.change);
    return {
      feasible: j.feasible !== false,
      rejectReason: typeof j.reject_reason === "string" && j.reject_reason.trim() ? j.reject_reason.trim() : null,
      phoi: text(j.phoi),
      art: change || text(j.art),
      risk: text(j.risk),
      keep: text(j.keep),
      change,
      avoid: text(j.avoid),
      headline: text(j.headline),
    };
  } catch {
    return null;
  }
}

export async function writeIdea(client: ReturnType<typeof createModelClient>, gap: ScoredGap): Promise<AiIdea | null> {
  const kind = gap.kind ?? "transfer";
  const designPct = Object.entries(gap.designMix)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${k} ${Math.round(v * 100)}%`)
    .join(", ");
  const sources = artSources(gap);
  const blanks = kind === "transfer" ? gap.phoiTop.slice(0, 1).filter((a) => a.image) : [];
  const list = [
    ...sources.map((m) => `${m.id}: mẫu "${gap.nicheLabel}" trên ${m.onTarget ? `chính ${gap.phoiLabel}` : m.phoiLabel} — "${m.title.slice(0, 120)}" (${m.sales}/tháng)`),
    ...blanks.map(() => `Ảnh cuối: phôi ${gap.phoiLabel} bán chạy (chủ đề khác) — chỉ để biết phôi, KHÔNG phải nguồn art`),
  ].join("\n");
  const images = [...sources.map((m) => m.image), ...blanks.map((a) => a.image)];
  const task: Record<string, string> = {
    transfer: `Hướng "Chuyển phôi": đưa chủ đề "${gap.nicheLabel}" (đang bán tốt trên ${gap.provenPhoi.map((p) => p.label).join(", ")}) sang phôi "${gap.phoiLabel}" — trên phôi này mới có ${gap.cellAsins} mẫu của chủ đề.
Xem ảnh: design có in/khắc được lên "${gap.phoiLabel}" không. Nếu chủ đề chỉ bán được nhờ đặc tính riêng của phôi cũ (kính màu xuyên sáng, tượng 3D…) thì feasible=false.`,
    deepen: `Hướng "Đào sâu": cặp "${gap.nicheLabel}" × "${gap.phoiLabel}" đang thắng (${gap.cellAsins} mẫu bán tốt). Làm thêm mẫu trên đúng phôi này.`,
    emerging: `Hướng "Mới nổi": mẫu "${gap.nicheLabel}" trên "${gap.phoiLabel}" mới ra mà đã bán nhanh. Làm mẫu của mình theo xu hướng này. Nếu chỉ bán nhờ một sự kiện/meme đã qua thì feasible=false.`,
  };
  const prompt = `Bạn là R&D sản phẩm POD (in theo đơn) trên Amazon. Kiểu design của chủ đề theo sales: ${designPct}.
${task[kind]}
Mẫu nguồn (ảnh theo đúng thứ tự):
${list}

Art PHẢI có căn cứ: KHÔNG tự nghĩ chi tiết mới. Làm 2 bước:
Bước 1 — samples: với MỖI mẫu M1, M2… ghi đúng những gì THẤY trên ảnh của mẫu đó (không đoán từ tiêu đề):
- theme: nghĩa chủ đề của mẫu, 1–3 chữ tiếng Anh, cụ thể (vd "deer hunting" khác "squishy hunting").
- matches_niche: true nếu mẫu đúng nghĩa thường của chủ đề "${gap.nicheLabel}"; false nếu chỉ trùng chữ mà khác nghĩa
  (vd "squishy hunting" = sưu tầm đồ chơi, không phải săn bắn).
- product_text: mảng các CÂU chữ in/khắc TRÊN sản phẩm, chép NGUYÊN VĂN tiếng Anh; mỗi phần tử là MỘT câu trọn nghĩa
  (gộp các dòng của cùng một câu: "FIRST CHRISTMAS AS A FAMILY OF 3", không tách "FIRST CHRISTMAS AS A");
  KHÔNG gồm tên riêng và năm (đó là personalization); không có thì [].
  KHÔNG gồm chữ mô tả sản phẩm trên nhãn / bao bì (mùi hương, thành phần, kích thước, "infused with…", tên hãng).
  Lỗi chính tả rõ ràng trên mẫu thì ghi bản đúng (vd "Drive Save" → "Drive Safe"), không chép lỗi.
- text_art_linked: true nếu chữ là câu chơi chữ / câu đùa mà hình minh hoạ chính là phần của câu đó (vd "F-Caw-F" +
  con quạ, "Gnome for the holidays" + chú lùn) — chữ và hình không tách được; còn lại false.
- card_text: mảng chữ trên thiệp/bao bì tặng kèm (không phải trên sản phẩm), nguyên văn; không có thì [].
- art: hình minh hoạ chính; layout: bố cục; personalization: KIỂU cá nhân hoá (vd "họ gia đình + năm", "tên thú cưng
  trên khúc xương"), KHÔNG chép tên thật trên mẫu; không có thì "không";
  style: kiểu chữ + màu. Mỗi trường 1 câu ngắn tiếng Việt, cụ thể đúng mẫu đó.
Bước 2 — variants: 3 biến thể, mỗi biến thể chọn 3–5 phần bằng MÃ trong use: "M1.layout", "M2.art", "M3.product_text.0"
(dòng chữ thứ 0 của M3), "M1.personalization", "M4.style", "M2.card_text.0". Chỉ chọn phần có thật ở bước 1.
- Ghép từ ÍT NHẤT 2 mẫu; một mẫu góp TỐI ĐA 2 phần và không quá nửa số phần (gần hết từ 1 mẫu = chép, bị loại).
- Chỉ lấy phần IN ĐƯỢC lên "${gap.phoiLabel}": nội dung hình, câu chữ, bố cục, cá nhân hoá, màu. KHÔNG lấy chất liệu /
  cách làm của phôi khác (gỗ mộc, cắt laser, khắc, kim loại, kính màu…) nếu "${gap.phoiLabel}" không có; ở bước 1 tả
  art / layout / style bằng NỘI DUNG (hình gì, chữ đặt đâu, màu gì), không tả chất liệu.
- 3 biến thể dùng 3 câu chữ khác nhau (hoặc không có chữ); không lặp lại một câu.
- Hình chính (art) và bố cục (layout) lấy từ HAI mẫu khác nhau; chữ in (product_text) khác mẫu với art — TRỪ mẫu
  text_art_linked: chữ và hình của mẫu đó đi cùng nhau (dùng cả hai hoặc không dùng), ghép thêm bố cục / kiểu chữ /
  cá nhân hoá từ mẫu khác. Thiệp kèm
  (card_text) không tính là phần ghép trên sản phẩm.
- Các phần phải cùng một ý nghĩa / dịp, không mâu thuẫn (vd "My First Christmas" không đi với tưởng niệm năm sinh–mất).
- 3 biến thể là 3 cách ghép khác nhau; ưu tiên mẫu trên đúng phôi đích và mẫu bán nhiều.
- search_phrase: cụm 2–5 chữ tiếng Anh người mua THẬT SỰ gõ trên Amazon để tìm đúng art này: tên chủ đề + nét riêng
  của art, hoặc câu chữ nổi tiếng (vd "stained glass tree of life", "squirrel in tree hole", "deer fear me",
  "grandmas kitchen"); không kèm tên phôi, không chỉ là tên chủ đề.
Các trường khác (KHÔNG viết số liệu, số liệu đã có riêng):
- phoi: phôi cụ thể (hình dạng, kích thước, kiểu dây/đế).
- avoid: điều phải TRÁNH (chép y nguyên một mẫu, chi tiết khó in trên phôi này…).
- risk: rủi ro sản xuất; không có thì ghi "Không thấy".
- headline (mỗi biến thể): tên mẫu tối đa 10 chữ tiếng Việt; không nhắc lại tên chủ đề hay phôi; không nói chất liệu
  khác với "${gap.phoiLabel}" (phôi vải thì không gọi là "bảng gỗ").
Luật bắt buộc:
- GIỮ NGUYÊN chủ đề "${gap.nicheLabel}" và dịp (occasion) của các mẫu đang bán (mẫu Giáng sinh thì vẫn Giáng sinh, không đổi sang sinh nhật, Valentine, Halloween…).
- Không chép tên riêng, logo, ảnh người thật của mẫu nguồn.
- Chủ đề là thương hiệu, đội thể thao, trường đại học, giải đấu, nhân vật phim/truyện/game hoặc người nổi tiếng → feasible=false, reject_reason bắt đầu bằng "Bản quyền:".
Trả JSON thuần:
{"feasible": true, "reject_reason": "", "phoi": "...", "avoid": "...", "risk": "...",
 "samples": [{"id": "M1", "theme": "...", "matches_niche": true, "text_art_linked": false, "product_text": ["..."], "card_text": [], "art": "...", "layout": "...", "personalization": "...", "style": "..."}],
 "variants": [{"headline": "...", "use": ["M1.layout", "M2.art", "M3.product_text.0"], "search_phrase": "..."}]}`;
  const ctx = { nicheLabel: gap.nicheLabel, productType: gap.productType, phoiLabel: gap.phoiLabel };
  const first = {
    role: "user" as const,
    content: [
      { type: "text" as const, text: prompt },
      ...images.map((url) => ({ type: "image_url" as const, image_url: { url: amazonThumbnail(url) } })),
    ],
  };
  let res = await client.complete({ messages: [first], temperature: 0.3 });
  const rejected: string[] = [];
  let idea = parseIdea(res.content ?? "", sources, ctx, rejected);
  // JSON hỏng (AI đóng sai ngoặc…) → hỏi lại một lần
  if (!idea) {
    res = await client.complete({ messages: [first], temperature: 0.2 });
    idea = parseIdea(res.content ?? "", sources, ctx, rejected);
  }
  if (!idea?.feasible || (idea.variants?.length ?? 0) >= 2 || !rejected.length) return idea;
  // Biến thể sai luật ghép → hỏi lại một lần, kèm lý do bị loại
  const retry = await client
    .complete({
      messages: [
        first,
        { role: "assistant", content: res.content ?? "" },
        {
          role: "user",
          content: `Các biến thể sau bị loại:\n${rejected.map((r) => `- ${r}`).join("\n")}\nLàm lại đủ 3 biến thể đúng luật (giữ nguyên samples). Trả lại JSON đầy đủ như trên.`,
        },
      ],
      temperature: 0.3,
    })
    .catch(() => null);
  const again = retry ? parseIdea(retry.content ?? "", sources, ctx) : null;
  return again && (again.variants?.length ?? 0) > (idea.variants?.length ?? 0) ? again : idea;
}

// ---------- Chạy cả luồng ----------

export async function runGapScout(options: Partial<ScoutRunOptions> = {}): Promise<ScoutResult> {
  const opt = { ...DEFAULT_SCOUT_OPTIONS, ...options };
  const log = opt.log ?? ((line: string) => console.log(line));
  const sql = await getDatabaseClient();
  const preset = opt.preset ?? "balanced";
  const cfg = resolveScoutConfig(preset, opt.config);
  log(`Bộ ngưỡng: ${PRESET_VI[preset]}${opt.config ? " (có ghi đè)" : ""}`);

  const asins = opt.asins ?? (await loadScoutAsins(sql, cfg.days));
  log(`Tầng 1: ${asins.length} ASIN POD có sales (${cfg.days} ngày gần nhất)`);
  const all = findIdeas(asins, cfg);
  // Phôi không tương thích / dính bản quyền: không tốn lượt H10, AI; đưa thẳng vào "Bị loại" kèm lý do
  const blocked = all.filter((g) => g.blocked);
  const gaps = all.filter((g) => !g.blocked);
  const byKind = (["transfer", "deepen", "emerging"] as const).map((k) => `${GAP_KIND_VI[k]} ${gaps.filter((g) => g.kind === k).length}`);
  log(`Tầng 1: ${gaps.length} ý tưởng (${byKind.join(", ")}); loại ${blocked.length} cặp (không tương thích / bản quyền)`);

  let cookie: string | null = null;
  if (opt.useH10) {
    const { nicheXraySource } = await import("../niche-research/xray-borrow");
    cookie = (await nicheXraySource().catch(() => null))?.cookie ?? null;
    if (!cookie) log("Không có phiên Xray — chỉ dùng số Xray đã lưu");
  }
  const budget = { left: cfg.xray.budget };
  const comboBudget = { left: cfg.comboMagnetBudget };
  const magnetCache = new Map<string, KeywordEvidence[]>();
  const baseline = new Map<string, Seasonality | null>();
  const byAsin = new Map(asins.map((a) => [a.asin, a]));
  const itemsOf = (g: GapCandidate) => (g.baseSales ?? []).map((b) => byAsin.get(b.asin)).filter((a): a is ScoutAsin => a != null);
  // Số Xray đã lưu (≤ freshDays) của mọi ASIN trong các ý tưởng — một lần, không tốn lượt H10
  const xrayKnown = new Map<string, { sales: number | null; childHistory?: unknown }>();
  const allAsins = Array.from(new Set(gaps.flatMap((g) => (g.baseSales ?? []).map((b) => b.asin))));
  for (let i = 0; i < allAsins.length; i += 5000) {
    const part = await getXraySales(allAsins.slice(i, i + 5000), "", { cacheOnly: true, maxAgeDays: cfg.xray.freshDays });
    for (const [asin, v] of part) xrayKnown.set(asin, v);
  }
  const stored = (g: GapCandidate) =>
    storedEvidence(itemsOf(g), xrayKnown, { now: Date.now(), freshDays: cfg.xray.freshDays, maxPairs: cfg.xray.maxPairs });

  // Tầng 2–3 cho MỌI ý tưởng bằng số có sẵn (kho keyword, mùa vụ SellerSprite, Xray / bought ≤ freshDays ngày)
  const evidenceOf = async (gap: GapCandidate, withH10: boolean): Promise<Evidence> => {
    const kw = gapKeywords(gap);
    const found = await keywordEvidence(sql, [kw.niche, kw.combo], withH10, magnetCache, log, {
      niche: gap.nicheLabel,
      productType: gap.productType,
    });
    // Keyword cặp ghép ("<ngách> <chất liệu> <loại>"): số sản phẩm thật trên Amazon cho bước "Còn trống".
    // Kho + Magnet ngách chưa có → tra Magnet riêng keyword đó (tối đa comboMagnetBudget lượt mỗi lượt chạy).
    const comboEvidence = async () => {
      const comboNorm = normalizeVolumeKeyword(kw.combo);
      const known = found.exact.get(comboNorm) ?? pickComboKeyword(found.related, gap);
      if (known || !withH10 || comboBudget.left <= 0) return known;
      comboBudget.left -= 1;
      const mined = await magnetKeywords(sql, comboNorm, magnetCache, log);
      return mined.find((k) => k.keyword === comboNorm) ?? pickComboKeyword(mined, gap);
    };
    return {
      nicheKeyword: found.exact.get(normalizeVolumeKeyword(kw.niche)) ?? null,
      comboKeyword: await comboEvidence(),
      season: await seasonEvidence(sql, kw.niche, gap.productType, baseline, cfg.season.peakToMean),
      xray: stored(gap),
    };
  };
  const scoredBy = new Map<GapCandidate, ScoredGap>();
  await runWithConcurrency(gaps, 6, async (gap) => {
    scoredBy.set(gap, scoreCandidate(gap, await evidenceOf(gap, false), { config: cfg }));
  });
  const checkedOf = (g: ScoredGap) => g.evidence?.xray;
  const ok = [...scoredBy.values()].filter((g) => !g.unverified?.includes("Xray"));
  const boughtOnly = ok.filter((g) => (checkedOf(g)?.bought ?? 0) === (checkedOf(g)?.checked ?? 0)).length;
  log(
    `Tầng 2: chấm ${scoredBy.size} ý tưởng bằng số có sẵn (≤ ${cfg.xray.freshDays} ngày) — ${ok.length} đã đối chiếu số bán` +
      ` (${ok.length - boughtOnly} có Xray, ${boughtOnly} chỉ nhãn bought)`,
  );

  // H10 chỉ bù chỗ còn thiếu (Xray / lượt tìm), ý tưởng điểm cao trước, chia đều 3 luồng, mỗi chủ đề tối đa verifyPerNiche
  if (opt.useH10) {
    const rank = (g: ScoredGap) => g.score;
    const missing = gaps
      .filter((g) => {
        const u = scoredBy.get(g)?.unverified ?? [];
        return u.includes("Xray") || u.includes("lượt tìm");
      })
      .sort((a, b) => rank(scoredBy.get(b)!) - rank(scoredBy.get(a)!));
    const toVerify = pickForVerify(missing, cfg.verify, cfg.verifyPerNiche);
    for (const [i, gap] of toVerify.entries()) {
      log(`Tầng 2 H10 [${i + 1}/${toVerify.length}] ${GAP_KIND_VI[gap.kind ?? "transfer"]}: ${gap.nicheLabel} → ${gap.phoiLabel}`);
      if (cookie && budget.left > 0) {
        const sample = (gap.xraySample?.length ? gap.xraySample : gap.nicheTop).slice(0, cfg.xray.perIdea).map((a) => a.asin);
        const need = sample.filter((a) => !xrayKnown.has(a));
        if (need.length) {
          try {
            const got = await getXraySales(need, cookie, { maxFetch: Math.min(need.length, budget.left) });
            budget.left -= Math.min(need.length, budget.left);
            for (const [asin, v] of got) xrayKnown.set(asin, v);
          } catch (error) {
            log(`  Xray lỗi: ${error instanceof Error ? error.message : String(error)}`);
          }
        }
      }
      scoredBy.set(gap, scoreCandidate(gap, await evidenceOf(gap, true), { config: cfg }));
    }
  }
  const scored: ScoredGap[] = gaps.map((g) => scoredBy.get(g)!).filter(Boolean);
  log(`Tầng 2: dùng ${cfg.xray.budget - budget.left} lượt Xray mới, ${magnetCache.size} lượt Magnet`);

  const order: Record<string, number> = { "Làm ngay": 0, "Chuẩn bị mùa": 1, "Để dành mùa sau": 2, "Theo dõi": 3 };
  // Cùng nhãn: Có căn cứ trước Thử nghiệm, rồi theo điểm
  const sure = (g: ScoredGap) => (g.confidence === "test" ? 1 : 0);
  scored.sort((a, b) => order[a.label] - order[b.label] || sure(a) - sure(b) || b.score - a.score);

  const withAi: Array<ScoredGap & { ai: AiIdea | null }> = scored.map((g) => ({ ...g, ai: null }));
  if (opt.useAi) {
    // Soạn art (16/12/2026 so trên 10 ý tưởng): GPT 6.3 gần bằng Opus 5.5 — loại đúng cặp lạc chủ đề ("Swedish dishcloth"
    // là tên phôi, mẫu là hoạ tiết trái cây), nhanh nhất (100s / 10 ý tưởng); flash-lite lấy cả chữ bao bì làm câu chữ.
    // Không dùng AGENT_MODEL / NICHE_RESEARCH_MODEL (máy quét dùng chung).
    const base = resolveModelConfig("RND_ART", { model: RND_ART_MODEL });
    const client = createModelClient({
      ...base,
      model: process.env.RND_ART_MODEL || RND_ART_MODEL,
      fallbackModel: process.env.RND_ART_FALLBACK_MODEL || RND_ART_FALLBACK_MODEL,
      timeoutMs: 180_000,
    });
    // AI xem tới top mỗi hướng: cặp bị loại (không làm được) / phôi đã đủ 3 gợi ý thì lấy cặp kế tiếp
    const pool = (["transfer", "deepen", "emerging"] as const).flatMap((k) =>
      withAi.filter((g) => (g.kind ?? "transfer") === k).slice(0, cfg.top),
    );
    await runWithConcurrency(pool, 4, async (g) => {
      const key = `${g.niche}|${g.phoi}|${g.kind}`;
      if (opt.aiCache?.has(key)) {
        g.ai = opt.aiCache.get(key) ?? null;
        return;
      }
      g.ai = await writeIdea(client, g).catch((error) => {
        log(`  AI lỗi ${g.nicheLabel}: ${error instanceof Error ? error.message : String(error)}`);
        return null;
      });
      if (g.ai) opt.aiCache?.set(key, g.ai);
    });
    log(`Tầng 4: AI đã xem ${pool.length} cặp`);
    // Nguồn 3: lượt tìm của cụm chữ trong từng biến thể art
    const phraseBudget = { left: PHRASE_MAGNET_BUDGET };
    const phraseCache = new Map<string, { keyword: string; volume: number } | null>();
    let phrases = 0;
    for (const g of pool) {
      for (const v of g.ai?.variants ?? []) {
        if (v.phrase !== undefined || !v.searchPhrase) continue;
        if (!phraseCache.has(v.searchPhrase)) {
          phraseCache.set(
            v.searchPhrase,
            await phraseEvidence(sql, v.searchPhrase, opt.useH10, magnetCache, phraseBudget, log).catch(() => null),
          );
        }
        v.phrase = phraseCache.get(v.searchPhrase) ?? null;
        if (v.phrase) phrases += 1;
      }
    }
    log(`Tầng 4: ${phraseCache.size} cụm tìm kiếm của art, ${phrases} biến thể có lượt tìm (${PHRASE_MAGNET_BUDGET - phraseBudget.left} lượt Magnet)`);
  }
  // Mỗi hướng tối đa 1/3 danh sách (để đủ hướng), mỗi phôi / chủ đề tối đa perPhoiFinal / perNicheFinal gợi ý (đỡ lặp);
  // hướng thiếu thì hướng khác bù
  // Chỉ giữ ý tưởng khả thi VÀ có ít nhất 1 biến thể hợp lệ (nếu AI đã chạy)
  const feasible = withAi.filter((g) => g.ai?.feasible !== false && (!g.ai || (g.ai.variants?.length ?? 0) > 0));
  const perKind = Math.ceil(cfg.top / 3);
  const picked = new Set<(typeof feasible)[number]>();
  const perPhoi = new Map<string, number>();
  const perNiche = new Map<string, number>();
  const pick = (g: (typeof feasible)[number]) => {
    if (picked.has(g) || (perPhoi.get(g.phoi) ?? 0) >= cfg.perPhoiFinal || (perNiche.get(g.niche) ?? 0) >= cfg.perNicheFinal) return;
    picked.add(g);
    perPhoi.set(g.phoi, (perPhoi.get(g.phoi) ?? 0) + 1);
    perNiche.set(g.niche, (perNiche.get(g.niche) ?? 0) + 1);
  };
  for (const k of ["transfer", "deepen", "emerging"] as const) {
    for (const g of feasible.filter((x) => (x.kind ?? "transfer") === k)) {
      if ([...picked].filter((x) => (x.kind ?? "transfer") === k).length >= perKind) break;
      pick(g);
    }
  }
  for (const g of feasible) if (picked.size < cfg.top) pick(g);
  // Mẫu căn cứ chỉ cần lúc chấm điểm — không lưu vào lượt (lớn)
  const lean = <T extends ScoredGap>(g: T): T => ({ ...g, baseSales: undefined });
  const ideas = feasible.filter((g) => picked.has(g)).slice(0, cfg.top).map(lean);
  const noEvidence: Evidence = { nicheKeyword: null, comboKeyword: null, season: null, xray: null };
  const rejected = [
    ...withAi
      .filter((g) => g.ai?.feasible === false || (g.ai && (g.ai.variants?.length ?? 0) === 0))
      .map((g) =>
        lean(
          g.ai?.feasible === false
            ? g
            : {
                ...g,
                ai: {
                  ...g.ai!,
                  feasible: false,
                  rejectReason: g.ai?.rejectReason || "Không tạo được biến thể hợp lệ (thiếu mẫu ghép hoặc lệch phôi)",
                },
              },
        ),
      ),
    ...blocked.slice(0, 40).map((g) => ({
      ...lean(scoreCandidate(g, noEvidence, { config: cfg })),
      ai: { feasible: false, rejectReason: g.blocked ?? null, phoi: "", art: "", risk: "", keep: "", change: "", avoid: "", headline: "" } as AiIdea,
    })),
  ];
  return {
    generatedAt: new Date().toISOString(),
    preset,
    config: cfg,
    asinCount: asins.length,
    candidates: gaps.length,
    verified: scored.filter((g) => !g.unverified?.includes("Xray")).length,
    ideas,
    rejected,
  };
}
