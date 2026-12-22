// Đối chiếu KHOẢNG NGÀY trong câu trả lời với kỳ mà tool thật sự trả về ở lượt này. Hàm thuần, không gọi AI.
// Bổ sung cho grounding.ts: số có thật nhưng của kỳ khác thì đối chiếu số không bắt được
// (22/12/2026: hỏi lãi SKU cả tháng, tool trả 1 ngày 14/12, câu trả lời ghi "01/12 đến 14/12").
//
// Chỉ kết luận sai khi chắc: tool có trả kỳ rõ ràng, và câu trả lời nêu một khoảng ngày không khớp kỳ nào.
// Câu trả lời chỉ viết "tháng này" mà không ghi ngày thì không kiểm được ở đây.

export interface ToolCallData {
  input: unknown;
  output: unknown;
}

interface Range {
  start: string;
  end: string;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const ISO_START = /^(\d{4}-\d{2}-\d{2})T/;
const pad = (n: string) => n.padStart(2, "0");
const lastDay = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();

const SEP = String.raw`\s*(?:-|–|—|→|~|đến|tới|to)\s*(?:hết\s+)?(?:ngày\s+)?`;
const DMY = String.raw`(\d{1,2})/(\d{1,2})(?:/(\d{4}))?`;
const RANGE_DMY = new RegExp(String.raw`(?<![\d/])${DMY}${SEP}${DMY}(?![\d/])`, "giu");
const RANGE_DAY = new RegExp(String.raw`(?<![\d/.,$])(\d{1,2})${SEP}${DMY}(?![\d/])`, "giu");
const RANGE_ISO = new RegExp(String.raw`(\d{4}-\d{2}-\d{2})${SEP}(\d{4}-\d{2}-\d{2})`, "giu");

/** Khoảng ngày viết trong câu chữ. Thiếu năm thì để "????" và so theo ngày-tháng. */
function rangesInText(text: string): Array<Range & { raw: string }> {
  const out: Array<Range & { raw: string }> = [];
  const add = (raw: string, d1: string, m1: string, y1: string, d2: string, m2: string, y2: string) => {
    if (+m1 < 1 || +m1 > 12 || +m2 < 1 || +m2 > 12 || +d1 < 1 || +d1 > 31 || +d2 < 1 || +d2 > 31) return;
    out.push({ raw, start: `${y1}-${pad(m1)}-${pad(d1)}`, end: `${y2}-${pad(m2)}-${pad(d2)}` });
  };
  let rest = text.replace(/[*_`]/g, "").replace(/\]\([^)]*\)/g, "]").replace(/https?:\/\/\S+/g, "");
  rest = rest.replace(RANGE_ISO, (raw, start: string, end: string) => {
    out.push({ raw, start, end });
    return " ";
  });
  rest = rest.replace(RANGE_DMY, (raw, d1, m1, y1, d2, m2, y2) => {
    // Thiếu năm ở một đầu: lấy năm của đầu kia, trừ khi vắt qua năm mới
    const crosses = +m1 > +m2;
    add(raw, d1, m1, y1 ?? (y2 && !crosses ? y2 : "????"), d2, m2, y2 ?? (y1 && !crosses ? y1 : "????"));
    return " ";
  });
  rest.replace(RANGE_DAY, (raw, d1, d2, m2, y2) => {
    if (+d1 <= +d2) add(raw, d1, m2, y2 ?? "????", d2, m2, y2 ?? "????");
    return " ";
  });
  return out;
}

const sameDay = (a: string, b: string) => (a.startsWith("????") || b.startsWith("????") ? a.slice(4) === b.slice(4) : a === b);

function collect(value: unknown, ranges: Range[], days: Set<string>, depth = 0) {
  if (depth > 12 || value == null) return;
  if (typeof value === "string") {
    if (value.length > 12) ranges.push(...rangesInText(value));
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collect(item, ranges, days, depth + 1);
    return;
  }
  if (typeof value !== "object") return;
  const dates: string[] = [];
  for (const [key, item] of Object.entries(value)) {
    if (key === "question" || key === "instructions") continue;
    if (typeof item === "string" && (ISO.test(item) || ISO_START.test(item))) dates.push(item.slice(0, 10));
    else if (typeof item === "string" && /^\d{4}-\d{2}$/.test(item)) {
      // Cả tháng: cho phép từ ngày 01 tới bất kỳ ngày nào trong tháng (tháng chưa hết)
      for (let d = 1; d <= lastDay(item); d++) ranges.push({ start: `${item}-01`, end: `${item}-${pad(String(d))}` });
    } else collect(item, ranges, days, depth + 1);
  }
  for (const date of dates) days.add(date);
  // Hai ngày trong cùng một object là một kỳ (startDate / endDate, tu / den, actualStartDate / latestAvailableDate…)
  for (const a of dates) for (const b of dates) if (a < b) ranges.push({ start: a, end: b });
}

export interface PeriodCheck {
  /** Khoảng ngày trong câu trả lời không khớp kỳ nào tool trả về. */
  mismatched: string[];
  /** Kỳ tool thật sự trả về, để nhắc model và báo người hỏi. */
  actual: Range[];
}

export function checkPeriods(answer: string, calls: ToolCallData[]): PeriodCheck {
  const known: Range[] = [];
  const actual: Range[] = [];
  const days = new Set<string>();
  for (const call of calls) {
    const own: Range[] = [];
    const ownDays = new Set<string>();
    collect(call.output, own, ownDays);
    // Tool không trả kỳ thì tin kỳ đã truyền vào.
    if (!own.length && !ownDays.size) collect(call.input, own, ownDays);
    known.push(...own);
    for (const day of ownDays) days.add(day);
    const period = declaredPeriod(call.output);
    if (period) actual.push(period);
  }
  const claims = rangesInText(answer);
  // Không tool nào khai kỳ rõ ràng thì không đủ căn cứ để kết luận.
  if (!claims.length || !actual.length) return { mismatched: [], actual };

  const latest = [...known.map((r) => r.end), ...days].sort().pop() ?? "";
  const matches = (c: Range) =>
    (sameDay(c.start, c.end) && [...days].some((d) => sameDay(d, c.start))) ||
    known.some((r) => sameDay(r.start, c.start) && sameDay(r.end, c.end));
  const hasMatch = claims.some(matches);
  const wrong = claims.filter((c) => {
    if (matches(c)) return false;
    // Khoảng con lấy từ các dòng theo ngày của tool
    if ([...days].some((d) => sameDay(d, c.start)) && [...days].some((d) => sameDay(d, c.end))) {
      const inRows = [...days].filter((d) => !c.start.startsWith("?") && d >= c.start && d <= c.end).length;
      if (inRows > 2) return false;
    }
    // Kế hoạch / lịch sắp tới, sau ngày dữ liệu mới nhất
    if (!c.start.startsWith("?") ? c.start > latest : c.start.slice(5) > latest.slice(5)) return false;
    // Nhắc lại kỳ người dùng hỏi, dài hơn dữ liệu đang có, và câu trả lời đã nêu đúng kỳ thật
    if (hasMatch && known.some((r) => sameDay(r.start, c.start) && r.end.slice(5) < c.end.slice(5))) return false;
    return true;
  });
  return { mismatched: [...new Set(wrong.map((c) => c.raw.trim()))], actual: dedupe(actual) };
}

/** Kỳ khai rõ trong kết quả tool: { startDate, endDate } hoặc { tu, den }, kể cả kỳ chỉ có 1 ngày. */
function declaredPeriod(value: unknown, depth = 0): Range | null {
  if (depth > 3 || value == null || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const start = v.actualStartDate ?? v.startDate ?? v.tu;
  const end = v.actualEndDate ?? v.endDate ?? v.den;
  if (typeof start === "string" && typeof end === "string" && ISO.test(start) && ISO.test(end)) return { start, end };
  for (const item of Object.values(v)) {
    const found = declaredPeriod(item, depth + 1);
    if (found) return found;
  }
  return null;
}

const dedupe = (ranges: Range[]) => [...new Map(ranges.map((r) => [`${r.start}|${r.end}`, r])).values()];
const vn = (date: string) => date.split("-").reverse().join("/");
export const describePeriods = (ranges: Range[]) =>
  ranges.slice(0, 4).map((r) => (r.start === r.end ? `ngày ${vn(r.start)}` : `${vn(r.start)} đến ${vn(r.end)}`)).join("; ");
