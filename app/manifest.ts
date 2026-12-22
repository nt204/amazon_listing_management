import type { MetadataRoute } from "next";

// Cho phép "Thêm vào MH chính" trên điện thoại. Cố ý không có service worker:
// không lưu trang offline để người dùng không bị kẹt ở bản cũ sau khi deploy.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "NCE HUB",
    short_name: "NCE HUB",
    description: "NCE HUB - Amazon listing workflow and quality control workspace.",
    lang: "vi",
    id: "/",
    start_url: "/",
    display: "standalone",
    background_color: "#f8fafc",
    theme_color: "#f8fafc",
    icons: [
      { src: "/app-icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/app-icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
