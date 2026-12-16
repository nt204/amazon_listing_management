-- Nghiên cứu ngách: 2 index nhỏ cho truy vấn tổng quan, đọc thẳng từ index (không mở cột data JSON ~2 KB/dòng).
-- Đo production 16/12/2026 (pg_stat_statements từ 15/11):
--   listPodAsinIds (/overview/pod-asins, tab Khám phá ngách): TB 2,0 s, max 13,8 s, ~180 MB đọc đĩa/lần
--   đếm ASIN POD trong getScanStatus (tab Quản lý quét, tự tải lại 30 s/lần): TB 1,0 s, max 28 s
-- Local (224k dòng): 716 ms → 50 ms và 273 ms → 89 ms. Điều kiện WHERE của index phải giữ ĐÚNG như trong truy vấn
-- (lib/niche-research/watch-store.ts) thì Postgres mới dùng được.
CREATE INDEX IF NOT EXISTS idx_niche_items_pod_ontopic
  ON niche_research_items (run_id) INCLUDE (asin)
  WHERE business_model LIKE 'POD%' AND COALESCE(data->>'offTopic', 'false') <> 'true';

CREATE INDEX IF NOT EXISTS idx_niche_items_pod_asin
  ON niche_research_items (asin, run_id)
  WHERE business_model LIKE 'POD%';
