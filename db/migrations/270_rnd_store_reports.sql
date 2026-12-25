-- Báo cáo agent R&D theo từng store (scripts/rnd-store.sh publish). Mỗi lượt đưa lên một dòng; màn AI R&D hiện dòng mới nhất của store.
CREATE TABLE IF NOT EXISTS rnd_store_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS rnd_store_reports_latest_idx ON rnd_store_reports (store_id, created_at DESC);
