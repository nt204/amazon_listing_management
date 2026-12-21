-- Phiếu đề xuất của agent Vận hành (lib/agents/ops-runner): agent chỉ TẠO phiếu, admin bấm nút trên thẻ Lark mới
-- chạy lệnh crawl (accounting_crawler_jobs). Phiếu có hạn, chỉ dùng được 1 lần, chỉ người tạo phiếu được bấm.
CREATE TABLE IF NOT EXISTS ops_crawl_proposals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  session_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('crawl', 'cancel')),
  payload JSONB NOT NULL,
  summary TEXT NOT NULL,
  warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'cancelled', 'failed')),
  decided_by TEXT,
  decided_at TIMESTAMPTZ,
  result JSONB,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS ops_crawl_proposals_actor_idx ON ops_crawl_proposals (team_id, actor_id, created_at DESC);
