import "server-only";

import { getDatabaseClient } from "@/lib/db";

export const RND_RANKS = ["Intern", "Fresher", "Junior", "Senior"] as const;
export type RndRank = (typeof RND_RANKS)[number];

export interface RndRankKpi {
  rank: RndRank;
  sku_test_per_month: number | null;
  win_rate_pct: number | null;
  min_roi_pct: number | null;
  net_ref_usd: number | null;
}

const DEFAULT_RANK_KPIS: Record<RndRank, RndRankKpi> = {
  Intern: { rank: "Intern", sku_test_per_month: null, win_rate_pct: null, min_roi_pct: null, net_ref_usd: null },
  Fresher: { rank: "Fresher", sku_test_per_month: null, win_rate_pct: null, min_roi_pct: null, net_ref_usd: null },
  Junior: { rank: "Junior", sku_test_per_month: 15, win_rate_pct: 40, min_roi_pct: null, net_ref_usd: null },
  Senior: { rank: "Senior", sku_test_per_month: null, win_rate_pct: null, min_roi_pct: 80, net_ref_usd: 10000 },
};

export async function listRndRanks(): Promise<Record<string, RndRank>> {
  const sql = await getDatabaseClient();
  const rows = await sql<{ person_key: string; rank: RndRank }[]>`
    SELECT person_key, rank FROM accounting_rnd_ranks
  `;
  const out: Record<string, RndRank> = {};
  for (const row of rows) {
    out[row.person_key] = row.rank;
  }
  return out;
}

export async function setRndRank(
  personKey: string,
  displayName: string,
  rank: RndRank | null,
  updatedBy: string,
): Promise<void> {
  const sql = await getDatabaseClient();
  if (!rank) {
    await sql`DELETE FROM accounting_rnd_ranks WHERE person_key = ${personKey}`;
    return;
  }
  await sql`
    INSERT INTO accounting_rnd_ranks (person_key, display_name, rank, updated_by, updated_at)
    VALUES (${personKey}, ${displayName}, ${rank}, ${updatedBy}, NOW())
    ON CONFLICT (person_key) DO UPDATE SET
      display_name = EXCLUDED.display_name,
      rank = EXCLUDED.rank,
      updated_by = EXCLUDED.updated_by,
      updated_at = NOW()
  `;
}

export async function listRndRankKpis(): Promise<Record<RndRank, RndRankKpi>> {
  const sql = await getDatabaseClient();
  const rows = await sql<{
    rank: RndRank;
    sku_test_per_month: number | null;
    win_rate_pct: string | number | null;
    min_roi_pct: string | number | null;
    net_ref_usd: string | number | null;
  }[]>`
    SELECT rank, sku_test_per_month, win_rate_pct, min_roi_pct, net_ref_usd
    FROM accounting_rnd_rank_kpis
  `;
  const out: Record<RndRank, RndRankKpi> = { ...DEFAULT_RANK_KPIS };
  for (const row of rows) {
    out[row.rank] = {
      rank: row.rank,
      sku_test_per_month: row.sku_test_per_month,
      win_rate_pct: row.win_rate_pct == null ? null : Number(row.win_rate_pct),
      min_roi_pct: row.min_roi_pct == null ? null : Number(row.min_roi_pct),
      net_ref_usd: row.net_ref_usd == null ? null : Number(row.net_ref_usd),
    };
  }
  return out;
}

export async function saveRndRankKpis(
  items: RndRankKpi[],
  updatedBy: string,
): Promise<Record<RndRank, RndRankKpi>> {
  const sql = await getDatabaseClient();
  for (const item of items) {
    await sql`
      INSERT INTO accounting_rnd_rank_kpis (
        rank, sku_test_per_month, win_rate_pct, min_roi_pct, net_ref_usd, updated_by, updated_at
      )
      VALUES (
        ${item.rank},
        ${item.sku_test_per_month},
        ${item.win_rate_pct},
        ${item.min_roi_pct},
        ${item.net_ref_usd},
        ${updatedBy},
        NOW()
      )
      ON CONFLICT (rank) DO UPDATE SET
        sku_test_per_month = EXCLUDED.sku_test_per_month,
        win_rate_pct = EXCLUDED.win_rate_pct,
        min_roi_pct = EXCLUDED.min_roi_pct,
        net_ref_usd = EXCLUDED.net_ref_usd,
        updated_by = EXCLUDED.updated_by,
        updated_at = NOW()
    `;
  }
  return listRndRankKpis();
}
