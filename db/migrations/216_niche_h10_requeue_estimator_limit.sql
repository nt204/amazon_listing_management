-- 216_niche_h10_requeue_estimator_limit.sql
-- 09–10/12/2026: Sales Estimator (Black Box) hết hạn mức trả HTTP 400 {"message":"Limit exceeded"} nhưng code coi là
-- "không có số liệu" → ~3.400 ASIN hàng bù bị đánh no_sales sai (lib/helium10-direct.ts nay báo "quota"). Trả các ASIN
-- này về hàng chờ để tra lại (AI đọc trước vẫn lọc; ASIN AI cho là không phải POD sẽ bị loại, không tốn lượt).
UPDATE niche_h10_backfill
SET status = 'queued', attempts = 0, note = NULL
WHERE status = 'no_sales' AND note = 'Helium 10 Sales Estimator không có số liệu';
