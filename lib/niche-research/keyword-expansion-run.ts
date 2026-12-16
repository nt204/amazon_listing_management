// Chạy mở rộng keyword (server): ngách đang bán của các store → Magnet → top biến thể → danh sách theo dõi.
// Biến thể được thêm vào niche_watch_items với niche = ngách mẹ (cùng ngách với keyword gốc) để gom lại, máy quét
// tự lấy như ngách thường. Chỉ đọc bảng kế toán (nhỏ) + ghi vài dòng → chạy được trong giờ làm việc.
import "server-only";

import { getDatabaseClient } from "../db";
import { helium10StopReason, upsertVolumes } from "../ppc/search-volume";
import { coreKey, pickVariants, searchWordForProductType, type MagnetKeyword } from "./keyword-expansion";
import { buildWatchKeyword, normalizeWatchKeyword, type WatchFrequency } from "./watch";

export const DEFAULT_EXPANSION_STORES = ["MALFIRST", "BOZSPACER", "LIMIMA", "EKASPEEK"];

export interface KeywordExpansionOptions {
  teamId?: string;
  stores?: string[];
  /** Tối đa từng này keyword gốc tra Magnet mỗi lượt (mỗi keyword gốc = 1 lượt Magnet). */
  maxSeeds?: number;
  /** Số biến thể lấy mỗi keyword gốc. */
  top?: number;
  minSearchVolume?: number;
  /** Keyword gốc đã tra trong vòng từng này ngày thì bỏ qua. */
  refreshDays?: number;
  /** Chỉ tính ngách có đơn từ tháng này (yyyymm); mặc định 6 tháng gần nhất. */
  sinceMonth?: number;
  frequency?: WatchFrequency;
  dryRun?: boolean;
  log?: (line: string) => void;
}

export interface ExpansionSeed {
  niche: string;
  productType: string;
  productWord: string;
  seedKeyword: string;
  stores: string[];
  units: number;
  profit: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function defaultSinceMonth(): number {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() - 6);
  return d.getUTCFullYear() * 100 + d.getUTCMonth() + 1;
}

/** Ngách × phôi đang bán (có đơn) của các store, gộp về keyword gốc; lãi cao trước. */
export async function loadSellingSeeds(stores: string[], sinceMonth: number): Promise<{ seeds: ExpansionSeed[]; skippedTypes: Map<string, number> }> {
  const sql = await getDatabaseClient();
  const rows = await sql<Array<{ niche: string; product_type: string; store: string; units: number; profit: number }>>`
    SELECT lower(btrim(m.niche)) AS niche, lower(btrim(m.product_type)) AS product_type, s.name AS store,
           SUM(f.quantity)::int AS units, COALESCE(SUM(f.profit), 0)::float AS profit
    FROM accounting_sku_master m
    JOIN stores s ON s.id = m.store_id
    JOIN (
      SELECT store_id, sku, quantity, profit FROM accounting_sku_monthly WHERE year * 100 + month >= ${sinceMonth}
      UNION ALL
      SELECT store_id, sku, quantity, profit FROM accounting_fbm_sku_monthly WHERE year * 100 + month >= ${sinceMonth}
    ) f ON f.store_id = m.store_id AND f.sku = m.sku
    WHERE m.deleted_at IS NULL
      AND upper(s.name) = ANY(${stores.map((s) => s.toUpperCase())})
      AND NULLIF(btrim(m.niche), '') IS NOT NULL
      AND NULLIF(btrim(m.product_type), '') IS NOT NULL
    GROUP BY 1, 2, 3
    HAVING SUM(f.quantity) > 0
  `;
  const bySeed = new Map<string, ExpansionSeed>();
  const skippedTypes = new Map<string, number>();
  for (const r of rows) {
    const productWord = searchWordForProductType(r.product_type);
    if (!productWord) {
      skippedTypes.set(r.product_type, (skippedTypes.get(r.product_type) ?? 0) + r.units);
      continue;
    }
    const seedKeyword = buildWatchKeyword(r.niche, productWord);
    const cur = bySeed.get(seedKeyword) ?? { niche: r.niche, productType: r.product_type, productWord, seedKeyword, stores: [], units: 0, profit: 0 };
    if (!cur.stores.includes(r.store)) cur.stores.push(r.store);
    cur.units += r.units;
    cur.profit += r.profit;
    bySeed.set(seedKeyword, cur);
  }
  const seeds = [...bySeed.values()].sort((a, b) => b.profit - a.profit || b.units - a.units);
  return { seeds, skippedTypes };
}

async function magnet(seed: string): Promise<MagnetKeyword[]> {
  const { mineHelium10Keywords } = await import("../helium10-playwright");
  const res = await mineHelium10Keywords({ account: "bulk", keyword: seed, marketplace: "US", limit: 200, directApiOnly: true });
  const sql = await getDatabaseClient();
  await upsertVolumes(sql, "US", "helium10_magnet", res.keywords).catch(() => undefined);
  return res.keywords.map((k) => ({ keyword: k.keyword, searchVolume: k.search_volume }));
}

export async function runKeywordExpansion(o: KeywordExpansionOptions = {}) {
  const teamId = o.teamId ?? "default";
  const stores = o.stores?.length ? o.stores : DEFAULT_EXPANSION_STORES;
  const maxSeeds = o.maxSeeds ?? 40;
  const top = o.top ?? 3;
  const minSearchVolume = o.minSearchVolume ?? 200;
  const refreshDays = o.refreshDays ?? 60;
  const frequency = o.frequency ?? "once";
  const log = o.log ?? console.log;
  const sql = await getDatabaseClient();

  const { seeds, skippedTypes } = await loadSellingSeeds(stores, o.sinceMonth ?? defaultSinceMonth());
  log(`Ngách × phôi đang bán (${stores.join(", ")}): ${seeds.length} keyword gốc`);
  if (skippedTypes.size) {
    log(`Bỏ qua phôi chưa biết chữ tìm kiếm: ${[...skippedTypes].map(([t, u]) => `${t} (${u} đơn)`).join(", ")}`);
  }

  const done = new Set(
    (await sql<{ seed_keyword: string }[]>`
      SELECT seed_keyword FROM niche_keyword_expansion_seeds
      WHERE team_id = ${teamId} AND error IS NULL AND expanded_at > NOW() - make_interval(days => ${refreshDays})
    `).map((r) => r.seed_keyword),
  );
  const todo = seeds.filter((s) => !done.has(s.seedKeyword)).slice(0, maxSeeds);
  log(`Đã tra trong ${refreshDays} ngày: ${done.size} · lượt này tra Magnet ${todo.length} keyword gốc`);

  // Lõi của mọi keyword đang theo dõi — biến thể trùng lõi (vd chỉ thêm "2026") không thêm nữa
  const watched = await sql<{ keyword: string; niche: string | null }[]>`SELECT keyword, niche FROM niche_watch_items WHERE team_id = ${teamId}`;
  const existingCores = new Set(watched.map((w) => coreKey(w.keyword)));
  // Tên ngách đang dùng trong danh sách theo dõi (giữ đúng cách viết, vd "Fishing") — không sinh thêm tên trùng
  const watchedNiche = new Map<string, string>();
  for (const w of watched) if (w.niche) watchedNiche.set(normalizeWatchKeyword(w.niche), w.niche);
  const taxonomy = new Map(
    (await sql<{ niche: string; group_name: string }[]>`SELECT niche, group_name FROM niche_taxonomy`).map((t) => [
      normalizeWatchKeyword(t.niche),
      t,
    ]),
  );

  let added = 0;
  let magnetCalls = 0;
  for (const [i, seed] of todo.entries()) {
    let found: MagnetKeyword[] = [];
    try {
      if (magnetCalls > 0) await sleep(2500);
      magnetCalls++;
      found = await magnet(seed.seedKeyword);
    } catch (error) {
      const stop = helium10StopReason(error);
      const msg = (error instanceof Error ? error.message : String(error)).slice(0, 300);
      log(`[${i + 1}/${todo.length}] "${seed.seedKeyword}" Magnet lỗi: ${msg}`);
      if (!o.dryRun) {
        await sql`
          INSERT INTO niche_keyword_expansion_seeds (team_id, seed_keyword, niche, product_type, stores, error)
          VALUES (${teamId}, ${seed.seedKeyword}, ${seed.niche}, ${seed.productType}, ${seed.stores}, ${msg})
          ON CONFLICT (team_id, seed_keyword) DO UPDATE SET error = EXCLUDED.error, expanded_at = NOW()
        `;
      }
      if (stop) {
        log(`Dừng: ${stop}`);
        break;
      }
      continue;
    }

    const picked = pickVariants({
      niche: seed.niche,
      productWord: seed.productWord,
      seedKeyword: seed.seedKeyword,
      keywords: found,
      top,
      minSearchVolume,
      existingCores,
    });
    log(
      `[${i + 1}/${todo.length}] "${seed.seedKeyword}" (${seed.stores.join("+")}, ${seed.units} đơn): Magnet ${found.length} → ` +
        (picked.length ? picked.map((p) => `"${p.keyword}" ${p.searchVolume ?? "?"}`).join(", ") : "không có biến thể đạt"),
    );
    for (const p of picked) existingCores.add(coreKey(p.keyword));
    if (o.dryRun) continue;

    const taxo = taxonomy.get(normalizeWatchKeyword(seed.niche));
    const niche = taxo?.niche ?? watchedNiche.get(normalizeWatchKeyword(seed.niche)) ?? seed.niche;
    for (const p of picked) {
      // Keyword đã có (ai đó thêm tay) thì giữ nguyên, chỉ ghi nhận là biến thể
      const [row] = await sql<{ id: string }[]>`
        INSERT INTO niche_watch_items (team_id, keyword, niche, niche_group, product_type, frequency, owner_ids, owner_names)
        VALUES (${teamId}, ${p.keyword}, ${niche}, ${taxo?.group_name ?? null}, ${seed.productWord}, ${frequency},
                ${["keyword-expansion"]}, ${["Mở rộng keyword"]})
        ON CONFLICT (team_id, keyword) DO UPDATE SET keyword = EXCLUDED.keyword
        RETURNING id
      `;
      await sql`
        INSERT INTO niche_keyword_expansion_variants (team_id, seed_keyword, keyword, niche, search_volume, watch_item_id)
        VALUES (${teamId}, ${seed.seedKeyword}, ${p.keyword}, ${niche}, ${p.searchVolume}, ${row?.id ?? null})
        ON CONFLICT (team_id, keyword) DO NOTHING
      `;
      added++;
    }
    await sql`
      INSERT INTO niche_keyword_expansion_seeds (team_id, seed_keyword, niche, product_type, stores, magnet_count, picked_count)
      VALUES (${teamId}, ${seed.seedKeyword}, ${seed.niche}, ${seed.productType}, ${seed.stores}, ${found.length}, ${picked.length})
      ON CONFLICT (team_id, seed_keyword) DO UPDATE SET
        magnet_count = EXCLUDED.magnet_count, picked_count = EXCLUDED.picked_count, stores = EXCLUDED.stores,
        error = NULL, expanded_at = NOW()
    `;
  }
  log(`Xong: ${magnetCalls} lượt Magnet, thêm ${added} biến thể vào danh sách theo dõi${o.dryRun ? " (dry-run, không ghi)" : ""}`);
  return { seeds: seeds.length, magnetCalls, added };
}
