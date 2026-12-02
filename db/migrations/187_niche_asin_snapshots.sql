-- 187_niche_asin_snapshots.sql
-- Ảnh chụp tự động của máy quét (Nghiên cứu ngách) — minh chứng bán tốt trực quan cho R&D:
--   card = ô kết quả tìm kiếm Amazon của ASIN (chụp lúc quét ngách, mọi ASIN POD)
--   page = phần đầu trang sản phẩm (top 25 ASIN POD bán chạy mỗi ngách, mỗi ASIN chụp 1 lần)
-- Ảnh nằm trên R2 (object_key) khi OBJECT_STORAGE_DRIVER=r2, còn không thì lưu bytes trong bảng.
CREATE TABLE IF NOT EXISTS niche_asin_snapshots (
  id UUID PRIMARY KEY,
  asin TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('card', 'page')),
  run_id UUID,
  width INTEGER,
  height INTEGER,
  byte_size INTEGER NOT NULL,
  object_key TEXT,
  bytes BYTEA,
  thumb_object_key TEXT,
  thumb_bytes BYTEA,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS niche_asin_snapshots_asin_idx ON niche_asin_snapshots (asin, kind, captured_at DESC);
CREATE INDEX IF NOT EXISTS niche_asin_snapshots_kind_time_idx ON niche_asin_snapshots (kind, captured_at);

-- ASIN không chụp được trang (trang không tồn tại / ngừng bán) → không đưa vào hàng chờ chụp nữa.
CREATE TABLE IF NOT EXISTS niche_asin_snapshot_skips (
  asin TEXT PRIMARY KEY,
  reason TEXT NOT NULL DEFAULT '',
  skipped_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Giai đoạn dựng kho dữ liệu: mỗi ngách chỉ quét một lần (lỗi thì quét lại), không lặp hằng ngày/tuần.
UPDATE niche_watch_items SET frequency = 'once' WHERE frequency <> 'once';

-- Các ngách đã quét trước khi máy quét lọc "chỉ POD có design quote/text/art, giá từ $5" (lẫn hàng hãng / hàng rẻ)
-- → cho quét lại một lần.
UPDATE niche_watch_items SET last_run_at = NULL, last_status = NULL WHERE last_run_at IS NOT NULL;
