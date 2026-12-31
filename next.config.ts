import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV !== "production";

const securityHeaders = isDev
  ? [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
    ]
  : [
      { key: "Content-Security-Policy", value: "default-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; img-src 'self' data: blob: https:; media-src 'self' blob: https://*.media-amazon.com; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
    ];

const nextConfig: NextConfig = {
  // Deploy build ra thư mục riêng rồi mới tráo vào .next (scripts/deploy-server.sh), web đang chạy không mất JS/CSS giữa chừng.
  distDir: process.env.NEXT_BUILD_DIR || ".next",
  poweredByHeader: false,
  // Ẩn nút "N" (Next.js dev indicator) che sidebar; lỗi compile/runtime vẫn được hiển thị.
  devIndicators: false,
  // VPS 8 GB, build chỉ có ~5 GB trống (xem scripts/deploy-server.sh).
  experimental: { webpackMemoryOptimizations: true },
  serverExternalPackages: ["tesseract.js", "@tesseract.js-data/eng"],
  outputFileTracingIncludes: {
    "/api/template-mockup/generate": [
      "./public/templates/glass-ornament/*.jpg",
    ],
  },
  allowedDevOrigins: ["192.168.*.*", "10.*.*.*", "172.16.*.*"],
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
