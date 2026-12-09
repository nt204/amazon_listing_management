// scripts/sync-asin-rankings.ts
// Đồng bộ SP Rank + Org Rank (Helium 10 Cerebro) cho các ASIN của LIMIMA, MALFIRST, FASTPEACE
// (--stores=... nhận cả tên store PPC lẫn tên kế toán, vd HSOSTORE hay WARMSTOREY đều là một store)
// Ưu tiên ASIN có campaign Active và spend PPC >= $5 trước
//
// Dùng:
//   node --conditions=react-server --env-file-if-exists=.env --import tsx scripts/sync-asin-rankings.ts
//   node --conditions=react-server --env-file-if-exists=.env --import tsx scripts/sync-asin-rankings.ts --stores=LIMIMA,MALFIRST
//   node --conditions=react-server --env-file-if-exists=.env --import tsx scripts/sync-asin-rankings.ts --active-only
//   node --conditions=react-server --env-file-if-exists=.env --import tsx scripts/sync-asin-rankings.ts --min-spend=5
//   node --conditions=react-server --env-file-if-exists=.env --import tsx scripts/sync-asin-rankings.ts --force
//   ... --dry-run   (chỉ đếm ASIN cần quét theo store, không gọi Helium 10)

import { getDatabaseClient } from "../lib/db";
import { mineHelium10Keywords } from "../lib/helium10-playwright";
import {
  upsertVolumes,
  upsertRankings,
  saveAsinCheckpoint,
} from "../lib/ppc/search-volume";
import { PPC_TO_ACCOUNTING_STORE_NAME_MAP, accountingNameOfPpcStore } from "../lib/ppc/store-aliases";

const log = (msg: string) => console.log(`[${new Date().toISOString()}] ${msg}`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const args = process.argv.slice(2);
  const force = args.includes("--force");
  const activeOnly = args.includes("--active-only");
  const dryRun = args.includes("--dry-run");
  const minSpendArg = args.find((a) => a.startsWith("--min-spend="));
  const minSpendThreshold = minSpendArg ? parseFloat(minSpendArg.replace("--min-spend=", "")) : null;
  
  let targetStores = ["LIMIMA", "MALFIRST", "FASTPEACE"];
  const storesArg = args.find((a) => a.startsWith("--stores="));
  if (storesArg) {
    targetStores = storesArg.replace("--stores=", "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
  } else {
    const singleStore = args.find((a) => !a.startsWith("--"))?.toUpperCase();
    if (singleStore && singleStore !== "ALL") {
      targetStores = [singleStore];
    }
  }

  // Store PPC và store kế toán có thể khác tên (HSOSTORE = WARMSTOREY): quy hết về tên PPC, bỏ trùng
  const ACCOUNTING_TO_PPC = new Map(Object.entries(PPC_TO_ACCOUNTING_STORE_NAME_MAP).map(([ppc, acc]) => [acc, ppc]));
  targetStores = Array.from(new Set(targetStores.map((s) => ACCOUNTING_TO_PPC.get(s) || s)));
  const accountingStores = targetStores.map(accountingNameOfPpcStore);

  log(`=== ĐỒNG BỘ HELIUM 10 RANK (ƯU TIÊN CAMP ACTIVE & SPEND >= $5) ===`);
  log(`Stores: ${targetStores.join(", ")} | Force: ${force} | ActiveOnly: ${activeOnly}${minSpendThreshold != null ? ` | MinSpend: $${minSpendThreshold}` : ""}`);

  const sql = await getDatabaseClient();

  // 1. Lấy snapshot 30D active của từng store mục tiêu
  const activeSnaps = await sql<
    Array<{
      store_id: string;
      store_name: string;
      report_start_date: string;
      report_end_date: string;
    }>
  >`
    SELECT s.id AS store_id, s.name AS store_name, a.report_start_date, a.report_end_date
    FROM ppc_active_snapshots a
    JOIN ppc_stores s ON s.id = a.store_id
    WHERE a.coverage_days = 30 AND s.name IN ${sql(targetStores)}
  `;

  // 2. Thu thập ASIN từ PPC Performance Facts theo từng store (dùng index ppc_performance_scope_idx cực nhanh < 100ms)
  const ppcAsinRows: Array<{
    store_name: string;
    asin: string;
    sku: string;
    spend: number;
    has_active_camp: boolean;
  }> = [];

  for (const snap of activeSnaps) {
    const rows = await sql<
      Array<{
        asin: string;
        sku: string;
        spend: number;
        has_active_camp: boolean;
      }>
    >`
      SELECT 
        f.asin, 
        MAX(f.sku) AS sku, 
        COALESCE(SUM(f.spend), 0)::numeric AS spend,
        bool_or(lower(f.campaign_state) = 'enabled') AS has_active_camp
      FROM ppc_performance_facts f
      WHERE f.store_id = ${snap.store_id}
        AND f.report_start_date = ${snap.report_start_date}
        AND f.report_end_date = ${snap.report_end_date}
        AND f.snapshot_date = ${snap.report_end_date}
        AND f.ad_type = 'SP'
        AND f.grain = 'PRODUCT'
        AND f.asin ~* '^[A-Z0-9]{10}$'
      GROUP BY f.asin
    `;
    for (const r of rows) {
      ppcAsinRows.push({
        store_name: snap.store_name,
        asin: r.asin,
        sku: r.sku || "",
        spend: Number(r.spend || 0),
        has_active_camp: Boolean(r.has_active_camp),
      });
    }
  }

  // 2. Thu thập thêm ASIN từ accounting_sku_master nếu chưa có trong PPC
  const masterAsinRows = await sql<
    Array<{
      store_name: string;
      asin: string;
      sku: string;
    }>
  >`
    SELECT DISTINCT upper(s.name) AS store_name, upper(trim(m.asin)) AS asin, m.sku
    FROM accounting_sku_master m
    JOIN stores s ON s.id = m.store_id
    WHERE upper(s.name) IN ${sql(accountingStores)}
      AND m.deleted_at IS NULL
      AND m.asin IS NOT NULL AND m.asin ~* '^[A-Z0-9]{10}$'
  `;

  // Gộp danh sách ASIN theo key: store:asin
  const asinMap = new Map<string, { store_name: string; asin: string; sku: string; spend: number; has_active_camp: boolean }>();
  for (const r of ppcAsinRows) {
    asinMap.set(`${r.store_name}:${r.asin}`, {
      store_name: r.store_name,
      asin: r.asin,
      sku: r.sku || "",
      spend: Number(r.spend || 0),
      has_active_camp: r.has_active_camp,
    });
  }
  for (const r of masterAsinRows) {
    const ppcStoreName = ACCOUNTING_TO_PPC.get(r.store_name) || r.store_name;
    const key = `${ppcStoreName}:${r.asin}`;
    if (!asinMap.has(key)) {
      asinMap.set(key, {
        store_name: ppcStoreName,
        asin: r.asin,
        sku: r.sku || "",
        spend: 0,
        has_active_camp: false,
      });
    }
  }

  let allAsins = Array.from(asinMap.values());
  log(`Tổng hợp được ${allAsins.length} ASIN trên các store (${targetStores.join(", ")}).`);

  if (activeOnly) {
    allAsins = allAsins.filter((a) => a.has_active_camp);
    log(`Lọc chỉ lấy ASIN có campaign Active: còn ${allAsins.length} ASIN.`);
  }

  if (minSpendThreshold != null) {
    allAsins = allAsins.filter((a) => a.spend >= minSpendThreshold);
    log(`Lọc theo Spend >= $${minSpendThreshold}: còn ${allAsins.length} ASIN.`);
  }

  // Sắp xếp ưu tiên:
  // 1. ASIN có Campaign ACTIVE VÀ Spend >= $5 (Ưu tiên số 1, xếp theo spend giảm dần)
  // 2. ASIN có Spend >= $5 (nhưng camp paused) hoặc ASIN có camp active (spend < $5)
  // 3. Các ASIN còn lại (xếp theo spend giảm dần)
  allAsins.sort((a, b) => {
    const aTop = a.has_active_camp && a.spend >= 5;
    const bTop = b.has_active_camp && b.spend >= 5;
    if (aTop && !bTop) return -1;
    if (!aTop && bTop) return 1;
    if (aTop && bTop) return b.spend - a.spend;

    const aSec = a.spend >= 5;
    const bSec = b.spend >= 5;
    if (aSec && !bSec) return -1;
    if (!aSec && bSec) return 1;
    if (aSec && bSec) return b.spend - a.spend;

    const aActive = a.has_active_camp ? 1 : 0;
    const bActive = b.has_active_camp ? 1 : 0;
    if (aActive !== bActive) return bActive - aActive;

    return b.spend - a.spend;
  });

  const topPriorityCount = allAsins.filter((a) => a.has_active_camp && a.spend >= 5).length;
  const spendGte5Count = allAsins.filter((a) => a.spend >= 5).length;
  log(`Số ASIN có Camp ACTIVE + Spend >= $5 (ƯU TIÊN HÀNG ĐẦU): ${topPriorityCount} ASIN.`);
  log(`Tổng số ASIN có Spend >= $5: ${spendGte5Count} ASIN.`);

  // 3. Lọc bỏ ASIN đã có dữ liệu Rank gần đây (trong 7 ngày qua) nếu không bật --force
  let toScan = [...allAsins];
  if (!force) {
    const existingRankAsins = await sql<Array<{ asin: string }>>`
      SELECT DISTINCT asin 
      FROM ppc_asin_keyword_rankings 
      WHERE marketplace = 'US' 
        AND asin IN ${sql(allAsins.map((r) => r.asin))}
        AND fetched_at >= NOW() - INTERVAL '7 days'
    `;
    const existingSet = new Set(existingRankAsins.map((r) => r.asin));
    toScan = allAsins.filter((r) => !existingSet.has(r.asin));
    log(`Đã có Rank trong 7 ngày: ${existingSet.size} ASIN. Còn lại cần quét: ${toScan.length} ASIN.`);
  }

  const priorityScanCount = toScan.filter((a) => a.has_active_camp && a.spend >= 5).length;
  const spend5ScanCount = toScan.filter((a) => a.spend >= 5).length;
  log(`Trong danh sách cần quét: ${priorityScanCount} ASIN có Camp ACTIVE + Spend >= $5 (ƯU TIÊN SỐ 1).`);
  log(`Trong danh sách cần quét: ${spend5ScanCount} ASIN có Spend >= $5.`);

  if (toScan.length === 0) {
    log("Tất cả ASIN đã có dữ liệu Rank mới trong 7 ngày qua! (Dùng --force nếu muốn quét lại toàn bộ)");
    return;
  }

  if (dryRun) {
    const byStore = new Map<string, { total: number; spend5: number }>();
    for (const a of toScan) {
      const e = byStore.get(a.store_name) || { total: 0, spend5: 0 };
      e.total++;
      if (a.spend >= 5) e.spend5++;
      byStore.set(a.store_name, e);
    }
    for (const [store, e] of byStore) log(`[dry-run] ${store}: cần quét ${e.total} ASIN (spend >= $5: ${e.spend5})`);
    return;
  }

  // 4. Tiến hành quét từng ASIN qua Helium 10 Cerebro
  let successCount = 0;
  let failCount = 0;
  let totalOrgRankFound = 0;
  let totalSpRankFound = 0;

  for (let idx = 0; idx < toScan.length; idx++) {
    const item = toScan[idx];
    const isTopPriority = item.has_active_camp && item.spend >= 5;
    const campStatus = item.has_active_camp ? "ACTIVE" : "PAUSED/NO-CAMP";
    const tag = isTopPriority
      ? `🔥 [${campStatus} | SPEND: $${item.spend.toFixed(2)}]`
      : `[${campStatus} | SPEND: $${item.spend.toFixed(2)}]`;
    const prefix = `[${idx + 1}/${toScan.length}] ${tag} [${item.store_name}] ASIN ${item.asin} (${item.sku})`;

    try {
      log(`${prefix}: Đang gọi Cerebro...`);
      const result = await mineHelium10Keywords({
        asins: [item.asin],
        marketplace: "US",
        limit: 30000,
        directApiOnly: true,
      });

      const kws = result.keywords || [];
      const orgCount = kws.filter((k) => k.organic_rank != null).length;
      const spCount = kws.filter((k) => k.sponsored_rank != null).length;

      if (kws.length > 0) {
        await upsertVolumes(sql, "US", "helium10_cerebro", kws);
        await upsertRankings(sql, "US", [item.asin], kws);
      }

      await saveAsinCheckpoint(sql, "US", [item.asin], { ok: true, keywordCount: kws.length });

      totalOrgRankFound += orgCount;
      totalSpRankFound += spCount;
      successCount++;

      log(`${prefix}: ✅ Xong! ${kws.length} kws | Org: ${orgCount} | SP: ${spCount}`);

      // Delay 1.5s giữa các request để an toàn hạn mức
      await sleep(1500);
    } catch (err: any) {
      failCount++;
      const errMsg = err?.message || String(err);
      log(`${prefix}: ❌ Lỗi: ${errMsg}`);
      await saveAsinCheckpoint(sql, "US", [item.asin], { ok: false, error: errMsg });

      if (/rta-7017|not enough uses|unauthorized|cookie|hết hạn|không có quyền|status 401|status 403/i.test(errMsg)) {
        log(`\n⛔ Dừng quét: Lỗi xác thực hoặc hết hạn mức Helium 10 (${errMsg})`);
        break;
      }
    }
  }

  log(`\n=== TỔNG KẾT HOÀN TẤT ===`);
  log(`Thành công: ${successCount}/${toScan.length} ASIN`);
  log(`Thất bại: ${failCount}/${toScan.length} ASIN`);
  log(`Tổng Org Rank thu thập được: ${totalOrgRankFound.toLocaleString()}`);
  log(`Tổng SP Rank thu thập được: ${totalSpRankFound.toLocaleString()}`);
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error("Fatal error:", e);
    process.exit(1);
  });
