-- 193_niche_watch_priority.sql
-- "Đưa lên đầu hàng đợi" ở trang Máy quét: ngách có priority_at được máy quét lấy trước mọi ngách khác
-- (kể cả ngách chưa tới hạn). Lượt quét bắt đầu thì xoá mốc này (recordWatchRun).
ALTER TABLE niche_watch_items ADD COLUMN IF NOT EXISTS priority_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_niche_watch_items_priority
  ON niche_watch_items (priority_at) WHERE priority_at IS NOT NULL;
