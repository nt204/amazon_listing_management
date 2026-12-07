-- Cấu hình hệ thống AI agent do admin chỉnh trên màn Cài đặt → AI Agent (lib/agents/settings.ts).
--   key 'lark_router'     → {"mode": "off" | "admin" | "all"}: câu hỏi trên bot Lark có đi qua agent mới không, cho ai.
--   key 'agent:<tên>'     → {"larkEnabled": boolean}: tắt riêng từng agent trên Lark (tắt → câu đó về bot cũ).
-- Không có dòng → dùng mặc định (biến môi trường LARK_AGENT_ROUTER, mọi agent bật).
CREATE TABLE IF NOT EXISTS agent_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
