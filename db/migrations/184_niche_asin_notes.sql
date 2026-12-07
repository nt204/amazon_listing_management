-- 184_niche_asin_notes.sql
-- Cột "Note" của Nghiên cứu ngách: ghi chú theo ASIN cho cả team (ASIN xuất hiện ở lượt nào cũng thấy note).
CREATE TABLE IF NOT EXISTS niche_asin_notes (
  team_id TEXT NOT NULL,
  asin TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  updated_by TEXT NOT NULL DEFAULT '',
  updated_by_name TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (team_id, asin)
);
