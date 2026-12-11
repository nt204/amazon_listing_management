-- 224_fbm_order_costs.sql
-- Basecost FBM giờ nhập bằng file đơn xưởng (Order_*.xlsx: Order ID + Total Fee, hoặc file export Printway:
-- OrderName + NetPrice) hoặc dán tay, thay cho đồng bộ tab "ĐẦU VÀO FBM PW" (tạm dừng).
-- Bảng dùng chung mọi store FBM: 1 dòng / Order ID = tổng basecost của đơn; Order ID tự khớp store qua accounting_orders.
-- accounting_fbm_pw_costs (dữ liệu sheet cũ) giữ nguyên làm bản lưu, không đọc nữa.

CREATE TABLE IF NOT EXISTS accounting_fbm_order_costs (
  order_id TEXT PRIMARY KEY,
  total_fee NUMERIC(14, 4) NOT NULL,
  source TEXT NOT NULL DEFAULT 'file' CHECK (source IN ('file', 'manual', 'sheet')),
  file_name TEXT,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fbm_order_costs_updated ON accounting_fbm_order_costs (updated_at DESC);

-- Chuyển dữ liệu sheet cũ: tổng NetPrice theo Order ID (đúng cách số liệu FBM đang tính). Sheet của mỗi store có cả
-- đơn store khác: Order ID có ở nhiều sheet thì lấy sheet của store sở hữu đơn (giữ nguyên số đang tính), rồi mới nhất.
INSERT INTO accounting_fbm_order_costs (order_id, total_fee, source, file_name, updated_by, updated_at)
SELECT DISTINCT ON (s.order_id) s.order_id, s.total_fee, 'sheet', 'ĐẦU VÀO FBM PW', 'system', s.synced_at
FROM (
  SELECT store_id, order_id, SUM(COALESCE(net_price, 0)) AS total_fee, MAX(synced_at) AS synced_at
  FROM accounting_fbm_pw_costs
  WHERE COALESCE(order_id, '') <> ''
  GROUP BY store_id, order_id
) s
ORDER BY s.order_id,
  EXISTS (SELECT 1 FROM accounting_orders ao WHERE ao.store_id = s.store_id AND ao.amazon_order_id = s.order_id) DESC,
  s.synced_at DESC
ON CONFLICT (order_id) DO NOTHING;

-- Cache Dashboard: mỗi lần nhập tăng cả phiên bản dữ liệu (123) lẫn phiên bản dữ liệu cũ (145).
-- Nhập Basecost FBM thưa (vài lần / tháng) nên tăng theo câu lệnh, không lọc theo ngày đơn.
CREATE OR REPLACE FUNCTION accounting_bump_dashboard_history_version_stmt() RETURNS trigger AS $$
BEGIN
  PERFORM nextval('accounting_dashboard_history_version');
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_accounting_fbm_order_costs_dashboard_version ON accounting_fbm_order_costs;
CREATE TRIGGER trg_accounting_fbm_order_costs_dashboard_version
  AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON accounting_fbm_order_costs
  FOR EACH STATEMENT EXECUTE FUNCTION accounting_bump_dashboard_data_version();

DROP TRIGGER IF EXISTS trg_accounting_fbm_order_costs_dash_hist ON accounting_fbm_order_costs;
CREATE TRIGGER trg_accounting_fbm_order_costs_dash_hist
  AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON accounting_fbm_order_costs
  FOR EACH STATEMENT EXECUTE FUNCTION accounting_bump_dashboard_history_version_stmt();
