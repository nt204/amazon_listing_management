-- 278_keyword_iq_score.sql
-- Điểm IQ của Helium 10 (Magnet, Cerebro) cho từng từ khoá. Trước đây lượt tra có trả về nhưng không lưu.
ALTER TABLE keyword_search_volumes ADD COLUMN IF NOT EXISTS iq_score INTEGER;
