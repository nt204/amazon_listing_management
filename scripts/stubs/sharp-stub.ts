// Bản thay "sharp" chỉ dùng khi đóng gói máy quét ngách (scripts/niche-scanner.ts).
// lib/db.ts nạp lib/image-processing.ts (dùng sharp) ngay khi import, nhưng máy quét không xử lý ảnh —
// thay bằng bản rỗng để máy quét không cần thư viện native của sharp. Gọi tới là báo lỗi rõ ràng.
function sharp(): never {
  throw new Error("sharp không có trong bản đóng gói máy quét ngách (máy quét không xử lý ảnh).");
}
export default sharp;
