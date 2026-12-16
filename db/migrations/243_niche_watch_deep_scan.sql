-- 243_niche_watch_deep_scan.sql
-- Quét sâu cho ngách + phôi đang bán (16/12/2026): keyword bật cờ này quét 10 trang "liên quan" + 2 trang "mới nhất"
-- (thường 5 + 1) để thấy cả đối thủ cùng tầm, mẫu mới lên và khoảng trống ở các trang sau.
ALTER TABLE niche_watch_items ADD COLUMN IF NOT EXISTS deep_scan BOOLEAN NOT NULL DEFAULT FALSE;
