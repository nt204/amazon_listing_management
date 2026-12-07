-- 185_niche_run_summary.sql
-- Tóm tắt thị trường của mỗi lượt nghiên cứu ngách (tính lúc lượt chạy xong) cho màn "Tổng quan thị trường":
-- mở danh sách hàng nghìn ngách không phải đọc lại toàn bộ ASIN.
ALTER TABLE niche_research_runs ADD COLUMN IF NOT EXISTS summary JSONB;
