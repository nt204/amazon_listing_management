import "server-only";

import type { RequestActor } from "@/lib/auth";
import { getDatabaseClient } from "@/lib/db";

export interface FeatureDefinition {
  key: string;
  label: string;
  category: string;
}

const ACTION_DEDUPE_MS = 2_000;
const MAX_DEDUPE_CACHE_SIZE = 5_000;

const globalForUsage = globalThis as typeof globalThis & {
  featureUsageDedupeMap?: Map<string, number>;
};
const dedupeMap = (globalForUsage.featureUsageDedupeMap ??= new Map<string, number>());

/**
 * Các route chỉ dùng để poll trạng thái, tải ảnh tĩnh, hoặc kiểm tra hệ thống —
 * không tính là 1 lượt dùng chức năng của người dùng.
 */
const IGNORED_PATH_PATTERNS: RegExp[] = [
  /^\/api\/health(?:\/|$)/,
  /^\/api\/auth(?:\/|$)/,
  /^\/api\/settings\/ui-preferences(?:\/|$)/,
  /^\/api\/admin\/server-health(?:\/|$)/,
  /^\/api\/ppc\/actions\/count(?:\/|$)/,
  /^\/api\/ppc\/crawler\/job(?:\/|$)/,
  /^\/api\/ppc\/logs(?:\/|$)/,
  /^\/api\/niche-research\/scan-status(?:\/|$)/,
  /^\/api\/niche-research\/worker(?:\/|$)/,
  /^\/api\/accounting\/freshness(?:\/|$)/,
  /^\/api\/accounting\/inventory\/tab-counts(?:\/|$)/,
  /^\/api\/accounting\/crawler\/worker(?:\/|$)/,
  /^\/api\/trello\/batch-jobs\/active(?:\/|$)/,
  /^\/api\/trello\/cards\/[^/]+\/attachments\//,
  /^\/api\/listings\/[^/]+\/images\//,
  /^\/api\/rnd\/gaps\/images\//,
  /^\/api\/public\//,
  // Yêu cầu ghi do app/máy tự gửi, không phải người dùng bấm
  /^\/api\/accounting\/financials\/table-prefs(?:\/|$)/,
  /^\/api\/accounting\/financials\/report-daily\/after-crawl(?:\/|$)/,
  /^\/api\/trello\/mockup-jobs\/batch-notify(?:\/|$)/,
];

interface FeatureRule {
  pattern: RegExp;
  methods?: string[];
  key: string;
  label: string;
  category: string;
}

/**
 * Bảng gom nhóm API route theo chức năng nghiệp vụ.
 * Thứ tự từ cụ thể -> tổng quát.
 */
const FEATURE_RULES: FeatureRule[] = [
  // PPC
  { pattern: /^\/api\/ppc\/auto-decrease(?:\/|$)/, key: "ppc_auto_bid", label: "Auto Bid", category: "PPC" },
  { pattern: /^\/api\/ppc\/manual-bid(?:\/|$)/, key: "ppc_manual_bid", label: "Manual Bid", category: "PPC" },
  {
    pattern: /^\/api\/ppc\/(?:auto-upload|st-optimization\/auto-upload|sale-kw\/auto-upload)(?:\/|$)/,
    key: "ppc_auto_upload",
    label: "Auto Upload",
    category: "PPC",
  },
  {
    pattern: /^\/api\/ppc\/(?:search-terms|st-optimization|negative-keywords|negative-list|targets\/negative)(?:\/|$)/,
    key: "ppc_search_terms",
    label: "Search Terms & Negative",
    category: "PPC",
  },
  {
    pattern: /^\/api\/ppc\/(?:new-camp|campaign-launch|launch-settings)(?:\/|$)/,
    key: "ppc_new_camp",
    label: "Tạo Campaign Mới",
    category: "PPC",
  },
  // Chỉ tính lúc gửi câu hỏi; xóa hội thoại / ghi nhớ không phải lượt dùng AI (xem classifyFeatureFromRequest).
  { pattern: /^\/api\/ppc\/sku-ai-chat(?:\/|$)/, key: "ppc_sku_ai_chat", label: "Chat AI SKU", category: "PPC" },
  { pattern: /^\/api\/ppc\/ai-review(?:\/|$)/, key: "ppc_ai_review", label: "AI review đề xuất bid", category: "PPC" },
  {
    pattern: /^\/api\/ppc\/(?:sku-economics|sku-campaign-stats|sku-target-breakdown)(?:\/|$)/,
    key: "ppc_sku_analytics",
    label: "Số liệu SKU",
    category: "PPC",
  },
  { pattern: /^\/api\/ppc(?:\/|$)/, key: "ppc_dashboard", label: "Quản lý PPC", category: "PPC" },

  // Mockup & Trello
  {
    pattern: /^\/api\/trello\/mockup-jobs(?:\/|$)/,
    methods: ["POST", "PUT", "PATCH", "DELETE"],
    key: "mockup",
    label: "Tạo Mockup",
    category: "Mockup & Trello",
  },
  {
    pattern: /^\/api\/(?:trello\/generate-mockups|trello\/mockup-prompt|trello\/mockup-prompt-images|template-mockup|sup\/mockup)(?:\/|$)/,
    key: "mockup",
    label: "Tạo Mockup",
    category: "Mockup & Trello",
  },
  { pattern: /^\/api\/trello(?:\/|$)/, key: "trello", label: "Trello & Xử lý Card", category: "Mockup & Trello" },

  // Listing & Template
  {
    pattern: /^\/api\/(?:listings|templates|brands|shops|presets|references|guides)(?:\/|$)/,
    key: "listing",
    label: "Tạo & Quản lý Listing",
    category: "Listing & Template",
  },

  // Niche & R&D
  {
    pattern: /^\/api\/(?:niche-research|competitor-discovery|h10-crawl|rnd)(?:\/|$)/,
    key: "niche_research",
    label: "Niche & R&D Research",
    category: "Niche & R&D",
  },

  // Accounting
  { pattern: /^\/api\/accounting\/financials\/kpi(?:\/|$)/, key: "accounting_kpi", label: "KPI", category: "Kế toán" },
  { pattern: /^\/api\/accounting\/financials\/kqkd(?:\/|$)/, key: "accounting_kqkd", label: "KQKD", category: "Kế toán" },
  { pattern: /^\/api\/accounting\/financials\/sku-/, key: "accounting_sku", label: "SKU Win/Test/Monthly", category: "Kế toán" },
  {
    pattern: /^\/api\/accounting\/financials\/(?:weekly-report|report-daily|fba-daily)(?:\/|$)/,
    key: "accounting_reports",
    label: "Báo cáo Tuần/Ngày",
    category: "Kế toán",
  },
  {
    pattern: /^\/api\/accounting\/(?:inventory|live-inventory|awd-inventory-ledger)(?:\/|$)/,
    key: "accounting_inventory",
    label: "Tồn kho",
    category: "Kế toán",
  },
  { pattern: /^\/api\/accounting(?:\/|$)/, key: "accounting_general", label: "Tổng hợp & Đối soát", category: "Kế toán" },

  { pattern: /^\/api\/shopify(?:\/|$)/, key: "shopify_accounting", label: "Kế toán Shopify", category: "Kế toán" },

  // Fulfill & Sup
  { pattern: /^\/api\/(?:fulfill|sup)(?:\/|$)/, key: "fulfill", label: "Fulfill & Supplier", category: "Fulfill & Vận hành" },

  // Other modules
  { pattern: /^\/api\/kanban(?:\/|$)/, key: "kanban", label: "Kanban", category: "Fulfill & Vận hành" },
  { pattern: /^\/api\/keywords(?:\/|$)/, key: "keywords", label: "Nghiên cứu Từ khóa", category: "Niche & R&D" },
  { pattern: /^\/api\/agents(?:\/|$)/, key: "ai_agents", label: "AI Agents", category: "Hệ thống & AI" },
  { pattern: /^\/api\/admin(?:\/|$)/, key: "admin", label: "Quản trị hệ thống", category: "Hệ thống & AI" },
];

export function classifyFeatureFromRequest(pathname: string, method = "GET"): FeatureDefinition | null {
  const upperMethod = method.toUpperCase();
  for (const pattern of IGNORED_PATH_PATTERNS) {
    if (pattern.test(pathname)) return null;
  }
  // Polling GET /api/trello/mockup-jobs không tính là lượt tạo mockup
  if (/^\/api\/trello\/mockup-jobs(?:\/|$)/.test(pathname) && upperMethod === "GET") {
    return null;
  }

  if (/^\/api\/ppc\/sku-ai-chat(?:\/|$)/.test(pathname) && upperMethod !== "POST") return null;

  for (const rule of FEATURE_RULES) {
    if (!rule.pattern.test(pathname)) continue;
    if (rule.methods && !rule.methods.includes(upperMethod)) continue;
    return { key: rule.key, label: rule.label, category: rule.category };
  }
  return null;
}

/**
 * Chỉ tính thao tác người dùng bấm: lưu/chạy/xoá/upload (POST, PUT, PATCH, DELETE) và tải/xuất file.
 * Mở màn hình (GET thường) trả null. Lượt tải file ghi là "DOWNLOAD" để phân biệt với các dòng GET
 * (mở màn hình) đã lưu trước khi đổi cách tính.
 */
export function userActionMethod(url: URL, method = "GET"): string | null {
  const upperMethod = method.toUpperCase();
  // Trang tự gọi (đồng bộ giá vốn khi chọn store…) gắn ?auto=1 để không bị tính là người dùng bấm.
  if (url.searchParams.get("auto") === "1") return null;
  if (["POST", "PUT", "PATCH", "DELETE"].includes(upperMethod)) return upperMethod;
  if (upperMethod !== "GET") return null;
  const isDownload =
    /\/(?:export|download|excel|export-[a-z]+|[a-z]+-export|download-card-excel)$/.test(url.pathname) ||
    url.searchParams.get("download") === "1" ||
    url.searchParams.get("format") === "xlsx";
  return isDownload ? "DOWNLOAD" : null;
}

export function getFeatureCategory(featureKey: string): string {
  return FEATURE_RULES.find((r) => r.key === featureKey)?.category || "Khác";
}

function shouldRecordWithDedupe(dedupeKey: string, windowMs: number, now = Date.now()): boolean {
  const prev = dedupeMap.get(dedupeKey);
  if (prev !== undefined && now - prev < windowMs) {
    return false;
  }
  if (dedupeMap.size >= MAX_DEDUPE_CACHE_SIZE) {
    const cutoff = now - ACTION_DEDUPE_MS;
    for (const [k, ts] of dedupeMap.entries()) {
      if (ts < cutoff) dedupeMap.delete(k);
    }
    if (dedupeMap.size >= MAX_DEDUPE_CACHE_SIZE) {
      dedupeMap.clear();
    }
  }
  dedupeMap.set(dedupeKey, now);
  return true;
}

export function trackFeatureUsageAsync(request: Request, actor: RequestActor): void {
  if (process.env.NODE_TEST_CONTEXT) return;
  if (!actor.userId || actor.displayName === "Mockup worker") return;

  // Bearer token là máy gọi (crawler, worker), người dùng đăng nhập bằng cookie
  if (/^Bearer\s/i.test(request.headers.get("authorization") || "")) return;

  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  const method = userActionMethod(url, request.method);
  if (!method) return;
  const feature = classifyFeatureFromRequest(url.pathname, request.method);
  if (!feature) return;

  const dedupeKey = `${actor.teamId}:${actor.userId}:${feature.key}:${method}`;
  if (!shouldRecordWithDedupe(dedupeKey, ACTION_DEDUPE_MS)) return;

  void (async () => {
    try {
      const sql = await getDatabaseClient();
      await sql`
        INSERT INTO feature_usage_events (
          team_id, user_id, display_name, feature_key, feature_label, method
        ) VALUES (
          ${actor.teamId},
          ${actor.userId},
          ${actor.displayName || actor.email || actor.userId},
          ${feature.key},
          ${feature.label},
          ${method}
        )
      `;
    } catch {
      // Tracking không bao giờ được làm lỗi luồng API chính
    }
  })();
}

export interface FeatureUsageStat {
  featureKey: string;
  featureLabel: string;
  category: string;
  count: number;
  uniqueUsers: number;
}

export interface UserUsageStat {
  userId: string;
  displayName: string;
  totalCount: number;
  features: Array<{ featureLabel: string; count: number }>;
}

export interface DailyFeatureUsageReport {
  date: string;
  totalEvents: number;
  uniqueUsers: number;
  features: FeatureUsageStat[];
  users: UserUsageStat[];
}

export function currentVietnamDateYmd(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export async function getDailyFeatureUsageReport(dateYmd = currentVietnamDateYmd()): Promise<DailyFeatureUsageReport> {
  const sql = await getDatabaseClient();

  // Các dòng GET (mở màn hình) và user "admin" (token của máy crawler) chỉ còn trong dữ liệu cũ 22–23/12/2026.
  const featureRows = await sql<Array<{
    feature_key: string;
    feature_label: string;
    cnt: number;
    unique_users: number;
  }>>`
    SELECT
      feature_key,
      MAX(feature_label) AS feature_label,
      COUNT(*)::int AS cnt,
      COUNT(DISTINCT user_id)::int AS unique_users
    FROM feature_usage_events
    WHERE (created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = ${dateYmd}::date
      AND method NOT IN ('GET', 'HEAD')
      AND user_id <> 'admin'
    GROUP BY feature_key
    ORDER BY cnt DESC, feature_label ASC
  `;

  const userFeatureRows = await sql<Array<{
    user_id: string;
    display_name: string;
    feature_label: string;
    cnt: number;
  }>>`
    SELECT
      user_id,
      MAX(NULLIF(display_name, '')) AS display_name,
      MAX(feature_label) AS feature_label,
      COUNT(*)::int AS cnt
    FROM feature_usage_events
    WHERE (created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = ${dateYmd}::date
      AND method NOT IN ('GET', 'HEAD')
      AND user_id <> 'admin'
    GROUP BY user_id, feature_key
    ORDER BY cnt DESC
  `;

  const userMap = new Map<string, UserUsageStat>();
  for (const row of userFeatureRows) {
    let entry = userMap.get(row.user_id);
    if (!entry) {
      entry = {
        userId: row.user_id,
        displayName: row.display_name || row.user_id,
        totalCount: 0,
        features: [],
      };
      userMap.set(row.user_id, entry);
    }
    entry.totalCount += row.cnt;
    entry.features.push({ featureLabel: row.feature_label, count: row.cnt });
  }

  const users = Array.from(userMap.values())
    .map((u) => ({
      ...u,
      features: u.features.sort((a, b) => b.count - a.count),
    }))
    .sort((a, b) => b.totalCount - a.totalCount);

  const features: FeatureUsageStat[] = featureRows.map((r) => ({
    featureKey: r.feature_key,
    featureLabel: r.feature_label,
    category: getFeatureCategory(r.feature_key),
    count: r.cnt,
    uniqueUsers: r.unique_users,
  }));

  const totalEvents = features.reduce((sum, f) => sum + f.count, 0);

  return {
    date: dateYmd,
    totalEvents,
    uniqueUsers: users.length,
    features,
    users,
  };
}
