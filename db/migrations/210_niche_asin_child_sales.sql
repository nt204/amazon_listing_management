-- 210_niche_asin_child_sales.sql
-- Sales/tháng của RIÊNG từng ASIN (lib/niche-research/child-sales.ts). SellerSprite trả sales cấp ASIN cha (gộp mọi biến
-- thể); số riêng chỉ có từ Helium 10 Xray "child sales". Mỗi ASIN một dòng — vừa là hàng chờ tra Xray, vừa là bộ nhớ
-- để lượt quét sau dùng lại (số con còn mới ≤ 14 ngày thì không tra lại).
-- 10/12/2026 trên production: 33,888 / 49,517 ASIN đúng ngách chỉ có số cả nhóm.

CREATE TABLE IF NOT EXISTS niche_asin_child_sales (
  asin TEXT PRIMARY KEY,
  -- 1 = nhiều biến thể, số cả nhóm ≥ 100 (hoặc số H10 cũ không rõ mức); 2 = chỉ có số tối thiểu theo nhãn Amazon
  tier SMALLINT NOT NULL,
  -- Số cả nhóm / số tối thiểu lúc đưa vào hàng — tra số cao trước
  group_sales INTEGER NOT NULL DEFAULT 0,
  -- queued | running | done | no_child | failed
  status TEXT NOT NULL DEFAULT 'queued',
  attempts INTEGER NOT NULL DEFAULT 0,
  child_sales INTEGER,
  parent_sales INTEGER,
  parent_asin TEXT,
  variations INTEGER,
  -- Tăng trưởng sales 30 ngày của riêng ASIN, tính từ lịch sử số con Xray (null khi Xray không trả đủ lịch sử)
  child_growth REAL,
  child_history JSONB,
  note TEXT,
  queued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  checked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_niche_asin_child_sales_queue
  ON niche_asin_child_sales (tier, group_sales DESC) WHERE status = 'queued';
CREATE INDEX IF NOT EXISTS idx_niche_asin_child_sales_status ON niche_asin_child_sales (status, checked_at);

-- Nạp sẵn hàng chờ từ lượt quét mới nhất của mỗi keyword (ASIN đúng ngách, chưa có số riêng)
INSERT INTO niche_asin_child_sales (asin, tier, group_sales)
SELECT asin, MIN(tier), MAX(group_sales) FROM (
  SELECT i.asin,
    CASE WHEN i.data->'metrics'->>'salesSource' = 'amazon_badge' THEN 2 ELSE 1 END AS tier,
    COALESCE((i.data->'metrics'->>'monthlySales')::int, 0) AS group_sales
  FROM niche_research_items i
  WHERE i.run_id IN (
    SELECT DISTINCT ON (team_id, lower(seed_keyword)) id FROM niche_research_runs
    WHERE status = 'completed' ORDER BY team_id, lower(seed_keyword), finished_at DESC NULLS LAST
  )
    AND NOT COALESCE((i.data->>'offTopic')::boolean, false)
    AND (i.data->'metrics'->>'monthlySales') IS NOT NULL
    AND (
      -- SellerSprite, nhiều biến thể, cả nhóm ≥ 100
      (i.data->'metrics'->>'salesSource' IS NULL
        AND COALESCE((i.data->'metrics'->>'variations')::int, 1) > 1
        AND (i.data->'metrics'->>'monthlySales')::int >= 100)
      -- Số H10 cũ không rõ mức (Sales Estimator = số cả nhóm), ≥ 100
      OR (i.data->'metrics'->>'salesSource' = 'helium10'
        AND i.data->'metrics'->>'salesLevel' IS NULL
        AND (i.data->'metrics'->>'monthlySales')::int >= 100)
      -- Chỉ có số tối thiểu theo nhãn Amazon
      OR i.data->'metrics'->>'salesSource' = 'amazon_badge'
    )
) x
GROUP BY asin
ON CONFLICT (asin) DO NOTHING;
