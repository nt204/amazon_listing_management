import "server-only";

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}

/** Trang kết quả nhỏ cho luồng liên kết Lark (mở từ link trong Lark, không cần giao diện app). */
export function larkLinkResultPage(ok: boolean, message: string, status = 200, setCookie?: string) {
  const html = `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Liên kết Lark | NCE HUB</title>
<style>body{margin:0;min-height:100dvh;display:grid;place-items:center;background:#f3f5f7;font:15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:#1f2933;padding:20px}
section{max-width:420px;background:#fff;border:1px solid #d8dde1;border-radius:16px;padding:24px;box-shadow:0 24px 70px rgba(31,41,49,.12)}
h1{font-size:18px;margin:0 0 8px}.ok{color:#047857}.fail{color:#b91c1c}</style></head>
<body><section><h1 class="${ok ? "ok" : "fail"}">${ok ? "Đã liên kết Lark" : "Chưa liên kết được"}</h1><p>${escapeHtml(message)}</p><p><a href="/" style="color:#4f46e5;font-weight:600">Về NCE Hub</a></p></section></body></html>`;
  const headers = new Headers({ "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  if (setCookie) headers.append("set-cookie", setCookie);
  return new Response(html, { status, headers });
}
