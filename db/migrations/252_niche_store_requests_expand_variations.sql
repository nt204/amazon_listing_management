-- 252_niche_store_requests_expand_variations.sql
-- Tuỳ chọn "Lấy cả biến thể con" khi người dùng gửi quét Store: máy quét mở /dp/<ASIN> của nhóm nhiều biến thể để bóc thêm child ASIN.
ALTER TABLE niche_store_requests
  ADD COLUMN IF NOT EXISTS expand_variations BOOLEAN NOT NULL DEFAULT FALSE;

