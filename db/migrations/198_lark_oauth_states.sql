-- Liên kết tài khoản Lark ↔ NCE Hub bằng Lark OAuth (thay cú pháp "kết nối <email>" cũ:
-- ai gõ email nào cũng gắn được Lark của mình vào tài khoản đó).
-- /lark/connect ghi state ↔ tài khoản NCE Hub đang đăng nhập → Lark trả về open_id thật của người bấm
-- → /api/lark/oauth/callback gắn hai cái lại (lib/accounting/lark-account-link.ts).
CREATE TABLE IF NOT EXISTS lark_oauth_states (
  state TEXT PRIMARY KEY,
  team_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  linked_open_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
