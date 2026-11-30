import { chromium } from "playwright-core";
import { captureStep } from "../listing-guide/capture-step.mjs";
const browser = await chromium.launch({executablePath:"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"});
const page = await browser.newPage({viewport:{width:1440,height:1000}, reducedMotion:"reduce"});
const store = {id:"demo", name:"STORE DEMO", marketplace:"US", team:"FBA 1", status:"active"};
const period = {startDate:"2026-11-01",endDate:"2026-11-26"};
const current = {revenue:480, quantity:30, orders:28, profit:120, netProfit:110, adsFee:65, basecost:125, amazonFee:85, tax:12, promotion:0, returnCost:0, revenueAds:260, clicks:200,days:1,serviceCost:10,margin:.25,netMargin:.2292,roi:.96,tacos:.1354,acos:.25};
const sampleSku = {id:"sku-demo",store_id:store.id,sku:"DEMO-001",asin:"B0DEMO0001",product_type:"Ornament",brand:store.name,status:"Phát triển"};
const sampleDate = "2026-11-23";
const sampleLot = {store_id:store.id, shipment_id:"FBA-DEMO-001", created_at:sampleDate,updated_at:sampleDate,brand:store.name};
const daily = {id:sampleDate,date:sampleDate,week:"W48",month:"THÁNG 11",...current,
  ads_fee:65,amazon_fee:85,thue:12,return_cost:0,net_profit:110,balance:100,roi:96,tacos:13.54,acos:25,
  margin:25,margin_pre_ads:38.54,profit_per_item:4,revenue_ads:260,quantity_ads:15};
page.on("pageerror", error => console.error(error.message, error.stack?.split("\n").slice(1,3).join(" ")));
await page.route("**/api/**", route => {
 const path = new URL(route.request().url()).pathname;
 const withItems = (...items) => ({items,total:items.length,page:1,limit:50});
 const fallback = {success:true,data:[],items:[],stores:[store],total:0};
 const fixtures = {
  "/api/accounting/dashboard": {latestDate:period.endDate, period, previousPeriod:null, stores:[store], current, previous:null, daily:[{key:sampleDate,...current}], monthly:[{key:"2026-11",...current}], byStore:[], days:[{date:sampleDate,...current}], trendStartDate:"2026-01-01",monthlyCompareShift:0},
  "/api/accounting/financials/kpi": {period:"2026-11", periods:{prev:"2026-10",cur:"2026-11",next:"2026-12",ly:"2025-11",lyNext:"2025-12"},sources:{},skus:[],historyYears:[],note:null},
  "/api/accounting/dashboard/top-products": {channels:[]},
  "/api/accounting/financials/weekly-report": {week:{...period,label:"Tuần demo",days:7},dataThrough:period.endDate,days:7,brands:[],stock:[]},
  "/api/accounting/inventory/sku-master": withItems(sampleSku),
  "/api/accounting/inventory/inbound-shipments": withItems({...sampleSku,...sampleLot,id:"lot-demo",sku_id:sampleSku.id,ten_lo_hang:"Lô demo tháng 11",quantity:50,line_ship:"SEA",ngay_request:sampleDate,base_cost_per_unit:2.4,so_luong_amazon_nhan:48,discrepancy:-2,trang_thai:"Phát triển"}),
  "/api/accounting/inventory/check-shipments": withItems({...sampleLot,id:"shipment-demo",shipment_name:"Lô demo tháng 11",units_expected:50,units_located:48,discrepancy:-2,status:"Receiving",ship_to:"DEMO"}),
  "/api/accounting/financials/fba-daily": withItems(daily),
  "/api/accounting/inventory/ton": {year:2026,stockDate:sampleDate,rows:[{...sampleSku,ton_dau_nam:30,sl_di_hang:50,luong_ban:55,ton:25,fba_total:20,awd_total:5,total_amazon:25,gtri_ton:60,stockout_date:"2026-12-20"}]},
  "/api/accounting/inventory/sheet-links": {links:[]},
  "/api/accounting/inventory/field-settings": {settings:[]},
  "/api/accounting/inventory/options": {sku:{},inbound:{}},
  "/api/accounting/financials/kqkd": {items:[], rows:[], months:[]},
 };
 return route.fulfill({json:fixtures[path] ?? fallback});
});
const btn = name => page.getByRole("button",{name, exact:typeof name==="string"});
const shot = (name, entries) => captureStep(page,new URL("./actions/"+name+"/",import.meta.url),entries);
const box = (n,name) => [n,btn(name),typeof name==="string" ? new RegExp(name,"i") : new RegExp(name.source.replace(/\$$/, ""),name.flags),"below-right"];
try {
 await page.goto("http://localhost:2411/?view=accounting");
 await btn("Inventory").waitFor({timeout:18000});
 await page.addStyleTag({content:'nextjs-portal, button[aria-label^="Mở menu tài khoản"] { visibility: hidden !important; } *, *::before, *::after { animation-duration: 0s !important; transition-duration: 0s !important; }'});
 const nav = name => page.getByRole("navigation").getByRole("button",{name,exact:true});
 const navBox = (n,name) => [n,nav(name),new RegExp(name),"right"];
 const control = (n,loc,expected) => [n,loc,expected,"below-right"];
 const storeBox = n => control(n,page.getByText("STORE DEMO",{exact:true}).locator("xpath=ancestor::button[1]"),/STORE DEMO/);
 const take = async (id, boxes) => {
  for(const [,loc] of boxes) await loc.waitFor({timeout:8500});
  await shot(id,boxes);
 };
 await btn("So sánh").waitFor();
 await take("accounting-menu", ["Dashboard","Inventory","Financials","SKU Testing","KPI kinh doanh"].map((name,i)=>navBox(i+1,name)));
 await take("dashboard",[box(1,"All"),box(2,/^\d{2}\/\d{2}\/\d{4} —/),box(3,"So sánh")]);
 if (process.argv.includes("--dashboard-only")) process.exitCode = 0;
 else {
 await nav("Inventory").click();
 await take("inventory",[storeBox(1),box(2,/^Bảng Mã/i),box(3,/^Chi Tiết Đi Hàng/i),box(4,/^Check Shipment/i),box(5,/^Basecost Tháng$/i)]);
 await btn(/^Chi Tiết Đi Hàng/i).click();
 await take("inbound",[box(1,"Thêm Lô Hàng"),box(2,"Nhập Đi Hàng"),control(3,page.getByPlaceholder(/Tìm lô/),/Tìm lô/)]);
 await btn(/^Check Shipment/i).click();
 await take("shipment",[box(1,"Nhập Check Shipment"),box(2,"Đồng bộ Đi Hàng"),control(3,page.getByPlaceholder(/Tìm Shipment ID/),/Tìm Shipment ID/)]);
 await btn(/^Basecost Tháng$/i).click();
 await take("basecost",[box(1,/^Tự động tính Base Cost/i),control(2,page.getByRole("link",{name:"Xuất Excel",exact:true}),/Xuất Excel/)]);
 await btn("Tồn kho").click();
 await take("stock",[box(1,"Tồn kho"),control(2,page.getByPlaceholder(/Tìm SKU, ASIN, Loại SP/),/Tìm SKU/),control(3,page.getByRole("link",{name:"Xuất Excel",exact:true}),/Xuất Excel/)]);
 const forecast = page.getByRole("columnheader",{name:/Ngày dự kiến hết hàng/});
 await forecast.scrollIntoViewIfNeeded();
 await take("forecast",[control(1,forecast,/Ngày dự kiến hết hàng/)]);
 await nav("Day").click();
 await take("day",[navBox(1,"Day"),storeBox(2),box(3,/^\d{2}\/\d{2}\/\d{4} —/),box(4,"Tùy chỉnh cột")]);
 await nav("Week").click();
 await take("week",[navBox(1,"Week"),control(2,page.getByRole("combobox",{name:"Chọn tuần"}),/Chọn tuần/),box(3,"Làm mới")]);
 await nav("Month").click();
 await take("month",[navBox(1,"Month"),storeBox(2),box(3,/^Tháng \d+\/\d{4}$/)]);
 await nav("SKU Testing").click();
 await take("testing",[storeBox(1),box(2,"Tổng quan tháng"),control(3,btn("SKU Testing").and(page.locator("button:not(.acc-sidebar-item)")),/SKU Testing/)]);
 await nav("KPI kinh doanh").click();
 await take("kpi",[box(1,"Tổng quan tháng"),box(2,/^Mục tiêu tuần$/i)]);
 }
} finally { await browser.close(); }
