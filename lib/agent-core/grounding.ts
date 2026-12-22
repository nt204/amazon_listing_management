// Đối chiếu từng con số trong câu trả lời với kết quả tool của CHÍNH lượt này (chống bịa số). Hàm thuần, không gọi AI.
//
// Một con số được coi là CÓ NGUỒN khi:
//   1. khớp một số trong kết quả tool / câu hỏi (sau khi làm tròn đúng số chữ số thập phân đang hiển thị); hoặc
//   2. tính được từ các số có nguồn khác NGAY TRONG câu trả lời: cộng, trừ, tỷ lệ, % thay đổi.
// Cố ý KHÔNG dò tổ hợp trên toàn bộ số của tool: kết quả có hàng nghìn số thì số bịa nào cũng "ghép" ra được.
// Số trong lời dặn (ví dụ minh họa) không tính là nguồn: model chép số ví dụ là bịa.

export interface NumberToken {
  /** Đúng chữ trong câu trả lời, vd "$18,749", "24.5%". */
  raw: string;
  index: number;
  value: number;
  /** Sai số cho phép do làm tròn khi hiển thị. */
  tolerance: number;
  kind: "money" | "percent" | "plain";
}

export interface GroundingResult {
  checked: number;
  ungrounded: string[];
  tokens: NumberToken[];
}

const NUMBER =
  /(?<![\p{L}\d_./-])([-−+]?\s?)(\$\s?)?([-−]?)(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d{1,3}(?:\.\d{3}){2,}(?:,\d+)?|\d{1,3}(?:\.\d{3})+,\d{1,2}(?!\d)|\d+,\d{1,2}(?![\d,])|\d+(?:\.\d+)?)(\s?(?:%|[kKmM](?![\p{L}\d])))?(?![\p{L}\d_]|[./-]\d)/gu;

/** "1.234": với tiền là hàng nghìn; với số thường thì chưa rõ là 1234 hay 1,234 (checkGrounding thử cả hai). */
const THOUSANDS_DOT = /^[1-9]\d{0,2}\.\d{3}$/;

/** Bỏ ngày tháng và link (thay bằng khoảng trắng để giữ nguyên vị trí ký tự). */
function maskNonMetrics(text: string) {
  const blank = (m: string) => " ".repeat(m.length);
  return text
    .replace(/\]\([^)]*\)/g, blank)
    .replace(/https?:\/\/\S+/g, blank)
    .replace(/\b\d{4}-\d{2}(?:-\d{2})?\b/g, blank)
    .replace(/(?<![\d$.,])\d{1,2}\/\d{1,2}(?:\/\d{2,4})?(?![\d%])/g, blank)
    .replace(/(?<![\d$.,])\d{1,2}\/\d{4}(?!\d)/g, blank)
    // Số thứ tự đầu dòng: "1. ", "2) "
    .replace(/^(\s*(?:[-•*]\s*)?(?:\*\*)?)(\d{1,3})(?=[.)]\s)/gm, (_m, pre: string, n: string) => pre + " ".repeat(n.length));
}

export function extractNumbers(text: string): NumberToken[] {
  const out: NumberToken[] = [];
  for (const m of maskNonMetrics(text).matchAll(NUMBER)) {
    // Kiểu Việt: "49,8" là số lẻ, "1.234.567" / "30.227,98" / "$30.227" là hàng nghìn → đưa về kiểu Anh trước khi đọc
    const vietnamese = /^\d+,\d{1,2}$|^\d{1,3}(?:\.\d{3}){2,}|^\d{1,3}(?:\.\d{3})+,\d/.test(m[4]) || (m[2] && THOUSANDS_DOT.test(m[4]));
    const digits = vietnamese ? m[4].replace(/\./g, "").replace(",", ".") : m[4];
    const suffix = (m[5] ?? "").trim().toLowerCase();
    const scale = suffix === "k" ? 1_000 : suffix === "m" ? 1_000_000 : 1;
    const decimals = digits.split(".")[1]?.length ?? 0;
    const lead = m[0].length - m[0].trimStart().length;
    out.push({
      raw: m[0].trim(),
      index: m.index + lead,
      value: Math.abs(Number(digits.replace(/,/g, ""))) * scale,
      tolerance: 0.5 * 10 ** -decimals * scale + 1e-9,
      kind: m[2] ? "money" : suffix === "%" ? "percent" : "plain",
    });
  }
  return out;
}

/** Số cần soát: tiền, %, số lẻ và số nguyên từ 32. Số nguyên nhỏ (ngày, số thứ tự, "3 SKU") và năm thì bỏ qua. */
function needsCheck(token: NumberToken) {
  if (token.kind !== "plain") return token.value !== 0;
  if (Number.isInteger(token.value)) {
    if (token.value < 32) return false;
    if (token.value >= 2020 && token.value <= 2039 && !token.raw.includes(",")) return false;
  }
  return token.value !== 0;
}

/** Mọi số nằm trong kết quả tool (kể cả số trong chuỗi như "$1,234" hay "12.5%"). */
export function collectSourceNumbers(sources: unknown[]): number[] {
  const found = new Set<number>();
  const visit = (value: unknown, depth: number) => {
    if (depth > 12 || value == null) return;
    if (typeof value === "number") {
      if (Number.isFinite(value)) found.add(Math.abs(value));
    } else if (typeof value === "string") {
      if (value !== "" && Number.isFinite(Number(value))) found.add(Math.abs(Number(value)));
      else for (const token of extractNumbers(value)) found.add(token.value);
    } else if (Array.isArray(value)) {
      // Số phần tử của danh sách là một con số hợp lệ ("tìm thấy 48 search term")
      found.add(value.length);
      for (const item of value) visit(item, depth + 1);
    } else if (typeof value === "object") {
      // "instructions" là lời dặn cách trình bày, có thể chứa số ví dụ → không phải dữ liệu
      // "question" là câu model tự viết khi giao việc cho agent khác: số trong đó chưa có nguồn.
      for (const [key, item] of Object.entries(value)) if (key !== "instructions" && key !== "question") visit(item, depth + 1);
    }
  };
  for (const source of sources) visit(source, 0);
  return [...found].sort((a, b) => a - b);
}

function hasNear(sorted: number[], value: number, tolerance: number) {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < value - tolerance) lo = mid + 1;
    else hi = mid;
  }
  return lo < sorted.length && sorted[lo] <= value + tolerance;
}

export function checkGrounding(answer: string, sources: unknown[]): GroundingResult {
  const all = extractNumbers(answer);
  const tokens = all.filter(needsCheck);
  const sorted = collectSourceNumbers(sources);
  const direct = (token: NumberToken) =>
    hasNear(sorted, token.value, token.tolerance) ||
    (token.kind === "plain" && THOUSANDS_DOT.test(token.raw) && hasNear(sorted, token.value * 1000, 0.5)) ||
    // Tool lưu tỷ lệ dạng 0.245, câu trả lời viết 24.5%
    (token.kind === "percent" && hasNear(sorted, token.value / 100, token.tolerance / 100));

  const grounded = tokens.filter(direct);
  let pending = tokens.filter((token) => !direct(token));
  // Số nguyên nhỏ trong câu (vd "14 ngày") được dùng làm mẫu số khi tính trung bình
  const divisors = all.filter((t) => t.kind === "plain" && Number.isInteger(t.value) && t.value >= 2 && t.value <= 366);

  const derived = (token: NumberToken) => {
    const near = (value: number, slack: number) => Math.abs(Math.abs(value) - token.value) <= token.tolerance + slack;
    const base = grounded.filter((t) => t !== token);
    if (token.kind !== "percent") {
      const same = base.filter((t) => t.kind === token.kind);
      if (same.length >= 2) {
        const total = same.reduce((sum, t) => sum + t.value, 0);
        if (near(total, same.reduce((sum, t) => sum + t.tolerance, 0))) return true;
      }
      for (const a of same) for (const b of same) {
        if (a === b) continue;
        const slack = a.tolerance + b.tolerance;
        if (near(a.value + b.value, slack) || near(a.value - b.value, slack)) return true;
      }
      return base.some((a) => a.kind === token.kind && divisors.some((d) => near(a.value / d.value, a.tolerance / d.value)));
    }
    for (const a of base) for (const b of base) {
      if (a === b || a.kind !== b.kind) continue;
      if (a.kind === "percent") {
        if (near(a.value - b.value, a.tolerance + b.tolerance)) return true;
      } else if (b.value) {
        const ratio = (a.value / b.value) * 100;
        const slack = ratio * (a.tolerance / Math.max(a.value, 1e-9) + b.tolerance / b.value);
        if (near(ratio, slack) || near(ratio - 100, slack)) return true;
      }
    }
    return false;
  };

  // Lặp lại vì một số suy ra được có thể là gốc cho số khác (tổng → tỷ trọng)
  for (let round = 0; round < 3 && pending.length; round++) {
    const next = pending.filter(derived);
    if (!next.length) break;
    grounded.push(...next);
    pending = pending.filter((token) => !next.includes(token));
  }
  return { checked: tokens.length, ungrounded: [...new Set(pending.map((t) => t.raw))], tokens: pending };
}

export const UNVERIFIED_MARK = "(số chưa xác minh)";

/** Thay các con số không có nguồn bằng nhãn, giữ nguyên phần còn lại của câu trả lời. */
export function redactUngrounded(answer: string, tokens: NumberToken[]) {
  let text = answer;
  for (const token of [...tokens].sort((a, b) => b.index - a.index)) {
    text = text.slice(0, token.index) + UNVERIFIED_MARK + text.slice(token.index + token.raw.length);
  }
  return tokens.length
    ? `${text}\n\n⚠️ Có ${tokens.length} con số mình không đối chiếu được với dữ liệu nên đã bỏ ra. Bạn hỏi lại kèm store và khoảng ngày cụ thể nhé.`
    : text;
}
