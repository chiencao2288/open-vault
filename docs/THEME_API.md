# VaultShell Theme & CSS Snippet Guide

VaultShell hỗ trợ tùy biến toàn bộ giao diện qua **Themes**, **CSS Snippets**, và API **`ctx.theme`** (cho plugin có quyền `theme:global`).

---

## 1. Cấu trúc Theme

Đặt trong thư mục `.vaultshell/themes/` của Vault. Hỗ trợ 2 định dạng:

### Dạng thư mục *(khuyên dùng)*
```text
.vaultshell/themes/my-theme/
├── manifest.json
└── theme.css
```

`manifest.json`:
```json
{
  "id": "my-theme",
  "name": "My Glass Theme",
  "version": "1.0.0",
  "author": "You",
  "description": "Theme kính mờ với hình nền riêng.",
  "mode": "dark"
}
```
- `mode`: `'dark' | 'light' | 'auto'`

### Dạng 1 file `.css`
Đặt trực tiếp `.vaultshell/themes/my-theme.css` và khai báo metadata bằng comment ở đầu file:
```css
/* @name: My Theme */
/* @version: 1.0.0 */
/* @author: You */
/* @mode: dark */
/* @description: Mô tả ngắn về theme. */
```

> Sau khi thêm/sửa theme, vào **Settings → General → Themes** nhấn **Rescan (↻)**. Khi chọn theme từ Settings, cửa sổ chính sẽ tự động đồng bộ ngay mà không cần reload.

---

## 2. Danh sách biến CSS chuẩn (`--vs-*`)

Các biến này được Whitelist cả trong Theme Engine lẫn `ctx.theme.setTokens(...)`:

### Màu bề mặt & viền
- `--vs-bg-app` — nền vùng nội dung chính
- `--vs-bg-sidebar` — nền Explorer / thanh bên phải
- `--vs-bg-ribbon` — nền titlebar / ribbon / status bar
- `--vs-bg-surface` — nền card / toolbar / vùng phụ
- `--vs-bg-elevated` — nền modal / menu / popup
- `--vs-bg-hover` — nền khi hover
- `--vs-bg-active` — nền mục đang chọn
- `--vs-bg-input` — nền ô nhập liệu
- `--vs-border` — viền mảnh
- `--vs-border-strong` — viền đậm hơn

### Chữ & điểm nhấn
- `--vs-text-primary`, `--vs-text-secondary`, `--vs-text-muted`
- `--vs-accent`, `--vs-accent-hover`, `--vs-accent-fg`, `--vs-accent-subtle`

### Typography, kích thước & bo góc
- `--vs-font-display`, `--vs-font-ui`, `--vs-font-note`, `--vs-font-mono`
- `--vs-font-size-ui`, `--vs-font-size-note`, `--vs-note-max-width`
- `--vs-radius-sm`, `--vs-radius-md`

### Glassmorphism & Wallpaper
- `--vs-glass-blur` — độ mờ `backdrop-filter` (ví dụ `16px`)
- `--vs-glass-opacity` — độ trong suốt tùy chỉnh cho các bề mặt/view
- `--vs-wallpaper-blur`, `--vs-wallpaper-dim` — tự động cập nhật khi đặt hình nền qua `ctx.theme.setWallpaper(...)`

---

## 3. Làm theme hình nền + kính mờ (Glassmorphism)

Vì VaultShell gán bộ token mặc định lên `document.documentElement.style`, hãy thêm `!important` khi ghi đè `--vs-*` trong `theme.css`:

```css
:root,
:root.dark {
  --vs-bg-app: rgba(16, 26, 36, 0.42) !important;
  --vs-bg-sidebar: rgba(12, 22, 32, 0.62) !important;
  --vs-bg-ribbon: rgba(10, 18, 28, 0.68) !important;
  --vs-bg-surface: rgba(24, 38, 52, 0.56) !important;
  --vs-border: rgba(255, 255, 255, 0.10) !important;
  --vs-accent: #38bdf8 !important;
  --vs-glass-blur: 16px !important;
}

body {
  background-image: url("data:image/jpeg;base64,...");
  background-size: cover !important;
  background-position: center !important;
  background-attachment: fixed !important;
}

#root,
#root > div,
.vs-shell-foreground {
  background-color: transparent !important;
}

header,
footer,
aside,
nav,
[data-testid='plugin-action-bar'] {
  backdrop-filter: blur(var(--vs-glass-blur)) saturate(1.22);
  -webkit-backdrop-filter: blur(var(--vs-glass-blur)) saturate(1.22);
}
```

> Khuyên dùng ảnh nén nhẹ (< 1 MB) nhúng dạng `data:image/...;base64,...` để chạy 100% offline và được cache ngay từ frame đầu (không nháy nền khi mở Settings/Launcher).

---

## 4. Tùy biến theme qua Plugin (`ctx.theme`)

Plugin cần quyền `theme:global` để gọi `ctx.theme`:

```js
await ctx.theme.setTokens({
  '--vs-bg-app': 'rgba(16, 26, 36, 0.42)',
  '--vs-bg-sidebar': 'rgba(12, 22, 32, 0.62)',
  '--vs-glass-blur': '16px',
  '--vs-accent': '#38bdf8',
});

await ctx.theme.setWallpaper('assets/wallpaper.jpg', {
  blurPx: 0,
  dimOpacity: 0.3,
});
```

Khi tắt hoặc gỡ plugin, toàn bộ override từ plugin sẽ tự động được gỡ bỏ.
