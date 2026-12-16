-- Phân quyền theo vai trò (RnD, Marketing, Kế toán, Admin + vai trò tự tạo) và tách riêng quyền Nghiên cứu ngách ("niche").

ALTER TABLE app_users DROP CONSTRAINT IF EXISTS app_users_role_check;
ALTER TABLE app_users ADD COLUMN IF NOT EXISTS custom_features BOOLEAN NOT NULL DEFAULT FALSE;

-- Người dùng cũ đang có Đào Keyword ('sellersprite') hoặc là admin → giữ luôn quyền Nghiên cứu ngách ('niche')
UPDATE app_users
SET allowed_features = array_append(allowed_features, 'niche')
WHERE ('sellersprite' = ANY(allowed_features) OR role = 'admin')
  AND NOT ('niche' = ANY(allowed_features));

-- Giữ nguyên quyền lẻ cũ cho các tài khoản trước khi có vai trò (Admin chọn lại vai trò sẽ tự chuyển sang theo vai trò)
UPDATE app_users
SET custom_features = TRUE
WHERE role IN ('editor', 'reviewer') AND custom_features = FALSE;

CREATE TABLE IF NOT EXISTS app_roles (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  allowed_features TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  permissions TEXT[] NOT NULL DEFAULT ARRAY['read', 'write', 'approve', 'export', 'manage_brands', 'manage_templates']::TEXT[],
  is_system BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO app_roles (id, label, description, allowed_features, permissions, is_system, sort_order)
VALUES
  (
    'rnd',
    'RnD',
    'Nghiên cứu ngách, đào keyword, tạo listing và mockup',
    ARRAY['listing', 'mockups', 'sellersprite', 'niche']::TEXT[],
    ARRAY['read', 'write', 'approve', 'export', 'manage_brands', 'manage_templates']::TEXT[],
    TRUE,
    1
  ),
  (
    'marketing',
    'Marketing',
    'Quản lý PPC, đào keyword, nghiên cứu ngách và listing',
    ARRAY['listing', 'sellersprite', 'niche', 'ppc']::TEXT[],
    ARRAY['read', 'write', 'approve', 'export', 'manage_brands', 'manage_templates']::TEXT[],
    TRUE,
    2
  ),
  (
    'accountant',
    'Kế toán',
    'Theo dõi tài chính, payout, tồn kho và đối soát kế toán',
    ARRAY['accounting']::TEXT[],
    ARRAY['read', 'write', 'approve', 'export', 'manage_brands', 'manage_templates']::TEXT[],
    TRUE,
    3
  ),
  (
    'admin',
    'Admin',
    'Toàn quyền hệ thống, phân quyền nhân sự và cài đặt',
    ARRAY['listing', 'mockups', 'sellersprite', 'niche', 'ppc', 'accounting']::TEXT[],
    ARRAY['read', 'write', 'approve', 'export', 'manage_brands', 'manage_templates', 'manage_users', 'manage_storage']::TEXT[],
    TRUE,
    4
  )
ON CONFLICT (id) DO NOTHING;
