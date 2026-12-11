-- 219_niche_scan_request_batches.sql (11/12/2026)
-- Trang "Yêu cầu quét" (theo tài khoản): mỗi lần gửi (một cụm từ hoặc cả danh sách) là một đợt (batch_id). Cả đợt xong
-- → báo Lark riêng cho người gửi (notified_at). seen_at: người gửi đã xem kết quả trên hub (để hiện số "mới" ở menu).
ALTER TABLE niche_scan_requests ADD COLUMN IF NOT EXISTS batch_id UUID;
ALTER TABLE niche_scan_requests ADD COLUMN IF NOT EXISTS seen_at TIMESTAMPTZ;
ALTER TABLE niche_scan_requests ADD COLUMN IF NOT EXISTS notified_at TIMESTAMPTZ;

UPDATE niche_scan_requests SET batch_id = id WHERE batch_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_niche_scan_requests_actor ON niche_scan_requests (team_id, requested_by, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_niche_scan_requests_batch ON niche_scan_requests (batch_id);

-- Sắp xếp hàng chờ (12/2026): queue_at = vị trí trong hàng riêng của người gửi (đổi khi người gửi kéo lên / xuống),
-- pinned_at = có người bấm "Đưa lên đầu" ở hàng chờ chung (đứng trước mọi yêu cầu khác, bấm sau đứng trước).
ALTER TABLE niche_scan_requests ADD COLUMN IF NOT EXISTS queue_at TIMESTAMPTZ;
UPDATE niche_scan_requests SET queue_at = created_at WHERE queue_at IS NULL;
ALTER TABLE niche_scan_requests ALTER COLUMN queue_at SET DEFAULT clock_timestamp();
ALTER TABLE niche_scan_requests ALTER COLUMN queue_at SET NOT NULL;
ALTER TABLE niche_scan_requests ADD COLUMN IF NOT EXISTS pinned_at TIMESTAMPTZ;

-- Thứ tự máy quét lấy yêu cầu mở — chia lượt công bằng giữa người gửi (round-robin): mỗi người lần lượt một cụm
-- (lượt thứ `turn` của mỗi người), cùng lượt thì ai xếp trước đi trước. Người gửi 100 cụm không chặn người gửi 1 cụm.
-- Yêu cầu được "Đưa lên đầu" đứng trước tất cả. Yêu cầu đang quét vẫn tính một lượt của người gửi.
CREATE OR REPLACE VIEW niche_scan_request_queue AS
SELECT t.id, t.watch_item_id, t.team_id, t.requested_by, t.turn,
       row_number() OVER (ORDER BY t.pinned_at DESC NULLS LAST, t.turn, t.queue_at) AS ord
FROM (
  SELECT q.id, q.watch_item_id, q.team_id, q.requested_by, q.pinned_at, q.queue_at,
         row_number() OVER (PARTITION BY q.team_id, q.requested_by ORDER BY q.pinned_at DESC NULLS LAST, q.queue_at) AS turn
  FROM niche_scan_requests q
  WHERE q.status = 'open'
) t;
