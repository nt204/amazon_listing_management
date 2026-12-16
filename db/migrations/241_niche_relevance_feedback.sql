-- Người dùng bấm X "Lạc đề" trên thẻ ASIN ở trang chi tiết ngách (16/12/2026).
-- Một dòng = một ASIN bị người dùng loại khỏi một keyword. Dùng để:
--   1. Ghi đè kết luận AI: các lượt quét sau của cùng keyword vẫn loại ASIN đó, không hỏi AI lại.
--   2. AI học theo: mỗi lần chấm chủ đề, các ca người dùng đã loại được đưa vào prompt làm ví dụ.
--   3. "Kho đã loại" để hoàn tác (xoá dòng = trả ASIN về ngách).
CREATE TABLE IF NOT EXISTS niche_relevance_feedback (
  team_id     TEXT NOT NULL,
  keyword     TEXT NOT NULL,
  asin        TEXT NOT NULL,
  run_id      UUID,
  title       TEXT NOT NULL DEFAULT '',
  niche       TEXT,
  image       TEXT,
  created_by  TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (team_id, keyword, asin)
);

CREATE INDEX IF NOT EXISTS idx_niche_relevance_feedback_recent
  ON niche_relevance_feedback (team_id, created_at DESC);
