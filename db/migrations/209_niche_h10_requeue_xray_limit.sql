-- 09/12/2026: Xray hết hạn mức ({"status":"limit","left":0}) bị coi là lỗi lô → ASIN bị tính lần thử / đánh "failed".
-- Không phải lỗi của ASIN: trả về hàng chờ và xoá số lần thử.
UPDATE niche_h10_backfill SET status = 'queued', attempts = 0, note = NULL
WHERE status = 'failed' AND note LIKE '%"status" : "limit"%';

UPDATE niche_h10_backfill SET attempts = 0, note = NULL
WHERE status = 'queued' AND note LIKE '%"status" : "limit"%';
