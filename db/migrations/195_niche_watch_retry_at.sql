-- 195_niche_watch_retry_at.sql
-- Ngách lỗi vì mạng (quá giờ tải trang, SellerSprite không trả lời…) được quét lại sau ~10 phút thay vì ~20 giờ.
-- Lượt sau (thành công hay lỗi khác) xoá mốc này. Xem NETWORK_ERROR_RE trong lib/niche-research/watch.ts.
ALTER TABLE niche_watch_items ADD COLUMN IF NOT EXISTS retry_at TIMESTAMPTZ;
