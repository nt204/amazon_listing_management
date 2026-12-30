# Cứu idea đã fail (`cuu-idea` v4 — Bản tinh gọn)

Dùng chung tool (`bash scripts/rnd-store.sh`), 4 luật cốt lõi và [bai-hoc.md](bai-hoc.md) của [SKILL.md](SKILL.md). Không sửa code hay DB production.

---

## HARD_CONSTRAINT (Chặn bắt buộc)
- **IP / Bản quyền:** Mở ảnh SKU cũ (`images`) trước khi nhập lại. Dính logo/con dấu/thương hiệu → `REJECT` (hoặc `REDESIGN_CANDIDATE` nếu làm mẫu IP-safe).
- **Dịp một lần (`once`):** Dịp đã qua (vd: `250th anniversary`) → `REJECT`, không cứu.
- **Trả hàng cao chưa rõ nguyên nhân:** `trả hàng/doanh thu >= 15%` khi chưa có bảng lý do trả hàng → không nhập lại; ghi `ROOT_CAUSE = UNKNOWN`.

## DECISION_PRINCIPLE (Nguyên tắc ra quyết định)
- **Phân biệt phạm vi lỗi (`Failure Scope`):** `SKU_LEVEL`, `DESIGN_LEVEL`, `BLANK_LEVEL`, `NICHE_LEVEL`, `PAIR_LEVEL`, `EXECUTION_LEVEL`, `UNKNOWN_SCOPE`. Không truyền lỗi từ phôi này sang phôi khác khi chưa có bằng chứng.
- **Độ trưởng thành test (`Test Maturity`):** Đánh giá theo `firstIn`, `in-stock days`, `impressions/clicks`, `spend`, `critical risks` (`NOT_ENOUGH_EXPOSURE`, `EARLY_SIGNAL`, `ENOUGH_DATA_TO_DECIDE`, `CRITICAL_FAILURE`, `MATURE_WIN`, `MATURE_FAIL`). Không hủy cứng theo số tháng.
- **Tách 2 trục + Economics:** Chấm riêng **Opportunity (1–10)** × **Evidence Confidence (1–10)** + **Economics** (tách `Contribution Profit` cho hàng mới và `Incremental Cash Recovery` cho tồn kho có COGS đã chìm).
- **7 trạng thái:** `READY_TO_TEST`, `RESEARCH_MORE`, `HOLD`, `RESCUE_EXISTING`, `REDESIGN_CANDIDATE`, `REJECT`, `NO_QUALIFIED_IDEA`.

## SOFT_SIGNAL (Tín hiệu tham khảo, không dùng đơn lẻ để loại)
- `trang1 >= 30/48`: Báo hiệu cần khác biệt hóa (`REDESIGN_CANDIDATE`), không dùng để loại cứng.
- Lỗ 2 tháng đầu: Xảy ra ở 11.9–20.7% cặp WIN trên 3 store → kiểm tra thêm exposure & ACOS trước khi kết luận fail.

## TOOL_CONTRACT (Ràng buộc dữ liệu)
- `ra-don` (`mua-60.json`) **chỉ chứa từ khóa có đơn** → không dùng tính tổng ACOS hay CTR; tổng quảng cáo lấy từ `nhip` hoặc `accounting_ads`.
- Phân biệt rõ giá trị `0` thật với `MISSING` / `NOT_APPLICABLE` (vd: `them_mau` khi kích hoạt từ `paid` có `item = 0`).
