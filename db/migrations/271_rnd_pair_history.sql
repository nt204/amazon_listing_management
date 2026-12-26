-- Lịch sử R&D: mỗi dòng là một cặp store × phôi × ngách mà lệnh quét từng đưa ra hoặc agent từng xét (scripts/rnd-store.sh quet, danh-dau).
-- Để lần quét sau không đưa lại cặp đã bỏ và chỉ ra cặp mới xuất hiện.
CREATE TABLE IF NOT EXISTS rnd_pair_history (
  store_id UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  phoi TEXT NOT NULL,
  -- Tên ngách đã chuẩn hoá: "step mom" và "stepmom" là một
  niche_key TEXT NOT NULL,
  niche TEXT NOT NULL,
  kind TEXT,
  -- new: chưa xét · proposed: đã có trong báo cáo · approved: đã duyệt · rejected: đã bỏ · done: store đã làm
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'proposed', 'approved', 'rejected', 'done')),
  reason TEXT,
  -- Số ở lần quét gần nhất, và số lúc xét (để biết số đã đổi nhiều chưa)
  metrics JSONB,
  reviewed_metrics JSONB,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at TIMESTAMPTZ,
  PRIMARY KEY (store_id, phoi, niche_key)
);
