-- V4: Evidence Intelligence, 3 Innovation Horizons (H1/H2/H3), New Product Discovery & Sourcing Profile
ALTER TABLE rnd_opportunities
  ADD COLUMN IF NOT EXISTS horizon TEXT NOT NULL DEFAULT 'H1',
  ADD COLUMN IF NOT EXISTS card_kind TEXT NOT NULL DEFAULT 'concept',
  ADD COLUMN IF NOT EXISTS market_opportunity_score NUMERIC(5,1),
  ADD COLUMN IF NOT EXISTS operational_readiness_score NUMERIC(5,1),
  ADD COLUMN IF NOT EXISTS sourcing_profile JSONB,
  ADD COLUMN IF NOT EXISTS evidence_audit JSONB;

CREATE INDEX IF NOT EXISTS idx_rnd_opp_horizon_kind
  ON rnd_opportunities (team_id, horizon, card_kind, decision_status);

ALTER TABLE rnd_experiments
  ADD COLUMN IF NOT EXISTS gate_stage TEXT NOT NULL DEFAULT 'design';

-- Rollback script:
-- ALTER TABLE rnd_experiments DROP COLUMN IF EXISTS gate_stage;
-- DROP INDEX IF EXISTS idx_rnd_opp_horizon_kind;
-- ALTER TABLE rnd_opportunities
--   DROP COLUMN IF EXISTS evidence_audit,
--   DROP COLUMN IF EXISTS sourcing_profile,
--   DROP COLUMN IF EXISTS operational_readiness_score,
--   DROP COLUMN IF EXISTS market_opportunity_score,
--   DROP COLUMN IF EXISTS card_kind,
--   DROP COLUMN IF EXISTS horizon;
