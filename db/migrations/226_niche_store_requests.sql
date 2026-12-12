-- 226_niche_store_requests.sql (12/12/2026)
-- Hàng chờ quét theo Store Amazon (trang "Store của tôi"): người dùng yêu cầu mới crawl.
-- status: open (chờ / đang quét / chờ SellerSprite) | done | failed (lỗi 3 lần) | cancelled.
CREATE TABLE IF NOT EXISTS niche_store_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id TEXT NOT NULL,
  seller_id TEXT NOT NULL,
  store_name TEXT,
  store_url TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'quick',
  requested_by TEXT NOT NULL DEFAULT '',
  requested_by_name TEXT NOT NULL DEFAULT '',
  batch_id UUID NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  attempts INTEGER NOT NULL DEFAULT 0,
  run_id UUID,
  asin_count INTEGER,
  error TEXT,
  queue_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  pinned_at TIMESTAMPTZ,
  seen_at TIMESTAMPTZ,
  notified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  finished_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_niche_store_requests_open
  ON niche_store_requests (team_id, seller_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS idx_niche_store_requests_team
  ON niche_store_requests (team_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_niche_store_requests_queue
  ON niche_store_requests (team_id, status, pinned_at DESC NULLS LAST, queue_at ASC);
