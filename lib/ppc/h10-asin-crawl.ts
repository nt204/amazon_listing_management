// Nút "Crawl H10" theo 1 ASIN (màn có cột SV / Org / SP): xếp hàng → worker chạy trong app, mỗi lúc 1 ASIN
// bằng tài khoản Helium 10 riêng cho crawl lẻ (phiên "single", xem lib/helium10-playwright.ts) — không dùng chung
// tài khoản với đồng bộ Search Volume / rank hàng loạt, nên không phải chờ lượt hàng loạt chạy xong
// → ghi keyword_search_volumes + ppc_asin_keyword_rankings → người bấm thấy thông báo ở góc phải (H10CrawlToaster).
import "server-only";

import { hostname } from "node:os";
import { ApiError } from "@/lib/api-guard";
import { getDatabaseClient } from "@/lib/db";
import { mineHelium10Keywords, refreshHelium10Session } from "@/lib/helium10-playwright";
import { helium10StopReason, saveAsinCheckpoint, upsertRankings, upsertVolumes } from "@/lib/ppc/search-volume";

type Marketplace = "US" | "UK" | "DE" | "JP" | "CA";
const MARKETPLACES = new Set<Marketplace>(["US", "UK", "DE", "JP", "CA"]);

/** Có lượt Cerebro cho ASIN trong khoảng này thì đọc lại (không tốn lượt H10) — số liệu rank H10 cập nhật theo ngày. */
const REUSE_HOURS = 24;
/** Job đang chạy không ghi heartbeat quá chừng này (server khởi động lại) → trả về hàng đợi. */
const STALE_MINUTES = 10;
const MAX_ATTEMPTS = 2;
/** Mỗi người tối đa bấy nhiêu ASIN đang chờ, tránh bấm hàng loạt đốt lượt H10. */
const MAX_ACTIVE_PER_ACTOR = 20;
const IDLE_POLL_MS = 5_000;
/** Gọi H10 giữ phiên crawl lẻ sống (cookie "Remember Me" gia hạn 30 ngày mỗi lần dùng) dù không ai crawl. */
const KEEPALIVE_MS = 3 * 3_600_000;
let lastKeepAliveAt = 0;
let lastKeepAliveOk = true;

/** Lưu cookie mới H10 trả về cho phiên crawl lẻ. Không bao giờ ném lỗi. */
async function keepH10SessionAlive(reason: string) {
  lastKeepAliveAt = Date.now();
  try {
    const result = await refreshHelium10Session("single");
    if (result.ok) {
      if (!lastKeepAliveOk) console.info("[H10 crawl] phiên crawl lẻ hoạt động lại.");
      if (reason === "định kỳ") {
        console.info(`[H10 crawl] gia hạn phiên (${reason}), _identity hết hạn ${result.identityExpiresAt ?? "?"}`);
      }
    } else if (lastKeepAliveOk || reason === "định kỳ") {
      console.warn(`[H10 crawl] phiên crawl lẻ không dùng được (${reason}): ${result.error}. Cần đăng nhập lại: npm run h10:login trên Mac.`);
    }
    lastKeepAliveOk = result.ok;
  } catch (error) {
    console.warn("[H10 crawl] gia hạn phiên lỗi:", error instanceof Error ? error.message : String(error));
  }
}

export type H10CrawlJob = {
  id: string;
  asin: string;
  marketplace: string;
  status: "queued" | "running" | "done" | "failed";
  keywordCount: number | null;
  reused: boolean | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
  /** Số ASIN phải chờ trước (0 = đang chạy / chạy kế tiếp). Chỉ có khi queued. */
  position: number | null;
};

type JobRow = {
  id: string;
  asin: string;
  marketplace: string;
  status: H10CrawlJob["status"];
  keyword_count: number | null;
  reused: boolean | null;
  error_message: string | null;
  created_at: Date;
  finished_at: Date | null;
  position: number | null;
};

const toJob = (r: JobRow): H10CrawlJob => ({
  id: r.id,
  asin: r.asin,
  marketplace: r.marketplace,
  status: r.status,
  keywordCount: r.keyword_count,
  reused: r.reused,
  error: r.error_message,
  createdAt: new Date(r.created_at).toISOString(),
  finishedAt: r.finished_at ? new Date(r.finished_at).toISOString() : null,
  position: r.position == null ? null : Number(r.position),
});

export function normalizeAsin(raw: unknown) {
  const asin = String(raw ?? "").trim().toUpperCase();
  return /^[A-Z0-9]{10}$/.test(asin) ? asin : null;
}

const JOB_COLUMNS = `j.id, j.asin, j.marketplace, j.status, j.keyword_count, j.reused, j.error_message, j.created_at, j.finished_at,
  CASE WHEN j.status = 'queued' THEN (
    SELECT COUNT(DISTINCT (o.marketplace, o.asin)) FROM h10_asin_crawl_jobs o
    WHERE o.status IN ('queued', 'running') AND o.created_at < j.created_at
      AND NOT (o.marketplace = j.marketplace AND o.asin = j.asin)
  ) END AS position`;

/** Xếp ASIN vào hàng đợi cho người bấm. Đã có job đang chờ / đang chạy của chính người đó → trả lại job đó. */
export async function enqueueAsinCrawl(input: { teamId: string; actorId: string; asin: string; marketplace?: string }) {
  const asin = normalizeAsin(input.asin);
  if (!asin) throw new ApiError("ASIN không hợp lệ.", 400);
  const marketplace = (input.marketplace || "US").toUpperCase() as Marketplace;
  if (!MARKETPLACES.has(marketplace)) throw new ApiError("Marketplace không hỗ trợ.", 400);

  const sql = await getDatabaseClient();
  const [existing] = await sql.unsafe<JobRow[]>(
    `SELECT ${JOB_COLUMNS} FROM h10_asin_crawl_jobs j
     WHERE j.team_id = $1 AND j.actor_id = $2 AND j.asin = $3 AND j.marketplace = $4 AND j.status IN ('queued', 'running')
     ORDER BY j.created_at LIMIT 1`,
    [input.teamId, input.actorId, asin, marketplace],
  );
  if (existing) return { job: toJob(existing), alreadyQueued: true };

  const [{ active }] = await sql<Array<{ active: number }>>`
    SELECT COUNT(*)::integer AS active FROM h10_asin_crawl_jobs
    WHERE team_id = ${input.teamId} AND actor_id = ${input.actorId} AND status IN ('queued', 'running')
  `;
  if (active >= MAX_ACTIVE_PER_ACTOR) {
    throw new ApiError(`Bạn đang có ${active} ASIN chờ crawl H10. Đợi bớt rồi bấm tiếp.`, 429);
  }

  const [inserted] = await sql<Array<{ id: string }>>`
    INSERT INTO h10_asin_crawl_jobs (team_id, actor_id, marketplace, asin)
    VALUES (${input.teamId}, ${input.actorId}, ${marketplace}, ${asin})
    RETURNING id
  `;
  // ASIN này đang chạy cho người khác → job mới vẫn chờ lượt sau (dữ liệu vừa quét sẽ được đọc lại, không tốn lượt)
  const [row] = await sql.unsafe<JobRow[]>(`SELECT ${JOB_COLUMNS} FROM h10_asin_crawl_jobs j WHERE j.id = $1`, [inserted.id]);
  wakeWorker();
  return { job: toJob(row), alreadyQueued: false };
}

/** Job của người dùng: đang chờ / đang chạy + đã xong mà chưa báo (trong 6 giờ). */
export async function listMyAsinCrawls(input: { teamId: string; actorId: string }) {
  const sql = await getDatabaseClient();
  const rows = await sql.unsafe<JobRow[]>(
    `SELECT ${JOB_COLUMNS} FROM h10_asin_crawl_jobs j
     WHERE j.team_id = $1 AND j.actor_id = $2
       AND (j.status IN ('queued', 'running')
         OR (j.notified_at IS NULL AND j.finished_at > NOW() - INTERVAL '6 hours'))
     ORDER BY j.created_at
     LIMIT 50`,
    [input.teamId, input.actorId],
  );
  return rows.map(toJob);
}

/** Lần gần nhất có số liệu H10 (SV / rank) cho ASIN này — từ crawl lẻ hay đồng bộ hàng loạt đều tính. */
export async function getAsinLastCrawl(input: { asin: string; marketplace?: string }) {
  const asin = normalizeAsin(input.asin);
  if (!asin) throw new ApiError("ASIN không hợp lệ.", 400);
  const marketplace = (input.marketplace || "US").toUpperCase();
  const sql = await getDatabaseClient();
  const [row] = await sql<Array<{ last_at: Date | null; keyword_count: number }>>`
    WITH r AS (SELECT fetched_at FROM ppc_asin_keyword_rankings WHERE marketplace = ${marketplace} AND asin = ${asin})
    SELECT MAX(fetched_at) AS last_at,
      -- keyword của lần crawl gần nhất (keyword cũ không còn trong kết quả mới vẫn nằm trong bảng)
      COUNT(*) FILTER (WHERE fetched_at >= (SELECT MAX(fetched_at) FROM r) - INTERVAL '1 hour')::integer AS keyword_count
    FROM r
  `;
  return {
    asin,
    marketplace,
    lastCrawledAt: row?.last_at ? new Date(row.last_at).toISOString() : null,
    keywordCount: row?.keyword_count ?? 0,
  };
}

export async function markAsinCrawlsNotified(input: { teamId: string; actorId: string; ids: string[] }) {
  const ids = input.ids.filter((id) => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 100);
  if (!ids.length) return;
  const sql = await getDatabaseClient();
  await sql`
    UPDATE h10_asin_crawl_jobs SET notified_at = NOW()
    WHERE team_id = ${input.teamId} AND actor_id = ${input.actorId} AND id IN ${sql(ids)} AND notified_at IS NULL
  `;
}

// ───────────────────────── Worker (chạy trong tiến trình Next, khởi động ở instrumentation.ts) ─────────────────────────

type Claimed = { asin: string; marketplace: Marketplace };

/** Lấy 1 ASIN để chạy. Khoá advisory trong transaction → nhiều tiến trình app cũng chỉ 1 ASIN chạy một lúc. */
async function claimNext(): Promise<Claimed | null> {
  const sql = await getDatabaseClient();
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext('h10_asin_crawl_jobs'))`;
    // Job bị ngắt giữa chừng (app khởi động lại) → chờ lại; quá số lần thử thì báo lỗi
    await tx`
      UPDATE h10_asin_crawl_jobs SET
        status = CASE WHEN attempts >= ${MAX_ATTEMPTS} THEN 'failed' ELSE 'queued' END,
        finished_at = CASE WHEN attempts >= ${MAX_ATTEMPTS} THEN NOW() ELSE NULL END,
        error_message = CASE WHEN attempts >= ${MAX_ATTEMPTS} THEN 'Crawl bị ngắt giữa chừng nhiều lần (server khởi động lại).' ELSE error_message END
      WHERE status = 'running' AND COALESCE(heartbeat_at, started_at) < NOW() - make_interval(mins => ${STALE_MINUTES})
    `;
    const [running] = await tx`SELECT 1 FROM h10_asin_crawl_jobs WHERE status = 'running' LIMIT 1`;
    if (running) return null;
    const [next] = await tx<Array<{ asin: string; marketplace: Marketplace }>>`
      SELECT asin, marketplace FROM h10_asin_crawl_jobs WHERE status = 'queued' ORDER BY created_at LIMIT 1
    `;
    if (!next) return null;
    await tx`
      UPDATE h10_asin_crawl_jobs
      SET status = 'running', started_at = NOW(), heartbeat_at = NOW(), attempts = attempts + 1
      WHERE status = 'queued' AND asin = ${next.asin} AND marketplace = ${next.marketplace}
    `;
    return next;
  });
}

async function runClaimed({ asin, marketplace }: Claimed) {
  const sql = await getDatabaseClient();
  const heartbeat = setInterval(() => {
    void sql`
      UPDATE h10_asin_crawl_jobs SET heartbeat_at = NOW()
      WHERE status = 'running' AND asin = ${asin} AND marketplace = ${marketplace}
    `.catch(() => undefined);
  }, 30_000);
  heartbeat.unref?.();
  try {
    const result = await mineHelium10Keywords({
      account: "single",
      asins: [asin],
      marketplace,
      limit: 30000,
      directApiOnly: true,
      reuseSearchSince: new Date(Date.now() - REUSE_HOURS * 3_600_000),
    });
    const keywords = result.keywords || [];
    if (keywords.length) {
      await upsertVolumes(sql, marketplace, "helium10_cerebro", keywords);
      await upsertRankings(sql, marketplace, [asin], keywords);
    }
    await saveAsinCheckpoint(sql, marketplace, [asin], { ok: true, keywordCount: keywords.length });
    await sql`
      UPDATE h10_asin_crawl_jobs
      SET status = 'done', finished_at = NOW(), keyword_count = ${keywords.length}, reused = ${Boolean(result.reusedSearch)},
        error_message = NULL
      WHERE status = 'running' AND asin = ${asin} AND marketplace = ${marketplace}
    `;
    console.info(`[H10 crawl] ${asin}: ${keywords.length} keyword${result.reusedSearch ? " (đọc lại lượt cũ)" : ""}`);
  } catch (error) {
    const raw = error instanceof Error ? error.message : String(error);
    // Câu của lượt đồng bộ hàng loạt nói "bấm Chạy tiếp" → ở đây là bấm lại nút Crawl H10
    const message = (helium10StopReason(error) || `Helium 10 lỗi: ${raw}`)
      .replace(/bấm Chạy tiếp( khi kết nối ổn định)?/g, "bấm Crawl H10 lại$1")
      .replace(/Checkpoint giữ nguyên, chạy tiếp khi H10 có lượt mới\./, "Thử lại khi H10 có lượt mới.")
      .slice(0, 500);
    console.warn(`[H10 crawl] ${asin} lỗi:`, raw);
    await saveAsinCheckpoint(sql, marketplace, [asin], { ok: false, error: raw }).catch(() => undefined);
    await sql`
      UPDATE h10_asin_crawl_jobs SET status = 'failed', finished_at = NOW(), error_message = ${message}
      WHERE status = 'running' AND asin = ${asin} AND marketplace = ${marketplace}
    `;
  } finally {
    clearInterval(heartbeat);
  }
}

const globalForWorker = globalThis as typeof globalThis & {
  h10AsinCrawlWorker?: { started: boolean; wake?: () => void };
};

function wakeWorker() {
  globalForWorker.h10AsinCrawlWorker?.wake?.();
}

export function startH10AsinCrawlWorker() {
  const state = (globalForWorker.h10AsinCrawlWorker ??= { started: false });
  if (state.started || process.env.H10_ASIN_CRAWL_WORKER_ENABLED === "false") return;
  state.started = true;
  console.info(`[H10 crawl] worker khởi động trên ${hostname()}:${process.pid}`);

  const idle = () =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(done, IDLE_POLL_MS);
      timer.unref?.();
      function done() {
        clearTimeout(timer);
        state.wake = undefined;
        resolve();
      }
      state.wake = done;
    });

  const loop = async () => {
    for (;;) {
      try {
        const claimed = await claimNext();
        if (claimed) {
          await runClaimed(claimed);
          await keepH10SessionAlive("sau lượt crawl");
          continue;
        }
        if (Date.now() - lastKeepAliveAt >= KEEPALIVE_MS) await keepH10SessionAlive("định kỳ");
      } catch (error) {
        // Bảng chưa có (chưa migrate) / mất kết nối DB → nghỉ rồi thử lại
        console.warn("[H10 crawl] vòng lặp lỗi:", error instanceof Error ? error.message : String(error));
      }
      await idle();
    }
  };
  const startup = setTimeout(() => void loop(), 3_000);
  startup.unref?.();
}
