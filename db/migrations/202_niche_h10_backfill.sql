-- 202_niche_h10_backfill.sql
-- Hàng chờ Helium 10 bù số liệu bán (lib/niche-research/h10-backfill.ts): ASIN máy quét thấy trên search nhưng
-- SellerSprite không có số liệu bán và không có nhãn "bought" — chỉ những con có dấu hiệu bán được (thứ hạng tự
-- nhiên cao, có đánh giá, ở trang "mới nhất"…; lib/niche-research/h10-backfill-score.ts). Server tra H10 chậm ban
-- đêm theo điểm từ cao xuống; có số liệu đạt ngưỡng thì AI phân loại như lúc quét rồi thêm vào lượt mới nhất của keyword.
-- Mỗi ASIN một dòng: thấy ở nhiều keyword thì giữ keyword điểm cao nhất, seen_count cộng dồn (thêm điểm ưu tiên).

CREATE TABLE IF NOT EXISTS niche_h10_backfill (
  asin TEXT PRIMARY KEY,
  team_id TEXT NOT NULL,
  keyword TEXT NOT NULL,
  product_type TEXT,
  score REAL NOT NULL,
  seen_count INTEGER NOT NULL DEFAULT 1,
  -- SearchHit + seenAt của lần thấy (để dựng lại dòng kết quả)
  hit JSONB NOT NULL,
  -- queued | running | no_sales | excluded | promoted | failed
  status TEXT NOT NULL DEFAULT 'queued',
  h10_sales INTEGER,
  h10_bsr INTEGER,
  h10_data JSONB,
  -- Lý do không thêm được (doanh thu thấp, không phải POD, lạc đề, không còn lượt nào của keyword…)
  note TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  promoted_run_id UUID,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  checked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_niche_h10_backfill_queue
  ON niche_h10_backfill ((score + LEAST(seen_count - 1, 4) * 5) DESC)
  WHERE status = 'queued';
CREATE INDEX IF NOT EXISTS idx_niche_h10_backfill_status ON niche_h10_backfill (status, checked_at);
