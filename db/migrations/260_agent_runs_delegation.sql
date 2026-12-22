-- Agent điều phối gọi agent khác (lib/agents/delegate.ts): lượt con trỏ về lượt cha để xem lại và tính chung trần token.
-- root_agent = agent nhận câu hỏi của người dùng; NULL = lượt do người dùng hỏi trực tiếp.
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS parent_run_id UUID;
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS root_agent TEXT;

CREATE INDEX IF NOT EXISTS agent_runs_root_agent_idx
  ON agent_runs (root_agent, created_at DESC) WHERE root_agent IS NOT NULL;
CREATE INDEX IF NOT EXISTS agent_runs_parent_idx
  ON agent_runs (parent_run_id) WHERE parent_run_id IS NOT NULL;
