# Open Vault

Không gian ghi chú và quản lý tri thức **local-first**, nhẹ, riêng tư và mở rộng linh hoạt bằng hệ thống plugin chạy trong sandbox cách ly.

> **Trạng thái:** Dự án đang được phát triển tích cực trên nhánh [`dev/v0.0.1`](https://github.com/chiencao2288/open-vault/tree/dev/v0.0.1).  
> Nhánh `main` này chỉ lưu trang giới thiệu tổng quan về dự án.

---

## Điểm nổi bật

- **Local-first & nhẹ:** Dữ liệu, ghi chú, cấu hình, plugin và theme đều nằm trực tiếp trong thư mục Vault trên máy tính của bạn.
- **Trình xem đa định dạng tích hợp:**
  - **Markdown:** 3 chế độ (Viết / Chia đôi / Đọc), mặc định mở ở chế độ đọc, tự động lưu.
  - **PDF:** Render mượt trên canvas bằng PDF.js, cuộn liên tục, mục lục (Outline), ảnh thu nhỏ (Thumbnails), tìm kiếm (`Ctrl+F`), zoom, xoay trang và chọn văn bản mượt mà.
  - **Khác:** Xem ảnh, fallback văn bản thuần cho các định dạng text chưa có plugin và cảnh báo an toàn cho tệp nhị phân.
- **Hệ thống Plugin cách ly thật sự:**
  - Mỗi plugin chạy bên trong `<iframe sandbox="allow-scripts">` (không có `allow-same-origin`, CSP `connect-src 'none'`).
  - Mọi thao tác với Vault, UI, dialog, notification, clipboard, mạng và theme đều đi qua **RPC (`postMessage`) có kiểm tra quyền rõ ràng**.
  - Cơ chế **độc quyền đuôi tệp**: mỗi định dạng tệp tùy chỉnh chỉ do tối đa 1 plugin đảm nhiệm để tránh xung đột.
  - Cài đặt plugin trực tiếp từ tệp `.zip` hoặc GitHub/GitLab repository.
- **Tùy biến giao diện & Theme:**
  - Hỗ trợ Light / Dark, hệ thống token `--vs-*`, hiệu ứng kính mờ (**glassmorphism**) và hình nền.
  - Đồng bộ theme trực tiếp giữa các cửa sổ ứng dụng.
  - Plugin có quyền `theme:global` có thể tùy biến giao diện an toàn qua `ctx.theme` và tự động khôi phục khi tắt/gỡ.
- **Trải nghiệm Desktop gọn gàng:**
  - Cửa sổ riêng cho **Vault Launcher** (tự nhớ Vault mở gần nhất) và **Settings** (mở không nháy nền).
  - Command Palette, context menu đồng bộ theo theme, hỗ trợ song ngữ **Tiếng Việt / English**.

---

## Công nghệ sử dụng

- **Desktop shell:** Tauri v2 (Rust)
- **Frontend:** Vue 3, Pinia, TypeScript, Tailwind CSS v4, Vite
- **PDF Engine:** `pdfjs-dist`

---

## Cấu trúc nhánh & Tài liệu

- Mã nguồn phát triển hiện tại: [`dev/v0.0.1`](https://github.com/chiencao2288/open-vault/tree/dev/v0.0.1)
- [Plugin API (`docs/PLUGIN_API.md`)](https://github.com/chiencao2288/open-vault/blob/dev/v0.0.1/docs/PLUGIN_API.md) — Kiến trúc sandbox, hệ thống quyền, `ctx.*` RPC và `window.vs` view SDK.
- [Theme & CSS Guide (`docs/THEME_API.md`)](https://github.com/chiencao2288/open-vault/blob/dev/v0.0.1/docs/THEME_API.md) — Cách viết theme, token `--vs-*`, glassmorphism/wallpaper và `ctx.theme`.

---

## Lấy mã nguồn phát triển

```bash
git clone -b dev/v0.0.1 git@github.com:chiencao2288/open-vault.git
cd open-vault
npm install
npm run dev
```

*(Lưu ý: tên gói nội bộ trong nhánh `dev/v0.0.1` hiện vẫn là `vaultshell`.)*
