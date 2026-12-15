-- 236_rnd_gap_scout.sql
-- AI R&D "cặp trống phôi × design" (lib/rnd/gap-scout*.ts): ghép design (ngách) bán tốt với phôi bán tốt từ dữ liệu
-- nghiên cứu ngách + New Release, kiểm chứng bằng H10. Chạy hằng tuần ban đêm (gap-store.ts) hoặc admin bấm chạy.

-- Mỗi lượt chạy. Lượt dùng chung cho mọi team (dữ liệu thị trường), quyết định Làm / Bỏ thì theo team.
CREATE TABLE IF NOT EXISTS rnd_gap_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'completed', 'failed')),
  trigger TEXT NOT NULL DEFAULT 'schedule',
  created_by TEXT NOT NULL DEFAULT '',
  options JSONB,
  stats JSONB,
  log JSONB,
  error TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS rnd_gap_runs_started_idx ON rnd_gap_runs (started_at DESC);

-- Gợi ý của một lượt. data = ScoredGap + ai (gap-scout.ts / gap-scout-run.ts). rejected = AI thấy không làm được.
CREATE TABLE IF NOT EXISTS rnd_gap_ideas (
  run_id UUID NOT NULL REFERENCES rnd_gap_runs(id) ON DELETE CASCADE,
  niche TEXT NOT NULL,
  phoi TEXT NOT NULL,
  rank INTEGER NOT NULL,
  label TEXT NOT NULL,
  score INTEGER NOT NULL,
  rejected BOOLEAN NOT NULL DEFAULT FALSE,
  data JSONB NOT NULL,
  PRIMARY KEY (run_id, niche, phoi)
);

-- Team chọn Làm / Bỏ một cặp (giữ qua các lượt chạy sau) — để sau này đo cặp nào làm rồi có bán được không.
CREATE TABLE IF NOT EXISTS rnd_gap_decisions (
  team_id TEXT NOT NULL,
  niche TEXT NOT NULL,
  phoi TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('make', 'skip')),
  note TEXT NOT NULL DEFAULT '',
  decided_by TEXT NOT NULL DEFAULT '',
  decided_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (team_id, niche, phoi)
);

-- Ảnh minh hoạ AI cho một cặp (design của ngách đặt lên phôi đích) — người dùng bấm tạo, giữ qua các lượt chạy.
-- Ảnh lưu R2 (object_key) hoặc trong DB (bytes) như ảnh chụp máy quét.
CREATE TABLE IF NOT EXISTS rnd_gap_images (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  niche TEXT NOT NULL,
  phoi TEXT NOT NULL,
  object_key TEXT,
  bytes BYTEA,
  prompt TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS rnd_gap_images_pair_idx ON rnd_gap_images (niche, phoi, created_at DESC);
