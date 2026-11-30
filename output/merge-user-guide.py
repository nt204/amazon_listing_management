from pathlib import Path
from runpy import run_path
import fitz

root = Path(__file__).resolve().parent
additions = run_path(str(root / "guide-additions.py"))
chapters = [
    ("Listing", "Tạo nội dung và tải file Excel từ thẻ Trello.",
     "listing-guide/HUONG_DAN_LISTING_DE_HIEU.pdf",
     [(1, "Mở Listing và chọn đầu vào"), (2, "Cấu hình Trello"),
      (5, "Chọn hoặc thêm Brand"), (7, "Chọn hoặc thêm template Excel"),
      (9, "Tạo Listing cho một hoặc nhiều SKU"), (11, "Tải kết quả ở cột đích"),
      (13, "Tải từ lịch sử batch"), (14, "Kiểm tra trước khi bàn giao")]),
    ("Mockup Design", "Chọn mẫu, tạo ảnh và tải ảnh mockup.",
     "mockup-guide/HUONG_DAN_MOCKUP_DESIGN.pdf",
     [(1, "Chọn mẫu và nội dung ảnh"), (2, "Cấu hình Trello"),
      (4, "Quản lý mẫu sản phẩm"), (6, "Tạo ảnh từ một thẻ"),
      (7, "Chạy nhiều thẻ"), (8, "Xem lớn và tải ảnh")]),
    ("PPC Analytics", "Xem quảng cáo, lên camp và chỉnh bid.",
     "ppc-guide/HUONG_DAN_PPC_ANALYTICS_DAY_DU.pdf", []),
    ("Kế toán", "Xem tài chính, tra lô hàng và tồn kho, theo dõi SKU và KPI.",
     "accounting-guide/HUONG_DAN_KE_TOAN.pdf", []),
    ("Fulfill", "Chuẩn bị SKU, tạo Shipment Request và bàn giao lô cho nhà cung cấp.",
     None, []),
]
font_dir = Path("/System/Library/Fonts/Supplemental")
doc = fitz.open()
page = doc.new_page(width=841.92, height=594.96)
page.insert_font(fontname="Arial", fontfile=str(font_dir / "Arial.ttf"))
page.insert_font(fontname="ArialBold", fontfile=str(font_dir / "Arial Bold.ttf"))
navy = (0.08, 0.13, 0.23)
blue = (0.16, 0.29, 0.63)
muted = (0.27, 0.34, 0.45)

def write(x, y, text, size, bold=False, color=navy):
    page.insert_text((x, y), text, fontsize=size,
                     fontname="ArialBold" if bold else "Arial", color=color)

write(44, 65, "NCE HUB", 13, True, blue)
write(44, 112, "Hướng dẫn sử dụng", 34, True)
write(44, 144, "Chọn phần bạn cần để xem các bước và ảnh khoanh đỏ.", 14, color=muted)
outline = [[1, "Mục lục chung", 1]]
labels = [{"startpage": 0, "prefix": "Mục lục"}]
links = []
chapter_starts = []
chapter_colors = [(0.15, 0.25, 0.50), (0.36, 0.17, 0.48), (0.08, 0.34, 0.28), (0.48, 0.25, 0.10)]
for number, (title, description, source, sections) in enumerate(chapters, 1):
    page_index = len(doc)
    chapter_starts.append(page_index)
    labels.append({"startpage": page_index, "prefix": f"{title} · ", "style": "D", "firstpagenum": 1})
    outline.append([1, title, page_index + 1])
    chapter_bookmarks = []
    if source:
        doc.new_page(width=841.92, height=594.96)
        with fitz.open(root / source) as chapter:
            doc.insert_pdf(chapter, links=True)
            chapter_bookmarks = chapter.get_toc()
    entries = [(2, name, page_index + local_page + 1) for local_page, name in sections]
    if not sections:
        entries = [(level + 1, name, page_index + local_page + 1) for level, name, local_page in chapter_bookmarks]
    if title == "Kế toán":
        added = additions["add_pages"](doc, additions["ACCOUNTING"])
    elif title == "Fulfill":
        added = additions["add_fulfill_screens"](doc)
    else:
        added = []
    entries.extend((2, heading, global_page) for global_page, heading in added)
    outline.extend(list(entry) for entry in entries)
    if source:
        page = doc[page_index]
        page.insert_font(fontname="Arial", fontfile=str(font_dir / "Arial.ttf"))
        page.insert_font(fontname="ArialBold", fontfile=str(font_dir / "Arial Bold.ttf"))
        color = chapter_colors[number - 1]
        page.draw_rect(fitz.Rect(0, 0, 842, 168), color=None, fill=color)
        write(44, 43, f"NCE HUB  /  CHƯƠNG {number:02d}", 13, True, (1, 1, 1))
        write(44, 101, title, 43, True, (1, 1, 1))
        write(44, 137, description, 16, color=(1, 1, 1))
        write(44, 204, "Chọn chức năng để mở hướng dẫn", 18, True, color)
        top_entries = entries if title == "Kế toán" else [entry for entry in entries if entry[0] == 2]
        rows = (len(top_entries) + 1) // 2
        assert rows <= 10, title
        for index, (level, name, destination) in enumerate(top_entries):
            x = 44 + (index // rows) * 382
            y = 220 + (index % rows) * 35
            area = fitz.Rect(x, y, x + 369, y + 30)
            page.draw_rect(area, color=None, fill=(0.94, 0.96, 0.98))
            page.insert_link({"kind": fitz.LINK_GOTO, "from": area, "page": destination - 1})
            write(x + (20 if level > 2 else 10), y + 20, name, 13, level == 2, color)
    y = 173 + (number - 1) * 78
    page = doc[0]
    box = fitz.Rect(44, y, 797, y + 65)
    page.draw_rect(box, color=None, fill=(0.94, 0.96, 1))
    write(62, y + 27, f"{number}. {title}", 20, True, blue)
    write(62, y + 50, description, 14, color=muted)
    links.append((box, page_index))

for box, target in links:
    doc[0].insert_link({"kind": fitz.LINK_GOTO, "from": box, "page": target})
doc.set_toc(outline)
doc.set_page_labels(labels)
doc.set_metadata({"title": "Hướng dẫn sử dụng NCE Hub"})
target = root / "HUONG_DAN_SU_DUNG_NCE_HUB.pdf"
doc.save(target, garbage=4, deflate=True)
with fitz.open(target) as result:
    assert len(result) == 75
    assert result.get_toc() == outline
    assert [link["page"] for link in result[0].get_links()] == chapter_starts
    assert all(result[start].get_links() for start in chapter_starts[:4])
    ppc_index = chapter_starts[2] + 1
    assert len(result[ppc_index].get_links()) == 13
    assert all(ppc_index < link["page"] < chapter_starts[3] for link in result[ppc_index].get_links())
    result[0].get_pixmap().save(root / "ppc-guide" / "muc-luc-nce-hub.png")
