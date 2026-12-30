// Kiểu dữ liệu + hàm thuần cho công cụ nghiên cứu ngách (crawl search Amazon → tra số liệu → phân loại ngách/phôi).

/** Một ASIN thấy trên trang kết quả search Amazon. */
export interface SearchHit {
  asin: string;
  title: string;
  image: string;
  priceText: string;
  /** "500+ bought in past month" — Amazon tự hiển thị, đối chiếu với ước tính SellerSprite. */
  boughtText: string;
  sponsored: boolean;
  /** Kiểu sắp xếp đã thấy ASIN (relevance, newest, bestseller…). */
  sort: string;
  page: number;
  /** Vị trí trong trang (1-based), tính cả sponsored. */
  position: number;
  /** Số đánh giá trên ô search ("10 ratings"); không có / lượt cũ = null. */
  ratingCount?: number | null;
  /** Số sao trên ô search (4.6). */
  rating?: number | null;
  /** Keyword trùng nghĩa đã search ra hit này (ngách gộp); trống = keyword chính của lượt. */
  query?: string;
}

/** Số liệu SellerSprite cho một ASIN tại thời điểm crawl. */
export interface AsinMetrics {
  asin: string;
  parentAsin: string | null;
  title: string;
  brand: string;
  image: string;
  price: number | null;
  monthlySales: number | null;
  monthlyRevenue: number | null;
  salesGrowth: number | null;
  bsr: number | null;
  bsrCategory: string;
  rating: number | null;
  reviews: number | null;
  reviewsDelta: number | null;
  fulfillment: string;
  sellerId: string;
  sellerName: string;
  sellerCountry: string;
  variations: number | null;
  /** Số ngày từ khi listing lên kệ. */
  availableDays: number | null;
  badges: string[];
  /** Nguồn sales/BSR: SellerSprite (mặc định, không ghi) hoặc Helium 10 bù khi SellerSprite không có số liệu bán. */
  /**
   * Nguồn sales khi không phải SellerSprite: Helium 10 (bù khi SellerSprite trống), nhãn "bought in past month" của
   * Amazon (số tối thiểu), hoặc asin_child = số riêng ASIN con tra bù cho ASIN nhiều biến thể (monthlySales là số con,
   * số cả nhóm cũ giữ ở parentSales). Phân loại: lib/niche-research/sales-basis.ts.
   */
  salesSource?: "helium10" | "amazon_badge" | "asin_child";
  /**
   * Mức của số Helium 10 (salesSource "helium10"): "asin" = số con của Xray (riêng ASIN). Không có = số H10 cũ không rõ
   * mức (trước 09/12/2026 / Sales Estimator) — Sales Estimator trả số CẢ NHÓM biến thể (đo 10/12/2026: 4 ASIN cùng cha
   * cùng ra 2,259) nên không coi là số chuẩn.
   */
  salesLevel?: "asin";
  /**
   * Nhãn "bought in past month" do SellerSprite ghi lại (month_units; 24/12/2026 so ~80 ASIN: khớp hoặc lệch 1 nấc với
   * nhãn trên trang search). Dùng khi ô search không hiện nhãn. Lượt cũ không có.
   */
  boughtPastMonth?: number | null;
  /** Số cả nhóm biến thể (SellerSprite) — chỉ có sau khi monthlySales được thay bằng số riêng ASIN. */
  parentSales?: number | null;
  /** Lúc tra được số riêng ASIN (ISO). */
  asinSalesAt?: string;
  /** % tăng trưởng sales 30 ngày của riêng ASIN (từ lịch sử số con Xray); salesGrowth của SellerSprite là của cả nhóm. */
  asinSalesGrowth?: number | null;
}

export type OrnamentMaterial =
  | "acrylic"
  | "resin"
  | "wooden"
  | "ceramic"
  | "porcelain"
  | "glass"
  | "metal"
  | "fabric"
  | "other"
  | "unknown";

export type OrnamentForm = "flat_2d" | "layered_2d" | "3d" | "unknown";

/** pod = in/khắc/UV lên phôi trơn (acrylic, gỗ, ceramic, nhôm…), làm theo đơn được; manufactured = hàng đúc/thổi/license. */
export type ProductionType = "pod" | "manufactured" | "unknown";

/**
 * Design in trên sản phẩm: quote = câu nói/câu đùa; text = chữ khác (tên, năm, "Class of", personalized);
 * art = hình minh hoạ/graphic in lên phôi; none = không có design in (tượng đúc, bóng trơn, đồ thổi…).
 */
export type DesignType = "quote" | "text" | "art" | "none" | "unknown";

export interface AsinClassification {
  asin: string;
  /** Ngách chủ đề, tiếng Anh, chữ thường, giống cách team ghi (vd "weight lifting", "racoon", "pizza"). */
  niche: string;
  /** Nhóm lớn của ngách (sport, food, animal, travel, job, hobby…) để lọc. */
  nicheGroup: string;
  material: OrnamentMaterial;
  form: OrnamentForm;
  personalized: boolean;
  production: ProductionType;
  /** Không có ở dữ liệu phân loại trước khi thêm trường này. */
  designType?: DesignType;
  /** Loại sản phẩm thật của ASIN (ornament, mug, tumbler, t-shirt…). Lượt cũ không có → dùng phôi của lượt. */
  productType?: string;
  /** AI đã xem ảnh để chốt loại sản phẩm (tiêu đề không nói sản phẩm là gì). Trước 16/12/2026 không có. */
  productTypeChecked?: boolean;
}

/** Từ khác cùng nghĩa hay gặp trong tiêu đề. */
const PRODUCT_WORD_ALIASES: Record<string, string[]> = { shirt: ["tee"], sweatshirt: ["hoodie", "crewneck"] };

/**
 * Tiêu đề có nói sản phẩm là gì không ("…To My Wife Blanket" → có; "Wife Gift from Husband…" → không).
 * Không nói thì loại sản phẩm AI đọc từ tiêu đề chỉ là đoán — phải xem ảnh (16/12/2026: xẻng múc kem bị ghi là chăn).
 */
export function titleNamesProduct(title: string, productType: string | undefined): boolean {
  if (!productType) return true;
  const text = ` ${title.toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
  // Chữ chính là chữ cuối: "gift basket" → basket ("gift" thì tiêu đề nào cũng có), "t-shirt" → shirt
  const head = productType.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).pop();
  if (!head || head.length < 3) return true;
  return [head, ...(PRODUCT_WORD_ALIASES[head] ?? [])].some((x) => new RegExp(` ${x}(s|es)? `).test(text));
}

/** Brand hãng lớn/nhà sản xuất truyền thống — không phải POD dù chất liệu là gì. */
const BIG_BRANDS = [
  "hallmark", "old world christmas", "kurt adler", "kurt s. adler", "swarovski", "department 56", "lenox",
  "christopher radko", "enesco", "precious moments", "disney", "jim shore", "byers' choice", "inge-glas",
  "polonaise", "rauch", "shatterproof", "national tree", "balsam hill", "waterford", "pandora", "lladro",
  "hamilton collection", "bradford exchange", "boston warehouse", "midwest-cbk", "ganz", "demdaco",
  "silvestri", "december diamonds", "clever creations", "trendy", "funko", "american greetings",
  // 17/12/2026: hàng thương hiệu / xưởng lọt bước AI phân loại POD (bình giữ nhiệt, hàng license thể thao, đồ gia dụng)
  "swig life", "yeti", "stanley", "hydrojug", "hydro flask", "simple modern", "rtic", "owala", "contigo", "tervis",
  "boelter brands", "topperscot", "wincraft", "fanmats", "rico industries", "foco", "grunt style", "kate spade",
  "mud pie", "spode", "marvel", "thymes", "collective home", "topadorn", "searoomy",
];

export function isBigBrand(brand: string): boolean {
  const b = brand.toLowerCase().trim();
  return Boolean(b) && BIG_BRANDS.some((big) => b === big || b.startsWith(`${big} `));
}

const sameTitleKey = (title: string) =>
  title.replace(/&(?:amp|quot|#39|apos);/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "").slice(0, 60);

/**
 * Tên sản phẩm dùng để đọc / phân loại / hiển thị. SellerSprite đôi khi giữ tên của mẫu khác (30/12/2026: Amazon "Just A
 * Girl Who Loves Otters", SellerSprite "… Loves Bees") nên ASIN bị chấm lạc đề oan. Hai tên cùng một mẫu → tên SellerSprite
 * (đủ chữ hơn); khác mẫu → tên trên Amazon, trừ khi ô search chỉ hiện nhãn ngắn ("Global Recycled Standard").
 */
export function rowTitle(row: { hit: { title?: string | null }; metrics?: { title?: string | null } | null }): string {
  const amazon = (row.hit.title ?? "").trim();
  const seller = (row.metrics?.title ?? "").trim();
  if (!amazon || !seller) return seller || amazon;
  const a = sameTitleKey(amazon);
  const b = sameTitleKey(seller);
  if (a.startsWith(b) || b.startsWith(a)) return seller;
  return amazon.split(/\s+/).length >= 4 ? amazon : seller;
}

/** Hãng chỉ in theo đơn lên phôi trơn — đọc ở brand hoặc đầu tên sản phẩm (SellerSprite hay thiếu brand). */
const PRINT_HOUSE_RE = /^\s*(?:3drose|cafepress|mugbrew)\b/i;

/**
 * AI đọc tiêu đề đôi khi ghi "manufactured" cho mug in của hãng in theo đơn ("MUGBREW Blue Sea Turtle … 11 OZ") dù các
 * mẫu khác cùng hãng là "pod" → sửa lại. Hàng tạo hình 3D hoặc không có design thì giữ nguyên kết quả AI.
 */
export function fixPrintHouseProduction(c: AsinClassification, brand: string, title: string): AsinClassification {
  if (c.production === "pod" || c.form === "3d" || c.designType === "none") return c;
  return PRINT_HOUSE_RE.test(brand) || PRINT_HOUSE_RE.test(title) ? { ...c, production: "pod" } : c;
}

export type BusinessModel = "POD" | "Hãng/xưởng" | "?";

/**
 * Suy ra mô hình bán: POD khi AI thấy kiểu in/khắc lên phôi trơn, hoặc hàng personalized (làm theo đơn),
 * và brand không phải hãng lớn. Hãng/xưởng khi là brand lớn hoặc AI thấy hàng đúc/thổi/license.
 */
export function detectBusinessModel(
  brand: string,
  production: ProductionType | undefined,
  personalized = false,
): BusinessModel {
  if (isBigBrand(brand)) return "Hãng/xưởng";
  if (production === "pod") return "POD";
  // Có in tên khách (kể cả phôi resin / thuỷ tinh 3D đúc sẵn) → in theo đơn được, tính là POD
  if (personalized) return "POD";
  if (production === "manufactured") return "Hãng/xưởng";
  return "?";
}

/** FBA / FBM / AMZ (Amazon tự bán) từ seller_type của SellerSprite. */
export function normalizeFulfillment(raw: string): "FBA" | "FBM" | "AMZ" | "" {
  const v = raw.toUpperCase();
  if (v.includes("AMZ") || v === "AMAZON") return "AMZ";
  if (v.includes("FBA")) return "FBA";
  if (v.includes("FBM") || v.includes("MFN") || v.includes("MERCHANT")) return "FBM";
  return "";
}

export interface KeywordRank {
  asin: string;
  keyword: string;
  organicRank: number | null;
  /** Ngày SellerSprite ghi nhận rank (ISO). Lượt chạy trước 01/12/2026 không có các trường dưới. */
  organicRankAt?: string | null;
  /** Vị trí quảng cáo Sponsored (SP rank); null = không thấy ASIN chạy QC trên keyword này. */
  adRank?: number | null;
  adRankPage?: number | null;
  adRankAt?: string | null;
  searchVolume: number | null;
  /** Giá thầu PPC gợi ý (SellerSprite "bid"); bidMin–bidMax là khoảng. */
  cpc: number | null;
  // --- Các số giống cột Cerebro; lượt chạy trước 01/12/2026 không có ---
  /** Lượt mua/tháng từ keyword (Keyword Sales). */
  purchases?: number | null;
  purchaseRate?: number | null;
  bidMin?: number | null;
  bidMax?: number | null;
  /** Số ASIN đang chạy QC trên keyword (Sponsored ASINs). */
  sponsoredAsins?: number | null;
  competingProducts?: number | null;
  /** Số đơn cần trong 8 ngày để lên trang 1 (tương đương CPR). */
  spr?: number | null;
  titleDensity?: number | null;
  supplyDemandRatio?: number | null;
  clickRate?: number | null;
  /** Search volume theo tháng, cũ → mới. */
  monthlySearches?: Array<[string, number]>;
  /** Nguồn số liệu keyword; trống = SellerSprite (lượt cũ). */
  source?: "helium10" | "sellersprite";
  /** % đổi search volume 30 ngày do nguồn tính sẵn (Cerebro). Có thì ưu tiên hơn monthlySearches. */
  svTrend?: number | null;
  /** Cerebro IQ Score. */
  iqScore?: number | null;
  /** ASIN này đang giữ badge Amazon's Choice cho keyword (Cerebro). */
  amazonChoice?: boolean;
}

/** Sales ước tính của Helium 10 cho ASIN (Black Box sales estimator), lấy cùng lượt Cerebro. */
export interface Helium10AsinSales {
  monthlySales: number | null;
  bsr: number | null;
  fetchedAt: string;
}

/** % thay đổi search volume tháng gần nhất so với tháng trước (như "Search Volume Trend" của Cerebro). */
export function searchVolumeTrend(rank: Pick<KeywordRank, "monthlySearches" | "svTrend">): number | null {
  if (rank.svTrend != null) return Math.round(rank.svTrend);
  const months = rank.monthlySearches ?? [];
  if (months.length < 2) return null;
  const [, prev] = months[months.length - 2];
  const [, last] = months[months.length - 1];
  return prev > 0 ? Math.round(((last - prev) / prev) * 100) : null;
}

export interface NicheResearchRow {
  hit: SearchHit;
  /** Mọi kiểu sắp xếp/trang đã thấy ASIN, vd "relevance p1#3, newest p2#10". */
  seenAt: string[];
  metrics: AsinMetrics | null;
  classification: AsinClassification | null;
  keywords: KeywordRank[];
  /** Sales Helium 10 (chỉ có với ASIN được tra Cerebro). Giữ riêng, không trộn với số SellerSprite. */
  h10?: Helium10AsinSales | null;
  /** Lúc bấm crawl lại riêng ASIN (số liệu + keyword là bản mới nhất, không còn là số lúc quét). */
  refreshedAt?: string;
  /**
   * AI đã đọc tiêu đề và thấy ASIN không thuộc chủ đề keyword của lượt (vd "singer ornament" ra máy khâu Singer).
   * true = loại khỏi tổng / thống kê của ngách (dòng vẫn giữ để hoàn tác); false = đã kiểm tra, đúng chủ đề;
   * không có = chưa kiểm tra (lượt cũ).
   */
  offTopic?: boolean;
  /** Người dùng bấm X "Lạc đề" (không phải AI) — AI chấm lại không được ghi đè. */
  offTopicByUser?: boolean;
  /** Mức AI chấm chủ đề (từ 16/12/2026): exact = đúng chủ đề, close = gần, off = lạc đề (offTopic = true). */
  relevance?: RelevanceLevel;
  /** Phiên bản bộ luật chấm chủ đề (RELEVANCE_VERSION) — khác bản hiện tại thì quét lại chấm lại. */
  relevanceVersion?: number;
  /** Lần quét này không gặp, mang sang từ lần quét trước (ISO lúc quét lần đó) — merge-scans.ts. */
  carriedFromAt?: string;
}

export type RelevanceLevel = "exact" | "close" | "off";

const ASIN_RE = /(?:\/dp\/|\/gp\/product\/|\/product\/|asin=)([A-Z0-9]{10})(?=[/?&#]|$)/i;

/** Lấy ASIN từ link Amazon (dp, gp/product) hoặc chuỗi chính là ASIN. */
export function extractAsin(input: string): string | null {
  const trimmed = input.trim();
  if (/^[A-Z0-9]{10}$/i.test(trimmed)) return trimmed.toUpperCase();
  const match = trimmed.match(ASIN_RE);
  return match ? match[1].toUpperCase() : null;
}

/** Chuẩn hoá tên ngách để gộp: chữ thường, bỏ "ornament(s)" và năm, gộp khoảng trắng. */
export function normalizeNiche(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/\b(ornaments?|20\d\d)\b/g, " ")
    .replace(/[^a-z0-9&' -]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || "generic";
}

/** Đọc số từ "1K+ bought in past month" → 1000; không có thì null. */
export function parseBoughtPastMonth(text: string): number | null {
  const match = text.match(/([\d.,]+)\s*([kK])?\+?\s*bought/);
  if (!match) return null;
  const base = Number(match[1].replace(/,/g, ""));
  if (!Number.isFinite(base)) return null;
  return Math.round(match[2] ? base * 1000 : base);
}

/** Top keyword hiển thị trong cột "Top Ranking Kw": rank tự nhiên tốt (≤ maxRank), ưu tiên search volume lớn. */
export function pickTopKeywords(ranks: KeywordRank[], limit = 5, maxRank = 20): KeywordRank[] {
  return ranks
    .filter((r) => r.organicRank != null && r.organicRank <= maxRank)
    .sort(
      (a, b) =>
        (b.searchVolume ?? 0) - (a.searchVolume ?? 0) || (a.organicRank ?? 999) - (b.organicRank ?? 999),
    )
    .slice(0, limit);
}

/** Keyword ASIN đang chạy quảng cáo (có SP rank), ưu tiên search volume lớn rồi vị trí QC tốt. */
export function pickAdKeywords(ranks: KeywordRank[], limit = 3): KeywordRank[] {
  return ranks
    .filter((r) => r.adRank != null)
    .sort((a, b) => (b.searchVolume ?? 0) - (a.searchVolume ?? 0) || (a.adRank ?? 999) - (b.adRank ?? 999))
    .slice(0, limit);
}

export function sellerStoreUrl(sellerId: string): string {
  return sellerId ? `https://www.amazon.com/sp?seller=${sellerId}` : "";
}
