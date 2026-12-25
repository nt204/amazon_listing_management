// Bộ tool của agent R&D theo TỪNG STORE (cách dùng + cách suy luận: .claude/skills/rnd-store/SKILL.md).
// Tool chỉ đưa số; suy luận do AI đọc kết quả (hiện là Claude). Mỗi lần chạy đúng MỘT store: mọi truy vấn số của store khoá
// theo store_id, kết quả ghi riêng output/rnd-store/<STORE>/. Thị trường (crawl, H10) là dữ liệu chung.
//
//   bash scripts/rnd-store.sh sync                                   tải lại số thị trường về máy (1 lần/ngày)
//   … pairs    --store=X                                             phôi × ngách: cái nào win / thua / đang test
//   … products --store=X [--phoi=] [--niche=] [--verdict=win,lose]   từng sản phẩm + kết luận
//   … images   --store=X [--phoi=] [--niche=] [--skus=A,B] [--limit=20] [--name=]  ghép ảnh sản phẩm thành 1 tấm để xem
//   … own-kw   --store=X [--phoi=] [--niche=] [--skus=A,B]           keyword H10 mà sản phẩm của store đang có hạng
//   … market   [--pt=] [--material=] [--niche=] [--text=] --by=niche|pt|material [--min=3] [--limit=30]
//   … kw       --has="gun gift|ammo tumbler"                         keyword đã có trong kho H10 chứa đủ các chữ
//   … sv       --kw="a;b;c" [--magnet=5]                             lượt tìm H10 + mùa vụ; thiếu thì tra Magnet (tốn quota)
//   … save     --store=X [--file=ideas.json]                         kiểm tra, tính lại số, chấm, xuất report.html
//   … publish  --store=X                                             đưa bản vừa save lên màn AI R&D trong app (ghi DB)
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";

import { normalizeKeyword } from "../lib/ppc/search-volume";
import { ipRiskOf } from "../lib/rnd/ip-risk";
import {
  analyzeProducts, decide, filterMarket, launchBy, marketGate, marketStat, matcher, ownGate, pairsOf, searchGate, seasonOf,
  snapshotSales, STRONG_SALES, trackRecord, usualVolume, VERDICT_VI,
  type KeywordInfo, type MarketAsin, type PairResult, type ProductResult, type ProductRow,
} from "../lib/rnd/store-agent/core";
import { appReport, type AppReport } from "../lib/rnd/store-agent/app-report";
import { decisionLabel, storeReport, type IdeaInput, type SavedIdeas } from "../lib/rnd/store-agent/report";

const YEAR = Number(process.env.RND_YEAR || 2026);
const ROOT = join(process.cwd(), "output", "rnd-store");
const MARKET_FILE = join(ROOT, "_market", "market.json");
const META_FILE = join(ROOT, "_market", "meta.json");
const KW_FILE = join(ROOT, "_market", "keywords.json");

const args = process.argv.slice(2);
const command = args[0];
const opt = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const num = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const fmt = (n: number | null | undefined, d = 0) => (n == null ? "—" : n.toLocaleString("en-US", { maximumFractionDigits: d }));
const pct = (n: number | null) => (n == null ? "—" : `${Math.round(n * 100)}%`);
const list = (v?: string) => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const line = (...cells: unknown[]) => console.log(cells.join(" | "));

const url = process.env.RND_DB_URL ?? "";
if (!url) throw new Error("Thiếu RND_DB_URL — chạy qua scripts/rnd-store.sh.");
const sql = postgres(url, {
  max: 4, connect_timeout: 20, onnotice: () => undefined,
  connection: { default_transaction_read_only: true, statement_timeout: 30_000 } as never,
});

// ---------- Dữ liệu của store ----------

async function storeOf(): Promise<{ id: string; name: string; dir: string }> {
  const name = (opt("store") ?? "").trim().toUpperCase();
  if (!name || name.includes(",")) throw new Error("Cần --store=<TÊN>, đúng một store.");
  const [row] = await sql<{ id: string; name: string }[]>`SELECT id, name FROM stores WHERE upper(name) = ${name} AND status = 'active'`;
  if (!row) throw new Error(`Không có store "${name}".`);
  const dir = join(ROOT, row.name);
  mkdirSync(dir, { recursive: true });
  return { ...row, dir };
}

type SkuRow = {
  sku: string; asin: string | null; niche: string | null; phoi: string | null; status: string | null; listing: string | null;
  image: string | null; months: ProductRow["months"] | null;
};

async function loadStore(store: { id: string; name: string; dir: string }) {
  const one = async (channel: "FBA" | "FBM"): Promise<ProductRow[]> => {
    const master = channel === "FBA" ? sql`accounting_sku_master` : sql`accounting_sku_master_fbm`;
    const monthly = channel === "FBA" ? sql`accounting_sku_monthly` : sql`accounting_fbm_sku_monthly`;
    const rows = await sql<SkuRow[]>`
      WITH m AS (
        SELECT sku, max(NULLIF(asin, '')) AS asin, max(lower(trim(niche))) AS niche, max(lower(trim(product_type))) AS phoi,
               max(status) AS status, max(left(thang_listing, 7)) AS listing, max(NULLIF(mockup_url, '')) AS image
        FROM ${master} WHERE store_id = ${store.id} AND deleted_at IS NULL GROUP BY sku
      ), f AS (
        SELECT sku, month, sum(quantity)::float8 AS q, sum(revenue)::float8 AS revenue, sum(profit)::float8 AS profit,
               sum(basecost)::float8 AS basecost
        FROM ${monthly} WHERE store_id = ${store.id} AND year = ${YEAR} GROUP BY sku, month
      ), j AS (
        SELECT sku, json_agg(json_build_object('month', month, 'q', q, 'revenue', revenue, 'profit', profit, 'basecost', basecost) ORDER BY month) AS months
        FROM f GROUP BY sku
      )
      SELECT m.*, j.months FROM m LEFT JOIN j ON j.sku = m.sku`;
    return rows.map((r) => ({
      sku: r.sku, asin: r.asin, channel, niche: r.niche || "(chưa ghi ngách)", phoi: r.phoi || "(chưa ghi phôi)",
      status: r.status, listing: r.listing || null, image: r.image, months: r.months ?? [],
    }));
  };
  const rows = (await Promise.all([one("FBA"), one("FBM")])).flat();
  const lastMonth = Math.max(1, ...rows.flatMap((r) => r.months.filter((m) => m.q > 0).map((m) => m.month)));
  const products = analyzeProducts(rows, YEAR, lastMonth);
  const pairs = pairsOf(products, lastMonth);
  writeFileSync(join(store.dir, "products.json"), JSON.stringify({ store: store.name, year: YEAR, lastMonth, products, pairs }));
  return { products, pairs, lastMonth };
}

/** --phoi / --niche: tên trong Bảng mã, khớp nguyên tên, nhiều giá trị cách nhau "|". */
function pick(products: ProductResult[]) {
  const set = (v?: string) => (v ? new Set(v.split("|").map((s) => s.trim().toLowerCase())) : null);
  const phoi = set(opt("phoi"));
  const niche = set(opt("niche"));
  const skus = opt("skus") ? new Set(list(opt("skus"))) : null;
  const verdict = opt("verdict") ? new Set(list(opt("verdict"))) : null;
  return products.filter((p) =>
    (!phoi || phoi.has(p.phoi)) && (!niche || niche.has(p.niche)) && (!skus || skus.has(p.sku)) && (!verdict || verdict.has(p.verdict)));
}

// ---------- Thị trường: tải về máy một lần ----------

async function sync() {
  mkdirSync(join(ROOT, "_market"), { recursive: true });
  const [cls, snaps, child, kws, ours] = await Promise.all([
    sql`SELECT asin, lower(classification->>'niche') AS niche, lower(classification->>'productType') AS pt,
          classification->>'material' AS material, classification->>'form' AS form, left(title, 160) AS title, updated_at
        FROM niche_asin_classifications WHERE classification->>'production' = 'pod'`,
    sql`SELECT asin, source, monthly_sales, sales_source, price, reviews, variations, available_days, snapshot_date
        FROM market_asin_snapshots WHERE snapshot_date > CURRENT_DATE - 60 AND monthly_sales > 0`,
    sql`SELECT asin, child_sales, parent_asin FROM niche_asin_child_sales WHERE status = 'done' AND child_sales IS NOT NULL`,
    sql`SELECT keyword_norm, search_volume, search_volume_trend, competing_products, fetched_at::date::text AS d
        FROM keyword_search_volumes WHERE marketplace = 'US' AND search_volume > 0 AND source LIKE 'helium10%'`,
    sql`SELECT asin FROM accounting_sku_master WHERE asin <> '' UNION SELECT asin FROM accounting_sku_master_fbm WHERE asin <> ''`,
  ]);
  // Mỗi ASIN một dòng: phân loại mới nhất; số bán ưu tiên số riêng của ASIN, rồi mới nhất
  const latest = new Map<string, (typeof cls)[number]>();
  for (const c of cls) {
    const prev = latest.get(c.asin);
    if (!prev || c.updated_at > prev.updated_at) latest.set(c.asin, c);
  }
  const own = (s: (typeof snaps)[number]) => (s.source === "xray" || s.sales_source === "asin_child" ? 1 : 0);
  const snapBy = new Map<string, (typeof snaps)[number]>();
  for (const s of snaps) {
    const prev = snapBy.get(s.asin);
    if (!prev || own(s) > own(prev) || (own(s) === own(prev) && s.snapshot_date > prev.snapshot_date)) snapBy.set(s.asin, s);
  }
  const extra = new Map<string, { reviews: number | null; age: number | null; price: number | null }>();
  for (const s of snaps) {
    // Dòng Xray thiếu review / tuổi → lấy từ dòng quét
    const e = extra.get(s.asin) ?? { reviews: null, age: null, price: null };
    const days = num(s.available_days);
    e.reviews ??= num(s.reviews);
    e.price ??= num(s.price);
    e.age ??= days == null ? null : days + Math.round((Date.now() - new Date(s.snapshot_date).getTime()) / 86_400_000);
    extra.set(s.asin, e);
  }
  const childBy = new Map(child.map((c) => [c.asin, c]));
  // Hàng của team (mọi store) không phải bằng chứng thị trường: bỏ cả ASIN lẫn biến thể cùng listing
  const ourAsins = new Set(ours.map((o) => String(o.asin).trim().toUpperCase()));
  const ourParents = new Set(child.filter((c) => c.parent_asin && ourAsins.has(c.asin)).map((c) => c.parent_asin));
  let dropped = 0;
  const market: MarketAsin[] = [];
  for (const c of latest.values()) {
    const s = snapBy.get(c.asin);
    const x = childBy.get(c.asin);
    const sales = x && Number(x.child_sales) > 0
      ? { sales: Number(x.child_sales), basis: "xray" as const }
      : s ? snapshotSales({ source: s.source, sales: num(s.monthly_sales), salesSource: s.sales_source, variations: num(s.variations) }) : null;
    if (!sales || !c.niche || !c.pt) continue;
    if (ourAsins.has(c.asin) || (x?.parent_asin && ourParents.has(x.parent_asin))) {
      dropped += 1;
      continue;
    }
    const e = extra.get(c.asin);
    market.push({
      asin: c.asin, niche: c.niche, pt: c.pt, material: c.material ?? "unknown", form: c.form ?? "unknown", title: c.title ?? "", ...sales,
      price: e?.price ?? null, reviews: e?.reviews ?? null, age: e?.age ?? null, parent: x?.parent_asin ?? null,
    });
  }
  writeFileSync(MARKET_FILE, JSON.stringify(market));
  // Ngày của số mới nhất, không phải ngày tải: nguồn có thể là DB cũ hơn
  const newest = snaps.reduce<Date | null>((d, s) => (!d || new Date(s.snapshot_date) > d ? new Date(s.snapshot_date) : d), null);
  writeFileSync(META_FILE, JSON.stringify({ marketDate: newest ? newest.toLocaleDateString("en-CA") : null }));
  writeFileSync(KW_FILE, JSON.stringify(kws.map((k) => [k.keyword_norm, Number(k.search_volume), num(k.search_volume_trend), num(k.competing_products), k.d])));
  console.log(`Thị trường: ${fmt(market.length)} ASIN POD có số bán (60 ngày), đã bỏ ${fmt(dropped)} ASIN của team · kho H10: ${fmt(kws.length)} keyword`);
}

function readCache<T>(file: string): T {
  if (!existsSync(file)) throw new Error("Chưa có số thị trường trên máy — chạy: bash scripts/rnd-store.sh sync");
  const days = (Date.now() - statSync(file).mtimeMs) / 86_400_000;
  if (days > 7) console.warn(`(Số thị trường đã ${Math.round(days)} ngày — nên chạy sync lại)`);
  return JSON.parse(readFileSync(file, "utf8")) as T;
}
const loadMarket = () => readCache<MarketAsin[]>(MARKET_FILE);
const loadKeywords = () => readCache<Array<[string, number, number | null, number | null, string]>>(KW_FILE);

// ---------- H10 ----------

async function keywordInfo(raw: string[]): Promise<KeywordInfo[]> {
  const norms = Array.from(new Set(raw.map(normalizeKeyword).filter(Boolean)));
  if (!norms.length) return [];
  const [vol, months] = await Promise.all([
    sql`SELECT keyword_norm, search_volume, search_volume_trend, competing_products, fetched_at::date::text AS d FROM keyword_search_volumes
        WHERE marketplace = 'US' AND keyword_norm = ANY(${norms}) AND source LIKE 'helium10%'`,
    sql`SELECT keyword_norm, to_char(month, 'YYYY-MM') AS month, search_volume FROM keyword_volume_monthly
        WHERE marketplace = 'US' AND source = 'sellersprite' AND keyword_norm = ANY(${norms}) ORDER BY month`,
  ]);
  const by = new Map(vol.map((v) => [v.keyword_norm, v]));
  return norms.map((keyword) => {
    const v = by.get(keyword);
    const volume = num(v?.search_volume);
    return {
      keyword, volume: volume && volume > 0 ? volume : null, trend: num(v?.search_volume_trend), competing: num(v?.competing_products),
      fetchedAt: v?.d ?? null,
      months: months.filter((m) => m.keyword_norm === keyword).map((m) => ({ month: m.month, volume: Number(m.search_volume) })),
    };
  });
}

/** Tra Magnet cho keyword chưa có số — mỗi keyword 1 lượt quota, tối đa `limit` lượt; lưu cả keyword liên quan vào kho chung. */
async function magnet(keywords: string[], limit: number) {
  process.env.DATABASE_URL = url;
  const { mineHelium10Keywords } = await import("../lib/helium10-playwright");
  const { upsertVolumes } = await import("../lib/ppc/search-volume");
  const { getDatabaseClient } = await import("../lib/db");
  const write = await getDatabaseClient();
  for (const keyword of keywords.slice(0, limit)) {
    try {
      const res = await mineHelium10Keywords({ account: "xray", keyword, marketplace: "US", limit: 200, directApiOnly: true });
      await upsertVolumes(write, "US", "helium10_magnet", res.keywords);
      const near = res.keywords.filter((k) => (k.search_volume ?? 0) >= 300)
        .sort((a, b) => (b.search_volume ?? 0) - (a.search_volume ?? 0)).slice(0, 12)
        .map((k) => `${k.keyword} ${fmt(k.search_volume)}`);
      console.log(`Magnet "${keyword}": ${res.keywords.length} keyword · ${near.join(" · ")}`);
    } catch (error) {
      console.log(`Magnet "${keyword}" lỗi: ${error instanceof Error ? error.message.slice(0, 200) : error}`);
      break;
    }
  }
  await write.end({ timeout: 2 });
}

// ---------- Lệnh ----------

async function productsCommand() {
  const store = await storeOf();
  const { products, lastMonth } = await loadStore(store);
  const rows = pick(products);
  const limit = Number(opt("limit") ?? 80);
  console.log(`${store.name} · ${products.length} SKU · số tới T${lastMonth}/${YEAR} · in ${Math.min(limit, rows.length)}/${rows.length}`);
  line("sku", "kênh", "ngách", "phôi", "kết luận", "trạng thái Bảng mã", "listing", "bán", "lãi$", "lãi/cái", "ROI", "giá", "bán 3 tháng", "lãi 3 tháng");
  for (const p of rows.slice(0, limit)) {
    const t = p.totals;
    line(p.sku, p.channel, p.niche, p.phoi, VERDICT_VI[p.verdict], p.status ?? "", p.listing ?? "?", fmt(t.q), fmt(t.profit), fmt(t.perItem, 2), pct(t.roi),
      fmt(t.price, 1), fmt(t.recentQ), fmt(t.recentProfit));
  }
}

async function pairsCommand() {
  const store = await storeOf();
  const { products, pairs, lastMonth } = await loadStore(store);
  console.log(`${store.name} · ${products.length} SKU · ${pairs.length} cặp phôi × ngách · số tới T${lastMonth}/${YEAR}`);
  for (const [title, key] of [["PHÔI", "phoi"], ["NGÁCH", "niche"]] as const) {
    const by = new Map<string, PairResult[]>();
    for (const p of pairs) by.set(p[key], [...(by.get(p[key]) ?? []), p]);
    const sum = (items: PairResult[], f: (p: PairResult) => number) => items.reduce((s, i) => s + f(i), 0);
    console.log(`\n== ${title} (tên | lãi$ | bán | lãi/cái | cặp đang win/tổng cặp | SKU win/đã test)`);
    for (const [name, items] of Array.from(by).sort((a, b) => sum(b[1], (p) => p.totals.profit) - sum(a[1], (p) => p.totals.profit)).slice(0, 25)) {
      const q = sum(items, (p) => p.totals.q);
      const profit = sum(items, (p) => p.totals.profit);
      line(name, fmt(profit), fmt(q), q ? fmt(profit / q, 2) : "—", `${items.filter((i) => i.verdict === "win").length}/${items.length}`,
        `${sum(items, (p) => p.winSkus)}/${sum(items, (p) => p.tested)}`);
    }
  }
  const show = (title: string, rows: PairResult[], limit: number) => {
    console.log(`\n== ${title} (${rows.length})`);
    line("ngách", "phôi", "kênh", "SKU win/đã test", "SKU", "bán", "lãi$", "lãi/cái", "ROI", "giá", "bán 3 tháng", "lãi 3 tháng");
    for (const p of rows.slice(0, limit)) {
      const t = p.totals;
      line(p.niche, p.phoi, p.channels.join("+"), `${p.winSkus}/${p.tested}`, p.skus.length, fmt(t.q), fmt(t.profit), fmt(t.perItem, 2), pct(t.roi),
        fmt(t.price, 1), fmt(t.recentQ), fmt(t.recentProfit));
    }
    if (rows.length > limit) console.log(`… còn ${rows.length - limit}`);
  };
  show("CẶP ĐANG WIN", pairs.filter((p) => p.verdict === "win"), 45);
  show("WIN NHƯNG ĐANG YẾU", pairs.filter((p) => p.verdict === "win_weak"), 15);
  show("CÓ LÃI, CHƯA WIN", pairs.filter((p) => p.verdict === "profit"), 20);
  show("LỖ / KHÔNG BÁN — đã thử, đừng gợi ý lại",
    pairs.filter((p) => p.verdict === "lose" || p.verdict === "no_sale").sort((a, b) => a.totals.profit - b.totals.profit || b.tested - a.tested), 50);
  show("MỚI, CHƯA KẾT LUẬN — đang test", pairs.filter((p) => p.verdict === "new").sort((a, b) => b.totals.q - a.totals.q), 40);
}

async function imagesCommand() {
  const store = await storeOf();
  const { products } = await loadStore(store);
  const rows = pick(products).filter((p) => p.image).slice(0, Math.min(40, Number(opt("limit") ?? 20)));
  if (!rows.length) throw new Error("Không có sản phẩm khớp bộ lọc.");
  const sharp = (await import("sharp")).default;
  const key = process.env.TRELLO_API_KEY;
  const token = process.env.TRELLO_TOKEN;
  const W = 260;
  const H = 260;
  const LABEL = 46;
  const COLS = 5;
  const xml = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  let failed = 0;
  const cells = await Promise.all(rows.map(async (p, i) => {
    const left = (i % COLS) * W;
    const top = Math.floor(i / COLS) * (H + LABEL);
    const text1 = xml(`${p.sku} · ${p.niche}`.slice(0, 38));
    const text2 = xml(`${VERDICT_VI[p.verdict]} · ${fmt(p.totals.q)} cái · $${fmt(p.totals.profit)}`);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${LABEL}"><text x="6" y="18" font-size="12" font-family="Arial">${text1}</text><text x="6" y="36" font-size="12" font-family="Arial" fill="#555">${text2}</text></svg>`;
    const label = { input: Buffer.from(svg), left, top: top + H };
    try {
      const trello = /(^|\.)trello\.com$/.test(new URL(p.image!).hostname);
      const headers: Record<string, string> = trello && key && token ? { Authorization: `OAuth oauth_consumer_key="${key}", oauth_token="${token}"` } : {};
      const res = await fetch(p.image!, { signal: AbortSignal.timeout(20_000), headers });
      if (!res.ok) throw new Error(String(res.status));
      const input = await sharp(Buffer.from(await res.arrayBuffer())).resize(W - 8, H - 8, { fit: "contain", background: "#fff" }).jpeg().toBuffer();
      return [{ input, left: left + 4, top: top + 4 }, label];
    } catch {
      failed += 1;
      return [label];
    }
  }));
  const out = join(store.dir, `images-${(opt("name") ?? "xem").replace(/[^a-z0-9-]/gi, "_")}.jpg`);
  await sharp({ create: { width: W * COLS, height: Math.ceil(rows.length / COLS) * (H + LABEL), channels: 3, background: "#fff" } })
    .composite(cells.flat()).jpeg({ quality: 82 }).toFile(out);
  console.log(`${rows.length} sản phẩm (${failed} không tải được ảnh) → ${out}`);
}

async function ownKeywordsCommand() {
  const store = await storeOf();
  if (!opt("phoi") && !opt("niche") && !opt("skus")) throw new Error("Cần --phoi, --niche hoặc --skus.");
  const { products } = await loadStore(store);
  const rows = pick(products).filter((p) => p.asin);
  const asins = Array.from(new Set(rows.map((p) => p.asin!)));
  const rank = Number(opt("rank") ?? 20);
  const kws = await sql`
    SELECT keyword_norm, max(search_volume) AS volume, min(organic_rank) AS rank, count(DISTINCT asin) AS asins, max(fetched_at)::date::text AS d
    FROM ppc_asin_keyword_rankings
    WHERE marketplace = 'US' AND asin = ANY(${asins}) AND organic_rank BETWEEN 1 AND ${rank} AND search_volume >= 100
    GROUP BY keyword_norm ORDER BY max(search_volume) DESC LIMIT ${Number(opt("limit") ?? 40)}`;
  console.log(`${store.name} · ${rows.length} SKU · ${asins.length} ASIN · keyword sản phẩm đang đứng hạng tự nhiên ≤ ${rank}`);
  line("keyword", "lượt tìm H10/tháng", "hạng tốt nhất", "số ASIN có hạng", "ngày tra");
  for (const k of kws) line(k.keyword_norm, fmt(Number(k.volume)), k.rank, k.asins, k.d);
}

function marketCommand() {
  const by = (opt("by") ?? "niche") as "niche" | "pt" | "material";
  if (!["niche", "pt", "material"].includes(by)) throw new Error("--by=niche|pt|material");
  const items = filterMarket(loadMarket(), { pt: opt("pt"), material: opt("material"), niche: opt("niche"), text: opt("text") });
  const all = marketStat(items, 12);
  console.log(`Khớp ${items.length} ASIN = ${all.listings} listing · ${all.strong} listing bán ≥ ${STRONG_SALES}/tháng (${all.strongFresh} mới ≤ 1 năm)` +
    ` · mức giữa ${fmt(all.medianSales)}/tháng · giá mẫu bán tốt $${fmt(all.medianStrongPrice, 2)}`);
  const groups = new Map<string, MarketAsin[]>();
  for (const a of items) {
    const g = groups.get(a[by]);
    if (g) g.push(a);
    else groups.set(a[by], [a]);
  }
  const min = Number(opt("min") ?? 2);
  const rows = Array.from(groups, ([name, g]) => ({ name, s: marketStat(g) })).filter((r) => r.s.strong >= min)
    .sort((a, b) => b.s.strong - a.s.strong || (b.s.medianSales ?? 0) - (a.s.medianSales ?? 0));
  console.log("");
  line(by, "listing", `bán ≥${STRONG_SALES}`, `mới ≤1 năm bán ≥${STRONG_SALES}`, "mức giữa", "giá mẫu tốt", "listing đầu chiếm");
  for (const { name, s } of rows.slice(0, Number(opt("limit") ?? 30))) {
    line(name, s.listings, s.strong, s.strongFresh, fmt(s.medianSales), fmt(s.medianStrongPrice, 2), pct(s.topShare));
  }
  console.log("\nMẫu bán nhiều nhất:");
  line("asin", "bán/tháng (nguồn)", "giá", "review", "tuổi ngày", "phôi", "ngách", "tiêu đề");
  for (const a of all.top) line(a.asin, `${fmt(a.sales)} (${a.basis})`, a.price ?? "?", a.reviews ?? "?", a.age ?? "?", `${a.material} ${a.pt}`, a.niche, a.title.slice(0, 90));
}

function keywordCommand() {
  if (!opt("has")) throw new Error('Cần --has="chữ chữ|chữ".');
  const match = matcher(opt("has")!);
  const rows = loadKeywords().filter((k) => match(k[0])).sort((a, b) => b[1] - a[1]);
  console.log(`${rows.length} keyword trong kho H10`);
  line("keyword", "lượt tìm/tháng", "đà %", "sản phẩm cạnh tranh", "ngày tra");
  for (const k of rows.slice(0, Number(opt("limit") ?? 40))) line(k[0], fmt(k[1]), k[2] ?? "—", fmt(k[3]), k[4]);
}

async function volumeCommand() {
  const raw = (opt("kw") ?? "").split(";").map((s) => s.trim()).filter(Boolean);
  let info = await keywordInfo(raw);
  const missing = info.filter((k) => k.volume == null).map((k) => k.keyword);
  const limit = Math.min(15, Number(opt("magnet") ?? 0));
  if (missing.length && limit > 0) {
    await magnet(missing, limit);
    info = await keywordInfo(raw);
  }
  line("keyword", "H10 lúc tra", "tháng thường", "đà 30 ngày %", "sản phẩm cạnh tranh", "ngày tra", "mùa vụ (SellerSprite)");
  for (const k of info) {
    const s = seasonOf(k.months);
    line(k.keyword, fmt(k.volume), k.volume == null ? "—" : fmt(usualVolume(k)), k.trend ?? "—", fmt(k.competing), k.fetchedAt ?? "chưa tra",
      s ? `${s.seasonal ? "THEO MÙA" : "quanh năm"}, đỉnh T${s.peakMonth} ${fmt(s.peak)}, tháng thường ${fmt(s.usual)}` : `chưa đủ số (${k.months.length} tháng)`);
  }
}

async function saveCommand() {
  const store = await storeOf();
  const input = JSON.parse(readFileSync(opt("file") ?? join(store.dir, "ideas.json"), "utf8")) as SavedIdeas;
  if (input.store?.toUpperCase() !== store.name.toUpperCase()) throw new Error(`File ghi store "${input.store}", không phải ${store.name}.`);
  const { products, pairs, lastMonth } = await loadStore(store);
  const allMarket = loadMarket();
  const errors: string[] = [];
  // Cặp đang win cần chứng minh còn nhu cầu: chấm cùng cách với ý mới
  const current: IdeaInput[] = (input.current ?? []).map((c) => ({
    ...c, direction: "hien_co", basedOn: [{ niche: c.niche, phoi: c.phoi }], plan: [], risk: "",
  }));
  if (!current.length && !input.ideas.some((i) => i.direction === "them_mau")) errors.push('Thiếu "current": chứng minh các cặp đang win còn nhu cầu');
  const inputs = [...current, ...input.ideas];
  const info = new Map((await keywordInfo(inputs.flatMap((i) => i.keywords))).map((k) => [k.keyword, k]));
  const find = (niche: string, phoi: string) => pairs.find((p) => p.niche === niche.trim().toLowerCase() && p.phoi === phoi.trim().toLowerCase());
  const seen = new Set<string>();
  const ideas = inputs.map((idea, index) => {
    const at = `Ý tưởng ${index + 1} (${idea.niche} × ${idea.phoi})`;
    const pairKey = `${idea.niche}|${idea.phoi}`.toLowerCase();
    if (seen.has(pairKey)) errors.push(`${at}: trùng cặp — cặp đang win chỉ để ở "current" hoặc "them_mau", không để cả hai`);
    seen.add(pairKey);
    const base: PairResult[] = [];
    for (const b of idea.basedOn) {
      const p = find(b.niche, b.phoi);
      if (p) base.push(p);
      else errors.push(`${at}: store không có cặp gốc "${b.niche}" × "${b.phoi}"`);
    }
    const existing = find(idea.niche, idea.phoi);
    const own = idea.direction === "them_mau" || idea.direction === "hien_co";
    if (existing && !own) {
      errors.push(`${at}: store đã làm cặp này (${VERDICT_VI[existing.verdict]}) — bỏ, hoặc đổi direction thành "them_mau" nếu đang win`);
    }
    if (own && existing?.verdict !== "win") errors.push(`${at}: "current" / "them_mau" chỉ dùng cho cặp đang WIN`);
    const ip = ipRiskOf(idea.niche);
    if (ip) errors.push(`${at}: ${ip}`);
    const keywords = idea.keywords.map((k) => info.get(normalizeKeyword(k))).filter((k): k is KeywordInfo => k != null);
    for (const k of keywords) if (k.volume == null) errors.push(`${at}: keyword "${k.keyword}" chưa có số H10 — tra bằng sv --magnet hoặc bỏ`);
    if (!keywords.length) errors.push(`${at}: thiếu keyword`);
    if (!idea.market || !(idea.market.niche || idea.market.text)) errors.push(`${at}: market phải lọc theo ngách (niche hoặc text)`);
    // Số liệu do code điền; lời của AI không kèm số
    for (const field of ["reason", "risk"] as const) {
      if (/\d{3,}|\$\s?\d|\d\s?%/.test(idea[field] ?? "")) errors.push(`${at}: "${field}" có số liệu — bỏ số, report tự điền`);
    }
    // Report phải chỉ ra được đủ các mẫu đã đếm
    const stat = marketStat(filterMarket(allMarket, idea.market ?? {}), 300);
    const record = { phoi: trackRecord(pairs, "phoi", idea.phoi), niche: trackRecord(pairs, "niche", idea.niche) };
    const expand = idea.direction === "ngach_moi" ? record.phoi : idea.direction === "phoi_moi" ? record.niche : undefined;
    const gates = { own: ownGate(base, expand, record.phoi), market: marketGate(stat, Boolean(idea.market?.pt)), search: searchGate(keywords) };
    const seasonKeyword = keywords.find((k) => seasonOf(k.months));
    const season = seasonKeyword ? seasonOf(seasonKeyword.months) : null;
    return {
      ...idea, base, record, stat, keywordInfo: keywords, gates, decision: decide(Object.values(gates)), season,
      seasonKeyword: seasonKeyword?.keyword ?? null, launch: launchBy(season, new Date()),
    };
  });
  if (errors.length) {
    console.log(`CHƯA LƯU — sửa ${errors.length} lỗi:\n- ${errors.join("\n- ")}`);
    process.exitCode = 1;
    return;
  }
  const order = { "Nên làm": 0, "Test nhỏ": 1, "Chưa đủ căn cứ": 2 };
  ideas.sort((a, b) => order[a.decision] - order[b.decision]);
  // Ảnh mẫu thị trường (tra theo ASIN, có index)
  const asins = Array.from(new Set(ideas.flatMap((i) => i.stat.top.map((a) => a.asin))));
  const imgs = asins.length
    ? await sql<{ asin: string; image: string | null }[]>`
        SELECT DISTINCT ON (asin) asin, COALESCE(NULLIF(data->'hit'->>'image', ''), data->'metrics'->>'image') AS image
        FROM niche_research_items WHERE asin = ANY(${asins}) ORDER BY asin`
    : [];
  const data = {
    store: store.name, year: YEAR, lastMonth, generatedAt: new Date().toISOString(), phoi: input.phoi, ideas,
    rejected: input.rejected ?? [], notes: input.notes ?? "",
  };
  writeFileSync(join(store.dir, "result.json"), JSON.stringify(data, null, 1));
  const images = new Map(imgs.map((i) => [i.asin, i.image ?? ""]));
  writeFileSync(join(store.dir, "report.html"), storeReport(data, products, pairs, images));
  const marketDate = existsSync(META_FILE) ? (JSON.parse(readFileSync(META_FILE, "utf8")) as { marketDate: string | null }).marketDate : null;
  writeFileSync(join(store.dir, "app.json"), JSON.stringify(appReport(data, products, pairs, images, marketDate)));
  console.log(`${store.name}: ${ideas.length} ý tưởng → ${join(store.dir, "report.html")}`);
  for (const i of ideas) {
    line(decisionLabel(i), `${i.niche} × ${i.phoi}`, i.gates.own.note, i.gates.market.note, i.gates.search.note,
      i.launch ? `lên kệ trước ${i.launch.by}${i.launch.late ? " (đã trễ)" : ""}` : i.season ? "quanh năm" : "chưa rõ mùa");
  }
}

/** Ghi thêm một dòng vào rnd_store_reports; app hiện dòng mới nhất. Kết nối riêng vì kết nối chung của tool chỉ đọc. */
async function publishCommand() {
  const store = await storeOf();
  const file = join(store.dir, "app.json");
  if (!existsSync(file)) throw new Error("Chưa có báo cáo — chạy save trước.");
  if (existsSync(join(store.dir, "ideas.json")) && statSync(join(store.dir, "ideas.json")).mtimeMs > statSync(file).mtimeMs) {
    throw new Error("ideas.json mới hơn bản đã save — chạy save lại rồi mới publish.");
  }
  const report = JSON.parse(readFileSync(file, "utf8")) as AppReport;
  if (report.store !== store.name) throw new Error(`File của store "${report.store}", không phải ${store.name}.`);
  const write = postgres(url, { max: 1, connect_timeout: 20 });
  try {
    await write`INSERT INTO rnd_store_reports (store_id, data) VALUES (${store.id}, ${write.json(JSON.parse(JSON.stringify(report)))})`;
  } finally {
    await write.end({ timeout: 2 });
  }
  console.log(`${store.name}: đã đưa ${report.ideas.length} ý lên màn AI R&D`);
}

const commands: Record<string, () => unknown> = {
  sync, products: productsCommand, pairs: pairsCommand, images: imagesCommand, "own-kw": ownKeywordsCommand, market: marketCommand,
  kw: keywordCommand, sv: volumeCommand, save: saveCommand, publish: publishCommand,
};

async function main() {
  try {
    if (!commands[command]) throw new Error(`Lệnh: ${Object.keys(commands).join(", ")}`);
    await commands[command]();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  } finally {
    await sql.end({ timeout: 2 });
  }
}
void main();
