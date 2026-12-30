-- 283_ppc_sku_ai_note_baseline.sql
-- Số kế toán của SKU lúc lưu quyết định / kế hoạch (lãi, doanh thu, số bán, ads 14 ngày),
-- để lần chat sau AI so trước – sau xem lời khuyên có hiệu quả không. Ghi nhớ cũ để trống.
ALTER TABLE ppc_sku_ai_notes ADD COLUMN IF NOT EXISTS baseline JSONB;
