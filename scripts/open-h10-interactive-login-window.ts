import { chromium } from "playwright-core";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import crypto from "node:crypto";
import { saveHelium10PlaywrightCookies, type Helium10Account } from "../lib/helium10-playwright";

function base32Decode(str: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of str.toUpperCase().replace(/=/g, "")) {
    const val = alphabet.indexOf(c);
    if (val === -1) continue;
    bits += val.toString(2).padStart(5, "0");
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  return Buffer.from(bytes);
}

export function getHelium10TOTP(secret: string): string {
  const key = base32Decode(secret);
  const epoch = Math.floor(Date.now() / 1000);
  const timeStep = 30;
  const counter = Math.floor(epoch / timeStep);
  const buf = Buffer.alloc(8);
  buf.writeBigInt64BE(BigInt(counter));
  const hmac = crypto.createHmac("sha1", key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0xf;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return (code % 1000000).toString().padStart(6, "0");
}

/**
 * Thông tin đăng nhập lấy từ .env (không ghi trong code):
 * - crawl lẻ ("single"): HELIUM10_SINGLE_EMAIL / HELIUM10_SINGLE_PASSWORD / HELIUM10_SINGLE_TOTP_SECRET
 * - hàng loạt ("bulk"):  HELIUM10_EMAIL / HELIUM10_PASSWORD / HELIUM10_TOTP_SECRET
 */
export function getHelium10LoginCredentials(account: Helium10Account) {
  const prefix = account === "single" ? "HELIUM10_SINGLE_" : "HELIUM10_";
  const email = process.env[`${prefix}EMAIL`]?.trim();
  const password = process.env[`${prefix}PASSWORD`];
  const totpSecret = process.env[`${prefix}TOTP_SECRET`]?.trim();
  if (!email || !password || !totpSecret) {
    throw new Error(`Thiếu ${prefix}EMAIL / ${prefix}PASSWORD / ${prefix}TOTP_SECRET trong .env.`);
  }
  return { email, password, totpSecret };
}

export async function openH10InteractiveLoginWindow(
  account: Helium10Account = "single",
  credentials = getHelium10LoginCredentials(account),
) {
  const cookieFile = account === "single" ? "helium10-single-cookies.json" : "helium10-cookies.json";
  const macChromePath = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  const executablePath =
    process.env.PLAYWRIGHT_CHROMIUM_PATH || (existsSync(macChromePath) ? macChromePath : undefined);

  console.log("\n=======================================================");
  console.log(`🌐 MỞ CỬA SỔ CHROME TỰ ĐỘNG ĐĂNG NHẬP HELIUM 10 (${account === "single" ? "tài khoản crawl lẻ" : "tài khoản hàng loạt"}: ${credentials.email})`);
  console.log("=======================================================\n");

  // Hồ sơ Chrome cố định cho từng tài khoản: giữ lịch sử/cookie Google giữa các lần → reCAPTCHA thường chỉ cần tích ô.
  // UA giữ đúng chuỗi server dùng khi gọi API H10 (phiên H10 có thể gắn với UA).
  const profileDir =
    process.env.H10_LOGIN_PROFILE_DIR || join(homedir(), ".h10-login-profiles", account);
  const context = await chromium.launchPersistentContext(profileDir, {
    headless: false,
    executablePath,
    viewport: { width: 1366, height: 850 },
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    args: ["--disable-blink-features=AutomationControlled"],
  });

  const page = context.pages()[0] ?? (await context.newPage());
  console.log("👉 Đang mở trang đăng nhập Helium 10...");
  await page.goto("https://members.helium10.com/user/signin?re=L2NlcmVicm8=", {
    waitUntil: "domcontentloaded",
  });

  // Try to autofill email & password
  try {
    const emailInput = page.locator("#loginform-email");
    if (await emailInput.isVisible({ timeout: 5000 }).catch(() => false)) {
      await emailInput.fill(credentials.email);
      await page.locator("#loginform-password").fill(credentials.password);
      console.log("✓ Đã tự động điền Email và Password.");
      // Trang dùng reCAPTCHA ẩn (chỉ có logo góc phải, không có ô tích) → bấm LOG IN luôn
      await page.waitForTimeout(1500 + Math.random() * 1000);
      await page.locator('button[type="submit"], #login-form button.btn-secondary').first().click().catch(() => undefined);
      console.log("✓ Đã bấm LOG IN. Nếu reCAPTCHA bắt chọn hình thì làm tiếp trên cửa sổ Chrome.");
    }
  } catch (err) {
    console.log("Không thể tự động điền form:", err);
  }

  console.log("\n⏳ Hệ thống đang theo dõi để tự động nhập 2FA Google Authenticator...");
  console.log("👉 Nếu có reCAPTCHA hình ảnh, bạn chỉ cần bấm xác minh trên màn hình Chrome.");

  let loggedIn = false;
  const maxWaitSeconds = Number(process.env.H10_LOGIN_WAIT_SECONDS) || 120;

  for (let i = 1; i <= maxWaitSeconds; i++) {
    await page.waitForTimeout(1000);
    const currentUrl = page.url();

    // 1. Check for 2FA / OTP field
    try {
      const otpSelector =
        'input[name="code"], input[name="otp"], input[name="token"], input[name="two_factor_code"], input[autocomplete="one-time-code"], input.otp-input, input[id*="otp" i], input[placeholder*="code" i], ' +
        // Trang "Code verification" của H10 (form Yii: name kiểu XxxForm[code])
        'input[name*="code" i]:not([type="hidden"]), input[id*="code" i]:not([type="hidden"])';
      const otpInput = page.locator(otpSelector).first();
      if (await otpInput.isVisible({ timeout: 300 }).catch(() => false)) {
        const val = await otpInput.inputValue().catch(() => "");
        if (!val || val.length < 6) {
          const code = getHelium10TOTP(credentials.totpSecret);
          console.log(`\n🔑 Phát hiện ô nhập 2FA Google Authenticator! Tự động sinh mã TOTP: ${code}`);
          await otpInput.fill(code);
          await page.waitForTimeout(400);

          const submitBtn = page
            .locator('button:has-text("Verify"), button:has-text("Confirm"), button:has-text("Submit"), button[type="submit"]')
            .first();
          if (await submitBtn.isVisible({ timeout: 1000 }).catch(() => false)) {
            console.log("👉 Tự động click xác nhận mã 2FA...");
            await submitBtn.click().catch(() => { });
          }
        }
      }
    } catch { }

    // 1b. If on signin page, auto-click submit as soon as reCAPTCHA is verified
    if (currentUrl.includes("/user/signin") || currentUrl.includes("/login")) {
      try {
        const recaptchaFrame = page.frameLocator('iframe[title*="reCAPTCHA"], iframe[src*="recaptcha"]');
        const checkedAnchor = recaptchaFrame.locator('#recaptcha-anchor[aria-checked="true"]');
        if (await checkedAnchor.isVisible({ timeout: 200 }).catch(() => false)) {
          const submitBtn = page.locator('button[type="submit"], #login-form button.btn-secondary').first();
          if (await submitBtn.isVisible({ timeout: 500 }).catch(() => false)) {
            console.log("👉 reCAPTCHA đã xác minh thành công! Tự động bấm nút Log In...");
            await submitBtn.click().catch(() => { });
            await page.waitForTimeout(1500);
          }
        }
      } catch { }
    }

    // 2. Check if logged in
    if (
      currentUrl.includes("cerebro") ||
      currentUrl.includes("dashboard") ||
      currentUrl.includes("members.helium10.com/home") ||
      currentUrl.includes("magnet")
    ) {
      console.log(`\n🎉 ĐÃ ĐĂNG NHẬP THÀNH CÔNG VÀO HELIUM 10: ${currentUrl}`);
      loggedIn = true;
      break;
    }

    if (i % 15 === 0) {
      console.log(`... Đang theo dõi tiến trình đăng nhập (${i}/${maxWaitSeconds}s)...`);
    }
  }

  if (!loggedIn) {
    const shot = join(process.cwd(), "output", `h10-login-timeout-${account}.png`);
    await page.screenshot({ path: shot }).catch(() => undefined);
    await context.close().catch(() => undefined);
    throw new Error(`Hết thời gian chờ đăng nhập Helium 10 (ảnh màn hình: ${shot}).`);
  }

  await page.waitForTimeout(3000);

  const cookies = await context.cookies();
  console.log(`\n✓ Đã trích xuất ${cookies.length} cookies phiên làm việc từ trình duyệt.`);

  if (cookies.length > 0) {
    const rawJson = JSON.stringify(cookies, null, 2);
    await saveHelium10PlaywrightCookies(rawJson, account);
    console.log(`🔥 Đã lưu phiên vào DB (local) và config/${cookieFile}.`);

    // Server đọc file config/<cookieFile> (phiên crawl lẻ: lấy bản mới nhất giữa file và DB server)
    try {
      const { execSync } = await import("node:child_process");
      console.log("🚀 Đang chép phiên mới lên server (167.233.26.87)...");
      execSync(`scp config/${cookieFile} root@167.233.26.87:/var/www/amazon-listing/config/`);
      console.log("✅ Đã cập nhật phiên mới lên server.");
    } catch (pushErr) {
      console.warn("⚠️ Không thể tự động đẩy lên server:", pushErr);
    }

    console.log("✨ Giờ đây toàn bộ tính năng đào từ khóa Helium 10 đã sẵn sàng sử dụng mượt mà.");
  } else {
    console.log("⚠️ Không tìm thấy cookie nào.");
  }

  await context.close();
  return cookies;
}

if (process.argv[1]?.endsWith("open-h10-interactive-login-window.ts")) {
  openH10InteractiveLoginWindow(process.argv.includes("--bulk") ? "bulk" : "single")
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("Lỗi:", err);
      process.exit(1);
    });
}
