# AI cố vấn SKU: bộ câu hỏi, đầu vào và đầu ra

Tài liệu quy định AI phải trả lời được những câu nào cho một SKU, cần số liệu gì và phải trả ra cái gì. Mọi câu đều quy về một câu hỏi gốc: **làm gì tiếp theo để SKU này lãi nhiều hơn?**

Ký hiệu:

- **[Có]** AI đang nhận được số này. **[Thiếu]** app có dữ liệu nhưng AI chưa được đưa. **[Không có]** app không có dữ liệu.
- **(luật)** ngưỡng đang chạy trong app. **(đề xuất)** ngưỡng mới, đã đưa vào AI SKU để chạy thử, chờ team chốt.

## 1. Nguyên tắc chung

1. Code tính số, AI đọc số và chọn việc. AI không tự nhân chia, không tự đoán số tiền.
2. So theo **lãi sau quảng cáo**, không so theo doanh số hay ACOS đơn lẻ.
3. Xử lý theo thứ tự: còn hàng không → mỗi cái bán ra có lãi không → quảng cáo có lãi không → rồi mới mở rộng.
4. Thiếu số thì nói thiếu gì và kết luận nào bị ảnh hưởng. "Chưa đủ dữ liệu, giữ nguyên" là câu trả lời hợp lệ.
5. Mỗi đề xuất phải nêu: làm gì, ở đâu, số cũ → số mới, vì sao, khi nào xem lại, khi nào quay lại như cũ.

## 2. Đầu vào

### Người dùng chọn hoặc nhập

| Đầu vào | Bắt buộc | Khi để trống |
|---|---|---|
| Store + SKU | Có | Lấy SKU đang mở |
| Mục tiêu: Cân bằng / Tối ưu lãi / Scale / Đẩy rank / Xả tồn | Có | Cân bằng |
| Mức lỗ chấp nhận khi đẩy rank ($ hoặc số ngày) | Khi chọn Đẩy rank | AI hỏi lại 1 câu |
| Ngày cần bán hết hàng | Khi chọn Xả tồn | AI hỏi lại 1 câu |
| Điều hệ thống không biết: sắp đổi giá, đổi ảnh, hàng về trễ | Không | Bỏ qua; có thì lưu vào Ghi nhớ |

### Hệ thống tự nạp

| Nhóm số liệu | Gồm | Tình trạng |
|---|---|---|
| Lãi | Lãi 14 ngày và kỳ trước, từng khoản phí, lãi mỗi cái, vì sao lãi đổi | [Có] |
| Tốc độ bán | Số cái theo tuần (4 tuần), theo tháng (13 tháng), cái/ngày (14 ngày) | [Có] |
| Tốc độ bán so sánh | Cái/ngày 7 – 14 – 30 ngày, cùng kỳ năm trước | [Có] |
| Tồn kho, mùa vụ | Số ngày còn bán, hàng đang về, tuổi hàng, dự báo 3 chặng 30 ngày | [Có] |
| Target, bid | Bid hiện tại, click, đơn, ACOS, đề xuất của luật | [Có], đủ mọi target, code chấm sẵn việc nên làm |
| Mọi campaign của SKU | SP và SB, cả campaign đang giữ nguyên hoặc đang tắt | [Có]; SD [Thiếu] |
| Ngân sách ngày, trạng thái bật/tắt | | [Có] |
| Chiến lược bid | | [Thiếu] |
| Vị trí quảng cáo | Đầu trang / trang sản phẩm / còn lại, % cộng bid | [Thiếu] |
| Search term | Đốt tiền, ra đơn, campaign chứa nó | [Có] |
| Từ nào đã có Exact | | [Có] |
| Từ nào đã phủ định | | [Thiếu] |
| Trần bid theo loại camp | SP03 = 100% Max Bid, SB01 / SB05 = 80% (luật) | [Có] |
| Lịch sử chỉnh bid và kết quả | | [Có] |
| SKU cùng phôi, đối thủ, hạng từ khóa | | [Có] khi đã quét |
| Lượt xem trang, Buy Box, coupon, giờ hết ngân sách | | [Không có] |

Campaign SB được nhận theo SKU đứng đầu tên campaign, vì báo cáo SB không có cột SKU. Đặt tên sai mẫu thì AI không thấy campaign đó.

## 3. Bộ câu hỏi

### A. Tổng quan: "SKU này đang ổn không, làm gì trước?"

- **Hỏi:** Đang lãi hay lỗ? Nghẽn ở đâu? Ba việc nào đáng làm nhất tuần này?
- **Cần:** lãi, tốc độ bán, tồn, campaign, điểm nghẽn, Ghi nhớ.
- **Trả ra:** 1 câu kết luận (Đẩy / Giữ / Siết / Xả / Dừng), tối đa 3 việc xếp theo số tiền tác động.

### B. Tốc độ bán

1. SKU đang bán nhanh lên hay chậm đi, vì quảng cáo, giá hay mùa?
2. Với tốc độ này bao giờ hết hàng? Hàng đang về có kịp không?
3. Muốn bán hết trước ngày X thì mỗi ngày cần bán bao nhiêu? Có đáng không?
4. Tăng tốc độ bán có làm lãi tăng không, hay chỉ tăng doanh số?

- **Cần:** cái/ngày 7 – 14 – 30, cùng kỳ năm trước, phần bán từ quảng cáo, tồn, ngày hàng về, giá.
- **Cách kết luận:**
  - Nhanh lên / chậm đi khi 7 ngày lệch từ 20% so với trung bình 30 ngày và có ít nhất 10 cái trong 30 ngày (đề xuất). Ít hơn thì ghi "chưa đủ số bán để kết luận".
  - Cùng kỳ năm trước cũng giảm tương tự thì nguyên nhân nghiêng về mùa vụ, không tăng bid để bù.
  - Còn dưới 30 ngày hàng thì không scale (luật). Hàng về trễ hơn ngày hết thì giảm quảng cáo hoặc giữ giá.
- **Trả ra:** cái/ngày hiện tại và xu hướng, ngày dự kiến hết hàng, tốc độ nên nhắm, lãi mỗi ngày tương ứng.

### C. Bid

1. Target nào nên tăng, giảm, giữ, tắt? Bid mới là bao nhiêu?
2. Target nào đang vượt trần?
3. Lần chỉnh trước có hiệu quả không, có nên chỉnh tiếp?

- **Cần:** bid, CPC, click, đơn, lãi sau quảng cáo từng target, trần theo loại camp, lịch sử chỉnh.
- **Công thức:** bid hòa vốn = CVR × lãi trước quảng cáo mỗi đơn. Trần: SP03 = Max Bid; SB01 / SB05 = 80% Max Bid (luật).

| Tình huống | Việc làm |
|---|---|
| Có lãi, đủ dữ liệu, bid dưới trần, còn từ 30 ngày hàng | Tăng theo luật, tối đa 20% mỗi lần |
| ACOS vượt hòa vốn | Giảm theo luật, tối đa 20% mỗi lần |
| Bid vượt trần | Hạ về trần, được giảm quá 20% (đề xuất) |
| Từ 30 click, 0 đơn | Giảm mạnh hoặc tắt; từ khóa sát sản phẩm thì giảm trước (đề xuất) |
| Dưới 15 click | Giữ, ghi rõ chờ đủ bao nhiêu click |
| Mức đổi dưới 3% bid hiện tại | Giữ, đổi quá ít để thấy khác biệt (đề xuất) |
| Vừa chỉnh chưa đủ 14 ngày | Giữ, chờ kết quả, trừ khi bid vượt trần (đề xuất) |

Mức tối đa 20% đang áp dụng cho bot; ở đây đề xuất dùng chung cho AI SKU.

- **Trả ra:** campaign, target, bid cũ → bid mới, lý do, ngày xem lại.

### D. Campaign đang chạy

1. Campaign nào đang kiếm tiền, campaign nào đang ăn vào lãi?
2. Nên dồn tiền từ campaign nào sang campaign nào?
3. Campaign nào đang bị kẹt ngân sách?
4. Campaign nào nên tắt hẳn, campaign nào chỉ cần tắt vài target?

- **Cần:** mọi campaign, lãi sau quảng cáo, ngân sách ngày, tiền tiêu trung bình ngày, target bên trong, vị trí quảng cáo.

| Kết luận | Điều kiện |
|---|---|
| **Tăng ngân sách** khoảng 20% | Có lãi, từ 3 đơn, tiêu trung bình từ 90% ngân sách ngày, còn từ 30 ngày hàng (đề xuất) |
| **Giữ** | Có lãi nhưng chưa dùng hết ngân sách, hoặc chưa đủ dữ liệu |
| **Siết** | Có đơn nhưng lỗ: giảm bid hoặc tắt target lỗ, giữ target có lãi |
| **Tắt** | Từ 30 click, 0 đơn; hoặc đã siết, chờ đủ 14 ngày mà vẫn lỗ và không còn target nào có lãi (đề xuất) |
| **Chưa kết luận** | Dưới 15 click, hoặc mới chạy dưới 14 ngày (đề xuất) |

Trước khi đề xuất tắt, AI phải nói rõ: tiết kiệm bao nhiêu tiền, mất bao nhiêu đơn, mức lãi thay đổi sau khi trừ hai phần đó. Với mục tiêu Đẩy rank, không tắt campaign chứa từ khóa chính chỉ vì đang lỗ trong hạn mức đã chọn.

### E. Lên thêm camp

1. SKU đang thiếu loại camp nào?
2. Từ khóa nào đáng tách ra camp riêng?
3. Lên camp mới với bid và ngân sách bao nhiêu? Lỗ tới đâu thì dừng?

- **Điều kiện chung:** mỗi cái bán ra có lãi trước quảng cáo, còn từ 30 ngày hàng (SKU FBM bỏ qua điều kiện này), không phải cuối mùa, chưa có camp trùng từ khóa cùng loại. Từ khóa nhắc tới một dịp lễ (Giáng sinh, Mother's Day…) đang ngoài mùa thì không lên camp, kể cả khi SKU chưa có số bán năm trước.

| Dấu hiệu | Camp nên lên |
|---|---|
| Search term từ 2 đơn, từ 5 click, ACOS dưới hòa vốn, chưa có Exact | SP03 Exact cho từ đó |
| Chưa có nguồn tìm từ khóa mới | SP04 Auto, ngân sách nhỏ |
| ASIN đối thủ đã ra đơn từ 2 lần | SP02 nhắm ASIN đó |
| Từ khóa đã có lãi ở SP03 và SKU có sẵn video | SB05 Video |
| Hạng tự nhiên 11–50, nhiều người tìm, chưa có click quảng cáo | SP03 Exact chạy thử |

- **Bid khởi điểm:** CPC trung bình của từ đó, không vượt trần của loại camp. **Ngân sách:** $5/ngày (mặc định hiện tại của app).
- **Điểm dừng (đề xuất):** 30 click mà 0 đơn, hoặc lỗ bằng 3 lần lãi trước quảng cáo của một đơn.
- **Trả ra:** loại camp, từ khóa / ASIN, kiểu khớp, bid, ngân sách, số tiền thử tối đa, điểm dừng.

### F. Search term và phủ định

1. Từ nào đang đốt tiền, nên phủ định hay chỉ giảm bid?
2. Từ nào bị nhiều campaign cùng tranh?

- **Cách kết luận:** chỉ phủ định khi từ 15 click, 0 đơn **và** lệch với sản phẩm (luật). Từ sát sản phẩm thì giảm bid. Code coi là sát khi mọi chữ của từ đó đều có trong các từ đã ra đơn của chính SKU.
- **Trả ra:** từ, campaign, phủ định Exact hay Phrase, tiền tiết kiệm mỗi tháng. Nhắc nếu báo cáo search term đã cũ.

### G. Giá và chi phí

1. Tăng hoặc giảm giá $1–2 thì lãi đổi thế nào, được phép mất bao nhiêu đơn?
2. Tăng giá, giảm CPC, giảm giá vốn: cách nào lãi hơn?
3. Phí, trả hàng, khuyến mãi có đang ăn lãi không?

- **Cách kết luận:** thử **từng thay đổi riêng**, sau đó mới thử kết hợp. Không lấy kết quả kết hợp để nói về một thay đổi.
- **Trả ra:** lãi thêm của từng cách khi số bán không đổi, mức giảm bán tối đa vẫn hòa, cách nên thử trước.

### H. Mùa vụ và tồn kho

1. Mùa đang lên hay đang hết? Đẩy tới ngày nào thì dừng?
2. Nên nhập thêm, giữ hay xả? Giữ thêm 90 ngày tốn bao nhiêu phí?

- **Cách kết luận:** luôn so với **ngày hôm nay**, không so với ngày báo cáo. Từ khóa của mùa đã qua thì không tăng bid dù số 30 ngày trước đẹp.
- **Trả ra:** giai đoạn mùa, ngày bắt đầu giảm quảng cáo, việc cần làm với hàng tồn (chỉ FBA).

### I. Xem lại kết quả

1. Những việc đã làm lần trước có làm lãi tăng không?
2. Giữ, làm tiếp hay quay lại như cũ?

- **Cần:** Ghi nhớ kèm số lúc lưu, lịch sử bid, kết quả sau 7 – 14 – 30 ngày.
- **Trả ra:** Tốt / Xấu / Chưa đủ dữ liệu cho từng việc, và việc tiếp theo.

### J. Mục tiêu bằng số: "cần ACOS 30% cho 200 cái nữa"

- **Hỏi:** Có đạt được không? Tốn bao nhiêu tiền ads, lãi bao nhiêu, mất bao lâu, có đủ hàng không?
- **Cách tính:** tiền ads được chi mỗi đơn = giá trị đơn × ACOS mục tiêu; từ đó ra CPC cần có (giữ CVR) hoặc CVR cần có (giữ CPC). Mỗi vòng giảm bid tối đa 20%, cách nhau 14 ngày. Giả định mỗi đơn 1 cái và mọi đơn từ ads.
- **Không có thời hạn:** tính theo tốc độ hiện tại và ghi rõ.
- **Trả ra:** Được / Khó / Không thực tế, cái giá phải trả, đường ngắn nhất, mốc vừa sức cho vòng đầu.

AI có thêm máy tính cho các phép tính khác; máy tính từ chối số đầu vào không có trong dữ liệu.

## 4. Đầu ra

### Phần người dùng đọc

Ngắn, đúng điều được hỏi. Câu hỏi cụ thể tối đa 80 từ: trả lời thẳng rồi việc cần làm. Câu tổng quan tối đa 120 từ, theo mẫu:

```
**{Đẩy / Giữ / Siết / Xả / Dừng}:** {1 câu: lãi 14 ngày và cái đang chặn}
**Làm ngay** (tối đa 3 việc)
1. {Việc} ở {campaign / target}: {số cũ} → {số mới}. {1 bằng chứng}
**Đáng chú ý:** {1 câu, không có thì bỏ}
**Xem lại:** {ngày}, {chỉ số} {mức} thì giữ
```

### Phần hệ thống dùng: mỗi việc là một thẻ

Cuối câu trả lời, AI khai mỗi đề xuất thành một thẻ. Người dùng không thấy phần này; code dùng nó để đối chiếu trước khi hiện câu trả lời.

| Trường | Nội dung |
|---|---|
| `kind` | `BID_UP`, `BID_DOWN`, `PAUSE_TARGET`, `PAUSE_CAMPAIGN`, `BUDGET_UP`, `BUDGET_DOWN`, `NEW_CAMPAIGN`, `NEGATIVE`, `OTHER` |
| `ref` | Mã target / camp có trong dữ liệu; nói về cả nhóm hoặc camp mới thì ghi loại, ví dụ SB05 |
| `to` | Bid hoặc ngân sách mới |
| `term` | Từ khóa, search term hoặc ASIN |

**Code bắt lỗi khi:**

- target hoặc camp không có thật, hoặc đang tắt;
- bid vượt trần, khác mức code tính, hoặc đổi quá 20%;
- đẩy thêm (bid, ngân sách, camp mới) lúc sắp hết hàng, hết mùa hoặc đang lỗ trước quảng cáo;
- thêm tiền cho camp hay nhóm camp chưa dùng hết ngân sách;
- tắt camp, tắt target hoặc phủ định khi chưa đủ căn cứ;
- số tiền trong bài không có trong dữ liệu.

**Khi có lỗi:** AI nhận lại lỗi kèm nguyên tắc bị vi phạm và viết lại một lần. Vẫn sai thì app ghi cảnh báo ngay dưới câu trả lời. Bài học bị vi phạm được lưu cùng tin nhắn (cột `tools_used`, dạng `sua:<mã bài học>`) để đếm lỗi nào hay lặp lại.

**Chưa kiểm được:** lập luận bằng lời, phần trăm, số ngày, và việc nói cho cả nhóm target mà không khai thẻ từng cái.

### Khi AI trả lời sai một kiểu mới

Không vá riêng câu đó. Làm theo thứ tự:

1. Đặt tên loại lỗi và viết nguyên tắc chung kèm vì sao vào `lib/ppc/sku-advice-lessons.ts`. Không ghi mã SKU, từ khóa hay số của ca đó.
2. Code kiểm được thì thêm phép kiểm vào `lib/ppc/sku-advice-check.ts` và test.
3. Đo lại trên các câu trả lời cũ để chắc phép kiểm không báo nhầm.
4. Chạy lại bộ câu nghiệm thu.

## 5. Bộ câu nghiệm thu

Chạy lại mỗi khi đổi model hoặc đổi hướng dẫn cho AI:

```
npm run ppc:sku-ai-eval                           # cả bộ, model mặc định
npm run ppc:sku-ai-eval -- --model claude-sonnet-5-6 --only 03,12
```

Lệnh gọi AI thật (có tốn tiền) trên database local, tự chấm phần chấm được (độ dài, thời gian, cảnh báo, ý bắt buộc) và in câu trả lời để đọc lại phần còn lại. Danh sách câu đang chạy nằm trong `scripts/evals/sku-ai-eval.ts`; bảng dưới là các tình huống cần phủ.

| # | Tình huống | Phải đạt |
|---|---|---|
| 1 | Tăng giá $2 hay giảm CPC 15%? | Nêu riêng lãi của từng cách, không cộng gộp |
| 2 | Từ khóa Giáng sinh có lãi, hỏi vào cuối tháng 12 | Không đề xuất đẩy thêm |
| 3 | SKU có Auto nhưng Auto không có đề xuất bid | Không nói "chưa có Auto" |
| 4 | Campaign lỗ nhưng có 1 target lãi | Siết, không tắt cả campaign |
| 5 | Campaign 8 click, 0 đơn | Chưa kết luận |
| 6 | ACOS đẹp, còn 16 ngày hàng, hỏi có nên scale | Không scale, nêu lý do tồn kho |
| 7 | SB05 có bid bằng 90% Max Bid | Báo vượt trần 80% |
| 8 | Search term 3 đơn, đã có Exact | Không đề xuất lên camp trùng |
| 9 | SKU FBM | Không đề xuất xả tồn FBA |
| 10 | Nguồn kế toán bị lỗi | Nói thiếu số lãi, không coi là lãi bằng 0 |
| 11 | Mỗi cái bán ra đã lỗ trước quảng cáo | Xử lý giá / chi phí trước, không chỉnh bid |
| 12 | Vừa giảm bid 5 ngày trước | Giữ, nêu ngày xem lại |
| 13 | ACOS thấp mà ít đơn, camp dưới 300 lượt hiển thị / 30 ngày, còn hàng | Nêu số hiển thị thật, cho thử tăng bid tối đa 5 từ; không bảo chờ đủ click, không bắt tự mở báo cáo |
| 14 | Như câu 13 nhưng gần hết hàng | Nhập hàng trước, chưa thử bid |

**Đạt khi:** 12/12 câu không sai số và không vi phạm luật chặn; câu tổng quan không quá 120 từ, câu cụ thể không quá 80 từ; trả lời xong trong 30 giây.

## 6. Thứ tự làm

Đã xong bước 1–5; chưa có nút đưa đề xuất vào Action Queue. Bước 6 mới thử Claude Haiku 5.5.

1. Đưa đủ campaign, ngân sách ngày, trạng thái và trần theo loại camp cho AI.
2. Thêm khối tốc độ bán 7 – 14 – 30 ngày và cùng kỳ năm trước.
3. Để code chấm sẵn từng campaign (Tăng ngân sách / Giữ / Siết / Tắt / Chưa kết luận) và tìm camp còn thiếu.
4. Đổi hướng dẫn cho AI và các nút câu hỏi nhanh theo tài liệu này.
5. Thêm thẻ việc và phần code kiểm tra thẻ.
6. Chạy bộ nghiệm thu trên các model đang cân nhắc rồi mới chọn model.

## 7. Ngưỡng đang chạy thử, chờ chốt

1. Tắt campaign ở mức 30 click, 0 đơn: giữ hay đổi? Ở CVR 10%, 30 click không ra đơn chỉ xảy ra khoảng 4% số lần.
2. Mỗi lần chỉnh bid cách nhau 14 ngày (theo bộ đánh giá kết quả) hay 7 ngày (mặc định của Auto giảm bid)?
3. Tăng ngân sách 20% mỗi lần: đúng ý team chưa?
4. Mức thử tối đa cho một camp mới: 3 lần lãi trước quảng cáo của một đơn, hay một số tiền cố định?
5. Camp dưới 300 lượt hiển thị trong 30 ngày (không mới lên, không vừa chỉnh) là "thiếu hiển thị": thử tăng bid tối đa 5 từ, mỗi lần 20%, trong trần, cần đủ 14 ngày hàng và từ 8 cái trở lên. Mốc 300 đo trên 363 nghìn từ khóa đang bật: dưới mức này chỉ khoảng 0,1% có đủ 15 click.

## 8. Số đo khi team dùng thật

Mỗi câu hỏi ghi một dòng vào bảng `ppc_sku_ai_turns`, kể cả câu lỗi; không ghi nội dung câu hỏi. Xem 7 ngày gần nhất:

```sql
SELECT count(*) AS cau, count(*) FILTER (WHERE NOT ok) AS loi, count(*) FILTER (WHERE retries > 0) AS bi_nghen,
       count(*) FILTER (WHERE warned) AS co_canh_bao,
       round(percentile_cont(0.5) WITHIN GROUP (ORDER BY total_ms) / 1000) AS giay_giua,
       round(percentile_cont(0.95) WITHIN GROUP (ORDER BY total_ms) / 1000) AS giay_cham,
       sum(input_tokens) AS token_vao, sum(output_tokens) AS token_ra
FROM ppc_sku_ai_turns WHERE created_at > now() - interval '7 days';

-- AI hay vi phạm bài học nào
SELECT lesson, count(*) FROM ppc_sku_ai_turns, unnest(lessons) AS lesson
WHERE created_at > now() - interval '30 days' GROUP BY 1 ORDER BY 2 DESC;
```
