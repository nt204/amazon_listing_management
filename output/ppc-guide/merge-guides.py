from pathlib import Path
import fitz

base = Path(__file__).resolve().parent
core = fitz.open(base / "HUONG_DAN_PPC_ANALYTICS.pdf")
advanced = fitz.open(base.parent / "ppc-advanced-guide/HUONG_DAN_PPC_NANG_CAO.pdf")
doc = fitz.open()
width, height = core[0].rect.br
contents = doc.new_page(width=width, height=height)
regular = "/System/Library/Fonts/Supplemental/Arial.ttf"
bold = "/System/Library/Fonts/Supplemental/Arial Bold.ttf"
contents.insert_font(fontname="Arial", fontfile=regular)
contents.insert_font(fontname="ArialBold", fontfile=bold)

groups = [
    ("Xem quảng cáo đang chạy ra sao", [
        ("Mở PPC và chọn Store", 2),
        ("Chọn thời gian và xem chỉ số", 4),
        ("Xem nhóm, chiến dịch và mục tiêu", 5),
        ("Xem khách đã gõ từ gì", 8),
        ("Xem theo SKU và so sánh hai kỳ", 10),
    ]),
    ("Kiểm tra thay đổi và xuất file", [
        ("Xem thay đổi chờ và xuất Bulk File", 12),
    ]),
    ("Phủ định, lên camp và chỉnh bid", [
        ("Mở menu các chức năng", 14),
        ("Chặn từ khách gõ · Negative Keyword", 15),
        ("Lên camp từ khóa đã có đơn · Sale KW", 18),
        ("Lên camp cho SKU mới", 20),
        ("Xem và duyệt bid đề xuất · Auto Bid", 22),
        ("Tự nhập bid mới · Manual Bid", 25),
        ("Kiểm tra khi không thấy kết quả", 26),
    ]),
]
navy = (0.08, 0.13, 0.23)
blue = (0.16, 0.29, 0.63)
pale = (0.94, 0.96, 1)
muted = (0.27, 0.34, 0.45)

def write(page, x, y, value, size, strong=False, color=navy):
    page.insert_text((x, y), value, fontsize=size,
                     fontname="ArialBold" if strong else "Arial", color=color)

write(contents, 42, 58, "NCE HUB · HƯỚNG DẪN SỬ DỤNG", 12, True, blue)
write(contents, 42, 104, "PPC Analytics", 34, True)
write(contents, 42, 135, "Bạn muốn làm gì? Bấm vào dòng tương ứng để xem ảnh và các bước.", 14, color=muted)

links = []
outline = [[1, "Mục lục", 1]]
for index, (title, entries) in enumerate(groups):
    x, y = [(42, 178), (42, 390), (434, 178)][index]
    contents.draw_rect(fitz.Rect(x, y, x + 366, y + 38), color=None, fill=pale)
    write(contents, x + 14, y + 25, f"{index + 1}. {title}", 16, True, blue)
    outline.append([1, title, entries[0][1]])
    for item, (label, page_number) in enumerate(entries, 1):
        baseline = y + 35 + 27 * item
        write(contents, x + 14, baseline, f"{index + 1}.{item}", 12, color=muted)
        write(contents, x + 49, baseline, label, 13)
        write(contents, x + 329, baseline, str(page_number), 12, color=blue)
        links.append((fitz.Rect(x + 9, baseline - 16, x + 355, baseline + 5), page_number))
        outline.append([2, label, page_number])

write(contents, 42, 520, "Cách đọc ảnh", 13, True, blue)
write(contents, 42, 542, "Nhìn số trên khung đỏ, rồi đọc bước có cùng số cạnh ảnh.", 12, color=muted)
write(contents, 42, 561, "Khi duyệt bid, kiểm tra thay đổi trong Action Queue trước khi gửi lên Amazon.", 12, color=muted)

doc.insert_pdf(core, from_page=0, to_page=9)
doc.insert_pdf(core, from_page=13, to_page=14)
doc.insert_pdf(advanced)
for rect, target in links:
    doc[0].insert_link({"kind": fitz.LINK_GOTO, "from": rect, "page": target - 1})
doc.set_toc(outline)
for page in doc:
    page.insert_font(fontname="Arial", fontfile=regular)
    write(page, width - 52, height - 13, str(page.number + 1), 9, color=muted)
doc.set_metadata({"title": "Hướng dẫn sử dụng PPC Analytics", "subject": "Xem báo cáo và tối ưu quảng cáo Amazon"})
target = base / "HUONG_DAN_PPC_ANALYTICS_DAY_DU.pdf"
doc.save(target, garbage=4, deflate=True)
with fitz.open(target) as result:
    assert len(result) == 26
    assert len(result[0].get_links()) == len(links)
    assert result.get_toc() == outline
    assert sum(len(p.get_images()) for p in result) == sum(len(p.get_images()) for p in core if p.number not in range(10, 13)) + sum(len(p.get_images()) for p in advanced)
    result[0].get_pixmap().save(base / "muc-luc.png")
