-- 213_sellersprite_asin_cache.sql
-- Bộ nhớ SellerSprite theo ASIN (lib/niche-research/sellersprite-cache.ts): nguyên văn bản ghi competitor-lookup của
-- mọi ASIN đã tra (kể cả ASIN bị bộ lọc loại / thiếu số bán) + keyword ngược. Còn mới (số liệu 3 ngày, keyword 7 ngày)
-- thì máy quét lấy từ đây, không gọi SellerSprite — giảm lượt gọi để bớt bị chặn.
CREATE TABLE IF NOT EXISTS sellersprite_asin_cache (
  asin TEXT NOT NULL,
  -- metrics | keywords
  kind TEXT NOT NULL,
  -- metrics: bản ghi nguyên văn (null = SellerSprite không có bản ghi); keywords: danh sách keyword ngược
  data JSONB,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (asin, kind)
);
