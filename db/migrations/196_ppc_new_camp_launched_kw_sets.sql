-- Lên camp SKU mới: bộ keyword + bid của những lượt đã lên camp (tạo file / upload Amazon), để chọn lại lên tiếp.
-- Mỗi tổ hợp (team, nhóm SKU, nội dung keyword) một dòng; lên lại cùng bộ thì chỉ cập nhật thời gian / số lần.
CREATE TABLE IF NOT EXISTS ppc_new_camp_launched_kw_sets (
  id BIGSERIAL PRIMARY KEY,
  team_id TEXT NOT NULL,
  skus TEXT[] NOT NULL,
  skus_key TEXT NOT NULL,
  signature TEXT NOT NULL,
  kw_parts JSONB NOT NULL,
  kw_plus BOOLEAN NOT NULL DEFAULT FALSE,
  source_name TEXT NOT NULL DEFAULT '',
  niche TEXT NOT NULL DEFAULT '',
  product_type TEXT NOT NULL DEFAULT '',
  pic TEXT NOT NULL DEFAULT '',
  campaigns JSONB NOT NULL DEFAULT '[]'::jsonb,
  output TEXT NOT NULL DEFAULT 'download',
  stores TEXT[] NOT NULL DEFAULT '{}',
  launch_count INTEGER NOT NULL DEFAULT 1,
  created_by TEXT,
  created_by_name TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (team_id, skus_key, signature)
);

CREATE INDEX IF NOT EXISTS idx_ppc_new_camp_launched_kw_sets_team_updated
  ON ppc_new_camp_launched_kw_sets (team_id, updated_at DESC);
