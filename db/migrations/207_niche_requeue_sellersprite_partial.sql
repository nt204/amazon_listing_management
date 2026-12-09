-- Bổ sung cho 206: ngách có lượt xong gần nhất thiếu số SellerSprite vì lý do khác bị chặn robot — lỗi mạng ở một vài lô
-- (trước đây chỉ báo lỗi lượt khi quá nửa số lô lỗi) hoặc bị giới hạn giữa phần keyword rank. Từ bản này các trường hợp
-- đó báo lỗi lượt (lib/niche-research/sellersprite-batch.ts, pipeline.ts). Đưa về hàng đợi để quét lại cho đủ số.
-- ~11 ngách (09/12/2026). Chỉ đọc log của lượt xong gần nhất mỗi ngách, bảng nhỏ.
UPDATE niche_watch_items w
SET last_run_at = NULL, retry_at = NULL
FROM (
  SELECT DISTINCT ON (watch_item_id) watch_item_id, log
  FROM niche_research_runs
  WHERE status = 'completed' AND watch_item_id IS NOT NULL
  ORDER BY watch_item_id, finished_at DESC NULLS LAST
) latest
WHERE latest.watch_item_id = w.id
  AND w.active
  AND w.last_run_at IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements_text(latest.log) AS line
    WHERE line LIKE '%SellerSprite lỗi ở lô%' OR line LIKE '%Keyword: SellerSprite hết lượt / bị giới hạn%'
  );
