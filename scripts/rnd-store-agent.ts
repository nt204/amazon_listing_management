// Bộ tool của agent R&D theo TỪNG STORE (cách dùng + cách suy luận: .claude/skills/rnd-store/SKILL.md).
// Tool chỉ đưa số; suy luận do AI đọc kết quả (hiện là Claude). Mỗi lần chạy đúng MỘT store: mọi truy vấn số của store khoá
// theo store_id, kết quả ghi riêng output/rnd-store/<STORE>/. Thị trường (crawl, H10) là dữ liệu chung.
//
//   bash scripts/rnd-store.sh sync                                   tải số thị trường về máy (1 lần/ngày): 7h–22h chỉ tải phần mới, ngoài giờ tải lại hết
//   --moi (thêm vào lệnh nào đọc số store): tải lại số của store, không dùng bản đã tải trong ngày (số của store nhớ trên máy 20 giờ)
//   … pairs    --store=X                                             phôi × ngách: cái nào win / thua / đang test
//   … products --store=X [--phoi=] [--niche=] [--verdict=win,lose]   từng sản phẩm + kết luận
//   … images   --store=X [--phoi=] [--niche=] [--skus=A,B] [--limit=20] [--name=]  ghép ảnh sản phẩm thành 1 tấm để xem
//   … own-kw   --store=X [--phoi=] [--niche=] [--skus=A,B]           keyword H10 mà sản phẩm của store đang có hạng
//   … ton      --store=X [--phoi=] [--niche=] [--skus=]   tồn kho Amazon, mẫu nào hết hàng từ ngày nào, còn đủ bán mấy ngày
//   … ra-don   --store=X [--phoi=] [--niche=] [--lac] [--limit=60]   câu khách gõ rồi MUA hàng của store (quảng cáo, 60 ngày); --lac = gõ ngách khác mà vẫn mua
//   … nhip     --store=X [--phoi=] [--niche=] [--by=niche|phoi|sku]  số bán từng tháng, % quảng cáo, % trả hàng
//   … market   [--pt=] [--material=] [--niche=] [--text=] --by=niche|pt|material [--min=3] [--limit=30]
//   … kw       --has="gun gift|ammo tumbler"                         keyword đã có trong kho H10 chứa đủ các chữ
//   … lich-su  --store=X [--kw="a;b"]                               lịch sử lượt tìm Helium 10 theo tháng cho từ khoá trong ideas.json (ghi kho chung, không tốn lượt Magnet)
//   … chup     --store=X                                             chụp biểu đồ Search Volume trên trang Helium 10 cho từ khoá hiện sẵn trong báo cáo đã save, đưa lên DB (200 từ một lượt tra; ảnh mới dưới 30 ngày thì bỏ qua)
//   … sv       --kw="a;b;c" [--magnet=5]                             lượt tìm H10 + mùa vụ; thiếu thì tra Magnet (tốn quota)
//   … khe      --pt=ornament [--min=400] [--has="mom|sister"] [--limit=80]  câu khách gõ gọi tên phôi mà còn dưới 30 mẫu trên Amazon
//   … quet     --store=X [--item=5000 --gift=10000] [--don=5]     quét mọi ngách × phôi đang win, xếp hạng theo lịch sử win của store
//   … danh-dau --store=X --phoi= --niche="a|b" --status=approved|rejected|new [--reason=]   ghi quyết định vào lịch sử (DB server, dùng chung mọi máy); --file=x.json ghi nhiều cặp một lần [{phoi, niche, reason}]
//   … dua-lich-su --store=X                                          chép các cặp đã bỏ còn nằm ở DB riêng của máy này lên lịch sử chung; chạy lại không sao
//   … mo-ban   --store=X --ban=<tên> [--tu=<bản cũ>]                  mở bản làm thêm: giữ kiểu ngách và mức lượt tìm, bỏ ý cũ
//   … lay-dot  --store=X [--ban=] [--cap=150] [--bo-de-sau]           lấy một đợt vừa sức từ danh sách quét; đợt cũ còn dở thì làm tiếp đợt đó
//   … xem-cap  --store=X [--ban=] [--limit=40] [--niche=|--phoi=]     giá, số bán, tiêu đề mẫu bán chạy của từng cặp chưa quyết; gọi lại để xem tiếp. Phải xem rồi mới ghi được lý do bỏ
//   … nhap     --store=X --ban=<tên> --thang                          đưa ý mới vào THẲNG bản đang dùng, ghi chữ "Gợi ý"; cặp cần soát hiện ở thanh thông báo
//   … nhap     --store=X --ban=<tên>                                  gộp phần làm thêm vào bản đang dùng, gửi lên app thành BẢN NHÁP chờ người duyệt
//   … doi-chieu --store=X [--ban=]                                    bản trên app có giống file trên máy không
//   … trung    --store=X [--ban=]                                    ý nào trùng ngách và món với store khác (cho người duyệt, AI không dùng)
//   … con-lai  --store=X [--phoi=a|b] [--limit=150] [--ban=v2]         cặp lần quet gần nhất đưa ra mà chưa giữ, chưa bỏ, chưa để sau; còn cặp nào thì publish từ chối
//   … y-kien   --store=X                                             team R&D đã chọn Làm / Bỏ ý nào trên app, và vì sao bỏ
//   … trang1   --kw="a;b" [--text=] [--not=]                          mở trang 1 Amazon (10–30 giây): bao nhiêu ô đúng ngách; lưu lại cho save
//   … soi      --text= [--pt=] [--not=] [--page="kw"] --name=ten [--limit=15]  ghép ảnh mẫu bán chạy của người khác thành 1 tấm để xem
//   … khen-che --asins=A,B                                            khách khen gì, chê gì ở mẫu bán chạy (mục "Customers say", ~3 giây/mẫu)
//   … save     --store=X [--ban=v2]                                  đọc ideas.json, kiểm tra, tính lại số, chấm, xuất report.html
//   … soat     --store=X [--ban=v2 | --app]                          soát mâu thuẫn trong bản đã save, hoặc bản đang hiện trên app (--app)
//   … publish  --store=X [--ban=v2]                                  đưa bản vừa save lên màn AI R&D trong app (ghi DB)
//   … quay-lai --store=X [--id=<8 ký tự đầu>]                       xem các bản đã đưa lên app; có --id thì đưa bản đó lên lại
//   --ban=<tên>: làm trong thư mục con <STORE>/<tên>/ để không đè bản đang dùng
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";

import sharp from "sharp";

import { captureVolumeCharts } from "../lib/helium10-volume-shots";
import { fetchVolumeHistory, H10_HISTORY_SOURCE, monthlyVolume } from "../lib/helium10-volume-history";
import { writeKeywordMonths } from "../lib/niche-research/market-history";
import { normalizeKeyword } from "../lib/ppc/search-volume";
import { parseBoughtPastMonth } from "../lib/niche-research/types";
import { ipRiskOf, makerOf } from "../lib/rnd/ip-risk";
import {
  analyzeProducts, type AsinKind, closeSearchGate, CROWD_LIMIT, crowdCount, crowdGate, decideIdea, demandGate, demandGroup, demandTerms, demandWords, hasBuyers, PAGE_FULL, pageBuyers, pageOneOf, targetCrowdGate, thinSlots, oneProductEach, type PageHit, filterMarket, isClose, launchBy, likeGate, measured, overclaim, marketGate, marketStat, materialOf, MAX_BROAD, matcher, ownGate, pairsOf, proven, refPicks,
  sameDesigns, sameKeywords, sameKind, seasonOf, seenOnPages, snapshotSales, STOP_RULE, STRONG_SALES, targetGate, topKeyword, trackRecord, usualBasis, usualVolume, VERDICT_VI, withBought,
  type DemandWord, iqOf, type KeywordInfo, type MarketAsin, type PairResult, type ProductResult, type ProductRow, phoiPrice, samePriceClass, seasonKeywordOf,
  soldText,
} from "../lib/rnd/store-agent/core";
import { askWeak, byNiche, coverageLine, DIRECTIONS, hasEvidence, hasSearchers, undecided, worthAi } from "../lib/rnd/store-agent/coverage";
import { choicesOf, DESIGN_REASON, designClosed, loadDecisions, loadHistory, markPairs, pairId, reviewNeed, saveScan, splitNiches } from "../lib/rnd/store-agent/history";
import { nicheKey, nicheWords, PAID_ENOUGH, PHOI_MARKET, phoiMarket, ruleFromWins, scanStore, type ScanItem } from "../lib/rnd/store-agent/scan";
import { BATCH_PAIRS, takeBatch, tierOf } from "../lib/rnd/store-agent/batch";
import { kindOf } from "../lib/rnd/store-agent/niche-kinds";
import { goodsKey, movedItem, receiverOf, type NicheMove, type Receiver } from "../lib/rnd/store-agent/niche-moves";
import { lockedBy, parseNicheTeams, type NicheTeam } from "../lib/rnd/store-agent/niche-teams";
import { MUST_OPEN, openedFor, reasonIssues, type ReasonFacts, type Reject } from "../lib/rnd/store-agent/reasons";
import { doubtsOf } from "../lib/rnd/store-agent/doubt";
import { joinNotes, type DraftNote, type Goods } from "../lib/rnd/store-agent/draft";
import { asTips, mergeReports, reportDiff, sameElsewhere } from "../lib/rnd/store-agent/merge";
import { phoiSource, type PhoiOwner } from "../lib/rnd/store-agent/phoi-source";
import { leadText, scanDesigns } from "../lib/rnd/store-agent/scan-mau";
import { mergeScans, scanPhoi, type UnknownPair } from "../lib/rnd/store-agent/scan-phoi";
import { feeFor, hasSup, phoiCost, phoiMarketFacts, quoteOf, readSupRows, supName, supShort, type FeeRow, type PhoiLot, type SupRow } from "../lib/rnd/store-agent/phoi-cost";
import { ideaPrice, phoiPriceOf, type PhoiPrice } from "../lib/rnd/store-agent/phoi-price";
import { addSold, leadOf, nextMonth, orderBy, plPlan, type PhoiFacts, type Sold } from "../lib/rnd/store-agent/phoi-facts";
import { openMonthCells, withoutTransfers, type SkuMoney } from "../lib/rnd/store-agent/open-month";
import { LOW_DAYS, stockAlerts, stockNote, stockNow, stockState, withPace, type StockDay, type StockNow, type StockPace } from "../lib/rnd/store-agent/stock";
import { boughtBy, boughtTerms, ordersFor, otherNiches, type BoughtRow, type BoughtTerm } from "../lib/rnd/store-agent/bought";
import { appReport, chartKeywords, sourceText, type AppReport } from "../lib/rnd/store-agent/app-report";
import { describeIssues, occasionDemand, occasionNote, planLaunchMonth, reviewReport, targetShare } from "../lib/rnd/store-agent/review";
import { baseStore } from "../lib/rnd/store-agent/store-channel";
import { splitReport, type Channel, type SplitInput } from "../lib/rnd/store-agent/split-channel";
import { ALL_CHANNELS, isCustom, isFbmStore, sampleStat, strayQuotes } from "../lib/rnd/store-agent/fbm-market";
import { stockKey, type LiveStock } from "../lib/rnd/store-agent/stock-live";
import { decisionLabel, DIRECTION_VI, storeReport, type IdeaInput, type SavedIdeas } from "../lib/rnd/store-agent/report";

const YEAR = Number(process.env.RND_YEAR || 2026);
const ROOT = join(process.cwd(), "output", "rnd-store");
const MARKET_FILE = join(ROOT, "_market", "market.json");
const META_FILE = join(ROOT, "_market", "meta.json");
const KW_FILE = join(ROOT, "_market", "keywords.json");
/** Sup, giá vốn, MOQ từng phôi, đọc từ file Excel của team (lệnh phoi). */
const SUP_FILE = join(ROOT, "_market", "phoi-sup.json");
const loadSups = (): SupRow[] | null => (existsSync(SUP_FILE) ? (JSON.parse(readFileSync(SUP_FILE, "utf8")) as { rows: SupRow[] }).rows : null);
/** Trang 1 Amazon đã mở: keyword → ngày mở + các ô. */
const PAGE_FILE = join(ROOT, "_market", "page1.json");
type SavedPages = Record<string, { date: string; hits: PageHit[] }>;
const loadPages = (): SavedPages => (existsSync(PAGE_FILE) ? JSON.parse(readFileSync(PAGE_FILE, "utf8")) as SavedPages : {});
/** Trang 1 cũ hơn chừng này ngày thì phải mở lại. */
const PAGE_DAYS = 30;

// "… | head" đóng ống sớm thì dừng êm, không in lỗi
process.stdout.on("error", (e: NodeJS.ErrnoException) => { if (e.code === "EPIPE") process.exit(0); });

const args = process.argv.slice(2);
const command = args[0];
const asked = new Set<string>();
const opt = (name: string) => { asked.add(name); return args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3); };
/** Nhiều câu cách nhau ";". Dùng dấu phẩy thì cả chuỗi thành một câu không ai gõ, tra ra 0 mà không báo gì. */
const phrases = () => {
  const raw = opt("kw") ?? "";
  if (raw.includes(",")) throw new Error('--kw cách nhau bằng ";", không dùng dấu phẩy.');
  return raw.split(";").map((s) => s.trim()).filter(Boolean);
};
const num = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const fmt = (n: number | null | undefined, d = 0) => (n == null ? "—" : n.toLocaleString("en-US", { maximumFractionDigits: d }));
const pct = (n: number | null) => (n == null ? "—" : `${Math.round(n * 100)}%`);
const list = (v?: string) => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const line = (...cells: unknown[]) => console.log(cells.join(" | "));

/** DB riêng của máy này, nơi lịch sử từng nằm (tới 30/12/2026). Đọc trước khi các hàm của app được trỏ sang RND_DB_URL. */
const LOCAL_URL = process.env.DATABASE_URL;
const url = process.env.RND_DB_URL ?? "";
if (!url) throw new Error("Thiếu RND_DB_URL — chạy qua scripts/rnd-store.sh.");
const sql = postgres(url, {
  max: 4, connect_timeout: 20, onnotice: () => undefined,
  connection: { default_transaction_read_only: true, statement_timeout: 30_000 } as never,
});

// ---------- Dữ liệu của store ----------

/** id, name, dir: mục trên AI R&D. base, baseName: store thật bên kế toán. channel: mục chỉ gồm một kênh, null = store không tách. */
interface RndStore { id: string; name: string; base: string; baseName: string; channel: Channel | null; dir: string }
/** Server chưa chạy migration 289 thì chưa store nào tách: đọc thẳng bảng stores. */
const hasChannels = async () => (await sql<{ ready: boolean }[]>`SELECT to_regclass('rnd_stores') IS NOT NULL AS ready`)[0].ready;
const rndStores = async () => (await hasChannels())
  ? sql<Array<Omit<RndStore, "dir">>>`SELECT id, name, base_id AS base, base_name AS "baseName", channel FROM rnd_stores WHERE status = 'active' ORDER BY name`
  : sql<Array<Omit<RndStore, "dir">>>`SELECT id, name, id AS base, name AS "baseName", NULL::text AS channel FROM stores WHERE status = 'active' ORDER BY name`;

async function storeOf(): Promise<RndStore> {
  const name = (opt("store") ?? "").trim().toUpperCase();
  if (!name || name.includes(",")) throw new Error("Cần --store=<TÊN>, đúng một store.");
  const all = await rndStores();
  const row = all.find((s) => s.name.toUpperCase() === name);
  const parts = all.filter((s) => s.channel && s.baseName.toUpperCase() === name).map((s) => s.name);
  if (!row) throw new Error(parts.length ? `${name} đã tách kênh, dùng --store=${parts.join(" hoặc --store=")}.` : `Không có store "${name}".`);
  const dir = join(ROOT, row.name);
  mkdirSync(dir, { recursive: true });
  return { ...row, dir };
}

type SkuRow = {
  sku: string; asin: string | null; niche: string | null; phoi: string | null; status: string | null; listing: string | null;
  image: string | null; months: ProductRow["months"] | null;
};

/** Số đã tải trong ngày thì dùng lại: hàm tính lãi theo đơn của store FBM lớn chạy tới 25 giây trên server. */
async function daily<T>(file: string, load: () => Promise<T>, hours = 20): Promise<T> {
  if (!args.includes("--moi") && existsSync(file) && Date.now() - statSync(file).mtimeMs < hours * 36e5) return JSON.parse(readFileSync(file, "utf8")) as T;
  const data = await load();
  writeFileSync(file, JSON.stringify(data));
  return data;
}

interface OpenMonth { month: number; to: string; stopped?: boolean; channels: Partial<Record<Channel, { closed: SkuMoney[]; open: SkuMoney[] }>> }

/** Hàng rút khỏi kho Amazon, không phải khách mua. Cùng điều kiện với lúc chốt sổ (scripts/ingest_monthly_from_raw.py). */
const transferred = () => sql`(COALESCE(sales_channel, '') = 'Non-Amazon' OR COALESCE(amazon_order_id, '') LIKE 'S01-%')`;

/** Tháng chưa chốt sổ, tính bằng đúng hàm của màn Kế toán. null = chưa có đơn nào sau tháng đã chốt. */
async function loadOpenMonth(store: RndStore, lastMonth: number, channels: Channel[]): Promise<OpenMonth | null> {
  if (lastMonth >= 12) return null;
  const ym = (m: number) => `${YEAR}-${String(m).padStart(2, "0")}`;
  return daily(join(store.dir, `thang-ban-${ym(lastMonth + 1)}.json`), async () => {
    const [last] = await sql<{ d: string | null }[]>`SELECT max(date)::text AS d FROM accounting_orders WHERE store_id = ${store.base}`;
    const from = `${ym(lastMonth + 1)}-01`;
    if (!last?.d || last.d < from) return { month: lastMonth + 1, to: last?.d ?? "", stopped: true, channels: {} } satisfies OpenMonth;
    process.env.DATABASE_URL = url;
    const { listSkuWin } = await import("../lib/accounting/sku-win-db");
    const { listFbmSkuFixed } = await import("../lib/accounting/fbm-financials-db");
    const money = async (channel: Channel, startDate: string, endDate: string): Promise<SkuMoney[]> => {
      const { items } = await (channel === "FBA" ? listSkuWin : listFbmSkuFixed)(store.base, { limit: 1e6, defaultStatus: "all", status: "all", includeAllTime: false, startDate, endDate });
      const rows = items.filter((i) => i.quantity || i.profit).map((i) => ({ sku: i.sku, q: i.quantity, revenue: i.revenue, profit: i.profit, basecost: Math.abs(i.basecost) }));
      if (channel === "FBM") return rows;
      const moved = await sql<{ sku: string; q: number }[]>`
        SELECT sku, sum(COALESCE(quantity, 1))::int AS q FROM accounting_orders
        WHERE store_id = ${store.base} AND date >= ${startDate}::date AND date <= ${endDate}::date AND fulfillment_channel = 'Amazon'
          AND ${transferred()} AND lower(COALESCE(order_status, '')) NOT IN ('cancelled', 'canceled')
        GROUP BY 1`;
      return withoutTransfers(rows, Object.fromEntries(moved.map((m) => [m.sku, m.q])));
    };
    const out: OpenMonth = { month: lastMonth + 1, to: last.d, channels: {} };
    const lastDay = new Date(Date.UTC(YEAR, lastMonth, 0)).toISOString().slice(0, 10);
    // Lần lượt từng truy vấn, không dồn tải lên server
    for (const c of channels) out.channels[c] = { closed: await money(c, `${ym(lastMonth)}-01`, lastDay), open: await money(c, from, last.d) };
    return out;
  });
}

/** Số bán từng tháng của năm trước, từ đơn hàng (sổ theo SKU chỉ có từ năm nay). */
const loadLastYear = (store: RndStore) => daily(join(store.dir, `don-ban-${YEAR - 1}.json`), async () =>
  (await sql<{ sku: string; month: number; q: number }[]>`
    SELECT sku, extract(month FROM date)::int AS month, sum(COALESCE(quantity, 1))::int AS q FROM accounting_orders
    WHERE store_id = ${store.base} AND (${store.channel}::text IS NULL OR (COALESCE(fulfillment_channel, '') = 'Amazon') = (${store.channel}::text = 'FBA')) AND date >= ${`${YEAR - 1}-01-01`} AND date < ${`${YEAR}-01-01`} AND lower(COALESCE(order_status, '')) NOT IN ('cancelled', 'canceled')
      AND NOT ${transferred()}
    GROUP BY 1, 2`).map((r) => ({ ...r })), 24 * 7);

interface StockFile { first: string | null; ever: string[]; now: StockNow[] }
/** Tồn từng ngày của màn Kế toán, cả năm: khay bạn thân của MALFIRST ngừng bán từ tháng 5 vì hết hàng từ 29/4, xem vài tháng cuối thì không thấy. Tồn = FBA + AWD, như Bảng mã. */
const loadStock = (store: RndStore) => daily<StockFile>(join(store.dir, "ton-kho-ngay.json"), async () => {
  // Hàng FBM không nằm kho Amazon
  if (store.channel === "FBM") return { first: null, ever: [], now: [] };
  const [span] = await sql<{ first: string | null; last: string | null }[]>`SELECT min(snapshot_date)::text AS first, max(snapshot_date)::text AS last FROM accounting_live_inventory_daily WHERE store_id = ${store.base}`;
  if (!span?.last) return { first: null, ever: [], now: [] };
  const ever = await sql<{ sku: string }[]>`SELECT DISTINCT upper(trim(sku)) AS sku FROM accounting_live_inventory_daily WHERE store_id = ${store.base} AND available + reserved > 0`;
  const days = await sql<(StockDay & { sku: string })[]>`
    SELECT upper(trim(sku)) AS sku, snapshot_date::text AS d, sum(available)::int AS on, sum(reserved)::int AS held, sum(inbound)::int AS inbound
    FROM accounting_live_inventory_daily WHERE store_id = ${store.base} AND snapshot_date > ${span.last}::date - 365 GROUP BY 1, 2`;
  const sold = await sql<{ sku: string; d: string; q: number }[]>`
    SELECT upper(trim(sku)) AS sku, date::date::text AS d, sum(COALESCE(quantity, 1))::int AS q FROM accounting_orders
    WHERE store_id = ${store.base} AND date > ${span.last}::date - 395 AND date <= ${span.last}::date
      AND lower(COALESCE(order_status, '')) NOT IN ('cancelled', 'canceled') AND NOT ${transferred()} GROUP BY 1, 2`;
  const orders = new Map<string, Record<string, number>>();
  for (const o of sold) orders.set(o.sku, { ...orders.get(o.sku), [o.d]: o.q });
  const by = new Map<string, StockDay[]>();
  for (const { sku, ...x } of days) by.set(sku, [...(by.get(sku) ?? []), { ...x }]);
  return { first: span.first, ever: ever.map((e) => e.sku), now: Array.from(by, ([sku, list]) => stockNow(sku, list, orders.get(sku) ?? {})).filter((x): x is StockNow => x != null) };
});

async function loadStore(store: RndStore) {
  const one = async (channel: "FBA" | "FBM"): Promise<ProductRow[]> => {
    const master = channel === "FBA" ? sql`accounting_sku_master` : sql`accounting_sku_master_fbm`;
    const monthly = channel === "FBA" ? sql`accounting_sku_monthly` : sql`accounting_fbm_sku_monthly`;
    const rows = await sql<SkuRow[]>`
      WITH m AS (
        SELECT sku, max(NULLIF(asin, '')) AS asin, max(lower(trim(niche))) AS niche, max(lower(trim(product_type))) AS phoi,
               max(status) AS status, max(left(thang_listing, 7)) AS listing, max(NULLIF(mockup_url, '')) AS image
        FROM ${master} WHERE store_id = ${store.base} AND deleted_at IS NULL GROUP BY sku
      ), f AS (
        SELECT sku, month, sum(quantity)::float8 AS q, sum(revenue)::float8 AS revenue, sum(profit)::float8 AS profit,
               sum(basecost)::float8 AS basecost
        FROM ${monthly} WHERE store_id = ${store.base} AND year = ${YEAR} GROUP BY sku, month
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
  const rows = await daily(join(store.dir, `so-${YEAR}.json`), async () => (await Promise.all((store.channel ? [store.channel] : (["FBA", "FBM"] as const)).map(one))).flat());
  const closedMonth = Math.max(1, ...rows.flatMap((r) => r.months.filter((m) => m.q > 0).map((m) => m.month)));
  const lastYear = await loadLastYear(store);
  const old = new Map<string, number>();
  for (const r of lastYear) old.set(r.sku, (old.get(r.sku) ?? 0) + r.q);
  const channels = (["FBA", "FBM"] as const).filter((c) => rows.some((r) => r.channel === c && r.months.some((m) => m.month === closedMonth && m.q > 0)));
  const live = await loadOpenMonth(store, closedMonth, [...channels]);
  if (live?.stopped) {
    const [ads] = await sql<{ n: number }[]>`SELECT COALESCE(sum(k.orders), 0)::int AS n FROM ppc_sale_kw_summary k JOIN ppc_stores p ON p.id = k.store_id WHERE p.name = ${PPC_NAME[store.baseName] ?? store.baseName} AND k.days_window = 7`;
    console.log(`(!) Đơn của ${store.name} trên hệ thống dừng ở ${live.to || "chưa rõ ngày"}. ${ads.n > 0 ? `Quảng cáo 7 ngày gần nhất vẫn ra ${fmt(ads.n)} đơn, nên đây là thiếu dữ liệu đơn, không phải store ngừng bán` : "Quảng cáo cũng không ra đơn: hỏi team xem store còn bán không"}. Đừng viết "hết khách".`);
  }
  const cells = new Map(Object.entries(live?.channels ?? {}).flatMap(([c, d]) => {
    const book = new Map(rows.filter((r) => r.channel === c).map((r) => [r.sku, r.months.find((m) => m.month === closedMonth)?.profit ?? 0]));
    return Array.from(openMonthCells(live!.month, d.open, d.closed, book), ([sku, cell]) => [`${c}|${sku}`, cell] as const);
  }));
  // Một SKU bán cả hai kênh thì số năm trước chỉ tính một lần, ở kênh đứng trước
  for (const r of rows) {
    r.lastYearQ = old.get(r.sku) ?? 0;
    old.delete(r.sku);
    const cell = cells.get(`${r.channel}|${r.sku}`);
    if (cell) r.months = [...r.months, cell];
  }
  const stockFile = await loadStock(store);
  const ever = new Set(stockFile.ever);
  // Chỉ kết luận "chưa hề có hàng" khi dữ liệu tồn có từ trước tháng lên kệ
  for (const r of rows) if (r.channel === "FBA" && stockFile.first && r.listing && stockFile.first.slice(0, 7) <= r.listing) r.stocked = ever.has(r.sku.toUpperCase());
  const openTo = cells.size ? live!.to : null;
  const lastMonth = openTo ? live!.month : closedMonth;
  if (openTo) console.log(`(T${lastMonth} chưa chốt sổ: số bán thật tới ${openTo.slice(8, 10)}/${openTo.slice(5, 7)}, lãi tạm tính, đã trừ phần phí lưu kho và hàng trả bằng mức T${closedMonth} của từng SKU)`);
  const products = analyzeProducts(rows, YEAR, lastMonth);
  const listed = new Map(products.map((x) => [x.sku.toUpperCase(), x.listing]));
  const stock = new Map(stockFile.now.map((x) => [x.sku, withPace(x, listed.get(x.sku) ?? null)]));
  const pairs = pairsOf(products, lastMonth);
  writeFileSync(join(store.dir, "products.json"), JSON.stringify({ store: store.name, year: YEAR, lastMonth, openTo, products, pairs }));
  return { products, pairs, lastMonth, openTo, lastYear, stock };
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

type ClsRow = { asin: string; niche: string | null; pt: string | null; material: string | null; form: string | null; title: string | null; updated_at: Date };
type SnapRow = { asin: string; source: string; monthly_sales: unknown; sales_source: string | null; price: unknown; reviews: unknown; variations: unknown; available_days: unknown; snapshot_date: Date };
type ChildRow = { asin: string; child_sales: unknown; parent_asin: string | null };

/** Mỗi ASIN một dòng: phân loại mới nhất; số bán ưu tiên số riêng của ASIN, rồi mới nhất. */
function buildMarket(cls: readonly ClsRow[], snaps: readonly SnapRow[], child: readonly ChildRow[], ourAsins: Set<string>, ourParents: Set<string | null>): { market: MarketAsin[]; dropped: number } {
  const latest = new Map<string, ClsRow>();
  for (const c of cls) {
    const prev = latest.get(c.asin);
    if (!prev || c.updated_at > prev.updated_at) latest.set(c.asin, c);
  }
  const own = (s: SnapRow) => (s.source === "xray" || s.sales_source === "asin_child" ? 1 : 0);
  const snapBy = new Map<string, SnapRow>();
  for (const s of snaps) {
    const prev = snapBy.get(s.asin);
    if (!prev || own(s) > own(prev) || (own(s) === own(prev) && s.snapshot_date > prev.snapshot_date)) snapBy.set(s.asin, s);
  }
  const extra = new Map<string, { reviews: number | null; age: number | null; price: number | null }>();
  // Mới trước: review, giá, tuổi lấy của lần quét gần nhất có số
  for (const s of [...snaps].sort((a, b) => +b.snapshot_date - +a.snapshot_date)) {
    // Dòng Xray thiếu review / tuổi → lấy từ dòng quét
    const e = extra.get(s.asin) ?? { reviews: null, age: null, price: null };
    const days = num(s.available_days);
    e.reviews ??= num(s.reviews);
    e.price ??= num(s.price);
    e.age ??= days == null ? null : days + Math.round((Date.now() - new Date(s.snapshot_date).getTime()) / 86_400_000);
    extra.set(s.asin, e);
  }
  const childBy = new Map(child.map((c) => [c.asin, c]));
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
  return { market, dropped };
}

const newestDay = (snaps: ReadonlyArray<{ snapshot_date: Date }>) => {
  const newest = snaps.reduce<Date | null>((d, s) => (!d || new Date(s.snapshot_date) > d ? new Date(s.snapshot_date) : d), null);
  return newest ? newest.toLocaleDateString("en-CA") : null;
};
const vnHour = () => Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: "Asia/Ho_Chi_Minh" }).format(new Date()));

/** Trong giờ làm việc (7h–22h) chỉ tải phần mới từ lần trước; ngoài giờ thì tải lại hết. */
async function sync() {
  mkdirSync(join(ROOT, "_market"), { recursive: true });
  const busy = vnHour() >= 7 && vnHour() < 22;
  if (busy && existsSync(MARKET_FILE) && existsSync(KW_FILE)) return syncNew();
  if (busy && !args.includes("--het")) throw new Error("Máy chưa có số thị trường, mà tải hết thì quét nguyên bảng trên server: chạy ngoài 7h–22h.");
  const [cls, snaps, child, kws, ours] = await Promise.all([
    sql<ClsRow[]>`SELECT asin, lower(classification->>'niche') AS niche, lower(classification->>'productType') AS pt,
          classification->>'material' AS material, classification->>'form' AS form, left(title, 160) AS title, updated_at
        FROM niche_asin_classifications WHERE classification->>'production' = 'pod'`,
    sql<SnapRow[]>`SELECT asin, source, monthly_sales, sales_source, price, reviews, variations, available_days, snapshot_date
        FROM market_asin_snapshots WHERE snapshot_date > CURRENT_DATE - 60 AND monthly_sales > 0`,
    sql<ChildRow[]>`SELECT asin, child_sales, parent_asin FROM niche_asin_child_sales WHERE status = 'done' AND child_sales IS NOT NULL`,
    sql`SELECT keyword_norm, search_volume, search_volume_trend, competing_products, fetched_at::date::text AS d
        FROM keyword_search_volumes WHERE marketplace = 'US' AND search_volume > 0 AND source LIKE 'helium10%'`,
    ourList(),
  ]);
  // Hàng của team (mọi store) không phải bằng chứng thị trường: bỏ cả ASIN lẫn biến thể cùng listing
  const ourParents = new Set(child.filter((c) => c.parent_asin && ours.has(c.asin)).map((c) => c.parent_asin));
  const { market, dropped } = buildMarket(cls, snaps, child, ours, ourParents);
  writeFileSync(MARKET_FILE, JSON.stringify(market));
  // Ngày của số mới nhất, không phải ngày tải: nguồn có thể là DB cũ hơn
  writeFileSync(META_FILE, JSON.stringify({ marketDate: newestDay(snaps) }));
  writeFileSync(KW_FILE, JSON.stringify(kws.map((k) => [k.keyword_norm, Number(k.search_volume), num(k.search_volume_trend), num(k.competing_products), k.d])));
  console.log(`Thị trường: ${fmt(market.length)} ASIN POD có số bán (60 ngày), đã bỏ ${fmt(dropped)} ASIN của team · kho H10: ${fmt(kws.length)} keyword`);
}

const ourList = async () => new Set((await sql<{ asin: string }[]>`SELECT asin FROM accounting_sku_master WHERE asin <> '' UNION SELECT asin FROM accounting_sku_master_fbm WHERE asin <> ''`)
  .map((o) => o.asin.trim().toUpperCase()));

/** Tải lại các ASIN và từ khoá có số mới từ lần tải trước, theo chỉ mục, từng 4.000 ASIN: mỗi truy vấn vài trăm ms. */
async function syncNew() {
  const meta = existsSync(META_FILE) ? JSON.parse(readFileSync(META_FILE, "utf8")) as { marketDate: string | null } : null;
  // Lùi một ngày: số của ngày cuối có thể còn được ghi thêm sau lần tải trước
  const back = (d: Date) => new Date(d.getTime() - 864e5).toISOString().slice(0, 10);
  const since = back(meta?.marketDate ? new Date(meta.marketDate) : statSync(MARKET_FILE).mtime);
  const days = await sql<{ asin: string }[]>`SELECT DISTINCT asin FROM market_asin_snapshots WHERE snapshot_date >= ${since}`;
  const market = new Map(loadMarket().map((a) => [a.asin, a]));
  const before = market.size;
  const ours = await ourList();
  const ourParents = new Set((await sql<{ parent_asin: string }[]>`SELECT DISTINCT parent_asin FROM niche_asin_child_sales WHERE asin = ANY(${Array.from(ours)}) AND parent_asin IS NOT NULL`).map((r) => r.parent_asin as string | null));
  let newest = meta?.marketDate ?? null;
  let pod = 0; let sold = 0;
  for (let i = 0; i < days.length; i += 4000) {
    const asins = days.slice(i, i + 4000).map((d) => d.asin);
    const [cls, snaps, child] = await Promise.all([
      sql<ClsRow[]>`SELECT asin, lower(classification->>'niche') AS niche, lower(classification->>'productType') AS pt,
          classification->>'material' AS material, classification->>'form' AS form, left(title, 160) AS title, updated_at
        FROM niche_asin_classifications WHERE asin = ANY(${asins}) AND classification->>'production' = 'pod'`,
      sql<SnapRow[]>`SELECT asin, source, monthly_sales, sales_source, price, reviews, variations, available_days, snapshot_date
        FROM market_asin_snapshots WHERE asin = ANY(${asins}) AND snapshot_date > CURRENT_DATE - 60 AND monthly_sales > 0`,
      sql<ChildRow[]>`SELECT asin, child_sales, parent_asin FROM niche_asin_child_sales WHERE asin = ANY(${asins}) AND status = 'done' AND child_sales IS NOT NULL`,
    ]);
    const { market: part } = buildMarket(cls, snaps, child, ours, ourParents);
    pod += new Set(cls.map((c) => c.asin)).size;
    sold += part.length;
    for (const a of asins) market.delete(a);
    for (const a of part) market.set(a.asin, a);
    const day = newestDay(snaps);
    if (day && (!newest || day > newest)) newest = day;
  }
  const kws = await sql`SELECT keyword_norm, search_volume, search_volume_trend, competing_products, fetched_at::date::text AS d
    FROM keyword_search_volumes WHERE fetched_at >= ${since} AND marketplace = 'US' AND search_volume > 0 AND source LIKE 'helium10%'`;
  const words = new Map(loadKeywords().map((k) => [k[0], k]));
  for (const k of kws) words.set(k.keyword_norm, [k.keyword_norm, Number(k.search_volume), num(k.search_volume_trend), num(k.competing_products), k.d]);
  writeFileSync(MARKET_FILE, JSON.stringify(Array.from(market.values())));
  writeFileSync(META_FILE, JSON.stringify({ marketDate: newest }));
  writeFileSync(KW_FILE, JSON.stringify(Array.from(words.values())));
  console.log(`Tải phần mới từ ${since}: ${fmt(days.length)} ASIN có số mới, ${fmt(pod)} là POD, ${fmt(sold)} dùng được · thị trường ${fmt(before)} → ${fmt(market.size)} ASIN, tới ${newest} · kho H10 ${fmt(words.size)} keyword`);
}

function readCache<T>(file: string): T {
  if (!existsSync(file)) throw new Error("Chưa có số thị trường trên máy — chạy: bash scripts/rnd-store.sh sync");
  const days = (Date.now() - statSync(file).mtimeMs) / 86_400_000;
  if (days > 7) console.warn(`(Số thị trường đã ${Math.round(days)} ngày — nên chạy sync lại)`);
  return JSON.parse(readFileSync(file, "utf8")) as T;
}
const loadMarket = () => readCache<MarketAsin[]>(MARKET_FILE);
const CUSTOM_FILE = join(ROOT, "_market", "fbm-ca-nhan.json");
/** ASIN của hàng FBM có personalized / custom trong các ASIN đưa vào. Nhớ lại trên máy; mẫu cá nhân hoá mà DB chưa rõ kênh thì không tính, lần sau hỏi lại. */
async function fbmCustom(asins: string[]): Promise<Set<string>> {
  const known: Record<string, 0 | 1> = existsSync(CUSTOM_FILE) ? JSON.parse(readFileSync(CUSTOM_FILE, "utf8")) : {};
  const ask = Array.from(new Set(asins)).filter((a) => known[a] == null);
  for (let i = 0; i < ask.length; i += 4000) {
    const part = ask.slice(i, i + 4000);
    const rows = await sql<{ asin: string; title: string | null; labelled: boolean }[]>`
      SELECT asin, max(title) AS title, bool_or(COALESCE(classification->>'personalized', '') = 'true') AS labelled FROM niche_asin_classifications WHERE asin = ANY(${part}) GROUP BY 1`;
    const custom = rows.filter((r) => isCustom(r.title, r.labelled)).map((r) => r.asin);
    for (const r of rows) if (!custom.includes(r.asin)) known[r.asin] = 0;
    const kinds = custom.length ? await sql<{ asin: string; fbm: boolean }[]>`
      SELECT asin, count(*) FILTER (WHERE business_model = 'POD-FBM') * 2 > count(*) AS fbm FROM niche_research_items
      WHERE asin = ANY(${custom}) AND business_model LIKE 'POD%' AND business_model IN ('POD-FBA', 'POD-FBM') GROUP BY 1` : [];
    for (const k of kinds) known[k.asin] = k.fbm ? 1 : 0;
  }
  if (ask.length) writeFileSync(CUSTOM_FILE, JSON.stringify({ ...(existsSync(CUSTOM_FILE) ? JSON.parse(readFileSync(CUSTOM_FILE, "utf8")) : {}), ...known }));
  return new Set(asins.filter((a) => known[a] === 1));
}
/** Kho mẫu mà --store được tham khảo: mục FBM chỉ xem hàng FBM cá nhân hoá, còn lại xem hết. */
async function loadSamples(): Promise<MarketAsin[]> {
  const market = loadMarket();
  if (!isFbmStore(opt("store") ?? "")) return market;
  const keep = await fbmCustom(market.map((a) => a.asin));
  return market.filter((a) => keep.has(a.asin));
}
const loadKeywords = () => readCache<Array<[string, number, number | null, number | null, string]>>(KW_FILE);

// ---------- H10 ----------

async function keywordInfo(raw: string[]): Promise<KeywordInfo[]> {
  const norms = Array.from(new Set(raw.map(normalizeKeyword).filter(Boolean)));
  if (!norms.length) return [];
  const [vol, months] = await Promise.all([
    // to_jsonb: DB chưa chạy migration 278 (thiếu cột iq_score) thì ra null chứ không lỗi
    sql`SELECT keyword_norm, search_volume, search_volume_trend, competing_products, (to_jsonb(v)->>'iq_score')::int AS iq, fetched_at::date::text AS d FROM keyword_search_volumes v
        WHERE marketplace = 'US' AND keyword_norm = ANY(${norms}) AND source LIKE 'helium10%'`,
    sql`SELECT keyword_norm, source, to_char(month, 'YYYY-MM') AS month, search_volume FROM keyword_volume_monthly
        WHERE marketplace = 'US' AND source IN ('sellersprite', ${H10_HISTORY_SOURCE}) AND keyword_norm = ANY(${norms}) ORDER BY month`,
  ]);
  const by = new Map(vol.map((v) => [v.keyword_norm, v]));
  const series = (keyword: string, source: string) => months.filter((m) => m.keyword_norm === keyword && m.source === source).map((m) => ({ month: m.month as string, volume: Number(m.search_volume) }));
  return norms.map((keyword) => {
    const v = by.get(keyword);
    const volume = num(v?.search_volume);
    return {
      keyword, volume: volume && volume > 0 ? volume : null, trend: num(v?.search_volume_trend), competing: num(v?.competing_products),
      fetchedAt: v?.d ?? null, iq: num(v?.iq) ?? iqOf(volume, num(v?.competing_products)),
      months: series(keyword, "sellersprite"), history: series(keyword, H10_HISTORY_SOURCE),
    };
  });
}

/** Số vừa tra ghi luôn vào bản trên máy, để lệnh quet dùng được ngay mà không phải sync lại. */
function rememberKeywords(found: Array<{ keyword: string; search_volume?: number | null; competing_products?: number | null }>) {
  if (!existsSync(KW_FILE)) return;
  const by = new Map(loadKeywords().map((k) => [k[0], k]));
  const date = new Date().toISOString().slice(0, 10);
  for (const k of found) if ((k.search_volume ?? 0) > 0) by.set(normalizeKeyword(k.keyword), [normalizeKeyword(k.keyword), k.search_volume!, null, num(k.competing_products), date]);
  writeFileSync(KW_FILE, JSON.stringify(Array.from(by.values())));
}

/** Tra Magnet cho keyword chưa có số — mỗi keyword 1 lượt quota, tối đa `limit` lượt; lưu cả keyword liên quan vào kho chung. */
async function magnet(keywords: string[], limit: number) {
  process.env.DATABASE_URL = url;
  const { mineHelium10Keywords } = await import("../lib/helium10-playwright");
  const { upsertVolumes } = await import("../lib/ppc/search-volume");
  const { getDatabaseClient } = await import("../lib/db");
  const write = await getDatabaseClient();
  // Mỗi lượt trả về cả từ liên quan: từ nào đã có số nhờ lượt trước thì khỏi tốn thêm lượt
  const found = new Set<string>();
  let used = 0;
  for (const keyword of keywords) {
    if (used >= limit) break;
    if (found.has(normalizeKeyword(keyword))) continue;
    used++;
    try {
      const res = await mineHelium10Keywords({ account: "xray", keyword, marketplace: "US", limit: 1000, directApiOnly: true });
      await upsertVolumes(write, "US", "helium10_magnet", res.keywords);
      rememberKeywords(res.keywords);
      for (const k of res.keywords) if ((k.search_volume ?? 0) > 0) found.add(normalizeKeyword(k.keyword));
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
  const shown = rows.slice(0, limit);
  const titles = await loadTitles(store.base, shown.map((p) => p.sku));
  line("sku", "kênh", "ngách (nhãn Bảng mã)", "phôi", "kết luận", "trạng thái Bảng mã", "listing", "bán", "lãi$", "lãi/cái", "ROI", "giá", "bán 3 tháng", "lãi 3 tháng", `bán ${YEAR - 1}`, "tên thật trên Amazon");
  for (const p of shown) {
    const t = p.totals;
    line(p.sku, p.channel, p.niche, p.phoi, VERDICT_VI[p.verdict], p.status ?? "", p.listing ?? "?", fmt(t.q), fmt(t.profit), fmt(t.perItem, 2), pct(t.roi),
      fmt(t.price, 1), fmt(t.recentQ), fmt(t.recentProfit), fmt(p.lastYearQ ?? 0), titles.get(p.sku)?.slice(0, 90) ?? "(chưa có)");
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
    line("ngách", "phôi", "kênh", "SKU win/đã test", "SKU", "bán", "lãi$", "lãi/cái", "ROI", "giá", "bán 3 tháng", "lãi 3 tháng", `bán ${YEAR - 1}`);
    for (const p of rows.slice(0, limit)) {
      const t = p.totals;
      line(p.niche, p.phoi, p.channels.join("+"), `${p.winSkus}/${p.tested}`, p.skus.length, fmt(t.q), fmt(t.profit), fmt(t.perItem, 2), pct(t.roi),
        fmt(t.price, 1), fmt(t.recentQ), fmt(t.recentProfit), fmt(p.lastYearQ ?? 0));
    }
    if (rows.length > limit) console.log(`… còn ${rows.length - limit}`);
  };
  show("CẶP ĐANG WIN", pairs.filter((p) => p.verdict === "win"), 45);
  show("WIN NHƯNG ĐANG YẾU", pairs.filter((p) => p.verdict === "win_weak"), 15);
  show("CÓ LÃI, CHƯA WIN", pairs.filter((p) => p.verdict === "profit"), 20);
  show("LỖ / KHÔNG BÁN — đã thử, đừng gợi ý lại",
    pairs.filter((p) => p.verdict === "lose" || p.verdict === "no_sale").sort((a, b) => a.totals.profit - b.totals.profit || b.tested - a.tested), 50);
  show(`NĂM ${YEAR - 1} BÁN ĐƯỢC, NAY YẾU — khách từng mua: tìm hiểu vì sao tụt trước khi bỏ`, pairs.filter((p) => p.verdict === "past").sort((a, b) => (b.lastYearQ ?? 0) - (a.lastYearQ ?? 0)), 30);
  show("MỚI, CHƯA KẾT LUẬN — đang test", pairs.filter((p) => p.verdict === "new").sort((a, b) => b.totals.q - a.totals.q), 40);
}

async function imagesCommand() {
  const store = await storeOf();
  const { products } = await loadStore(store);
  const rows = pick(products).filter((p) => p.image).slice(0, Math.min(40, Number(opt("limit") ?? 20)));
  if (!rows.length) throw new Error("Không có sản phẩm khớp bộ lọc.");
  const out = join(store.dir, `images-${(opt("name") ?? "xem").replace(/[^a-z0-9-]/gi, "_")}.jpg`);
  const failed = await contactSheet(rows.map((p) => ({
    url: p.image!, line1: `${p.sku} · ${p.niche}`, line2: `${VERDICT_VI[p.verdict]} · ${fmt(p.totals.q)} cái · $${fmt(p.totals.profit)}`,
  })), out);
  console.log(`${rows.length} sản phẩm (${failed} không tải được ảnh) → ${out}`);
}

/** Ghép ảnh thành một tấm, mỗi ô hai dòng chữ. Trả về số ảnh không tải được. */
async function contactSheet(items: Array<{ url: string; line1: string; line2: string }>, out: string): Promise<number> {
  const sharp = (await import("sharp")).default;
  const key = process.env.TRELLO_API_KEY;
  const token = process.env.TRELLO_TOKEN;
  const W = 260;
  const H = 260;
  const LABEL = 46;
  const COLS = 5;
  const xml = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  let failed = 0;
  const cells = await Promise.all(items.map(async (p, i) => {
    const left = (i % COLS) * W;
    const top = Math.floor(i / COLS) * (H + LABEL);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${LABEL}"><text x="6" y="18" font-size="12" font-family="Arial">${xml(p.line1.slice(0, 38))}</text><text x="6" y="36" font-size="12" font-family="Arial" fill="#555">${xml(p.line2)}</text></svg>`;
    const label = { input: Buffer.from(svg), left, top: top + H };
    try {
      const trello = /(^|\.)trello\.com$/.test(new URL(p.url).hostname);
      const headers: Record<string, string> = trello && key && token ? { Authorization: `OAuth oauth_consumer_key="${key}", oauth_token="${token}"` } : {};
      const res = await fetch(p.url, { signal: AbortSignal.timeout(20_000), headers });
      if (!res.ok) throw new Error(String(res.status));
      const input = await sharp(Buffer.from(await res.arrayBuffer())).resize(W - 8, H - 8, { fit: "contain", background: "#fff" }).jpeg().toBuffer();
      return [{ input, left: left + 4, top: top + 4 }, label];
    } catch {
      failed += 1;
      return [label];
    }
  }));
  await sharp({ create: { width: W * COLS, height: Math.ceil(items.length / COLS) * (H + LABEL), channels: 3, background: "#fff" } })
    .composite(cells.flat()).jpeg({ quality: 82 }).toFile(out);
  return failed;
}

/** Mở trang 1 Amazon như khách: ngách này trên trang đầu đã kín chưa. Dữ liệu quét đếm thiếu nên ý "ít người bán" phải qua bước này. */
async function pageOneCommand() {
  const queries = Array.from(new Set(phrases().map(normalizeKeyword).filter(Boolean)));
  if (!queries.length) throw new Error('Cần --kw="a;b".');
  const pages = loadPages();
  const date = new Date().toISOString().slice(0, 10);
  const { fetchAmazonSearchFast } = await import("../lib/niche-research/amazon-search");
  await fetchAmazonSearchFast(queries, {
    pages: 1, concurrency: 2,
    onPage: (query, hits) => {
      if (!hits.length) return;
      pages[query] = { date, hits: hits.map(({ asin, title, priceText, image, sponsored, position, boughtText }) => ({ asin, title, priceText, image, sponsored, position, bought: parseBoughtPastMonth(boughtText) })) };
      // Hai agent có thể cùng mở trang 1: đọc lại file rồi mới ghi thêm, không đè mất trang của agent kia
      writeFileSync(PAGE_FILE, JSON.stringify({ ...loadPages(), [query]: pages[query] }));
    },
  });
  for (const q of queries) {
    if (!pages[q]) { line(q, "không đọc được"); continue; }
    const about = opt("text") ?? nicheWords(q);
    const p = pageOneOf(q, pages[q].date, pages[q].hits, { text: about, not: opt("not"), pt: PHOI_MARKET.find((m) => m.say.some((s) => matcher(s)(q)))?.pt.join("|") });
    line(q, `${p.onNiche}/${p.total} ô đúng ngách và đúng món (đếm chữ "${about}")`, pages[q].hits.filter((h) => !h.sponsored).slice(0, 5).map((h) => `${h.priceText} ${h.title.slice(0, 50)}`).join(" ‖ "));
  }
}

/** Ảnh mẫu bán chạy của người khác: lấy từ dữ liệu quét, thêm các ô trang 1 (--page) mà dữ liệu quét chưa có. */
async function lookCommand() {
  if (!opt("text")) throw new Error("Cần --text.");
  const filter = { pt: opt("pt"), text: opt("text"), not: opt("not") };
  const limit = Math.min(30, Number(opt("limit") ?? 15));
  const top = oneProductEach(filterMarket(await loadSamples(), filter)).slice(0, limit);
  const match = matcher(filter.text!);
  const onPage = opt("page") ? (loadPages()[normalizeKeyword(opt("page")!)]?.hits ?? []).filter((h) => !h.sponsored && match(h.title)) : [];
  const fbmOnly = isFbmStore(opt("store") ?? "") ? await fbmCustom(onPage.map((h) => h.asin)) : null;
  const hits = onPage.filter((h) => !fbmOnly || fbmOnly.has(h.asin));
  const rows = await sql<{ asin: string; image: string | null }[]>`
    SELECT DISTINCT ON (asin) asin, COALESCE(NULLIF(data->'hit'->>'image', ''), data->'metrics'->>'image') AS image
    FROM niche_research_items WHERE asin = ANY(${top.map((a) => a.asin)}) ORDER BY asin`;
  const image = new Map(rows.map((r) => [r.asin, r.image]));
  const known = new Set(top.flatMap((a) => [a.asin, a.parent]));
  const items = [
    ...top.map((a) => ({ url: image.get(a.asin) ?? "", line1: `${a.asin} · ${a.material}`, line2: `${fmt(a.sales)}/tháng · $${a.price ?? "?"} · ${fmt(a.reviews)} review`, title: a.title })),
    ...hits.filter((h) => !known.has(h.asin)).slice(0, limit).map((h) => ({ url: h.image, line1: `${h.asin} · trang 1`, line2: `ô ${h.position} · ${h.priceText}`, title: h.title })),
  ];
  if (!items.length) throw new Error(fbmOnly ? "Chưa có mẫu FBM cá nhân hoá nào khớp bộ lọc." : "Không có mẫu khớp bộ lọc.");
  const out = join(ROOT, "_market", `soi-${(opt("name") ?? "xem").replace(/[^a-z0-9-]/gi, "_")}.jpg`);
  const failed = await contactSheet(items, out);
  for (const i of items) line(i.line1, i.line2, i.title.slice(0, 90));
  console.log(`${items.length} mẫu (${failed} không tải được ảnh) → ${out}`);
}

async function praiseCommand() {
  const asked = list(opt("asins")).slice(0, 25);
  if (!asked.length) throw new Error("Cần --asins=A,B.");
  const fbmOnly = isFbmStore(opt("store") ?? "") ? await fbmCustom(asked) : null;
  const asins = asked.filter((a) => !fbmOnly || fbmOnly.has(a));
  if (asins.length < asked.length) console.log(`Bỏ ${asked.filter((a) => !asins.includes(a)).join(", ")}: không phải hàng FBM cá nhân hoá, hoặc chưa rõ kênh.`);
  if (!asins.length) return;
  const { readCustomersSay } = await import("../lib/niche-research/amazon-reviews");
  await readCustomersSay(asins, (c) => {
    console.log(`\n== ${c.asin} | ${c.price} | ${c.rating} sao | ${c.reviews} | ${c.title.slice(0, 90)}\n${c.summary || "(chưa có mục Customers say)"}`);
    for (const a of c.aspects) console.log(`  ${a.name}: khen ${a.positive}, chê ${a.negative}${a.negative ? ` — ${a.quotes.map((q) => `“${q}”`).join(" ")}` : ""}`);
  });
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

/** Tên store bên quảng cáo khác bên kế toán. */
const PPC_NAME: Record<string, string> = { WARMSTOREY: "HSOSTORE" };
const BOUGHT_DAYS = 60;
/** Bảng tổng hợp sẵn theo store và khung ngày (có index), không quét bảng quảng cáo thô. */
async function loadBought(store: Pick<RndStore, "baseName" | "dir">, products: ProductResult[]): Promise<{ terms: BoughtTerm[]; missed: number; to: string | null }> {
  const rows = await daily(join(store.dir, `mua-${BOUGHT_DAYS}.json`), async () => (await sql<(BoughtRow & { at: string })[]>`
    SELECT upper(k.sku) AS sku, k.customer_search_term AS term, k.orders::int AS orders, k.clicks::int AS clicks, k.spend::float8 AS spend, k.sales::float8 AS sales, k.updated_at::date::text AS at
    FROM ppc_sale_kw_summary k JOIN ppc_stores p ON p.id = k.store_id
    WHERE p.name = ${PPC_NAME[store.baseName] ?? store.baseName} AND k.days_window = ${BOUGHT_DAYS} AND k.orders > 0`).map((r) => ({ ...r })));
  return { ...boughtTerms(rows, products), to: rows.map((r) => r.at).sort().at(-1) ?? null };
}

/** Câu khách gõ rồi mua: bằng chứng mạnh nhất store có, vì người gõ đã trả tiền. */
async function boughtCommand() {
  const store = await storeOf();
  const { products } = await loadStore(store);
  const { terms, missed, to } = await loadBought(store, pick(products));
  const all = terms.reduce((s, t) => s + t.orders, 0);
  const off = args.includes("--lac");
  const rows: Array<BoughtTerm & { word?: string; said?: string[] }> = off ? otherNiches(terms) : terms;
  console.log(`${store.name} · ${fmt(all)} đơn từ quảng cáo trong ${BOUGHT_DAYS} ngày tới ${to ?? "?"} · ${terms.length} câu${missed && !opt("phoi") && !opt("niche") && !opt("skus") ? ` · ${fmt(missed)} đơn của SKU ${store.channel ? "kênh khác hoặc " : ""}không có trong Bảng mã, không tính` : ""}`);
  const month = Number(to?.slice(5, 7));
  if (month >= 11 || month <= 2) console.log("(!) Khung ngày này dính mùa Giáng sinh: câu có ornament, christmas cao hơn ngày thường nhiều lần.");
  if (off) console.log("Khách gõ chữ khác tên ngách của mẫu mà vẫn mua. Đọc từng dòng: ngách mới, hay chỉ là cách gọi khác của ngách cũ?");
  line(...(off ? ["chữ lạ", "các câu đã gõ"] : ["câu khách gõ"]), "đơn", "bấm", "tỷ lệ mua", "quảng cáo/doanh số", "phôi", "ngách của mẫu đã mua");
  for (const t of rows.slice(0, Number(opt("limit") ?? 60))) {
    line(...(off ? [t.word, `${t.said!.slice(0, 3).join("; ")}${t.said!.length > 3 ? ` (+${t.said!.length - 3} câu)` : ""}`] : [t.term]), t.orders, t.clicks, t.orders > t.clicks ? "? (đơn nhiều hơn bấm)" : pct(t.clicks ? t.orders / t.clicks : null), pct(t.sales ? t.spend / t.sales : null), t.phoi, t.niches.slice(0, 3).join(", "));
  }
}

/** Tồn kho và mẫu nào hết hàng: hỏi ở đây trước khi viết "ngừng bán", "hết khách" hay "có lẽ hết hàng". */
/** Tính lại tồn kho cho mọi store đã có báo cáo rồi ghi cho app. Lần lượt từng store, một store hỏng không chặn store sau. */
async function dailyStockCommand() {
  const done = new Set((await sql<{ id: string }[]>`SELECT DISTINCT store_id AS id FROM rnd_store_reports`).map((r) => r.id));
  const stores = (await rndStores()).filter((s) => done.has(s.id) && s.channel !== "FBM");
  const write = postgres(url, { max: 1, connect_timeout: 20 });
  try {
    for (const s of stores) {
      try {
        const store = { ...s, dir: join(ROOT, s.name) };
        mkdirSync(store.dir, { recursive: true });
        rmSync(join(store.dir, "ton-kho-ngay.json"), { force: true });
        const { products, stock } = await loadStore(store);
        const asOf = [...stock.values()].map((x) => x.asOf).sort().at(-1);
        if (!asOf) { console.log(`${s.name}: chưa có dữ liệu tồn kho`); continue; }
        const groups = new Map<string, StockPace[]>();
        for (const p of products) { const x = stock.get(p.sku.toUpperCase()); if (x) groups.set(stockKey(p), [...(groups.get(stockKey(p)) ?? []), x]); }
        const notes = Object.fromEntries([...groups].map(([key, list]) => [key, stockNote(list)] as const).filter(([, note]) => note));
        const live: LiveStock = { alerts: stockAlerts(products, stock), notes };
        await write`INSERT INTO rnd_store_stock (store_id, as_of, data) VALUES (${s.id}, ${asOf}, ${write.json(JSON.parse(JSON.stringify(live)))})
          ON CONFLICT (store_id) DO UPDATE SET as_of = EXCLUDED.as_of, data = EXCLUDED.data, updated_at = NOW()`;
        console.log(`${s.name}: số kho ngày ${asOf}, ${live.alerts.length} mẫu hết hoặc sắp hết`);
      } catch (error) {
        console.error(`(!) ${s.name}: ${error instanceof Error ? error.message : error}`);
        process.exitCode = 1;
      }
    }
  } finally {
    await write.end({ timeout: 2 });
  }
}

async function stockCommand() {
  const store = await storeOf();
  const { products, stock } = await loadStore(store);
  if (!stock.size) return console.log(`${store.name} chưa có dữ liệu tồn kho.`);
  const cols = (s: StockPace) => [s.on, s.held, s.inbound, s.neverSince ? `chưa có hàng lần nào (số tồn từ ${s.neverSince})` : stockState(s), s.sold30, s.usual ?? "chưa biết", s.gaps.map(([a, b]) => `${a.slice(5)}→${b.slice(5)}`).join(", ")];
  const head = ["SKU", "ngách × phôi", "kết quả", "bán được ngay", "đang giữ", "đang về", "kho", "bán 30 ngày", "tháng thường", "các đợt hết hàng trước đó"];
  const vi = new Map(products.map((p) => [p.sku, `${VERDICT_VI[p.verdict]}${/hủy/i.test(p.status ?? "") ? " (ghi Hủy)" : ""}`]));
  const asOf = [...stock.values()].map((x) => x.asOf).sort().at(-1);
  console.log(`${store.name} · tồn tới ${asOf} (FBA + AWD). "Bán 30 ngày" của mẫu đã hết là 30 ngày trước khi hết; số ngày còn đủ bán tính theo tháng thường (sau 24/12), không theo nhịp Noel. Dịp một lần đã qua thì đừng nhập lại dù có tên ở đây.`);
  if (opt("phoi") || opt("niche") || opt("skus")) {
    const rows = pick(products).flatMap((p) => { const s = stock.get(p.sku.toUpperCase()); return s ? [{ p, s }] : []; }).sort((a, b) => b.s.sold30 - a.s.sold30);
    line(...head);
    for (const { p, s } of rows.slice(0, Number(opt("limit") ?? 80))) line(p.sku, `${p.niche} × ${p.phoi}`, vi.get(p.sku), ...cols(s));
    return;
  }
  const alerts = stockAlerts(products, stock);
  for (const [kind, title] of [["now", `Nên nhập ngay: hết, hoặc còn dưới ${LOW_DAYS} ngày bán`], ["next", "Hết trước Noel, chỉ mới thấy bán cuối năm: mùa sau nhập nhiều hơn"]] as const) {
    const list = alerts.filter((x) => x.kind === kind);
    console.log(`\n${title} (${list.length} mẫu)`);
    line(...head);
    for (const x of list) line(x.sku, `${x.niche} × ${x.phoi}`, vi.get(x.sku), ...cols(x));
  }
}

/** Nhịp bán từng tháng: đang lên hay tàn, bán quanh năm hay một mùa, lãi có phải nhờ đốt quảng cáo không, khách có trả lại nhiều không. */
async function rhythmCommand() {
  const store = await storeOf();
  const { products, lastMonth, lastYear } = await loadStore(store);
  const by = opt("by") ?? "niche";
  if (by !== "niche" && by !== "phoi" && by !== "sku") throw new Error("--by=niche|phoi|sku");
  const chosen = pick(products);
  const money = new Map((await sql<{ sku: string; ads: number; back: number }[]>`
    SELECT sku, sum(abs(ads_fee))::float8 AS ads, sum(abs(return_amount))::float8 AS back FROM (
      SELECT sku, ads_fee, return_amount FROM accounting_sku_monthly WHERE store_id = ${store.base} AND year = ${YEAR} AND ${store.channel !== "FBM"}
      UNION ALL SELECT sku, ads_fee, return_amount FROM accounting_fbm_sku_monthly WHERE store_id = ${store.base} AND year = ${YEAR} AND ${store.channel !== "FBA"}) x GROUP BY sku`).map((r) => [r.sku, r]));
  const before = new Map<string, number[]>();
  for (const r of lastYear) { const m = before.get(r.sku) ?? Array<number>(12).fill(0); m[r.month - 1] += r.q; before.set(r.sku, m); }
  const groups = new Map<string, { q: number[]; old: number[]; revenue: number; closed: number; profit: number; skus: Set<string>; first: string }>();
  for (const p of chosen) {
    const key = by === "sku" ? `${p.sku} (${p.niche} × ${p.phoi})` : by === "phoi" ? p.phoi : `${p.niche} × ${p.phoi}`;
    const g = groups.get(key) ?? { q: Array<number>(12).fill(0), old: Array<number>(12).fill(0), revenue: 0, closed: 0, profit: 0, skus: new Set<string>(), first: "9999" };
    for (const m of p.months) { g.q[m.month - 1] += m.q; g.revenue += m.revenue; g.closed += m.open ? 0 : m.revenue; g.profit += m.profit; }
    if (!g.skus.has(p.sku)) before.get(p.sku)?.forEach((q, i) => { g.old[i] += q; });
    g.skus.add(p.sku);
    if (p.listing && p.listing < g.first) g.first = p.listing;
    groups.set(key, g);
  }
  const rows = Array.from(groups).filter(([, g]) => g.revenue > 0 || g.old.some((q) => q > 0)).sort((a, b) => b[1].profit - a[1].profit);
  console.log(`${store.name} · số bán T1–T${lastMonth}/${YEAR} · in ${Math.min(rows.length, Number(opt("limit") ?? 40))}/${rows.length}. Tháng trước ngày lên kệ là 0 vì chưa có hàng, không phải vì hết khách. Quảng cáo và trả hàng chỉ tính các tháng đã chốt sổ.`);
  line(by === "sku" ? "SKU" : by, "lên kệ sớm nhất", ...Array.from({ length: lastMonth }, (_, i) => `T${i + 1}`), `${YEAR - 1} theo tháng (T1 tới T12)`, "lãi$", "quảng cáo/doanh thu", "trả hàng/doanh thu");
  for (const [name, g] of rows.slice(0, Number(opt("limit") ?? 40))) {
    const sum = (key: "ads" | "back") => Array.from(g.skus).reduce((s, sku) => s + (money.get(sku)?.[key] ?? 0), 0);
    line(name, g.first === "9999" ? "?" : g.first, ...g.q.slice(0, lastMonth), g.old.some((q) => q > 0) ? g.old.join(" ") : "chưa bán", fmt(g.profit), pct(g.closed ? sum("ads") / g.closed : null), pct(g.closed ? sum("back") / g.closed : null));
  }
}

async function marketCommand() {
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
  const fbm = isFbmStore(opt("store") ?? "");
  const shown = fbm ? marketStat(filterMarket(await loadSamples(), { pt: opt("pt"), material: opt("material"), niche: opt("niche"), text: opt("text") }), 12) : all;
  console.log(fbm ? `\nSố ở trên đếm mọi kênh. Mẫu FBM cá nhân hoá để tham khảo: ${shown.listings} listing, ${shown.strong} listing bán ≥ ${STRONG_SALES}/tháng, giá mẫu bán tốt $${fmt(shown.medianStrongPrice, 2)}` : "\nMẫu bán nhiều nhất:");
  line("asin", "bán/tháng (nguồn)", "giá", "review", "tuổi ngày", "phôi", "ngách", "tiêu đề");
  for (const a of shown.top) line(a.asin, `${fmt(a.sales)} (${a.basis})`, a.price ?? "?", a.reviews ?? "?", a.age ?? "?", `${a.material} ${a.pt}`, a.niche, a.title.slice(0, 90));
}

function keywordCommand() {
  if (!opt("has")) throw new Error('Cần --has="chữ chữ|chữ".');
  const match = matcher(opt("has")!);
  const rows = loadKeywords().filter((k) => match(k[0])).sort((a, b) => b[1] - a[1]);
  console.log(`${rows.length} keyword trong kho H10`);
  line("keyword", "lượt tìm/tháng", "đà %", "sản phẩm cạnh tranh", "ngày tra");
  for (const k of rows.slice(0, Number(opt("limit") ?? 40))) line(k[0], fmt(k[1]), k[2] ?? "—", fmt(k[3]), k[4]);
}

/** Khe: có người tìm mà còn ít người bán. */
function slotCommand() {
  if (!opt("pt")) throw new Error("Cần --pt.");
  const match = opt("has") ? matcher(opt("has")!) : null;
  const slots = thinSlots(loadMarket(), loadKeywords(), opt("pt")!, Number(opt("min") ?? 400)).filter((s) => (!match || match(s.keyword)) && !ipRiskOf(s.keyword));
  console.log(`${slots.length} khe dưới ${CROWD_LIMIT} mẫu`);
  line("câu khách gõ", "lượt tìm lúc tra", "mẫu trên Amazon", `mẫu bán ≥${STRONG_SALES}`);
  for (const s of slots.slice(0, Number(opt("limit") ?? 80))) line(s.keyword, fmt(s.volume), s.listings, s.strong);
}

/**
 * Lịch sử các cặp đã xét nằm ở DB server, cùng bảng với Làm / Bỏ của team, nên chạy ở máy nào cũng thấy cặp máy khác đã bỏ.
 * Kết nối riêng vì `sql` chỉ được đọc. markPairs không đè quyết định của team.
 */
async function withHistory<T>(store: { id: string }, run: (db: postgres.Sql, storeId: string) => Promise<T>): Promise<T> {
  const db = postgres(url, { max: 1, connect_timeout: 20, onnotice: () => undefined, connection: { statement_timeout: 30_000 } as never });
  try {
    return await run(db, store.id);
  } finally {
    await db.end({ timeout: 2 });
  }
}

/** Đọc file sup của team về máy. File đổi thì chạy lại; không đụng DB. */
async function supCommand() {
  const file = opt("file");
  if (file) {
    const { default: Excel } = await import("exceljs");
    const { default: Zip } = await import("jszip");
    // Google Sheets xuất ô có chữ định dạng kèm một đoạn chữ rỗng đứng trước, exceljs vấp ở đó: bỏ đoạn rỗng. Ảnh (hơn 80 MB) không dùng tới nên không nạp
    const zip = await Zip.loadAsync(readFileSync(file));
    const strings = zip.file("xl/sharedStrings.xml");
    if (strings) zip.file("xl/sharedStrings.xml", (await strings.async("string")).replace(/<si>\s*<t[^>]*(?:\/>|><\/t>)(?=\s*<r>)/g, "<si>"));
    zip.remove("xl/media");
    const book = new Excel.Workbook();
    await book.xlsx.load(await zip.generateAsync({ type: "arraybuffer" }));
    const tab = book.worksheets.find((w) => /sản phẩm/i.test(w.name) && /phôi/i.test(w.name));
    if (!tab) throw new Error(`File không có tab "Sản phẩm & Phôi" (có: ${book.worksheets.map((w) => w.name).join(", ")}).`);
    const table: unknown[][] = [];
    tab.eachRow((r) => { table.push(Array.from({ length: tab.columnCount }, (_, i) => { const c = r.getCell(i + 1); return c.value instanceof Date ? c.value : c.text; })); });
    const rows = readSupRows(table);
    if (!rows.length) throw new Error("Tab Sản phẩm & Phôi chưa có dòng nào.");
    mkdirSync(join(ROOT, "_market"), { recursive: true });
    writeFileSync(SUP_FILE, JSON.stringify({ file: file.split("/").at(-1), readAt: new Date().toISOString(), rows }, null, 1));
  }
  const rows = loadSups();
  if (!rows) throw new Error("Chưa có dữ liệu sup — thêm --file=<đường dẫn file Excel>.");
  line("sup", "phôi", "giá", "MOQ", "thời gian", "cân nặng", "kích thước", "trạng thái", "cập nhật");
  for (const r of rows) line(r.sup, r.name, r.price ?? "—", r.moq ?? "—", r.lead ?? "—", r.weight ?? "—", r.size ?? "chưa ghi", r.status ?? "—", r.updated ?? "—");
  const none = (key: keyof SupRow) => rows.filter((r) => r[key] == null).length;
  console.log(`${rows.length} dòng · thiếu giá ${none("price")} · thiếu MOQ ${none("moq")} · thiếu kích thước ${none("size")} · thiếu cân nặng ${none("weight")} · thiếu thời gian ${none("lead")}`);
}

/** Lô store đã nhập theo từng phôi. Chỉ store đang xét. */
async function loadLots(storeId: string, products: ProductResult[]): Promise<{ by: Map<string, PhoiLot[]>; trips: Array<{ phoi: string; days: number }> }> {
  const phoiOf = new Map(products.map((p) => [p.sku.toUpperCase(), p.phoi]));
  const rows = await sql<{ sku: string; sup: string; qty: number; price: number; landed: number | null; date: string | null; came: string | null }[]>`
    SELECT upper(trim(sku)) AS sku, sup, quantity AS qty, base_cost_per_unit::float8 AS price, final_basecost::float8 AS landed, NULLIF(ngay_request, '') AS date, NULLIF(ngay_den, '') AS came
    FROM accounting_inbound_shipments WHERE store_id = ${storeId} AND deleted_at IS NULL AND base_cost_per_unit > 0 AND quantity > 0 AND COALESCE(trim(sup), '') <> ''`;
  const by = new Map<string, PhoiLot[]>();
  const trips: Array<{ phoi: string; days: number }> = [];
  const iso = (v: string | null) => /^\d{4}-\d{2}-\d{2}/.exec(v ?? "")?.[0] ?? null;
  for (const { sku, came, ...r } of rows) {
    const phoi = phoiOf.get(sku);
    if (!phoi) continue;
    const [date, arrived] = [iso(r.date), iso(came)];
    by.set(phoi, [...(by.get(phoi) ?? []), { ...r, sup: supName(r.sup), date }]);
    const days = date && arrived ? Math.round((Date.parse(arrived) - Date.parse(date)) / 864e5) : -1;
    if (days >= 0 && Date.now() - Date.parse(date!) < 365 * 864e5) trips.push({ phoi, days });
  }
  return { by, trips };
}

/** Phí FBA và cân nặng từng SKU của mọi store. Của store khác chỉ đọc hai số này. */
const loadFees = () => sql<FeeRow[]>`
  SELECT s.name AS store, lower(trim(m.product_type)) AS phoi, m.amazon_fee::float8 AS fee, w.weight_lb::float8 AS lb
  FROM accounting_sku_master m JOIN stores s ON s.id = m.store_id LEFT JOIN accounting_product_weights w ON w.store_id = m.store_id AND w.fnsku = m.fnsku
  WHERE m.deleted_at IS NULL AND m.amazon_fee > 0 AND COALESCE(trim(m.product_type), '') <> ''`;

/** Tên phôi mỗi store đã làm, cả FBA lẫn FBM: để biết phôi của một ý đã có sẵn trong công ty chưa. Ngoài phí FBA ở trên thì chỉ đọc tên phôi của store khác. */
const loadOwners = async (): Promise<PhoiOwner[]> => [...await sql<PhoiOwner[]>`
  SELECT DISTINCT s.name AS store, lower(trim(m.product_type)) AS phoi FROM accounting_sku_master m JOIN stores s ON s.id = m.store_id WHERE m.deleted_at IS NULL AND COALESCE(trim(m.product_type), '') <> ''
  UNION SELECT DISTINCT s.name, lower(trim(m.product_type)) FROM accounting_sku_master_fbm m JOIN stores s ON s.id = m.store_id WHERE m.deleted_at IS NULL AND COALESCE(trim(m.product_type), '') <> ''`];

/** Báo Cáo Tháng (SKU Monthly) của một kênh, cả năm của từng SKU, đã chốt: đủ các khoản để chia ra mỗi cái lãi bao nhiêu. Phí Amazon ở đây là tiền trừ thật, không lấy mức chuẩn trên Bảng Mã. */
const loadSold = async (storeId: string, channel: Channel): Promise<Map<string, Sold>> => new Map((await sql<(Sold & { sku: string })[]>`
  SELECT upper(trim(sku)) AS sku, sum(quantity)::float8 AS q, sum(revenue)::float8 AS revenue, sum(COALESCE(amazon_fee_trans, 0) + COALESCE(amazon_fee_unrecognized, 0))::float8 AS amazon,
         sum(COALESCE(basecost, 0))::float8 AS base, sum(COALESCE(ads_fee, 0))::float8 AS ads, sum(profit)::float8 AS profit, max(month)::int AS to
  FROM ${channel === "FBM" ? sql`accounting_fbm_sku_monthly` : sql`accounting_sku_monthly`} WHERE store_id = ${storeId} AND year = ${YEAR} GROUP BY 1 HAVING sum(quantity) > 0`).map(({ sku, ...x }) => [sku, x]));

/** Tên thật trên Amazon của từng SKU. Mỗi SKU tra một dòng theo chỉ mục (store_id, sku), không quét bảng đơn hàng. */
const loadTitles = async (storeId: string, skus: string[]): Promise<Map<string, string | null>> => new Map((await sql<{ sku: string; title: string | null }[]>`
  SELECT k.sku, COALESCE(
    (SELECT l.title FROM accounting_inventory_ledger l WHERE l.store_id = ${storeId} AND l.sku = k.sku AND l.title <> '' LIMIT 1),
    (SELECT o.product_name FROM accounting_orders o WHERE o.store_id = ${storeId} AND o.sku = k.sku AND o.product_name <> '' LIMIT 1)) AS title
  FROM unnest(${skus}::text[]) AS k(sku)`).map((r) => [r.sku, r.title]));

/** Tên mẫu của các cặp đang win, theo "ngách|phôi": để không đưa ra lại mẫu store đã có. Tên hiếm khi đổi nên mỗi ngày tải một lần. */
async function winTitles(store: Pick<RndStore, "base" | "dir">, products: ProductResult[], pairs: PairResult[]): Promise<Map<string, string[]>> {
  const win = new Set(pairs.filter((p) => p.verdict === "win").map((p) => `${p.niche}|${p.phoi}`));
  const mine = products.filter((p) => win.has(`${p.niche}|${p.phoi}`));
  const titles = new Map(await daily(join(store.dir, "ten-mau.json"), async () => Array.from(await loadTitles(store.base, mine.map((p) => p.sku)))));
  const by = new Map<string, string[]>();
  for (const p of mine) { const t = titles.get(p.sku); if (t) by.set(`${p.niche}|${p.phoi}`, [...(by.get(`${p.niche}|${p.phoi}`) ?? []), t]); }
  return by;
}

/** Quét hết ngách × phôi đang win của store. Đọc file đã tải về, không tốn AI và quota. */
/** Bảng phân ngách theo team. Đọc sheet mỗi lần; không đọc được thì dùng bản lần trước, chưa có bản nào thì dừng để không đề xuất lấn ngách. */
async function nicheTeams(): Promise<NicheTeam[]> {
  const config = JSON.parse(readFileSync("config/niche-teams.json", "utf8")) as { csv: string; extraStores: Record<string, number> };
  const cache = join(ROOT, "_market", "ngach-team.csv");
  try {
    const res = await fetch(config.csv, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`Google Sheet trả ${res.status}`);
    const text = await res.text();
    const teams = parseNicheTeams(text, config.extraStores);
    writeFileSync(cache, text);
    return teams;
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    if (!existsSync(cache)) throw new Error(`Không đọc được sheet phân ngách: ${why}`);
    console.log(`(!) Không đọc được sheet phân ngách (${why}), dùng bản đọc lần trước.`);
    return parseNicheTeams(readFileSync(cache, "utf8"), config.extraStores);
  }
}
const MOVES_FILE = join(ROOT, "_market", "chuyen-ngach.json");
const loadMoves = (): NicheMove[] => (existsSync(MOVES_FILE) ? JSON.parse(readFileSync(MOVES_FILE, "utf8")) as NicheMove[] : []);
/** Chia các ý lấn ngách cho store của team giữ ngách. Chỉ đọc tên cặp của store nhận để tránh trùng. */
async function planMoves(from: string, pairs: Array<{ niche: string; phoi: string; by: number[]; demand?: AppReport["ideas"][number]["demand"]; words?: string[] }>, teams: NicheTeam[]) {
  const names = new Set(teams.filter((t) => pairs.some((p) => p.by.includes(t.team))).flatMap((t) => t.stores));
  const readScan = (store: string) => { const file = join(ROOT, store, "scan.json"); return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) as { items?: ScanItem[]; designs?: ScanItem[]; kinds?: Array<{ phoi: string }> } : {}; };
  const sent = loadMoves();
  const receivers = new Map<string, Receiver>();
  for (const row of (await rndStores()).filter((s) => names.has(s.baseName.toUpperCase()))) {
    const store = row.name;
    const history = await sql<{ phoi: string; niche: string; status: string }[]>`SELECT phoi, niche, status FROM rnd_pair_history WHERE store_id = ${row.id} AND status IN ('done', 'rejected', 'approved')`;
    const scan = readScan(store);
    receivers.set(store, { store, has: [...((await liveReport(row.id))?.ideas ?? []), ...history.filter((h) => h.status !== "rejected"), ...sent.filter((m) => m.to === store)], dropped: history.filter((h) => h.status === "rejected"), scan: scan.items ?? [], makes: (scan.kinds ?? []).map((k) => k.phoi) });
  }
  const own = readScan(from), market = loadMarket();
  const moves: NicheMove[] = [], skipped: Array<{ niche: string; phoi: string; why: string }> = [];
  for (const { niche, phoi, by, demand, words } of pairs) {
    const result = receiverOf({ niche, phoi }, teams.filter((t) => by.includes(t.team)).flatMap((t) => t.stores).flatMap((s) => [...receivers.values()].filter((r) => baseStore(r.store).toUpperCase() === s)));
    if ("skip" in result) { skipped.push({ niche, phoi, why: result.skip }); continue; }
    const seen = [...(own.items ?? []), ...(own.designs ?? [])].find((i) => goodsKey(i) === goodsKey({ niche, phoi }));
    const st = marketStat(filterMarket(market, { pt: (phoiMarket(phoi)?.pt ?? [phoi]).join("|"), text: niche }), 12);
    moves.push({ from, to: result.to, niche, phoi, at: new Date().toISOString(), seen: { crowd: st.listings, strongHere: st.strong, strong: seen?.strong ?? null, item: demand?.item.total ?? seen?.item ?? 0, gift: demand?.gift.total ?? seen?.gift ?? 0, keywords: words?.length ? words : seen?.keywords ?? [] } });
    receivers.get(result.to)!.has.push({ niche, phoi });
  }
  return { moves, skipped };
}
/** In ngách bị khoá, gộp theo team: "team 2: pickleball 4, golf 2". */
function lockedLine(pairs: Array<{ niche: string; by: number[] }>): string {
  const groups = Object.entries(Object.groupBy(pairs, (p) => p.by.join(", ")));
  return groups.map(([team, list]) => `team ${team}: ${Object.entries(Object.groupBy(list!, (p) => p.niche)).sort((a, b) => b[1]!.length - a[1]!.length).map(([n, l]) => `${n} ${l!.length}`).join(", ")}`).join("; ");
}

async function scanCommand() {
  const store = await storeOf();
  const teams = await nicheTeams();
  const { pairs, products } = await loadStore(store);
  const { terms: bought } = await loadBought(store, products);
  const file = join(editionDir(store.dir), "ideas.json");
  const saved = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) as Partial<SavedIdeas> : {};
  const reports = await sql<{ data: AppReport; at: Date }[]>`SELECT data, created_at AS at FROM rnd_store_reports WHERE store_id = ${store.id} ORDER BY created_at DESC LIMIT 20`;
  const decisions = await loadDecisions(sql, store.id);
  const keywords = loadKeywords();
  const set = { item: Number(opt("item") ?? saved.demandRule?.item), gift: Number(opt("gift") ?? saved.demandRule?.gift) };
  const rule = set.item > 0 && set.gift > 0 ? set : ruleFromWins(pairs, keywords);
  if (!rule) throw new Error("Store có quá ít cặp win để tự tính mức lượt tìm — thêm --item=<ngách + món> --gift=<ngách + quà>.");
  const minPaid = Number(opt("don") ?? PAID_ENOUGH);
  if (!(minPaid > 0)) throw new Error("--don phải là số đơn lớn hơn 0.");
  const shared = { pairs, market: loadMarket(), keywords, rule, nicheKinds: saved.nicheKinds, minPaid, paid: (niche: string, phoi: string) => ordersFor(bought, niche, phoi) };
  const niches = scanStore({ ...shared, nicheText: saved.nicheText, leads: otherNiches(bought), store: store.baseName });
  const cross = scanPhoi({ ...shared, nicheText: saved.nicheText, asked: new Set(Object.keys(loadAsked())) });
  const report = { ...niches, items: mergeScans(cross.items, niches.items) };
  const owners = await loadOwners();
  const sources = new Map(Array.from(new Set(report.items.map((i) => i.phoi)), (phoi) => [phoi, phoiSource(phoi, store.baseName, owners)]));
  for (const i of report.items) i.source = sources.get(i.phoi);
  // Cặp báo cáo gần nhất để sau thì lần nào cũng đưa lại kèm điều còn thiếu, trừ khi team đã bỏ
  const dropped = new Set(decisions.filter((d) => d.status === "rejected").map((d) => pairId(d.phoi, d.niche_key)));
  const waiting = new Map((reports[0]?.data.later ?? []).map((x) => [pairId(x.phoi, nicheKey(x.niche)), `để sau, còn thiếu: ${x.missing}`] as const).filter(([id]) => !dropped.has(id)));
  const now = new Date();
  // Cặp đang win: mẫu nào khách tìm và mua mà store chưa có. Cặp đã có ý thêm mẫu trên app, hoặc chỉ bán được một dịp rồi hết, thì thôi
  const liveIdeas = reports[0]?.data.ideas ?? [];
  const settledHere = new Set(liveIdeas.filter((i) => i.direction === "them_mau" || (i.direction === "hien_co" && /một lần/.test(i.label))).map((i) => pairId(i.phoi, nicheKey(i.niche))));
  const designs = scanDesigns({ pairs, market: shared.market, keywords, terms: bought, nicheKinds: saved.nicheKinds, nicheText: saved.nicheText, titles: await winTitles(store, products, pairs) })
    .filter((i) => !settledHere.has(pairId(i.phoi, nicheKey(i.niche))));
  const { need, first, openDesigns } = await withHistory(store, async (db, id) => {
    const before = await loadHistory(db, id);
    // Báo cáo mới xếp trước: cùng một cặp thì quyết định mới nhất được giữ
    const old = [...reports].reverse().flatMap((r) => [
      ...r.data.ideas.map((i) => ({ phoi: i.phoi, niche: i.niche, status: "proposed" as const, at: r.at.toISOString() })),
      ...r.data.rejected.flatMap((x) => splitNiches(x.niche).map((niche) => ({ phoi: x.phoi, niche, status: "rejected" as const, reason: x.reason, at: r.at.toISOString() }))),
    ]);
    await markPairs(db, id, old, false);
    const history = await loadHistory(db, id);
    await saveScan(db, id, report.items);
    // Cặp đang win mà AI đã xét thêm mẫu, hoặc team vừa mở lại, thì giữ nguyên ghi chú đó
    const kept = (p: { phoi: string; niche: string }) => { const row = history.get(pairId(p.phoi, nicheKey(p.niche))); return designClosed(row, now) || Boolean(row?.by_team && row.status === "new"); };
    await markPairs(db, id, pairs.filter((p) => !kept(p)).map((p) => ({ phoi: p.phoi, niche: p.niche, status: "done" as const })), true);
    const openDesigns = designs.filter((i) => !designClosed(history.get(pairId(i.phoi, nicheKey(i.niche))), now)).map((i) => { const row = history.get(pairId(i.phoi, nicheKey(i.niche))); return row?.by_team && row.status === "new" ? { ...i, reopened: true } : i; });
    return { need: new Map<ScanItem, string | null>(report.items.map((i) => { const key = pairId(i.phoi, nicheKey(i.niche)); return [i, waiting.get(key) ?? reviewNeed(history.get(key), i, now)]; })), first: before.size === 0, openDesigns };
  });
  const again = (i: ScanItem) => need.get(i) === "team mở lại";
  // Ngách đã phân cho team khác thì không đưa AI, kể cả thêm mẫu cho cặp đang bán. Người duyệt tự mở lại thì vẫn đưa
  const locked: Array<{ niche: string; phoi: string; by: number[] }> = [];
  const free = (i: ScanItem) => {
    const by = again(i) || i.reopened ? null : lockedBy(i.niche, store.name, teams);
    if (by) locked.push({ niche: i.niche, phoi: i.phoi, by });
    return !by;
  };
  const open = report.items.filter((i) => need.get(i) && free(i));
  const passed: ScanItem[] = open.filter((i) => hasEvidence(i, minPaid) || again(i) || need.get(i)!.startsWith("để sau")).map((i) => Object.assign(i, again(i) && { reopened: true }, need.get(i)!.startsWith("để sau") && { waiting: true })).sort((a, b) => b.score - a.score);
  // Cặp chỉ dựa vào lượt tìm quà chung thì cất riêng, không đưa AI và không ghi là đã bỏ. Muốn xét cả nhóm này: --ca-yeu
  const top = args.includes("--ca-yeu") ? [...passed] : passed.filter((i) => worthAi(i, rule, minPaid));
  const weak = passed.filter((i) => !top.includes(i));
  const toAsk = askWeak(weak, saved.nicheText ?? {}, new Set(Object.keys(loadAsked())));
  // Cặp chuyển từ store khác sang theo bảng phân ngách: đứng đầu đợt kế cho tới khi store này quyết xong
  const decidedHere = new Set([...decisions.map((d) => `${d.phoi}|${d.niche_key}`), ...liveIdeas.map((i) => `${i.phoi}|${nicheKey(i.niche)}`)]);
  const moved = loadMoves().filter((m) => (m.to === store.name || m.to === store.baseName) && !lockedBy(m.niche, store.name, teams)).map((m) => movedItem(m, report.items, (phoi) => ({ kind: kindOf(m.niche, saved.nicheKinds), paid: ordersFor(bought, m.niche, phoi), source: phoiSource(phoi, store.baseName, owners) })))
    .filter((i) => !decidedHere.has(`${i.phoi}|${nicheKey(i.niche)}`));
  const movedKeys = new Set(moved.map(pairKey));
  top.splice(0, top.length, ...moved, ...top.filter((i) => !movedKeys.has(pairKey(i))));
  if (moved.length) console.log(`Nhận ${moved.length} cặp chuyển từ team khác theo bảng phân ngách: ${moved.map((i) => `${i.niche} × ${i.phoi}`).join("; ")}`);
  top.unshift(...openDesigns.filter(free));
  // Lần quét đầu thì cặp nào cũng mới, ghi ra không giúp gì
  const why = (i: ScanItem) => (first && need.get(i) === "mới" ? "" : need.get(i) ?? "");
  const sups = loadSups();
  const supOf = (i: ScanItem) => (sups ? supShort(sups, i.phoi) : "chưa đọc file sup");
  const lane = { mua: "Khách đã gõ rồi mua", win: "Kiểu store đang win", thu: "Kiểu thử mới" };
  writeFileSync(join(store.dir, "scan.json"), JSON.stringify({ store: store.name, rule, ...report, phoiSteps: cross.steps, auto: cross.auto, unlisted: cross.unlisted, unknown: [...cross.unknown.filter((u) => !lockedBy(u.niche, store.name, teams)), ...toAsk], designs, top, weak: weak.filter((i) => !movedKeys.has(pairKey(i))), locked }, null, 1));
  const cell = (v: unknown) => `"${String(v).replace(/"/g, '""')}"`;
  writeFileSync(join(store.dir, "scan.csv"), "\ufeff" + [["Hướng", "Nhóm", "Phôi", "Ngách", "Kiểu ngách", "Store win / đã thử kiểu này", "Mẫu đang bán", "Lượt tìm đúng món", "Lượt tìm quà", "Đủ mức lượt tìm", "Khách gõ tên này rồi mua phôi này của store (đơn 60 ngày)", "Ngách đang win trên phôi", `Mẫu của món này bán từ ${STRONG_SALES}/tháng`, "Bán được ở ngách cùng kiểu", "Phôi có sẵn chưa", "Sup, giá vốn, MOQ", "Từ khoá", "Vì sao đưa ra"],
    ...top.map((i) => [DIRECTION_VI[i.direction], lane[i.lane], i.phoi, i.niche, i.kind, `${i.like.win} trên ${i.like.tested}`, i.crowd, i.item, i.gift, i.enough ? "đủ" : "thiếu", i.paid, (i.winsOn ?? []).join(", "), i.strongHere ?? "", (i.soldAt ?? []).join(", "), i.source ? sourceText(i.source) : "", supOf(i), i.keywords.join(", "), why(i)])]
    .map((r) => r.map(cell).join(",")).join("\n"));
  console.log(`${store.name} · mức lượt tìm: món ${fmt(rule.item)}, quà ${fmt(rule.gift)}${rule === set ? "" : " (tự tính từ các cặp đang win)"}`);
  if (locked.length) console.log(`Không đưa ra ${locked.length} cặp vì ngách đã phân cho team khác (${lockedLine(locked)})`);
  console.log("== Kiểu ngách store đã thử (phôi | kiểu | win/đã có kết quả)");
  for (const k of report.kinds.filter((x) => x.tested >= 3).sort((a, b) => b.win / b.tested - a.win / a.tested)) line(k.phoi, k.kind, `${k.win}/${k.tested}`);
  console.log("\n== Rơi ở bước nào (phôi | xét | đã làm | kiểu hay thua | đông | ít người tìm | còn)");
  for (const s of report.steps) line(s.phoi, s.seen, s.done, s.poorKind, s.crowded, s.noSearch, s.kept);
  const c = cross.steps;
  console.log(`\n== Thêm phôi cho ${c.niches} ngách đang win: xét ${c.seen} cặp · đã làm ${c.done} · phôi chưa từng win ${c.neverWon} · kiểu hay thua ${c.poorKind} · đông ${c.crowded} · ít người tìm và ít mẫu bán chạy ${c.noSearch} · chưa biết vì thiếu từ khoá ${c.unknown} · còn ${c.kept}`);
  if (cross.unknown.length) console.log(`(!) ${cross.unknown.length} cặp phôi đang win chưa biết có người tìm không: chạy tra-thieu (không tốn lượt Magnet) rồi quet lại.`);
  if (cross.auto.length) console.log(`Món chưa khai báo nhưng nhiều ngách đang win có mua, đã quét luôn theo tên: ${cross.auto.join(", ")}`);
  if (cross.unlisted.length) console.log(`(!) Món chỉ một ngách đang win có mua mà PHOI_MARKET chưa khai báo, chưa quét: ${cross.unlisted.slice(0, 15).map((x) => `${x.pt} (${x.niches.length} ngách)`).join(", ")}. Món nào xưởng làm được thì thêm vào.`);
  if (report.makers.length) console.log(`Đã bỏ tên hãng, tên store: ${report.makers.join(", ")}. Bỏ nhầm thì sửa MAKERS trong lib/rnd/ip-risk.ts.`);
  if (report.unmapped.length) console.log(`(!) Phôi có win nhưng chưa quét được, cần khai báo trong PHOI_MARKET: ${report.unmapped.join(", ")}`);
  const count = (w: string) => open.filter((i) => need.get(i) === w).length;
  console.log(`\n== Lịch sử: ${report.items.length - open.length} cặp đã xét nên không đưa lại · mới ${count("mới")} · chưa xét ${count("chưa xét")} · bỏ đã lâu ${count("bỏ đã lâu")} · số đã đổi ${count("số đã đổi")} · team mở lại ${count("team mở lại")} · để sau ${open.filter((i) => waiting.has(pairId(i.phoi, nicheKey(i.niche)))).length}/${waiting.size}`);
  console.log(`== Khách đã gõ rồi mua từ ${minPaid} đơn: ${open.filter((i) => i.lane === "mua").length} cặp`);
  const shown = top.slice(0, Number(opt("in") ?? 20));
  console.log(`== Thêm mẫu cho cặp đang win: ${openDesigns.length} cặp còn mẫu khách đang tìm và mua mà store chưa có${openDesigns.length ? `, ví dụ ${openDesigns.slice(0, 5).map((i) => `${i.niche} × ${i.phoi} (${i.leads!.slice(0, 3).map((l) => l.word).join(", ")})`).join("; ")}` : ""}`);
  console.log(`== Phải xét ${top.length} cặp, ${byNiche(top).length} ngách (trong ${open.length} cặp qua lọc): ít người bán và có bằng chứng. In ${shown.length} cặp đầu, lấy hết bằng con-lai`);
  if (weak.length) console.log(`== Cất riêng ${weak.length} cặp yếu, không đưa AI: không ai gọi đúng món, khách của store chưa mua, kiểu ngách chưa hay win. Nằm ở "weak" trong scan.json; muốn xét thì quet --ca-yeu${toAsk.length ? `. (!) ${toAsk.length} cặp trong đó chưa tra lượt tìm nên chưa chắc là yếu: chạy tra-thieu rồi quet lại` : ""}`);
  line("hướng", "nhóm", "phôi", "ngách", "kiểu", "win/đã thử", "mẫu đang bán", "tìm món", "tìm quà", "đủ mức", "mẫu bán mạnh mọi phôi", "đơn của store từ câu có tên này", "ngách đang win trên phôi", "mẫu bán mạnh của món này", "sup", "từ khoá", "vì sao đưa ra");
  for (const i of shown) line(i.direction, i.lane, i.phoi, i.niche, i.kind, `${i.like.win}/${i.like.tested}`, i.crowd, fmt(i.item), fmt(i.gift), i.enough ? "đủ" : "thiếu", i.strong ?? "—", i.paid, (i.winsOn ?? []).join(", ") || "—", i.strongHere ?? "—", i.direction === "ngach_moi" ? "—" : supOf(i), i.keywords.join(", "), why(i));
}

/** Ghi quyết định cho cặp đã xét, để lần quét sau không đưa lại. */
async function markCommand() {
  const store = await storeOf();
  const file = opt("file");
  if (file) {
    const rows = JSON.parse(readFileSync(file, "utf8")) as Array<{ phoi: string; niche: string; status?: "approved" | "rejected" | "new"; reason?: string }>;
    const marks = rows.map((r) => ({ phoi: r.phoi, niche: r.niche, status: r.status ?? "rejected" as const, reason: r.reason?.trim() || null }));
    const bad = marks.filter((m) => !m.phoi || !m.niche || (m.status === "rejected" && !m.reason));
    if (bad.length) throw new Error(`${bad.length} dòng thiếu phôi, ngách hoặc lý do bỏ: ${bad.slice(0, 5).map((m) => `${m.niche} × ${m.phoi}`).join("; ")}`);
    const rejects: Reject[] = marks.filter((m) => m.status === "rejected").map((m) => ({ phoi: m.phoi, niche: m.niche, reason: m.reason! }));
    const wins = designPairs(store.dir);
    for (const m of marks) if (m.status === "rejected" && wins.has(pairKey(m))) m.reason = DESIGN_REASON + m.reason;
    const wrong = reasonIssues(rejects, reasonFacts(store, editionDir(store.dir)));
    if (wrong.length) throw new Error(`CHƯA GHI — sửa ${wrong.length} loại lỗi:\n${wrong.map((w) => `- ${w}`).join("\n")}`);
    const n = await withHistory(store, (db, id) => markPairs(db, id, marks, true));
    console.log(`${store.name}: đã ghi ${n} cặp từ ${file}`);
    return;
  }
  const status = opt("status");
  if (status !== "approved" && status !== "rejected" && status !== "new") throw new Error("Cần --status=approved | rejected | new.");
  const niches = (opt("niche") ?? "").split("|").map((s) => s.trim()).filter(Boolean);
  const phoi = opt("phoi");
  if (!phoi || !niches.length) throw new Error('Cần --phoi=<một phôi> --niche="a|b".');
  if (status === "rejected" && !opt("reason")) throw new Error("Bỏ thì cần --reason để lần sau biết vì sao.");
  const wins = designPairs(store.dir);
  const n = await withHistory(store, (db, id) => markPairs(db, id, niches.map((niche) => ({ phoi, niche, status, reason: status === "rejected" && wins.has(pairKey({ phoi, niche })) ? DESIGN_REASON + opt("reason") : opt("reason") })), true));
  console.log(`${store.name}: đã ghi ${n} cặp là ${status}`);
}

/** Team đã chọn gì trên app. Lý do bỏ là chỗ để học: đọc trước khi nghĩ ý mới. Chỉ đọc. */
async function opinionCommand() {
  const store = await storeOf();
  const rows = (await loadDecisions(sql, store.id)).filter((r) => r.status !== "proposed");
  console.log(`${store.name}: team chọn làm ${rows.filter((r) => r.status === "approved").length} ý, bỏ ${rows.filter((r) => r.status === "rejected").length} ý`);
  for (const r of rows) line(r.status === "approved" ? "LÀM" : "BỎ", `${r.niche} × ${r.phoi}`, r.reviewed_at.toISOString().slice(0, 10), r.reviewed_by_name ?? "", r.reason ?? "");
}

async function volumeCommand() {
  const raw = phrases();
  let info = await keywordInfo(raw);
  const missing = info.filter((k) => k.volume == null).map((k) => k.keyword);
  const limit = Math.min(15, Number(opt("magnet") ?? 0));
  if (missing.length && limit > 0) {
    await magnet(missing, limit);
    info = await keywordInfo(raw);
  }
  line("keyword", "H10 lúc tra", "tháng thường", "đà 30 ngày %", "IQ", "sản phẩm cạnh tranh", "ngày tra", "mùa vụ (SellerSprite)");
  for (const k of info) {
    const s = seasonOf(k.months);
    line(k.keyword, fmt(k.volume), k.volume == null ? "—" : fmt(usualVolume(k)), k.trend ?? "—", k.iq == null ? "—" : fmt(k.iq), fmt(k.competing), k.fetchedAt ?? "chưa tra",
      s ? `${s.seasonal ? "THEO MÙA" : "quanh năm"}, đỉnh T${s.peakMonth} ${fmt(s.peak)}, tháng thường ${fmt(s.usual)}` : `chưa đủ số (${k.months.length} tháng)`);
  }
}

/** Lịch sử lượt tìm Helium 10 cho mọi từ khoá trong ideas.json (hoặc --kw), để vẽ đường lên xuống. Từ đã có số tháng này thì bỏ qua. */
async function historyCommand() {
  const store = await storeOf();
  const input = JSON.parse(readFileSync(join(editionDir(store.dir), "ideas.json"), "utf8")) as SavedIdeas;
  const all = phrases().length ? phrases() : [...(input.current ?? []), ...input.ideas].flatMap((i) => [...i.keywords, ...((i as IdeaInput).targets ?? []).flatMap((t) => t.keywords)]);
  const month = new Date().toISOString().slice(0, 7);
  const info = await keywordInfo(all);
  const need = info.filter((k) => !k.history?.some((h) => h.month === month)).map((k) => k.keyword);
  process.env.DATABASE_URL = url;
  const rows: Parameters<typeof writeKeywordMonths>[1] = [];
  let got = 0;
  try {
    const failed = await fetchVolumeHistory(need, (keyword, points) => {
      got++;
      for (const m of monthlyVolume(points)) rows.push({ marketplace: "US", keyword_norm: keyword, month: `${m.month}-01`, source: H10_HISTORY_SOURCE, search_volume: m.volume });
    });
    if (failed.length) console.log(`Helium 10 không có lịch sử: ${failed.join("; ")}`);
  } finally {
    const write = postgres(url, { max: 1, connect_timeout: 20 });
    try { await writeKeywordMonths(write, rows); } finally { await write.end({ timeout: 2 }); }
    console.log(`${store.name}: ${info.length} từ khoá, đã có sẵn ${info.length - need.length}, lấy thêm ${got}/${need.length}, ghi ${fmt(rows.length)} dòng tháng`);
  }
}

/** Câu đã đọc biểu đồ Helium 10: câu → số (null = Helium 10 không có biểu đồ, khác với 0 lượt). */
const ASKED_FILE = join(ROOT, "_market", "da-tra.json");
type Asked = Record<string, { volume: number | null; date: string }>;
const loadAsked = (): Asked => (existsSync(ASKED_FILE) ? JSON.parse(readFileSync(ASKED_FILE, "utf8")) as Asked : {});

/** Tra số cho các cặp "chưa biết" của lần quét gần nhất bằng cách đọc biểu đồ Search Volume: không tốn lượt Magnet. Lấy được tới đâu lưu tới đó. */
async function askCommand() {
  const store = await storeOf();
  const scanned = JSON.parse(readFileSync(join(store.dir, "scan.json"), "utf8")) as { unknown?: UnknownPair[] };
  const asked = loadAsked();
  const need = Array.from(new Set((scanned.unknown ?? []).flatMap((u) => u.ask).map(normalizeKeyword))).filter((k) => k && !(k in asked)).slice(0, Number(opt("limit") ?? 5000));
  if (!need.length) { console.log(`${store.name}: không còn câu nào phải tra`); return; }
  // Trước khi tra: phiên Helium 10 phải đọc từ DB server, DB trên máy chỉ có cookie cũ
  process.env.DATABASE_URL = url;
  const date = new Date().toISOString().slice(0, 10);
  const found: Array<{ keyword: string; search_volume: number }> = [];
  const rows: Parameters<typeof writeKeywordMonths>[1] = [];
  let stopped = "";
  try {
    // Từng 40 câu rồi nghỉ, để không bị chặn 429 (nghỉ 3 giây thì bị chặn sau 163 câu, 30/12/2026). Bị chặn thì nghỉ 2 phút rồi hỏi tiếp câu còn lại, tối đa 5 lần
    const until = Date.now() + Number(opt("phut") ?? 20) * 60_000;
    let blocked = 0;
    for (let first = true; ; first = false) {
      const part = need.filter((k) => !(k in asked)).slice(0, 40);
      if (!part.length) break;
      if (Date.now() > until) { stopped = "hết giờ, lần sau tra tiếp"; break; }
      if (!first) await new Promise((r) => setTimeout(r, 12_000));
      const none = await fetchVolumeHistory(part, (keyword, points) => {
        const months = monthlyVolume(points);
        const last = months.map((m) => m.month).sort().at(-1);
        const volume = months.find((m) => m.month === last)?.volume ?? 0;
        asked[keyword] = { volume, date };
        if (volume > 0) found.push({ keyword, search_volume: volume });
        for (const m of months) rows.push({ marketplace: "US", keyword_norm: keyword, month: `${m.month}-01`, source: H10_HISTORY_SOURCE, search_volume: m.volume });
      }).catch(async (error: unknown) => {
        if (!/429/.test(String(error)) || ++blocked > 5) throw error;
        await new Promise((r) => setTimeout(r, 120_000));
        return [] as string[];
      });
      for (const k of none) asked[k] = { volume: null, date };
    }
  } catch (error) {
    stopped = error instanceof Error ? error.message : String(error);
  }
  writeFileSync(ASKED_FILE, JSON.stringify(asked));
  rememberKeywords(found);
  const { upsertVolumes } = await import("../lib/ppc/search-volume");
  const write = postgres(url, { max: 1, connect_timeout: 20 });
  try {
    if (found.length) await upsertVolumes(write, "US", H10_HISTORY_SOURCE, found as never);
    if (rows.length) await writeKeywordMonths(write, rows);
  } finally { await write.end({ timeout: 2 }); }
  const done = need.filter((k) => k in asked);
  console.log(`${store.name}: tra ${done.length}/${need.length} câu, ${found.length} câu có người tìm, ${done.filter((k) => asked[k].volume == null).length} câu Helium 10 không có biểu đồ${stopped ? ` · DỪNG: ${stopped}` : ""}`);
  for (const f of found.sort((a, b) => b.search_volume - a.search_volume).slice(0, 25)) line(f.keyword, fmt(f.search_volume));
}

/**
 * Mở lại cặp thêm phôi đã bỏ khi luật còn hở: món có từ MUST_OPEN mẫu bán chạy mà chưa mở trang 1, hoặc trang 1 từng bị coi là kín vì đếm cả món khác.
 * Chỉ đụng cặp bỏ do máy hoặc AI, không đụng cặp team đã bấm Bỏ.
 */
async function reopenCommand() {
  const store = await storeOf();
  const { items } = JSON.parse(readFileSync(join(store.dir, "scan.json"), "utf8")) as { items: ScanItem[] };
  const history = await withHistory(store, loadHistory);
  const byTeam = new Set((await loadDecisions(sql, store.id)).filter((d) => d.status === "rejected").map((d) => pairId(d.phoi, d.niche_key)));
  const fresh = freshPages();
  const text = (n: string) => readIdeas(editionDir(store.dir)).nicheText?.[n];
  const all = loadPages();
  const full = (n: number, total: number) => total >= 10 && n / total >= PAGE_FULL;
  const wasWrong = (i: ScanItem) => fresh.some((q) => {
    if (!openedFor({ ...i, reason: "" }, { pages: [q], text })) return false;
    const [about, pt] = [nicheWords(q), phoiMarket(i.phoi)?.pt.join("|")];
    const [old, now] = [pageOneOf(q, "", all[q].hits, { text: about }), pageOneOf(q, "", all[q].hits, { text: about, pt })];
    return full(old.onNiche, old.total) && !full(now.onNiche, now.total);
  });
  const dropped = items.filter((i) => i.direction !== "ngach_moi" && history.get(pairKey(i))?.status === "rejected" && !byTeam.has(pairKey(i)));
  const unseen = dropped.filter((i) => (i.strongHere ?? 0) >= MUST_OPEN && !openedFor({ ...i, reason: "" }, { pages: fresh, text }));
  const wrong = dropped.filter((i) => !unseen.includes(i) && wasWrong(i));
  const back = [...unseen, ...wrong];
  if (!args.includes("--xem") && back.length) {
    // Giữ lý do cũ trong file để so lại được
    writeFileSync(join(store.dir, `mo-lai-${new Date().toISOString().slice(0, 16).replace(/[-:]/g, "")}.json`), JSON.stringify(back.map((i) => ({ phoi: i.phoi, niche: i.niche, reason: history.get(pairKey(i))?.reason })), null, 1));
    await withHistory(store, (db, id) => markPairs(db, id, back.map((i) => ({ phoi: i.phoi, niche: i.niche, status: "new" as const })), true));
  }
  console.log(`${store.name}: mở lại ${back.length} cặp (chưa mở trang 1: ${unseen.length}, trang 1 đếm nhầm món: ${wrong.length})${args.includes("--xem") ? " — chỉ xem, chưa ghi" : ". Chạy quet để đưa vào danh sách"}`);
  for (const i of back.slice(0, 12)) line(`${i.niche} × ${i.phoi}`, `${i.strongHere} mẫu bán chạy`);
}

type Pair = { phoi: string; niche: string };
const pairKey = (p: Pair) => pairId(p.phoi, nicheKey(p.niche));
/** Các cặp lần quét gần nhất đưa ra để thêm mẫu. */
const designPairs = (dir: string) => new Set(existsSync(join(dir, "scan.json")) ? ((JSON.parse(readFileSync(join(dir, "scan.json"), "utf8")) as { designs?: ScanItem[] }).designs ?? []).map(pairKey) : []);
interface Batch { at: string; pairs: Pair[] }
const batchFile = (dir: string) => join(dir, "dot.json");
const loadBatch = (dir: string): Batch | null => (existsSync(batchFile(dir)) ? JSON.parse(readFileSync(batchFile(dir), "utf8")) as Batch : null);
const seenFile = (dir: string) => join(dir, "da-xem.json");
const loadSeen = (dir: string): string[] => (existsSync(seenFile(dir)) ? JSON.parse(readFileSync(seenFile(dir), "utf8")) as string[] : []);
const readReport = (dir: string): AppReport | null => (existsSync(join(dir, "app.json")) ? JSON.parse(readFileSync(join(dir, "app.json"), "utf8")) as AppReport : null);
const readIdeas = (dir: string): Partial<SavedIdeas> => (existsSync(join(dir, "ideas.json")) ? JSON.parse(readFileSync(join(dir, "ideas.json"), "utf8")) as Partial<SavedIdeas> : {});

/** Ý và cặp bỏ của bản đang hiện trên app. Bản làm thêm (--ban) không chứa phần này nên phải cộng vào, nếu không thì cặp đã có trên app bị đưa ra lại. */
async function livePairs(storeId: string): Promise<{ ideas: Pair[]; rejected: Pair[] }> {
  const [row] = await sql<{ ideas: Pair[] | null; rejected: Pair[] | null }[]>`
    SELECT (SELECT jsonb_agg(jsonb_build_object('niche', i->'niche', 'phoi', i->'phoi', 'direction', i->'direction')) FROM jsonb_array_elements(data->'ideas') i) AS ideas,
           (SELECT jsonb_agg(jsonb_build_object('niche', i->'niche', 'phoi', i->'phoi')) FROM jsonb_array_elements(data->'rejected') i) AS rejected
    FROM rnd_store_reports WHERE store_id = ${storeId} ORDER BY created_at DESC LIMIT 1`;
  // Bản nháp chưa duyệt cũng là việc đã làm
  const draft = await waitingDraft(storeId);
  return { ideas: [...(row?.ideas ?? []), ...(draft?.data.ideas ?? [])], rejected: [...(row?.rejected ?? []), ...(draft?.data.rejected ?? [])] };
}
async function waitingDraft(storeId: string): Promise<{ data: AppReport; note: DraftNote } | null> {
  // App chưa cập nhật bản có mục duyệt nháp thì chưa có bảng này
  const [{ ready }] = await sql<{ ready: boolean }[]>`SELECT to_regclass('rnd_store_drafts') IS NOT NULL AS ready`;
  if (!ready) return null;
  const [row] = await sql<{ data: AppReport; note: DraftNote }[]>`SELECT data, note FROM rnd_store_drafts WHERE store_id = ${storeId}`;
  return row ?? null;
}

/** Cặp lần quét gần nhất đưa ra mà chưa giữ, chưa bỏ, chưa để sau. Đang làm theo đợt thì chỉ tính cặp trong đợt, `rest` là số cặp để đợt sau. null = store chưa chạy `quet`. */
async function openPairs(store: { id: string; name: string; dir: string }, report: AppReport | null, whole = false) {
  const file = join(store.dir, "scan.json");
  if (!existsSync(file)) return null;
  const { top } = JSON.parse(readFileSync(file, "utf8")) as { top: ScanItem[] };
  const live = opt("ban") ? await livePairs(store.id) : { ideas: [], rejected: [] };
  const decided = {
    ideas: [...(report?.ideas ?? []), ...live.ideas] as AppReport["ideas"], later: report?.later ?? [],
    rejected: [...(report?.rejected ?? []), ...live.rejected.map((r) => ({ ...r, reason: "" }))],
  };
  const open = undecided(top, decided, await withHistory(store, loadHistory));
  const batch = whole ? null : loadBatch(editionDir(store.dir));
  if (!batch) return { open, total: top.length, rest: 0 };
  const mine = new Set(batch.pairs.map(pairKey));
  const now = open.filter((i) => mine.has(pairKey(i)));
  return { open: now, total: batch.pairs.length, rest: open.length - now.length };
}
const restLine = (rest: number) => (rest ? `. Ngoài đợt này còn ${rest} cặp để đợt sau` : "");

async function batchCommand() {
  const store = await storeOf();
  const dir = editionDir(store.dir);
  const cap = Number(opt("cap") ?? BATCH_PAIRS);
  if (!(cap > 0)) throw new Error("--cap phải là số cặp lớn hơn 0.");
  const report = readReport(dir);
  const now = loadBatch(dir) && await openPairs(store, report);
  if (now && now.open.length) { console.log(`${store.name}: đợt cũ chưa xong, làm tiếp — ${coverageLine(now.open, now.total)}${restLine(now.rest)}`); return; }
  const all = await openPairs(store, report, true);
  if (!all) throw new Error("Store chưa có danh sách quét: chạy quet trước.");
  // --huong=ghep_win: chỉ lấy một chiều, khi muốn xét riêng ngách đang win × phôi đang win
  const way = opt("huong")?.split("|");
  if (way?.some((w) => !(w in DIRECTIONS))) throw new Error(`--huong chỉ nhận: ${Object.keys(DIRECTIONS).join(" | ")}`);
  const fresh = args.includes("--bo-de-sau");
  const pick = takeBatch(all.open.filter((i) => (!way || way.includes(i.direction)) && !(fresh && i.waiting)), cap, process.env.RND_TOT_TRUOC === "1");
  // Mã 3: hết việc chứ không phải lỗi, dem.sh --het dựa vào đây để dừng
  if (!pick.length && fresh) { console.log(`${store.name}: ĐÃ XÉT HẾT, chỉ còn ${all.open.length} cặp để sau vì thiếu thông tin`); process.exitCode = 3; return; }
  if (!pick.length) throw new Error(`Không còn cặp nào chưa quyết${way ? ` ở chiều ${way.join(", ")}` : ""}.`);
  const batch: Batch = { at: new Date().toISOString(), pairs: pick.map(({ phoi, niche }) => ({ phoi, niche })) };
  writeFileSync(batchFile(dir), JSON.stringify(batch));
  const good = (list: typeof pick) => list.filter((i) => tierOf(i) < 3).length;
  console.log(`${store.name}: đợt này có ${good(pick)} cặp thuộc nhóm tốt, toàn bộ còn ${good(all.open)} cặp nhóm tốt chưa xét`);
  console.log(`${store.name}: đợt mới ${pick.length} cặp, ${byNiche(pick).length} ngách${restLine(all.open.length - pick.length)}`);
}

/** Mở bản làm thêm: giữ cách xếp kiểu ngách, mức lượt tìm của bản cũ, bỏ hết ý cũ để AI chỉ đọc phần của đợt này. */
async function openEditionCommand() {
  const store = await storeOf();
  if (!opt("ban")) throw new Error("Cần --ban=<tên>.");
  const dir = editionDir(store.dir);
  // Đọc trước khi thoát sớm: chạy lại đúng lệnh cũ thì --tu vẫn là cờ hợp lệ
  const tu = opt("tu");
  if (existsSync(join(dir, "ideas.json"))) { console.log(`${store.name}: bản ${opt("ban")} đã có, làm tiếp`); return; }
  // Đợt trước có thể đã xếp kiểu cho ngách mới của store nên ưu tiên bản đó
  const last = join(dir, "xong");
  const from = existsSync(join(last, "ideas.json")) ? last : tu ? join(store.dir, tu) : store.dir;
  const old = readIdeas(from) as SavedIdeas;
  // Bản cũ chưa ghi mức lượt tìm: dùng mức lần quét gần nhất đã tính từ các cặp win của store
  const scanned = join(store.dir, "scan.json");
  if (!old.demandRule && existsSync(scanned)) old.demandRule = (JSON.parse(readFileSync(scanned, "utf8")) as { rule?: SavedIdeas["demandRule"] }).rule;
  if (!old.nicheKinds || !old.demandRule) throw new Error(`${join(from, "ideas.json")} thiếu nicheKinds hoặc demandRule, chọn bản khác bằng --tu=<tên>.`);
  // save cần ít nhất một cặp đang bán để so
  const current = (old.current ?? []).slice(0, 1);
  if (!current.length) throw new Error(`${join(from, "ideas.json")} không có "current".`);
  const fresh: SavedIdeas = { store: store.name, demandRule: old.demandRule, nicheKinds: old.nicheKinds, nicheText: old.nicheText, phoi: [], phoiOptions: {}, current, ideas: [], later: [], rejected: [], notes: "", about: "" };
  writeFileSync(join(dir, "ideas.json"), JSON.stringify(fresh, null, 1));
  console.log(`${store.name}: mở bản ${opt("ban")} từ ${join(from, "ideas.json")}`);
}

/** Phôi đã biết giá: có trong file sup, hoặc store từng bán. */
function costKnown(store: { dir: string }): (phoi: string) => boolean {
  const sups = loadSups();
  const own = new Set(skuNumbers(store.dir).map((p) => p.phoi.trim().toLowerCase()));
  return (phoi) => own.has(phoi.trim().toLowerCase()) || Boolean(sups && /\$/.test(supShort(sups, phoi)));
}
const freshPages = () => Object.entries(loadPages()).filter(([, p]) => (Date.now() - Date.parse(p.date)) / 864e5 <= PAGE_DAYS).map(([q]) => q);

function reasonFacts(store: { dir: string }, dir: string): ReasonFacts {
  const ideas = readIdeas(dir);
  const seen = new Set(loadSeen(dir));
  const kept = new Set((ideas.ideas ?? []).map((i) => nicheKey(i.niche)));
  const scanned = join(store.dir, "scan.json");
  const items = existsSync(scanned) ? (JSON.parse(readFileSync(scanned, "utf8")) as { items: ScanItem[] }).items : [];
  const top = existsSync(scanned) ? (JSON.parse(readFileSync(scanned, "utf8")) as { top: ScanItem[] }).top : [];
  const strong = new Map(items.map((i) => [pairKey(i), i.strongHere ?? 0]));
  const again = new Set([...items, ...top].filter((i) => i.reopened).map(pairKey));
  return { strong: (r) => strong.get(pairKey(r)) ?? 0, reopened: (r) => again.has(pairKey(r)), seen: (r) => seen.has(pairKey(r)), pages: freshPages(), hasCost: costKnown(store), kept: (n) => kept.has(nicheKey(n)), text: (n) => ideas.nicheText?.[n] };
}

/** Đã đông nhưng ngách và phôi đều đang win: được giữ, với đúng một mẫu thử. */
const oneTry = (i: ScanItem) => (i.crowd >= CROWD_LIMIT && i.direction === "ghep_win" ? " (đông, ghép win × win: giữ thì chỉ một mẫu thử)" : "") + (i.movedFrom ? " (chuyển từ team khác theo bảng phân ngách: store này chưa chắc đã làm món đó, xét theo số của store mình, hợp thì giữ một mẫu thử" + (i.item || i.gift ? "" : "; CHƯA CÓ SỐ lượt tìm chứ không phải không ai tìm, tra bằng kw") + ")" : "") + (i.reopened ? " (team mở lại: phải mở trang 1)" : "") + (i.soldAt?.length ? ` (mang sang thử: món này đang bán được ở ${i.soldAt.slice(0, 4).join(", ")})` : "");

async function pairSheetCommand() {
  const store = await storeOf();
  const dir = editionDir(store.dir);
  const left = await openPairs(store, readReport(dir));
  if (!left) throw new Error("Store chưa có danh sách quét: chạy quet trước.");
  const facts = reasonFacts(store, dir);
  const seen = new Set(loadSeen(dir));
  const want = { phoi: opt("phoi")?.split("|"), niche: opt("niche")?.split("|") };
  const picked = left.open.filter((i) => (!want.phoi || want.phoi.includes(i.phoi)) && (!want.niche || want.niche.includes(i.niche)));
  const todo = want.phoi || want.niche ? picked : picked.filter((i) => !seen.has(pairKey(i)));
  const shown = todo.slice(0, Number(opt("limit") ?? 40));
  if (!shown.length) { console.log(`${store.name}: đã xem hết giá của ${picked.length} cặp chưa quyết${restLine(left.rest)}`); return; }
  const market = loadMarket();
  const sups = loadSups();
  line("ngách × phôi", "store win/đã thử kiểu này", "mẫu đang bán, mẫu bán từ 50/tháng", "giá giữa mẫu bán chạy", "tìm món / tìm quà", "đơn của store", "phôi có sẵn chưa", "xưởng", "trang 1", "mẫu bán chạy: giá/số bán tiêu đề");
  for (const i of shown) {
    const st = marketStat(filterMarket(market, { pt: (phoiMarket(i.phoi)?.pt ?? [i.phoi]).join("|"), text: facts.text?.(i.niche) ?? i.niche }), 12);
    // Mẫu chỉ có số cả nhóm vẫn in ra (ghi rõ là số cả nhóm): giấu đi thì cặp nhiều người bán trông như chưa ai bán
    const best = [...st.top.filter((a) => measured(a)), ...st.top.filter((a) => !measured(a))].slice(0, 3).map((a) => `$${a.price ?? "?"}, ${soldText(a)}: ${a.title.slice(0, 70)}`);
    line(`${i.niche} × ${i.phoi}${oneTry(i)}`, `${i.like.win}/${i.like.tested}`, `${st.listings}, ${st.strong}`, st.medianStrongPrice == null ? "—" : `$${st.medianStrongPrice.toFixed(0)}`, `${fmt(i.item)} / ${fmt(i.gift)}`, i.paid, i.source ? sourceText(i.source) : "—",
      sups ? supShort(sups, i.phoi) || "chưa có" : "chưa đọc file", openedFor({ ...i, reason: "" }, facts) ? "đã mở" : "chưa mở", i.leads ? `THÊM MẪU — khách tìm và mua mà store chưa có: ${i.leads.map(leadText).join("; ")}` : best.join(" ‖ ") || "chưa thấy mẫu nào");
    seen.add(pairKey(i));
  }
  writeFileSync(seenFile(dir), JSON.stringify([...seen]));
  console.log(todo.length > shown.length ? `Còn ${todo.length - shown.length} cặp chưa xem, gọi lại xem-cap.` : `Đã xem hết ${picked.length} cặp chưa quyết${restLine(left.rest)}`);
}

async function otherIdeas(storeId: string): Promise<Array<Pair & { store: string }>> {
  return sql<Array<Pair & { store: string }>>`
    SELECT r.name AS store, i->>'niche' AS niche, i->>'phoi' AS phoi
    FROM (SELECT DISTINCT ON (x.store_id) x.store_id, s.name, x.data FROM rnd_store_reports x JOIN ${(await hasChannels()) ? sql`rnd_stores` : sql`stores`} s ON s.id = x.store_id WHERE x.store_id <> ${storeId} ORDER BY x.store_id, x.created_at DESC) r,
      jsonb_array_elements(r.data->'ideas') i WHERE i->>'direction' <> 'hien_co'`;
}
async function liveReport(storeId: string): Promise<AppReport | null> {
  const [row] = await sql<{ data: AppReport }[]>`SELECT data FROM rnd_store_reports WHERE store_id = ${storeId} ORDER BY created_at DESC LIMIT 1`;
  return row?.data ?? null;
}
async function duplicateCommand() {
  const store = await storeOf();
  const report = readReport(editionDir(store.dir));
  if (!report) throw new Error("Chưa có báo cáo — chạy save trước.");
  const same = sameElsewhere(report.ideas.filter((i) => i.direction !== "hien_co"), await otherIdeas(store.id));
  console.log(`${store.name}: ${same.length} ý trùng ngách và món với store khác`);
  for (const s of same) line(`${s.niche} × ${s.phoi}`, s.store);
}
async function compareCommand() {
  const store = await storeOf();
  const [file, live] = [readReport(editionDir(store.dir)), await liveReport(store.id)];
  if (!file || !live) throw new Error(file ? "App chưa có báo cáo của store này." : "Máy chưa có app.json.");
  const diff = reportDiff(live, file);
  console.log(diff.length ? `${store.name}: KHÁC ở ${diff.join(", ")} (app ${live.ideas.length} ý, file ${file.ideas.length} ý)` : `${store.name}: app giống hệt file, ${live.ideas.length} ý`);
  if (diff.length) process.exitCode = 1;
}

/** Số món chưa quét ghi kèm bản nháp. */
const GOODS_SHOWN = 12;
/** Cặp của đợt vừa xong mà AI bỏ dù số liệu tốt. */
async function batchDoubts(store: { id: string; dir: string }, dir: string) {
  const file = join(store.dir, "scan.json");
  const mine = new Set((loadBatch(dir)?.pairs ?? []).map(pairKey));
  if (!mine.size || !existsSync(file)) return { doubt: [], total: 0 };
  const { items, designs = [] } = JSON.parse(readFileSync(file, "utf8")) as { items: ScanItem[]; designs?: ScanItem[] };
  return doubtsOf([...items, ...designs].filter((i) => mine.has(pairKey(i))), await withHistory(store, loadHistory));
}

/** Tới 30/12/2026 mỗi máy giữ lịch sử ở DB riêng, đổi máy là AI xét lại cặp đã bỏ. Chỉ chép quyết định mới hơn, không đè quyết định của team. */
async function pushHistoryCommand() {
  const store = await storeOf();
  if (!LOCAL_URL) { console.log("Máy này không có DB riêng, không có gì để chép."); return; }
  const local = postgres(LOCAL_URL, { max: 1, connect_timeout: 10, onnotice: () => undefined });
  try {
    const rows = await local<Array<{ phoi: string; niche: string; status: "approved" | "rejected"; reason: string | null; at: Date }>>`
      SELECT h.phoi, h.niche, h.status, h.reason, h.reviewed_at AS at FROM rnd_pair_history h JOIN stores s ON s.id = h.store_id
      WHERE s.name = ${store.name} AND h.status IN ('approved', 'rejected') AND h.reviewed_at IS NOT NULL`;
    const n = await withHistory(store, (db, id) => markPairs(db, id, rows.map((r) => ({ ...r, at: r.at.toISOString() })), "newer"));
    console.log(`${store.name}: chép ${n}/${rows.length} cặp đã quyết từ máy này lên lịch sử chung`);
  } finally {
    await local.end({ timeout: 2 });
  }
}

/** Bản nháp nằm ở bảng riêng: app vẫn hiện bản cũ cho tới khi có người bấm duyệt. */
async function draftCommand() {
  const store = await storeOf();
  if (!opt("ban")) throw new Error("Cần --ban=<tên>: bản nháp là phần làm thêm, gộp vào bản đang dùng.");
  const dir = editionDir(store.dir);
  let extra = readReport(dir);
  if (!extra) throw new Error("Chưa có báo cáo — chạy save trước.");
  if (extra.store !== store.name) throw new Error(`File của store "${extra.store}", không phải ${store.name}.`);
  if (statSync(join(dir, "ideas.json")).mtimeMs > statSync(join(dir, "app.json")).mtimeMs) throw new Error("ideas.json mới hơn bản đã save — chạy save lại rồi mới gửi.");
  const issues = reviewReport(extra, skuNumbers(store.dir));
  if (issues.length) throw new Error(`Còn ${issues.length} chỗ mâu thuẫn:\n${describeIssues(issues)}`);
  const left = await openPairs(store, extra);
  if (left?.open.length) throw new Error(`Đợt này chưa xong, ${coverageLine(left.open, left.total)}.`);
  // Đợt mở trước khi sheet phân ngách đổi có thể còn ý thuộc ngách team khác: không đưa lên app
  const teams = await nicheTeams();
  const taken = extra.ideas.filter((i) => i.direction !== "hien_co").flatMap((i) => { const by = lockedBy(i.niche, store.name, teams); return by ? [{ niche: i.niche, phoi: i.phoi, by }] : []; });
  if (taken.length) {
    const out = new Set(taken.map(pairKey));
    extra = { ...extra, ideas: extra.ideas.filter((i) => !out.has(pairKey(i)) || i.direction === "hien_co") };
    console.log(`${store.name}: giữ lại ${taken.length} ý không đưa lên app vì ngách đã phân cho team khác (${lockedLine(taken)})`);
  }
  const live = await liveReport(store.id);
  const added = (live ? mergeReports(live, extra).added : extra.ideas.filter((i) => i.direction !== "hien_co")).map(({ niche, phoi }) => ({ niche, phoi }));
  const mine = new Set(added.map(pairKey));
  const direct = args.includes("--thang");
  const same = sameElsewhere(added, await otherIdeas(store.id));
  const rest = restLine(left?.rest ?? 0);
  // Đợt không ra ý nào vẫn gửi khi có cặp đáng soát, miễn app đã có báo cáo của store
  const found = await batchDoubts(store, dir);
  const checkedAt = new Date().toISOString();
  const doubt = found.doubt.filter((d) => !lockedBy(d.niche, store.name, teams)).map((d) => ({ ...d, at: checkedAt })), doubtTotal = found.total - (found.doubt.length - doubt.length);
  const scanned = join(store.dir, "scan.json");
  const goods = existsSync(scanned) ? ((JSON.parse(readFileSync(scanned, "utf8")) as { unlisted?: Goods[] }).unlisted ?? []).slice(0, GOODS_SHOWN) : [];
  if (direct) {
    const old = await waitingDraft(store.id);
    // Bản nháp cũ còn ý chưa duyệt thì đưa vào cùng lúc
    const parts = [...(old?.data.ideas.length ? [old.data] : []), extra].map((r) => asTips(r));
    const [head, ...more] = live ? [live, ...parts] : parts;
    const report = more.reduce((all, part) => mergeReports(all, part).report, live ? head : { ...head, ideas: head.ideas.filter((i) => i.direction !== "hien_co") });
    const entered = [...(old?.data.ideas ?? []).map(({ niche, phoi }) => ({ niche, phoi })), ...added];
    const note = { ...joinNotes(old?.note ?? null, { added: [], entered, same, checked: left?.total ?? 0, rest: left?.rest ?? 0, doubt, doubtTotal, goods }), added: [] };
    const write = postgres(url, { max: 1, connect_timeout: 20 });
    try {
      const plain = <T,>(x: T) => write.json(JSON.parse(JSON.stringify(x)));
      await write.begin(async (tx) => {
        await tx`INSERT INTO rnd_store_reports (store_id, data) VALUES (${store.id}, ${plain(report)})`;
        await tx`INSERT INTO rnd_store_drafts (store_id, data, note) VALUES (${store.id}, ${plain({ ...extra, ideas: [] })}, ${plain(note)})
          ON CONFLICT (store_id) DO UPDATE SET data = EXCLUDED.data, note = EXCLUDED.note, created_at = NOW()`;
      });
    } finally {
      await write.end({ timeout: 2 });
    }
    console.log(`${store.name}: đã đưa ${entered.length} ý mới vào danh sách, ghi chữ Gợi ý${doubt.length ? `; ${doubt.length} cặp AI bỏ dù số liệu tốt cần soát` : ""}${same.length ? `; ${same.length} ý trùng với store khác` : ""}${rest}`);
  } else if (added.length || (doubt.length && live)) {
    const old = await waitingDraft(store.id);
    // Chỉ gửi phần ý mới; bản nháp trước chưa ai duyệt thì cộng dồn
    const part: AppReport = { ...extra, ideas: extra.ideas.filter((i) => mine.has(pairKey(i))) };
    const data = old ? { ...mergeReports(old.data, part).report, generatedAt: part.generatedAt, notes: part.notes, about: part.about } : part;
    const note = joinNotes(old?.note ?? null, { added, same, checked: left?.total ?? 0, rest: left?.rest ?? 0, doubt, doubtTotal, goods });
    const write = postgres(url, { max: 1, connect_timeout: 20 });
    try {
      await write`INSERT INTO rnd_store_drafts (store_id, data, note) VALUES (${store.id}, ${write.json(JSON.parse(JSON.stringify(data)))}, ${write.json(JSON.parse(JSON.stringify(note)))})
        ON CONFLICT (store_id) DO UPDATE SET data = EXCLUDED.data, note = EXCLUDED.note, created_at = NOW()`;
    } finally {
      await write.end({ timeout: 2 });
    }
    console.log(`${store.name}: đã gửi bản nháp ${added.length} ý mới${doubt.length ? `, ${doubt.length} cặp AI bỏ dù số liệu tốt cần soát` : ""}, chờ duyệt trên app${same.length ? `; ${same.length} ý trùng với store khác` : ""}${rest}`);
  } else console.log(`${store.name}: đợt này không có ý mới, không gửi bản nháp${rest}`);
  // Cất đợt đã xong để lần sau mở đợt mới, không gửi lại ý cũ
  const done = join(dir, "xong");
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:]/g, "");
  mkdirSync(done, { recursive: true });
  for (const name of ["ideas.json", "app.json", "dot.json", "da-xem.json", "bo.json", "result.json", "report.html"]) if (existsSync(join(dir, name))) renameSync(join(dir, name), join(done, `${stamp}-${name}`));
  writeFileSync(join(done, "ideas.json"), readFileSync(join(done, `${stamp}-ideas.json`)));
}

/** Tách một store thành hai mục FBA và FBM trên AI R&D: chia báo cáo đang có, chép lịch sử cặp đã xét. Mặc định chỉ xem, --ghi mới ghi. Dữ liệu của mục cũ giữ nguyên trong DB. */
async function splitCommand() {
  const store = await storeOf();
  if (store.channel) throw new Error(`${store.name} đã là một kênh.`);
  const live = await liveReport(store.id);
  if (!live) throw new Error(`${store.name}: app chưa có báo cáo để chia.`);
  if ((await waitingDraft(store.id))?.data.ideas.length) throw new Error(`${store.name}: còn bản nháp chưa duyệt, duyệt hoặc bỏ trước rồi mới tách.`);
  const kinds = readIdeas(store.dir) as SavedIdeas;
  const parts = [] as Array<{ channel: Channel; name: string; dir: string; input: SplitInput }>;
  for (const channel of ["FBA", "FBM"] as const) {
    const name = `${store.name}-${channel}`, dir = join(ROOT, name);
    mkdirSync(dir, { recursive: true });
    const { products, lastMonth, openTo } = await loadStore({ ...store, name, dir, channel });
    parts.push({ channel, name, dir, input: { products, lastMonth, openTo, sold: await loadSold(store.base, channel), nicheKinds: kinds.nicheKinds ?? {} } });
  }
  const input = Object.fromEntries(parts.map((p) => [p.channel, p.input])) as Record<Channel, SplitInput>;
  const reports = parts.map((p) => ({ ...p, report: splitReport(live, p.name, p.channel, input) }));
  for (const { name, report, input: { products } } of reports) {
    console.log(`\n${name}: ${products.length} SKU, ${report.wins.length} cặp win, ${report.ideas.length} ý, để sau ${report.later?.length ?? 0}, đã loại ${report.rejected.length}`);
    for (const i of report.ideas) {
      const was = live.ideas.find((x) => pairKey(x) === pairKey(i))!;
      line(i.direction, `${i.niche} × ${i.phoi}`, was.decision === i.decision ? i.decision : `${was.decision} → ${i.decision}`, i.gates.own.note.slice(0, 90), i.cost?.facts?.plan.cases.map((c) => `${c.kind} ${c.profit.toFixed(2)}`).join(", ") || i.cost?.facts?.plan.missing.join(", ") || "—");
    }
    const issues = reviewReport(report, products);
    if (issues.length) console.log(`(!) ${issues.length} chỗ mâu thuẫn:\n${describeIssues(issues)}`);
  }
  const lost = live.ideas.filter((i) => !reports.some((r) => r.report.ideas.some((x) => pairKey(x) === pairKey(i))));
  if (lost.length) throw new Error(`Sót ${lost.length} ý: ${lost.map(pairKey).join("; ")}`);
  if (!args.includes("--ghi")) { console.log("\nChỉ xem, chưa ghi. Thêm --ghi để tách."); return; }
  const write = postgres(url, { max: 1, connect_timeout: 20, connection: { statement_timeout: 30_000 } as never });
  const plain = <T,>(x: T) => write.json(JSON.parse(JSON.stringify(x)));
  try {
    await write.begin(async (tx) => {
      const [now] = await tx<{ at: string }[]>`SELECT data->>'generatedAt' AS at FROM rnd_store_reports WHERE store_id = ${store.id} ORDER BY created_at DESC LIMIT 1`;
      if (now?.at !== live.generatedAt) throw new Error("Báo cáo trên app vừa đổi, chạy lại.");
      for (const { channel, name, report, input: { products } } of reports) {
        const [{ id }] = await tx<{ id: string }[]>`INSERT INTO rnd_store_channels (store_id, channel) VALUES (${store.base}, ${channel}) RETURNING id`;
        await tx`INSERT INTO rnd_store_reports (store_id, data) VALUES (${id}, ${plain(report)})`;
        // Cặp store đã làm chỉ chép vào kênh có bán; cặp đã bỏ thì cả hai kênh cùng nhớ; quyết định của team chép cả hai; cặp mới để lần quét sau tự ghi
        const made = Array.from(new Set(products.map((p) => pairId(p.phoi, nicheKey(p.niche)))));
        const mine = report.ideas.map((i) => pairId(i.phoi.trim().toLowerCase(), nicheKey(i.niche)));
        const old = await tx<{ phoi: string; niche_key: string; status: string; team: boolean }[]>`SELECT phoi, niche_key, status, reviewed_by IS NOT NULL AS team FROM rnd_pair_history WHERE store_id = ${store.id} AND (status <> 'new' OR reviewed_by IS NOT NULL)`;
        const keep = old.filter((h) => h.team || h.status === "rejected" || (h.status === "done" ? made : mine).includes(pairId(h.phoi, h.niche_key))).map(({ phoi, niche_key }) => ({ phoi, niche_key }));
        await tx`INSERT INTO rnd_pair_history (store_id, phoi, niche_key, niche, kind, status, reason, metrics, reviewed_metrics, first_seen_at, last_seen_at, reviewed_at, reviewed_by, reviewed_by_name)
          SELECT ${id}, h.phoi, h.niche_key, h.niche, h.kind, h.status, h.reason, h.metrics, h.reviewed_metrics, h.first_seen_at, h.last_seen_at, h.reviewed_at, h.reviewed_by, h.reviewed_by_name
          FROM rnd_pair_history h JOIN jsonb_to_recordset(${plain(keep)}) AS k(phoi text, niche_key text) ON k.phoi = h.phoi AND k.niche_key = h.niche_key WHERE h.store_id = ${store.id}`;
        if (channel === "FBA") {
          await tx`INSERT INTO rnd_phoi_costs (store_id, phoi, base, fba, updated_by, updated_by_name, updated_at) SELECT ${id}, phoi, base, fba, updated_by, updated_by_name, updated_at FROM rnd_phoi_costs WHERE store_id = ${store.id}`;
          await tx`INSERT INTO rnd_store_stock (store_id, as_of, data, updated_at) SELECT ${id}, as_of, data, updated_at FROM rnd_store_stock WHERE store_id = ${store.id}`;
        }
        await tx`INSERT INTO rnd_agent_stores (store_id, ord, todo, days, last_slot) SELECT ${id}, ord, todo, days, last_slot FROM rnd_agent_stores WHERE store_id = ${store.id}`;
        console.log(`${name}: đã tạo, ${report.ideas.length} ý, ${keep.length} cặp lịch sử`);
      }
    });
  } finally {
    await write.end({ timeout: 2 });
  }
  // Bản gốc để máy chạy mở đợt đầu tiên của từng mục
  for (const { name, dir, report } of reports) {
    const mine = new Set(report.ideas.filter((i) => i.direction === "hien_co").map(pairKey));
    const current = (kinds.current ?? []).filter((c) => mine.has(pairKey(c)));
    writeFileSync(join(dir, "ideas.json"), JSON.stringify({ ...kinds, store: name, current, ideas: [], later: [], rejected: [] }, null, 1));
    if (!current.length) console.log(`(!) ${name}: chưa có cặp "current" để mở đợt đầu, thêm vào ${join(dir, "ideas.json")}`);
  }
}

/** Còn mấy ý trong bản nháp chưa duyệt, và ý ghi "Gợi ý" chưa ai bấm Làm / Bỏ. Chỉ đọc; lượt tối dựa vào số này để bỏ qua store đang dồn ý. */
async function waitingCommand() {
  const store = await storeOf();
  const live = await liveReport(store.id);
  const tips = live?.ideas.filter((i) => i.tip) ?? [];
  const open = tips.length - choicesOf(tips, await loadDecisions(sql, store.id)).length;
  console.log(`${store.name}: ${((await waitingDraft(store.id))?.data.ideas.length ?? 0) + open} ý chờ duyệt`);
}

/** Còn cặp nào phải quyết. Chỉ đọc. */
async function openCommand() {
  const store = await storeOf();
  const left = await openPairs(store, readReport(editionDir(store.dir)));
  if (!left) throw new Error("Store chưa có danh sách quét: chạy quet trước.");
  console.log(`${store.name}: ${coverageLine(left.open, left.total)}${restLine(left.rest)}`);
  const byPhoi = Object.entries(Object.groupBy(left.open, (i) => i.phoi)).map(([p, l]) => `${p} ${l!.length}`);
  if (left.open.length) console.log(`Theo phôi: ${byPhoi.join(", ")}`);
  const phoi = opt("phoi")?.split("|").map((p) => p.trim());
  const batch = byNiche(left.open.filter((i) => !phoi || phoi.includes(i.phoi))).slice(0, Number(opt("limit") ?? 150));
  if (batch.length) line("ngách", "kiểu", "đang win trên phôi", "từng phôi: win/đã thử kiểu này, m = mẫu đang bán, b = mẫu bán chạy, đ = đơn của store, t = lượt tìm món", "từ khoá");
  for (const g of batch) {
    line(g[0].niche, g[0].kind, (g.find((i) => i.winsOn)?.winsOn ?? []).join(", ") || "—",
      g.map((i) => `${i.phoi} [${i.like.win}/${i.like.tested} m${i.crowd} b${i.strongHere ?? "?"} đ${i.paid} t${i.item}]${oneTry(i)}`).join("; "), g[0].keywords.slice(0, 2).join("; "));
  }
}

const SHOT_DIR = join(ROOT, "_market", "h10-shots");
const SHOT_DAYS = 30;

/** Ảnh nằm ở máy trước (chụp dở thì lần sau chụp tiếp), rồi đưa lên DB những ảnh DB chưa có hoặc đang giữ bản cũ hơn. */
/** app.json của bản đang làm; đợt đã gửi nháp thì lấy bản mới cất trong xong/, để chụp bù được khi lúc gửi Helium 10 hết phiên. */
function lastSaved(dir: string): string {
  const now = join(dir, "app.json"), done = join(dir, "xong");
  if (existsSync(now) || !existsSync(done)) return now;
  const kept = readdirSync(done).filter((f) => f.endsWith("-app.json")).sort().at(-1);
  return kept ? join(done, kept) : now;
}

async function shotCommand() {
  const store = await storeOf();
  const report = JSON.parse(readFileSync(lastSaved(editionDir(store.dir)), "utf8")) as AppReport;
  const all = chartKeywords(report);
  mkdirSync(SHOT_DIR, { recursive: true });
  const fileOf = (keyword: string) => join(SHOT_DIR, `${encodeURIComponent(keyword)}.webp`);
  const need = all.filter((k) => !existsSync(fileOf(k)) || Date.now() - statSync(fileOf(k)).mtimeMs > SHOT_DAYS * 86_400_000);
  process.env.DATABASE_URL = url;
  let late = false;
  if (need.length) {
    let got = 0;
    // Helium 10 chặn lâu thì thôi, ảnh thiếu lượt sau chụp bù: ngày 30/12/2026 kẹt hơn 20 phút mà không được ảnh nào, cả hàng store phải chờ
    const limit = Number(opt("phut") ?? 12);
    const tooLong = new Promise<Awaited<ReturnType<typeof captureVolumeCharts>>>((done) => setTimeout(() => {
      late = true;
      done({ failed: need.filter((k) => !existsSync(fileOf(k))).map((keyword) => ({ keyword, reason: `quá ${limit} phút, lượt sau chụp bù` })), searches: 0 });
    }, limit * 60_000).unref());
    const { failed, searches } = await Promise.race([tooLong, captureVolumeCharts(need, async (keyword, png) => {
      writeFileSync(fileOf(keyword), await sharp(png).webp({ quality: 80 }).toBuffer());
      if (++got % 50 === 0) console.log(`  chụp ${got}/${need.length}`);
    }, { reuseOnly: args.includes("--luot-cu") })]);
    console.log(`${store.name}: chụp ${got}/${need.length} ảnh, tốn ${searches} lượt tra Helium 10`);
    for (const [reason, list] of Object.entries(Object.groupBy(failed, (f) => f.reason))) console.log(`  ${list!.length} từ chưa có ảnh (${reason}): ${list!.map((f) => f.keyword).join("; ")}`);
  }
  const write = postgres(url, { max: 1, connect_timeout: 20 });
  try {
    const have = new Map((await write`SELECT keyword_norm, captured_at FROM keyword_volume_shots WHERE marketplace = 'US' AND keyword_norm = ANY(${all})`)
      .map((r) => [r.keyword_norm as string, (r.captured_at as Date).getTime()]));
    let sent = 0;
    for (const keyword of all.filter((k) => existsSync(fileOf(k)))) {
      const at = Math.floor(statSync(fileOf(keyword)).mtimeMs);
      if ((have.get(keyword) ?? 0) >= at) continue;
      const image = readFileSync(fileOf(keyword));
      const { width, height } = await sharp(image).metadata();
      await write`INSERT INTO keyword_volume_shots (marketplace, keyword_norm, image, width, height, captured_at)
        VALUES ('US', ${keyword}, ${image}, ${width!}, ${height!}, ${new Date(at)})
        ON CONFLICT (marketplace, keyword_norm) DO UPDATE SET image = EXCLUDED.image, width = EXCLUDED.width, height = EXCLUDED.height, captured_at = EXCLUDED.captured_at`;
      sent++;
    }
    console.log(`${store.name}: ${all.length} từ khoá, đưa lên DB ${sent} ảnh, đã có sẵn ${have.size}`);
  } finally {
    await write.end({ timeout: 2 });
  }
  // Trình duyệt vẫn đang chờ Helium 10: thoát hẳn để nó đóng theo
  if (late) process.exit(0);
}

/** Thư mục của bản đang làm: --ban=v2 → <STORE>/v2/. */
function editionDir(storeDir: string): string {
  const name = opt("ban");
  if (!name) return storeDir;
  if (!/^[a-z0-9-]+$/i.test(name)) throw new Error("--ban chỉ gồm chữ, số, gạch ngang.");
  mkdirSync(join(storeDir, name), { recursive: true });
  return join(storeDir, name);
}

async function saveCommand() {
  const store = await storeOf();
  const dir = editionDir(store.dir);
  const input = JSON.parse(readFileSync(opt("file") ?? join(dir, "ideas.json"), "utf8")) as SavedIdeas;
  if (input.store?.toUpperCase() !== store.name.toUpperCase()) throw new Error(`File ghi store "${input.store}", không phải ${store.name}.`);
  const { products, pairs, lastMonth, openTo, stock } = await loadStore(store);
  const bought = await loadBought(store, products);
  const sups = loadSups(), fbm = store.channel === "FBM";
  const [lots, fees, sold] = sups ? await Promise.all([fbm ? { by: new Map<string, PhoiLot[]>(), trips: [] } : loadLots(store.base, products), loadFees(), loadSold(store.base, store.channel ?? "FBA")]) : [null, [], new Map<string, Sold>()];
  const pages = loadPages();
  const freshPage = (kw?: string) => {
    const page = kw ? pages[normalizeKeyword(kw)] : undefined;
    return page && (Date.now() - Date.parse(page.date)) / 864e5 <= PAGE_DAYS ? page : undefined;
  };
  const seenPages = seenOnPages(Object.keys(pages).flatMap((kw) => freshPage(kw)?.hits ?? []));
  const allMarket = withBought(loadMarket(), seenPages);
  const known = new Set(allMarket.map((a) => a.asin));
  const titleOf = new Map([...Object.values(pages).flatMap((p) => p.hits), ...allMarket].map((a) => [a.asin, a.title]));
  const marketDate = existsSync(META_FILE) ? (JSON.parse(readFileSync(META_FILE, "utf8")) as { marketDate: string | null }).marketDate : null;
  const marketMonth = marketDate ? Number(marketDate.slice(5, 7)) : null;
  const errors: string[] = [];
  const hints: string[] = [];
  // Cặp đang win cần chứng minh còn nhu cầu: chấm cùng cách với ý mới
  const current: IdeaInput[] = (input.current ?? []).map((c) => ({
    ...c, direction: "hien_co", basedOn: [{ niche: c.niche, phoi: c.phoi }], plan: [], risk: "",
  }));
  if (!current.length && !input.ideas.some((i) => i.direction === "them_mau")) errors.push('Thiếu "current": chứng minh các cặp đang win còn nhu cầu');
  for (const x of input.later ?? []) if (pairs.some((p) => p.verdict === "win" && p.phoi === x.phoi.trim().toLowerCase() && p.niche === x.niche.trim().toLowerCase())) errors.push(`${x.niche} × ${x.phoi}: cặp đang win không để sau — giữ thành "them_mau" hoặc bỏ kèm lý do bằng danh-dau`);
  const inputs = [...current, ...input.ideas];
  // Mục FBM: giá, mẫu, lời khách chỉ lấy từ hàng FBM cá nhân hoá. Đông hay ít, có người mua không thì vẫn đếm allMarket
  const quoted = inputs.flatMap((i) => (i.edge?.quotes ?? []).map((q) => q.asin));
  const fbmSet = fbm ? await fbmCustom([...allMarket.map((a) => a.asin), ...seenPages.keys(), ...quoted]) : null;
  const samples = fbmSet ? allMarket.filter((a) => fbmSet.has(a.asin)) : allMarket;
  const info = new Map((await keywordInfo(inputs.flatMap((i) => [...i.keywords, ...(i.targets ?? []).flatMap((t) => t.keywords)]))).map((k) => [k.keyword, k]));
  // Mức lượt tìm riêng của store: cộng mọi từ khoá trong kho nhắc tới ngách, số Helium 10 lúc tra
  const rule = input.demandRule;
  const kwRow = new Map<string, DemandWord>(rule ? loadKeywords().map((k) => [k[0], { keyword: k[0], volume: k[1], date: k[4], products: k[3] }]) : []);
  const kwAll = Array.from(kwRow.keys());
  const askFilter = (i: IdeaInput) => ({ ...i.market, ...(i.demandText && { text: i.demandText }), ...(i.demandNot && { not: i.demandNot }) });
  const kwGroups = inputs.map((i) => {
    if (!rule) return null;
    const g = demandWords(kwAll, askFilter(i));
    // "owala golf water bottle" là tìm đúng hãng đó, không phải khách của mình
    const ours = (k: string) => !ipRiskOf(k) && !makerOf(k);
    return { item: g.item.filter(ours), gift: g.gift.filter(ours) };
  });
  // Bản từ khoá trên máy không có điểm IQ: lấy thêm cho đúng các từ sẽ hiện ra
  for (const k of await keywordInfo(kwGroups.flatMap((g) => (g ? [...g.item, ...g.gift] : [])))) Object.assign(kwRow.get(k.keyword) ?? {}, { iq: k.iq ?? null });
  const sumOf = (words: string[], min: number, names: string[]) => demandGroup(words.map((k) => kwRow.get(k)!), min, names);
  // Mọi ngách của store đều phải có kiểu: thiếu ngách nào (thường là ngách thua) thì tỷ lệ win bị đẹp lên
  const kinds = Object.entries(input.nicheKinds ?? {});
  const kindOf = new Map<string, string>();
  for (const [kind, names] of kinds) {
    for (const n of names) {
      if (kindOf.has(n)) errors.push(`nicheKinds: "${n}" nằm ở cả "${kindOf.get(n)}" và "${kind}"`);
      kindOf.set(n, kind);
    }
  }
  const noKind = kinds.length ? Array.from(new Set(pairs.map((p) => p.niche))).filter((n) => !kindOf.has(n)) : [];
  // Cặp bỏ ghi trong ideas.json cũng phải có căn cứ như cặp ghi bằng danh-dau
  const batch = new Set(loadBatch(dir)?.pairs.map(pairKey));
  errors.push(...reasonIssues((input.rejected ?? []).filter((r) => batch.has(pairKey(r))), reasonFacts(store, dir)));
  if (noKind.length) errors.push(`nicheKinds thiếu ${noKind.length} ngách của store: ${noKind.join(", ")}`);
  const skuPair = new Map(products.map((p) => [p.sku, `${p.niche}|${p.phoi}`]));
  const find = (niche: string, phoi: string) => pairs.find((p) => p.niche === niche.trim().toLowerCase() && p.phoi === phoi.trim().toLowerCase());
  // Ô trang 1 dùng làm mẫu tham khảo: hỏi DB xem là món gì, có in theo mẫu được không, có phải hàng của team không
  const refPages = (i: IdeaInput) => Array.from(new Set([i.page, ...(i.ref?.pages ?? [])].filter((kw): kw is string => Boolean(kw))));
  const refHits = Array.from(new Set(inputs.filter((i) => i.direction !== "hien_co").flatMap((i) => refPages(i).flatMap((kw) => freshPage(kw)?.hits ?? [])).filter((h) => h.bought).map((h) => h.asin)));
  const [kindRows, ourRows] = refHits.length ? await Promise.all([
    sql<{ asin: string; pt: string | null; material: string | null; production: string | null }[]>`
      SELECT DISTINCT ON (asin) asin, lower(classification->>'productType') AS pt, classification->>'material' AS material, classification->>'production' AS production
      FROM niche_asin_classifications WHERE asin = ANY(${refHits}) ORDER BY asin, updated_at DESC`,
    sql<{ asin: string }[]>`SELECT asin FROM accounting_sku_master WHERE asin = ANY(${refHits}) UNION SELECT asin FROM accounting_sku_master_fbm WHERE asin = ANY(${refHits})`,
  ]) : [[], []];
  const kindOfAsin = new Map<string, AsinKind>(kindRows.map((k) => [k.asin, { pt: k.pt, material: k.material, pod: k.production === "pod" }]));
  const ourAsins = new Set(ourRows.map((o) => o.asin));
  const aboutPhoi = sups ? phoiMarketFacts(samples, loadKeywords()) : null;
  const factsOf = new Map<string, ReturnType<NonNullable<typeof aboutPhoi>>>();
  // Giá của cả phôi: nhiều ý chung một phôi nên nhớ lại
  const priceOfPhoi = new Map<string, PhoiPrice | null>();
  const ownListings = new Set(products.map((p) => p.asin).filter((a): a is string => Boolean(a)));
  const priceNow = (a: MarketAsin) => seenPages.get(a.asin)?.price ?? a.price;
  const phoiPriceFor = (phoi: string, own: number | null) => {
    const key = phoi.trim().toLowerCase();
    if (!priceOfPhoi.has(key)) priceOfPhoi.set(key, phoiPriceOf(samples, phoi, own, ownListings, priceNow));
    return priceOfPhoi.get(key)!;
  };
  const soldOf = (match: (p: ProductResult) => boolean) => addSold(products.filter((p) => p.channel === (store.channel ?? "FBA") && match(p)).flatMap((p) => sold.get(p.sku.toUpperCase()) ?? []));
  // Ba câu của SOP về phôi: trả lời một lần cho mỗi phôi
  const options = new Map(Object.entries(input.phoiOptions ?? {}).map(([k, v]) => [k.trim().toLowerCase(), v]));
  for (const phoi of new Set(sups ? inputs.filter((i) => i.direction !== "hien_co").map((i) => i.phoi.trim().toLowerCase()) : [])) {
    const o = options.get(phoi);
    if (!o?.personal?.trim() || !o.pack?.trim() || !o.bundle?.trim()) errors.push(`phoiOptions thiếu "${phoi}": phải trả lời personal (cá nhân hoá được không), pack (đóng gói đẹp hơn được không), bundle (gộp bộ được không)`);
    else if (/\d{3,}|\$\s?\d|\d\s?%/.test(`${o.personal} ${o.pack} ${o.bundle}`)) errors.push(`phoiOptions "${phoi}" có số liệu — bỏ số, report tự điền`);
  }
  const scanned = join(store.dir, "scan.json");
  const soldAtOf = new Map((existsSync(scanned) ? (JSON.parse(readFileSync(scanned, "utf8")) as { items: ScanItem[] }).items : []).map((i) => [`${i.niche}|${i.phoi}`.toLowerCase(), i.soldAt ?? []]));
  const tooLate = new Map<string, string[]>();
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
    if (existing && !own && idea.direction !== "cuu_idea") {
      errors.push(`${at}: store đã làm cặp này (${VERDICT_VI[existing.verdict]}) — bỏ, hoặc đổi direction thành "them_mau" nếu đang win`);
    }
    if (own && existing?.verdict !== "win") errors.push(`${at}: "current" / "them_mau" chỉ dùng cho cặp đang WIN`);
    if (idea.direction === "them_mau" && !idea.targets?.length) errors.push(`${at}: thêm mẫu phải có "targets", mỗi mẫu một tên, bộ lọc và từ khoá riêng`);
    const ip = ipRiskOf(idea.niche);
    if (ip) errors.push(`${at}: ${ip}`);
    const keywords = idea.keywords.map((k) => info.get(normalizeKeyword(k))).filter((k): k is KeywordInfo => k != null);
    for (const k of keywords) if (k.volume == null) errors.push(`${at}: keyword "${k.keyword}" chưa có số H10 — tra bằng sv --magnet hoặc bỏ`);
    if (!keywords.length) errors.push(`${at}: thiếu keyword`);
    if (!idea.market || !(idea.market.niche || idea.market.text)) errors.push(`${at}: market phải lọc theo ngách (niche hoặc text)`);
    // Số liệu do code điền; lời của AI không kèm số
    const said = { reason: idea.reason, risk: idea.risk, "edge.seen": idea.edge?.seen, "edge.gap": idea.edge?.gap, "edge.ours": idea.edge?.ours, "edge.worth": idea.edge?.worth };
    for (const [field, text] of Object.entries(said)) {
      if (/\d{3,}|\$\s?\d|\d\s?%/.test((text ?? "").replace(/\b20\d\d\b/g, ""))) errors.push(`${at}: "${field}" có số liệu — bỏ số, report tự điền`);
    }
    // Chỉ xem được một phần Amazon nên không nói "không ai", "mẫu nào cũng"
    for (const [field, text] of Object.entries(said)) {
      const word = field === "risk" ? null : overclaim(text ?? "");
      if (word) errors.push(`${at}: "${field}" nói quá ("${word}") — mới xem một phần Amazon, viết "phần lớn…" hoặc "trong các mẫu đã xem chưa thấy…"`);
    }
    const edge = idea.edge && { ...idea.edge, quotes: idea.edge.quotes?.map((q) => ({ ...q, title: titleOf.get(q.asin) })) };
    // Report phải chỉ ra được đủ các mẫu đã đếm
    const price = find(idea.niche, idea.phoi)?.totals.price ?? phoiPrice(pairs, idea.phoi);
    const every = filterMarket(allMarket, idea.market ?? {});
    const found = samePriceClass(every, price);
    const stat = marketStat(found, 300);
    const look = fbmSet ? every.filter((a) => fbmSet.has(a.asin)) : every;
    const shown = fbmSet ? sampleStat(look, price) : stat;
    const stray = fbmSet ? strayQuotes(idea.edge, fbmSet) : [];
    if (stray.length) errors.push(`${at}: lời khách của ${stray.join(", ")} không phải hàng FBM cá nhân hoá — thay bằng mẫu FBM có personalized / custom, không có thì bỏ`);
    const cheap = marketStat(every).strong - stat.strong;
    // Phôi ghi rõ chất liệu thì chỉ đếm mẫu đúng chất liệu; chất liệu khác đếm riêng để tham khảo
    const material = materialOf(idea.phoi);
    const mixed = stat.top.filter((a) => a.sales >= STRONG_SALES && a.material !== material).length;
    if (material && idea.market?.pt && !idea.market.material && mixed) errors.push(`${at}: ${mixed} mẫu đã đếm không phải ${material} — thêm "material": "${material}" vào market`);
    const others = idea.market?.material ? marketStat(samePriceClass(filterMarket(allMarket, { ...idea.market, material: undefined }), price)).strong - stat.strong : 0;
    for (const p of idea.plan) if (/dừng/i.test(p) && /\d+\s*(ngày|cái)/i.test(p)) errors.push(`${at}: plan tự đặt ngưỡng dừng — bỏ, report in quy tắc dừng chung`);
    // Kết quả của store ở những thứ cùng kiểu, đếm cả mẫu thua
    const isNew = !own;
    const edgeParts = [idea.edge?.seen, idea.edge?.gap, idea.edge?.ours, idea.edge?.worth];
    if (idea.direction !== "hien_co" && !edgeParts.every((t) => t?.trim())) errors.push(`${at}: thiếu "edge" (seen, gap, ours, worth) — xem ảnh bằng soi, đọc lời chê bằng khen-che, rồi nói mẫu của mình khác gì`);
    if (isNew && kinds.length && !input.nicheKinds?.[idea.kind ?? ""]) errors.push(`${at}: thiếu "kind" (một trong: ${kinds.map(([k]) => k).join(", ")})`);
    const phoiMade = pairs.some((p) => p.phoi === idea.phoi.trim().toLowerCase());
    const like = idea.similar ? sameDesigns(products, idea.similar.name, idea.similar.skus)
      : isNew && idea.kind && phoiMade ? sameKind(pairs, idea.kind, input.nicheKinds?.[idea.kind] ?? [], idea.niche, idea.phoi) : null;
    // Mẫu cùng kiểu có khi được ghi ở ngách khác tên: thiệp nổi cho cặp đôi nằm ở "wedding", không nằm ở "wedding anniversary"
    for (const sku of idea.similar?.skus ?? []) if (skuPair.get(sku)?.split("|")[1] !== pairKey.split("|")[1]) errors.push(`${at}: SKU ${sku} không cùng phôi với ý này`);
    if (idea.similar) {
      const near = products.filter((p) => p.phoi === pairKey.split("|")[1] && p.niche !== idea.niche.toLowerCase() && !idea.similar!.skus.includes(p.sku) && p.verdict !== "new" && matcher(idea.niche.split(/\s+/).join("|"))(p.niche));
      if (near.length) hints.push(`${at}: cùng phôi, ngách gần tên, chưa có trong "similar": ${near.map((p) => `${p.sku} (${p.niche}, ${VERDICT_VI[p.verdict]})`).join(", ")}. Đọc tên sản phẩm; cùng kiểu thì phải kể vào, nhất là mẫu thua.`);
    }
    const targetStats = idea.targets?.map((t) => {
      const searched = t.keywords.map((k) => info.get(normalizeKeyword(k))).filter((k): k is KeywordInfo => k?.volume != null);
      // Chưa từ khoá nào đủ 12 tháng thì vẫn giữ mẫu, nhưng cột tháng thường để trống và mẫu đó không được tính là đủ lượt tìm
      const best = topKeyword(searched) ?? [...searched].sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0))[0];
      if (!best) errors.push(`${at}: ${t.name} chưa có keyword nào có lượt tìm`);
      const mine = marketStat(filterMarket(found, { text: t.text }));
      return { name: t.name, crowd: crowdCount(allMarket, { ...idea.market, text: t.text }), keyword: best?.keyword ?? null, usual: best ? usualVolume(best) : 0, strong: mine.strong, listings: mine.listings, basis: best ? usualBasis(best) : null,
        close: best ? isClose(best.keyword, { ...idea.market, text: idea.closeText ?? idea.market?.text }) : false };
    });
    const close = keywords.filter((k) => isClose(k.keyword, { ...idea.market, text: idea.closeText ?? idea.market?.text }));
    const broad = keywords.filter((k) => !close.includes(k));
    for (const [k, other] of sameKeywords(idea.keywords)) errors.push(`${at}: keyword "${k}" trùng nghĩa với "${other}" — bỏ một, thay bằng biến thể khác nghĩa`);
    if (broad.length > MAX_BROAD) errors.push(`${at}: ${broad.length} keyword rộng (${broad.map((k) => k.keyword).join(", ")}) — giữ tối đa ${MAX_BROAD}`);
    const aboutNiche = matcher([idea.closeText ?? idea.market?.text ?? idea.market?.niche ?? idea.niche, idea.niche].join("|"));
    for (const k of broad) if (!aboutNiche(k.keyword)) errors.push(`${at}: keyword rộng "${k.keyword}" không nhắc tới ngách — bỏ`);
    const record = { phoi: trackRecord(pairs, "phoi", idea.phoi), niche: trackRecord(pairs, "niche", idea.niche) };
    const expand = idea.direction === "ngach_moi" ? record.phoi : idea.direction === "phoi_moi" ? record.niche : undefined;
    const baseGate = idea.direction === "cuu_idea"
      ? { state: "weak" as const, note: "Cứu idea từng fail (tối ưu tồn kho hoặc test lại có điều kiện)" }
      : idea.direction === "kham_pha"
        ? { state: "weak" as const, note: "Phôi mới × ngách mới (chưa có cặp gốc, chỉ test nhỏ)" }
        : ownGate(base, expand, record.phoi);
    // Đông hay ít: ý mới phải mở trang 1 Amazon; đã đông thì hỏi store từng thắng ở ngách cùng kiểu đông như vậy chưa
    const crowd = crowdCount(allMarket, idea.market ?? {});
    const page = idea.page ? pages[normalizeKeyword(idea.page)] : undefined;
    const pageAge = page ? (Date.now() - Date.parse(page.date)) / 864e5 : Infinity;
    if (isNew && !idea.page) errors.push(`${at}: thiếu "page" (câu khách gõ để mở trang 1 Amazon)`);
    else if (isNew && pageAge > PAGE_DAYS) errors.push(`${at}: chưa mở trang 1 Amazon trong ${PAGE_DAYS} ngày qua — chạy trang1 --kw="${idea.page}"`);
    const pageOne = page && idea.page ? pageOneOf(idea.page, page.date, page.hits, idea.market) : null;
    const crowdedNiches = isNew && idea.kind && phoiMade
      ? (input.nicheKinds?.[idea.kind] ?? []).filter((n) => crowdCount(allMarket, { pt: idea.market?.pt, text: input.nicheText?.[n] ?? n }) >= CROWD_LIMIT) : [];
    const crowdedLike = isNew && idea.kind && phoiMade ? sameKind(pairs, idea.kind, crowdedNiches, idea.niche, idea.phoi) : null;
    const groups = kwGroups[index];
    const dates = groups ? [...groups.item, ...groups.gift].map((k) => kwRow.get(k)!.date).sort() : [];
    const summed = new Set(groups ? [...groups.item, ...groups.gift] : []);
    const terms = demandTerms(askFilter(idea));
    const demand = rule && groups ? {
      item: sumOf(groups.item, rule.item, terms.niche), gift: sumOf(groups.gift, rule.gift, terms.niche), from: dates[0] ?? null, to: dates.at(-1) ?? null, terms,
      other: keywords.filter((k) => !summed.has(k.keyword)).map((k) => ({ keyword: k.keyword, volume: k.volume ?? 0, date: k.fetchedAt, products: k.competing, iq: k.iq ?? null })),
    } : null;
    const searchBase = targetStats ? targetGate(targetStats) : closeSearchGate(close, broad);
    const crowdGateRaw = isNew ? crowdGate(crowd, pageOne, crowdedLike, idea.direction === "ghep_win" && record.phoi.win > 0 && record.niche.win > 0) : targetStats ? targetCrowdGate(targetStats, like) : undefined;
    const gates = {
      ...(crowdGateRaw ? { crowd: idea.direction === "cuu_idea" && crowdGateRaw.state === "fail" ? { ...crowdGateRaw, state: "weak" as const } : crowdGateRaw } : {}),
      own: baseGate.state === "fail" || !like ? baseGate : likeGate(like, idea.similar ? "mẫu" : "ngách"),
      market: idea.direction === "cuu_idea" && stat.strong === 0 ? { ...marketGate(stat, Boolean(idea.market?.pt), others, idea.market?.material ?? null), state: "weak" as const } : marketGate(stat, Boolean(idea.market?.pt), others, idea.market?.material ?? null),
      search: demand ? demandGate(demand, searchBase) : searchBase,
    };
    // Mẫu vẽ cho một dịp hẹp (ra trường, ngày cưới): in riêng lượt tìm có nhắc dịp đó, để không hiểu nhầm cả tổng là của dịp
    if (demand) gates.search = { ...gates.search, note: gates.search.note + occasionNote(occasionDemand(idea.niche, idea.plan, demand)) };
    // Mẫu đề xuất hẹp hơn nhóm đã cộng: in riêng phần của nó; phần đó chưa đủ người tìm thì không mượn số của cả nhóm để đậu
    const share = targetShare(idea.targets, demand);
    if (share) {
      gates.search = { state: share.enough ? gates.search.state : gates.search.state === "fail" ? "fail" : "weak",
        note: `Riêng câu gọi đúng mẫu đề xuất: ${fmt(share.volume)} lượt/tháng lúc tra${share.enough ? "" : ", chưa tới mức của store"}. Số của cả nhóm rộng hơn, chỉ để tham khảo: ${gates.search.note}` };
    }
    // Cặp đang win thì chính nó là bằng chứng
    const isProven = idea.direction === "hien_co" || (proven(like) && share?.enough !== false);
    // Thêm mẫu theo năm: khách tìm bằng từ khoá của từng năm, nên mùa cũng lấy theo các từ khoá đó
    const targetKeywords = (idea.targets ?? []).flatMap((t) => t.keywords).map((k) => info.get(normalizeKeyword(k))).filter((k): k is KeywordInfo => k != null);
    const seasonKeyword = seasonKeywordOf(targetKeywords.length ? targetKeywords : close, broad);
    const season = seasonKeyword ? seasonOf(seasonKeyword.months) : null;
    if (cheap > 0) gates.market = { ...gates.market, note: `${gates.market.note}. ${cheap} mẫu khác rẻ hơn nửa giá store nên không tính` };
    if (season?.seasonal && marketMonth === season.peakMonth && stat.strong) gates.market = { ...gates.market, note: `${gates.market.note}. Số bán lấy đúng tháng cao điểm, ngày thường thấp hơn` };
    if (idea.once && idea.direction !== "hien_co") errors.push(`${at}: "once" chỉ ghi cho cặp đang bán; dịp một lần thì không đề xuất mẫu mới`);
    const decision = idea.once ? "Chưa đủ căn cứ" : decideIdea(gates, isProven);
    // Khách gõ đúng nhóm này đã trả tiền cho store chưa: in ra để đọc và xếp trước sau trong cùng nhãn, không vào điểm
    const paid = idea.direction === "them_mau" || idea.direction === "ngach_moi" ? boughtBy(bought.terms, idea.phoi, idea.targets?.length ? { ...idea.market, text: idea.targets.map((t) => t.text).join("|") } : askFilter(idea)) : null;
    // Kho: chỉ nói cho cặp store đang bán
    const kho = own ? stockNote(products.filter((p) => `${p.niche}|${p.phoi}` === pairKey).map((p) => stock.get(p.sku.toUpperCase())).filter((x): x is StockPace => x != null)) : "";
    if (kho) gates.own = { ...gates.own, note: `${gates.own.note}. ${kho}` };
    // Bằng 0 thì không in: store chưa bán món đó nên đương nhiên chưa có đơn, không phải không có khách
    if (paid) gates.own = { ...gates.own, note: `${gates.own.note}. Khách gõ đúng nhóm này rồi mua hàng của store trên phôi này: ${fmt(paid)} đơn từ quảng cáo trong ${BOUGHT_DAYS} ngày` };
    // Người tìm nhiều chưa đủ, phải có người mua: mẫu bán chạy, ô trang 1 ghi đã bán, đơn của store, hoặc món đang bán được ở ngách cùng kiểu
    const pageSold = page && idea.page ? pageBuyers(idea.page, page.hits, idea.market ?? {}) : 0;
    if (isNew && pageSold) gates.market = { ...gates.market, note: `${gates.market.note}. Trang 1 Amazon có ${pageSold} mẫu đúng món ghi đã bán từ ${STRONG_SALES} cái tháng qua` };
    const paidHere = boughtBy(bought.terms, idea.phoi, askFilter(idea));
    const isRescue = idea.direction === "cuu_idea";
    if (isNew && !isRescue && rule && demand && !hasSearchers({ item: demand.item.total, gift: demand.gift.total }, rule, { paid: paidHere, proven: proven(like), strong: stat.strong })) {
      errors.push(`${at}: chưa đủ người tìm (gọi đúng món ${fmt(demand.item.total)}, tìm quà ${fmt(demand.gift.total)} lượt/tháng) — chuyển xuống "rejected"; nếu demandText thiếu cách gọi ngách thì bổ sung`);
    }
    if (isNew && !isRescue && !hasBuyers({ strong: stat.strong, page: pageSold, proven: proven(like), paid: paidHere, paidEnough: PAID_ENOUGH, soldAt: soldAtOf.get(pairKey) ?? [] })) {
      errors.push(`${at}: có người tìm nhưng chưa thấy người mua (không mẫu nào bán từ ${STRONG_SALES} cái/tháng, trang 1 không ô đúng món nào ghi đã bán, store chưa có đơn) — chuyển xuống "rejected"; nếu market lọc sót mẫu đúng món thì sửa market`);
    }
    if ((isNew || idea.direction === "them_mau") && decision === "Chưa đủ căn cứ") errors.push(`${at}: chưa đủ căn cứ (${Object.values(gates).filter((g) => g.state === "fail").map((g) => g.note).join("; ")}) — chuyển xuống "rejected", đừng kèm kế hoạch`);
    // Mẫu tham khảo để redesign: mọi chất liệu và phôi, không vào điểm nào ở trên
    for (const kw of idea.ref?.pages ?? []) if (!freshPage(kw)) errors.push(`${at}: ref.pages "${kw}" chưa mở trong ${PAGE_DAYS} ngày qua — chạy trang1 --kw="${kw}"`);
    const refText = idea.ref?.text ?? idea.market?.text ?? idea.market?.niche;
    const refs = idea.direction === "hien_co" || !refText ? null : refPicks(
      filterMarket(samples, { text: [refText, idea.ref?.near].filter(Boolean).join("|") }).filter((a) => a.sales >= STRONG_SALES && !ipRiskOf(a.title)),
      refPages(idea).flatMap((kw) => freshPage(kw)?.hits ?? []).filter((h) => h.bought && !known.has(h.asin) && (!fbmSet || fbmSet.has(h.asin)) && !ourAsins.has(h.asin) && !ipRiskOf(h.title)), kindOfAsin,
      { ...idea.ref, text: refText, core: idea.market?.text ?? idea.market?.niche, not: idea.ref?.not ?? idea.market?.not }, idea.market?.pt, new Set(shown.top.map((a) => a.asin)));
    const phoiKey = idea.phoi.trim().toLowerCase();
    const ownPhoi = phoiPrice(pairs, idea.phoi);
    const samePrice = ideaPrice(phoiPriceOf(look, idea.phoi, ownPhoi, ownListings, priceNow), phoiPriceFor(idea.phoi, ownPhoi));
    const cost = sups && phoiCost(sups, idea.phoi, lots?.by.get(phoiKey) ?? []);
    const planMonth = planLaunchMonth(idea.plan);
    const launch = planMonth ? null : launchBy(season, new Date());
    if (cost && lots && aboutPhoi) {
      if (!factsOf.has(phoiKey)) factsOf.set(phoiKey, aboutPhoi(phoiKey, pairs));
      const about = factsOf.get(phoiKey);
      const fee = fbm ? null : feeFor(fees, store.baseName, phoiKey);
      const lead = fbm ? null : leadOf(lots.trips, phoiKey);
      const facts: PhoiFacts = {
        plan: plPlan({
          year: YEAR, running: idea.direction === "hien_co", pair: soldOf((p) => `${p.niche}|${p.phoi}` === pairKey), phoi: soldOf((p) => p.phoi === phoiKey),
          ownPrice: price, marketPrice: samePrice?.mid ?? shown.medianStrongPrice ?? shown.medianPrice, fba: fee?.fba ?? null, quote: fbm ? null : quoteOf(cost), fbm, openMonth: openTo ? lastMonth : null,
        }),
        fee, lead, order: fbm ? null : orderBy(planMonth ? nextMonth(planMonth, new Date()) : launch?.by ?? null, lead, new Date()), words: about?.words ?? null, scale: about?.scale ?? null, options: options.get(phoiKey) ?? null,
      };
      cost.facts = facts;
      if (fbm) cost.trial = null;
      if (planMonth && facts.order?.late === "last") {
        const key = `lên kệ tháng ${planMonth}, trong khi ${idea.phoi} đặt bây giờ thì khoảng ${facts.order.arrive!.split("-").reverse().join("/")} mới vào kho`;
        tooLate.set(key, [...(tooLate.get(key) ?? []), idea.niche]);
      }
      const win = facts.plan.cases.find((c) => c.kind === "win") ?? facts.plan.cases.find((c) => c.kind === "real");
      if (isNew && win && win.profit <= 0) hints.push(`${at}: P/L ${win.kind === "real" ? "thật của phôi" : "dự tính khi win"} đang lỗ (${win.profit.toFixed(2)}$/cái). Nói rõ trong "risk", hoặc chuyển sang "later" chờ giá vốn thấp hơn.`);
      const test = facts.plan.cases.find((c) => c.kind === "test");
      if (isNew && test && test.profit <= 0 && !(win && win.profit <= 0)) hints.push(`${at}: dự tính khi test đang lỗ (${test.profit.toFixed(2)}$/cái, đã có giá xưởng). Chuyển sang "later" chờ giá vốn thấp hơn, hoặc nói rõ trong "risk" vì sao vẫn đáng thử.`);
    }
    if (isNew && cost && !hasSup(cost)) hints.push(`${at}: chưa có sup nào làm ${idea.phoi} (file sup không có, store chưa nhập lần nào). Vẫn giữ là ý; "plan" phải có bước tìm xưởng, xin mẫu. Màn AI R&D để ô cho team điền giá vốn và phí FBA.`);
    if (fbmSet) gates.market = { ...gates.market, note: gates.market.note + ALL_CHANNELS };
    return {
      ...idea, cost, edge, base, record, stat: shown, ...(fbmSet ? { fbmOnly: true as const } : {}), refs, demand, keywordInfo: keywords, gates, decision, bought: paid ?? undefined, season, ownPrice: price, phoiPrice: samePrice,
      seasonKeyword: seasonKeyword?.keyword ?? null, launch,
      like, targetStats, crowd, pageOne, closeKeywords: close.map((k) => k.keyword),
    };
  });
  // Mục "để sau": lời của AI không kèm số, số đơn do code điền
  const later = (input.later ?? []).map((x) => {
    const at = `Để sau (${x.niche} × ${x.phoi})`;
    if (!x.reason?.trim() || !x.missing?.trim()) errors.push(`${at}: phải có "reason" (vì sao đáng giữ) và "missing" (còn thiếu gì)`);
    if (/\d{3,}|\$\s?\d|\d\s?%/.test(`${x.reason} ${x.missing}`.replace(/\b20\d\d\b/g, ""))) errors.push(`${at}: có số liệu — bỏ số`);
    const did = find(x.niche, x.phoi);
    if (did) errors.push(`${at}: store đã làm cặp này (${VERDICT_VI[did.verdict]})`);
    const orders = ordersFor(bought.terms, x.niche, x.phoi.trim().toLowerCase());
    return { niche: x.niche, phoi: x.phoi, reason: x.reason, missing: x.missing, ...(orders ? { orders } : {}) };
  });
  if (!sups) hints.push("Chưa đọc file sup nên thẻ không có mục Phôi và giá vốn: chạy phoi --file=<file Excel>");
  for (const [what, niches] of tooLate) hints.push(`${niches.length} ý có kế hoạch ${what}: ${niches.join(", ")}. Dời tháng lên kệ, hoặc nói rõ dùng hàng đang có.`);
  for (const h of hints) console.log(`(!) ${h}`);
  if (errors.length) {
    console.log(`CHƯA LƯU — sửa ${errors.length} lỗi:\n- ${errors.join("\n- ")}`);
    process.exitCode = 1;
    return;
  }
  const order = { "Nên làm": 0, "Test nhỏ": 1, "Chưa đủ căn cứ": 2 };
  ideas.sort((a, b) => order[a.decision] - order[b.decision] || (b.bought ?? 0) - (a.bought ?? 0));
  // Ảnh mẫu thị trường (tra theo ASIN, có index)
  const asins = Array.from(new Set(ideas.flatMap((i) => [...i.stat.top, ...(i.refs?.same ?? []), ...(i.refs?.other ?? [])].map((a) => a.asin))));
  const imgs = asins.length
    ? await sql<{ asin: string; image: string | null }[]>`
        SELECT DISTINCT ON (asin) asin, COALESCE(NULLIF(data->'hit'->>'image', ''), data->'metrics'->>'image') AS image
        FROM niche_research_items WHERE asin = ANY(${asins}) ORDER BY asin`
    : [];
  const data = {
    store: store.name, year: YEAR, lastMonth, openTo, generatedAt: new Date().toISOString(), phoi: input.phoi, ideas,
    rejected: input.rejected ?? [], later, notes: input.notes ?? "", about: input.about, stopRule: STOP_RULE, stock: stock.size ? stockAlerts(products, stock, new Set((input.current ?? []).filter((c) => c.once).map((c) => c.niche))) : null,
  };
  const images = new Map(imgs.map((i) => [i.asin, i.image ?? ""]));
  for (const h of Object.values(pages).flatMap((p) => p.hits)) if (h.image && !images.get(h.asin)) images.set(h.asin, h.image);
  const app = appReport(data, products, pairs, images, marketDate, seenPages);
  const scannedAt = new Map(asins.length ? (await sql<{ asin: string; d: string | null }[]>`
    SELECT i.asin, max(r.finished_at)::date::text AS d FROM niche_research_items i JOIN niche_research_runs r ON r.id = i.run_id WHERE i.asin = ANY(${asins}) GROUP BY 1`).map((r) => [r.asin, r.d]) : []);
  for (const a of app.ideas.flatMap((i) => [...i.samples, ...(i.refs?.same ?? []), ...(i.refs?.other ?? [])])) a.scannedAt = scannedAt.get(a.asin) ?? null;
  const owners = await loadOwners();
  for (const i of app.ideas) i.source = phoiSource(i.phoi, store.baseName, owners);
  const issues = reviewReport(app, products);
  if (issues.length) {
    console.log(`CHƯA LƯU — ${issues.length} chỗ mâu thuẫn:\n${describeIssues(issues)}`);
    process.exitCode = 1;
    return;
  }
  writeFileSync(join(dir, "result.json"), JSON.stringify(data, null, 1));
  writeFileSync(join(dir, "report.html"), storeReport(data, products, pairs, images));
  writeFileSync(join(dir, "app.json"), JSON.stringify(app));
  console.log(`${store.name}: ${ideas.length} ý tưởng → ${join(dir, "report.html")}`);
  const left = await openPairs(store, app);
  if (!left) console.log("(!) Store chưa có danh sách quét: chạy quet rồi xét hết trước khi publish.");
  else if (left.open.length) console.log(`(!) Chưa khép vòng, ${coverageLine(left.open, left.total)}. Xem bằng con-lai; publish sẽ từ chối.`);
  for (const c of choicesOf(app.ideas, await loadDecisions(sql, store.id)).filter((x) => x.status === "rejected")) {
    console.log(`(!) Team đã bỏ ${c.niche} × ${c.phoi} ngày ${c.at.slice(0, 10)}: ${c.reason}. Đưa lại thì "reason" phải nói điều gì đã khác.`);
  }
  for (const i of ideas) {
    line(decisionLabel(i), `${i.niche} × ${i.phoi}`, i.gates.own.note, i.gates.crowd?.note ?? i.gates.market.note, i.gates.search.note,
      i.launch ? `lên kệ trước ${i.launch.by}${i.launch.late ? " (đã trễ)" : ""}` : planLaunchMonth(i.plan) ? `lên kệ tháng ${planLaunchMonth(i.plan)} theo kế hoạch` : i.season?.seasonal ? "theo mùa" : i.season ? "quanh năm" : "chưa rõ mùa");
  }
}

const skuNumbers = (dir: string): ProductResult[] =>
  existsSync(join(dir, "products.json")) ? (JSON.parse(readFileSync(join(dir, "products.json"), "utf8")) as { products: ProductResult[] }).products : [];

/** Soát mâu thuẫn trong báo cáo đã có. Chỉ đọc. */
async function reviewCommand() {
  const store = await storeOf();
  const file = join(editionDir(store.dir), "app.json");
  const [live] = args.includes("--app") ? await sql<{ data: AppReport }[]>`SELECT data FROM rnd_store_reports WHERE store_id = ${store.id} ORDER BY created_at DESC LIMIT 1` : [];
  if (!live && !existsSync(file)) throw new Error("Chưa có báo cáo để soát.");
  const report = live?.data ?? JSON.parse(readFileSync(file, "utf8")) as AppReport;
  const issues = reviewReport(report, skuNumbers(store.dir));
  console.log(`${store.name}: ${report.ideas.length} ý, ${issues.length} chỗ mâu thuẫn${issues.length ? `\n${describeIssues(issues)}` : ""}`);
}

/** Ghi thêm một dòng vào rnd_store_reports; app hiện dòng mới nhất. Kết nối riêng vì kết nối chung của tool chỉ đọc. */
async function publishCommand() {
  const store = await storeOf();
  const dir = editionDir(store.dir);
  const file = join(dir, "app.json");
  if (!existsSync(file)) throw new Error("Chưa có báo cáo — chạy save trước.");
  if (existsSync(join(dir, "ideas.json")) && statSync(join(dir, "ideas.json")).mtimeMs > statSync(file).mtimeMs) {
    throw new Error("ideas.json mới hơn bản đã save — chạy save lại rồi mới publish.");
  }
  const report = JSON.parse(readFileSync(file, "utf8")) as AppReport;
  if (report.store !== store.name) throw new Error(`File của store "${report.store}", không phải ${store.name}.`);
  const issues = reviewReport(report, skuNumbers(store.dir));
  if (issues.length) throw new Error(`Còn ${issues.length} chỗ mâu thuẫn, chưa đưa lên app:\n${describeIssues(issues)}`);
  const left = await openPairs(store, report);
  if (!left) console.log("(!) Store chưa có danh sách quét trên máy này: chưa kiểm được còn cặp nào bị bỏ sót.");
  if (opt("ban") && loadBatch(dir)) throw new Error("Bản làm theo đợt chỉ có phần làm thêm, đưa thẳng lên app là mất các ý cũ. Dùng lệnh nhap để gộp và chờ duyệt.");
  if (left?.open.length) throw new Error(`Chưa khép vòng, ${coverageLine(left.open, left.total)}. Chạy con-lai để xem, rồi giữ, để sau hoặc bỏ kèm lý do (danh-dau --file=).`);
  const write = postgres(url, { max: 1, connect_timeout: 20 });
  try {
    await write`INSERT INTO rnd_store_reports (store_id, data) VALUES (${store.id}, ${write.json(JSON.parse(JSON.stringify(report)))})`;
  } finally {
    await write.end({ timeout: 2 });
  }
  console.log(`${store.name}: đã đưa ${report.ideas.length} ý lên màn AI R&D`);
}

/** App luôn hiện bản mới nhất, nên quay lại = đưa bản cũ lên thêm một lần. Không xoá bản nào. */
async function restoreCommand() {
  const store = await storeOf();
  const id = opt("id");
  const rows = await sql`SELECT id::text, to_char(created_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'DD/MM HH24:MI') AS at, jsonb_array_length(data->'ideas') AS ideas
    FROM rnd_store_reports WHERE store_id = ${store.id} ORDER BY created_at DESC LIMIT 15`;
  if (!id) {
    rows.forEach((r, i) => console.log(`${r.id.slice(0, 8)}  ${r.at}  ${r.ideas} ý${i ? "" : "  ← app đang hiện"}`));
    return;
  }
  const found = rows.filter((r) => r.id.startsWith(id));
  if (id.length < 8 || found.length !== 1) throw new Error(`Không thấy đúng một bản có mã ${id}. Chạy quay-lai không có --id để xem danh sách.`);
  const write = postgres(url, { max: 1, connect_timeout: 20 });
  try {
    await write`INSERT INTO rnd_store_reports (store_id, data) SELECT store_id, data FROM rnd_store_reports WHERE id = ${found[0].id}`;
  } finally {
    await write.end({ timeout: 2 });
  }
  console.log(`${store.name}: app hiện lại bản ${found[0].at}, ${found[0].ideas} ý`);
}

/** Chuyển các ý thuộc ngách của team khác về store của team giữ ngách rồi gỡ khỏi app của store này. Không có --gui thì chỉ in ra. Bản cũ còn nguyên (quay-lai); ý team đã bấm Làm thì giữ. */
async function dropTakenCommand() {
  const store = await storeOf();
  const send = args.includes("--gui");
  // --tu=<mã bản>: đọc ý từ một bản cũ (quay-lai) để chuyển nốt các ý đã gỡ, không đụng bản app đang hiện
  const old = opt("tu");
  const teams = await nicheTeams();
  const chosen = new Set((await loadDecisions(sql, store.id)).filter((d) => d.status === "approved").map((d) => pairId(d.phoi, d.niche_key)));
  const write = postgres(url, { max: 1, connect_timeout: 20 });
  try {
    await write.begin(async (tx) => {
      const [row] = await tx<{ data: AppReport }[]>`SELECT data FROM rnd_store_reports WHERE store_id = ${store.id} ${old ? tx`AND id::text LIKE ${`${old}%`}` : tx``} ORDER BY created_at DESC LIMIT 1`;
      if (!row) { console.log(`${store.name}: app chưa có báo cáo`); return; }
      const taken = row.data.ideas.filter((i) => i.direction !== "hien_co").flatMap((i) => { const by = lockedBy(i.niche, store.name, teams); return by ? [{ niche: i.niche, phoi: i.phoi, by, demand: i.demand, words: i.keywords.map((k) => k.keyword), chosen: chosen.has(pairId(i.phoi, nicheKey(i.niche))) }] : []; });
      const out = new Set(taken.filter((t) => !t.chosen).map(pairKey));
      for (const t of taken) line(t.niche, t.phoi, `team ${t.by.join(", ")}`, t.chosen ? "GIỮ vì team đã bấm Làm" : "gỡ");
      const ideas = row.data.ideas.filter((i) => i.direction === "hien_co" || !out.has(pairKey(i)));
      const { moves, skipped } = await planMoves(store.name, taken.filter((t) => !t.chosen), teams);
      for (const m of moves) line(m.niche, m.phoi, `chuyển sang ${m.to}`);
      for (const m of skipped) line(m.niche, m.phoi, `không chuyển: ${m.why}`);
      if (send && moves.length) writeFileSync(MOVES_FILE, JSON.stringify([...loadMoves(), ...moves], null, 1));
      const [draft] = old ? [] : await tx<{ note: DraftNote }[]>`SELECT note FROM rnd_store_drafts WHERE store_id = ${store.id} FOR UPDATE`;
      if (draft) {
        const mine = <T extends { niche: string }>(list: T[] | undefined) => (list ?? []).filter((p) => !lockedBy(p.niche, store.name, teams));
        const { note } = draft, doubt = mine(note.doubt), entered = mine(note.entered);
        const clean = { ...note, doubt, doubtTotal: (note.doubtTotal ?? note.doubt?.length ?? 0) - ((note.doubt?.length ?? 0) - doubt.length), entered, same: sameElsewhere([...note.added, ...entered], await otherIdeas(store.id)) };
        console.log(`${store.name}: khung soát lại ${note.doubt?.length ?? 0} → ${doubt.length} cặp AI bỏ, ${note.same.length} → ${clean.same.length} ý trùng store khác`);
        if (send) await tx`UPDATE rnd_store_drafts SET note = ${tx.json(JSON.parse(JSON.stringify(clean)))} WHERE store_id = ${store.id}`;
      }
      if (send && !old && out.size) await tx`INSERT INTO rnd_store_reports (store_id, data) VALUES (${store.id}, ${tx.json(JSON.parse(JSON.stringify({ ...row.data, ideas })))})`;
      console.log(`${store.name}: ${old ? `bản cũ ${old}, ${send ? "đã" : "sẽ"} chuyển ${moves.length} cặp` : `${send ? "đã gỡ" : "sẽ gỡ"} ${row.data.ideas.length - ideas.length} ý, chuyển ${moves.length} cặp sang team giữ ngách, còn ${ideas.length}`}`);
    });
  } finally {
    await write.end({ timeout: 2 });
  }
}

const commands: Record<string, () => unknown> = {
  sync, products: productsCommand, pairs: pairsCommand, images: imagesCommand, "own-kw": ownKeywordsCommand, "ra-don": boughtCommand, nhip: rhythmCommand, ton: stockCommand, kho: dailyStockCommand, market: marketCommand,
  "tach-kenh": splitCommand, phoi: supCommand, khe: slotCommand, quet: scanCommand, "danh-dau": markCommand, "con-lai": openCommand, "dua-lich-su": pushHistoryCommand, "mo-ban": openEditionCommand, "lay-dot": batchCommand, "xem-cap": pairSheetCommand, nhap: draftCommand, "cho-duyet": waitingCommand, "doi-chieu": compareCommand, trung: duplicateCommand, "y-kien": opinionCommand, trang1: pageOneCommand, soi: lookCommand, "khen-che": praiseCommand, kw: keywordCommand, sv: volumeCommand, "lich-su": historyCommand, "tra-thieu": askCommand, "mo-lai": reopenCommand, chup: shotCommand, save: saveCommand, soat: reviewCommand, publish: publishCommand, "go-ngach": dropTakenCommand, "quay-lai": restoreCommand,
};

async function main() {
  try {
    if (!commands[command]) throw new Error(`Lệnh: ${Object.keys(commands).join(", ")}`);
    await commands[command]();
    // Cờ gõ nhầm tên bị bỏ qua lặng lẽ thì người đọc tưởng số đã lọc
    const ignored = args.filter((a) => /^--[a-z-]+=/.test(a)).map((a) => a.slice(2, a.indexOf("="))).filter((name) => !asked.has(name));
    if (ignored.length) {
      console.error(`(!) Lệnh ${command} không có cờ --${ignored.join(", --")}: kết quả trên CHƯA lọc theo cờ này.`);
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  } finally {
    await sql.end({ timeout: 2 });
    // Kết nối của các hàm Kế toán, chỉ mở khi phải tính tháng chưa chốt
    if (process.env.DATABASE_URL === url) await (await import("../lib/db")).closeDatabaseConnection();
  }
}
void main();
