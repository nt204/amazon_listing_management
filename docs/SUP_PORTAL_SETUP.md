# Cấu hình trang xưởng `fulfill.ncehub.net`

Mỗi xưởng có **link riêng** `https://fulfill.ncehub.net/sup?k=<mã>` (tab Suppliers → **Copy link** trên dòng Sup — tự tạo
tài khoản cho Sup đó nếu chưa có, không cần email; muốn mỗi người một link thì **Add account** thêm tài khoản cho cùng Sup). Mở link là xem được
yêu cầu đi hàng (chỉ đọc), không cần email hay mã OTP. Lần đầu mở, mã được lưu vào cookie `sup_key` trên trình duyệt đó
(~400 ngày), sau đó vào thẳng `https://fulfill.ncehub.net/sup`.

- **Không dùng Cloudflare Access** cho trang xưởng (trang OTP công khai trên subdomain mới từng khiến Chrome cảnh báo
  "Dangerous site"). Tên miền vẫn đi qua proxy Cloudflare (mây cam).
- **Web (tab Suppliers trong Đi hàng)** quyết định tài khoản nào xem lô của Sup nào. **New link** tạo mã mới: link cũ và mọi
  trình duyệt đã đăng nhập bằng mã cũ mất quyền ngay. **Disable / Delete** cũng có hiệu lực ngay.
- Email của tài khoản xưởng giờ chỉ để nhận biết / liên hệ, không dùng để đăng nhập.
- **nginx** xoá header `Cf-Access-*` trên tên miền này, và app không nhận diện nhân viên / chế độ xem trước ở đây — không ai
  giả được email để vào. Nhân viên xem trước trang xưởng từ `ncehub.net/fulfill` → Suppliers → **View**.
- **nginx** trên tên miền này chỉ mở `/sup`, `/api/sup/`, `/_next/static/` (chỉ GET) và webhook Trello. Phần nội bộ không truy cập được từ đây.
- Tên miền nội bộ `ncehub.net` giữ nguyên policy cũ, **không** thêm email xưởng. Nhân viên mở Đi hàng ở `https://ncehub.net/fulfill`.

> `fulfill.ncehub.net/api/trello/webhook` là địa chỉ webhook Trello (thẻ R&D → Bảng Mã) đã đăng ký. Bước 2b và cấu hình nginx giữ cho webhook chạy tiếp. Làm xong thì kéo thử 1 thẻ Trello sang cột ĐI HÀNG FBA để kiểm tra.

## 0. Kiểm tra trước khi đổi

```bash
ssh root@167.233.26.87
grep -rn "fulfill.ncehub.net" /etc/nginx/sites-enabled/
```

- Không ra gì: `fulfill.ncehub.net` đang rơi vào site mặc định. Làm tiếp bước 3.
- Ra dòng `server_name ... fulfill.ncehub.net ...` trong site khác: bỏ `fulfill.ncehub.net` khỏi dòng đó (giữ các tên khác), vì site mới ở bước 3 sẽ phục vụ tên miền này.

Trên Cloudflare **Zero Trust → Access → Applications**: xem các application của `fulfill.ncehub.net` (bước 2).

## 1. DNS

Bản ghi `fulfill` đã có. Kiểm tra: **Type A**, Content `167.233.26.87`, **Proxied** (mây cam). Khác thì **Edit** cho đúng.

## 2. Cloudflare Access

### 2a. Trang xưởng — KHÔNG dùng Access

Nếu còn application `NCE Supplier` (domain `fulfill.ncehub.net`, One-time PIN): **xoá** nó — chỉ sau khi đã deploy code và
nginx mới (bước 3–4) và đã gửi link cho các xưởng (bước 5), nếu không xưởng đang dùng sẽ mất truy cập giữa chừng.

### 2b. Webhook Trello (Trello không đăng nhập được)

**Add an application** → **Self-hosted**

- Application name: `Trello webhook`
- Application domain: `fulfill.ncehub.net`, path `api/trello/webhook`
- Policy: name `Trello bypass`, Action **Bypass**, Include **Everyone**

Khi đã xoá application 2a thì application này không còn cần thiết (không còn gì chặn webhook), để lại cũng không sao.

## 3. nginx trên máy chủ

```bash
# Đường dẫn chứng chỉ đang dùng cho ncehub.net
grep -n "ssl_certificate" /etc/nginx/sites-enabled/ncehub.net
```

Chép `deploy/nginx/fulfill.ncehub.net.conf` lên `/etc/nginx/sites-available/fulfill.ncehub.net`, sửa 2 dòng `ssl_certificate` / `ssl_certificate_key` theo kết quả trên.

Chứng chỉ phải phủ `fulfill.ncehub.net`:

- Cloudflare Origin Certificate cho `*.ncehub.net` thì dùng lại được.
- Chứng chỉ chỉ cho `ncehub.net` thì tạo thêm Origin Certificate cho `fulfill.ncehub.net` (SSL/TLS → Origin Server), hoặc chạy certbot.

```bash
ln -s /etc/nginx/sites-available/fulfill.ncehub.net /etc/nginx/sites-enabled/fulfill.ncehub.net
nginx -t && systemctl reload nginx
```

`nginx -t` báo lỗi, hoặc cảnh báo `conflicting server name "fulfill.ncehub.net"`: không reload, quay lại bước 0.

## 4. Deploy code

```bash
bash scripts/deploy-server.sh
```

Script chạy migration `175_fulfill_sup_accounts.sql` (bảng tài khoản xưởng, view và role chỉ đọc `fulfill_sup_reader`). User Postgres của app cần quyền tạo role; user mặc định của container Postgres có quyền này.

## 5. Tạo tài khoản và thử

1. `https://ncehub.net/fulfill` → tab **Suppliers** → bảng "Suppliers in Chi tiết đi hàng" → **Copy link** ở dòng Sup.
2. Gửi link cho xưởng (Zalo / email).
3. Trình duyệt ẩn danh → dán link → thấy danh sách lô của xưởng, thanh địa chỉ chỉ còn `/sup` (mã đã vào cookie).
4. Bấm **New link** → tải lại trang ở bước 3 → phải thấy "This link no longer works". Mở link mới → vào lại được.
5. Kiểm tra phần nội bộ bị chặn, mỗi đường dẫn phải ra 404:
   - `https://fulfill.ncehub.net/fulfill`
   - `https://fulfill.ncehub.net/api/fulfill/lots`
   - `https://fulfill.ncehub.net/api/accounting/stores`
6. Giả header không vào được:
   `curl -s -H "Cf-Access-Authenticated-User-Email: <email admin>" https://fulfill.ncehub.net/api/sup/lots` → phải ra lỗi 403.
7. Webhook: `curl -I https://fulfill.ncehub.net/api/trello/webhook` phải trả `200`. Kéo thử 1 thẻ Trello sang cột ĐI HÀNG FBA → SKU vào Bảng Mã.

## Ngừng cấp quyền

Tab **Suppliers** → **New link** (lộ link), **Disable** hoặc **Delete**. Có hiệu lực ngay ở request tiếp theo; không cần làm gì trên Cloudflare.
