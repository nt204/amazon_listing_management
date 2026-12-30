// Agent R&D chạy theo đợt: cấu hình, chọn store kế tiếp. Tính thuần, dùng được ở client, server và máy chạy (scripts/rnd-auto/may.ts).

export const AUTO_MODELS = { "claude-opus-5-6": "Opus 5.6", "claude-sonnet-5-6": "Sonnet 5.6" } as const;
export const AUTO_EFFORTS = { medium: "Vừa", high: "Kỹ" } as const;
export interface AutoConfig {
  enabled: boolean;
  /** Giờ VN được mở đợt mới; from = to là cả ngày. */
  from: number; to: number;
  cap: number; usd: number; model: keyof typeof AUTO_MODELS; effort: keyof typeof AUTO_EFFORTS;
  bestFirst: boolean;
  /** Store còn nhiều ý chưa duyệt hơn số này thì không chạy thêm; 0 = không giới hạn. */
  maxWaiting: number;
  /** Đã dùng tới mức này của hạn mức tuần Claude thì không mở đợt mới. */
  weekPct: number;
}
export const AUTO_DEFAULT: AutoConfig = { enabled: false, from: 0, to: 0, cap: 120, usd: 6, model: "claude-opus-5-6", effort: "high", bestFirst: true, maxWaiting: 0, weekPct: 85 };
export const AUTO_RANGE = { from: [0, 23], to: [0, 23], cap: [10, 300], usd: [1, 40], maxWaiting: [0, 999], weekPct: [10, 100] } as const;

/** Bỏ trường lạ hoặc ngoài khoảng, thay bằng mặc định: máy chạy không được dừng vì một ô cấu hình sai. */
export function readConfig(raw: unknown): AutoConfig {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const out: AutoConfig = { ...AUTO_DEFAULT };
  for (const key of ["enabled", "bestFirst"] as const) if (typeof v[key] === "boolean") out[key] = v[key];
  for (const [key, [min, max]] of Object.entries(AUTO_RANGE) as Array<[keyof typeof AUTO_RANGE, readonly [number, number]]>) {
    const x = v[key];
    if (typeof x === "number" && Number.isInteger(x) && x >= min && x <= max) out[key] = x;
  }
  if (typeof v.model === "string" && v.model in AUTO_MODELS) out.model = v.model as AutoConfig["model"];
  if (typeof v.effort === "string" && v.effort in AUTO_EFFORTS) out.effort = v.effort as AutoConfig["effort"];
  return out;
}

export interface AutoState {
  at: string;
  running: { store: string; step: string; since: string | null; pairs: number | null } | null;
  /** % hạn mức tuần Claude đã dùng, theo lượt gần nhất. */
  week: number | null;
  /** Vì sao đang không chạy. */
  idle: string | null;
}
/** Quá lâu không thấy máy báo về = máy tắt hoặc ngủ. */
export const OFFLINE_MS = 3 * 60_000;

export interface QueueStore { name: string; ord: number; todo: number; blocked: boolean }
/** Store còn nhiều đợt nhất đi trước để các store tiến đều nhau; bằng nhau thì theo thứ tự đã xếp. */
export const nextStore = (stores: QueueStore[], skip: ReadonlySet<string> = new Set()): string | null =>
  stores.filter((s) => s.todo > 0 && !s.blocked && !skip.has(s.name)).sort((a, b) => b.todo - a.todo || a.ord - b.ord || a.name.localeCompare(b.name))[0]?.name ?? null;

/** null = được mở đợt mới. 2h–5h server dọn dữ liệu PPC. */
export function whyIdle(c: AutoConfig, hour: number, week: number | null, stores: QueueStore[]): string | null {
  if (!c.enabled) return "Đang tắt";
  if (hour >= 2 && hour < 5) return "Chờ tới 5h, server đang dọn dữ liệu";
  if (c.from !== c.to && !(c.from < c.to ? hour >= c.from && hour < c.to : hour >= c.from || hour < c.to)) return `Chờ tới ${c.from}h`;
  if (week != null && week >= c.weekPct) return `Đã dùng ${week}% hạn mức tuần`;
  return stores.some((s) => s.todo > 0 && !s.blocked) ? null : "Hết việc";
}
