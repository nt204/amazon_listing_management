// Số phiên bản dữ liệu tổng quan trong bộ nhớ server: tăng khi người dùng đổi cờ lạc đề (bấm X / hoàn tác) để bộ nhớ
// đệm của /overview và /overview/pod-asins tính lại ngay, không chờ hết 5–10 phút. App chạy 1 tiến trình (pm2 fork).
let version = 0;

export function overviewDataVersion(): number {
  return version;
}

export function bumpOverviewDataVersion(): void {
  version += 1;
}

/** If-None-Match khớp ETag, bỏ tiền tố W/ (Cloudflare / nginx đổi ETag mạnh thành yếu khi nén lại). */
export function etagMatches(request: Request, etag: string): boolean {
  const bare = (v: string) => v.trim().replace(/^W\//, "");
  return (request.headers.get("if-none-match") ?? "").split(",").some((v) => bare(v) === bare(etag));
}
