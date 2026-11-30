import { NextResponse } from "next/server";
import { SUP_LINK_COOKIE } from "@/lib/fulfill/sup-db";

/** Xưởng đăng xuất trên trình duyệt này: xoá cookie sup_key. Mở lại link riêng để vào lại. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const response = NextResponse.redirect(new URL("/sup?signed_out=1", `${url.protocol}//${req.headers.get("host") ?? url.host}`));
  response.cookies.delete(SUP_LINK_COOKIE);
  response.cookies.delete("dev_sup_email");
  return response;
}
