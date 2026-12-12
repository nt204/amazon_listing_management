-- 227_rnd_intelligence.sql (12/12/2026)
-- Hệ thống AI R&D: cơ hội sản phẩm chấm điểm từ Accounting + Niche Research + Event Calendar,
-- kèm theo dõi thử nghiệm sau khi duyệt (D7/D14/D30/D60/D90) để kiểm định win rate.
CREATE TABLE IF NOT EXISTS rnd_opportunities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id TEXT NOT NULL,
  opportunity_type TEXT NOT NULL,
  title TEXT NOT NULL,
  niche TEXT NOT NULL,
  product_type TEXT NOT NULL,
  event_name TEXT,
  event_date DATE,
  opportunity_score NUMERIC(5,2) NOT NULL DEFAULT 0,
  confidence_score NUMERIC(5,2) NOT NULL DEFAULT 0,
  estimated_profit_per_unit NUMERIC(10,2),
  score_breakdown JSONB NOT NULL DEFAULT '{}'::jsonb,
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  brief JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending',
  reject_reason TEXT,
  reviewed_by TEXT,
  reviewed_by_name TEXT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_rnd_opportunities_pending
  ON rnd_opportunities (team_id, opportunity_type, lower(niche), lower(product_type))
  WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_rnd_opportunities_team_status
  ON rnd_opportunities (team_id, status, opportunity_score DESC);

CREATE TABLE IF NOT EXISTS rnd_experiments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id TEXT NOT NULL,
  opportunity_id UUID REFERENCES rnd_opportunities(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  opportunity_type TEXT NOT NULL,
  niche TEXT NOT NULL,
  product_type TEXT NOT NULL,
  sku TEXT,
  asin TEXT,
  opportunity_score_at_approval NUMERIC(5,2),
  confidence_score_at_approval NUMERIC(5,2),
  approved_by TEXT NOT NULL DEFAULT '',
  approved_by_name TEXT NOT NULL DEFAULT '',
  launched_at TIMESTAMPTZ,
  outcome_status TEXT NOT NULL DEFAULT 'testing',
  outcome_reason TEXT,
  actual_orders INTEGER NOT NULL DEFAULT 0,
  actual_revenue NUMERIC(12,2) NOT NULL DEFAULT 0,
  actual_profit NUMERIC(12,2) NOT NULL DEFAULT 0,
  actual_margin NUMERIC(6,2),
  actual_refund_rate NUMERIC(6,2),
  checkpoints JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_rnd_experiments_team_created
  ON rnd_experiments (team_id, created_at DESC);
