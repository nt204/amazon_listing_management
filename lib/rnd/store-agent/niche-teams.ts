// Ngách mạnh đã phân cho từng team (Google Sheet, khai báo ở config/niche-teams.json). Ngách của team khác thì agent không đề xuất;
// ngách không có trong sheet là ngách mới, mọi team đều làm được. Tính thuần: không mạng, không file.
import { nicheKey, yearless } from "./scan";
import { baseStore } from "./store-channel";

export interface NicheTeam { team: number; stores: string[]; niches: string[] }

/** Tên quá chung: chỉ khoá đúng tên đó, nếu không thì "Birthday" khoá luôn "21st birthday", "Home" khoá luôn "new home". */
const EXACT_ONLY = new Set(["men", "women", "home", "funny", "photo", "letter", "pattern", "positive", "flower", "animal", "bird", "birthday", "christmas", "baby", "college", "garden", "boss", "sister", "girlfriend", "boyfriend", "eagle", "plant", "ocean"].map((n) => nicheKey(n)));
/** Cùng chữ nhưng là chuyện khác. */
const NOT_SAME: Record<string, RegExp> = { golf: /\bdis[ck] golf/, horse: /\b(sea|rocking) ?horse/, chicken: /\b(nugget|tender|wing|fried|sandwich)/, irish: /\b(wolfhound|setter|terrier)/, marine: /\bmarine (life|biolog)/ };
/** Lỗi gõ và cách gọi khác giữa sheet với dữ liệu quét. */
const SAME: Array<[RegExp, string]> = [
  [/^.*\b250(th)?\b.*$/, "250th usa"], [/\bmother in (?:the )?(bride|groom)\b/, "mother of the $1"], [/\bbluebonet\b/, "bluebonnet"], [/\bfourth wings\b/, "fourth wing"],
  [/\bpickle ball\b/, "pickleball"], [/\bfire fighters?\b/, "firefighter"], [/\bcorrections officers?\b/, "correctional officer"], [/\busmc\b/, "marine"],
];
const clean = (niche: string) => SAME.reduce((s, [from, to]) => s.replace(from, to), niche.trim().toLowerCase());
const keyOf = (niche: string) => nicheKey(clean(niche));
const ANNIVERSARY = nicheKey("wedding anniversary");
/** Team giữ từ chừng này năm cưới trở lên thì giữ cả ngách kỷ niệm ngày cưới, vì dữ liệu quét gộp mọi năm vào một ngách. */
const YEARS_OWNED = 5;

function csvRows(text: string): string[][] {
  const rows: string[][] = [[]];
  let cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += c; i++; } else quoted = false; }
    else if (c === '"') quoted = true;
    else if (c === "," || c === "\n") { rows.at(-1)!.push(cell.trim()); cell = ""; if (c === "\n") rows.push([]); }
    else if (c !== "\r") cell += c;
  }
  rows.at(-1)!.push(cell.trim());
  return rows;
}

/** Mỗi team một khối cột: ô "TEAM 1 (A+B)", bên dưới là STT và tên ngách. Sheet đổi khuôn thì báo lỗi, không âm thầm bỏ khoá. */
export function parseNicheTeams(csv: string, extraStores: Record<string, number> = {}): NicheTeam[] {
  const rows = csvRows(csv);
  const head = rows.findIndex((r) => r.filter((c) => /^TEAM \d+\s*\(/i.test(c)).length >= 2);
  if (head < 0) throw new Error("Sheet phân ngách không còn dòng tên team dạng \"TEAM 1 (STORE+STORE)\".");
  const teams = rows[head].flatMap((c, at) => {
    const m = c.match(/^TEAM (\d+)\s*\(([^)]*)\)/i);
    if (!m) return [];
    const team = Number(m[1]);
    const niches = rows.slice(head + 1).filter((r) => /^\d+$/.test(r[at] ?? "") && r[at + 1]).map((r) => r[at + 1]);
    return [{ team, stores: [...m[2].split("+").map((s) => s.trim().toUpperCase()).filter(Boolean), ...Object.keys(extraStores).filter((s) => extraStores[s] === team)], niches }];
  });
  const empty = teams.find((t) => !t.niches.length || !t.stores.length);
  if (empty) throw new Error(`Sheet phân ngách: team ${empty.team} không có ngách hoặc store nào.`);
  return teams;
}

/** Team giữ ngách này; rỗng = ngách mới. Đúng tên thì xét trước, rồi mới tới tên dài hơn có chứa ngách đã phân ("pickleball retirement"). */
export function ownersOf(niche: string, teams: NicheTeam[]): number[] {
  const key = keyOf(niche);
  const having = (test: (owned: string) => boolean) => teams.filter((t) => t.niches.some((n) => test(keyOf(n)))).map((t) => t.team);
  const exact = having((owned) => owned === key);
  if (exact.length) return exact;
  if (yearless(clean(niche)) === ANNIVERSARY) return teams.filter((t) => t.niches.filter((n) => keyOf(n) !== ANNIVERSARY && yearless(clean(n)) === ANNIVERSARY).length >= YEARS_OWNED).map((t) => t.team);
  const words = new Set(key.split(" "));
  return having((owned) => !EXACT_ONLY.has(owned) && !NOT_SAME[owned]?.test(niche.toLowerCase()) && owned.split(" ").every((w) => words.has(w)));
}

/** Các team giữ ngách này khi store không thuộc team nào trong đó; null = store được làm. */
export function lockedBy(niche: string, store: string, teams: NicheTeam[]): number[] | null {
  const owners = ownersOf(niche, teams);
  return owners.length && !teams.some((t) => owners.includes(t.team) && t.stores.includes(baseStore(store).toUpperCase())) ? owners : null;
}
