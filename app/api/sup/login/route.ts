import { NextResponse } from "next/server";
import { SUP_LINK_COOKIE, logSupAccess, resolveSupAccountByToken } from "@/lib/fulfill/sup-db";

/**
 * Xưởng mở link riêng: /sup?k=<mã> chuyển tới đây → kiểm tra mã → lưu vào cookie sup_key → về /sup.
 * Mã sai / đã bị tạo lại / tài khoản bị tắt → về /sup?invalid=1 (xoá cookie cũ).
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const base = `${url.protocol}//${req.headers.get("host") ?? url.host}`;
  const token = url.searchParams.get("k")?.trim() ?? "";
  const account = await resolveSupAccountByToken(token);
  if (!account) {
    const response = NextResponse.redirect(new URL("/sup?invalid=1", base));
    response.cookies.delete(SUP_LINK_COOKIE);
    return response;
  }
  await logSupAccess(account.id, "login");
  const response = NextResponse.redirect(new URL("/sup", base));
  response.cookies.set(SUP_LINK_COOKIE, token, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: url.protocol === "https:" || req.headers.get("x-forwarded-proto") === "https",
    // Trình duyệt giữ tối đa ~400 ngày; tạo lại link là cookie cũ hết tác dụng ngay
    maxAge: 400 * 24 * 60 * 60,
  });
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}
