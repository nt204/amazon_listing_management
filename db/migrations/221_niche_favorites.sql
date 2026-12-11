-- 221_niche_favorites.sql
-- ASIN yêu thích của từng tài khoản (hiện ở mục "Yêu thích" bên dưới "Ngách của tôi"; bấm tim ở chi tiết ASIN để lưu).
DROP TABLE IF EXISTS niche_favorites;
CREATE TABLE IF NOT EXISTS asin_favorites (
  team_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  asin TEXT NOT NULL,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (team_id, actor_id, asin)
);

CREATE INDEX IF NOT EXISTS idx_asin_favorites_actor ON asin_favorites (team_id, actor_id, created_at DESC);
