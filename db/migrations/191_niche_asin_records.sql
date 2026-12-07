-- 191_niche_asin_records.sql
-- Lịch sử bản ghi của từng ASIN trong Nghiên cứu ngách: mỗi lần bấm "crawl lại" một ASIN (SellerSprite số liệu
-- + keyword) lưu một bản 'refresh'. Trước lần crawl lại đầu tiên của ASIN trong một lượt, bản gốc lúc quét được
-- chép sang đây ('scan') vì dòng niche_research_items sẽ bị ghi đè bằng số mới nhất.
-- Bản quét của các lượt chưa crawl lại vẫn đọc thẳng từ niche_research_items (không chép trùng).
CREATE TABLE IF NOT EXISTS niche_asin_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id TEXT NOT NULL,
  asin TEXT NOT NULL,
  run_id UUID REFERENCES niche_research_runs(id) ON DELETE SET NULL,
  -- scan = bản gốc lúc quét ngách · refresh = bản crawl lại riêng ASIN
  kind TEXT NOT NULL CHECK (kind IN ('scan', 'refresh')),
  captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by TEXT NOT NULL DEFAULT '',
  data JSONB NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_niche_asin_records_team_asin
  ON niche_asin_records (team_id, asin, captured_at DESC);

-- Mỗi (lượt, ASIN) chỉ chép bản gốc một lần
CREATE UNIQUE INDEX IF NOT EXISTS idx_niche_asin_records_scan_once
  ON niche_asin_records (run_id, asin) WHERE kind = 'scan';
