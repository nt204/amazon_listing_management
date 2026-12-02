// Nghiên cứu ngách từ một từ khoá gốc: lấy toàn bộ ASIN trong các trang search Amazon, kèm sales, rating,
// review, FBA/FBM, seller, ảnh, keyword rank, rồi AI phân loại ngách + phôi. Xuất Excel + JSON (để nạp DB sau).
//
// Dùng:
//   npm run niche:crawl -- "christmas ornament 2026"
//   npm run niche:crawl -- "christmas ornament 2026" --pages=10 --sorts=relevance,newest,bestseller --kw-top=50
//   npm run niche:crawl -- "pickleball ornament" --kw-top=0 --no-images
//   Xuất lại từ file JSON đã crawl (không crawl lại), --reclassify để AI phân loại lại ngách/phôi/POD:
//   npm run niche:crawl -- --from-json=output/niche-research/2026-12-01_christmas-ornament-2026.json --reclassify
//   --vision: chỉ chạy bước AI xem ảnh cho ASIN tiêu đề chưa đủ kết luận (POD / design / phôi).
//   Thêm --import-db để nạp kết quả vào DB (xem trên web, menu "Nghiên cứu ngách"):
//   npm run niche:crawl -- --from-json=output/niche-research/2026-12-01_christmas-ornament-2026.json --import-db
//   Mặc định chỉ giữ POD có quote/text/art và giá từ $5; --no-filter để giữ tất cả, --min-price=7 đổi mức giá.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { SEARCH_SORTS, type SearchSort } from "../lib/niche-research/amazon-search";
import { exportNicheResearchExcel } from "../lib/niche-research/export-excel";
import { classifyAsins } from "../lib/niche-research/classify";
import { refineWithImages } from "../lib/niche-research/classify-vision";
import {
  applyFilters,
  DEFAULT_FILTERS,
  describeExcluded,
  excludeReason,
  type ResearchFilters,
} from "../lib/niche-research/filters";
import { runNicheResearch } from "../lib/niche-research/pipeline";
import { importNicheRun } from "../lib/niche-research/store";
import type { NicheResearchRow } from "../lib/niche-research/types";

function arg(name: string) {
  return process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=");
}

function filtersFromArgs(): ResearchFilters {
  if (process.argv.includes("--no-filter")) return { minPrice: 0, podOnly: false, requireDesign: false };
  return { ...DEFAULT_FILTERS, minPrice: Number(arg("min-price") ?? DEFAULT_FILTERS.minPrice) };
}

const log = (msg: string) => console.log(`[${new Date().toLocaleTimeString("vi-VN")}] ${msg}`);

async function exportFromJson(jsonPath: string) {
  const saved = JSON.parse(await readFile(jsonPath, "utf8")) as {
    seedKeyword: string;
    crawledAt: string;
    rows: NicheResearchRow[];
  };
  if (process.argv.includes("--reclassify")) {
    const classes = await classifyAsins(
      saved.rows.map((r) => ({ asin: r.hit.asin, title: r.metrics?.title || r.hit.title })),
      { onProgress: log },
    );
    for (const row of saved.rows) row.classification = classes.get(row.hit.asin) ?? row.classification;
  }
  if (process.argv.includes("--reclassify") || process.argv.includes("--vision")) {
    const updated = await refineWithImages(saved.rows, { onProgress: log });
    log(`AI xem ảnh cập nhật ${updated} ASIN`);
    await writeFile(jsonPath, JSON.stringify(saved, null, 1));
  }
  // File JSON giữ toàn bộ ASIN đã crawl; lọc khi xuất / nạp DB
  const filters = filtersFromArgs();
  const { kept, counts } = applyFilters(saved.rows, (row) => excludeReason(row, filters));
  const summary = `Giữ ${kept.length}/${saved.rows.length} ASIN — ${describeExcluded(counts, filters)}`;
  log(summary);
  if (process.argv.includes("--import-db")) {
    const runId = await importNicheRun({
      teamId: "default",
      actorId: "cli",
      seedKeyword: saved.seedKeyword,
      crawledAt: new Date(saved.crawledAt),
      options: { maxPages: 10, sorts: ["relevance", "newest", "bestseller"], keywordTop: 50, filters },
      rows: kept,
      summary,
    });
    log(`Đã nạp vào DB: lượt ${runId}`);
    return 0;
  }
  const outputPath = jsonPath.replace(/\.json$/, ".xlsx");
  await exportNicheResearchExcel(kept, {
    seedKeyword: saved.seedKeyword,
    crawledAt: new Date(saved.crawledAt),
    outputPath,
    embedImages: !process.argv.includes("--no-images"),
  });
  log(`Xong: ${kept.length} ASIN → ${outputPath}`);
  return 0;
}

async function main() {
  const fromJson = arg("from-json");
  if (fromJson) return exportFromJson(path.resolve(fromJson));
  const seedKeyword = process.argv.slice(2).find((a) => !a.startsWith("--"));
  if (!seedKeyword) {
    console.error('Thiếu từ khoá. Vd: npm run niche:crawl -- "christmas ornament 2026"');
    return 1;
  }
  const sorts = (arg("sorts") ?? "relevance,newest,bestseller")
    .split(",")
    .map((s) => s.trim())
    .filter((s): s is SearchSort => s in SEARCH_SORTS);
  const crawledAt = new Date();

  const { rows } = await runNicheResearch({
    seedKeyword,
    maxPages: Number(arg("pages") ?? 10),
    sorts,
    keywordTop: Number(arg("kw-top") ?? 50),
    skipClassify: process.argv.includes("--no-classify"),
    filters: filtersFromArgs(),
    onProgress: log,
  });

  const outDir = path.resolve(arg("out") ?? "output/niche-research");
  await mkdir(outDir, { recursive: true });
  const slug = seedKeyword.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const base = path.join(outDir, `${crawledAt.toISOString().slice(0, 10)}_${slug}`);

  await writeFile(`${base}.json`, JSON.stringify({ seedKeyword, crawledAt, rows }, null, 1));
  log("Xuất Excel (tải ảnh thumbnail)…");
  await exportNicheResearchExcel(rows, {
    seedKeyword,
    crawledAt,
    outputPath: `${base}.xlsx`,
    embedImages: !process.argv.includes("--no-images"),
  });
  log(`Xong: ${rows.length} ASIN → ${base}.xlsx`);
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error("[niche-research] Lỗi:", error instanceof Error ? error.message : error);
    process.exit(1);
  });
