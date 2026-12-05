// Crawl search Amazon theo 1–10 keyword để chọn ASIN cho camp FL Asin. Trả NDJSON: {progress} … rồi {items} hoặc {error}.
import ExcelJS from "exceljs";
import { ApiError, authorize, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { fetchAmazonSearchFast } from "@/lib/niche-research/amazon-search";

export const runtime = "nodejs";
export const maxDuration = 900;

interface CrawledAsin {
  asin: string;
  title: string;
  image: string;
  price: string;
  sponsored: boolean;
  keywords: string[];
  bestPosition: number;
}

let busy = false;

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
    if (busy) throw new ApiError("Đang có người crawl ASIN, đợi 1–2 phút rồi thử lại.", 409);
    busy = true;

    const byAsin = new Map<string, CrawledAsin>();
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        const send = (obj: unknown) => controller.enqueue(encoder.encode(JSON.stringify(obj) + "\n"));
        let error = "";
        try {
          await fetchAmazonSearchFast(keywords, {
            pages,
            onProgress: (m) => send({ progress: m }),
            onPage: (query, hits) => {
              for (const h of hits) {
                const pos = (h.page - 1) * 60 + h.position;
                const cur = byAsin.get(h.asin);
                if (!cur) {
                  byAsin.set(h.asin, { asin: h.asin, title: h.title, image: h.image, price: h.priceText, sponsored: h.sponsored, keywords: [query], bestPosition: pos });
                  continue;
                }
                if (!cur.keywords.includes(query)) cur.keywords.push(query);
                if (!h.sponsored) cur.sponsored = false;
                cur.bestPosition = Math.min(cur.bestPosition, pos);
                if (!cur.title) cur.title = h.title;
                if (!cur.image) cur.image = h.image;
                if (!cur.price) cur.price = h.priceText;
              }
              send({ progress: `"${query}": ${byAsin.size} ASIN` });
            },
          });
        } catch (e) {
          error = e instanceof Error ? e.message : String(e);
        } finally {
          busy = false;
        }
        const items = [...byAsin.values()].sort((a, b) => b.keywords.length - a.keywords.length || a.bestPosition - b.bestPosition);
        if (items.length === 0) send({ error: error || "Không đọc được ASIN nào." });
        else send({ items, warning: error || undefined });
        controller.close();
      },
    });
    return new Response(stream, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" } });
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
