// Art có căn cứ cho một ý tưởng (từ 16/12/2026): AI không tự nghĩ art, mà GHÉP các phần của mẫu đang bán.
// Nguồn: (1) mẫu bán chạy của ngách trên đúng phôi đích, (2) mẫu bán chạy của ngách trên phôi khác.
// Mỗi phần của art phải dẫn đúng một mẫu nguồn (M1, M2…); phần không có nguồn bị loại. Biến thể phải ghép từ ≥ 2 mẫu
// (một mẫu = chép), mỗi mẫu góp tối đa một nửa số phần. Câu chữ in trên sản phẩm kèm một cụm người mua hay gõ → tra lượt tìm (nguồn 3).
// Hàm thuần — không DB / mạng.
import { phoiKey, phoiLabel, type GapCandidate, type ScoutAsin } from "./gap-scout";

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
    if (!a.image || seen.has(a.asin)) continue;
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
 * Đọc biến thể AI trả về, chỉ giữ phần dẫn đúng mẫu nguồn; biến thể phải còn ≥ 2 phần từ ≥ 2 mẫu khác nhau.
 * Tối đa 3 biến thể.
 */
export function parseVariants(raw: unknown, sources: ArtSource[]): ArtVariant[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map(sources.map((s) => [s.id.toUpperCase(), s]));
  const out: ArtVariant[] = [];
  for (const v of raw) {
    if (!v || typeof v !== "object") continue;
    const r = v as Record<string, unknown>;
    const parts = (Array.isArray(r.parts) ? r.parts : [])
      .map((p) => {
        const q = (p ?? {}) as Record<string, unknown>;
        const src = byId.get(text(q.from).toUpperCase().replace(/[^A-Z0-9]/g, ""));
        // AI hay chèn "từ M3" / "(M1)" vào câu — nguồn đã hiện riêng
        const body = text(q.text).replace(/\s*\((?:từ\s+)?M\d+\)|\s+(?:lấy từ|từ|theo)\s+M\d+\b/gi, "").replace(/\s+\./g, ".").trim();
        return src && body ? { what: text(q.what), text: body, asin: src.asin } : null;
      })
      .filter((p): p is ArtPart => p != null);
    if (parts.length < 2 || !isRealMix(parts)) continue;
    out.push({ headline: text(r.headline), quote: text(r.quote), searchPhrase: text(r.search_phrase).toLowerCase(), parts });
    if (out.length === 3) break;
  }
  return out;
}

/** Ghép thật, không phải chép: ≥ 2 mẫu, mỗi mẫu góp tối đa một nửa số phần (lấy 5/6 phần từ 1 mẫu = chép). */
export function isRealMix(parts: ArtPart[]): boolean {
  const count = new Map<string, number>();
  for (const p of parts) count.set(p.asin, (count.get(p.asin) ?? 0) + 1);
  return count.size >= 2 && Math.max(...count.values()) <= Math.ceil(parts.length / 2);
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
