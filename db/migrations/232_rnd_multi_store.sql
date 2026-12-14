-- 232_rnd_multi_store.sql
-- Multi-Store Autonomous AI R&D Intelligence:
-- 1. Store DNA Profiles & Snapshots (Observed DNA + Strategic DNA)
-- 2. Per-Store Concept Evaluations (4 scores + Dual Horizon + 5-level Evidence Hierarchy)
-- 3. Group Portfolio Coordinator (Assignments & Cannibalization Conflicts)
-- 4. Store Scoping on existing R&D tables (company vs store scope)

CREATE TABLE IF NOT EXISTS rnd_store_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id TEXT NOT NULL,
  store_id UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  ppc_store_id UUID,
  store_name TEXT NOT NULL,
  marketplace TEXT NOT NULL DEFAULT 'Amazon US',
  observed_dna JSONB NOT NULL DEFAULT '{}'::jsonb,
  strategic_dna JSONB NOT NULL DEFAULT '{}'::jsonb,
  observed_updated_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_rnd_store_profiles_team_store UNIQUE (team_id, store_id)
);

CREATE INDEX IF NOT EXISTS idx_rnd_store_profiles_team
  ON rnd_store_profiles (team_id, store_name);

CREATE TABLE IF NOT EXISTS rnd_store_profile_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id TEXT NOT NULL,
  store_id UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  observed_dna JSONB NOT NULL DEFAULT '{}'::jsonb,
  strategic_dna JSONB NOT NULL DEFAULT '{}'::jsonb,
  snapshot_date DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_rnd_store_snapshot_day UNIQUE (team_id, store_id, snapshot_date)
);

CREATE TABLE IF NOT EXISTS rnd_concept_store_evaluations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id TEXT NOT NULL,
  opportunity_id UUID NOT NULL REFERENCES rnd_opportunities(id) ON DELETE CASCADE,
  store_id UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  store_name TEXT NOT NULL,
  market_opportunity_score NUMERIC(5,1),
  concept_quality_score NUMERIC(5,1),
  store_fit_score NUMERIC(5,1) NOT NULL DEFAULT 0,
  evidence_confidence_score NUMERIC(5,1) NOT NULL DEFAULT 0,
  operational_readiness_score NUMERIC(5,1),
  company_horizon TEXT NOT NULL DEFAULT 'H1',
  store_horizon TEXT NOT NULL DEFAULT 'H1',
  evidence_level TEXT NOT NULL DEFAULT 'L5_external',
  expected_profit_90d NUMERIC(12,2),
  estimated_profit_per_unit NUMERIC(10,2),
  financials JSONB,
  forecast JSONB,
  fit_breakdown JSONB NOT NULL DEFAULT '[]'::jsonb,
  routing_rank INT NOT NULL DEFAULT 1,
  routing_status TEXT NOT NULL DEFAULT 'candidate',
  routing_note TEXT,
  cannibalization_risk TEXT NOT NULL DEFAULT 'low',
  cannibalization_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_rnd_concept_store_eval UNIQUE (opportunity_id, store_id)
);

CREATE INDEX IF NOT EXISTS idx_rnd_cse_team_store
  ON rnd_concept_store_evaluations (team_id, store_id, store_fit_score DESC);

CREATE TABLE IF NOT EXISTS rnd_opportunity_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id TEXT NOT NULL,
  opportunity_id UUID NOT NULL REFERENCES rnd_opportunities(id) ON DELETE CASCADE,
  store_id UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  store_name TEXT NOT NULL,
  marketplace TEXT NOT NULL DEFAULT 'Amazon US',
  assignment_status TEXT NOT NULL DEFAULT 'recommended',
  strategy_angle TEXT,
  rationale TEXT,
  assigned_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_rnd_opp_assignment UNIQUE (opportunity_id, store_id)
);

CREATE TABLE IF NOT EXISTS rnd_portfolio_conflicts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id TEXT NOT NULL,
  opportunity_id UUID REFERENCES rnd_opportunities(id) ON DELETE CASCADE,
  primary_store_id UUID REFERENCES stores(id) ON DELETE CASCADE,
  primary_store_name TEXT,
  conflicting_store_id UUID REFERENCES stores(id) ON DELETE CASCADE,
  conflicting_store_name TEXT,
  conflict_type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'medium',
  overlap_detail TEXT NOT NULL,
  resolution_note TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rnd_conflicts_team
  ON rnd_portfolio_conflicts (team_id, status, created_at DESC);

-- Add Store Scoping + Dual Horizon + 4-Score columns to existing R&D tables
ALTER TABLE rnd_opportunities
  ADD COLUMN IF NOT EXISTS scope TEXT NOT NULL DEFAULT 'company',
  ADD COLUMN IF NOT EXISTS store_id UUID REFERENCES stores(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS store_name TEXT,
  ADD COLUMN IF NOT EXISTS company_horizon TEXT,
  ADD COLUMN IF NOT EXISTS store_horizon TEXT,
  ADD COLUMN IF NOT EXISTS store_fit_score NUMERIC(5,1),
  ADD COLUMN IF NOT EXISTS concept_quality_score NUMERIC(5,1),
  ADD COLUMN IF NOT EXISTS evidence_level TEXT;

CREATE INDEX IF NOT EXISTS idx_rnd_opp_scope_store
  ON rnd_opportunities (team_id, scope, store_id, decision_status);

ALTER TABLE rnd_missions
  ADD COLUMN IF NOT EXISTS scope TEXT NOT NULL DEFAULT 'company',
  ADD COLUMN IF NOT EXISTS store_id UUID REFERENCES stores(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS store_name TEXT;

CREATE INDEX IF NOT EXISTS idx_rnd_missions_store
  ON rnd_missions (team_id, store_id, created_at DESC);

ALTER TABLE rnd_research_jobs
  ADD COLUMN IF NOT EXISTS store_id UUID REFERENCES stores(id) ON DELETE SET NULL;

ALTER TABLE rnd_experiments
  ADD COLUMN IF NOT EXISTS store_id UUID REFERENCES stores(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS store_name TEXT;

CREATE INDEX IF NOT EXISTS idx_rnd_experiments_store
  ON rnd_experiments (team_id, store_id, created_at DESC);

ALTER TABLE rnd_discovery_runs
  ADD COLUMN IF NOT EXISTS scope TEXT NOT NULL DEFAULT 'company',
  ADD COLUMN IF NOT EXISTS store_id UUID REFERENCES stores(id) ON DELETE SET NULL;

ALTER TABLE rnd_agent_memory
  ADD COLUMN IF NOT EXISTS store_id UUID REFERENCES stores(id) ON DELETE SET NULL;

DROP INDEX IF EXISTS uq_rnd_agent_memory_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_rnd_agent_memory_scope_key
  ON rnd_agent_memory (team_id, COALESCE(store_id::text, 'company'), memory_type, entity_key);
