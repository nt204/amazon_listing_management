-- 189_niche_rescan_deeper_pages.sql
-- Quét tự động đổi từ 2 trang lên 5 trang "liên quan" + 1 trang "mới nhất" → các ngách đã quét ít trang hơn
-- được quét lại một lần cho kho đồng đều.
UPDATE niche_watch_items w
SET last_run_at = NULL, last_status = NULL
FROM niche_research_runs r
WHERE r.id = w.last_run_id
  AND w.last_run_at IS NOT NULL
  AND COALESCE((r.options ->> 'maxPages')::int, 0) < 5;
