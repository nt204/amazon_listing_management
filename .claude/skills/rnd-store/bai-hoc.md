# Bài học R&D

Đọc trước khi phân tích một store. Đây không phải danh sách cấm để dò từng dòng. Mỗi bài ghi một **cách nghĩ sai** đã xảy ra thật, để gặp chuyện khác hẳn vẫn nhận ra mình đang nghĩ sai kiểu đó.

## Năm câu tự hỏi trước khi tin một kết luận

1. **Con số này đang đếm ai?** Mở vài dòng to nhất ra đọc. Vài dòng đầu thường quyết định cả tổng.
2. **Không thấy là vì không có, hay vì chưa nhìn tới?** Hàng lên kệ khi nào, dữ liệu dừng ở đâu, nhãn do ai ghi và ghi để làm gì?
3. **Lý do này đã từng đúng chưa?** Lấy các cặp cũ có đặc điểm đó ra xem chúng thua nhiều hơn thật không. Chưa đo được thì gọi nó là phỏng đoán và đừng để nó đổi kết luận.
4. **Đem lý do này áp cho ý bên cạnh thì sao?** Bỏ ý A vì lý do X mà giữ ý B cũng dính X thì một trong hai kết luận sai.
5. **Người mua nhận được gì, vào ngày nào?** Đi hết đường từ lúc họ gõ tìm tới lúc mở hộp.

Trả lời không được thì viết "chưa đủ căn cứ" và nêu cách rẻ nhất để biết. **Không gượng ép**: store ít ngách chắc thắng thì báo cáo ít ý, không hạ chuẩn cho đủ số. Một ý phải viện nhiều lý do yếu mới đứng được thường là ý không đứng được.

## Các bài học

### Đếm chữ thay vì đếm người
- **Sai:** khay "lần đầu làm bà" được 176.421 lượt tìm, hai mẫu bán mạnh. Quá nửa là của bà cố.
- **Vì sao nghĩ sai:** thấy chữ "grandma" khớp là yên tâm, tổng lại đẹp nên không mở ra xem.
- **Lần sau:** số càng đẹp càng phải mở mấy dòng to nhất. Hỏi "người này có phải người sẽ nhận món của mình không". Cùng một bẫy: con dâu lẫn vào con gái, chó Boston Terrier lẫn vào thành phố Boston.

- **Gặp lại (LIMIMA, 28/12):** thẻ thiệp cho con trai và con dâu in 227.084 lượt tìm, là lượt của mọi thiệp kỷ niệm cưới; câu gọi đúng người nhận chỉ có 2.193. Số bán cũng vậy: tháng 12 của MALFIRST "tăng" 2.295 cái, thật ra là hàng rút khỏi kho Amazon, tiền bằng 0. Trước khi mừng vì số bán tăng, xem doanh thu có tăng theo không.

### Coi hết dữ liệu là hết khách
- **Sai:** viết "địa danh chỉ bán từ tháng 9 tới tháng 11".
- **Vì sao nghĩ sai:** nhìn số 0 mà không hỏi vì sao bằng 0. Các mẫu đó mới lên kệ tháng 6–7, và số bán của báo cáo dừng ở tháng 11.
- **Lần sau:** trước mọi câu "không bán", "chỉ bán", "không ai tìm", xem ngày lên kệ và ngày cuối của dữ liệu.

### Có gì dùng nấy, không hỏi còn thiếu gì
- **Sai:** ngày 26/12 vẫn phân tích bằng số bán dừng ở tháng 11. Tháng 12 chiếm hơn một phần tư số bán cả năm của MALFIRST; 33 cặp đã win bị coi là chưa win. EKASPEEK bị kết luận "chưa rõ mạnh gì" với 16 cặp win, thật ra là 50.
- **Vì sao nghĩ sai:** bảng tháng của kế toán gọn, đủ mọi khoản phí, tổng cộng khớp từng đồng, nên tưởng là đủ. Khớp chỉ nói phần đang có là đúng, không nói phần đang thiếu.
- **Lần sau:** trước khi phân tích, liệt kê từng nguồn số kèm **ngày đầu và ngày cuối**, so với hôm nay. Khoảng trống nào rơi đúng mùa bán thì phải lấp trước, không lấp được thì nói ngay ở đầu báo cáo.

### Nói "không có số" khi chưa đi tìm
- **Sai:** viết vào báo cáo "nhiều khả năng hết hàng, tool không có số tồn kho", rồi giao cho team đi kiểm kho. Màn Kế toán của cùng app có tồn từng ngày từ đầu năm.
- **Vì sao nghĩ sai:** coi những lệnh mình đang có là toàn bộ dữ liệu của công ty. Câu "chưa chắc, cần kiểm" nghe cẩn thận nên không ai, kể cả mình, hỏi tiếp là kiểm ở đâu.
- **Lần sau:** mỗi lần định viết "có thể", "chưa rõ" về một chuyện công ty chắc chắn có ghi (kho, đơn, quảng cáo, giá vốn), tìm bảng đó trước. Tra xong thì nhiều kết luận đổi hẳn: khay bạn thân của MALFIRST "ngừng bán từ tháng 5" là vì hết hàng từ 28/4; bốn thiệp gỗ "lên kệ tháng 9 mà chưa bán được" thật ra cuối tháng 11 mới có hàng; ornament chim "chỉ bán bốn mươi cái" vì chỉ nhập chừng ấy.

- **Và đừng chia cho nhịp Noel:** lần tính đầu, cốc săn bắn 616 cái "đủ bán 9 ngày" vì chia cho 2.085 cái bán trước Noel. Ngày thường nó bán khoảng 90 cái một tháng. Số ngày còn đủ bán phải tính theo nhịp của **những ngày sắp tới**.

### Mẫu ngừng bán không phải ngách thua
- **Sai:** đếm mẫu "christian × resin" của BOZSPACER, "home × ceramic ornament" của FASTPEACE là thua, trong khi năm trước chúng bán hàng nghìn cái.
- **Vì sao nghĩ sai:** chỉ nhìn một năm nên thấy số 0 là thấy thua.
- **Lần sau:** nhìn hai năm. Từng bán được mà tụt thì câu hỏi là "vì sao tụt": hết hàng, hình cũ, bị chép, giá, hay mốt đã qua. Mỗi câu trả lời dẫn tới một việc khác nhau.

### Tin nhãn như tin sự thật
- **Sai:** đếm thắng thua theo nhãn ngách mà chưa đọc sản phẩm. WARMSTOREY bị kết luận "không có kiểu nào hay thắng", trong khi đọc theo tên thật thì ornament địa danh thắng 4/5.
- **Vì sao nghĩ sai:** nhãn được ghi để quản lý hàng, không phải để phân tích. EKASPEEK ghi "traveling" cho Ý, Ireland, Jamaica, Costa Rica; ghi "engineer" cho mẫu EMT; ghi "pig" cho mẫu nai sừng tấm.
- **Lần sau:** trước khi nói store mạnh hay yếu ở đâu, đọc tên sản phẩm và câu khách gõ rồi mua của chính các SKU đó. Nhưng cũng đừng đổ hết cho nhãn: EKASPEEK sửa nhãn xong vẫn chưa rõ kiểu nào hay thắng, vì phần lớn mẫu mới lên kệ, chưa có kết quả.

- **Gặp lại (LIMIMA, 28/12):** lấy 14 thiệp nổi ghi số năm (13 win) làm bằng chứng cho một thiệp không ghi số năm. Store đã làm ba thiệp cho cặp đôi không ghi số năm và lỗ cả ba, nhưng chúng nằm ở ngách "wedding" nên không ai nhắc tới. Trước khi viết `similar`, đọc tên mọi SKU cùng phôi, và hỏi: mẫu cũ thắng nhờ điều gì, mẫu mới có còn điều đó không.

### Tưởng ngách mới mà store đã bán rồi
- **Sai:** coi hộ chiếu là ngách mới của EKASPEEK. Store đã có mẫu, nằm dưới nhãn "traveling".
- **Vì sao nghĩ sai:** chỉ so tên ngách ở Bảng mã, không đọc tên thật của sản phẩm.
- **Lần sau:** trước khi giữ một ngách mới, tìm chữ đó trong tên thật của mọi SKU cùng phôi (`products`).

### Nhầm hình vẽ với ngách
- **Sai:** cho máy tự đổi nhãn theo tên sản phẩm, nó đổi "mang thai" thành "xe golf" vì hình có xe golf.
- **Vì sao nghĩ sai:** coi mọi danh từ trong tên là ngách. Đo lại thì cách tự đổi nhãn cũng không giúp chọn đúng hơn (nhóm chắc nhất: 60/67 xuống 61/71), nên đã bỏ.
- **Lần sau:** ngách là **ai mua và vì sao mua**, không phải trên mẫu vẽ gì. Sửa hàng loạt xong phải đọc lại chỗ đã sửa trước khi tin.

### Lý do nghe hợp lý nhưng chưa từng kiểm
- **Sai:** hạ năm ý xuống "Test nhỏ" vì ít lượt tìm và chưa ai bán mạnh.
- **Vì sao nghĩ sai:** lý do nghe rất thận trọng, mà thận trọng thì dễ tưởng là đúng. Đo lại, các cặp cũ có cả hai điểm yếu đó vẫn win 22/26 khi store hợp kiểu ngách và ít người bán.
- **Lần sau:** thận trọng cũng cần bằng chứng. Bỏ lỡ một ý tốt là mất tiền thật, chỉ là không ai nhìn thấy.

- **Chiều ngược lại cũng phải đo:** thấy mẫu cựu binh nào cũng win nên định nới luật cho "1–3 mẫu, win hết" lên "Nên làm". Đo trên 7 store thì thêm mẫu vào cặp như vậy chỉ win 35/75, nên giữ nguyên. Ý thấy đúng ở một store chưa phải là luật.

### So hai mẫu không cùng tuổi
- **Sai:** viết "gọi đúng tên binh chủng nên lãi mỗi cái gấp mấy lần mẫu chung", vì Navy Veteran lãi 13$ còn mẫu cựu binh chung 3$.
- **Vì sao nghĩ sai:** tìm thấy một khác biệt vừa ý thì dừng, không hỏi hai mẫu còn khác nhau chỗ nào nữa. Một mẫu cựu binh **chung** lên kệ cùng lúc cũng lãi 13$. Mẫu mới chỉ 11–19% số bán đến từ quảng cáo, mẫu cũ 62–91%.
- **Lần sau:** trước khi viết "A hơn B vì X", tìm một mẫu giống A mọi thứ trừ X. Lãi mỗi cái chỉ so giữa các mẫu cùng tuổi và cùng mức quảng cáo.

### Điền cho đủ ô
- **Sai:** dán câu khen chung "Good quality for the guy who has everything" vào ba ý khác nhau, và câu của người tặng cựu binh vào ý quà đạo.
- **Vì sao nghĩ sai:** thấy ô lời khách thì muốn điền, quên rằng ô đó để chứng minh.
- **Lần sau:** thử chuyển câu đó sang ý khác. Vẫn đọc xuôi thì nó không chứng minh gì cả, để trống.

### Nhìn số bán mà quên lịch
- **Sai:** ghi "Còn tiềm năng" cho cốc 250 năm lập quốc vì cuối năm vẫn bán được; bỏ sót hai mẫu nghỉ hưu đang in chữ "Retired 2026" khi sắp sang 2027.
- **Vì sao nghĩ sai:** chấm bằng số của tháng này, không hỏi sang năm khách còn lý do mua không.
- **Lần sau:** với mỗi cặp đang bán, hỏi "dịp này có lặp lại không, trên mẫu có in năm không". Dịp một lần thì ghi `once`; mẫu in năm thì nhắc đổi năm trước khi nhập lô mới.

### Đổi thước đo giữa chừng
- **Sai:** loại ornament cai nghiện vì "chưa có mẫu pha lê bán mạnh", trong khi giữ đầu gối mới, San Diego cũng y như vậy.
- **Vì sao nghĩ sai:** kết luận trước rồi mới đi tìm lý do.
- **Lần sau:** viết lý do bỏ xong thì thử áp nó cho các ý đang giữ.

### Một câu chung cho nhiều cặp
- **Sai:** bỏ hàng trăm cặp của EKASPEEK bằng một câu cho cả phôi ("bình nước hết lãi", "đã mở trang 1"), trong khi phôi chưa có giá xưởng và trang 1 của ngách đó chưa ai mở.
- **Vì sao nghĩ sai:** muốn `con-lai` về 0 cho nhanh, nên nghĩ về phôi một lần rồi dán cho mọi ngách.
- **Lần sau:** đọc tên, giá, mẫu bán chạy của đúng cặp (`xem-cap`) rồi mới viết. Câu đó đem sang ngách bên cạnh vẫn đúng nguyên thì chưa phải lý do. Chưa có giá xưởng thì không nói lãi lỗ.

### Tả thứ chưa nhìn
- **Sai:** bảo dùng lại "nét vẽ trắng của mẫu y tá đang win". Mẫu đó là hình vẽ màu.
- **Vì sao nghĩ sai:** nhớ kiểu chung của cả dòng rồi suy ra cho một mẫu.
- **Lần sau:** câu nào nói về hình, màu, chữ thì phải vừa mở đúng ảnh đó ra xem.

### Tính xuôi thay vì tính ngược
- **Sai:** lên kệ tháng 2 để kịp Phục sinh 28/3; đưa bản 2027 vào listing 2026.
- **Vì sao nghĩ sai:** nghĩ từ việc mình làm, không nghĩ từ ngày khách nhận hàng.
- **Lần sau:** bắt đầu từ ngày khách cần món quà, trừ thời gian giao, trừ 2–3 tháng chờ đơn đầu. Tự hỏi khách bấm mua hôm nay thì trong hộp là gì.

### Bê cách thắng của store này sang store khác
- **Sai:** mặc định store nào cũng thắng ở địa danh, cột mốc, người trong nhà như MALFIRST.
- **Vì sao nghĩ sai:** vừa làm xong một store nên thấy đâu cũng giống nó.
- **Lần sau:** mỗi store bắt đầu lại từ câu "store này bán được nhờ cái gì". Ví dụ EKASPEEK, EVERPHANT in tên theo yêu cầu: ý bị loại ở MALFIRST vì "khách muốn in tên" lại có thể là ý tốt ở đây.

### Gọi tên một đằng, tính một nẻo
- **Sai:** gọi là "mức sàn" lượt tìm mà lấy mức giữa của các mẫu đang win, nên nửa số mẫu win của chính store bị coi là thiếu người tìm.
- **Vì sao nghĩ sai:** không đem thước mới đo thử vào thứ đã biết đáp án.
- **Lần sau:** ngưỡng nào cũng thử lên các mẫu đã win trước. Nó gạt bỏ nhiều mẫu win thì ngưỡng sai, không phải mẫu sai. Cách tính mới cũng vậy: lãi tính từ đơn, đem thử lên tháng 11 đã chốt sổ thì cao hơn sổ 31% ở LIMIMA, nên phải trừ phần chênh trước khi dùng cho tháng 12.

### Vá kết quả thay vì sửa cách nghĩ
- **Sai:** sửa tay từng câu trong báo cáo; rồi lại đi sang cực kia, viết danh sách chữ cứng cho máy tự quyết.
- **Vì sao nghĩ sai:** muốn xong nhanh chỗ đang bị hỏi.
- **Lần sau:** hỏi "lần tới gặp một thứ khác hẳn, điều này còn giúp được không". Còn thì đó là bài học, không còn thì đó là miếng vá.

## Ghi bài học mới

Ghi khi người dùng, team hoặc kết quả bán chỉ ra một chỗ sai. Viết đủ ba dòng: sai gì, **vì sao lúc đó nghĩ sai**, lần sau nghĩ thế nào. Không tìm ra được dòng thứ hai thì chưa hiểu lỗi, đừng ghi vội.

Lỗi mới cùng gốc với bài cũ thì thêm ví dụ vào bài cũ, không mở bài mới. Bài nào bị kết quả bán thật bác bỏ thì sửa hoặc xoá, kèm số đã bác bỏ nó.

Chỉ thêm luật máy kiểm (`review.ts`) khi máy so được số với số hoặc ý với ý. Việc cần hiểu nghĩa thì để cho người đọc nghĩ.
