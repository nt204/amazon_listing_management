// Hàng chờ crawl ASIN cho FL Asin: server (IP datacenter bị Amazon chặn) giao việc cho mini PC qua
// /api/niche-research/worker (fl-claim / fl-page / fl-done). Giữ trong bộ nhớ tiến trình web (pm2 1 bản).
import type { SearchHit } from "@/lib/niche-research/types";

export interface CrawledAsin {
  asin: string;
  title: string;
  image: string;
  price: string;
  sponsored: boolean;
  keywords: string[];
  bestPosition: number;
}

export interface FlCrawlJob {
  id: string;
  keywords: string[];
  pages: number;
  status: "queued" | "running" | "done" | "error";
  createdAt: number;
  claimedAt?: number;
  progress: string;
  error: string;
  byAsin: Map<string, CrawledAsin>;
}

type Waiter = (job: FlCrawlJob | null) => void;
type QueueState = { jobs: Map<string, FlCrawlJob>; waiters: Waiter[] };
const g = globalThis as { __flCrawl?: QueueState };
const state: QueueState = (g.__flCrawl ??= { jobs: new Map(), waiters: [] });

export function activeFlCrawlJob(): FlCrawlJob | undefined {
  return [...state.jobs.values()].find((j) => j.status === "queued" || j.status === "running");
}

export function createFlCrawlJob(keywords: string[], pages: number): FlCrawlJob {
  for (const [id, j] of state.jobs) if (Date.now() - j.createdAt > 3600_000) state.jobs.delete(id);
  const job: FlCrawlJob = { id: crypto.randomUUID(), keywords, pages, status: "queued", createdAt: Date.now(), progress: "", error: "", byAsin: new Map() };
  state.jobs.set(job.id, job);
  const waiter = state.waiters.shift();
  if (waiter) claim(job, waiter);
  return job;
}

function claim(job: FlCrawlJob, deliver: Waiter) {
  job.status = "running";
  job.claimedAt = Date.now();
  job.progress = "Mini PC đã nhận việc";
  deliver(job);
}

/** Mini PC hỏi việc: có thì trả ngay, không thì chờ tối đa waitMs. */
export function claimFlCrawlJob(waitMs: number): Promise<FlCrawlJob | null> {
  const queued = [...state.jobs.values()].find((j) => j.status === "queued");
  if (queued) {
    return new Promise((resolve) => claim(queued, resolve));
  }
  return new Promise((resolve) => {
    const waiter: Waiter = (job) => { clearTimeout(timer); resolve(job); };
    const timer = setTimeout(() => {
      state.waiters = state.waiters.filter((w) => w !== waiter);
      resolve(null);
    }, waitMs);
    state.waiters.push(waiter);
  });
}

export function getFlCrawlJob(id: string) {
  return state.jobs.get(id);
}

export function addFlCrawlHits(job: FlCrawlJob, query: string, hits: SearchHit[]) {
  for (const h of hits) {
    const pos = (h.page - 1) * 60 + h.position;
    const cur = job.byAsin.get(h.asin);
    if (!cur) {
      job.byAsin.set(h.asin, { asin: h.asin, title: h.title, image: h.image, price: h.priceText, sponsored: h.sponsored, keywords: [query], bestPosition: pos });
      continue;
    }
    if (!cur.keywords.includes(query)) cur.keywords.push(query);
    if (!h.sponsored) cur.sponsored = false;
    cur.bestPosition = Math.min(cur.bestPosition, pos);
    cur.title ||= h.title;
    cur.image ||= h.image;
    cur.price ||= h.priceText;
  }
  job.progress = `"${query}": ${job.byAsin.size} ASIN`;
}

export function flCrawlItems(job: FlCrawlJob): CrawledAsin[] {
  return [...job.byAsin.values()].sort((a, b) => b.keywords.length - a.keywords.length || a.bestPosition - b.bestPosition);
}
