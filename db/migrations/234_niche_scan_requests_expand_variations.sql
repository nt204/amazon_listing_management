-- 234_niche_scan_requests_expand_variations.sql
-- Tuỳ chọn "Lấy cả biến thể con" khi người dùng gửi Yêu cầu quét: máy quét mở /dp/<ASIN> của nhóm nhiều biến thể để bóc thêm child ASIN.
ALTER TABLE niche_scan_requests
  ADD COLUMN IF NOT EXISTS expand_variations BOOLEAN NOT NULL DEFAULT FALSE;
