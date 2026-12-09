-- 08–09/12/2026 SellerSprite chặn máy quét ("ERR_ROBOT_CHECK too many requests") ngay lô đầu: lượt vẫn được lưu nhưng
-- không có số liệu SellerSprite (chỉ ASIN có nhãn "bought" của Amazon, không có keyword rank) — ~475 ngách. Từ bản này
-- lượt bị chặn báo lỗi thay vì lưu (lib/niche-research/pipeline.ts). Đưa các ngách có lượt xong gần nhất bị chặn về hàng
-- đợi (last_run_at = NULL = "đưa lại hàng đợi", lượt cũ vẫn giữ để xem tới khi có lượt mới).
-- Chỉ đọc log của lượt xong gần nhất mỗi ngách (~3 nghìn lượt), bảng nhỏ.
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
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements_text(latest.log) AS line
    WHERE line LIKE '%SellerSprite lỗi ở lô%' AND (line LIKE '%ERR_ROBOT_CHECK%' OR line ILIKE '%too many%')
  );
