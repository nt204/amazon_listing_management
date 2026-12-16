// Art có căn cứ cho một ý tưởng (từ 16/12/2026): AI không tự nghĩ art, mà GHÉP các phần của mẫu đang bán.
// Nguồn: (1) mẫu bán chạy của ngách trên đúng phôi đích, (2) mẫu bán chạy của ngách trên phôi khác.
// AI liệt kê những gì thấy trên từng mẫu (SampleInventory) rồi chọn theo mã; code dựng biến thể. Biến thể phải ghép từ ≥ 2 mẫu
// (một mẫu = chép), mỗi mẫu góp tối đa một nửa số phần. Câu chữ in trên sản phẩm kèm một cụm người mua hay gõ → tra lượt tìm (nguồn 3).
// Hàm thuần — không DB / mạng.
import { phoiKey, phoiLabel, type GapCandidate, type ScoutAsin } from "./gap-scout";
import { ipRiskOf } from "./ip-risk";

/** Một mẫu đang bán làm nguồn ghép art. */
export interface ArtSource {
  id: string;
  asin: string;
  title: string;
  image: string;
  sales: number;
  phoiLabel: string;
  /** Mẫu trên đúng phôi đích (nguồn 1); false = cùng ngách trên phôi khác (nguồn 2). */
  onTarget: boolean;
}

/** Một phần của art (bố cục, câu chữ, hình, kiểu chữ, cá nhân hoá, màu) lấy từ một mẫu đang bán. */
export interface ArtPart {
  what: string;
  text: string;
  asin: string;
}

export interface ArtVariant {
  headline: string;
  /** Câu chữ in trên sản phẩm (tiếng Anh); không có chữ thì rỗng. */
  quote: string;
  /** Cụm 2–4 chữ người mua gõ tìm, rút từ câu chữ / hình. */
  searchPhrase: string;
  parts: ArtPart[];
  /** Lượt tìm của cụm (keyword lớn nhất chứa đủ các chữ của cụm). null = chưa có số. */
  phrase?: { keyword: string; volume: number } | null;
}

const MAX_ON_TARGET = 4;
const MAX_OTHER = 3;

/** Đánh số mẫu nguồn gửi AI: mẫu trên phôi đích trước, rồi cùng ngách trên phôi khác. Chỉ mẫu có ảnh. */
export function artSources(gap: Pick<GapCandidate, "kind" | "phoi" | "nicheTop" | "nicheOtherTop">): ArtSource[] {
  const transfer = (gap.kind ?? "transfer") === "transfer";
  // Chuyển phôi: phôi đích gần như chưa có mẫu → nicheTop là mẫu của ngách trên phôi khác
  const onTarget = transfer ? [] : gap.nicheTop.slice(0, MAX_ON_TARGET);
  const other = transfer ? gap.nicheTop.slice(0, MAX_ON_TARGET + 1) : (gap.nicheOtherTop ?? []).slice(0, MAX_OTHER);
  const out: ArtSource[] = [];
  const seen = new Set<string>();
  for (const a of [...onTarget, ...other] as ScoutAsin[]) {
    // Mẫu dính bản quyền (phim, nhân vật, đội thể thao…) không làm nguồn ghép
    if (!a.image || seen.has(a.asin) || ipRiskOf(a.title)) continue;
    seen.add(a.asin);
    const key = phoiKey(a);
    out.push({
      id: `M${out.length + 1}`,
      asin: a.asin,
      title: a.title,
      image: a.image,
      sales: a.sales,
      phoiLabel: phoiLabel(key),
      onTarget: key === gap.phoi,
    });
  }
  return out;
}

const text = (v: unknown) => String(v ?? "").trim();

/**
 * Những gì AI THẤY trên ảnh một mẫu nguồn (liệt kê trước khi ghép). Chữ chép nguyên văn; phần ghép chỉ được chọn theo
 * mã (M1.art, M3.product_text.0…) — code dựng biến thể từ đây, AI không viết lại được (16/12/2026: AI từng lấy tiêu đề
 * listing làm câu in, lấy chữ trên thiệp kèm làm chữ in trên sản phẩm, trộn "squishy hunting" với săn hươu).
 */
export interface SampleInventory {
  /** Nghĩa chủ đề của mẫu, 1–3 chữ tiếng Anh ("deer hunting", "squishy hunting"). */
  theme: string;
  /** Mẫu đúng nghĩa thường của ngách (false: "squishy hunting" trong ngách "hunting") — không dùng làm nguồn. */
  matchesNiche: boolean;
  /** Chữ và hình là một khối (câu chơi chữ minh hoạ bằng hình, vd "F-Caw-F" + con quạ): không tách khỏi nhau. */
  textArtLinked: boolean;
  /** Chữ in / khắc TRÊN sản phẩm, nguyên văn. */
  productText: string[];
  /** Chữ trên thiệp / bao bì tặng kèm, nguyên văn. */
  cardText: string[];
  art: string;
  layout: string;
  personalization: string;
  style: string;
}

const ELEMENT_VI: Record<string, string> = {
  product_text: "câu chữ",
  card_text: "thiệp kèm",
  art: "hình minh hoạ",
  layout: "bố cục",
  personalization: "cá nhân hoá",
  style: "kiểu chữ / màu",
};

const strings = (v: unknown) => (Array.isArray(v) ? v.map(text).filter(Boolean) : text(v) ? [text(v)] : []);
const NONE = /^(không|none|no|n\/a|-|không có|không thấy)\.?$/i;
const present = (v: string) => (v && !NONE.test(v) ? v : "");

export function parseInventory(raw: unknown, sources: ArtSource[]): Map<string, SampleInventory> {
  const out = new Map<string, SampleInventory>();
  if (!raw || typeof raw !== "object") return out;
  // Dạng mảng [{id: "M1", …}] (mặc định) hoặc object {M1: {…}}
  const byId: Record<string, unknown> = Array.isArray(raw)
    ? Object.fromEntries(raw.map((r, i) => [text((r as Record<string, unknown>)?.id).toUpperCase() || `M${i + 1}`, r]))
    : (raw as Record<string, unknown>);
  for (const s of sources) {
    const r = byId[s.id] ?? byId[s.id.toLowerCase()];
    if (!r || typeof r !== "object") continue;
    const q = r as Record<string, unknown>;
    out.set(s.id, {
      theme: text(q.theme).toLowerCase(),
      matchesNiche: q.matches_niche !== false,
      textArtLinked: q.text_art_linked === true,
      // Năm / chữ quá ngắn không phải câu chữ (năm là phần cá nhân hoá)
      productText: strings(q.product_text).filter((t) => !NONE.test(t) && !isTrivialText(t)),
      cardText: strings(q.card_text).filter((t) => !NONE.test(t)),
      art: present(text(q.art)),
      layout: present(text(q.layout)),
      personalization: present(text(q.personalization)),
      style: present(text(q.style)),
    });
  }
  return out;
}

/** Chữ in không có giá trị làm câu chữ: chỉ năm / số, hoặc chỉ chữ chung chung ("Christmas", "Merry Christmas 2026"). */
function isTrivialText(t: string): boolean {
  const words = t.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean);
  if (!words.length || words.every((w) => /^\d+$/.test(w) || TRIVIAL_TEXT.has(w))) return true;
  // Họ gia đình của khách trên mẫu ("The Johnson Family", "Smith & Jones Family 2026") là cá nhân hoá, không phải câu chữ
  return /^(the\s+)?[a-z]+(\s*(&|and)\s*[a-z]+)?\s+family(\s+\d{4})?$/i.test(t.trim().replace(/[.!]+$/, ""));
}
const TRIVIAL_TEXT = new Set(["christmas", "xmas", "merry", "happy", "holidays", "holiday", "noel", "season", "greetings"]);

const themeWords = (t: string) => new Set(t.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean));

/** Chữ chung chung không nói gì về art (tên phôi, dịp, năm) — bỏ khỏi cụm tìm kiếm. */
const GENERIC_WORDS = new Set([
  "christmas", "xmas", "ornament", "ornaments", "gift", "gifts", "for", "personalized", "custom", "2025", "2026",
  "2027", "decor", "decoration", "decorations",
]);

/**
 * Cụm tìm kiếm cho art: bỏ tên phôi + chữ chung chung; còn lại chỉ là tên ngách (vd "dog christmas ornament" → "dog")
 * thì null — đã có keyword ngách riêng, không chứng minh thêm gì cho art.
 */
export function artSearchPhrase(raw: string, nicheLabel: string, productType: string): string {
  const drop = new Set([...GENERIC_WORDS, ...themeWords(productType), ...[...themeWords(productType)].map((w) => `${w}s`)]);
  const words = raw.toLowerCase().replace(/[^a-z0-9' ]+/g, " ").split(/\s+/).filter((w) => w && !drop.has(w));
  const niche = themeWords(nicheLabel);
  if (!words.length || words.every((w) => niche.has(w.replace(/'s$/, "")) || niche.has(w))) return "";
  return words.join(" ");
}

/**
 * Dựng biến thể từ mã AI chọn ("M1.layout", "M3.product_text.0"). Mã không có trong bảng liệt kê / mẫu lạc nghĩa ngách
 * → bỏ phần đó. Biến thể phải ghép thật (isRealMix). Câu in = các product_text đã chọn. Tối đa 3 biến thể.
 * rejected: lý do từng biến thể bị loại (gửi lại AI để làm lại).
 */
export function buildVariants(
  raw: unknown,
  sources: ArtSource[],
  inventory: Map<string, SampleInventory>,
  ctx: { nicheLabel: string; productType: string },
  rejected: string[] = [],
): ArtVariant[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map(sources.map((s) => [s.id, s]));
  const out: ArtVariant[] = [];
  for (const v of raw) {
    if (!v || typeof v !== "object") continue;
    const r = v as Record<string, unknown>;
    const parts: ArtPart[] = [];
    const quote: string[] = [];
    const seen = new Set<string>();
    for (const ref of strings(r.use)) {
      const m = ref.trim().match(/^(M\d+)\.([a-z_]+)(?:\.(\d+))?$/i);
      if (!m || seen.has(ref.toUpperCase())) continue;
      seen.add(ref.toUpperCase());
      const id = m[1].toUpperCase();
      const field = m[2].toLowerCase();
      const inv = inventory.get(id);
      const src = byId.get(id);
      if (!inv || !src || !ELEMENT_VI[field] || !inv.matchesNiche) continue;
      let value = "";
      if (field === "product_text" || field === "card_text") {
        const list = field === "product_text" ? inv.productText : inv.cardText;
        value = m[3] != null ? (list[Number(m[3])] ?? "") : list.join(" / ");
        if (value && field === "product_text") quote.push(value);
      } else {
        value = (inv as unknown as Record<string, string>)[field] ?? "";
      }
      if (!value) continue;
      // Nhiều dòng chữ của cùng một mẫu = một phần (không đếm thành nhiều phần để lách luật ghép)
      const same = parts.find((p) => p.asin === src.asin && p.what === ELEMENT_VI[field]);
      if (same) same.text = `${same.text} / ${value}`;
      else parts.push({ what: ELEMENT_VI[field], text: value, asin: src.asin });
    }
    const name = text(r.headline) || `biến thể ${out.length + 1}`;
    if (parts.length < 2 || new Set(parts.map((p) => p.asin)).size < 2) {
      rejected.push(`"${name}": phải ghép từ ít nhất 2 mẫu đúng nghĩa ngách, mỗi phần là mã có thật ở samples`);
      continue;
    }
    // Câu chơi chữ: chữ của mẫu chỉ có nghĩa với hình của chính mẫu đó (và ngược lại)
    const textSrc = new Set(parts.filter((p) => p.what === ELEMENT_VI.product_text).map((p) => p.asin));
    const artSrc = parts.find((p) => p.what === ELEMENT_VI.art)?.asin;
    const linked = sources.filter((s) => inventory.get(s.id)?.textArtLinked).map((s) => s.asin);
    const broken = linked.find((a) => (textSrc.has(a) && artSrc != null && artSrc !== a) || (artSrc === a && textSrc.size > 0 && !textSrc.has(a)));
    if (broken) {
      const id = sources.find((s) => s.asin === broken)?.id ?? "";
      rejected.push(`"${name}": chữ và hình của ${id} là một câu chơi chữ, không tách ra ghép với hình/chữ mẫu khác`);
      continue;
    }
    if (!isRealMix(parts)) {
      rejected.push(`"${name}": một mẫu góp quá nửa số phần, hoặc hình và bố cục cùng một mẫu (= chép mẫu đó)`);
      continue;
    }
    out.push({
      headline: text(r.headline),
      quote: quote.join(" / "),
      searchPhrase: artSearchPhrase(text(r.search_phrase), ctx.nicheLabel, ctx.productType),
      parts,
    });
    if (out.length === 3) break;
  }
  return out;
}

/**
 * Ghép thật, không phải chép (chỉ tính phần trên sản phẩm — thiệp kèm không tính): ≥ 2 mẫu, mỗi mẫu góp tối đa một nửa
 * số phần, và hình minh hoạ với bố cục không cùng một mẫu (cùng hình + bố cục = chính design đó).
 */
export function isRealMix(parts: ArtPart[]): boolean {
  const onProduct = parts.filter((p) => p.what !== ELEMENT_VI.card_text);
  const count = new Map<string, number>();
  for (const p of onProduct) count.set(p.asin, (count.get(p.asin) ?? 0) + 1);
  if (count.size < 2 || Math.max(...count.values()) > Math.ceil(onProduct.length / 2)) return false;
  const art = onProduct.find((p) => p.what === ELEMENT_VI.art);
  const layout = onProduct.find((p) => p.what === ELEMENT_VI.layout);
  return !(art && layout && art.asin === layout.asin);
}

/**
 * Mẫu LIKE cho cụm tìm kiếm: bỏ dấu nháy / "'s" để "grandma's kitchen" khớp cả "grandmas kitchen", "grandma kitchen
 * sign". null nếu cụm quá ngắn (1 chữ ngắn) — không đủ nghĩa để đo.
 */
export function phraseLikePattern(phrase: string): string | null {
  const words = phrase
    .toLowerCase()
    .replace(/['’]s\b/g, "")
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length || (words.length === 1 && words[0].length < 5)) return null;
  return `%${words.join("%")}%`;
}

/** Tóm biến thể một câu (lượt cũ / ảnh AI / tìm kiếm dùng chung trường change). */
export const variantSummary = (v: ArtVariant) =>
  [v.headline, ...v.parts.map((p) => (p.what ? `${p.what}: ${p.text}` : p.text))].filter(Boolean).join("; ");
