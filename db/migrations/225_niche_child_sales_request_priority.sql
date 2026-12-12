-- 225_niche_child_sales_request_priority.sql
-- Đánh dấu ASIN đến từ Yêu cầu quét (niche_scan_requests) để tài khoản H10 Xray riêng chỉ tra những ASIN đạt chuẩn của Yêu cầu quét.
ALTER TABLE niche_asin_child_sales
  ADD COLUMN IF NOT EXISTS request_seen_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_niche_asin_child_sales_request_queue
  ON niche_asin_child_sales (request_seen_at DESC NULLS LAST, last_seen_at DESC, tier, group_sales DESC)
  WHERE status = 'queued';

-- Gắn mốc request_seen_at cho các ASIN đang chờ mà từng xuất hiện trong Yêu cầu quét đã chạy xong.
WITH req_asins AS (
  SELECT i.asin, MAX(COALESCE(r.finished_at, r.created_at)) AS seen_at
  FROM niche_scan_requests r
  JOIN niche_research_items i ON i.run_id = r.run_id
  WHERE r.run_id IS NOT NULL AND r.status = 'done'
  GROUP BY i.asin
)
UPDATE niche_asin_child_sales c
SET request_seen_at = req_asins.seen_at
FROM req_asins
WHERE c.asin = req_asins.asin
  AND c.status = 'queued'
  AND c.request_seen_at IS NULL;
