-- 186_niche_asin_note_images.sql
-- Ảnh chụp đính kèm note ASIN (Nghiên cứu ngách): minh chứng "bán tốt" (trang Amazon, số bought/tháng…) cho bạn R&D.
-- Ảnh nằm trên R2 (object_key) khi OBJECT_STORAGE_DRIVER=r2, còn không thì lưu bytes trong bảng.
CREATE TABLE IF NOT EXISTS niche_asin_note_images (
  id UUID PRIMARY KEY,
  team_id TEXT NOT NULL,
  asin TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  sha256 TEXT NOT NULL,
  object_key TEXT,
  bytes BYTEA,
  created_by TEXT NOT NULL DEFAULT '',
  created_by_name TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS niche_asin_note_images_team_asin_idx ON niche_asin_note_images (team_id, asin, created_at);
