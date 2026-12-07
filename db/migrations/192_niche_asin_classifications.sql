-- 192_niche_asin_classifications.sql
-- Nhớ kết quả AI phân loại (ngách, phôi, POD, design) theo ASIN để lần quét sau không gửi AI đọc lại.
-- Mỗi lượt quét vẫn lấy sales/BSR/giá mới; chỉ phần phân loại được dùng lại khi tiêu đề không đổi và kết quả
-- chưa quá 90 ngày (xem lib/niche-research/classification-cache.ts). Khoá theo phôi đang nghiên cứu ('' = ornament).
CREATE TABLE IF NOT EXISTS niche_asin_classifications (
  asin TEXT NOT NULL,
  product_type TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  classification JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (asin, product_type)
);

-- Nạp sẵn từ các ASIN đã giữ lại ở các lượt quét trước (bản mới nhất mỗi ASIN). Chỉ lấy dòng đã rõ POD + design
-- + chất liệu, giống điều kiện lưu mới.
INSERT INTO niche_asin_classifications (asin, product_type, title, classification, updated_at)
SELECT DISTINCT ON (i.asin, product_type)
  i.asin,
  COALESCE(LOWER(TRIM(r.options->>'productType')), '') AS product_type,
  COALESCE(NULLIF(i.data->'metrics'->>'title', ''), i.data->'hit'->>'title', '') AS title,
  i.data->'classification',
  COALESCE(r.finished_at, r.created_at)
FROM niche_research_items i
JOIN niche_research_runs r ON r.id = i.run_id
WHERE r.status = 'completed'
  AND jsonb_typeof(i.data->'classification') = 'object'
  AND i.data->'classification'->>'production' IN ('pod', 'manufactured')
  AND i.data->'classification'->>'designType' IN ('quote', 'text', 'art', 'none')
  AND i.data->'classification'->>'material' IS DISTINCT FROM 'unknown'
  AND COALESCE(r.finished_at, r.created_at) > NOW() - INTERVAL '90 days'
ORDER BY i.asin, product_type, COALESCE(r.finished_at, r.created_at) DESC
ON CONFLICT (asin, product_type) DO NOTHING;
