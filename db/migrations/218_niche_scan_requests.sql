-- 218_niche_scan_requests.sql (11/12/2026)
-- Hàng chờ quét của ngách người dùng tự thêm (trang Quản lý quét → Thêm ngách → "Thêm & quét"): mỗi lần thêm là một
-- yêu cầu. Máy quét lấy yêu cầu mở theo thứ tự thêm (thêm trước quét trước), trước mọi ngách quét lại định kỳ.
-- status: open (chờ / đang quét / chờ SellerSprite) | done | failed (lỗi 3 lần) | cancelled.
CREATE TABLE IF NOT EXISTS niche_scan_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id TEXT NOT NULL,
  watch_item_id UUID NOT NULL,
  keyword TEXT NOT NULL,
  requested_by TEXT NOT NULL DEFAULT '',
  requested_by_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  -- Số lượt lỗi (không tính lỗi mạng tự thử lại sau vài phút)
  attempts INTEGER NOT NULL DEFAULT 0,
  -- Lượt quét gần nhất của yêu cầu (lượt đang chạy / chờ SellerSprite / xong)
  run_id UUID,
  asin_count INTEGER,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  finished_at TIMESTAMPTZ
);

-- Mỗi ngách chỉ một yêu cầu đang mở
CREATE UNIQUE INDEX IF NOT EXISTS uq_niche_scan_requests_open ON niche_scan_requests (watch_item_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS idx_niche_scan_requests_team ON niche_scan_requests (team_id, created_at DESC);
