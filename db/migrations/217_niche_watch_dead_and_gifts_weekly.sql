-- 217_niche_watch_dead_and_gifts_weekly.sql (10/12/2026)
-- 1) Ngách gifts (1.315, nạp 07/12 với tần suất "một lần") quét lại hằng tuần như ornament.
-- 2) Ngách "chết": empty_streak = số lượt xong liền nhau gần nhất có 0 ASIN đúng chủ đề. ≥ 2 thì quét lại sau 30 ngày
--    thay vì hằng tuần (lib/niche-research/watch.ts DEAD_NICHE_*). Khởi tạo từ các lượt xong đã có (bảng runs nhỏ).
ALTER TABLE niche_watch_items ADD COLUMN IF NOT EXISTS empty_streak INTEGER NOT NULL DEFAULT 0;

UPDATE niche_watch_items SET frequency = 'weekly' WHERE product_type = 'gifts' AND frequency = 'once';

WITH runs AS (
  SELECT watch_item_id, asin_count,
         row_number() OVER (PARTITION BY watch_item_id ORDER BY finished_at DESC NULLS LAST) AS rn
  FROM niche_research_runs
  WHERE status = 'completed' AND watch_item_id IS NOT NULL
),
streak AS (
  -- Đếm lượt 0 ASIN liên tiếp từ lượt mới nhất: dừng ở lượt đầu tiên có ASIN
  SELECT watch_item_id,
         COALESCE(MIN(rn) FILTER (WHERE asin_count > 0), MAX(rn) + 1) - 1 AS n
  FROM runs GROUP BY watch_item_id
)
UPDATE niche_watch_items w SET empty_streak = s.n
FROM streak s WHERE s.watch_item_id = w.id AND s.n > 0;
