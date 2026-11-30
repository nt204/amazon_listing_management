from pathlib import Path
import html
import json

root = Path(__file__).resolve().parent
sections = [
    ("accounting-menu", "Kế toán", "Mở Accounting ở menu bên trái, rồi chọn màn hình theo việc cần làm. Ảnh sử dụng dữ liệu demo.", [
        "Dashboard để xem nhanh doanh thu, lợi nhuận và tình hình các Store.",
        "Inventory để tra SKU, lô hàng, giá vốn và tồn kho.",
        "Financials để xem số theo ngày, tuần hoặc tháng.",
        "SKU Testing để xem kết quả kinh doanh theo SKU.",
        "KPI kinh doanh để theo dõi mức đạt mục tiêu.",
    ], "Nếu thiếu một mục hoặc Store, kiểm tra quyền xem của tài khoản."),
    ("dashboard", "1. Xem nhanh kết quả kinh doanh", "", [
        "Bấm All, mở mục Store rồi chọn Store cần xem.",
        "Bấm ô ngày và chọn khoảng thời gian. Xem dòng «Cập nhật đến» trước khi đọc kết quả.",
        "Bấm So sánh rồi chọn Năm trước để đối chiếu cùng kỳ. Đọc Revenue (doanh thu) và Profit (lợi nhuận) của kỳ đang xem.",
    ], "Khi đối chiếu, dùng cùng Store và kênh. Nếu kỳ hiện tại chưa có đủ ngày, kiểm tra phạm vi ngày ở cả hai kỳ."),
    ("inventory", "2. Tra SKU và theo dõi hàng", "", [
        "Chọn Store cần xem.",
        "Bấm Bảng Mã để tìm SKU, ASIN và thông tin sản phẩm.",
        "Bấm Chi Tiết Đi Hàng để xem số lượng gửi và thông tin từng lô.",
        "Bấm Check Shipment để đối chiếu tình trạng Amazon nhận hàng.",
        "Bấm Basecost Tháng để xem giá vốn từng tháng.",
    ], "Cùng một SKU có thể xuất hiện ở nhiều lô. Dùng Shipment ID để tra đúng lô."),
    ("inbound", "2.1. Xem hoặc bổ sung lô đi hàng", "Trong Inventory, mở Chi Tiết Đi Hàng.", [
        "Bấm Thêm Lô Hàng để ghi một lô. Rà lại SKU, số lượng, Shipment ID và các ngày đã có trước khi lưu.",
        "Bấm Nhập Đi Hàng khi cần nhập nhiều dòng từ file. Kiểm tra Store và nội dung file trước khi xác nhận.",
        "Dùng ô tìm để tra theo tên lô, mã SKU hoặc Shipment ID.",
    ], "Nếu chưa có Shipment ID, để trống và bổ sung khi có mã thật."),
    ("shipment", "2.2. Đối chiếu Amazon nhận hàng", "Trong Inventory, mở Check Shipment.", [
        "Bấm Nhập Check Shipment để cập nhật từ file của đúng Store.",
        "Bấm Đồng bộ Đi Hàng khi cần đưa kết quả đối chiếu về Chi Tiết Đi Hàng.",
        "Tìm Shipment ID, rồi kiểm tra số lượng dự kiến, số Amazon ghi nhận và cột Discrepancy.",
    ], "Đối chiếu mã lô, thời điểm cập nhật và trạng thái Amazon trước khi kết luận có thiếu hàng."),
    ("basecost", "2.3. Xem giá vốn theo tháng", "Trong Inventory, mở Basecost Tháng. Kiểm tra năm và tìm đúng SKU.", [
        "Bấm Tự động tính Base Cost khi cần tính lại. Kiểm tra dữ liệu đầu kỳ và các lô đi hàng trước khi chạy.",
        "Bấm Xuất Excel để tải bảng về đối chiếu.",
    ], "Rà lại Store, năm và các tháng có giá vốn thay đổi trước khi dùng số cho báo cáo."),
    ("stock", "2.4. Xem số tồn kho", "", [
        "Bấm Tồn kho trong Inventory.",
        "Nhập SKU, ASIN hoặc loại sản phẩm. Đọc Inventory (FBA), AWD và Total (AMAZON) của đúng dòng.",
        "Bấm Xuất Excel nếu cần tải bảng để đối chiếu.",
    ], "Nếu cột tồn Amazon trống, kiểm tra ngày dữ liệu và báo cáo tồn đã có cho Store."),
    ("forecast", "2.5. Xem ngày dự kiến hết hàng", "Trong bảng Tồn kho, kéo ngang sang phải đến cột cuối.", [
        "Đọc Ngày dự kiến hết hàng của SKU. Hệ thống ước tính dựa vào lượng tồn hiện tại và tốc độ bán FBA bình quân mỗi ngày trong tối đa 365 ngày gần nhất.",
    ], "Dự báo dùng dữ liệu tồn mới nhất. Ô trống có thể do thiếu dữ liệu, chưa có lượt bán hoặc ngày dự kiến nằm ngoài 365 ngày."),
    ("day", "3.1. Financials theo ngày", "", [
        "Bấm Day dưới Financials.",
        "Chọn Store và kiểm tra tab FBA hoặc FBM đang xem.",
        "Chọn khoảng ngày, rồi đọc Revenue, Quantity, Profit và các khoản phí.",
        "Bấm Tùy chỉnh cột để hiện những cột cần đối chiếu.",
    ], "Nếu có cột Tăng trưởng, đối chiếu Profit với kỳ so sánh. Profit tăng thì tăng trưởng dương, Profit giảm thì tăng trưởng âm."),
    ("week", "3.2. Financials theo tuần", "", [
        "Bấm Week dưới Financials.",
        "Mở Chọn tuần, rồi chọn tuần cần xem. Kiểm tra Store và khoảng ngày được ghi trên màn hình.",
        "Bấm Làm mới khi cần lấy số liệu cập nhật.",
    ], "Tuần đang chạy có thể mới có số đến một ngày giữa tuần. Xem mốc cập nhật trước khi so sánh với tuần đã kết thúc."),
    ("month", "3.3. Financials theo tháng", "", [
        "Bấm Month dưới Financials.",
        "Chọn Store cần xem.",
        "Chọn tháng, rồi tra SKU để đối chiếu số bán, chi phí và lợi nhuận.",
    ], "Khi so sánh giữa hai tháng, kiểm tra cùng Store, cùng SKU và cùng kênh."),
    ("testing", "4. Xem kết quả SKU Testing", "", [
        "Chọn Store rồi chọn năm listing cần xem.",
        "Bấm Tổng quan tháng để xem kết quả theo nhóm.",
        "Bấm SKU Testing để mở danh sách SKU. Tìm mã cần xem, rồi đối chiếu doanh thu và lợi nhuận theo tháng.",
    ], "Nếu chưa thấy SKU, kiểm tra năm listing và các bộ lọc đang bật."),
    ("kpi", "5. Theo dõi KPI kinh doanh", "", [
        "Bấm Tổng quan tháng để xem mục tiêu và kết quả của tháng theo Store.",
        "Bấm Mục tiêu tuần để xem chỉ tiêu theo tuần của team.",
    ], "Trước khi đọc mức đạt, kiểm tra Store và kỳ đang xem. Chỉ cập nhật mục tiêu khi có quyền và đã xác nhận chỉ tiêu với team."),
]

e = html.escape
blocks = []
for key, title, intro, steps, note in sections:
    manifest = json.loads((root / "actions" / key / "manifest.json").read_text())
    assert [box["number"] for box in manifest["boxes"]] == list(range(1, len(steps) + 1)), key
    instructions = "".join(f"<li>{e(step)}</li>" for step in steps)
    blocks.append(f"""
<section><h1>{e(title)}</h1><p>{e(intro)}</p>
<img src="actions/{key}/crop.png" alt="{e(title)}">
<ol>{instructions}</ol><aside><strong>Lưu ý</strong><br>{e(note)}</aside></section>""")

(root / "guide.html").write_text("""<!doctype html><html lang="vi"><meta charset="utf-8">
<title>Hướng dẫn sử dụng Kế toán</title>
<style>
@page { size: A4 landscape; margin: 13mm 15mm; }
* { box-sizing: border-box; }
body { margin: 0; font: 14px/1.42 Arial, sans-serif; color: #172338; }
section + section { break-before: page; }
h1 { margin: 0 0 7px; font-size: 27px; }
p { margin: 0 0 9px; }
p:empty { display: none; }
img { display: block; width: 100%; max-height: 412px; object-fit: contain; object-position: left; border: 1px solid #d2dce9; border-radius: 7px; }
ol { margin: 12px 0; padding-left: 24px; }
li { padding: 2px 0 2px 4px; }
li::marker { color: #a51a22; font-weight: bold; }
aside { background: #fff6dd; padding: 9px 12px; border-radius: 6px; }
</style><body>""" + "".join(blocks) + "</body></html>")

if "--bookmark" in __import__("sys").argv:
    import fitz

    pdf = root / "HUONG_DAN_KE_TOAN.pdf"
    with fitz.open(pdf) as guide:
        assert len(guide) == len(sections)
        for page, (_, title, *_) in zip(guide, sections, strict=True):
            assert title in page.get_text(), title
            assert page.get_images(), title
        guide.set_toc([
            [1, "Chọn màn hình Kế toán", 1],
            [1, "Dashboard", 2],
            [1, "Inventory", 3],
            [2, "Lô đi hàng", 4],
            [2, "Check Shipment", 5],
            [2, "Basecost Tháng", 6],
            [2, "Tồn kho", 7],
            [2, "Ngày dự kiến hết hàng", 8],
            [1, "Financials", 9],
            [2, "Theo ngày", 9],
            [2, "Theo tuần", 10],
            [2, "Theo tháng", 11],
            [1, "SKU Testing", 12],
            [1, "KPI kinh doanh", 13],
        ])
        guide.saveIncr()
