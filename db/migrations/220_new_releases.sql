-- 219_new_releases.sql
-- Quét Amazon "Hot New Releases" theo danh mục (lib/niche-research/new-releases*.ts): mỗi danh mục 2 trang = top 100 ASIN,
-- máy quét lấy về rồi chạy cùng luồng lọc với ngách (SellerSprite → AI) — chỉ giữ ASIN POD có design quote/text/art.
-- Danh mục nạp sẵn = 92 danh mục nhiều POD nhất theo thống kê 11/12/2026 (ASIN POD đã quét × danh mục SellerSprite),
-- xếp theo tổng sales POD/tháng (sort_order). Bảng riêng, không trộn vào niche_research_* để không lệch thống kê ngách.
CREATE TABLE IF NOT EXISTS nr_categories (
  node_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  path TEXT NOT NULL DEFAULT '',
  department TEXT NOT NULL DEFAULT '',
  -- phần đường dẫn trang New Releases: https://www.amazon.com/gp/new-releases/<slug>/<node_id>
  slug TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  -- tổng sales POD/tháng lúc chọn danh mục (để xếp ưu tiên)
  pod_sales_hint INTEGER NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  last_run_id UUID,
  last_run_at TIMESTAMPTZ,
  last_status TEXT,
  last_error TEXT,
  -- bấm "Quét lại ngay": máy quét lấy trước, bỏ qua lịch tuần
  priority_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS nr_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  node_id TEXT NOT NULL REFERENCES nr_categories(node_id) ON DELETE CASCADE,
  -- running | completed | failed
  status TEXT NOT NULL DEFAULT 'running',
  scanner_host TEXT NOT NULL DEFAULT '',
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,
  -- số ASIN trên list (tối đa 100) / số ASIN POD được giữ
  total_found INTEGER NOT NULL DEFAULT 0,
  kept INTEGER NOT NULL DEFAULT 0,
  excluded JSONB NOT NULL DEFAULT '{}'::jsonb,
  progress TEXT NOT NULL DEFAULT '',
  log JSONB NOT NULL DEFAULT '[]'::jsonb,
  ai_usage JSONB,
  error TEXT
);
CREATE INDEX IF NOT EXISTS idx_nr_runs_node ON nr_runs (node_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_nr_runs_status ON nr_runs (status, started_at);

-- Chỉ ASIN được giữ (POD + quote/text/art). data = NicheResearchRow (hit.position = thứ hạng trên list New Releases).
CREATE TABLE IF NOT EXISTS nr_items (
  run_id UUID NOT NULL REFERENCES nr_runs(id) ON DELETE CASCADE,
  asin TEXT NOT NULL,
  rank INTEGER,
  data JSONB NOT NULL,
  PRIMARY KEY (run_id, asin)
);
CREATE INDEX IF NOT EXISTS idx_nr_items_asin ON nr_items (asin);

INSERT INTO nr_categories (node_id, name, path, department, slug, sort_order, pod_sales_hint) VALUES
  ('3735061', 'Home Décor Accents', 'Home & Kitchen > Home Décor Products > Home Décor Accents', 'Home & Kitchen', 'home-garden', 1, 644114),
  ('3735081', 'Hanging Ornaments', 'Home & Kitchen > Home Décor Products > Home Décor Accents > Hanging Ornaments', 'Home & Kitchen', 'home-garden', 2, 548018),
  ('284507', 'Kitchen & Dining', 'Home & Kitchen > Kitchen & Dining', 'Home & Kitchen', 'kitchen', 3, 166043),
  ('9103696011', 'Novelty', 'Clothing, Shoes & Jewelry > Novelty & More > Clothing > Novelty', 'Clothing, Shoes & Jewelry', 'fashion', 4, 162740),
  ('9056985011', 'Men', 'Clothing, Shoes & Jewelry > Novelty & More > Clothing > Novelty > Men', 'Clothing, Shoes & Jewelry', 'fashion', 5, 108216),
  ('1063252', 'Bedding', 'Home & Kitchen > Bedding', 'Home & Kitchen', 'home-garden', 6, 95471),
  ('13162311', 'Dining & Entertaining', 'Home & Kitchen > Kitchen & Dining > Dining & Entertaining', 'Home & Kitchen', 'kitchen', 7, 91362),
  ('1069242', 'Office & School Supplies', 'Office Products > Office & School Supplies', 'Office Products', 'office-products', 8, 81855),
  ('19201448011', 'Decorative Signs & Plaques', 'Home & Kitchen > Home Décor Products > Home Décor Accents > Decorative Accessories > Decorative Signs & Plaques', 'Home & Kitchen', 'home-garden', 9, 74395),
  ('9056998011', 'Socks', 'Clothing, Shoes & Jewelry > Novelty & More > Clothing > Novelty > Men > Socks', 'Clothing, Shoes & Jewelry', 'fashion', 10, 74200),
  ('7147440011', 'Women', 'Clothing, Shoes & Jewelry > Women', 'Clothing, Shoes & Jewelry', 'fashion', 11, 72018),
  ('1063280', 'Blankets & Throws', 'Home & Kitchen > Bedding > Blankets & Throws', 'Home & Kitchen', 'home-garden', 12, 54747),
  ('9056921011', 'Women', 'Clothing, Shoes & Jewelry > Novelty & More > Clothing > Novelty > Women', 'Clothing, Shoes & Jewelry', 'fashion', 13, 50479),
  ('13217501', 'Glassware & Drinkware', 'Home & Kitchen > Kitchen & Dining > Dining & Entertaining > Glassware & Drinkware', 'Home & Kitchen', 'kitchen', 14, 50059),
  ('14058581', 'Throws', 'Home & Kitchen > Bedding > Blankets & Throws > Throws', 'Home & Kitchen', 'home-garden', 15, 49306),
  ('3734391', 'Candles', 'Home & Kitchen > Home Décor Products > Candles & Holders > Candles', 'Home & Kitchen', 'home-garden', 16, 47860),
  ('3734481', 'Jar Candles', 'Home & Kitchen > Home Décor Products > Candles & Holders > Candles > Jar Candles', 'Home & Kitchen', 'home-garden', 17, 44848),
  ('1069664', 'Paper', 'Office Products > Office & School Supplies > Paper', 'Office Products', 'office-products', 18, 36937),
  ('13218451', 'Tumblers & Water Glasses', 'Home & Kitchen > Kitchen & Dining > Dining & Entertaining > Glassware & Drinkware > Tumblers & Water Glasses', 'Home & Kitchen', 'kitchen', 19, 36756),
  ('7147441011', 'Men', 'Clothing, Shoes & Jewelry > Men', 'Clothing, Shoes & Jewelry', 'fashion', 20, 35482),
  ('9302388011', 'Coffee Mugs', 'Home & Kitchen > Kitchen & Dining > Dining & Entertaining > Novelty > Drinkware > Coffee Mugs', 'Home & Kitchen', 'kitchen', 21, 32305),
  ('495224', 'Lighting & Ceiling Fans', 'Tools & Home Improvement > Lighting & Ceiling Fans', 'Tools & Home Improvement', 'hi', 22, 32282),
  ('9056923011', 'T-Shirts', 'Clothing, Shoes & Jewelry > Novelty & More > Clothing > Novelty > Women > Tops & Tees > T-Shirts', 'Clothing, Shoes & Jewelry', 'fashion', 23, 31837),
  ('1069756', 'Notebooks & Writing Pads', 'Office Products > Office & School Supplies > Paper > Notebooks & Writing Pads', 'Office Products', 'office-products', 24, 30005),
  ('9056987011', 'T-Shirts', 'Clothing, Shoes & Jewelry > Novelty & More > Clothing > Novelty > Men > Shirts > T-Shirts', 'Clothing, Shoes & Jewelry', 'fashion', 25, 26883),
  ('362533011', 'Blankets & Throws', 'Home & Kitchen > Bedding > Kids'' Bedding > Blankets & Throws', 'Home & Kitchen', 'home-garden', 26, 26490),
  ('3736651', 'Night Lights', 'Tools & Home Improvement > Lighting & Ceiling Fans > Wall Lights > Night Lights', 'Tools & Home Improvement', 'hi', 27, 24987),
  ('289754', 'Kitchen Utensils & Gadgets', 'Home & Kitchen > Kitchen & Dining > Kitchen Utensils & Gadgets', 'Home & Kitchen', 'kitchen', 28, 24626),
  ('1063916', 'Kitchen & Table Linens', 'Home & Kitchen > Kitchen & Dining > Kitchen & Table Linens', 'Home & Kitchen', 'kitchen', 29, 22835),
  ('510136', 'Storage & Organization', 'Home & Kitchen > Kitchen & Dining > Storage & Organization', 'Home & Kitchen', 'kitchen', 30, 22720),
  ('381142011', 'Posters & Prints', 'Home & Kitchen > Wall Art > Posters & Prints', 'Home & Kitchen', 'home-garden', 31, 22533),
  ('3411021', 'On-Course Accessories', 'Sports & Outdoors > Sports > Golf > On-Course Accessories', 'Sports & Outdoors', 'sporting-goods', 32, 22336),
  ('723452011', 'Gift Wrapping Supplies', 'Health & Household > Stationery & Gift Wrapping Supplies > Gift Wrapping Supplies', 'Health & Household', 'hpc', 33, 20807),
  ('2474936011', 'Accessories', 'Clothing, Shoes & Jewelry > Women > Accessories', 'Clothing, Shoes & Jewelry', 'fashion', 34, 20261),
  ('17874234011', 'Throws', 'Home & Kitchen > Bedding > Kids'' Bedding > Blankets & Throws > Throws', 'Home & Kitchen', 'home-garden', 35, 19414),
  ('723457011', 'Gift Wrap Paper', 'Health & Household > Stationery & Gift Wrapping Supplies > Gift Wrapping Supplies > Gift Wrap Paper', 'Health & Household', 'hpc', 36, 19366),
  ('1040660', 'Clothing', 'Clothing, Shoes & Jewelry > Women > Clothing', 'Clothing, Shoes & Jewelry', 'fashion', 37, 18331),
  ('11062771', 'Cosmetic Bags', 'Beauty & Personal Care > Tools & Accessories > Bags & Cases > Cosmetic Bags', 'Beauty & Personal Care', 'beauty', 38, 18257),
  ('23575408011', 'Decals', 'Electronics > Computers & Accessories > Laptop Accessories > Skins & Decals > Decals', 'Electronics', 'pc', 39, 17990),
  ('3741991', 'Dish Cloths & Dish Towels', 'Home & Kitchen > Kitchen & Dining > Kitchen & Table Linens > Dish Cloths & Dish Towels', 'Home & Kitchen', 'kitchen', 40, 16195),
  ('2475896011', 'Keyrings, Keychains & Charms', 'Clothing, Shoes & Jewelry > Women > Accessories > Keyrings, Keychains & Charms', 'Clothing, Shoes & Jewelry', 'fashion', 41, 15731),
  ('1040658', 'Clothing', 'Clothing, Shoes & Jewelry > Men > Clothing', 'Clothing, Shoes & Jewelry', 'fashion', 42, 15667),
  ('2474937011', 'Accessories', 'Clothing, Shoes & Jewelry > Men > Accessories', 'Clothing, Shoes & Jewelry', 'fashion', 43, 15565),
  ('3254608011', 'Decorative Jars', 'Home & Kitchen > Home Décor Products > Home Décor Accents > Decorative Accessories > Decorative Jars', 'Home & Kitchen', 'home-garden', 44, 14886),
  ('1069454', 'Calendars, Planners & Personal Organizers', 'Office Products > Office & School Supplies > Calendars, Planners & Personal Organizers', 'Office Products', 'office-products', 45, 14695),
  ('13679381', 'Seasonal Décor', 'Home & Kitchen > Seasonal Décor', 'Home & Kitchen', 'home-garden', 46, 14458),
  ('1044544', 'T-Shirts', 'Clothing, Shoes & Jewelry > Women > Clothing > Tops, Tees & Blouses > T-Shirts', 'Clothing, Shoes & Jewelry', 'fashion', 47, 14182),
  ('3732341', 'Throw Pillow Covers', 'Home & Kitchen > Bedding > Decorative Pillows, Inserts & Covers > Throw Pillow Covers', 'Home & Kitchen', 'home-garden', 48, 14051),
  ('1045624', 'T-Shirts', 'Clothing, Shoes & Jewelry > Men > Clothing > Shirts > T-Shirts', 'Clothing, Shoes & Jewelry', 'fashion', 49, 13969),
  ('8841480011', 'Travel & To-Go Food Containers', 'Home & Kitchen > Kitchen & Dining > Storage & Organization > Travel & To-Go Food Containers', 'Home & Kitchen', 'kitchen', 50, 13453),
  ('289863', 'Cutting Boards', 'Home & Kitchen > Kitchen & Dining > Kitchen Utensils & Gadgets > Cutting Boards, Mats & Sets > Cutting Boards', 'Home & Kitchen', 'kitchen', 51, 12941),
  ('12659354011', 'Ornaments', 'Home & Kitchen > Seasonal Décor > Ornaments', 'Home & Kitchen', 'home-garden', 52, 12361),
  ('166057011', 'Arts & Crafts', 'Toys & Games > Arts & Crafts', 'Toys & Games', 'toys-and-games', 53, 11893),
  ('404456011', 'Lamps & Lighting', 'Home & Kitchen > Home Décor Products > Kids'' Room Décor > Lamps & Lighting', 'Home & Kitchen', 'home-garden', 54, 11342),
  ('1297017011', 'Self-Stick Notes', 'Office Products > Office & School Supplies > Paper > Notebooks & Writing Pads > Self-Stick Notes', 'Office Products', 'office-products', 55, 10883),
  ('1069474', 'Wall Calendars', 'Office Products > Office & School Supplies > Calendars, Planners & Personal Organizers > Wall Calendars', 'Office Products', 'office-products', 56, 10856),
  ('16175659011', 'Pendants, Drops & Finials', 'Home & Kitchen > Seasonal Décor > Ornaments > Pendants, Drops & Finials', 'Home & Kitchen', 'home-garden', 57, 10090),
  ('3386071', 'Fan Shop', 'Sports & Outdoors > Fan Shop', 'Sports & Outdoors', 'sporting-goods', 58, 10083),
  ('16282131', 'Bookmarks', 'Office Products > Office & School Supplies > Book Covers & Book Accessories > Bookmarks', 'Office Products', 'office-products', 59, 9752),
  ('676735011', 'Stickers', 'Toys & Games > Arts & Crafts > Stickers', 'Toys & Games', 'toys-and-games', 60, 9443),
  ('21613420011', 'Insulated Beverage Containers', 'Home & Kitchen > Kitchen & Dining > Storage & Organization > Thermoses > Insulated Beverage Containers', 'Home & Kitchen', 'kitchen', 61, 9259),
  ('21613423011', 'Tumblers', 'Home & Kitchen > Kitchen & Dining > Storage & Organization > Thermoses > Insulated Beverage Containers > Tumblers', 'Home & Kitchen', 'kitchen', 62, 8278),
  ('2474954011', 'Hats & Caps', 'Clothing, Shoes & Jewelry > Men > Accessories > Hats & Caps', 'Clothing, Shoes & Jewelry', 'fashion', 63, 7936),
  ('374892011', 'Ornaments', 'Sports & Outdoors > Fan Shop > Home & Kitchen > Décor > Ornaments', 'Sports & Outdoors', 'sporting-goods', 64, 7306),
  ('1252210011', 'Reusable Grocery Bags', 'Home & Kitchen > Kitchen & Dining > Storage & Organization > Travel & To-Go Food Containers > Reusable Grocery Bags', 'Home & Kitchen', 'kitchen', 65, 7288),
  ('2475889011', 'Keyrings & Keychains', 'Clothing, Shoes & Jewelry > Men > Accessories > Keyrings & Keychains', 'Clothing, Shoes & Jewelry', 'fashion', 66, 7279),
  ('490755011', 'Hardcover Executive Notebooks', 'Office Products > Office & School Supplies > Paper > Notebooks & Writing Pads > Hardcover Executive Notebooks', 'Office Products', 'office-products', 67, 7224),
  ('723463011', 'Greeting Cards', 'Office Products > Office & School Supplies > Paper > Cards & Card Stock > Greeting Cards', 'Office Products', 'office-products', 68, 6825),
  ('6156513011', 'Ballpoint Pens', 'Office Products > Office & School Supplies > Writing & Correction Supplies > Pens & Refills > Ballpoint Pens', 'Office Products', 'office-products', 69, 6756),
  ('490757011', 'Spiral Notebooks', 'Office Products > Office & School Supplies > Paper > Notebooks & Writing Pads > Spiral Notebooks', 'Office Products', 'office-products', 70, 6279),
  ('678543011', 'Thermocoolers', 'Home & Kitchen > Kitchen & Dining > Storage & Organization > Travel & To-Go Food Containers > Thermocoolers', 'Home & Kitchen', 'kitchen', 71, 6165),
  ('9056938011', 'Socks', 'Clothing, Shoes & Jewelry > Novelty & More > Clothing > Novelty > Women > Socks & Hosiery > Socks', 'Clothing, Shoes & Jewelry', 'fashion', 72, 6153),
  ('9056984011', 'Keychains', 'Clothing, Shoes & Jewelry > Novelty & More > Clothing > Novelty > Women > Accessories > Keychains', 'Clothing, Shoes & Jewelry', 'fashion', 73, 6031),
  ('3395091', 'Sports Water Bottles', 'Sports & Outdoors > Sports & Outdoor Recreation Accessories > Sports Water Bottles', 'Sports & Outdoors', 'sporting-goods', 74, 5545),
  ('490540011', 'Labels, Indexes & Stamps', 'Office Products > Office & School Supplies > Labels, Indexes & Stamps', 'Office Products', 'office-products', 75, 5474),
  ('668145011', 'Aprons', 'Home & Kitchen > Kitchen & Dining > Kitchen & Table Linens > Aprons', 'Home & Kitchen', 'kitchen', 76, 5290),
  ('367142011', 'Coffee Cups & Mugs', 'Home & Kitchen > Kitchen & Dining > Dining & Entertaining > Glassware & Drinkware > Cups, Mugs, & Saucers > Coffee Cups & Mugs', 'Home & Kitchen', 'kitchen', 77, 5286),
  ('328182011', 'Power & Hand Tools', 'Tools & Home Improvement > Power & Hand Tools', 'Tools & Home Improvement', 'hi', 78, 5123),
  ('14008381', 'Suncatchers', 'Patio, Lawn & Garden > Outdoor Décor > Garden Sculptures & Statues > Suncatchers', 'Patio, Lawn & Garden', 'lawn-garden', 79, 5104),
  ('551238', 'Hand Tools', 'Tools & Home Improvement > Power & Hand Tools > Hand Tools', 'Tools & Home Improvement', 'hi', 80, 5023),
  ('3737161', 'Refrigerator Magnets', 'Home & Kitchen > Kitchen & Dining > Kitchen Utensils & Gadgets > Kitchen Accessories > Refrigerator Magnets', 'Home & Kitchen', 'kitchen', 81, 4916),
  ('9057012011', 'Accessories', 'Clothing, Shoes & Jewelry > Novelty & More > Clothing > Novelty > Men > Accessories', 'Clothing, Shoes & Jewelry', 'fashion', 82, 4897),
  ('9056928011', 'Hoodies', 'Clothing, Shoes & Jewelry > Novelty & More > Clothing > Novelty > Women > Hoodies', 'Clothing, Shoes & Jewelry', 'fashion', 83, 4556),
  ('498924', 'Coasters', 'Home & Kitchen > Kitchen & Dining > Dining & Entertaining > Bar Tools & Drinkware > Bar Tools > Coasters', 'Home & Kitchen', 'kitchen', 84, 4530),
  ('16439841', 'Cooking Utensils', 'Home & Kitchen > Kitchen & Dining > Kitchen Utensils & Gadgets > Cooking Utensils', 'Home & Kitchen', 'kitchen', 85, 4528),
  ('3743851', 'Jewelry Boxes & Organizers', 'Clothing, Shoes & Jewelry > Shoe, Jewelry & Watch Accessories > Jewelry Accessories > Jewelry Boxes & Organizers', 'Clothing, Shoes & Jewelry', 'fashion', 86, 4193),
  ('3736531', 'Novelty Lighting', 'Tools & Home Improvement > Lighting & Ceiling Fans > Novelty Lighting', 'Tools & Home Improvement', 'hi', 87, 4145),
  ('16350351', 'Jewelry Trays', 'Clothing, Shoes & Jewelry > Shoe, Jewelry & Watch Accessories > Jewelry Accessories > Jewelry Boxes & Organizers > Jewelry Trays', 'Clothing, Shoes & Jewelry', 'fashion', 88, 3843),
  ('15743631', 'Handbags & Wallets', 'Clothing, Shoes & Jewelry > Women > Handbags & Wallets', 'Clothing, Shoes & Jewelry', 'fashion', 89, 3493),
  ('3732181', 'Bed Blankets', 'Home & Kitchen > Bedding > Blankets & Throws > Bed Blankets', 'Home & Kitchen', 'home-garden', 90, 3374),
  ('9057027011', 'Baseball Caps', 'Clothing, Shoes & Jewelry > Novelty & More > Clothing > Novelty > Men > Accessories > Hats & Caps > Baseball Caps', 'Clothing, Shoes & Jewelry', 'fashion', 91, 3237),
  ('3734531', 'Specialty Candles', 'Home & Kitchen > Home Décor Products > Candles & Holders > Candles > Specialty Candles', 'Home & Kitchen', 'home-garden', 92, 3010)
ON CONFLICT (node_id) DO NOTHING;

-- 11/12/2026 (người dùng yêu cầu): tạm dừng quét lại hằng tuần các ngách ornament — nhường máy quét cho New Releases.
-- Bật lại: trang Quản lý quét / Danh sách ngách → Chạy lại (active = TRUE).
UPDATE niche_watch_items SET active = FALSE WHERE product_type = 'ornament' AND active;
