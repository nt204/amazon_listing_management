-- AI đọc trước hàng chờ H10 bù số liệu (lib/niche-research/h10-backfill.ts → prescreenQueued): 2026-12-09 60% lượt
-- tra H10 bị phí vì ASIN hoá ra không phải POD — bước AI chỉ chạy SAU khi tra H10. Giờ AI phân loại (tiêu đề, ảnh khi
-- chưa rõ) ngay trong hàng chờ: 'likely' = qua bộ lọc POD + design → H10 tra trước; 'unlikely' = không qua → xuống cuối
-- hàng (không loại hẳn: AI có thể nhầm, vẫn được tra khi hết ASIN khác). NULL = chưa đọc (đứng giữa).
ALTER TABLE niche_h10_backfill ADD COLUMN IF NOT EXISTS ai_hint TEXT;
ALTER TABLE niche_h10_backfill ADD COLUMN IF NOT EXISTS ai_hint_note TEXT;

-- Hàng chờ xếp theo nhóm AI rồi điểm: thay index cũ (chỉ theo điểm)
DROP INDEX IF EXISTS idx_niche_h10_backfill_queue;
CREATE INDEX IF NOT EXISTS idx_niche_h10_backfill_queue_v2
  ON niche_h10_backfill ((CASE ai_hint WHEN 'likely' THEN 0 WHEN 'unlikely' THEN 2 ELSE 1 END),
                         (score + LEAST(seen_count - 1, 4) * 5) DESC)
  WHERE status = 'queued';
