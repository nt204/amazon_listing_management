// Chạy trên mini PC (cạnh máy quét ngách, dùng chung .env): hỏi server việc crawl ASIN cho FL Asin → crawl search
// Amazon → gửi từng trang về. Server production bị Amazon chặn IP nên không tự crawl được.
// Cài: bash scripts/install-fl-asin-crawler.sh (cron 2 phút/lần khởi động lại nếu đã dừng; flock giữ 1 bản).
import { hostname } from "node:os";
import { fetchAmazonSearchFast } from "../lib/niche-research/amazon-search";

const URL_ = `${(process.env.NICHE_SCANNER_URL ?? "").replace(/\/$/, "")}/api/niche-research/worker`;
const log = (m: string) => console.log(`[${new Date().toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}] ${m}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${process.env.NICHE_SCANNER_TOKEN ?? ""}`,
    "X-Scanner-Host": `${hostname()}/fl-asin`,
  };
  if (process.env.CF_ACCESS_CLIENT_ID) headers["CF-Access-Client-Id"] = process.env.CF_ACCESS_CLIENT_ID;
  if (process.env.CF_ACCESS_CLIENT_SECRET) headers["CF-Access-Client-Secret"] = process.env.CF_ACCESS_CLIENT_SECRET;
  const res = await fetch(URL_, { method: "POST", headers, body: JSON.stringify(body), redirect: "manual", signal: AbortSignal.timeout(60_000) });
  const text = await res.text();
  if (!res.ok) throw new Error(`Server ${res.status}: ${text.slice(0, 200)}`);
  return JSON.parse(text) as T;
}

type FlJob = { id: string; keywords: string[]; pages: number };

async function main() {
  log("fl-asin-crawler chạy");
  const stopAt = Date.now() + 6 * 3600_000; // tự thoát sau 6 giờ, cron khởi động lại (nạp code mới, không rò RAM)
  let errors = 0;
  while (Date.now() < stopAt) {
    let job: FlJob | null = null;
    try {
      job = (await call<{ job: FlJob | null }>({ action: "fl-claim" })).job;
      errors = 0;
    } catch (e) {
      errors++;
      log(`Lỗi hỏi việc: ${e instanceof Error ? e.message : e}`);
      await sleep(Math.min(60_000, 5_000 * errors));
      continue;
    }
    if (!job) continue;
    const { id, keywords, pages } = job;
    log(`▶ ${keywords.length} keyword × ${pages} trang: ${keywords.join(" | ")}`);
    const started = Date.now();
    let error = "";
    const sends: Promise<unknown>[] = [];
    try {
      await fetchAmazonSearchFast(keywords, {
        pages,
        concurrency: 2, // chung IP với máy quét ngách → nhẹ tay để Amazon không chặn
        onPage: (query, hits) => { sends.push(call({ action: "fl-page", runId: id, query, items: hits }).catch(() => {})); },
      });
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    await Promise.all(sends);
    await call({ action: "fl-done", runId: id, error }).catch(() => {});
    log(`  xong sau ${Math.round((Date.now() - started) / 1000)}s${error ? ` — lỗi: ${error}` : ""}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
