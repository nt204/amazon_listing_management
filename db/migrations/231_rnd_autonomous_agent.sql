-- Autonomous AI R&D Agent: Missions, Tool Execution Steps, and Agent Memory
CREATE TABLE IF NOT EXISTS rnd_missions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'autonomous',
  goal_prompt TEXT NOT NULL,
  marketplace TEXT NOT NULL DEFAULT 'Amazon US',
  depth TEXT NOT NULL DEFAULT 'deep',
  horizon_days INT NOT NULL DEFAULT 120,
  portfolio_weights JSONB NOT NULL DEFAULT '{"h1":60,"h2":25,"h3":15}'::jsonb,
  allowed_tools JSONB NOT NULL DEFAULT '[]'::jsonb,
  budget_tool_calls INT NOT NULL DEFAULT 12,
  tool_calls_used INT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'planning',
  research_plan JSONB,
  executive_brief TEXT,
  stats JSONB,
  error TEXT,
  created_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_rnd_missions_team_created
  ON rnd_missions (team_id, created_at DESC);

CREATE TABLE IF NOT EXISTS rnd_mission_steps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  mission_id UUID NOT NULL REFERENCES rnd_missions(id) ON DELETE CASCADE,
  step_order INT NOT NULL,
  phase TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  tool_status TEXT NOT NULL,
  input_summary TEXT,
  output_summary TEXT,
  evidence_count INT NOT NULL DEFAULT 0,
  contradiction_found TEXT,
  duration_ms INT NOT NULL DEFAULT 0,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rnd_mission_steps_mission
  ON rnd_mission_steps (mission_id, step_order ASC);

CREATE TABLE IF NOT EXISTS rnd_agent_memory (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id TEXT NOT NULL,
  memory_type TEXT NOT NULL,
  entity_key TEXT NOT NULL,
  summary TEXT NOT NULL,
  evidence_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  confidence NUMERIC(4,2) NOT NULL DEFAULT 0.70,
  source TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_rnd_agent_memory_key
  ON rnd_agent_memory (team_id, memory_type, entity_key);

-- Rollback script:
-- DROP TABLE IF EXISTS rnd_agent_memory;
-- DROP TABLE IF EXISTS rnd_mission_steps;
-- DROP TABLE IF EXISTS rnd_missions;
