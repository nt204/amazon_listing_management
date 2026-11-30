from html import escape
from pathlib import Path

import fitz


def add_pages(doc, sections):
    bookmarks = []
    for eyebrow, title, blocks in sections:
        page = doc.new_page(width=841.92, height=594.96)
        bookmarks.append((page.number + 1, title))
        body = "".join(
            f"<h2>{escape(heading)}</h2><p>{escape(detail)}</p>"
            for heading, detail in blocks
        )
        spare, scale = page.insert_htmlbox(
            (44, 44, 797, 551),
            f"<small>{escape(eyebrow)}</small><h1>{escape(title)}</h1>{body}",
            css="""
                body {font-family:sans-serif;color:#172338;font-size:14pt}
                small {color:#294aa1;font-weight:bold}
                h1 {font-size:29pt;margin:8pt 0 21pt}
                h2 {font-size:16pt;color:#294aa1;margin:15pt 0 4pt}
                p {margin:0;line-height:1.4}
            """,
            scale_low=1,
        )
        assert spare >= 0 and scale == 1, title
    return bookmarks


ACCOUNTING = [
    ("KẾ TOÁN · ĐỌC BÁO CÁO", "Chọn báo cáo và đối chiếu lợi nhuận", [
        ("Bắt đầu ở Dashboard", "Chọn Store và khoảng ngày, rồi xem mốc Cập nhật đến. Revenue là doanh thu, Quantity là số lượng và Profit là lợi nhuận. Khi so sánh, giữ cùng Store, kênh bán và số ngày đã có dữ liệu."),
        ("Dùng Day, Week và Month theo mục đích", "Day giúp tìm ngày biến động và rà các khoản phí theo FBA hoặc FBM. Week giúp xem kết quả cả tuần và nên đọc kèm khoảng ngày hiển thị. Month giúp tra một SKU qua từng tháng và đối chiếu số bán, giá vốn và lợi nhuận theo kênh."),
        ("Ví dụ khi doanh thu tăng mà lợi nhuận giảm", "Trong Financials → Day, giữ nguyên Store và mở đúng kênh. Tìm ngày Profit giảm, bật thêm cột phí qua Tùy chỉnh cột, rồi đối chiếu chi phí quảng cáo, phí Amazon, hoàn trả và giá vốn theo các cột có dữ liệu. Mở Month để khoanh vùng SKU nếu biến động kéo dài."),
    ]),
    ("KẾ TOÁN · ĐỐI CHIẾU HÀNG", "Từ SKU đến lô hàng, tồn kho và giá vốn", [
        ("1. Xác định đúng sản phẩm và lô", "Trong Inventory → Bảng Mã, lấy SKU và ASIN của đúng Store. Mở Chi Tiết Đi Hàng, tìm theo SKU hoặc tên lô, rồi lấy Shipment ID để phân biệt các lần gửi cùng một SKU."),
        ("2. Rà chênh lệch nhận hàng", "Mở Check Shipment, tìm theo Shipment ID và đối chiếu lượng dự kiến với lượng Amazon ghi nhận. Nếu thấy Discrepancy, kiểm tra Amazon còn đang nhận hàng hay đã cập nhật xong. Dùng Đồng bộ Đi Hàng khi cần đưa kết quả về Chi Tiết Đi Hàng."),
        ("3. Kiểm tra tồn và giá vốn riêng", "Trong Tồn kho, đọc Inventory (FBA), AWD và Total (AMAZON) theo đúng SKU. Khi rà lợi nhuận tháng, mở Basecost Tháng, chọn đúng năm và SKU. Trước khi dùng Tự động tính Base Cost, kiểm tra số đầu kỳ và các lô đi hàng có đủ dữ liệu."),
    ]),
    ("KẾ TOÁN · DỮ LIỆU VÀ MỤC TIÊU", "Xử lý số liệu thiếu và theo dõi KPI", [
        ("Khi báo cáo thiếu ngày hoặc thiếu SKU", "Kiểm tra lần lượt quyền xem Store, khoảng ngày, kênh FBA/FBM và mốc cập nhật. Trong SKU Testing, rà thêm năm listing và bộ lọc SKU. Nếu nguồn chưa có dữ liệu, ghi lại Store, kỳ, báo cáo và SKU để người phụ trách kiểm tra."),
        ("Dùng System Admin theo quyền", "Stores để tra cấu hình Store. Import dùng khi cần nạp dữ liệu nguồn. Trước khi nhập, xác nhận đúng Store, loại báo cáo và kỳ của file. Sau khi xử lý, mở lại báo cáo liên quan và kiểm tra vài ngày hoặc SKU đã biết."),
        ("Phân biệt Payout Amount và Profit", "Payout Amount phục vụ đối chiếu khoản Amazon thanh toán theo kỳ. Profit phục vụ đánh giá kết quả kinh doanh. Khi đối chiếu payout, dùng đúng Store và kỳ thanh toán rồi so với chứng từ tương ứng."),
        ("Đọc KPI kinh doanh", "Mở Tổng quan tháng để so mục tiêu với thực tế theo Store. Mở Mục tiêu tuần để theo dõi chỉ tiêu theo team. Khi kỳ đang chạy, kiểm tra dữ liệu đã cập nhật đến ngày nào trước khi đánh giá tiến độ."),
    ]),
]

FULFILL = [
    ("FULFILL · THIẾT LẬP", "Chuẩn bị SKU và nhà cung cấp", [
        ("Mở Accounting → Fulfill", "Tài khoản có quyền Fulfill sẽ thấy mục này trên menu. Dùng Shipment Lots để tạo và tra lô, SKU Master để tra thông tin sản phẩm, Suppliers để quản lý danh sách nhà cung cấp."),
        ("Kiểm tra SKU Master theo Store", "Chọn Store và tìm SKU. Đối chiếu mã sản phẩm, FNSKU và các thông tin sản xuất có trên dòng SKU. Nếu SKU chưa xuất hiện khi tạo lô, kiểm tra lại Store và SKU Master trước khi lập yêu cầu."),
        ("Kiểm tra Suppliers trước khi tạo lô", "Xác nhận nhà cung cấp và tên hiển thị dùng cho lô. Nếu nhà cung cấp dùng cổng riêng, kiểm tra quyền truy cập và phạm vi lô với người quản trị."),
    ]),
    ("FULFILL · TẠO LÔ", "Tạo Shipment Request", [
        ("1. Mở biểu mẫu", "Trong Shipment Lots, bấm New Shipment Request. Chọn đúng Store để tải SKU Master. Điền tên lô và các thông tin lô, rồi kiểm tra nhà cung cấp trước khi lưu."),
        ("2. Thêm SKU và số lượng", "Tìm từng mã bằng Add SKU hoặc dán nhiều dòng SKU và số lượng trong Or paste rows of SKUs and quantities. Rà mã và số lượng theo từng dòng trước khi gửi yêu cầu."),
        ("3. Kiểm tra lô trùng và xác nhận", "Nếu hệ thống báo tên lô đã tồn tại, các SKU mới sẽ được thêm vào lô đó. Kiểm tra tên lô để tránh thêm vào nhầm lô. Sau khi lưu, tìm lại lô trong Lot list và đối chiếu tổng SKU và Units."),
    ]),
    ("FULFILL · THEO DÕI VÀ BÀN GIAO", "Tra lô, cập nhật và xuất Excel", [
        ("Tìm lô trong Lot list", "Tìm theo tên lô, SKU hoặc Shipment ID. Kiểm tra bộ lọc tháng nếu kết quả rỗng. Mở đúng lô và rà Supplier, trạng thái, tổng SKU và tổng Units."),
        ("Cập nhật và gửi bảng cho nhà cung cấp", "Trong chi tiết lô, tài khoản có quyền sửa dùng Save changes để lưu. Dùng Download supplier Excel để lấy bảng bàn giao. Trước khi gửi file, kiểm tra lại nhà cung cấp, SKU và số lượng trong file. Nhà cung cấp có thể dùng Download Excel trên cổng riêng khi được cấp quyền."),
        ("Đọc chi phí và theo dõi nhận hàng", "Shipment Lots hiển thị Production cost theo tháng và Outstanding theo khoảng tháng. Kiểm tra kỳ khi đối chiếu chi phí. Khi cần xác minh số Amazon đã nhận, dùng Inventory → Check Shipment và tra Shipment ID tương ứng."),
    ]),
]


def add_fulfill_screens(doc):
    root = Path(__file__).resolve().parent
    screens = [
        ("lots", "Shipment Lots · Danh sách lô", [
            "Tìm theo tên lô, SKU hoặc Shipment ID. Dùng bộ lọc tháng, Store, nhà cung cấp, thanh toán và trạng thái để thu hẹp kết quả.",
            "Production cost hiển thị chi phí sản xuất theo tháng. Outstanding là số tiền còn phải trả trong khoảng tháng đang chọn.",
            "Bấm tên lô để xem chi tiết hoặc chọn New Shipment Request để tạo lô.",
        ]),
        ("create", "New Shipment Request · Tạo lô", [
            "Chọn Store, điền nhà cung cấp, ngày yêu cầu và kiểm tra tên lô trước khi lưu.",
            "Dùng Add SKU để tìm từng mã hoặc dán nhiều dòng SKU và số lượng. Rà số lượng từng dòng trước khi xác nhận.",
            "Nếu báo tên lô đã tồn tại, SKU mới sẽ được thêm vào lô đó. Kiểm tra tên lô để tránh thêm nhầm.",
        ]),
        ("detail", "Lot details · Chi tiết và bàn giao", [
            "Rà Store, Supplier, trạng thái lô và tổng SKU/Units. Kéo ngang bảng để xem thêm các nhóm cột vận chuyển và nhận hàng.",
            "Nếu có quyền chỉnh sửa, cập nhật thông tin rồi bấm Save changes. Dùng Download supplier Excel để tải bảng giao cho nhà cung cấp.",
            "Đối chiếu Shipment ID trong Accounting → Inventory → Check Shipment khi cần xác minh số Amazon nhận.",
        ]),
        ("sku", "SKU Master · Danh mục sản phẩm", [
            "Chọn Store, tìm SKU hoặc mã Amazon và dùng bộ lọc Status để thu hẹp danh sách.",
            "Đối chiếu SKU, ASIN, FNSKU và loại sản phẩm trước khi lập yêu cầu. Nếu Add SKU không có mã cần dùng, kiểm tra Store và SKU Master.",
        ]),
        ("suppliers", "Suppliers · Tài khoản nhà cung cấp", [
            "Accounts hiển thị các tài khoản được cấp quyền. Suppliers in Chi tiết đi hàng giúp tra tên nhà cung cấp dùng trong dữ liệu lô.",
            "Người quản lý dùng Add account để thêm tài khoản và gán đúng tên nhà cung cấp. Tài khoản xưởng chỉ xem được các lô thuộc nhà cung cấp được gán.",
        ]),
    ]
    bookmarks = []
    for number, (key, title, steps) in enumerate(screens, 1):
        page = doc.new_page(width=841.92, height=594.96)
        bookmarks.append((page.number + 1, title))
        page.draw_rect(fitz.Rect(0, 0, page.rect.width, 108), color=None, fill=(0.05, 0.20, 0.24))
        title_html = f"<small>FULFILL / {number:02d}</small><h1>{escape(title)}</h1>"
        assert page.insert_htmlbox(
            (38, 18, 804, 100), title_html,
            css="body{font-family:sans-serif;color:white}small{font-size:12pt;color:#bcf4e8}h1{font-size:29pt;margin:6pt 0}",
            scale_low=1,
        )[0] >= 0
        page.insert_image(fitz.Rect(38, 120, 804, 420), filename=str(root / f"fulfill-{key}.png"))
        steps_html = "<small>Ảnh giao diện với dữ liệu minh họa</small><ol>" + "".join(
            f"<li>{escape(step)}</li>" for step in steps
        ) + "</ol>"
        assert page.insert_htmlbox(
            (38, 428, 804, 581), steps_html,
            css="body{font-family:sans-serif;color:#172338;font-size:14pt}small{color:#45616a}ol{margin:6pt 0;padding-left:26pt}li{margin:0 0 5pt}",
            scale_low=1,
        )[0] >= 0, title
    return bookmarks
