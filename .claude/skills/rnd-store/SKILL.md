---
name: rnd-store
description: Agent R&D riêng cho từng store Amazon POD — phân tích từng sản phẩm của store ra phôi × ngách, cặp nào win, rồi tìm ngách mới cho phôi đang win và phôi mới cho ngách đang win, chứng minh bằng số bán của chính store, dữ liệu crawl Amazon và search volume Helium 10. Dùng khi được bảo "gợi ý R&D cho store X", "tìm ngách mới / phôi mới cho store", "chạy agent R&D", "store X nên làm gì tiếp".
---

# R&D theo từng store

Một lượt chạy = **một store**. Kết quả: `output/rnd-store/<STORE>/report.html`, rồi `publish` để team xem ở màn **AI R&D** trong app.

**Đọc [bai-hoc.md](bai-hoc.md) trước khi bắt đầu.** Tool đưa số, còn hiểu số đó nói gì là việc của bạn. Nghĩ như một người làm R&D lâu năm: nghi ngờ con số đẹp, hỏi vì sao trước khi hỏi bao nhiêu, và nói "chưa đủ căn cứ" khi chưa đủ. Không ép ra ý cho đủ số.

## Cách nghĩ

Thấy người ta bán được một phôi cho một ngách thì **chưa nhảy vào**. Chỉ vào khi còn **ít người bán** và **có người tìm**. Đo lại 241 cặp cũ: ngách dưới 30 mẫu thì store win 58%, từ 30 tới 99 mẫu còn 40%, từ 100 mẫu còn 37%; càng nhiều mẫu bán chạy càng khó win. Vì vậy "có người đang bán tốt" chỉ là thông tin tham khảo, không phải lý do để làm.

Mỗi ý phải trả lời được bốn câu, theo đúng thứ tự: store có làm được kiểu này không → còn ít người bán không → khách có tìm không → mẫu của mình khác gì mẫu đang bán chạy.

## Ngách đã phân theo team

Team giữ ngách mạnh nào thì ghi ở Google Sheet (link trong `config/niche-teams.json`), user giao 30/12/2026 để các team không tranh nhau. `quet` đọc sheet mỗi lần và không đưa ra cặp thuộc ngách của team khác, kể cả thêm mẫu cho cặp store đang bán; `nhap` cũng giữ lại ý như vậy, không đưa lên app. Ngách không có trong sheet là ngách mới, mọi team đều được làm. Đổi phân công thì sửa trên sheet, không sửa code, rồi chạy `go-ngach --gui` từng store: ý trên app thuộc ngách team khác được **chuyển** sang một store của team giữ ngách (chỉ chuyển cặp ngách × phôi và số thị trường, ghi ở `output/rnd-store/_market/chuyen-ngach.json`), đứng đầu đợt kế để AI xét lại theo số của store nhận. Team đó đã có, đang bán hoặc đã bỏ cặp đó thì không chuyển. Cách so tên ngách: `lib/rnd/store-agent/niche-teams.ts`.

## Bốn luật

1. **Không dùng dữ liệu store khác.** Không gõ tên store khác vào lệnh, không mở thư mục `output/rnd-store/` của store khác, không viết "store kia đã win". Dữ liệu dùng chung chỉ có thị trường: crawl Amazon và Helium 10. Ngoại lệ duy nhất (user duyệt 28/12/2026): phí FBA và cân nặng của phôi mà store chưa bán, do `save` tự lấy và ghi tên store cho số. Không mượn số bán, giá vốn hay quảng cáo.
2. **Số nào in ra cũng phải là số nguồn đưa.** Không ước, không chia đều. Từ khoá chưa đủ lịch sử 12 tháng thì cột tháng thường ghi "chưa đủ 12 tháng" và không dùng để chấm. Mẫu Amazon mà nguồn chỉ có số cả nhóm biến thể thì in số cả nhóm, không đếm là mẫu bán tốt. **AI không viết số:** `reason`, `risk` và `edge` chỉ có lời; số do tool tính lại từ DB lúc `save`.
3. **Phôi phải hợp người mua.** Trả lời được "vì sao người trong ngách này muốn đúng *món* này, chứ không phải món khác in cùng hình?" thì mới đi tiếp. Ví dụ: bullet tumbler có hình viên đạn nên hợp quân nhân, cựu binh, thợ săn, cảnh sát, người chơi súng; không hợp golf.
4. **Không gợi ý lại cặp đã thua hoặc đang test.** Xem hai bảng cuối của `pairs`. *Ngoại lệ:* Chỉ xét lại cặp đã thua theo quy trình [cuu-idea.md](cuu-idea.md) khi xác định được **phạm vi lỗi** (`SKU_LEVEL`, `DESIGN_LEVEL`, `BLANK_LEVEL`, `NICHE_LEVEL`, `PAIR_LEVEL`, `EXECUTION_LEVEL`) và chứng minh được lần mới khác lần cũ ở đúng khâu gây lỗi; không truyền lỗi từ phạm vi nhỏ (vd: trả hàng trên `glass ornament`) sang phôi khác (`20oz tumbler`) khi chưa có bằng chứng.
5. **Đánh giá độ trưởng thành test (`Test Maturity`), không khóa cứng theo số tháng.** Không gắn nhãn `FAIL` chỉ vì lỗ 2 tháng đầu (12–21% cặp WIN trên 3 store đều lỗ 2 tháng đầu), nhưng cũng không chờ máy móc nếu dính lỗi nghiêm trọng (IP, trả hàng cao, economics âm không cứu được). Phân loại: `NOT_ENOUGH_EXPOSURE` / `EARLY_SIGNAL` / `ENOUGH_DATA_TO_DECIDE` / `CRITICAL_FAILURE` / `MATURE_WIN` / `MATURE_FAIL`.
6. **Không dùng `ra-don` (`mua-60.json`) để tính tổng ACOS hay CTR.** `ra-don` chỉ chứa từ khóa đã ra đơn; tổng chi phí quảng cáo và `impressions / clicks / zero-order spend` phải đối chiếu từ `nhip` và `accounting_ads`.
7. **Không cộng điểm gộp hay chỉ dựa vào `Niche WIN + Blank WIN`.** Mọi ý mới phải chứng minh cầu trực tiếp trên đúng cặp (tìm đúng món + mẫu tương đương bán tốt), tách rõ **Opportunity × Evidence Confidence + Hard Constraints** theo [cuu-idea.md](cuu-idea.md).

## Tool

Gọi bằng `bash scripts/rnd-store.sh <lệnh>`. Tên phôi / ngách trong `--phoi`, `--niche` là tên ở Bảng mã, viết thường, nhiều giá trị cách nhau `|`.

| Lệnh | Trả lời câu hỏi |
|---|---|
| `sync` | Tải số thị trường về máy. Một lần/ngày, dùng chung mọi store. Trong 7h–22h tự chỉ tải phần mới theo chỉ mục; ngoài giờ tải lại hết |
| `pairs --store=X` | Phôi nào, ngách nào, cặp nào win / yếu / thua / đang test; bảng riêng cho cặp năm trước bán được mà nay yếu |
| `products --store=X --phoi=… --verdict=win,lose` | Từng sản phẩm. Verdict: `win, win_weak, profit, new, lose, no_sale, past` |
| `images --store=X --phoi=… --limit=30 --name=ten` | Ghép ảnh sản phẩm thành một tấm; mở bằng Read |
| `ra-don --store=X [--phoi= --niche=]` | Câu khách gõ rồi **mua** hàng của store (quảng cáo, 60 ngày): đơn, tỷ lệ mua, tiền quảng cáo. Người gõ đã trả tiền nên mạnh hơn lượt tìm |
| `ra-don --store=X --lac` | Khách gõ một thứ khác nhãn ngách mà vẫn mua. Tự đọc: là ngách mới (gõ "goth birthday card" mà mua thiệp Halloween), hay nhãn Bảng mã quá rộng ("traveling" thật ra là Ý, Ireland), hay chỉ là cách gọi khác |
| `nhip --store=X [--by=niche\|phoi\|sku]` | Số bán từng tháng năm nay **và năm trước**, quảng cáo/doanh thu, trả hàng/doanh thu: đang lên hay tàn, bán một mùa hay cả năm, lãi có nhờ đốt quảng cáo không |
| `ton --store=X [--phoi= --niche= --skus=]` | Tồn kho Amazon từng ngày (số của màn Kế toán): mẫu nào hết từ ngày nào, còn đủ bán mấy ngày, các đợt hết hàng trước đó. Không kèm bộ lọc thì ra hai danh sách: nên nhập ngay, và mẫu Noel hết sớm. **Chạy trước khi viết "ngừng bán", "hết khách", "mới bán được vài chục cái"** |
| `own-kw --store=X --phoi=…` | Khách tìm từ nào thì ra sản phẩm của store |
| `market --text="a b\|c d" --by=pt` | Ngách này đang bán trên những phôi nào |
| `market --pt=tumbler --material=metal --by=niche` | Phôi này đang bán ở những ngách nào |
| `kw --has="gun gift\|ammo"` | Keyword có sẵn trong kho H10 |
| `quet --store=X [--item=5000 --gift=10000 --don=5]` | Quét **hai chiều**. (1) *Ngách mới cho phôi*: mọi ngách trong dữ liệu × phôi đang win, xếp hạng theo tỷ lệ win của chính store ở từng kiểu ngách. (2) *Thêm phôi cho ngách đang win*: mỗi ngách đang win × phôi store có mà chưa ghép, và × món store chưa làm bao giờ. **Vòng lọc bằng chứng** (`hasEvidence` trong `coverage.ts`): chỉ đưa AI cặp dưới 30 mẫu đang bán (riêng ngách đang win × phôi đang win thì đông vẫn đưa, để thử một mẫu, user chốt 29/12/2026) và có một trong bốn: kiểu ngách store win từ 3/4 trên ít nhất 4 ngách mà đủ lượt tìm; kiểu ngách store chưa thử đủ 4 ngách mà lượt tìm gọi đúng món đủ mức (để mở rộng, user chốt 29/12/2026; nhãn cao nhất là Test nhỏ, hay lẫn tên phim, đội bóng nên phải đọc nghĩa); khách gõ rồi mua từ 5 đơn; ngách đang win mà món đó có từ 1 mẫu bán chạy. Không cắt theo số lượng; lấy danh sách gộp theo ngách bằng `con-lai`. Cặp có từ 5 đơn quảng cáo trong 60 ngày (`--don`) thì được đưa ra dù ít người tìm hay thuộc kiểu hay thua, miễn còn ít người bán. Ra chung `scan.csv`. Không tốn AI, không tốn quota. Cặp đã bỏ, đã duyệt, đã có trong báo cáo thì không đưa lại (cặp bỏ hiện lại sau 90 ngày hoặc khi lượt tìm gấp đôi). Cặp ở mục `later` của báo cáo gần nhất thì lần nào cũng đưa lại kèm điều còn thiếu. Store chưa có `demandRule` thì mức lượt tìm tự tính từ các cặp đang win của store đó. Dòng (!) "PHOI_MARKET chưa khai báo" là món các ngách đang win có mua mà máy chưa quét: xưởng làm được thì thêm một dòng ở cuối bảng trong `scan.ts` Tên hãng (Yeti, Stanley, Tesla…) và tên store không phải ngách nên bị bỏ, lệnh in ra tên đã bỏ; thêm bớt ở `MAKERS` trong `lib/rnd/ip-risk.ts` |
| `tra-thieu --store=X [--limit=500]` | Sau `quet`: cặp ngách đang win × phôi đang win mà kho chưa có câu nào gọi đúng món là **chưa biết**, không phải ít người tìm. Lệnh đọc số từ biểu đồ Search Volume của Helium 10 (không tốn lượt Magnet), lưu vào kho chung; xong chạy `quet` lại. Bị chặn 429 thì dừng, số đã lấy vẫn giữ |
| `mo-lai --store=X [--xem]` | Mở lại cặp thêm phôi đã bỏ mà món có từ 3 mẫu bán chạy nhưng chưa mở trang 1, hoặc trang 1 từng bị coi là kín vì đếm cả món khác. Không đụng cặp team bấm Bỏ. Xong chạy `quet` lại |
| `y-kien --store=X` | Team R&D đã bấm **Làm / Bỏ** ý nào trên app, ai bấm, vì sao bỏ. Lệnh `quet` tự đọc các quyết định này nên không đưa lại cặp team đã bỏ |
| `con-lai --store=X [--phoi=a\|b] [--limit=150]` | Cặp `quet` đưa ra mà chưa giữ, chưa bỏ, chưa để sau. Lấy từng đợt để xét, tới khi ra 0. Còn cặp nào thì `publish` từ chối |
| `mo-ban --store=X --ban=<tên> [--tu=<bản cũ>]` | Mở bản làm thêm trong thư mục riêng: giữ kiểu ngách và mức lượt tìm, bỏ ý cũ |
| `lay-dot --store=X [--ban=] [--cap=150]` | Lấy một đợt vừa sức từ danh sách `quet`, chia đều theo loại bằng chứng, một ngách thì lấy đủ các phôi. Đợt cũ còn dở thì làm tiếp đợt đó |
| `xem-cap --store=X [--ban=] [--limit=40] [--niche=\|--phoi=]` | Giá, số bán, tiêu đề mẫu bán chạy của từng cặp chưa quyết; gọi lại để xem tiếp. **Phải xem cặp rồi mới ghi được lý do bỏ cặp đó** |
| `tach-kenh --store=X [--ghi]` | Tách store thành hai mục `X-FBA`, `X-FBM` trên app (như FASTPEACE). Tách rồi thì mọi lệnh dùng `--store=X-FBA` hoặc `--store=X-FBM`; mục FBM chỉ có số FBM, không có tồn kho và phí FBA. Giá, mẫu, lời khách của mục FBM chỉ lấy từ hàng FBM có personalized / custom (`market`, `soi`, `khen-che`, `save` tự lọc khi có `--store=X-FBM`); mục FBA xem mọi mẫu |
| `danh-dau --store=X --phoi=… --niche="a\|b" --status=approved\|rejected\|new --reason=…` hoặc `--file=quyet-dinh.json` | AI tự ghi cặp mình đã xét rồi bỏ (`rnd_pair_history` trên DB server, mọi máy dùng chung; không đè được Làm / Bỏ của team). Bỏ cặp nào thì ghi ngay cặp đó kèm lý do; xét cả đợt thì ghi một file `[{"phoi": "…", "niche": "…", "reason": "…"}]`. Không dùng để ghi thay ý kiến của team |
| `phoi [--file="…/NCE SẢN PHẨM FBA - SUP.xlsx"]` | Sup, giá vốn, MOQ, thời gian, cân nặng của từng phôi, từ file team R&D điền (tab "Sản phẩm & Phôi"). Có `--file` thì đọc lại file về máy; team sửa file thì phải chạy lại. Không kèm gì thì in bản đang có và đếm ô còn thiếu |
| `khe --pt="jewelry dish\|trinket dish" [--min=300]` | Ngách nào có người tìm đúng món này mà còn dưới 30 mẫu. Mới là danh sách để nghĩ |
| `trang1 --kw="a;b" [--text=] [--not=]` | Mở trang 1 Amazon: bao nhiêu ô đúng ngách, kèm nhãn "50+ bought in past month" và giá từng ô. Lưu lại 30 ngày cho `save` |
| `soi --text= --pt= [--not=] [--page="kw"] --name=ten` | Ghép ảnh mẫu bán chạy của người khác thành một tấm; mở bằng Read |
| `khen-che --asins=A,B` | Khách khen gì, chê gì ở mẫu bán chạy (mục "Customers say", ai cũng xem được) |
| `sv --kw="a;b;c" [--magnet=5]` | Lượt tìm lúc tra, tháng thường, mùa vụ. `--magnet` tra thêm từ còn thiếu, mỗi từ một lượt quota; không chạy hai lượt `--magnet` cùng lúc |
| `lich-su --store=X` | Lấy lịch sử lượt tìm 3 năm của Helium 10 cho từ khoá trong `ideas.json`, ghi kho chung. Không tốn lượt Magnet. Chưa dùng để chấm |
| `chup --store=X [--luot-cu]` | Sau `save`: chụp biểu đồ Search Volume mốc **5 năm** trên trang Helium 10 (số chỉ có từ cuối 2023) cho **từ khoá chính** của từng ý (tối đa 3 từ nhiều người tìm nhất, chỉ lấy từ 500 lượt/tháng trở lên), đưa lên DB; team bấm vào từ khoá là ảnh mở ra. Không cần `save` hay `publish` lại. 200 từ một lượt tra; từ nằm trong lượt tra cũ của tài khoản thì mở lại, không tốn lượt. `--luot-cu` chỉ chụp các từ đó, dùng khi cả hai tài khoản hết lượt Magnet. Chụp từng ảnh một, xoay hai tài khoản: tài khoản Yêu cầu quét (`xray`) trước, hết lượt hoặc bị chặn (429) thì sang tài khoản chính (`bulk`); cả hai cùng bị chặn mới nghỉ 1, 2, 4, 8, 10 phút, vẫn bị chặn thì dừng, phần đã chụp vẫn lên DB. Chạy lại là chụp nốt phần thiếu. Ảnh dưới 30 ngày thì bỏ qua. Không chạy cùng lúc với `sv --magnet` |
| `save --store=X` | Kiểm tra `ideas.json`, chấm điểm, xuất báo cáo |
| `publish --store=X` | Đưa bản vừa `save` lên màn AI R&D (ghi DB) |
| `go-ngach --store=X [--gui]` | Các ý trên app thuộc ngách đã phân cho team khác; có `--gui` thì chuyển sang store của team giữ ngách rồi gỡ khỏi danh sách, bản cũ vẫn giữ |
| `quay-lai --store=X [--id=…]` | Xem các bản đã đưa lên app; có `--id` thì đưa bản cũ đó lên lại. Không bản nào bị xoá |
| `nhap --store=X --ban=<tên>` | Gộp phần làm thêm vào bản đang dùng, gửi lên màn AI R&D thành **bản nháp chờ duyệt**. Team vẫn dùng bản cũ tới khi có người bấm duyệt |
| `doi-chieu --store=X [--ban=]` | Bản đang trên app có giống file trên máy không |
| `trung --store=X [--ban=]` | Ý nào trùng ngách và món với store khác. Chỉ cho người duyệt xem, không dùng để nghĩ ý (luật 1) |
| `--ban=v2` (thêm vào `save`, `publish`) | Làm trong thư mục con `<STORE>/v2/`, không đè bản đang dùng |

`market` và `kw` đọc bản đã tải về máy nên chạy song song thoải mái. Các lệnh còn lại đọc DB server: chạy tối đa 2 lệnh cùng lúc.

**Số bán của store gồm ba phần**, tool tự ghép:
- Các tháng đã chốt sổ: bảng tháng của kế toán, đủ mọi khoản phí.
- Tháng chưa chốt: số bán thật tới ngày có đơn gần nhất; lãi là **tạm tính** bằng hàm của màn Kế toán, đã trừ phần phí lưu kho và hàng trả bằng mức tháng trước của chính SKU đó. Trong báo cáo phải nói là tạm tính.
- Năm trước: chỉ có số bán (từ đơn hàng), **không có lãi theo SKU**. Đừng viết "năm trước lãi". Mẫu năm trước bán được mà nay tụt (`past`) không tính là thua: hỏi vì sao tụt (hết hàng, hình cũ, bị chép, đổi giá) trước khi bỏ ngách.

Tool báo "đơn dừng ở ngày …" thì số 0 sau ngày đó là chưa có dữ liệu.

**Hàng còn hay hết đi trước ý mới.** Mẫu đang win mà hết hàng thì nhập lại chắc ăn hơn mọi ý mới, nên dòng đầu của `notes` nói việc này. Mẫu có in năm thì nhập bản năm mới. Mẫu chỉ bán dịp cuối năm thì ghi lại cho mùa sau, không nhập ngay. `save` tự in tồn kho lên thẻ và lên mục "Mẫu có lãi mà hết hoặc sắp hết hàng"; `soat` bắt câu đoán về kho.

## Các bước

**0. Store này bán được nhờ cái gì.** Store đã có báo cáo thì chạy `y-kien` trước: với từng ý bị bỏ, hỏi lý do đó chỉ đúng cho ý này hay là một cách nghĩ sai lặp lại; nếu lặp lại thì ghi vào [bai-hoc.md](bai-hoc.md) và soát các ý khác cùng kiểu. Rồi chạy `products` cho các SKU bán nhiều nhất và đọc cột tên thật, chạy `ra-don` và `ra-don --lac`, `nhip`. Viết 3–5 câu bằng lời của mình: ai mua, mua vào dịp nào, store hơn người khác ở đâu (in sẵn hay in tên theo yêu cầu, FBA hay FBM). Nhãn ngách ở Bảng mã ghi để quản lý hàng, có thể quá rộng hoặc sai: đọc tên thật rồi mới tin tỷ lệ win theo kiểu ngách. Hiểu chưa ra thì chưa sang bước sau.

**1. Cặp nào win.** Chạy `pairs`. Chọn 2–4 phôi và 3–6 ngách mạnh theo **lãi**, xem cả cột "lãi 3 tháng" (đang lên hay đang tàn) và "SKU win/đã test" (win nhờ một mẫu hay cả dòng). Số liệu mỏng thì ghi rõ trong `about`.

**1b. Xếp kiểu ngách** (`nicheKinds`). Chia **mọi** ngách của store vào 7–10 kiểu theo ý nghĩa: cột mốc đời người, người trong nhà, địa danh, nghề nghiệp, sở thích… Xếp trước khi nhìn kết quả bán, và không xếp lại sau khi đã thấy số. `save` bắt lỗi nếu thiếu ngách, vì ngách bị quên thường là ngách thua. Nhóm "chủ đề khác" gồm những thứ không giống nhau nên không dùng làm bằng chứng. Phôi đang win không có nghĩa là ngách nào đặt lên cũng win: glass ornament của MALFIRST win 14/18 địa danh nhưng chỉ 6/28 sở thích.

**2. Vì sao win.** Với mỗi phôi mạnh: `images` rồi mở ảnh, và `own-kw`. Nhìn ảnh để biết thật sự đang bán gì, vì nhãn ngách hay quá rộng ("men" có thể là thợ sửa chữa, phi công, coach). Viết chân dung phôi: lý do mua, hợp ai, không hợp ai.

**3. Chứng minh cái đang có** (`current`): 4–8 cặp đang WIN, lãi lớn nhất. Mỗi cặp ghi bộ lọc `market` và keyword như một ý mới để trả lời: Amazon còn nhu cầu không, mẫu nào đang bán, khách có tìm không. Cặp nào đáng thêm mẫu thì để ở `ideas` hướng `them_mau`, không để cả hai chỗ.

**4. Tìm ý tưởng.** Chạy `quet` trước, xét hết danh sách nó đưa ra rồi mới tự nghĩ thêm. Danh sách đã qua vòng lọc bằng chứng, chừng vài chục tới hai trăm ngách mỗi store. Làm từng store một, không chạy nhiều agent cùng lúc: đọc tên ngách và loại trước, chỉ ngách còn lại mới mở Amazon (bước tốn nhất). **Vòng này phải khép:** `con-lai` lấy một đợt → từng cặp quyết giữ để kiểm chứng, để sau, hoặc bỏ kèm lý do (`danh-dau --file=`) → lấy đợt kế, tới khi `con-lai` ra 0. Không dừng vì "đã đủ ý", không lấy số ý của store khác làm mức. Lần 28/12/2026 mỗi store chỉ xét khoảng 160 cặp đầu bảng, phần không chọn không ghi lý do, nên sót hàng nghìn cặp. Vì sao xét hết: tự nghĩ thì chỉ xét được vài chục cặp trong hàng nghìn ngách. `quet` chưa mở trang 1 Amazon và chưa hiểu nghĩa, nên cặp nào cũng phải qua bước 5. Xét nhóm "Khách đã gõ rồi mua" trước: đọc câu gõ bằng `ra-don` để biết là ngách mới thật hay chỉ là chữ tả món hàng. Cặp nhóm này mà `save` vẫn đánh rớt vì đã đông thì chuyển sang `later`, không cho vào `rejected`. Với chiều thêm phôi, cột "mẫu bán mạnh của món này" cho biết ngách có mua món đó không; nó giúp chọn món để xem, không phải lý do để làm. Sau đó dùng `khe` cho từng phôi mạnh, không bắt đầu từ danh sách mẫu bán chạy. Trọng tâm là hai câu hỏi: *phôi của store còn bán được cho ngách nào* (`ngach_moi`) và *ngách đang win còn bán được phôi nào* (`phoi_moi`, `ghep_win`). Mỗi phôi mạnh nên có 2–3 ngách mới, mỗi ngách mạnh nên có 1–3 phôi mới, nếu dữ liệu cho phép. Report gom `ngach_moi` theo phôi và `phoi_moi` theo ngách của `basedOn[0]`:
- `ngach_moi`: giữ phôi win, tìm nhóm người khác cũng có lý do mua đó.
- `phoi_moi`: giữ ngách win, xem `market --text=<ngách> --by=pt` để biết ngách này mua những món nào, rồi chọn món còn ít người bán. Ưu tiên phôi store đã từng làm, rồi tới món đã có sup trong file (cột "sup" của `quet`). Món chưa có sup nào **vẫn là ý bình thường**: phôi mới thì chưa có P/L là đúng (user chốt 28/12/2026). `plan` phải có bước tìm xưởng, xin mẫu; `risk` nói rõ chưa có xưởng. Thẻ ý trên app có ô cho team điền giá vốn về kho và phí FBA, điền đủ là ra P/L.
- Phôi có ba mức, máy tự tính từ Bảng mã mọi store và hiện trên thẻ: store đã có, store khác trong công ty đang làm (ghi tên store), công ty chưa làm và phải tìm xưởng. Bằng chứng ngang nhau thì xét mức dễ trước. Mức 3 vẫn là ý bình thường.
- Cặp "mang sang thử" (`soldAt`): món bán được ở ít nhất hai và một phần ba số ngách cùng kiểu, còn ít người bán, mà ngách này chưa ai bán mạnh nhưng có người tìm: đủ lượt tìm quà, hoặc một phần năm mức tìm đúng món. Ý nào cũng phải có cả người tìm lẫn người mua (user chốt 30/12/2026). Giữ khi người trong ngách có cùng lý do mua, một mẫu thử.
- `ghep_win`: ngách win × phôi win mà store chưa ghép. Màn hình xếp chung với `phoi_moi` vào nhóm "Thêm phôi cho ngách đang win". Xét loại này trước `phoi_moi`, vì không phải tìm nguồn mới.
- Cách chọn phôi cho ngách đang win (MALFIRST: ngách đã có phôi win rồi thêm phôi khác thì win 13/20, các cặp còn lại 65/173):
  1. Phôi mới phải là quà cho **đúng dịp đó**: kỷ niệm cưới từ thiệp sang ornament, sang khối cắm bánh thì win; khăn bếp cho mèo, cho chó thì không.
  2. Lấy câu chữ, nét vẽ đang win, nhưng phải mở trang 1 trước: câu của ornament có thể đã nằm trên đúng phôi mới của người khác. Trùng thì đổi câu, không đổi được thì bỏ.
  3. Mỗi cặp một mẫu. Store đã làm phôi đó cho người nhận gần giống mà lãi mỏng thì nói trong `risk`.
- `them_mau`: cặp đang win nhưng còn thiếu mẫu. Ghi `targets` (từng mẫu thiếu, có từ khoá riêng) và `similar` (mọi SKU **cùng phôi, cùng kiểu** store đã bán, kể cả SKU thua và SKU được ghi ở ngách khác tên). Cùng kiểu là thắng nhờ cùng một điều: thiệp ghi số năm không làm chứng cho thiệp không ghi số năm. `save` in dòng (!) khi còn SKU ngách gần tên chưa kể.
- Máy tự tìm chỗ thiếu cho `them_mau` (`scan-mau.ts`): với từng cặp đang win, lấy chữ khách gõ trong kho từ khoá và trong câu đã ra đơn, bỏ chữ store đã có trong tên mẫu, chỉ giữ chữ có người tìm, có người mua và dưới 30 mẫu. Lượt chạy tự động xét các cặp này trước. Đã xét thì 90 ngày sau mới đưa lại; ý được giữ sẽ thay dòng "đang bán" của cặp đó trên app.
- `current` có dịp chỉ một lần (250 năm lập quốc, World Cup 2026): ghi `"once": "dịp nào, hết ngày nào"`. Thẻ sẽ ghi "Dịp một lần, không thêm mẫu" dù số đang đẹp. Không đề xuất mẫu mới cho dịp như vậy.

**5. Kiểm chứng từng ý.**
- **Đông hay ít trước.** `trang1` cho từ khoá gọi đúng món, ghi từ khoá đó vào `page`. Tool đếm mọi mẫu cùng loại hàng cho ngách (mọi chất liệu, mọi giá). Từ 30 mẫu, hoặc trang 1 kín từ 3/4 ô: đã đông. Trang 1 chỉ đếm ô vừa đúng ngách vừa đúng món. Đã đông chỉ được giữ khi chính store từng win ≥ 3/4 trong ≥ 4 ngách cùng kiểu cũng đông như vậy, hoặc ngách và phôi đều đang win ở store (`ghep_win`), và lúc đó `plan` chỉ có **một mẫu thử**. Còn lại đưa xuống `rejected`.
- Chữ trong ngách hay lẫn người nhận: "niece jewelry dish" ra phần lớn là khay tặng dì. Đọc tiêu đề rồi loại bằng `exclude` hoặc `not`, không để số đếm sai.
- `market` lọc đúng ngách và đúng phôi. Đọc danh sách "Mẫu bán nhiều nhất": nếu phần lớn là hàng khác loại thì siết `text`.
- `kw` rồi `sv`. Lấy 3–6 biến thể **sát** khác nghĩa nhau và thêm tối đa 2 keyword **rộng**. Khác nghĩa là khác người nhận, dịp, mốc hoặc tên gọi phôi (jewelry dish, trinket dish); chỉ khác số nhiều, "the", năm hoặc chữ christmas là trùng, tool từ chối. Keyword rộng phải nhắc đúng ngách. Thiếu biến thể sát thì tra `sv --magnet`; vẫn không có thì để trống, không lấy keyword lệch thế vào. Hai kiểu: **sát** (đúng ngách và gọi tên phôi, "marine tumbler") và **rộng** (chỉ có người nhận, "marine corps gifts for men"). Tool tự phân loại và chấm bằng keyword sát. Keyword rộng chỉ cho biết có người mua quà cho ngách, không chứng minh họ muốn phôi này.
- `market` luôn ghi `pt` của đúng phôi. Ghi đủ mọi tên gọi của món: khay sứ là `dish|jewelry dish|trinket dish|ring dish|jewelry tray|trinket tray|tray`, ghi mỗi `tray` thì khay cho vợ đếm ra 12 mẫu trong khi thật có hơn 50, nhãn sai từ Test nhỏ lên Nên làm. Chỉ bỏ `pt` khi crawl chưa có phôi đó trong ngách; lúc đó cổng chỉ được tối đa "yếu".
- So giá: mẫu thị trường rẻ hơn hẳn giá store đang bán phôi đó thì nói thẳng trong `risk`. Tool không đếm mẫu rẻ hơn **nửa giá store** (`CHEAP_RATIO`): que cắm bánh 6 đô không chứng minh khách mua khối trái tim 16 đô.
- **Giá thị trường** trên thẻ do `save` tự tính (`phoi-price.ts`), giá giữa của các mẫu đúng phôi (kiểu dáng, cỡ, chất liệu trong tên phôi) **và đúng ngách** bán từ 50 cái/tháng, bỏ hàng bán theo bộ và mẫu rẻ hơn nửa giá store. Ngách chưa đủ 3 listing thì lấy mọi ngách trên phôi đó và thẻ ghi rõ; số này chỉ là mặt bằng giá của phôi. Cả phôi cũng chưa đủ thì ghi chưa đủ mẫu, đừng lấy phôi khác thế vào. Cột giá của lệnh `market` vẫn là giá theo bộ lọc của ngách, có thể lẫn loại khác.
- Nhìn cột **tháng thường**, không nhìn số lúc tra: tháng 11–12 phồng vài lần vì Giáng sinh.
- **Mức của store** (`demandRule`, do R&D đặt; MALFIRST: 5.000 cho "ngách + món", 10.000 cho "ngách + quà", đạt một là đủ). Tool tự cộng mọi keyword trong kho nhắc tới ngách, theo số Helium 10 lúc tra (người dùng bỏ cách tính trung bình 12 tháng vì phần lớn keyword chưa đủ lịch sử). Số tra vào tháng 11–12 cao hơn ngày thường, nên đạt mức nhờ hàng Giáng sinh thì nói rõ trong `risk`. Lọc theo `text` và `not` của `market`, nên từ dính nghĩa khác phải nằm trong `not` ("boston terrier gifts" là giống chó). Mức này là sàn nhu cầu, không đoán được mẫu nào win: cặp cũ của MALFIRST đạt mức win 62/153, chưa tới mức win 17/31.
- **Lượt "tìm quà"** chỉ cộng câu có gift, present, keepsake, souvenir, hoặc decor (trừ trang trí tiệc, xe, sân). "Decorations" không cộng: "golf cart christmas decorations" là người trang trí xe.
- **Chỉ đưa AI nhóm tốt** (`worthAi`, user chốt 30/12/2026): có người gọi đúng món, khách của store đã mua, kiểu ngách win từ 3/4, thêm mẫu, team mở lại, hoặc để sau. Cặp chỉ có lượt tìm quà chung nằm ở `weak` trong `scan.json`, chưa bị ghi là bỏ; `tra-thieu` tra câu "ngách + món" cho cả nhóm này (không tốn lượt Magnet), câu nào có từ 100 lượt/tháng thì lần quét sau cặp tự lên nhóm tốt; xét thì `quet --ca-yeu`.
- **Người tìm** (ý mới): `save` chặn khi gọi đúng món chưa tới 1/5 mức và tìm quà chưa đạt mức, trừ khi store đã có đơn, kiểu ngách win từ 3/4, hoặc có từ 3 mẫu đúng món bán chạy.
- **Người mua** (ý mới): `save` chặn khi không có bằng chứng nào trong các thứ sau: mẫu bán từ 50/tháng, ô trang 1 đúng món ghi đã bán từ 50, đơn của store từ câu nhắc ngách, kiểu ngách win từ 3/4, món đang bán được ở ngách cùng kiểu (`soldAt`).
- **Chữ dùng để cộng lượt tìm phải là cách gọi của đúng ngách.** Mặc định lấy `text` của `market`. Nếu `text` đã gộp ngách sát bên để đếm người bán thì ghi thêm `demandText` chỉ có đúng ngách: new knee dùng `knee`, không cộng thay khớp háng; first job không cộng "new job". Đạt mức nhờ ngách hàng xóm là đạt sai. Câu có đủ chữ mà cho người khác ("mothers day card to daughter in law" khi đếm mother in law) thì bỏ bằng `demandNot`, đừng thêm vào `not` của `market` vì tiêu đề hàng hay liệt kê nhiều người nhận. Tool khớp chữ không theo thứ tự và không phân biệt số nhiều, nên phải đọc các từ được cộng: chữ "great grandma" cộng cả "great gifts for grandma". Cần đúng cụm thì đặt trong ngoặc kép, chỉ dùng được ở `demandText` và `demandNot`: `"\"great grandma\""`, `"\"cowboys gifts\"|dallas"`. `demandNot` thay hẳn `not` của `market` khi cộng từ khoá, nên phải chép lại các chữ đã có ở đó.
- Bẫy chữ: "ninja blend boss tumbler" không phải boss, "pokemon 30th anniversary" không phải anniversary, "kpop demon hunters" không phải hunting.
- Bỏ ý dính thương hiệu, phim, đội thể thao, nhân vật, bài hát.

**5b. Khác gì mẫu đang bán chạy** (`edge`, bắt buộc với mọi ý trong `ideas`). Chạy `soi` rồi **mở ảnh ra xem**, chạy `khen-che` cho 3–5 mẫu bán chạy nhất. Viết bốn câu: `seen` mẫu đang bán trông thế nào, `gap` còn thiếu gì hoặc bị chê gì, `ours` mẫu của mình khác ở đâu, `worth` vì sao khách trả giá của store. `quotes` chép nguyên lời khách kèm ASIN. Luật:
- Cái khác phải nhìn ra được trên ảnh hoặc trong câu chữ. "Đẹp hơn", "chất lượng hơn" không phải là khác.
- Chỉ hứa điều phôi của store làm được. Không chắc thì viết "phải kiểm mẫu xưởng".
- Amazon gộp review của cả nhóm biến thể, nên lời chê chỉ dùng cho chất liệu, độ bền, đóng gói, không dùng để nói về ngách.
- `soi` phải kèm `--page`: nhiều mẫu chỉ hiện ở trang 1 Amazon, không có trong dữ liệu quét. Xem hết các tờ ảnh rồi mới viết.
- Chỉ xem được một phần Amazon nên không nói tuyệt đối ("không ai", "không mẫu nào", "mẫu nào cũng", "toàn", "duy nhất"): `save` chặn các chữ này. Viết "phần lớn…", "trong các mẫu đã xem chưa thấy…", và nêu luôn mẫu gần giống đã có người làm.
- Mẫu định làm mà trang 1 đã có gần y hệt (cùng câu, cùng kiểu trình bày) thì chuyển xuống `rejected`.
- Lời khách của sản phẩm khác ngách thì câu chữ phải nói rõ là món nào ("khay cùng cỡ gửi con gái bị chê nhỏ"); màn hình tự hiện tên sản phẩm cạnh lời khách.

**5c. Mẫu tham khảo để redesign** (`ref`, mọi ý trong `ideas`). Xem cạnh tranh và tìm ý vẽ là hai việc khác nhau:
- **Cạnh tranh** chỉ xét mẫu cùng phôi, và có tính điểm.
- **Tham khảo** lấy mẫu bán từ 50 cái/tháng ở mọi chất liệu và phôi, để người làm mẫu xem có vẽ lại lên phôi của mình được không. Không tính điểm, vì giá vốn và lãi khác.

Mở thêm trang 1 cho 1–4 câu rồi ghi vào `ref.pages`: câu tìm quà của ngách ("knee replacement gifts"), món khác ("granddaughter ornament"), ngách sát bên ("broken leg ornament"). Mỗi mẫu chỉ được khác **một thứ**: khác phôi thì phải đúng ngách (`ref.text`, có thể thêm cách gọi khác của chính ngách đó), khác ngách thì phải cùng loại món (`ref.near`, ngách sát bên). Ngách sát bên phải **cùng người nhận**: người gãy chân gần với người mổ gối, còn người làm nghề vật lý trị liệu thì không. `save` tự bỏ hàng của team, hàng dính thương hiệu, thủy tinh thổi, đồ móc len và quà ngược chiều ("Aunt Gifts from Niece" không phải quà cho cháu gái). Sau `save` đọc hết tiêu đề **và mở ảnh** trong `refs`, hỏi từng mẫu "người nhận có phải người trong ngách này không", mẫu lạc thì thêm vào `ref.exclude` hoặc `ref.not`. Số mới có thể làm sai câu đã viết ("chưa thấy mẫu nào bán mạnh"): đọc lại `reason`, `risk`, `edge`.

**6. Viết `output/rnd-store/<STORE>/ideas.json`**, không giới hạn số ý ngoài `current`: ý nào qua đủ các bước kiểm chứng thì giữ, không độn cho đủ số. Ý đã cân nhắc rồi bỏ thì ghi vào `rejected` kèm lý do.

**`later` khác `rejected`.** `rejected` là đã đủ thông tin và câu trả lời là không. `later` là có căn cứ nhưng còn thiếu một điều cụ thể mới quyết được: chờ kết quả mẫu làm trước, giá vốn đã có mà đang lỗ, phải kiểm mẫu, chờ tới mùa. Chưa có xưởng hay chưa có giá vốn **không** phải lý do để sau. Ghi `reason` (vì sao đáng giữ) và `missing` (thiếu gì, có rồi thì xét tiếp), không kèm số; số đơn do tool điền. Không nói được thiếu gì thì đó là `rejected`. Đầu mỗi lượt chạy đọc lại `later` của báo cáo trước và hỏi điều còn thiếu đã có chưa. `soat` bắt cặp nằm ở hai nơi, và bắt lý do kiểu "chưa có nguồn", "để sau" còn nằm trong `rejected`.

```json
{
  "store": "TÊN STORE",
  "phoi": [{ "phoi": "bullet tumbler", "why": "…", "fit": ["…"], "unfit": ["…"] }],
  "current": [{ "niche": "marine", "phoi": "bullet tumbler", "market": { "pt": "tumbler", "text": "marine corps|usmc" }, "keywords": ["marine corps gifts for men"], "reason": "Vì sao cặp này bán được và còn đẩy tiếp được không" }],
  "ideas": [{
    "direction": "ngach_moi",
    "niche": "gun lovers", "phoi": "bullet tumbler",
    "basedOn": [{ "niche": "hunting", "phoi": "bullet tumbler" }],
    "market": { "pt": "tumbler", "text": "gun lover|shotgun|ammo" },
    "keywords": ["gun gifts for men", "shotgun shell tumbler"],
    "page": "gun lover tumbler",
    "ref": { "text": "gun lover|shotgun|ammo", "near": "hunting", "pages": ["gun gifts for men", "hunting ornament"], "not": "toy", "exclude": [] },
    "kind": "sở thích",
    "edge": { "seen": "…", "gap": "…", "ours": "…", "worth": "…", "quotes": [{ "asin": "B0…", "text": "lời khách, chép nguyên" }] },
    "reason": "Vì sao người này mua đúng món này",
    "plan": ["Mẫu 1: …", "Mẫu 2: …", "Khi nào lên kệ"],
    "risk": "…"
  }, {
    "direction": "them_mau", "niche": "wedding anniversary", "phoi": "glass ornament", "…": "như trên",
    "targets": [{ "name": "Năm 5", "text": "5th anniversary|5 year anniversary", "keywords": ["5 year anniversary gift for him"] }],
    "similar": { "name": "năm không tròn mốc", "skus": ["SKU1", "SKU2"] }
  }],
  "phoiOptions": { "bullet tumbler": { "personal": "Cá nhân hoá được không, bằng cách nào", "pack": "Đóng gói đẹp hơn mẫu đang bán được không", "bundle": "Gộp bộ được không, với món gì" } },
  "nicheKinds": { "sở thích": ["hunting", "golf"], "nghề nghiệp": ["police"] },
  "nicheText": { "hunting": "hunting|hunter|deer" },
  "demandRule": { "item": 5000, "gift": 10000 },
  "rejected": [{ "niche": "golf", "phoi": "bullet tumbler", "reason": "…" }],
  "later": [{ "niche": "firefighter", "phoi": "whiskey glass", "reason": "Vì sao đáng giữ", "missing": "Còn thiếu gì" }],
  "notes": "Mỗi dòng một việc nên làm, gấp nhất đứng đầu\nViệc thứ hai",
  "about": "Số liệu lấy từ đâu, tới ngày nào, chỗ nào chưa chắc"
}
```

`notes` là thứ team đọc đầu tiên: tối đa 7 dòng, dòng nào cũng là việc làm được, không giải thích cách tính. Mọi điều về độ tin cậy của số liệu để ở `about` (màn hình đặt ở cuối).

`basedOn` phải là cặp có thật của store (đúng tên trong `pairs`). `market`: `pt`, `material`, `niche`, `text`; phải có `niche` hoặc `text`. Phôi ghi rõ chất liệu (glass ornament) thì phải có `material` (`glass`): mẫu gỗ, nhựa bán tốt chỉ là tham khảo, không làm ý đạt. Thêm `exclude: ["ASIN"]` để bỏ mẫu sai, `not: "appendix|teeth"` để bỏ mọi tiêu đề dính chữ đó. `nicheText` ghi cách khách gọi một ngách khi tên ở Bảng mã không phải chữ khách gõ; tool dùng nó để đếm ngách cũ của store đông hay ít. Ở mọi trường `|` là "hoặc" (`tumbler|mug`); trong `text` dấu cách là "và". `plan` nói cụ thể: mấy mẫu, mỗi mẫu vẽ gì, khi nào lên kệ. Không tự đặt ngưỡng dừng trong `plan`: report in quy tắc dừng chung (`STOP_RULE`), đếm từ **đơn đầu tiên**. Đếm từ ngày lên kệ là sai: 72/79 mẫu win của MALFIRST phải 2–3 tháng mới có đơn đầu.

**Phôi và giá vốn** do `save` tự in lên thẻ: sup, giá, MOQ, thời gian, cân nặng, kích thước, lô gần nhất của chính store, và lô thử nhỏ nhất (MOQ × giá trong file). AI không viết các số này vào lời. Giá trong file là giá sup báo; sup trong nước (thiệp, sỏi, quilling) còn cộng card, túi, ship nên giá về kho cao hơn, xem dòng "về kho" của lô gần nhất. Ô kích thước ghi "chưa ghi" thì không tự điền, và không hứa cỡ mẫu trong `edge`.

Cùng mục đó `save` in thêm các tiêu chí của SOP R&D 2026 (tab "1. NGHIÊN CỨU PHÔI"), chưa chấm điểm:
- **P/L mỗi cái.** Phôi store đã bán từ 100 cái trong năm: cột "Thật" lấy mọi số từ Báo Cáo Tháng (SKU Monthly) trong Accounting; phí Amazon là tiền trừ thật, không lấy mức chuẩn trên Bảng Mã. Cột "khi test" giữ như cột thật và chỉ nâng quảng cáo lên 30% doanh thu. Khi win thì xem cột thật. Phôi mới: hai cột test (quảng cáo 30%) và win (25%) theo công thức SOP. Màn hình không in chú thích SOP dưới bảng, cách tính nằm ở nút "Cách tính"; thiếu giá vốn hoặc phí FBA thì ghi thiếu, không đoán; team điền thẳng trên thẻ (bảng `rnd_phoi_costs`, một lần cho mỗi store × phôi).
- **Phí FBA, cân nặng; hạn đặt hàng** (tháng lên kệ trừ thời gian hàng về thật của phôi); **3 từ khoá lớn nhất** của loại hàng (mốc 10.000 chỉ để tham khảo, không dùng để loại phôi); **số ngách** có mẫu bán tốt; **số mẫu cá nhân hoá, theo bộ, có hộp quà**.
- `phoiOptions` do AI viết, bắt buộc cho mỗi phôi có trong `ideas`, không kèm số. Xem ảnh mẫu bán chạy rồi mới trả lời; không được thì nói không được và vì sao.
- Kế hoạch lên kệ tháng X mà đặt hàng bây giờ cũng không kịp thì `save` và `publish` từ chối: dời tháng, hoặc ghi rõ "dùng hàng đang có". Phôi đang lỗ thì `save` nhắc: nói rõ trong `risk`.

**7. `save`.** Tool từ chối thì sửa đúng lỗi được báo, không lách (đổi tên ngách để né cặp đã làm là lách). Ngách ít mẫu thì đọc **hết** các mẫu được đếm, kể cả mẫu không bán được: sai vài mẫu là đổi kết luận. Rồi đọc **từng tiêu đề** trong `stat.top` của `result.json`. Mẫu không đúng ngách hoặc không đúng phôi ("Marine" là tên màu cốc, thiệp nhạc lẫn vào thiệp nổi) thì thêm ASIN vào `market.exclude` và lưu lại, lặp tới khi mọi mẫu bán ≥ 50 đều đúng (`stat.top` xếp theo số bán, đọc tới dòng 50 là đủ; danh sách dài thì đọc ít nhất 40 mẫu đầu). Sai quá nhiều thì siết `text`. Report in danh sách này ra cho người đọc bấm kiểm tra.

**7b. Tự soát logic từng ý.** Đọc lại cả ý như người chưa biết gì, trả lời đủ các câu dưới. Câu nào "không" thì sửa hoặc chuyển ý xuống `rejected`:
- Lịch lên kệ có khớp dòng mùa mà tool in ra không? Mùa lấy theo từ khoá **gọi đúng món**: "retirement gifts" đỉnh tháng 5 nhưng "retirement ornament" chỉ có người tìm tháng 11–12. Muốn bán ngoài mùa thì ghi rõ là một mẫu thử thêm, và trừ 2–3 tháng chờ đơn đầu.
- `basedOn` có cùng kiểu với ý không? Không lấy cặp to nhất của store cho đẹp (khay phù dâu không chứng minh khay đồng nghiệp).
- Mẫu đề xuất có đúng loại đang bán mạnh trong danh sách mẫu không? Nến bán chạy năm 1 và 5 thì không đề xuất năm 25 và 50.
- Chi tiết của mẫu win có ý nghĩa riêng không? Đôi voi bán ở năm 14 vì đó là năm ngà voi, chép sang năm 5 là vô nghĩa.
- Lý do bỏ ý này có áp được cho ý khác đang giữ không? Đã bỏ khay cho bạn vì hết bán thì không giữ khay đồng nghiệp.
- Phôi mới có bị Amazon hạn chế không? Hàng dễ chảy (nến, sô cô la): kho FBA Mỹ không nhận từ 15/4 tới 15/10.
- `reason`, `edge`, `plan`, `risk` có câu nào chọi nhau, hoặc chọi với số tool in ra không? (viết "gần như chưa ai bán" trong khi tool đếm được vài chục mẫu)
- Có đang làm chỉ vì thấy người khác bán chạy không? Bỏ câu đó đi mà ý không còn lý do nào thì bỏ ý.

- Câu "dùng lại nét vẽ của mẫu đang win" chỉ được viết sau khi **mở ảnh đúng SKU đó** (`images --skus=`). Từng ghi "nét vẽ trắng" trong khi mẫu y tá đang win là hình vẽ màu.
- Lời khách chê có đúng với chính phôi của store không? Chê "tưởng hình nổi, hoá ra in phẳng" thì mẫu in phẳng của mình cũng dính: phải nói cách chụp ảnh để tránh, không được coi là điểm hơn.
- Mẫu ghi năm: bản năm mới là **biến thể mới có mã riêng**, không thay hình trên listing cũ (kho còn hàng năm cũ, khách nhận nhầm).
- Vẽ công trình, tượng, khách sạn, tác phẩm nơi công cộng: ghi vào `plan` là phải hỏi quyền dùng hình, kèm một cảnh thay thế không vướng. Hạt đậu Cloud Gate ở Chicago là tác phẩm có bản quyền.

**7c. `soat`.** `save` và `publish` tự chạy bộ luật ở `lib/rnd/store-agent/review.ts` và từ chối nếu còn mâu thuẫn; `soat --store=X --app` soát bản đang hiện trên app. Luật đang có: số bán hoặc số thị trường cũ hơn 14 ngày mà `about` không nói, đếm lẫn người nhận khác (bà cố, con dâu, mẹ kế, mẹ đỡ đầu), hai lịch trên một thẻ, lên kệ không kịp dịp, "chỉ bán tới tháng X" khi số bán dừng ở tháng X, "nhiều người gõ nhất" sai với số, vừa giữ vừa loại, loại chỉ vì chưa có mẫu bán mạnh, bảo thử món khác mà món đó cũng đã loại.

**Khi bị chỉ ra một chỗ sai**, đừng sửa câu đó rồi thôi, cũng đừng vội viết luật:
1. Tìm **vì sao lúc đó mình nghĩ sai**, ghi vào `bai-hoc.md` theo mẫu ở cuối file. Cùng gốc với bài cũ thì thêm ví dụ vào bài cũ.
2. Soát lại cả báo cáo bằng cách nghĩ mới, vì một cách nghĩ sai thường hỏng nhiều chỗ.
3. Chỉ khi máy so được số với số, ý với ý thì mới thêm luật vào `review.ts` kèm test. Luật nào đổi điểm hoặc nhãn thì đo trên cặp đã có kết quả trước; không khớp lịch sử thì bỏ, kể cả khi nghe hợp lý.

**8. `publish`.** Chỉ chạy khi bước 7 đã sạch và người dùng đồng ý đưa lên app. Đưa xong chạy `doi-chieu`. Bản làm theo đợt (`lay-dot`) thì `publish` từ chối, dùng `nhap`.

## Làm thêm theo đợt và chạy tự động

Store có cả nghìn cặp chưa xét thì làm từng đợt 150 cặp: `mo-ban` → `quet` → `lay-dot` → `xem-cap` tới hết → kiểm chứng, viết ý, `danh-dau --file=` → `con-lai` ra 0 → `save` → `nhap`. Lần sau `lay-dot` đưa đợt kế.

`bash scripts/rnd-auto/run.sh STORE [--quet] [--gui]` làm cả chuỗi này bằng Claude CLI, không cần người ngồi cạnh. AI chỉ gọi được tool qua `scripts/rnd-auto/tool.sh`: khoá sẵn store và bản, không có `publish`, `quay-lai`, `sync`, `chup`, không tra lượt Helium 10 mới. `--gui` đưa ý mới vào thẳng danh sách trên app, ghi chữ "Gợi ý" (người dùng chốt 30/12/2026). Hết hạn mức 5 giờ của Claude thì tự chờ mở lại rồi chạy tiếp (tối đa 2 lần), hết hạn mức tuần thì dừng. Đứt vì chuyện khác thì chạy lại đúng lệnh cũ. Sửa cách làm của lượt tự động ở `scripts/rnd-auto/prompt.md`.

`bash scripts/rnd-auto/dem.sh --gui` là lượt tối theo team, 22h thứ Ba FBA 1 (BOZSPACER, WARMSTOREY), thứ Năm FBA 2 (LIMIMA, FASTPEACE), thứ Bảy FBA 3 (MALFIRST, EKASPEEK): tải số thị trường, tra từ còn thiếu, chạy 120 cặp mỗi store (dừng ở mức quy đổi $6), chụp biểu đồ, đưa ý lên app. Store còn trên 20 "Gợi ý" chưa ai bấm Làm / Bỏ (`cho-duyet --store=X`) thì bỏ qua. Món chưa khai báo trong `PHOI_MARKET` mà từ 2 ngách đang win có mua thì `quet` tự quét theo tên loại hàng; món chỉ một ngách mua thì ghi tên vào bản nháp. Bản nháp kèm tối đa 15 cặp AI bỏ dù số liệu tốt (`lib/rnd/store-agent/doubt.ts`); người duyệt bấm "Cho AI xét lại" thì lần quét sau đưa lại và bắt mở trang 1. `--store=A,B --het --gui` làm hết đợt này tới đợt khác cho tới khi không còn cặp mới. `--team=1|2|3` chạy ngay một team, `--xem` chỉ in tên store. Lịch mẫu `scripts/rnd-auto/lich.plist`, chưa bật.

DB local trên máy này không có số thị trường và thiếu số bán mới: mọi lệnh đều phải chạy qua `rnd-store.sh` (đọc DB server), không trỏ `RND_DB_URL` về local.

## Cách chấm

| Cổng | Đậu | Yếu | Rớt |
|---|---|---|---|
| Store đang có | Ý mới: từ 4 ngách **cùng kiểu** trên đúng phôi này đã có kết quả và ≥ 3/4 win. Cặp đang bán: đang WIN | Chưa đủ 4 ngách cùng kiểu, hoặc win dưới 3/4; hoặc store chưa làm phôi này | Không có cặp gốc có lãi |
| Đông hay ít | Dưới 30 mẫu **và** trang 1 kín dưới 3/4. Thêm mẫu cho cặp đang win: ít nhất nửa số mẫu đề xuất dưới 30 | Đã đông nhưng store từng win ≥ 3/4 trong ≥ 4 ngách cùng kiểu cũng đông như vậy: thử một mẫu | Đã đông và store chưa từng thắng ở chỗ như vậy |
| Khách tìm (store có `demandRule`) | Cộng cả nhóm keyword, số Helium 10 lúc tra: "ngách + món" đạt mức `item` **hoặc** "ngách + quà" đạt mức `gift` | Chưa nhóm nào tới mức | Chưa tới mức và gần như không ai tìm |
| Khách tìm (store chưa có mức riêng) | Keyword **sát** ≥ 500 vào tháng thường (chỉ tính keyword đủ 12 tháng) | Keyword sát nhỏ hoặc theo mùa, mới có keyword rộng | Gần như không ai tìm |

Cặp đang bán (`current`) không có cổng đông hay ít; thay vào đó là cổng **thị trường**, chấm xem khách còn mua không: đậu khi có từ 5 mẫu bán ≥ 50/tháng và có mẫu mới ≤ 1 năm, yếu khi 2–4 mẫu, rớt khi dưới 2 mẫu (biến thể chỉ khác con số hoặc trùng nguyên tiêu đề tính một lần, không đếm mẫu rẻ hơn nửa giá store). Với ý mới, số này vẫn hiện để tham khảo nhưng không chấm.

**Nên làm không phải là chắc thắng.** Đo 28/12/2026 trên 7 store, chỉ nhìn các mẫu lên kệ trước: mẫu đầu tiên ở ngách mới có đủ bằng chứng win 65/105 (chưa đủ bằng chứng thì 9–15%); thêm mẫu vào cặp có ≥ 4 mẫu và ≥ 3/4 win thì win 25/28; vào cặp mới 1–3 mẫu, win hết thì 35/75. Thẻ in sẵn các tỷ lệ này. Nhãn nói mức chắc chắn, không nói làm cái nào trước: trong cùng nhãn, ý có nhiều khách gõ đúng tên rồi mua hơn đứng trên.

Ba cổng đậu là **Nên làm**; có cổng yếu là **Test nhỏ**; có cổng rớt là **Chưa đủ căn cứ**: `save` từ chối, chuyển ý đó xuống `rejected`. Khi cổng store đã đậu bằng bằng chứng cùng kiểu thì keyword sát yếu không đánh rớt ý: 14/15 cặp khay đang win của MALFIRST có keyword sát dưới 500. Đo lại 26/12/2026 trên 931 cặp đã có kết quả của 7 store (tính cả tháng 12): ít người bán + kiểu store hay win thì win 86/92, trong đó cặp vừa thiếu lượt tìm vừa chưa ai bán mạnh vẫn win 39/42. Đừng tự hạ nhãn vì hai lý do này. Nhưng cũng đừng khoe con số đó: riêng việc nằm trên đúng phôi mạnh của store đã cho 84%, luật này chỉ thêm khoảng một phần mười. (Số thị trường lấy ở hiện tại, không phải lúc lên kệ.) Người duyệt mới là người quyết.

**Giới hạn đã đo trên MALFIRST:** keyword và số mẫu trên Amazon không phân biệt được mẫu sẽ win với mẫu không win (xấp xỉ tung đồng xu). Bằng chứng cùng kiểu và luật "ít người bán" khớp với kết quả cũ hơn, nhưng cả hai chưa được kiểm trên một đợt lên kệ mới. Đừng nói với người dùng là agent "đoán đúng".
