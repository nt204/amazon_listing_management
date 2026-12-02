-- 182_niche_research.sql
-- Nghiên cứu ngách (menu "Nghiên cứu ngách"): mỗi lượt crawl một từ khoá gốc (vd "christmas ornament 2026")
-- → toàn bộ ASIN trong các trang search Amazon + số liệu SellerSprite + AI phân loại ngách/phôi/POD + keyword rank.
-- Lưu nguyên kết quả từng lượt để hết mùa còn xem lại (keyword/sales có thể mất ở năm sau).

CREATE TABLE IF NOT EXISTS niche_research_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id TEXT NOT NULL,
  seed_keyword TEXT NOT NULL,
  options JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- queued | running | completed | failed
  status TEXT NOT NULL DEFAULT 'queued',
  progress TEXT NOT NULL DEFAULT '',
  log JSONB NOT NULL DEFAULT '[]'::jsonb,
  asin_count INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_niche_research_runs_team_created
  ON niche_research_runs (team_id, created_at DESC);

CREATE TABLE IF NOT EXISTS niche_research_items (
  run_id UUID NOT NULL REFERENCES niche_research_runs(id) ON DELETE CASCADE,
  asin TEXT NOT NULL,
  -- Cột tách riêng để lọc/sắp xếp bằng SQL; bản đầy đủ (search hit, số liệu, phân loại, keyword) nằm trong data.
  niche TEXT,
  business_model TEXT,
  monthly_sales INTEGER,
  data JSONB NOT NULL,
  PRIMARY KEY (run_id, asin)
);

CREATE INDEX IF NOT EXISTS idx_niche_research_items_asin ON niche_research_items (asin);
