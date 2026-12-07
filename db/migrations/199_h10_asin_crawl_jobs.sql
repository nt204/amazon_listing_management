-- Nút "Crawl H10" theo 1 ASIN: người dùng bấm ở màn có cột SV / Org / SP → xếp hàng, worker trong app chạy lần lượt
-- (dùng chung 1 phiên Helium 10) → ghi keyword_search_volumes + ppc_asin_keyword_rankings → báo người bấm ở góc phải.
-- Nhiều người bấm cùng ASIN: mỗi người 1 dòng; worker quét ASIN đó 1 lần rồi xong mọi dòng đang chờ của ASIN.
CREATE TABLE IF NOT EXISTS h10_asin_crawl_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  marketplace TEXT NOT NULL DEFAULT 'US',
  asin TEXT NOT NULL,
  -- queued | running | done | failed
  status TEXT NOT NULL DEFAULT 'queued',
  keyword_count INTEGER,
  -- true = đọc lại lượt Cerebro gần đây (không tốn lượt H10)
  reused BOOLEAN,
  error_message TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  heartbeat_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  -- lúc đã hiện thông báo xong cho người bấm (không hiện lại)
  notified_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS h10_asin_crawl_jobs_actor_idx ON h10_asin_crawl_jobs (team_id, actor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS h10_asin_crawl_jobs_active_idx ON h10_asin_crawl_jobs (status, created_at)
  WHERE status IN ('queued', 'running');
