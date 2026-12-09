-- Ổ dữ liệu Postgres trên VPS đầy 97% (2026-12-09, còn 1,2 GB). ppc_performance_facts_pkey (UNIQUE trên id, ~923 MB)
-- có idx_scan = 0 suốt từ khi Postgres khởi động (2026-11-15 → 2026-12-09, gồm cả đợt chạy đầu tháng):
-- upsert facts bắt trùng theo ppc_performance_identity_unique (lib/ppc/repository.ts), không bảng nào có khoá ngoại
-- trỏ tới facts.id, id là UUID tự sinh. Bỏ khoá chính trả ngay ≈ 0,9 GB, không đổi kết quả truy vấn nào.
-- Cần lại thì: ALTER TABLE ppc_performance_facts ADD PRIMARY KEY (id);
-- lock_timeout: bảng đang bị giữ (worker đang nạp) thì migration lỗi ngay, deploy dừng, app không bị khoá.
SET LOCAL lock_timeout = '3s';
ALTER TABLE ppc_performance_facts DROP CONSTRAINT IF EXISTS ppc_performance_facts_pkey;
