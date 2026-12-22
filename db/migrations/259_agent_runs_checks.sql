-- Kết quả kiểm tra tự động của mỗi lượt agent (đối chiếu số với kết quả tool): { grounding: { mode, checked, ungrounded[], retried, redacted } }.
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS checks JSONB;
