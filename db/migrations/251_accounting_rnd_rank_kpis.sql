-- 251_accounting_rnd_rank_kpis.sql
-- Mức KPI mục tiêu theo từng Rank R&D (Intern / Fresher / Junior / Senior),
-- cấu hình từ header cột Rank ở bảng R&D / PIC IDEA (tab KQKD).

CREATE TABLE IF NOT EXISTS accounting_rnd_rank_kpis (
  rank TEXT PRIMARY KEY CHECK (rank IN ('Intern', 'Fresher', 'Junior', 'Senior')),
  sku_test_per_month INTEGER CHECK (sku_test_per_month IS NULL OR sku_test_per_month >= 0),
  win_rate_pct NUMERIC(6, 2) CHECK (win_rate_pct IS NULL OR (win_rate_pct >= 0 AND win_rate_pct <= 100)),
  min_roi_pct NUMERIC(8, 2) CHECK (min_roi_pct IS NULL OR min_roi_pct >= 0),
  net_ref_usd NUMERIC(14, 2) CHECK (net_ref_usd IS NULL OR net_ref_usd >= 0),
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO accounting_rnd_rank_kpis (rank, sku_test_per_month, win_rate_pct, min_roi_pct, net_ref_usd, updated_by)
VALUES
  ('Intern', NULL, NULL, NULL, NULL, 'system'),
  ('Fresher', NULL, NULL, NULL, NULL, 'system'),
  ('Junior', 15, 40, NULL, NULL, 'system'),
  ('Senior', NULL, NULL, 80, 10000, 'system')
ON CONFLICT (rank) DO NOTHING;

