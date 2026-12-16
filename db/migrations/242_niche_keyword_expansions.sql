-- Mở rộng keyword từ ngách đang bán (16/12/2026, lib/niche-research/keyword-expansion-run.ts).
-- Một dòng seeds = một keyword gốc "<ngách> <phôi>" đã tra Magnet (để lần sau không tra lại trong vòng N ngày).
-- Một dòng variants = một biến thể Magnet đã chọn và thêm vào danh sách theo dõi, gắn ngách mẹ.
CREATE TABLE IF NOT EXISTS niche_keyword_expansion_seeds (
  team_id       TEXT NOT NULL,
  seed_keyword  TEXT NOT NULL,
  niche         TEXT NOT NULL,
  product_type  TEXT NOT NULL,
  stores        TEXT[] NOT NULL DEFAULT '{}',
  magnet_count  INTEGER NOT NULL DEFAULT 0,
  picked_count  INTEGER NOT NULL DEFAULT 0,
  error         TEXT,
  expanded_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (team_id, seed_keyword)
);

CREATE TABLE IF NOT EXISTS niche_keyword_expansion_variants (
  team_id        TEXT NOT NULL,
  seed_keyword   TEXT NOT NULL,
  keyword        TEXT NOT NULL,
  niche          TEXT NOT NULL,
  search_volume  INTEGER,
  watch_item_id  UUID,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (team_id, keyword)
);

CREATE INDEX IF NOT EXISTS idx_niche_keyword_expansion_variants_seed
  ON niche_keyword_expansion_variants (team_id, seed_keyword);
