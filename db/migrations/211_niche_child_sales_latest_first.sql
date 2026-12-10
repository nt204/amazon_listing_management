-- 211_niche_child_sales_latest_first.sql
-- Hàng chờ sales riêng ASIN (Xray): tra ASIN của lần quét mới nhất trước (lib/niche-research/child-sales.ts claimChildBatch).
DROP INDEX IF EXISTS idx_niche_asin_child_sales_queue;
CREATE INDEX IF NOT EXISTS idx_niche_asin_child_sales_queue
  ON niche_asin_child_sales (last_seen_at DESC, tier, group_sales DESC) WHERE status = 'queued';
