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

## Bốn luật

1. **Không dùng dữ liệu store khác.** Không gõ tên store khác vào lệnh, không mở thư mục `output/rnd-store/` của store khác, không viết "store kia đã win". Dữ liệu dùng chung chỉ có thị trường: crawl Amazon và Helium 10.
2. **Số nào in ra cũng phải là số nguồn đưa.** Không ước, không chia đều. Từ khoá chưa đủ lịch sử 12 tháng thì cột tháng thường ghi "chưa đủ 12 tháng" và không dùng để chấm. Mẫu Amazon mà nguồn chỉ có số cả nhóm biến thể thì in số cả nhóm, không đếm là mẫu bán tốt. **AI không viết số:** `reason`, `risk` và `edge` chỉ có lời; số do tool tính lại từ DB lúc `save`.
3. **Phôi phải hợp người mua.** Trả lời được "vì sao người trong ngách này muốn đúng *món* này, chứ không phải món khác in cùng hình?" thì mới đi tiếp. Ví dụ: bullet tumbler có hình viên đạn nên hợp quân nhân, cựu binh, thợ săn, cảnh sát, người chơi súng; không hợp golf.
4. **Không gợi ý lại cặp đã thua hoặc đang test.** Xem hai bảng cuối của `pairs`.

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
| `quet --store=X [--item=5000 --gift=10000]` | Quét **mọi** ngách trong dữ liệu × phôi đang win, xếp hạng theo tỷ lệ win của chính store ở từng kiểu ngách. Ra `scan.csv` 100 cặp, khoảng 30% là kiểu store chưa thử đủ. Không tốn AI, không tốn quota. Cặp đã bỏ, đã duyệt, đã có trong báo cáo thì không đưa lại (cặp bỏ hiện lại sau 90 ngày hoặc khi lượt tìm gấp đôi). Store chưa có `demandRule` thì mức lượt tìm tự tính từ các cặp đang win của store đó |
| `y-kien --store=X` | Team R&D đã bấm **Làm / Bỏ** ý nào trên app, ai bấm, vì sao bỏ. Lệnh `quet` tự đọc các quyết định này nên không đưa lại cặp team đã bỏ |
| `danh-dau --store=X --phoi=… --niche="a\|b" --status=approved\|rejected\|new --reason=…` | AI tự ghi cặp mình đã xét rồi bỏ (`rnd_pair_history` ở DB local). Bỏ cặp nào thì ghi ngay cặp đó kèm lý do. Không dùng để ghi thay ý kiến của team |
| `khe --pt="jewelry dish\|trinket dish" [--min=300]` | Ngách nào có người tìm đúng món này mà còn dưới 30 mẫu. Mới là danh sách để nghĩ |
| `trang1 --kw="a;b" [--text=] [--not=]` | Mở trang 1 Amazon: bao nhiêu ô đúng ngách, kèm nhãn "50+ bought in past month" và giá từng ô. Lưu lại 30 ngày cho `save` |
| `soi --text= --pt= [--not=] [--page="kw"] --name=ten` | Ghép ảnh mẫu bán chạy của người khác thành một tấm; mở bằng Read |
| `khen-che --asins=A,B` | Khách khen gì, chê gì ở mẫu bán chạy (mục "Customers say", ai cũng xem được) |
| `sv --kw="a;b;c" [--magnet=5]` | Lượt tìm lúc tra, tháng thường, mùa vụ. `--magnet` tra thêm từ còn thiếu, mỗi từ một lượt quota; không chạy hai lượt `--magnet` cùng lúc |
| `save --store=X` | Kiểm tra `ideas.json`, chấm điểm, xuất báo cáo |
| `publish --store=X` | Đưa bản vừa `save` lên màn AI R&D (ghi DB) |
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

**4. Tìm ý tưởng.** Chạy `quet` trước, xét hết danh sách nó đưa ra rồi mới tự nghĩ thêm: tự nghĩ thì chỉ xét được vài chục cặp trong hàng nghìn ngách. `quet` chưa mở trang 1 Amazon và chưa hiểu nghĩa, nên cặp nào cũng phải qua bước 5. Sau đó dùng `khe` cho từng phôi mạnh, không bắt đầu từ danh sách mẫu bán chạy. Trọng tâm là hai câu hỏi: *phôi của store còn bán được cho ngách nào* (`ngach_moi`) và *ngách đang win còn bán được phôi nào* (`phoi_moi`, `ghep_win`). Mỗi phôi mạnh nên có 2–3 ngách mới, mỗi ngách mạnh nên có 1–3 phôi mới, nếu dữ liệu cho phép. Report gom `ngach_moi` theo phôi và `phoi_moi` theo ngách của `basedOn[0]`:
- `ngach_moi`: giữ phôi win, tìm nhóm người khác cũng có lý do mua đó.
- `phoi_moi`: giữ ngách win, xem `market --text=<ngách> --by=pt` để biết ngách này mua những món nào, rồi chọn món còn ít người bán. Ưu tiên phôi store đã từng làm; phôi hoàn toàn mới thì ghi vào `risk` là phải tìm nguồn và tính giá vốn.
- `ghep_win`: ngách win × phôi win mà store chưa ghép. Màn hình xếp chung với `phoi_moi` vào nhóm "Thêm phôi cho ngách đang win". Xét loại này trước `phoi_moi`, vì không phải tìm nguồn mới.
- Cách chọn phôi cho ngách đang win (MALFIRST: ngách đã có phôi win rồi thêm phôi khác thì win 13/20, các cặp còn lại 65/173):
  1. Phôi mới phải là quà cho **đúng dịp đó**: kỷ niệm cưới từ thiệp sang ornament, sang khối cắm bánh thì win; khăn bếp cho mèo, cho chó thì không.
  2. Lấy câu chữ, nét vẽ đang win, nhưng phải mở trang 1 trước: câu của ornament có thể đã nằm trên đúng phôi mới của người khác. Trùng thì đổi câu, không đổi được thì bỏ.
  3. Mỗi cặp một mẫu. Store đã làm phôi đó cho người nhận gần giống mà lãi mỏng thì nói trong `risk`.
- `them_mau`: cặp đang win nhưng còn thiếu mẫu. Ghi `targets` (từng mẫu thiếu, có từ khoá riêng) và `similar` (mọi SKU **cùng phôi, cùng kiểu** store đã bán, kể cả SKU thua và SKU được ghi ở ngách khác tên). Cùng kiểu là thắng nhờ cùng một điều: thiệp ghi số năm không làm chứng cho thiệp không ghi số năm. `save` in dòng (!) khi còn SKU ngách gần tên chưa kể.
- `current` có dịp chỉ một lần (250 năm lập quốc, World Cup 2026): ghi `"once": "dịp nào, hết ngày nào"`. Thẻ sẽ ghi "Dịp một lần, không thêm mẫu" dù số đang đẹp. Không đề xuất mẫu mới cho dịp như vậy.

**5. Kiểm chứng từng ý.**
- **Đông hay ít trước.** `trang1` cho từ khoá gọi đúng món, ghi từ khoá đó vào `page`. Tool đếm mọi mẫu cùng loại hàng cho ngách (mọi chất liệu, mọi giá). Từ 30 mẫu, hoặc trang 1 kín từ 3/4 ô: đã đông. Đã đông chỉ được giữ khi chính store từng win ≥ 3/4 trong ≥ 4 ngách cùng kiểu cũng đông như vậy, và lúc đó `plan` chỉ có **một mẫu thử**. Còn lại đưa xuống `rejected`.
- Chữ trong ngách hay lẫn người nhận: "niece jewelry dish" ra phần lớn là khay tặng dì. Đọc tiêu đề rồi loại bằng `exclude` hoặc `not`, không để số đếm sai.
- `market` lọc đúng ngách và đúng phôi. Đọc danh sách "Mẫu bán nhiều nhất": nếu phần lớn là hàng khác loại thì siết `text`.
- `kw` rồi `sv`. Lấy 3–6 biến thể **sát** khác nghĩa nhau và thêm tối đa 2 keyword **rộng**. Khác nghĩa là khác người nhận, dịp, mốc hoặc tên gọi phôi (jewelry dish, trinket dish); chỉ khác số nhiều, "the", năm hoặc chữ christmas là trùng, tool từ chối. Keyword rộng phải nhắc đúng ngách. Thiếu biến thể sát thì tra `sv --magnet`; vẫn không có thì để trống, không lấy keyword lệch thế vào. Hai kiểu: **sát** (đúng ngách và gọi tên phôi, "marine tumbler") và **rộng** (chỉ có người nhận, "marine corps gifts for men"). Tool tự phân loại và chấm bằng keyword sát. Keyword rộng chỉ cho biết có người mua quà cho ngách, không chứng minh họ muốn phôi này.
- `market` luôn ghi `pt` của đúng phôi. Chỉ bỏ `pt` khi crawl chưa có phôi đó trong ngách; lúc đó cổng chỉ được tối đa "yếu".
- So giá: mẫu thị trường rẻ hơn hẳn giá store đang bán phôi đó thì nói thẳng trong `risk`. Tool không đếm mẫu rẻ hơn **nửa giá store** (`CHEAP_RATIO`): que cắm bánh 6 đô không chứng minh khách mua khối trái tim 16 đô.
- Nhìn cột **tháng thường**, không nhìn số lúc tra: tháng 11–12 phồng vài lần vì Giáng sinh.
- **Mức của store** (`demandRule`, do R&D đặt; MALFIRST: 5.000 cho "ngách + món", 10.000 cho "ngách + quà", đạt một là đủ). Tool tự cộng mọi keyword trong kho nhắc tới ngách, theo số Helium 10 lúc tra (người dùng bỏ cách tính trung bình 12 tháng vì phần lớn keyword chưa đủ lịch sử). Số tra vào tháng 11–12 cao hơn ngày thường, nên đạt mức nhờ hàng Giáng sinh thì nói rõ trong `risk`. Lọc theo `text` và `not` của `market`, nên từ dính nghĩa khác phải nằm trong `not` ("boston terrier gifts" là giống chó). Mức này là sàn nhu cầu, không đoán được mẫu nào win: cặp cũ của MALFIRST đạt mức win 62/153, chưa tới mức win 17/31.
- **Chữ dùng để cộng lượt tìm phải là cách gọi của đúng ngách.** Mặc định lấy `text` của `market`. Nếu `text` đã gộp ngách sát bên để đếm người bán thì ghi thêm `demandText` chỉ có đúng ngách: new knee dùng `knee`, không cộng thay khớp háng; first job không cộng "new job". Đạt mức nhờ ngách hàng xóm là đạt sai.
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
  "nicheKinds": { "sở thích": ["hunting", "golf"], "nghề nghiệp": ["police"] },
  "nicheText": { "hunting": "hunting|hunter|deer" },
  "demandRule": { "item": 5000, "gift": 10000 },
  "rejected": [{ "niche": "golf", "phoi": "bullet tumbler", "reason": "…" }],
  "notes": "Mỗi dòng một việc nên làm, gấp nhất đứng đầu\nViệc thứ hai",
  "about": "Số liệu lấy từ đâu, tới ngày nào, chỗ nào chưa chắc"
}
```

`notes` là thứ team đọc đầu tiên: tối đa 7 dòng, dòng nào cũng là việc làm được, không giải thích cách tính. Mọi điều về độ tin cậy của số liệu để ở `about` (màn hình đặt ở cuối).

`basedOn` phải là cặp có thật của store (đúng tên trong `pairs`). `market`: `pt`, `material`, `niche`, `text`; phải có `niche` hoặc `text`. Phôi ghi rõ chất liệu (glass ornament) thì phải có `material` (`glass`): mẫu gỗ, nhựa bán tốt chỉ là tham khảo, không làm ý đạt. Thêm `exclude: ["ASIN"]` để bỏ mẫu sai, `not: "appendix|teeth"` để bỏ mọi tiêu đề dính chữ đó. `nicheText` ghi cách khách gọi một ngách khi tên ở Bảng mã không phải chữ khách gõ; tool dùng nó để đếm ngách cũ của store đông hay ít. Ở mọi trường `|` là "hoặc" (`tumbler|mug`); trong `text` dấu cách là "và". `plan` nói cụ thể: mấy mẫu, mỗi mẫu vẽ gì, khi nào lên kệ. Không tự đặt ngưỡng dừng trong `plan`: report in quy tắc dừng chung (`STOP_RULE`), đếm từ **đơn đầu tiên**. Đếm từ ngày lên kệ là sai: 72/79 mẫu win của MALFIRST phải 2–3 tháng mới có đơn đầu.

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

**8. `publish`.** Chỉ chạy khi bước 7 đã sạch và người dùng đồng ý đưa lên app.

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
