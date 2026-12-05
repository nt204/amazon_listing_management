-- Gộp 8 trợ lý hướng dẫn (ppc-autobid-guide, …, acc-dashboard-guide) thành MỘT agent "guide" (lib/agents/guide).
-- Màn hình giờ nằm ở context.screen → đổi các lượt cũ sang agent 'guide' + ghi màn vào context, để lịch sử chat,
-- trí nhớ theo tài khoản và câu nối tiếp trên Lark vẫn thấy lượt cũ. Bảng agent_runs nhỏ (chỉ nhật ký agent).
UPDATE agent_runs
SET agent = 'guide',
    context = COALESCE(context, '{}'::jsonb) || jsonb_build_object('screen', left(agent, length(agent) - length('-guide')))
WHERE agent IN (
  'ppc-autobid-guide', 'ppc-manualbid-guide', 'ppc-negative-guide', 'ppc-salekw-guide',
  'ppc-newcamp-guide', 'auto-mockup-guide', 'listing-guide', 'acc-dashboard-guide'
);

-- Công tắc Lark riêng từng trợ lý cũ → 1 công tắc của agent 'guide': chỉ tắt nếu mọi trợ lý cũ đã bị tắt.
INSERT INTO agent_settings (key, value, updated_by, updated_at)
SELECT 'agent:guide', jsonb_build_object('larkEnabled', bool_or(COALESCE((value->>'larkEnabled')::boolean, true))), 'migration-201', NOW()
FROM agent_settings
WHERE key IN (
  'agent:ppc-autobid-guide', 'agent:ppc-manualbid-guide', 'agent:ppc-negative-guide', 'agent:ppc-salekw-guide',
  'agent:ppc-newcamp-guide', 'agent:auto-mockup-guide', 'agent:listing-guide', 'agent:acc-dashboard-guide'
)
HAVING COUNT(*) = 8
ON CONFLICT (key) DO NOTHING;

DELETE FROM agent_settings
WHERE key IN (
  'agent:ppc-autobid-guide', 'agent:ppc-manualbid-guide', 'agent:ppc-negative-guide', 'agent:ppc-salekw-guide',
  'agent:ppc-newcamp-guide', 'agent:auto-mockup-guide', 'agent:listing-guide', 'agent:acc-dashboard-guide'
);
