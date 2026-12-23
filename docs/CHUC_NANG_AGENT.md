# Chức năng các AI Agent trên NCE Hub

Cập nhật 22/12/2026. Phần Agent PPC (mục 2) mới chạy ở máy local, chưa lên server.

Có 5 agent. Bạn cứ hỏi bình thường, hệ thống tự chọn agent.

| Agent | Việc chính | Dùng ở đâu | Ai dùng được |
|---|---|---|---|
| Điều phối | Số liệu chung, câu nhiều mảng | Lark | Người được tích "Hỏi đáp", chỉ thấy store của mình |
| PPC | Đề xuất bid, phủ định, Sale KW, việc nên làm trước | Web (chỉ xem), Lark | Web: người có quyền PPC. Lark: người được tích "Hỏi đáp" |
| Kế toán | Giải thích và đối soát con số | Web, Lark | Người có quyền Kế toán |
| Hướng dẫn | Chỉ cách dùng app | Web, Lark | Người có quyền dùng màn được hỏi |
| Vận hành | Chạy, hủy crawler | Lark | Admin |

Không agent nào tự thay đổi quảng cáo hay tự chạy crawler. Agent tạo yêu cầu, người có quyền bấm xác nhận thì hệ thống mới chạy.

---

## 1. Agent Điều phối

### Kinh doanh

| Làm được | Câu mẫu |
|---|---|
| Rà soát một ngày trên mọi store: kết quả, rủi ro, cơ hội, việc cần làm | "hôm qua kinh doanh thế nào, store nào cần chú ý" |
| Doanh thu, lãi, ads, phí, hoàn hàng theo ngày hoặc khoảng ngày | "doanh thu LIMIMA 7 ngày qua" |
| So sánh hai kỳ | "BOZSPACER tháng này so với tháng trước" |
| Tách đơn hàng theo SKU và trạng thái | "SKU nào của LIMIMA bán nhiều nhất hôm qua" |
| Hoàn hàng và lý do hoàn | "hoàn hàng MALFIRST tháng này" |
| Tiến độ KPI, dự kiến cả tháng, SKU chậm hoặc vượt | "LIMIMA đạt bao nhiêu % KPI tháng này" |
| Lãi, lỗ từng SKU theo khoảng ngày | "SKU nào của LIMIMA lỗ tuần này" |
| Tìm nguyên nhân: tự hỏi agent Kế toán rồi gộp câu trả lời | "vì sao profit BOZSPACER tháng này giảm" |

### Tồn kho và nhập hàng

| Làm được | Câu mẫu |
|---|---|
| Tồn FBA, số ngày còn bán, SKU sắp hết | "SKU nào của MALFIRST sắp hết hàng" |
| Lô hàng đang về Amazon | "LIMIMA có lô nào đang về" |
| So sánh tồn và nguy cơ dư giữa các store | "store nào tồn dư nhiều nhất" |
| Gợi ý số lượng nhập theo tốc độ bán và mùa vụ | "gợi ý nhập hàng cho LIMIMA" |

### Việc khác

- Xem tiến độ batch Trello và job mockup do chính bạn tạo: "batch Trello hôm nay xong chưa".

---

## 2. Agent PPC

- **Trên web:** ở màn Auto Bid, Negative Keyword, Lên Camp Sale KW và Manual Bid, mở trợ lý rồi chọn **Số liệu PPC**. Ở đây chỉ xem, không ra lệnh được. Doanh thu, lãi của SKU chỉ hiện với người có quyền Kế toán.
- **Trên Lark:** xem và ra lệnh. Câu có cả PPC và mảng khác thì Điều phối nhận, rồi tự hỏi agent PPC.

### Xem và phân tích

| Làm được | Câu mẫu |
|---|---|
| Đề xuất tăng bid, giảm bid, tạm dừng (dữ liệu 30 ngày) | "đề xuất bid LIMIMA" |
| Việc nên làm trước của một store, xếp theo số tiền liên quan | "PPC LIMIMA nên làm gì trước" |
| Nhờ AI soát lại một đề xuất, mỗi lần một dòng | "AI review số 2" |
| Phân tích một SKU: ads, ACOS, hòa vốn, search term | "phân tích SKU ABC của LIMIMA" |
| SKU đang lỗ, đang giảm, có tiềm năng | "LIMIMA nên chú ý SKU nào" |
| Search term tốn tiền nên phủ định | "LIMIMA có keyword nào nên phủ định" |
| Keyword đã phủ định | "danh sách keyword đã phủ định của LIMIMA" |
| Search term ra đơn tốt để lên camp Sale KW | "keyword nào lên được camp Sale KW cho LIMIMA" |
| Hàng đợi bid và kết quả các lần upload gần đây | "bid LIMIMA upload xong chưa" |
| Kết quả sau khi đổi bid, lịch sử bid của một target | "chỉnh bid LIMIMA vừa rồi có hiệu quả không" |

### Ra lệnh (chỉ trên Lark)

Cần quyền sửa, quyền PPC và phụ trách store đó, giống như trên web.

| Lệnh | Cách nhắn |
|---|---|
| Đổi bid, tạm dừng target | Xem danh sách đề xuất, rồi nhắn "duyệt số 1, 3" hoặc "số 2 đặt bid 0.65" |
| Phủ định keyword | Xem danh sách, rồi nhắn "phủ định số 1, 2" |
| Lên camp Sale KW (bộ 3 Exact, Phrase, Broad) | Xem danh sách, rồi nhắn "lên camp số 1, 2" |

Sau đó:

1. Bot gửi thẻ xác nhận. Kiểm tra store, từng dòng và số tiền.
2. Bấm **Xác nhận** hoặc nhắn "xác nhận" trong 15 phút. Chỉ người đã yêu cầu mới xác nhận được.
3. Hệ thống tạo file, Mac mini đẩy lên Amazon. Xem kết quả ở Lịch sử Auto Upload trên web.

Giới hạn:

- Danh sách đánh số có hiệu lực 15 phút.
- Mỗi lần đổi bid tối đa 20% so với bid hiện tại và duyệt tối đa 50 dòng. Muốn đổi nhiều hơn thì làm trên web.
- Camp Sale KW tối đa $20/ngày mỗi camp và bid tối đa $2. Yêu cầu cao hơn sẽ bị hạ về mức này và ghi rõ trên thẻ. Muốn cao hơn thì lên camp trên web.
- Số thứ tự luôn thuộc store của danh sách vừa hiện. Muốn làm store khác thì xem danh sách của store đó trước.

---

## 3. Agent Kế toán

Chỉ đọc, không sửa số liệu.

| Nhóm | Làm được | Câu mẫu |
|---|---|---|
| Công thức | Giải thích chỉ số tính thế nào, từng khoản là bao nhiêu | "profit tính thế nào" |
| Tìm nguyên nhân | So hai kỳ, tách theo store, kênh, ngày, SKU | "khoản nào làm profit tháng này khác tháng trước" |
| Kiểm tra dữ liệu | Tìm ngày thiếu, SKU thiếu giá vốn hoặc phí, ads chưa khớp SKU, số bất thường | "kiểm tra dữ liệu BOZSPACER tháng này" |
| Truy số gốc | Đơn hàng, dòng ads, hoàn hàng, phí dịch vụ | "kiểm tra dữ liệu đơn 111-…" |
| Đối soát phí | So phí ước tính với phí thật theo SKU | "phí Amazon LIMIMA tháng 11 có đúng không" |
| Báo cáo chốt | KQKD tháng, báo cáo tuần, KPI tháng | "vì sao Dashboard lệch KQKD tháng 11" |
| Hàng hóa | Tồn theo SKU, lô đang về, số nhận thiếu, bảng mã, giá vốn | "SKU này đang để phí FBA bao nhiêu" (hỏi trên web) |
| Vận hành dữ liệu | Crawler và file import đã chạy tới đâu | "sao hôm nay chưa có số" (hỏi trên web) |
| Xuất kết quả | Link mở đúng màn, file CSV, ảnh bảng đối soát | "xuất file SKU lệch phí" (hỏi trên web) |

- **Trên web:** mở khung AI ở màn kế toán. Agent hiểu bạn đang xem store và khoảng ngày nào. Mỗi câu gửi kèm được tối đa 3 ảnh và 3 file (Excel, CSV, TXT, mỗi file dưới 4,5 MB).
- **Trên Lark:** chỉ trả lời store được tích "Hỏi đáp".
- **Payout:** chỉ admin và kế toán xem được.
- **Trên Lark**, câu có chữ "công thức", "tính thế nào", "lệch", "có đúng không" thường vào thẳng agent này. Câu "vì sao tăng, giảm" thường vào Điều phối, rồi Điều phối hỏi Kế toán.

---

## 4. Agent Hướng dẫn

Trả lời cách làm từng bước. Trên web, agent còn có bài hướng dẫn tự chỉ vào nút trên màn hình.

| Màn | Trên web | Ngoài hướng dẫn còn tra được |
|---|---|---|
| Auto Bid | Có | Luật bid đang áp dụng |
| Chỉnh Bid Tay | Có | Trạng thái đồng bộ, thao tác PPC gần đây |
| Phủ Định Keyword | Có | Như trên |
| Lên Camp Sale KW | Có | Như trên |
| Lên Camp SKU Mới | Có | Như trên |
| Auto Mockup | Có | Danh sách phôi mockup |
| Listing | Có | Danh sách brand và template |
| Nghiên cứu ngách | Có | Tìm và lọc ngách, ASIN New Releases, tra một ASIN, cơ hội R&D, hàng chờ quét |
| Dashboard Kế toán | Chưa có trên màn, hỏi qua Lark | |

Agent cũng kiểm tra được vì sao bạn không thấy một nút hoặc một màn, và gửi link mở đúng màn.

Câu mẫu: "làm sao lên camp Sale KW", "cách duyệt negative", "hướng dẫn chỉnh bid tay".

---

## 5. Agent Vận hành

Quản lý 4 crawler:

- Báo cáo kế toán hằng ngày
- Báo cáo kế toán tháng
- Tồn kho FBA
- Tồn kho AWD

| Làm được | Câu mẫu |
|---|---|
| Xem Mac mini có chạy không, lệnh nào đang chờ, store nào thiếu dữ liệu | "trạng thái crawler" |
| Tạo phiếu chạy cho một store hoặc tất cả, theo ngày hoặc tháng | "tải kế toán BOZSPACER hôm qua" |
| Tạo phiếu hủy lệnh đang chờ hoặc đang chạy | "hủy lệnh crawl kế toán" |

Phiếu có hiệu lực 10 phút, dùng một lần. Phải bấm nút trên thẻ thì lệnh mới chạy.

Agent này chưa quản lý crawler PPC và Helium 10.

---

## 6. Bắt đầu dùng trên Lark

1. Nhắn riêng bot **Report Hub**. Chưa liên kết tài khoản thì bot gửi link, bấm để liên kết.
2. Nhờ admin tích "Hỏi đáp" cho store ở Cài đặt → Phân quyền.
3. Hỏi kèm tên store và khoảng ngày. Trong nhóm thì tag bot.
4. Gõ `/help` để xem câu mẫu.

Trong 15 phút có thể hỏi tiếp thật ngắn, như "tháng trước thì sao". Câu cần hỏi thêm Kế toán thường mất 30–85 giây.

**Lưu ý:** hỏi trong nhóm thì cả nhóm đọc được câu trả lời. Doanh thu, lợi nhuận nên hỏi trong tin nhắn riêng.

## 7. Giới hạn và kiểm soát

| Agent | Token mỗi người / ngày | Token cả công ty / ngày |
|---|---|---|
| Điều phối | 2 triệu | 10 triệu |
| PPC | 2 triệu | 10 triệu |
| Kế toán | 2 triệu | 10 triệu |
| Hướng dẫn | 0,5 triệu | 5 triệu |
| Vận hành | 0,5 triệu | 2 triệu |

- Trên Lark, mỗi người hỏi tối đa 12 câu mỗi phút.
- Kế toán, PPC và Điều phối đối chiếu từng số và khoảng ngày với dữ liệu. Số không khớp thì agent trả lời lại, vẫn sai thì bỏ số đó và báo.
- Admin vào **Cài đặt → AI Agent** để bật tắt agent trên Lark, đổi hạn mức, xem lại từng câu trả lời.

AI vẫn có thể hiểu sai câu hỏi. Số dùng để ra quyết định lớn nên mở lại trên web để kiểm tra.

## 8. Chưa có

- **Agent RnD:** RnD vẫn dùng ở màn riêng.
- **Agent Tiếp nhận yêu cầu:** chưa làm.
