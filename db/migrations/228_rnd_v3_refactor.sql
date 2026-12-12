-- V3.1 Refactor: Independent Concept Scoring, Decision Gating, Unit Economics Isolation, Event Lifecycle, Research Queue
ALTER TABLE rnd_opportunities
  ADD COLUMN IF NOT EXISTS decision_status TEXT NOT NULL DEFAULT 'need_research',
  ADD COLUMN IF NOT EXISTS target_product_type TEXT,
  ADD COLUMN IF NOT EXISTS source_product_type TEXT,
  ADD COLUMN IF NOT EXISTS taxonomy JSONB,
  ADD COLUMN IF NOT EXISTS financials JSONB,
  ADD COLUMN IF NOT EXISTS forecast JSONB,
  ADD COLUMN IF NOT EXISTS risk_checks JSONB,
  ADD COLUMN IF NOT EXISTS missing_data JSONB,
  ADD COLUMN IF NOT EXISTS score_version TEXT NOT NULL DEFAULT 'v3.1',
  ADD COLUMN IF NOT EXISTS fingerprint TEXT;

CREATE INDEX IF NOT EXISTS idx_rnd_opp_decision_status
  ON rnd_opportunities (team_id, decision_status, opportunity_score DESC NULLS LAST);

CREATE INDEX IF NOT EXISTS idx_rnd_opp_fingerprint
  ON rnd_opportunities (team_id, fingerprint)
  WHERE fingerprint IS NOT NULL;

CREATE TABLE IF NOT EXISTS rnd_research_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id TEXT NOT NULL,
  concept_id UUID REFERENCES rnd_opportunities(id) ON DELETE SET NULL,
  mission_prompt TEXT,
  queries JSONB NOT NULL DEFAULT '[]'::jsonb,
  missing_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'queued',
  attempts INT NOT NULL DEFAULT 0,
  max_attempts INT NOT NULL DEFAULT 3,
  result_refs JSONB,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rnd_research_jobs_team_status
  ON rnd_research_jobs (team_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_rnd_research_jobs_concept
  ON rnd_research_jobs (concept_id)
  WHERE concept_id IS NOT NULL;

-- Rollback script:
-- DROP TABLE IF EXISTS rnd_research_jobs;
-- DROP INDEX IF EXISTS idx_rnd_opp_fingerprint;
-- DROP INDEX IF EXISTS idx_rnd_opp_decision_status;
-- ALTER TABLE rnd_opportunities
--   DROP COLUMN IF EXISTS fingerprint,
--   DROP COLUMN IF EXISTS score_version,
--   DROP COLUMN IF EXISTS missing_data,
--   DROP COLUMN IF EXISTS risk_checks,
--   DROP COLUMN IF EXISTS forecast,
--   DROP COLUMN IF EXISTS financials,
--   DROP COLUMN IF EXISTS taxonomy,
--   DROP COLUMN IF EXISTS source_product_type,
--   DROP COLUMN IF EXISTS target_product_type,
--   DROP COLUMN IF EXISTS decision_status;
