-- V3.2 Intelligence: Concept Visual Image URL + Discovery Report Audit Log
ALTER TABLE rnd_opportunities
  ADD COLUMN IF NOT EXISTS concept_image_url TEXT;

CREATE TABLE IF NOT EXISTS rnd_discovery_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id TEXT NOT NULL,
  sources_report JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_count INT NOT NULL DEFAULT 0,
  expired_skipped JSONB NOT NULL DEFAULT '[]'::jsonb,
  deduped_parents_count INT NOT NULL DEFAULT 0,
  auto_researched_count INT NOT NULL DEFAULT 0,
  summary TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rnd_discovery_runs_team
  ON rnd_discovery_runs (team_id, created_at DESC);

-- Rollback script:
-- DROP TABLE IF EXISTS rnd_discovery_runs;
-- ALTER TABLE rnd_opportunities DROP COLUMN IF EXISTS concept_image_url;
