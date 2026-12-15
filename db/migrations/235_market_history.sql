-- 235_market_history.sql
-- Lưu lịch sử thị trường để AI R&D đo tốc độ tăng / mùa vụ (bước 1 của thiết kế R&D "hot / sắp hot / evergreen / sự kiện").
-- Trước đây các nguồn ghi đè: helium10_xray_cache (1 dòng/ASIN, lịch sử ngày ~30 ngày bị thay mỗi lần tra lại),
-- keyword_search_volumes (1 dòng/keyword). Các bảng dưới chỉ ghi thêm / cập nhật theo ngày–tháng, không xoá.
-- Ghi ở lib/niche-research/market-history.ts; nạp dữ liệu cũ: scripts/market-history-backfill.ts.
-- Lịch sử thứ hạng New Release đã có sẵn ở nr_items (mỗi lượt quét giữ lại) nên không thêm bảng.

-- Chỉ số ASIN theo ngày quan sát. source: 'scan' = dòng quét ngách / New Release (số SellerSprite hoặc số đã bù,
-- xem sales_source), 'xray' = Helium 10 Xray (monthly_sales = số riêng ASIN, parent_sales = cả nhóm biến thể).
-- Một ASIN quét nhiều ngách trong cùng ngày → 1 dòng (lần ghi sau đè).
CREATE TABLE IF NOT EXISTS market_asin_snapshots (
  asin TEXT NOT NULL,
  snapshot_date DATE NOT NULL,
  source TEXT NOT NULL,
  monthly_sales INTEGER,
  parent_sales INTEGER,
  sales_source TEXT,
  bsr INTEGER,
  price NUMERIC(10, 2),
  reviews INTEGER,
  rating NUMERIC(3, 2),
  variations INTEGER,
  available_days INTEGER,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (asin, snapshot_date, source)
);
CREATE INDEX IF NOT EXISTS market_asin_snapshots_date_idx ON market_asin_snapshots (snapshot_date);

-- Lịch sử theo NGÀY từ Xray (bsrHistory + childSales.history): mỗi lần tra Xray trả ~30 ngày gần nhất → gộp lại
-- thành chuỗi dài. child_sales = số bán ước tính trong ngày của riêng ASIN (H10 trả số lẻ).
CREATE TABLE IF NOT EXISTS market_asin_daily (
  asin TEXT NOT NULL,
  day DATE NOT NULL,
  bsr INTEGER,
  child_sales NUMERIC(10, 2),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (asin, day)
);

-- Search volume theo tháng. source 'sellersprite' = chuỗi 12+ tháng (monthlySearches) đi kèm dòng quét ngách;
-- nguồn khác (helium10_cerebro, helium10_magnet…) = số hiện tại của keyword_search_volumes ghi vào tháng lúc tra.
-- Không trộn nguồn: mỗi nguồn ước tính một thang khác nhau. keyword_norm chuẩn hoá giống keyword_search_volumes.
CREATE TABLE IF NOT EXISTS keyword_volume_monthly (
  marketplace TEXT NOT NULL DEFAULT 'US',
  keyword_norm TEXT NOT NULL,
  month DATE NOT NULL,
  source TEXT NOT NULL,
  search_volume INTEGER NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (marketplace, keyword_norm, month, source)
);
CREATE INDEX IF NOT EXISTS keyword_volume_monthly_month_idx ON keyword_volume_monthly (month);
