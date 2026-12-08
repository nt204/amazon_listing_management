import { NextResponse } from "next/server";
import { authorize, routeErrorResponse } from "@/lib/api-guard";
import { openH10InteractiveLoginWindow } from "@/scripts/open-h10-interactive-login-window";
import type { Helium10Account } from "@/lib/helium10-playwright";

export const runtime = "nodejs";
export const maxDuration = 180;

let isLoginInProgress = false;

export async function POST(request: Request) {
  try {
    await authorize(request, "write");

    if (isLoginInProgress) {
      return NextResponse.json(
        { error: "Phiên đăng nhập Helium 10 đang diễn ra trong một cửa sổ Chrome. Vui lòng kiểm tra màn hình máy tính." },
        { status: 409 }
      );
    }

    isLoginInProgress = true;
    try {
      // ?account=bulk → tài khoản đồng bộ hàng loạt; mặc định tài khoản Crawl H10 lẻ. Thông tin đăng nhập đọc từ .env.
      const account: Helium10Account = new URL(request.url).searchParams.get("account") === "bulk" ? "bulk" : "single";
      const cookies = await openH10InteractiveLoginWindow(account);

      return NextResponse.json({
        success: true,
        message: "Đăng nhập Helium 10 thành công! Đã tự động cập nhật Cookie phiên làm việc.",
        cookieCount: cookies.length,
      });
    } finally {
      isLoginInProgress = false;
    }
  } catch (error) {
    return routeErrorResponse(
      error,
      error instanceof Error ? error.message : "Lỗi khi tự động đăng nhập Helium 10.",
      500
    );
  }
}
