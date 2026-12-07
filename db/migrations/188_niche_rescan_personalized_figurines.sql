-- 188_niche_rescan_personalized_figurines.sql
-- Quy tắc POD cũ coi tượng đúc sẵn có in tên khách (production = manufactured, personalized = true) là POD.
-- Đã sửa: hàng xưởng đúc không phải POD dù có in tên → cho các ngách đã lỡ giữ những ASIN này quét lại một lần.
UPDATE niche_watch_items w
SET last_run_at = NULL, last_status = NULL
WHERE w.last_run_id IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM niche_research_items i
    WHERE i.run_id = w.last_run_id
      AND i.data -> 'classification' ->> 'production' = 'manufactured'
      AND i.data -> 'classification' ->> 'personalized' = 'true'
  );
