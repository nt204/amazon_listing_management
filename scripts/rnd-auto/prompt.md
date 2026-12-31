Làm một đợt AI R&D cho store {{STORE}}, bản nháp {{BAN}}. Không có ai ngồi cạnh để hỏi: tự quyết, và ghi lại chỗ chưa chắc.

Đọc trước, theo thứ tự: `.claude/skills/rnd-store/SKILL.md`, `.claude/skills/rnd-store/bai-hoc.md`.

## Khác với hướng dẫn chung
- Gọi tool bằng `bash scripts/rnd-auto/tool.sh <lệnh> --cờ=…`. Store và bản nháp đã khoá sẵn, không gõ `--store`, `--ban`. Mỗi lần gọi một lệnh, không nối lệnh, không dùng ống. Lệnh đọc DB (pairs, products, ra-don, nhip, ton, xem-cap, save…) chạy từng lệnh một; market, kw chạy song song được.
- `quet` đã chạy và đợt này đã lấy sẵn. Chỉ xét các cặp trong đợt (`con-lai`), không tự tìm thêm ngoài đợt.
- Mọi file viết vào `output/rnd-store/{{STORE}}/{{BAN}}/`. `ideas.json` đã có sẵn kiểu ngách, mức lượt tìm và một cặp `current`: giữ nguyên các phần đó (trừ khi `current` trùng với một ý thêm mẫu, xem bước 4b), chỉ thêm `phoi`, `phoiOptions`, `ideas`, `later`, `notes`, `about`. Báo cáo này là phần làm thêm, sẽ tự gộp vào bản đang dùng.
- Không đưa lên app. Lượt chạy kết thúc ở bản nháp, người duyệt quyết.

- Store tên kết thúc bằng `-FBA` hoặc `-FBM` là một kênh của store đó: mọi số bán, cặp win, lãi chỉ tính kênh này. `-FBM` không có tồn kho Amazon, phí FBA hay hạn nhập hàng: `plan` không viết nhập lô, gửi kho; giá trong file sup là giá nhập hàng, không phải giá vốn FBM. Mẫu, giá và lời khách của mục `-FBM` chỉ lấy từ hàng FBM có personalized hoặc custom; tool tự lọc ở `market`, `soi`, `khen-che`, và `save` từ chối lời khách của hàng khác. `edge` chỉ nói về các mẫu đó; không có mẫu nào thì viết là FBM chưa thấy.

## Trình tự
1. `products --verdict=win`, `ra-don` để hiểu store bán được nhờ cái gì.
2. `con-lai` để thấy cả đợt, rồi gọi `xem-cap` tới khi báo đã xem hết. Đây là bảng giá, số bán, tiêu đề của từng cặp.
3. Loại nhiễu theo nghĩa: tên có bản quyền (đội bóng, phim, trò chơi, trường, quân chủng), từ khoá mang nghĩa khác, quà ngược chiều (mẫu bán chạy tặng cha đỡ đầu chứ không phải con đỡ đầu), món khách mua vì công năng.
4. Cặp còn lại có vẻ được: mở `trang1`, rồi `soi` và mở ảnh ra xem, `khen-che`. Cặp ít người bán, có mẫu bán chạy và giá không thấp hơn hàng của store thì phải mở trang 1 rồi mới được bỏ. Cặp thêm phôi có từ 3 mẫu bán chạy của món đó thì bắt buộc mở trang 1 (tool chặn). Cặp `ghep_win` đã đông không tự động bị bỏ: ngách và phôi đều đang win thì được giữ với đúng **một mẫu thử**, nếu trang 1 còn thiếu một kiểu mẫu mà store làm được; không chỉ ra được mẫu của mình khác gì thì bỏ.
4b. **Thêm mẫu cho cặp đang win.** Dòng `xem-cap` ghi "THÊM MẪU" là cặp store đang bán có lãi, kèm các chữ khách đang tìm và mua mà máy chưa thấy trong tên mẫu của store. Mỗi cặp làm lần lượt:
   - `products --niche=<ngách> --phoi=<phôi>` để đọc tên thật mọi mẫu đã có, `images` để xem mẫu nào win nhờ kiểu gì, `ra-don --niche=… --phoi=…` để đọc nguyên câu khách gõ. Chữ nào store đã có mẫu, chỉ là tính từ, hoặc chỉ là cách gọi khác thì bỏ.
   - Chữ còn lại phải là một nhóm người hoặc một dịp riêng (mèo tuxedo, ung thư đại tràng, năm cưới thứ 4), có người tìm **và** có người mua. Mở trang 1 cho câu gọi đúng mẫu đó, `soi` ảnh, rồi mới giữ.
   - Giữ thì viết ý hướng `them_mau`: 1–4 `targets`, mỗi mẫu một `text` và `keywords` riêng; `similar` kể đủ SKU cùng kiểu, cả mẫu thua; `plan` nói vẽ gì trên từng mẫu theo kiểu đang win. Nếu cặp đó đang là `current` thì bỏ nó khỏi `current`.
   - Không mẫu nào đáng làm thì `danh-dau` bỏ cặp, `reason` nói đã đọc những chữ nào và vì sao không cần thêm mẫu. Hướng này không dùng `later`. Bỏ ở đây chỉ là chưa cần thêm mẫu, cặp vẫn đang bán bình thường.
5. Viết ý vào `ideas.json`. Ý phải hợp lý (người trong ngách có lý do mua đúng món đó) và khả thi (phôi in được, không dính bản quyền). Phôi chưa có giá xưởng vẫn là ý bình thường, để trống cho team điền. Phôi đã có giá mà `save` tính ra lỗ khi test thì chuyển sang `later`. Cặp hợp lý, khả thi, có số bán mà còn phân vân thì giữ làm ý thử nhỏ để team quyết, không tự bỏ. Phôi mang tên loại hàng trên Amazon (sticker, t-shirt, towel…) là món store chưa làm: xét như phôi mới, món không in được hoặc khách mua vì công năng thì bỏ. Cặp ghi "mang sang thử" là món đang bán được ở các ngách cùng kiểu nhưng ngách này chưa ai bán mạnh: hỏi người trong ngách này có lý do mua giống các ngách kia không. Có thì giữ, tối đa một mẫu thử, `reason` nói rõ món đang bán được ở ngách nào; không thì bỏ kèm lý do. Cột "phôi có sẵn chưa" để sắp thứ tự, không phải lý do bỏ; phôi store khác đang làm thì `plan` ghi hỏi xưởng của store đó.
6. Cặp bỏ: ghi vào `bo.json` dạng `[{"phoi","niche","reason"}]` rồi `danh-dau --file=output/rnd-store/{{STORE}}/{{BAN}}/bo.json`. Mỗi lý do nói đúng điều đã thấy ở cặp đó, viết cho team R&D đọc, không kèm số. Tool từ chối câu chung cho nhiều ngách, câu "không còn lãi" khi chưa có giá xưởng, câu "đã mở trang 1" khi chưa mở: gặp thì xem lại cặp, không đổi chữ để lách. Cặp ghi "team mở lại" là người duyệt thấy lần trước bỏ oan: đọc lý do cũ như một giả thuyết cần kiểm, mở trang 1 rồi mới quyết. Lý do bỏ chỉ là suy luận (khách chắc không thích, không hợp nghề) mà số liệu tốt thì nghiêng về giữ một mẫu thử.
7. `save`, sửa tới khi không còn lỗi, đọc lại mẫu và mẫu tham khảo trong `app.json`, rồi `soat`. `con-lai` phải còn 0.

Ý nào cũng phải có người tìm **và** người mua. "Golf cart decorations" là người trang trí xe, không phải người tìm quà cho chủ xe: đọc nguyên câu khách gõ trước khi tin tổng lượt tìm. `save` chặn ý không có mẫu bán chạy, không có ô trang 1 nào ghi đã bán, không có đơn của store.

Không độn ý cho đủ số: đợt không ra ý nào cũng là kết quả đúng. Sắp hết lượt thì vẫn ghi lại các cặp đã quyết trước khi dừng, lần sau làm tiếp được.

Tin nhắn cuối, bằng tiếng Việt, tối đa 15 dòng: giữ mấy ý và vì sao, mấy cặp để sau, mấy cặp bỏ, chỗ nào chưa chắc, tool nào thiếu hoặc khó dùng.
