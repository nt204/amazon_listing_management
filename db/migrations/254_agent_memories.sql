-- Bộ nhớ dài hạn cho mọi agent (lib/agent-core/memory.ts): lưu quy ước riêng theo team/agent/scope
-- (store, màn hình, user...) và các bài học rút ra từ feedback_note để tự động nạp vào system prompt.
CREATE TABLE IF NOT EXISTS agent_memories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id TEXT NOT NULL,
  agent TEXT NOT NULL,
  scope_key TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL,
  source_run_id UUID REFERENCES agent_runs(id) ON DELETE SET NULL,
  created_by TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS agent_memories_lookup_idx
  ON agent_memories (team_id, agent, active, updated_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS agent_memories_active_dedupe_idx
  ON agent_memories (team_id, agent, scope_key, md5(content))
  WHERE active = TRUE;

-- Hỗ trợ lọc nhanh các lượt bị đánh giá 👎 để chạy bộ eval (scripts/agents-eval.ts).
CREATE INDEX IF NOT EXISTS agent_runs_feedback_neg_idx
  ON agent_runs (agent, created_at DESC)
  WHERE feedback = -1;
