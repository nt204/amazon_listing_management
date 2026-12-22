// Crawl lại một ASIN trong lượt nghiên cứu ngách (nút ↻ ở popup Chi tiết ASIN) và đọc lịch sử bản ghi của ASIN.
// Chạy thẳng trên server: chỉ gọi SellerSprite (token do server giữ) — không đụng Amazon nên không cần máy quét.
// Giữ nguyên phần AI phân loại (phôi/ngách/design) và vị trí trên search của lượt; chỉ thay số liệu bán + keyword.
import "server-only";

import { getDatabaseClient } from "../db";
import { businessModelLabel } from "./aggregate";
import { applyChildMetrics, childSalesTier, lookupChildSalesNow } from "./child-sales";
import { lookupH10Sales } from "./h10-sales";
import { lookupAsinMetrics, lookupKeywordRanks } from "./sellersprite-batch";
import type { NicheResearchRow } from "./types";

export interface AsinRecord {
  /** id bản ghi; bản quét đọc từ lượt (chưa chép) dùng "run:<runId>". */
  id: string;
  kind: "scan" | "refresh";
  capturedAt: string;
  runId: string | null;
  seedKeyword: string | null;
  createdBy: string;
  row: NicheResearchRow;
}

// Bấm liên tục / nhiều người bấm cùng ASIN → chỉ chạy một lần
const inFlight = new Map<string, Promise<RefreshResult>>();

export interface RefreshResult {
  row: NicheResearchRow;
  /** Ghi chú khi một phần không cập nhật được (vd keyword lỗi → giữ keyword cũ). */
  warnings: string[];
}

export class AsinRefreshError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export function refreshAsinInRun(input: { teamId: string; runId: string; asin: string; actorId: string }) {
  const key = `${input.runId}:${input.asin}`;
  const running = inFlight.get(key);
  if (running) return running;
  const job = doRefresh(input).finally(() => inFlight.delete(key));
  inFlight.set(key, job);
  return job;
}

async function doRefresh({ teamId, runId, asin, actorId }: { teamId: string; runId: string; asin: string; actorId: string }) {
  const sql = await getDatabaseClient();
  const found = await sql<{ data: NicheResearchRow; captured_at: Date }[]>`
    SELECT i.data, COALESCE(r.started_at, r.created_at) AS captured_at
    FROM niche_research_items i
    JOIN niche_research_runs r ON r.id = i.run_id
    WHERE i.run_id = ${runId} AND i.asin = ${asin} AND r.team_id = ${teamId}
  `;
  if (!found[0]) throw new AsinRefreshError("Không tìm thấy ASIN trong lượt này.", 404);
  const old = found[0].data;
  const warnings: string[] = [];

  const metrics = (await lookupAsinMetrics([asin], undefined, undefined, { fresh: true })).get(asin);
  if (!metrics) throw new AsinRefreshError("SellerSprite không trả số liệu cho ASIN này (thử lại sau).", 502);

  // Lượt cũ đã có keyword → lấy keyword mới; SellerSprite lỗi keyword thì giữ bộ cũ
  let keywords = old.keywords;
  const ranks = await lookupKeywordRanks([asin], undefined, undefined, { fresh: true });
  const fresh = ranks.get(asin);
  if (fresh) keywords = fresh.map((k) => ({ ...k, source: "sellersprite" as const }));
  else warnings.push("Không lấy được keyword mới — giữ keyword cũ.");

  const now = new Date().toISOString();
  const row: NicheResearchRow = {
    ...old,
    metrics: { ...metrics, image: metrics.image || old.metrics?.image || old.hit.image, title: metrics.title || old.metrics?.title || old.hit.title },
    keywords,
    refreshedAt: now,
  };

  // SellerSprite không có sales → Helium 10 bù như lúc quét
  if (row.metrics && row.metrics.monthlySales == null) {
    const h10 = (await lookupH10Sales([asin]).catch(() => new Map())).get(asin);
    if (h10?.sales != null) {
      row.h10 = { monthlySales: h10.sales, bsr: h10.bsr, fetchedAt: now };
      row.metrics = {
        ...row.metrics,
        monthlySales: h10.sales,
        bsr: row.metrics.bsr ?? h10.bsr,
        salesSource: "helium10",
        salesLevel: "asin", // Xray: số con (riêng ASIN)
        variations: row.metrics.variations ?? h10.variations ?? null,
        parentAsin: row.metrics.parentAsin || h10.parentAsin || null,
        parentSales: h10.parentSales ?? null,
      };
    } else {
      warnings.push("Không có số sales (SellerSprite và Helium 10 đều trống).");
    }
  }

  // ASIN nhiều biến thể: SellerSprite chỉ có số cả nhóm → tra Xray ngay số của riêng ASIN này
  const tier = childSalesTier(row);
  if (tier != null) {
    try {
      const rec = await lookupChildSalesNow(asin, tier, row.metrics?.monthlySales ?? 0);
      if (rec?.status === "done" && rec.child_sales != null) Object.assign(row, applyChildMetrics(row, rec));
      else warnings.push("Helium 10 Xray không có số riêng cho ASIN này — Sales/tháng vẫn chờ tra.");
    } catch (error) {
      warnings.push(`Chưa lấy được số riêng ASIN (${error instanceof Error ? error.message.slice(0, 120) : String(error)}) — Sales/tháng vẫn chờ tra.`);
    }
  }

  await sql.begin(async (tx) => {
    // Lần crawl lại đầu tiên của ASIN trong lượt: chép bản gốc lúc quét sang lịch sử trước khi ghi đè
    if (!old.refreshedAt) {
      await tx`
        INSERT INTO niche_asin_records (team_id, asin, run_id, kind, captured_at, data)
        VALUES (${teamId}, ${asin}, ${runId}, 'scan', ${found[0].captured_at}, ${tx.json(JSON.parse(JSON.stringify(old)))})
        ON CONFLICT DO NOTHING
      `;
    }
    await tx`
      INSERT INTO niche_asin_records (team_id, asin, run_id, kind, captured_at, created_by, data)
      VALUES (${teamId}, ${asin}, ${runId}, 'refresh', ${now}, ${actorId}, ${tx.json(JSON.parse(JSON.stringify(row)))})
    `;
    await tx`
      UPDATE niche_research_items
      SET data = ${tx.json(JSON.parse(JSON.stringify(row)))},
          monthly_sales = ${row.metrics?.monthlySales != null ? Math.round(row.metrics.monthlySales) : null},
          business_model = ${businessModelLabel(row)}
      WHERE run_id = ${runId} AND asin = ${asin}
    `;
  });

  return { row, warnings };
}

/** Lịch sử của ASIN trong team, mới nhất trước: bản crawl lại + bản quét mới nhất mỗi ngày. */
export async function listAsinRecords(teamId: string, asin: string): Promise<AsinRecord[]> {
  const sql = await getDatabaseClient();
  const [saved, scans] = await Promise.all([
    sql<{ id: string; kind: "scan" | "refresh"; captured_at: Date; run_id: string | null; seed_keyword: string | null; created_by: string; data: NicheResearchRow }[]>`
      SELECT a.id, a.kind, a.captured_at, a.run_id, r.seed_keyword, a.created_by, a.data
      FROM niche_asin_records a
      LEFT JOIN niche_research_runs r ON r.id = a.run_id
      WHERE a.team_id = ${teamId} AND a.asin = ${asin}
      ORDER BY a.captured_at DESC
      LIMIT 100
    `,
    // Lượt chưa crawl lại ASIN này: dòng trong lượt chính là bản gốc lúc quét. ASIN hot nằm trong hàng chục lượt mỗi
    // ngày nên mỗi ngày (giờ VN) chỉ lấy bản mới nhất của từng nguồn sales — lấy N lượt gần nhất thì mất các ngày cũ.
    // Bỏ keywords cho nhẹ: nơi dùng lịch sử chỉ đọc số liệu.
    sql<{ run_id: string; seed_keyword: string; captured_at: Date; data: NicheResearchRow }[]>`
      SELECT * FROM (
        SELECT DISTINCT ON ((COALESCE(r.started_at, r.created_at) AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, i.data->'metrics'->>'salesSource')
          i.run_id, r.seed_keyword, COALESCE(r.started_at, r.created_at) AS captured_at, i.data - 'keywords' AS data
        FROM niche_research_items i
        JOIN niche_research_runs r ON r.id = i.run_id
        WHERE i.asin = ${asin} AND r.team_id = ${teamId} AND r.status = 'completed' AND NOT (i.data ? 'refreshedAt')
        ORDER BY (COALESCE(r.started_at, r.created_at) AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, i.data->'metrics'->>'salesSource',
          COALESCE(r.started_at, r.created_at) DESC
      ) d
      ORDER BY captured_at DESC
      LIMIT 500
    `,
  ]);
  const records: AsinRecord[] = [
    ...saved.map((r) => ({
      id: r.id,
      kind: r.kind,
      capturedAt: new Date(r.captured_at).toISOString(),
      runId: r.run_id,
      seedKeyword: r.seed_keyword,
      createdBy: r.created_by,
      row: r.data,
    })),
    ...scans.map((r) => ({
      id: `run:${r.run_id}`,
      kind: "scan" as const,
      capturedAt: new Date(r.captured_at).toISOString(),
      runId: r.run_id,
      seedKeyword: r.seed_keyword,
      createdBy: "",
      row: r.data,
    })),
  ];
  return records.sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
}
