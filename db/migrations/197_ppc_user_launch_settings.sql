-- Cài đặt Lên camp theo tài khoản (lưu trên server, không mất khi đổi máy / trình duyệt).
-- launcher_name: ô "Người làm" trong tên camp (Lên camp từ Search Term / Target, Lên camp Sale KW).
CREATE TABLE IF NOT EXISTS ppc_user_launch_settings (
  team_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  launcher_name TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (team_id, user_id)
);
