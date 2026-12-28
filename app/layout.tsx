import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";
import { H10CrawlToaster } from "@/components/h10-crawl";
import { UiThemeProvider } from "@/components/ui-theme";
import { parseUiTheme, uiDayNumber, uiThemeForDate } from "@/lib/ui-theme";

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin", "vietnamese"],
  variable: "--font-app-sans",
  display: "swap",
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export const metadata: Metadata = {
  title: "NCE HUB",
  description: "NCE HUB - Amazon listing workflow and quality control workspace.",
  icons: {
    icon: "/icon.png",
    shortcut: "/favicon.ico",
    apple: { url: "/apple-touch-icon.png", sizes: "180x180" },
  },
  appleWebApp: {
    capable: true,
    title: "NCE HUB",
    statusBarStyle: "default",
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Các trang đều dựng theo từng request nên theme theo mùa đúng ngày ở mỗi lần tải trang
  // UI_THEME (tet / christmas / default) trong .env.local: ép theme để xem thử trên máy dev, server production không đặt
  const now = new Date();
  const theme = parseUiTheme(process.env.UI_THEME) ?? uiThemeForDate(now);
  return (
    <html lang="vi" data-ui-theme={theme} className={`h-full ${plusJakartaSans.variable}`}>
      <body className="h-full antialiased selection:bg-indigo-500 selection:text-white">
        <UiThemeProvider theme={theme} day={uiDayNumber(now)}>
          {children}
          <H10CrawlToaster />
        </UiThemeProvider>
      </body>
    </html>
  );
}
