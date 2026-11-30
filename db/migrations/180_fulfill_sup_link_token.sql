-- 180_fulfill_sup_link_token.sql
-- Trang xưởng /sup đăng nhập bằng link riêng (không còn email + OTP Cloudflare Access).
-- Mỗi tài khoản xưởng có 1 mã ngẫu nhiên: link fulfill.ncehub.net/sup?k=<mã>. Mở link → mã lưu vào cookie sup_key.
-- Tạo lại mã → link cũ và mọi trình duyệt đã đăng nhập bằng mã cũ mất quyền ngay.
-- Mã chỉ cho xem đúng các Sup của tài khoản (trang chỉ đọc, xem 175_fulfill_sup_accounts.sql).

ALTER TABLE fulfill_sup_accounts
  ADD COLUMN IF NOT EXISTS link_token TEXT,
  ADD COLUMN IF NOT EXISTS link_token_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS uq_fulfill_sup_accounts_link_token
  ON fulfill_sup_accounts (link_token) WHERE link_token IS NOT NULL;
