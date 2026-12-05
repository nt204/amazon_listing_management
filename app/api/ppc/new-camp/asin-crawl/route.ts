// Crawl search Amazon theo 1–10 keyword để chọn ASIN cho camp FL Asin. Trả NDJSON: {progress} … rồi {items} hoặc {error}.
// Server production bị Amazon chặn IP → giao việc cho mini PC (scripts/fl-asin-crawler.ts). Máy Mac dev crawl tại chỗ.
import ExcelJS from "exceljs";
import { ApiError, authorize, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { fetchAmazonSearchFast } from "@/lib/niche-research/amazon-search";
import { activeFlCrawlJob, addFlCrawlHits, createFlCrawlJob, flCrawlItems, type CrawledAsin, type FlCrawlJob } from "@/lib/ppc/fl-crawl-queue";

export const runtime = "nodejs";
export const maxDuration = 300;

const CRAWL_LOCALLY = process.env.FL_CRAWL_LOCAL ? process.env.FL_CRAWL_LOCAL === "1" : process.platform === "darwin";
const CLAIM_TIMEOUT_MS = 20_000;
const JOB_TIMEOUT_MS = 180_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function runLocally(job: FlCrawlJob) {
  job.status = "running";
  job.claimedAt = Date.now();
  fetchAmazonSearchFast(job.keywords, { pages: job.pages, onProgress: (m) => (job.progress = m), onPage: (q, hits) => addFlCrawlHits(job, q, hits) })
    .catch((e) => (job.error = e instanceof Error ? e.message : String(e)))
    .finally(() => (job.status = job.byAsin.size ? "done" : "error"));
}

export async function POST(request: Request) {
  try {
    await authorize(request, "export", "ppc");
    const body = (await readJsonBody(request, 2_000_000)) as { keywords?: unknown; pages?: unknown; exportItems?: CrawledAsin[] };
    if (Array.isArray(body.exportItems)) return xlsxResponse(body.exportItems);
    const keywords = [...new Set((Array.isArray(body.keywords) ? body.keywords : [])
      .map((k) => String(k ?? "").trim().replace(/\s+/g, " ").toLowerCase())
      .filter((k) => k.length >= 2 && k.length <= 120))];
    if (keywords.length === 0) throw new ApiError("Nhập ít nhất 1 keyword.", 400);
    if (keywords.length > 10) throw new ApiError("Tối đa 10 keyword mỗi lần.", 400);
    const pages = Math.min(3, Math.max(1, Math.round(Number(body.pages) || 3)));
    if (activeFlCrawlJob()) throw new ApiError("Đang có người crawl ASIN, đợi 1 phút rồi thử lại.", 409);

    const job = createFlCrawlJob(keywords, pages);
    if (CRAWL_LOCALLY) runLocally(job);
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        const send = (obj: unknown) => controller.enqueue(encoder.encode(JSON.stringify(obj) + "\n"));
        send({ progress: CRAWL_LOCALLY ? "Đang crawl…" : "Đang gửi việc cho mini PC…" });
        let last = "";
        while (job.status === "queued" || job.status === "running") {
          const age = Date.now() - job.createdAt;
          if (job.status === "queued" && age > CLAIM_TIMEOUT_MS) {
            job.status = "error";
            job.error = "Mini PC không nhận việc (máy tắt hoặc tiến trình crawl chưa chạy).";
          } else if (age > JOB_TIMEOUT_MS) {
            job.status = job.byAsin.size ? "done" : "error";
            job.error = "Quá 3 phút chưa xong.";
          } else {
            if (job.progress !== last) send({ progress: (last = job.progress) });
            await sleep(700);
          }
        }
        const items = flCrawlItems(job);
        if (items.length === 0) send({ error: job.error || "Không đọc được ASIN nào." });
        else send({ items, warning: job.error || undefined });
        controller.close();
      },
    });
    return new Response(stream, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" } });
  } catch (error) {
    return routeErrorResponse(error, "Không crawl được ASIN.", 500);
  }
}

/** File giống file crawl cũ: sheet "Search Results" + sheet "ASIN CRAWL" (cột Data-ASIN, đọc được khi upload lại). */
async function xlsxResponse(items: CrawledAsin[]) {
  const wb = new ExcelJS.Workbook();
  const search = wb.addWorksheet("Search Results");
  search.addRow(["Data-ASIN", "Image Link", "Price", "Title", "Ads"]);
  for (const it of items) search.addRow([it.asin, it.image, it.price, it.title, it.sponsored ? "Sponsored" : "Organic"]);
  const crawl = wb.addWorksheet("ASIN CRAWL");
  crawl.addRow(["Data-ASIN"]);
  for (const it of items) crawl.addRow([it.asin]);
  const buf = await wb.xlsx.writeBuffer();
  return new Response(buf, { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": 'attachment; filename="Follow_ASIN.xlsx"' } });
}
