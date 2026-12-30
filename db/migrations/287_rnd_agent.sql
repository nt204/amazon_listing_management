-- Agent R&D chạy trên máy Mac (scripts/rnd-auto/may.ts), theo dõi và chỉnh ở Cài đặt → AI Agent.
-- Cấu hình chung và nhịp tim nằm ở agent_settings: khoá 'rnd_agent' và 'rnd_agent_state'.
CREATE TABLE IF NOT EXISTS rnd_agent_stores (
  store_id UUID PRIMARY KEY REFERENCES stores(id) ON DELETE CASCADE,
  ord INTEGER NOT NULL DEFAULT 0,
  todo INTEGER NOT NULL DEFAULT 0 CHECK (todo BETWEEN 0 AND 50),
  rest INTEGER,
  note TEXT,
  blocked BOOLEAN NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS rnd_agent_batches (
  store_id UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  started_at TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ,
  pairs INTEGER NOT NULL,
  kept INTEGER,
  later INTEGER,
  ai_minutes REAL,
  cost_usd REAL,
  PRIMARY KEY (store_id, started_at)
);
