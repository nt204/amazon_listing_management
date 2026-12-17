-- 244_niche_watch_merged_into.sql
-- Keyword trùng nghĩa đã gộp vào keyword khác (vd mommy ornament → mom ornament, 16/12/2026): ghi keyword đích. Tổng quan
-- ẩn dòng đã gộp mà còn tắt (trước chỉ tắt nên dòng cũ vẫn hiện riêng cạnh dòng đích). Bật lại thì hiện lại.
ALTER TABLE niche_watch_items ADD COLUMN IF NOT EXISTS merged_into TEXT;

-- Điền từ bảng ghi lần gộp 16/12 (chỉ có trên production)
DO $$
BEGIN
  IF to_regclass('niche_watch_merge_20261216') IS NOT NULL THEN
    UPDATE niche_watch_items w SET merged_into = m.merged_into
    FROM niche_watch_merge_20261216 m
    WHERE m.id = w.id AND m.action = 'deactivate' AND m.merged_into IS NOT NULL AND w.merged_into IS NULL;
  END IF;
END $$;
