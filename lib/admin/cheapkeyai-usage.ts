// Thống kê đã dùng / còn lại của CheapKeyAI cho trang Admin (đọc GET {base}/balance của từng key đang cấu hình).
// Tài liệu: https://cheapkeyai.shop/docs/api-balance/ — tiền = quota / quota_per_unit.
import "server-only";

const DEFAULT_BASE_URL = "https://cheapkeyai.shop/v1";

interface BalanceResponse {
  success?: boolean;
  message?: string;
  data?: {
    user_quota?: number;
    user_balance?: number;
    user_used_quota?: number;
    user_used_balance?: number;
    quota_per_unit?: number;
    key_name?: string;
    key_remain_quota?: number;
    key_used_quota?: number;
    key_unlimited_quota?: boolean;
    key_expired_time?: number;
  };
  error?: { message?: string };
}

export interface AiKeyUsage {
  /** Các biến môi trường dùng chung key này (vd CHEAPKEYAI_API_KEY, CHEAPKEYAI_TEXT_API_KEY). */
  envNames: string[];
  masked: string;
  keyName: string | null;
  used: number | null;
  /** null = key không giới hạn riêng (dùng chung số dư tài khoản). */
  remaining: number | null;
  unlimited: boolean;
  expiresAt: string | null;
  error: string | null;
}

export interface AiUsageReport {
  account: { remaining: number; used: number } | null;
  keys: AiKeyUsage[];
  checkedAt: string;
}

function mask(key: string) {
  return key.length <= 10 ? "••••" : `${key.slice(0, 3)}…${key.slice(-4)}`;
}

/** Key CheapKeyAI đang cấu hình: mọi biến CHEAPKEYAI_*API_KEY; nhiều biến cùng 1 key thì gộp. */
function configuredKeys(): Map<string, string[]> {
  const byKey = new Map<string, string[]>();
  for (const [name, raw] of Object.entries(process.env)) {
    if (!/^CHEAPKEYAI_([A-Z0-9]+_)*API_KEY$/.test(name)) continue;
    const key = raw?.trim();
    if (!key) continue;
    byKey.set(key, [...(byKey.get(key) ?? []), name].sort());
  }
  return byKey;
}

async function fetchBalance(key: string): Promise<BalanceResponse> {
  const base = (process.env.CHEAPKEYAI_BASE_URL?.trim() || DEFAULT_BASE_URL).replace(/\/+$/, "");
  const res = await fetch(`${base}/balance`, {
    headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });
  const body = (await res.json().catch(() => ({}))) as BalanceResponse;
  if (!res.ok || body.success === false) {
    throw new Error(body.error?.message || body.message || `HTTP ${res.status}`);
  }
  return body;
}

export async function getAiUsageReport(): Promise<AiUsageReport> {
  const entries = Array.from(configuredKeys().entries());
  let account: AiUsageReport["account"] = null;

  const keys = await Promise.all(
    entries.map(async ([key, envNames]): Promise<AiKeyUsage> => {
      try {
        const data = (await fetchBalance(key)).data ?? {};
        const perUnit = data.quota_per_unit && data.quota_per_unit > 0 ? data.quota_per_unit : null;
        const money = (quota?: number) => (perUnit != null && typeof quota === "number" ? quota / perUnit : null);
        if (!account && typeof data.user_balance === "number") {
          account = { remaining: data.user_balance, used: data.user_used_balance ?? 0 };
        }
        const unlimited = data.key_unlimited_quota === true;
        return {
          envNames,
          masked: mask(key),
          keyName: data.key_name ?? null,
          used: money(data.key_used_quota),
          remaining: unlimited ? null : money(data.key_remain_quota),
          unlimited,
          expiresAt:
            typeof data.key_expired_time === "number" && data.key_expired_time > 0
              ? new Date(data.key_expired_time * 1000).toISOString()
              : null,
          error: null,
        };
      } catch (error) {
        return {
          envNames,
          masked: mask(key),
          keyName: null,
          used: null,
          remaining: null,
          unlimited: false,
          expiresAt: null,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    }),
  );

  return { account, keys, checkedAt: new Date().toISOString() };
}
