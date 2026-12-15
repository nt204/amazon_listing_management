// Chạy "tìm cặp trống phôi × design" (logic ở gap-scout.ts): tải ASIN thị trường → tầng 1 ghép → tầng 2 tra H10
// (Magnet search volume, Xray sales riêng + đà 14 ngày, mùa vụ từ keyword_volume_monthly) → tầng 3 chấm → tầng 4 AI
// xem ảnh, loại cặp không làm được và viết Phôi / Art / Rủi ro. Số liệu trong câu "Vì sao" do code dựng, AI không viết số.
import "server-only";

import { createModelClient, resolveModelConfig } from "../agent-core/model-gateway";
import { getDatabaseClient } from "../db";
import { getXraySales } from "../helium10-xray-cache";
import { estimateAvailableDays } from "../niche-research/asin-age";
import { amazonThumbnail } from "../niche-research/classify-vision";
import { normalizeVolumeKeyword } from "../niche-research/market-history";
import { runWithConcurrency } from "../run-with-concurrency";
import {
  findGaps,
  gapKeywords,
  momentumOf,
  nicheKey,
  pickComboKeyword,
  scoutSales,
  scoreCandidate,
  seasonalityOf,
  type Evidence,
  type GapCandidate,
  type GapOptions,
  type KeywordEvidence,
  type ScoredGap,
  type ScoutAsin,
  type Seasonality,
  type XrayEvidence,
} from "./gap-scout";

type Sql = Awaited<ReturnType<typeof getDatabaseClient>>;

export interface ScoutRunOptions {
  /** Lấy ASIN từ các lượt quét xong trong chừng này ngày. */
  days: number;
  /** Số cặp đưa sang tra H10 (tầng 2). */
  verify: number;
  /** Số gợi ý cuối cho AI viết. */
  top: number;
  /** Số ASIN top của ngách tra Xray mỗi cặp; tổng lượt Xray mới tối đa xrayBudget. */
  xrayPerNiche: number;
  xrayBudget: number;
  useH10: boolean;
  useAi: boolean;
  gap?: Partial<GapOptions>;
  log?: (line: string) => void;
}

export const DEFAULT_SCOUT_OPTIONS: ScoutRunOptions = {
  days: 60, verify: 100, top: 30, xrayPerNiche: 5, xrayBudget: 500, useH10: true, useAi: true,
};

export interface AiIdea {
  feasible: boolean;
  rejectReason: string | null;
  phoi: string;
  art: string;
  risk: string;
}

export interface ScoutResult {
  generatedAt: string;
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
    r.finished_at AS at`;
  const where = `
    r.status = 'completed' AND r.finished_at > NOW() - make_interval(days => $1::int)
    AND i.data->'classification'->>'production' = 'pod'
    AND COALESCE((i.data->>'offTopic')::boolean, false) = false
    AND (COALESCE((i.data->'metrics'->>'monthlySales')::numeric, 0) > 0 OR COALESCE(i.data->'hit'->>'boughtText', '') <> '')`;
  const query = (items: string, runs: string) =>
    sql.unsafe<AsinRow[]>(
      `SELECT DISTINCT ON (i.asin) ${fields} FROM ${items} i JOIN ${runs} r ON r.id = i.run_id WHERE ${where} ORDER BY i.asin, r.finished_at DESC`,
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
    ? await sql<{ asin: string; child_sales: number }[]>`
        SELECT asin, child_sales FROM niche_asin_child_sales
        WHERE status = 'done' AND child_sales IS NOT NULL AND asin = ANY(${asinList})
          AND checked_at > NOW() - make_interval(days => ${Math.max(days, 30)}::int)
      `
    : [];
  const child = new Map(childRows.map((r) => [r.asin, Number(r.child_sales)]));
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

/** Mùa vụ của keyword ngách; thiếu số thì mùa chung của loại sản phẩm (tổng mọi keyword chứa tên loại đó). */
async function seasonEvidence(sql: Sql, keyword: string, productType: string, baseline: Map<string, Seasonality | null>) {
  const rows = await sql<{ month: Date; volume: number }[]>`
    SELECT month, search_volume AS volume FROM keyword_volume_monthly
    WHERE marketplace = 'US' AND keyword_norm = ${normalizeVolumeKeyword(keyword)} AND source = 'sellersprite'
    ORDER BY month
  `;
  const own = seasonalityOf(toSeries(rows));
  if (own) return { ...own, basis: "niche" as const };
  if (!baseline.has(productType)) {
    const base = await sql<{ month: Date; volume: number }[]>`
      SELECT month, SUM(search_volume)::bigint AS volume FROM keyword_volume_monthly
      WHERE marketplace = 'US' AND source = 'sellersprite' AND keyword_norm LIKE ${`%${productType}%`}
        AND month > NOW() - INTERVAL '13 months'
      GROUP BY month ORDER BY month
    `;
    const s = seasonalityOf(toSeries(base));
    baseline.set(productType, s ? { ...s, basis: "baseline" } : null);
  }
  return baseline.get(productType) ?? null;
}

async function xrayEvidence(
  gap: GapCandidate,
  cookie: string | null,
  budget: { left: number },
  perNiche: number,
): Promise<XrayEvidence | null> {
  const top = gap.nicheTop.slice(0, perNiche);
  if (!top.length) return null;
  const asins = top.map((a) => a.asin);
  const cached = await getXraySales(asins, cookie ?? "", { cacheOnly: true });
  const missing = asins.filter((a) => !cached.has(a));
  let found = cached;
  if (cookie && missing.length && budget.left > 0) {
    found = await getXraySales(asins, cookie, { maxFetch: Math.min(missing.length, budget.left) });
    budget.left -= Math.min(missing.length, budget.left);
  }
  const hits = top.filter((a) => found.get(a.asin)?.sales != null);
  if (!hits.length) return { checked: 0, verifyRatio: null, xraySales: null, momentum: null };
  const xraySales = hits.reduce((s, a) => s + (found.get(a.asin)!.sales ?? 0), 0);
  const scoutSales = hits.reduce((s, a) => s + a.sales, 0);
  return {
    checked: hits.length,
    xraySales: Math.round(xraySales),
    verifyRatio: scoutSales > 0 ? Math.round((xraySales / scoutSales) * 100) / 100 : null,
    momentum: momentumOf(hits.map((a) => found.get(a.asin)!.childHistory as Record<string, number> | null)),
  };
}

// ---------- Tầng 4: AI ----------

function parseIdea(content: string): AiIdea | null {
  const raw = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
  try {
    const j = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
    return {
      feasible: j.feasible !== false,
      rejectReason: typeof j.reject_reason === "string" && j.reject_reason.trim() ? j.reject_reason.trim() : null,
      phoi: String(j.phoi ?? "").trim(),
      art: String(j.art ?? "").trim(),
      risk: String(j.risk ?? "").trim(),
    };
  } catch {
    return null;
  }
}

async function writeIdea(client: ReturnType<typeof createModelClient>, gap: ScoredGap): Promise<AiIdea | null> {
  const designPct = Object.entries(gap.designMix)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${k} ${Math.round(v * 100)}%`)
    .join(", ");
  const images = [...gap.nicheTop.slice(0, 4), ...gap.phoiTop.slice(0, 1)].filter((a) => a.image);
  const list = images
    .map((a, i) => `Ảnh ${i + 1}: ${i < Math.min(4, gap.nicheTop.length) ? `mẫu bán chạy của ngách` : `mẫu bán chạy của phôi đích`} — "${a.title.slice(0, 120)}" (${a.sales}/tháng)`)
    .join("\n");
  const prompt = `Bạn là R&D sản phẩm POD (in theo đơn) trên Amazon. Team ra sản phẩm mới bằng cách ghép PHÔI bán tốt + DESIGN (ngách) bán tốt.
Cặp đề xuất: đưa design ngách "${gap.nicheLabel}" lên phôi "${gap.phoiLabel}".
- Ngách đang bán tốt trên: ${gap.provenPhoi.map((p) => p.label).join(", ")}. Kiểu design của ngách theo sales: ${designPct}.
- Trên phôi đích hiện mới có ${gap.cellAsins} ASIN của ngách này.
${list}

Việc của bạn (KHÔNG viết số liệu, số liệu đã có riêng):
1. Xem ảnh: design ngách này có in/khắc được lên phôi "${gap.phoiLabel}" không (kỹ thuật in, kích thước, kiểu dáng). Nếu ngách chỉ bán được nhờ đặc tính riêng của phôi cũ (vd kính màu xuyên sáng, tượng 3D) thì feasible=false.
2. Nếu làm được: mô tả PHÔI cụ thể (hình dạng, kích thước, kiểu dây/đế) và ART (motif, style, màu, ví dụ quote nếu ngách dùng quote) — rút từ ảnh mẫu của NGÁCH, không chép y nguyên.
   Ảnh phôi đích chỉ để biết chất liệu / cách làm phôi; KHÔNG lấy hình dáng hay motif của sản phẩm trong ảnh đó (nó thuộc ngách khác).
3. Rủi ro: thương hiệu/bản quyền (tên hãng, nhân vật), hoặc khó sản xuất. Không có thì ghi "Không thấy".
Trả JSON thuần, tiếng Việt, mỗi trường 1 câu ngắn:
{"feasible": true, "reject_reason": "", "phoi": "...", "art": "...", "risk": "..."}`;
  const res = await client.complete({
    messages: [{
      role: "user",
      content: [
        { type: "text", text: prompt },
        ...images.map((a) => ({ type: "image_url" as const, image_url: { url: amazonThumbnail(a.image) } })),
      ],
    }],
    temperature: 0.3,
  });
  return parseIdea(res.content ?? "");
}

// ---------- Chạy cả luồng ----------

export async function runGapScout(options: Partial<ScoutRunOptions> = {}): Promise<ScoutResult> {
  const opt = { ...DEFAULT_SCOUT_OPTIONS, ...options };
  const log = opt.log ?? ((line: string) => console.log(line));
  const sql = await getDatabaseClient();

  const asins = await loadScoutAsins(sql, opt.days);
  log(`Tầng 1: ${asins.length} ASIN POD có sales (${opt.days} ngày gần nhất)`);
  const gaps = findGaps(asins, opt.gap);
  log(`Tầng 1: ${gaps.length} cặp trống`);

  let cookie: string | null = null;
  if (opt.useH10) {
    const { nicheXraySource } = await import("../niche-research/xray-borrow");
    cookie = (await nicheXraySource().catch(() => null))?.cookie ?? null;
    if (!cookie) log("Không có phiên Xray — chỉ dùng số Xray đã lưu");
  }
  const budget = { left: opt.xrayBudget };
  const comboBudget = { left: 60 };
  const magnetCache = new Map<string, KeywordEvidence[]>();
  const baseline = new Map<string, Seasonality | null>();
  const toVerify = gaps.slice(0, opt.verify);
  const scored: ScoredGap[] = [];
  for (const [i, gap] of toVerify.entries()) {
    const kw = gapKeywords(gap);
    log(`Tầng 2 [${i + 1}/${toVerify.length}] ${gap.nicheLabel} → ${gap.phoiLabel}`);
    const found = await keywordEvidence(sql, [kw.niche, kw.combo], opt.useH10, magnetCache, log, {
      niche: gap.nicheLabel,
      productType: gap.productType,
    });
    // Keyword cặp ghép ("<ngách> <chất liệu> <loại>"): số sản phẩm thật trên Amazon cho bước "Còn trống".
    // Kho + Magnet ngách chưa có → tra Magnet riêng keyword đó (tối đa comboMagnetBudget lượt mỗi lượt chạy).
    const comboEvidence = async () => {
      const comboNorm = normalizeVolumeKeyword(kw.combo);
      const known = found.exact.get(comboNorm) ?? pickComboKeyword(found.related, gap);
      if (known || !opt.useH10 || comboBudget.left <= 0) return known;
      comboBudget.left -= 1;
      const mined = await magnetKeywords(sql, comboNorm, magnetCache, log);
      return mined.find((k) => k.keyword === comboNorm) ?? pickComboKeyword(mined, gap);
    };
    const evidence: Evidence = {
      nicheKeyword: found.exact.get(normalizeVolumeKeyword(kw.niche)) ?? null,
      comboKeyword: await comboEvidence(),
      season: await seasonEvidence(sql, kw.niche, gap.productType, baseline),
      xray: await xrayEvidence(gap, opt.useH10 ? cookie : null, budget, opt.xrayPerNiche).catch((error) => {
        log(`  Xray lỗi: ${error instanceof Error ? error.message : String(error)}`);
        return null;
      }),
    };
    scored.push(scoreCandidate(gap, evidence));
  }
  log(`Tầng 2: dùng ${opt.xrayBudget - budget.left} lượt Xray mới, ${magnetCache.size} lượt Magnet`);

  const order: Record<string, number> = { "Làm ngay": 0, "Chuẩn bị mùa": 1, "Để dành mùa sau": 2, "Theo dõi": 3 };
  scored.sort((a, b) => order[a.label] - order[b.label] || b.score - a.score);

  const withAi: Array<ScoredGap & { ai: AiIdea | null }> = scored.map((g) => ({ ...g, ai: null }));
  if (opt.useAi) {
    const client = createModelClient(resolveModelConfig("NICHE_RESEARCH", { model: "gemini-3.5-flash-lite", fallbackModel: "gemini-3.1-flash-lite" }));
    // AI xem nhiều hơn top một chút: cặp bị loại (không làm được) thì lấy cặp kế tiếp
    const pool = withAi.slice(0, Math.ceil(opt.top * 1.5));
    await runWithConcurrency(pool, 4, async (g) => {
      g.ai = await writeIdea(client, g).catch((error) => {
        log(`  AI lỗi ${g.nicheLabel}: ${error instanceof Error ? error.message : String(error)}`);
        return null;
      });
    });
    log(`Tầng 4: AI đã xem ${pool.length} cặp`);
  }
  const ideas = withAi.filter((g) => g.ai?.feasible !== false).slice(0, opt.top);
  const rejected = withAi.filter((g) => g.ai?.feasible === false);
  return {
    generatedAt: new Date().toISOString(),
    asinCount: asins.length,
    candidates: gaps.length,
    verified: scored.length,
    ideas,
    rejected,
  };
}
