-- 284_ppc_sku_ai_turns.sql
-- Số đo từng câu hỏi AI SKU (thời gian, token, lượt nghẽn, bài học bị vi phạm), kể cả câu bị lỗi.
-- Tách khỏi bảng tin nhắn để người dùng xóa hội thoại thì số đo vẫn còn. Không lưu nội dung câu hỏi.
CREATE TABLE IF NOT EXISTS ppc_sku_ai_turns (
  id BIGSERIAL PRIMARY KEY,
  team_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  store_id UUID NOT NULL REFERENCES ppc_stores(id) ON DELETE CASCADE,
  sku TEXT NOT NULL,
  ok BOOLEAN NOT NULL,
  error TEXT,
  model TEXT,
  total_ms INTEGER NOT NULL,
  snapshot_ms INTEGER,
  calls INTEGER NOT NULL DEFAULT 0,
  retries INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  cached_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  tools TEXT[] NOT NULL DEFAULT '{}',
  lessons TEXT[] NOT NULL DEFAULT '{}',
  warned BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS ppc_sku_ai_turns_created_idx ON ppc_sku_ai_turns(created_at DESC);
