-- 204_ppc_search_volume_run_scope.sql
-- Lượt crawl Helium 10 giờ chạy theo cấu hình ở Admin → H10 (nhiều store, ngưỡng spend, chu kỳ kéo lại rank:
-- lib/ppc/h10-rank-crawl-config.ts) thay vì 1 store / ALL. Lưu mô tả phạm vi của từng lượt để lịch sử hiện đúng
-- và chỉ dùng số liệu của lượt cùng phạm vi khi hiển thị tiến độ. Cột thêm vào để trống, không ghi lại bảng.

ALTER TABLE ppc_search_volume_sync_runs ADD COLUMN IF NOT EXISTS scope_label TEXT;
