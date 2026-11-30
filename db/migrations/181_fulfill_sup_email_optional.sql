-- 181_fulfill_sup_email_optional.sql
-- Xưởng vào bằng link riêng (180) nên email không còn dùng để đăng nhập: cho phép để trống.
-- Tab Suppliers → Copy link trên dòng Sup tự tạo tài khoản không email cho Sup đó.
-- Email có nhập thì vẫn không trùng nhau (chỉ mục unique bỏ qua NULL).
ALTER TABLE fulfill_sup_accounts ALTER COLUMN email DROP NOT NULL;
