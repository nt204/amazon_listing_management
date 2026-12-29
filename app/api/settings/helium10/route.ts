import { NextResponse } from "next/server";
import {
  getHelium10PlaywrightConfig,
  saveHelium10PlaywrightCookies,
  validateHelium10Session,
  type Helium10Account,
} from "@/lib/helium10-playwright";
import { authorize, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { resumeH10Backfill } from "@/lib/niche-research/h10-backfill";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    await authorize(request, "read");
    const { searchParams } = new URL(request.url);
    const action = searchParams.get("action");

    const accountParam = searchParams.get("account");
    const account: Helium10Account = accountParam === "single" || accountParam === "xray" ? accountParam : "bulk";

    const config = await getHelium10PlaywrightConfig(account);

    if (action === "test") {
      if (!config.cookies?.trim()) {
        return NextResponse.json({
          status: "not_configured",
          valid: false,
          error: "Chưa cấu hình Cookie Helium 10.",
        });
      }

      const testResult = await validateHelium10Session(config.cookies);
      return NextResponse.json({
        valid: testResult.valid,
        status: testResult.valid ? "configured" : "expired",
        plan: testResult.plan || config.plan,
        accountId: testResult.accountId || config.accountId,
        error: testResult.error,
        testedAt: new Date().toISOString(),
      });
    }

    return NextResponse.json({
      status: config.status,
      updatedAt: config.updatedAt,
      lastTestedAt: config.lastTestedAt,
      hasCookies: Boolean(config.cookies?.trim()),
      plan: config.plan,
      accountId: config.accountId,
    });
  } catch (error) {
    return routeErrorResponse(error, "Không thể lấy cấu hình Helium 10.", 500);
  }
}

export async function POST(request: Request) {
  try {
    await authorize(request, "write");
    const body = (await readJsonBody(request)) as {
      cookies?: string;
      action?: string;
      account?: string;
      notSameAs?: string;
    };
    const account: Helium10Account = body?.account === "single" || body?.account === "xray" ? body.account : "bulk";

    let cookiesToSave = body?.cookies;

    if (body?.action === "load_default_file") {
      const { readFileSync, existsSync } = await import("node:fs");
      const { join } = await import("node:path");
      const fallbackPath = join(process.cwd(), "config", "helium10-cookies.json");
      if (existsSync(fallbackPath)) {
        const raw = readFileSync(fallbackPath, "utf8");
        if (raw.trim()) {
          cookiesToSave = raw.trim();
        }
      }

      if (!cookiesToSave) {
        return NextResponse.json(
          { error: "Không tìm thấy file Cookie Helium 10 Diamond trên hệ thống." },
          { status: 404 },
        );
      }
    }

    if (!cookiesToSave || typeof cookiesToSave !== "string") {
      return NextResponse.json(
        { error: "Vui lòng cung cấp nội dung hoặc file Cookie Helium 10 hợp lệ." },
        { status: 400 },
      );
    }

    const updatedConfig = await saveHelium10PlaywrightCookies(
      cookiesToSave,
      account,
      body?.notSameAs === "bulk" || body?.notSameAs === "xray" ? body.notSameAs : undefined,
    );
    // Cookie mới (vd tài khoản H10 khác còn quota Xray) → worker bù số liệu / sales riêng ASIN tra lại ngay
    await resumeH10Backfill().catch(() => undefined);
    return NextResponse.json({
      success: true,
      status: updatedConfig.status,
      updatedAt: updatedConfig.updatedAt,
      plan: updatedConfig.plan,
      accountId: updatedConfig.accountId,
      message: "Lưu Cookie Helium 10 thành công! Kết nối API Cerebro & Magnet hoạt động tốt.",
    });
  } catch (error) {
    return routeErrorResponse(
      error,
      error instanceof Error ? error.message : "Lỗi khi lưu Cookie Helium 10.",
      400,
    );
  }
}
