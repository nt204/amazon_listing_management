-- 215_niche_child_sales_recent_listing.sql
-- 10/12/2026: hàng chờ Xray (niche_asin_child_sales) chỉ giữ ASIN listing ≤ 1 năm và số cả nhóm / số biến thể ≥ 5/tháng
-- (lib/niche-research/child-sales.ts xrayQueueTier) — ~20k ASIN chờ, 1 tài khoản H10 có 5,000 lượt/kỳ.
-- Tính lại từ lượt xong mới nhất của mỗi ngách (bỏ dòng lạc đề), cùng cách phân loại số như sales-basis.ts:
--  - ASIN đang chờ mà không còn đủ điều kiện → 'skipped' (không xoá; quét lại mà đủ điều kiện thì tự xếp lại hàng).
--  - ASIN đủ điều kiện mà chưa có trong hàng (cả nhóm < 100 nhưng TB mỗi biến thể ≥ 5, trước chỉ nhận ≥ 100) → thêm vào.
-- Tuổi listing = availableDays lúc quét + số ngày từ lúc quét. Bảng items ~110k dòng, chạy vài giây.
WITH latest AS (
  SELECT DISTINCT ON (watch_item_id) id, finished_at
  FROM niche_research_runs
  WHERE status = 'completed' AND watch_item_id IS NOT NULL
  ORDER BY watch_item_id, finished_at DESC NULLS LAST
),
rows AS (
  SELECT i.asin,
         (i.data->'metrics'->>'monthlySales')::numeric AS ms,
         i.data->'metrics'->>'salesSource' AS src,
         i.data->'metrics'->>'salesLevel' AS lvl,
         (i.data->'metrics'->>'variations')::numeric AS vars,
         (i.data->'metrics'->>'availableDays')::numeric + EXTRACT(DAY FROM NOW() - l.finished_at) AS age
  FROM niche_research_items i
  JOIN latest l ON l.id = i.run_id
  WHERE COALESCE((i.data->>'offTopic')::boolean, FALSE) = FALSE
),
basis AS (
  SELECT asin, ms, age, ms / GREATEST(COALESCE(vars, 1), 1) AS per_var,
    CASE
      WHEN ms IS NULL THEN 'none'
      WHEN src = 'asin_child' THEN 'asin'
      WHEN src = 'amazon_badge' THEN 'floor'
      WHEN src = 'helium10' AND lvl = 'asin' THEN 'asin'
      WHEN src = 'helium10' THEN 'group'
      WHEN COALESCE(vars, 1) <= 1 THEN 'asin'
      ELSE 'group'
    END AS basis
  FROM rows
),
eligible AS (
  SELECT asin, MIN(CASE WHEN basis = 'floor' THEN 2 ELSE 1 END) AS tier, ROUND(MAX(ms))::int AS group_sales
  FROM basis
  WHERE age <= 365
    AND ((basis = 'group' AND per_var >= 5) OR basis = 'floor')
    AND asin NOT IN (SELECT asin FROM basis WHERE basis = 'asin')
  GROUP BY asin
),
skip AS (
  UPDATE niche_asin_child_sales c SET status = 'skipped'
  WHERE c.status = 'queued' AND NOT EXISTS (SELECT 1 FROM eligible e WHERE e.asin = c.asin)
  RETURNING c.asin
)
INSERT INTO niche_asin_child_sales (asin, tier, group_sales)
SELECT asin, tier, group_sales FROM eligible
ON CONFLICT (asin) DO NOTHING;
