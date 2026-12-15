// Lưu / đọc lượt "cặp trống phôi × design" (migration 236) + lịch chạy hằng tuần.
// Lượt chạy nền trong tiến trình app (đọc niche_research_items vài chục giây + tra H10 vài phút); mỗi lúc chỉ một lượt.
// Lịch: đêm Chủ nhật 23h–24h giờ VN (sau lượt quét ngách hằng tuần của thứ Bảy, trước dọn DB 2h và ingest PPC 3h).
import "server-only";

import { getDatabaseClient } from "../db";
import { listSnapshots, type AsinSnapshot } from "../niche-research/snapshot-store";
import { normalizeVolumeKeyword } from "../niche-research/market-history";
import { gapKeywords, type ScoredGap } from "./gap-scout";
import { generateGapImage, listGapImages, type GapImage } from "./gap-image";
import { isScoutPreset, type ScoutPreset } from "./gap-config";
import { baselineSeries, runGapScout, type AiIdea, type ScoutRunOptions } from "./gap-scout-run";

export type GapIdea = ScoredGap & { ai: AiIdea | null };
export type GapDecision = "make" | "skip";

export interface GapRunSummary {
  id: string;
  status: "running" | "completed" | "failed";
  trigger: string;
  createdBy: string;
  startedAt: string;
  finishedAt: string | null;
  error: string | null;
  stats: { asinCount: number; candidates: number; verified: number; ideas: number; rejected: number } | null;
  /** Bộ ngưỡng đã dùng (lib/rnd/gap-config.ts); lượt trước 16/12/2026 không có. */
  preset: ScoutPreset | null;
}

export interface GapListItem {
  idea: GapIdea;
  rank: number;
  rejected: boolean;
  decision: GapDecision | null;
  decidedBy: string | null;
  /** Ảnh minh hoạ AI đã tạo cho cặp (mới nhất trước). */
  images: GapImage[];
}

/** Lượt "running" lâu hơn chừng này coi như đã chết (app restart giữa chừng). */
const STALE_RUN_MS = 2 * 60 * 60_000;

type RunRow = {
  id: string; status: GapRunSummary["status"]; trigger: string; created_by: string; started_at: Date;
  finished_at: Date | null; error: string | null; stats: GapRunSummary["stats"]; options?: { preset?: unknown } | null;
};
const toSummary = (r: RunRow): GapRunSummary => ({
  id: r.id, status: r.status, trigger: r.trigger, createdBy: r.created_by, startedAt: r.started_at.toISOString(),
  finishedAt: r.finished_at?.toISOString() ?? null, error: r.error, stats: r.stats,
  preset: isScoutPreset(r.options?.preset) ? r.options.preset : null,
});

/** Mở lượt mới nếu không có lượt nào đang chạy; trả null khi đang có lượt khác. */
async function claimRun(trigger: string, createdBy: string, options: Partial<ScoutRunOptions>): Promise<string | null> {
  const sql = await getDatabaseClient();
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext('rnd_gap_run'))`;
    await tx`
      UPDATE rnd_gap_runs SET status = 'failed', finished_at = NOW(), error = 'Lượt dừng giữa chừng (app khởi động lại)'
      WHERE status = 'running' AND started_at < NOW() - make_interval(secs => ${STALE_RUN_MS / 1000})
    `;
    const running = await tx`SELECT 1 FROM rnd_gap_runs WHERE status = 'running' LIMIT 1`;
    if (running.length) return null;
    const [row] = await tx<{ id: string }[]>`
      INSERT INTO rnd_gap_runs (trigger, created_by, options)
      VALUES (${trigger}, ${createdBy}, ${tx.json(JSON.parse(JSON.stringify(options)))})
      RETURNING id
    `;
    return row.id;
  });
}

async function executeRun(runId: string, options: Partial<ScoutRunOptions>) {
  const sql = await getDatabaseClient();
  const log: string[] = [];
  try {
    const result = await runGapScout({
      ...options,
      log: (line) => {
        log.push(`${new Date().toISOString().slice(11, 19)} ${line}`);
      },
    });
    const rows = [
      ...result.ideas.map((g, i) => ({ g, rank: i + 1, rejected: false })),
      ...result.rejected.map((g, i) => ({ g, rank: result.ideas.length + i + 1, rejected: true })),
    ].map(({ g, rank, rejected }) => ({
      run_id: runId, niche: g.niche, phoi: g.phoi, rank, label: g.label, score: g.score, rejected,
      data: sql.json(JSON.parse(JSON.stringify(g))),
    }));
    const stats = {
      asinCount: result.asinCount, candidates: result.candidates, verified: result.verified,
      ideas: result.ideas.length, rejected: result.rejected.length,
      // Nguyên bộ ngưỡng đã dùng — để truy lại / so sánh các lượt
      preset: result.preset, config: JSON.parse(JSON.stringify(result.config)),
    };
    await sql.begin(async (tx) => {
      if (rows.length) await tx`INSERT INTO rnd_gap_ideas ${tx(rows)} ON CONFLICT (run_id, niche, phoi) DO NOTHING`;
      await tx`
        UPDATE rnd_gap_runs SET status = 'completed', finished_at = NOW(), stats = ${tx.json(stats)},
          log = ${tx.json(log.slice(-300))}
        WHERE id = ${runId}
      `;
    });
    await autoImages(result.ideas as GapIdea[]);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn("[AI R&D cặp trống] lượt lỗi:", message);
    await sql`
      UPDATE rnd_gap_runs SET status = 'failed', finished_at = NOW(), error = ${message}, log = ${sql.json(log.slice(-300))}
      WHERE id = ${runId}
    `.catch(() => undefined);
  }
}

/**
 * Sau lượt chạy: tự tạo ảnh minh hoạ AI cho N gợi ý đầu chưa có ảnh (RND_GAP_AUTO_IMAGES=N, mặc định 0 = tắt),
 * lần lượt từng ảnh (~1 phút/ảnh, key ảnh của Auto Mockup) để R&D mở ra là lướt ảnh.
 */
async function autoImages(ideas: GapIdea[]) {
  const limit = Math.max(0, Math.min(50, Number(process.env.RND_GAP_AUTO_IMAGES || 0) || 0));
  if (!limit) return;
  const top = ideas.slice(0, limit);
  const existing = await listGapImages(top.map((g) => ({ niche: g.niche, phoi: g.phoi })));
  for (const idea of top) {
    if (existing[`${idea.niche}|${idea.phoi}`]?.length) continue;
    await generateGapImage(idea, "Tự động").catch((error: unknown) => console.warn("[AI R&D cặp trống] ảnh tự động lỗi:", error));
  }
}

/** Bắt đầu một lượt chạy nền. Trả id lượt, hoặc null nếu đang có lượt khác chạy. */
export async function startGapRun(input: { trigger: "schedule" | "manual"; createdBy: string; options?: Partial<ScoutRunOptions> }) {
  const options = input.options ?? {};
  const runId = await claimRun(input.trigger, input.createdBy, options);
  if (runId) void executeRun(runId, options);
  return runId;
}

/** Lượt mới nhất đã xong + gợi ý của nó (kèm quyết định Làm / Bỏ của team), và lượt đang chạy nếu có. */
export async function listLatestGaps(teamId: string): Promise<{
  run: GapRunSummary | null;
  running: GapRunSummary | null;
  lastFailed: GapRunSummary | null;
  items: GapListItem[];
}> {
  const sql = await getDatabaseClient();
  const runs = await sql<RunRow[]>`
    SELECT id, status, trigger, created_by, started_at, finished_at, error, stats, options
    FROM rnd_gap_runs ORDER BY started_at DESC LIMIT 10
  `;
  const run = runs.find((r) => r.status === "completed") ?? null;
  const running = runs.find((r) => r.status === "running" && Date.now() - r.started_at.getTime() < STALE_RUN_MS) ?? null;
  const lastFailed = runs[0]?.status === "failed" ? runs[0] : null;
  let items: GapListItem[] = [];
  if (run) {
    const rows = await sql<{ rank: number; rejected: boolean; data: GapIdea; decision: GapDecision | null; decided_by: string | null }[]>`
      SELECT i.rank, i.rejected, i.data, d.decision, d.decided_by
      FROM rnd_gap_ideas i
      LEFT JOIN rnd_gap_decisions d ON d.team_id = ${teamId} AND d.niche = i.niche AND d.phoi = i.phoi
      WHERE i.run_id = ${run.id}
      ORDER BY i.rank
    `;
    const images = await listGapImages(rows.filter((r) => !r.rejected).map((r) => ({ niche: r.data.niche, phoi: r.data.phoi })));
    items = rows.map((r) => ({
      idea: r.data, rank: r.rank, rejected: r.rejected, decision: r.decision, decidedBy: r.decided_by,
      images: images[`${r.data.niche}|${r.data.phoi}`] ?? [],
    }));
  }
  return {
    run: run ? toSummary(run) : null,
    running: running ? toSummary(running) : null,
    lastFailed: lastFailed ? toSummary(lastFailed) : null,
    items,
  };
}

export async function getGapRunLog(runId: string): Promise<string[]> {
  const sql = await getDatabaseClient();
  const [row] = await sql<{ log: string[] | null }[]>`SELECT log FROM rnd_gap_runs WHERE id = ${runId}`;
  return row?.log ?? [];
}

export async function setGapDecision(input: { teamId: string; niche: string; phoi: string; decision: GapDecision | null; actor: string }) {
  const sql = await getDatabaseClient();
  if (!input.decision) {
    await sql`DELETE FROM rnd_gap_decisions WHERE team_id = ${input.teamId} AND niche = ${input.niche} AND phoi = ${input.phoi}`;
    return;
  }
  await sql`
    INSERT INTO rnd_gap_decisions (team_id, niche, phoi, decision, decided_by)
    VALUES (${input.teamId}, ${input.niche}, ${input.phoi}, ${input.decision}, ${input.actor})
    ON CONFLICT (team_id, niche, phoi) DO UPDATE SET decision = EXCLUDED.decision, decided_by = EXCLUDED.decided_by, decided_at = NOW()
  `;
}

export interface GapDetail {
  /**
   * Lượt tìm theo tháng (SellerSprite, 12 tháng gần nhất): của keyword ngách; ngách chưa có số (< 6 tháng) thì mùa chung
   * của loại sản phẩm (basis = "baseline") — cùng nguồn máy dùng để gắn nhãn mùa.
   */
  season: { keyword: string; basis: "niche" | "related" | "baseline" | null; months: Array<{ month: string; volume: number }> };
  /** Số bán/ngày trung bình MỘT mẫu (Xray, riêng ASIN) của các mẫu đã kiểm Xray — 60 ngày gần nhất. */
  daily: Array<{ day: string; sales: number; asins: number }>;
  /** Số mẫu đem vẽ số bán/ngày. */
  dailyAsins: number;
  /** Ảnh chụp ô kết quả tìm kiếm Amazon lúc quét (minh chứng: design, nhãn "bought", giá, review). */
  snapshots: Record<string, AsinSnapshot[]>;
}

export async function getGapDetail(
  idea: Pick<GapIdea, "nicheLabel" | "productType" | "material" | "nicheTop" | "phoiTop" | "xraySample">,
): Promise<GapDetail> {
  const sql = await getDatabaseClient();
  const kw = gapKeywords(idea);
  const nicheRows = await sql<{ month: Date; volume: number }[]>`
    SELECT month, search_volume AS volume FROM keyword_volume_monthly
    WHERE marketplace = 'US' AND source = 'sellersprite' AND keyword_norm = ${normalizeVolumeKeyword(kw.niche)}
      AND month > NOW() - INTERVAL '13 months'
    ORDER BY month
  `;
  const niche = nicheRows.map((r) => ({ month: r.month.toISOString().slice(0, 7), volume: Number(r.volume) }));
  // Keyword ngách thiếu số → tổng keyword chứa cả tên ngách lẫn loại sản phẩm; vẫn thiếu thì mùa chung loại sản phẩm
  const phrase = normalizeVolumeKeyword(kw.niche.replace(new RegExp(`\\s*${idea.productType}$`), ""));
  const related = niche.length >= 6 || !phrase ? [] : await baselineSeries(sql, idea.productType, phrase);
  const season = niche.length >= 6
    ? { keyword: kw.niche, basis: "niche" as const, months: niche }
    : related.length >= 6
      ? { keyword: phrase, basis: "related" as const, months: related }
      : await baselineSeries(sql, idea.productType).then((months) => ({
          keyword: idea.productType,
          basis: months.length ? ("baseline" as const) : null,
          months,
        }));

  // Mẫu của ý tưởng (mẫu đối chiếu + top ngách) có số Xray theo ngày. Chỉ giữ mẫu có số ở ≥ 80% số ngày và ngày đủ
  // các mẫu đó — để cột không nhảy chỉ vì hôm đó thiếu số của vài mẫu.
  const asins = Array.from(new Set([...(idea.xraySample ?? []), ...idea.nicheTop].map((a) => a.asin)));
  const rows = asins.length
    ? await sql<{ asin: string; day: Date; sales: number }[]>`
        SELECT asin, day, child_sales AS sales FROM market_asin_daily
        WHERE asin IN ${sql(asins)} AND day > CURRENT_DATE - 60 AND child_sales IS NOT NULL
      `
    : [];
  const days = new Map<string, Map<string, number>>();
  for (const r of rows) {
    const d = r.day.toISOString().slice(0, 10);
    if (!days.has(d)) days.set(d, new Map());
    days.get(d)!.set(r.asin, Number(r.sales));
  }
  const cover = new Map<string, number>();
  for (const m of days.values()) for (const a of m.keys()) cover.set(a, (cover.get(a) ?? 0) + 1);
  const panel = [...cover].filter(([, n]) => n >= 0.8 * days.size).map(([a]) => a);
  const daily = [...days]
    .filter(([, m]) => panel.every((a) => m.has(a)))
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([day, m]) => ({
      day,
      sales: Math.round((panel.reduce((t, a) => t + (m.get(a) ?? 0), 0) / Math.max(1, panel.length)) * 10) / 10,
      asins: panel.length,
    }));
  const snapshots = await listSnapshots([...idea.nicheTop.map((a) => a.asin), ...idea.phoiTop.map((a) => a.asin)]).catch(() => ({}));
  return {
    season,
    daily: panel.length ? daily : [],
    dailyAsins: panel.length,
    snapshots,
  };
}

/** Tìm gợi ý trong lượt (để mở chi tiết theo niche + phôi). */
export async function getGapIdea(runId: string, niche: string, phoi: string): Promise<GapIdea | null> {
  const sql = await getDatabaseClient();
  const [row] = await sql<{ data: GapIdea }[]>`
    SELECT data FROM rnd_gap_ideas WHERE run_id = ${runId} AND niche = ${niche} AND phoi = ${phoi}
  `;
  return row?.data ?? null;
}

// ---------- Lịch hằng tuần ----------

const VN_PARTS = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Ho_Chi_Minh", weekday: "short", hour: "numeric", hourCycle: "h23" });

function vnWeekdayHour(at = new Date()) {
  const parts = Object.fromEntries(VN_PARTS.formatToParts(at).map((p) => [p.type, p.value]));
  return { weekday: parts.weekday, hour: Number(parts.hour) };
}

const globalForGap = globalThis as typeof globalThis & { rndGapScheduler?: NodeJS.Timeout };

/**
 * Đêm Chủ nhật 23h giờ VN: chạy nếu 6 ngày qua chưa có lượt nào. Mặc định TẮT — bật bằng RND_GAP_SCHEDULER=1
 * trong .env của server (Mac dev đừng bật: dùng chung tài khoản H10 với server).
 */
export function startGapScoutScheduler() {
  const flag = process.env.RND_GAP_SCHEDULER;
  if (flag !== "1") return;
  if (globalForGap.rndGapScheduler) return;
  const tick = async () => {
    const { weekday, hour } = vnWeekdayHour();
    if (weekday !== "Sun" || hour !== 23) return;
    const sql = await getDatabaseClient();
    // Lượt lỗi thì thử lại, nhưng không liên tục (tối đa 1 lần / 3 giờ)
    const recent = await sql`
      SELECT 1 FROM rnd_gap_runs
      WHERE (started_at > NOW() - INTERVAL '6 days' AND status <> 'failed')
         OR (status = 'failed' AND started_at > NOW() - INTERVAL '3 hours')
      LIMIT 1
    `;
    if (recent.length) return;
    const id = await startGapRun({ trigger: "schedule", createdBy: "lịch hằng tuần" });
    if (id) console.info(`[AI R&D cặp trống] lượt hằng tuần ${id}`);
  };
  globalForGap.rndGapScheduler = setInterval(() => {
    tick().catch((error) => console.warn("[AI R&D cặp trống] lịch lỗi:", error instanceof Error ? error.message : String(error)));
  }, 10 * 60_000);
  globalForGap.rndGapScheduler.unref?.();
}
