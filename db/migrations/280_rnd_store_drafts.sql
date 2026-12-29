-- Bản nháp báo cáo AI R&D do lượt chạy tự động gửi lên, chờ người duyệt (lệnh: scripts/rnd-store.sh nhap).
-- Bảng riêng, mỗi store một bản: rnd_store_reports vẫn là bản team đang dùng cho tới khi có người bấm duyệt.
CREATE TABLE IF NOT EXISTS rnd_store_drafts (
  store_id UUID PRIMARY KEY REFERENCES stores(id) ON DELETE CASCADE,
  data JSONB NOT NULL,
  note JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
