-- Thống kê lượt sử dụng các chức năng theo ngày (phục vụ báo cáo cuối ngày 22h)
CREATE TABLE IF NOT EXISTS feature_usage_events (
  id BIGSERIAL PRIMARY KEY,
  team_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  feature_key TEXT NOT NULL,
  feature_label TEXT NOT NULL,
  method TEXT NOT NULL DEFAULT 'GET',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS feature_usage_events_created_idx
  ON feature_usage_events (created_at DESC);

CREATE INDEX IF NOT EXISTS feature_usage_events_team_created_idx
  ON feature_usage_events (team_id, created_at DESC);

CREATE INDEX IF NOT EXISTS feature_usage_events_feature_created_idx
  ON feature_usage_events (feature_key, created_at DESC);
