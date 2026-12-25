---
name: rnd-store
description: Agent R&D riêng cho từng store Amazon POD — phân tích từng sản phẩm của store ra phôi × ngách, cặp nào win, rồi tìm ngách mới cho phôi đang win và phôi mới cho ngách đang win, chứng minh bằng số bán của chính store, dữ liệu crawl Amazon và search volume Helium 10. Dùng khi được bảo "gợi ý R&D cho store X", "tìm ngách mới / phôi mới cho store", "chạy agent R&D", "store X nên làm gì tiếp".
---

# R&D theo từng store

Một lượt chạy = **một store**. Kết quả: `output/rnd-store/<STORE>/report.html`, rồi `publish` để team xem ở màn **AI R&D** trong app.

## Bốn luật

1. **Không dùng dữ liệu store khác.** Không gõ tên store khác vào lệnh, không mở thư mục `output/rnd-store/` của store khác, không viết "store kia đã win". Dữ liệu dùng chung chỉ có thị trường: crawl Amazon và Helium 10.
2. **AI không viết số.** `reason` và `risk` chỉ có lời; số do tool tính lại từ DB lúc `save`.
3. **Phôi phải hợp người mua.** Trả lời được "vì sao người trong ngách này muốn đúng *món* này, chứ không phải món khác in cùng hình?" thì mới đi tiếp. Ví dụ: bullet tumbler có hình viên đạn nên hợp quân nhân, cựu binh, thợ săn, cảnh sát, người chơi súng; không hợp golf.
4. **Không gợi ý lại cặp đã thua hoặc đang test.** Xem hai bảng cuối của `pairs`.

## Tool

Gọi bằng `bash scripts/rnd-store.sh <lệnh>`. Tên phôi / ngách trong `--phoi`, `--niche` là tên ở Bảng mã, viết thường, nhiều giá trị cách nhau `|`.

| Lệnh | Trả lời câu hỏi |
|---|---|
| `sync` | Tải số thị trường về máy. Một lần/ngày, dùng chung mọi store |
| `pairs --store=X` | Phôi nào, ngách nào, cặp nào win / yếu / thua / đang test |
| `products --store=X --phoi=… --verdict=win,lose` | Từng sản phẩm. Verdict: `win, win_weak, profit, new, lose, no_sale` |
| `images --store=X --phoi=… --limit=30 --name=ten` | Ghép ảnh sản phẩm thành một tấm; mở bằng Read |
| `own-kw --store=X --phoi=…` | Khách tìm từ nào thì ra sản phẩm của store |
| `market --text="a b\|c d" --by=pt` | Ngách này đang bán trên những phôi nào |
| `market --pt=tumbler --material=metal --by=niche` | Phôi này đang bán ở những ngách nào |
| `kw --has="gun gift\|ammo"` | Keyword có sẵn trong kho H10 |
| `sv --kw="a;b;c" [--magnet=5]` | Lượt tìm lúc tra, tháng thường, mùa vụ. `--magnet` tra thêm từ còn thiếu, mỗi từ một lượt quota; không chạy hai lượt `--magnet` cùng lúc |
| `save --store=X` | Kiểm tra `ideas.json`, chấm điểm, xuất báo cáo |
| `publish --store=X` | Đưa bản vừa `save` lên màn AI R&D (ghi DB) |

`market` và `kw` đọc bản đã tải về máy nên chạy song song thoải mái. Các lệnh còn lại đọc DB server: chạy tối đa 2 lệnh cùng lúc.

## Các bước

**1. Cặp nào win.** Chạy `pairs`. Chọn 2–4 phôi và 3–6 ngách mạnh theo **lãi**, xem cả cột "lãi 3 tháng" (đang lên hay đang tàn) và "SKU win/đã test" (win nhờ một mẫu hay cả dòng). Số liệu mỏng thì ghi rõ trong `notes`.

**2. Vì sao win.** Với mỗi phôi mạnh: `images` rồi mở ảnh, và `own-kw`. Nhìn ảnh để biết thật sự đang bán gì, vì nhãn ngách hay quá rộng ("men" có thể là thợ sửa chữa, phi công, coach). Viết chân dung phôi: lý do mua, hợp ai, không hợp ai.

**3. Chứng minh cái đang có** (`current`): 4–8 cặp đang WIN, lãi lớn nhất. Mỗi cặp ghi bộ lọc `market` và keyword như một ý mới để trả lời: Amazon còn nhu cầu không, mẫu nào đang bán, khách có tìm không. Cặp nào đáng thêm mẫu thì để ở `ideas` hướng `them_mau`, không để cả hai chỗ.

**4. Tìm ý tưởng.** Trọng tâm là hai câu hỏi: *phôi của store còn bán được cho ngách nào* (`ngach_moi`, `ghep_win`) và *ngách của store còn bán được phôi nào* (`phoi_moi`). Mỗi phôi mạnh nên có 2–3 ngách mới, mỗi ngách mạnh nên có 1–3 phôi mới, nếu dữ liệu cho phép. Report gom `ngach_moi` theo phôi và `phoi_moi` theo ngách của `basedOn[0]`:
- `ngach_moi`: giữ phôi win, tìm nhóm người khác cũng có lý do mua đó.
- `phoi_moi`: giữ ngách win, xem `market --text=<ngách> --by=pt` để tìm phôi đang bán. Ưu tiên phôi store đã từng làm; phôi hoàn toàn mới thì ghi vào `risk` là phải tìm nguồn và tính giá vốn.
- `ghep_win`: ngách win × phôi win mà store chưa ghép.
- `them_mau`: cặp đang win nhưng mới có 1–3 mẫu.

**5. Kiểm chứng từng ý.**
- `market` lọc đúng ngách và đúng phôi. Đọc danh sách "Mẫu bán nhiều nhất": nếu phần lớn là hàng khác loại thì siết `text`.
- `kw` rồi `sv`. Khách mua quà tìm theo người nhận ("marine corps gifts for men") nhiều hơn theo món ("marine tumbler"), nên lấy 2–4 keyword gồm cả hai kiểu.
- `market` luôn ghi `pt` của đúng phôi. Chỉ bỏ `pt` khi crawl chưa có phôi đó trong ngách; lúc đó cổng chỉ được tối đa "yếu".
- So giá: mẫu thị trường rẻ hơn hẳn giá store đang bán phôi đó thì nói thẳng trong `risk`.
- Nhìn cột **tháng thường**, không nhìn số lúc tra: tháng 11–12 phồng vài lần vì Giáng sinh.
- Bẫy chữ: "ninja blend boss tumbler" không phải boss, "pokemon 30th anniversary" không phải anniversary, "kpop demon hunters" không phải hunting.
- Bỏ ý dính thương hiệu, phim, đội thể thao, nhân vật, bài hát.

**6. Viết `output/rnd-store/<STORE>/ideas.json`**, 8–14 ý ngoài `current`. Ít mà chắc hơn là đủ số. Ý đã cân nhắc rồi bỏ thì ghi vào `rejected` kèm lý do.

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
    "reason": "Vì sao người này mua đúng món này",
    "plan": ["Mẫu 1: …", "Mẫu 2: …", "Mốc dừng / nhân thêm"],
    "risk": "…"
  }],
  "rejected": [{ "niche": "golf", "phoi": "bullet tumbler", "reason": "…" }],
  "notes": "Điều người đọc cần biết về độ tin cậy"
}
```

`basedOn` phải là cặp có thật của store (đúng tên trong `pairs`). `market`: `pt`, `material`, `niche`, `text`; phải có `niche` hoặc `text`. Thêm `exclude: ["ASIN"]` để bỏ mẫu sai. Ở mọi trường `|` là "hoặc" (`tumbler|mug`); trong `text` dấu cách là "và". `plan` nói cụ thể: mấy mẫu, mỗi mẫu vẽ gì, khi nào lên kệ, thấy gì thì dừng hoặc nhân thêm.

**7. `save`.** Tool từ chối thì sửa đúng lỗi được báo, không lách (đổi tên ngách để né cặp đã làm là lách). Rồi đọc **từng tiêu đề** trong `stat.top` của `result.json`. Mẫu không đúng ngách hoặc không đúng phôi ("Marine" là tên màu cốc, thiệp nhạc lẫn vào thiệp nổi) thì thêm ASIN vào `market.exclude` và lưu lại, lặp tới khi mọi mẫu bán ≥ 50 đều đúng (`stat.top` xếp theo số bán, đọc tới dòng 50 là đủ; danh sách dài thì đọc ít nhất 40 mẫu đầu). Sai quá nhiều thì siết `text`. Report in danh sách này ra cho người đọc bấm kiểm tra.

**8. `publish`.** Chỉ chạy khi bước 7 đã sạch và người dùng đồng ý đưa lên app.

`sync` quét nguyên bảng thị trường: chỉ chạy trên production ngoài 7h–22h. Trong giờ làm việc thì tải từ DB local (`RND_DB_URL=<DATABASE_URL local>`), báo cáo tự ghi ngày của số thị trường.

## Cách chấm

| Cổng | Đậu | Yếu | Rớt |
|---|---|---|---|
| Store đang có | Cặp gốc WIN | Cặp gốc chỉ có lãi; phôi/ngách mở rộng win dưới 1/4; hoặc store chưa win lần nào với phôi này | Không có cặp gốc có lãi |
| Thị trường | Từ 5 mẫu bán ≥ 50/tháng, có mẫu mới ≤ 1 năm | 2–4 mẫu, không có mẫu mới, hoặc `market` không lọc `pt` | Dưới 2 mẫu |
| Khách tìm | Tháng thường ≥ 1.000 | Chỉ cao theo mùa, hoặc 300–999 | Dưới 300 |

Ba cổng đậu là **Nên làm**; có cổng yếu là **Test nhỏ**; có cổng rớt là **Chưa đủ căn cứ**. Người duyệt mới là người quyết.
