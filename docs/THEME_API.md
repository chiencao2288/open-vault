# Hướng dẫn Theme & CSS Snippets cho Open Vault

Open Vault hỗ trợ tùy biến toàn bộ giao diện qua **Vault Themes** (`.openvault/themes/`), **CSS Snippets** (`.openvault/snippets/`), chế độ màu **Sáng / Tối / Theo hệ thống (`light | dark | auto`)**, và API **`ctx.theme`** cho External Plugin có quyền `theme:global`.

---

## 1. Kiến trúc Thứ tự Ưu tiên CSS (Không cần `!important`)

Open Vault chèn bộ token mặc định vào một thẻ `<style id="vs-base-tokens">` trong `<head>` (không còn gán inline lên `document.documentElement.style`) theo đúng thứ tự tầng (cascade):

1. `<style id="vs-base-tokens">` — Bộ token Dark / Light mặc định của Open Vault.
2. `<style id="vs-active-vault-theme-style">` — Tệp `theme.css` của Vault Theme đang chọn.
3. `<style id="vs-plugin-tokens">` — Các token `--vs-*` do Plugin (`theme:global`) ghi đè.
4. `<style id="vs-snippet-style-*">` — Các CSS Snippet đang bật (ưu tiên cao nhất).

Nhờ thiết kế cascade sạch này, khi viết `theme.css` hoặc CSS Snippet, bạn **chỉ cần khai báo `:root { --vs-...: ...; }` thông thường mà không cần lạm dụng `!important`**.

---

## 2. Cấu trúc Theme trong Vault

Đặt theme trong thư mục `.openvault/themes/` của Vault. Hỗ trợ 2 định dạng:

### Dạng thư mục *(khuyên dùng)*
```text
.openvault/themes/my-theme/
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
  "description": "Giao diện kính mờ tinh gọn cho Open Vault.",
  "mode": "dark"
}
```
- `mode`: `'dark' | 'light' | 'auto'`
  - `'dark'` hoặc `'light'`: ép chế độ nền cụ thể cho theme.
  - `'auto'`: tự động đi theo tùy chọn chế độ màu hiện tại của người dùng (Sáng / Tối / Theo hệ thống).

### Dạng 1 tệp `.css`
Đặt trực tiếp `.openvault/themes/my-theme.css` và khai báo metadata bằng khối comment đa dòng **hoặc** các dòng `/* @tag: value */` liên tiếp ở đầu tệp (hỗ trợ cả dấu hai chấm `:` trong tên hoặc mô tả):

```css
/* @name: Ocean Night: Pro */
/* @version: 1.0.0 */
/* @author: You */
/* @mode: auto */
/* @description: Giao diện xanh đêm: dịu mắt khi đọc lâu. */

:root {
  --vs-bg-app: #0f172a;
  --vs-bg-sidebar: #0b1120;
  --vs-bg-ribbon: #090e1a;
  --vs-accent: #38bdf8;
}
```

> Sau khi thêm hoặc chỉnh sửa tệp theme/snippet, vào **Cài đặt (`Ctrl+,`) → Chung → Giao diện** nhấn **Quét lại (↻)**, hoặc lưu trực tiếp tệp đó ngay trong Open Vault để tự động cập nhật tức thì.

---

## 3. Danh sách đầy đủ Biến CSS chuẩn (`--vs-*`)

Toàn bộ các biến dưới đây được đồng bộ tự động vào cả giao diện chính lẫn các Sandboxed Plugin View (`iframe`), đồng thời được Whitelist cho `ctx.theme.setTokens(...)`:

### Màu bề mặt & viền
| Token | Vai trò |
| --- | --- |
| `--vs-bg-app` | Nền vùng nội dung / trình soạn thảo chính |
| `--vs-bg-sidebar` | Nền Left Dock / Right Dock Sidebar |
| `--vs-bg-ribbon` | Nền Titlebar, Dock Ribbon và Status Bar |
| `--vs-bg-surface` | Nền card, toolbar, vùng phụ |
| `--vs-bg-elevated` | Nền hộp thoại modal, menu ngữ cảnh, popup |
| `--vs-bg-hover` | Nền khi di chuột (hover) |
| `--vs-bg-active` | Nền mục đang được chọn |
| `--vs-bg-input` | Nền ô nhập liệu (`input`, `textarea`) |
| `--vs-border` | Viền mảnh mặc định |
| `--vs-border-strong` | Viền đậm cho nút và ô nhập |

### Chữ & màu điểm nhấn
- `--vs-text-primary` — Chữ chính (đảm bảo độ tương phản WCAG AA trên cả nền Tối và Sáng)
- `--vs-text-secondary` — Chữ phụ / mô tả
- `--vs-text-muted` — Chữ mờ / metadata / placeholder
- `--vs-accent` — Màu điểm nhấn chủ đạo
- `--vs-accent-hover` — Màu điểm nhấn khi hover
- `--vs-accent-fg` — Màu chữ đặt trên nền `--vs-accent`
- `--vs-accent-subtle` — Nền điểm nhấn độ mờ thấp (badge, highlight)

### Typography, bố cục & bo góc
- `--vs-font-display`, `--vs-font-ui`, `--vs-font-note`, `--vs-font-mono`
- `--vs-font-size-ui` (mặc định `13px`), `--vs-font-size-note` (mặc định `15px`)
- `--vs-note-max-width` (mặc định `740px`)
- `--vs-radius-sm` (mặc định `4px`), `--vs-radius-md` (mặc định `6px`)

### Kính mờ (Glassmorphism) & Hình nền (Wallpaper)
- `--vs-glass-blur` — Độ mờ `backdrop-filter` cho bề mặt kính mờ (ví dụ `16px`)
- `--vs-glass-opacity` — Hệ số độ trong suốt cho các bề mặt kính mờ (ví dụ `0.68`)
- `--vs-wallpaper-blur`, `--vs-wallpaper-dim` — Tự động thiết lập bởi hệ thống khi gọi `ctx.theme.setWallpaper(...)`

---

## 4. Mẫu Starter Theme & CSS Snippet

### 4.1 Starter Theme (sạch, không cần `!important`)

```css
/*
 * @name Warm Paper
 * @author Local
 * @version 1.0.0
 * @mode light
 */

:root {
  --vs-bg-app: #faf8f5;
  --vs-bg-sidebar: #f2efe9;
  --vs-bg-ribbon: #ece8e0;
  --vs-bg-surface: #f4f0e8;
  --vs-bg-elevated: #ffffff;
  --vs-border: #dfd9cd;
  --vs-border-strong: #c8c0b0;
  --vs-text-primary: #22201d;
  --vs-text-secondary: #534e46;
  --vs-text-muted: #787166;
  --vs-accent: #b45309;
  --vs-accent-hover: #92400e;
  --vs-accent-fg: #ffffff;
  --vs-accent-subtle: rgba(180, 83, 9, 0.12);
}
```

### 4.2 Starter Theme Kính mờ (Glassmorphism + Hình nền)

```css
/* @name: Glass Night */
/* @version: 1.0.0 */
/* @author: Local */
/* @mode: dark */

:root {
  --vs-bg-app: rgba(16, 26, 36, 0.48);
  --vs-bg-sidebar: rgba(12, 22, 32, 0.64);
  --vs-bg-ribbon: rgba(10, 18, 28, 0.72);
  --vs-bg-surface: rgba(24, 38, 52, 0.58);
  --vs-border: rgba(255, 255, 255, 0.1);
  --vs-accent: #38bdf8;
  --vs-glass-blur: 16px;
  --vs-glass-opacity: 0.64;
}

header,
footer,
aside,
nav {
  backdrop-filter: blur(var(--vs-glass-blur)) saturate(1.2);
  -webkit-backdrop-filter: blur(var(--vs-glass-blur)) saturate(1.2);
}
```

### 4.3 Starter CSS Snippet (`.openvault/snippets/wide-reader.css`)

```css
/* CSS Snippet: Mở rộng cột đọc Markdown */

:root {
  --vs-note-max-width: 920px;
  --vs-font-size-note: 16px;
}
```

---

## 5. Tùy biến Giao diện qua Plugin (`ctx.theme`)

External Plugin khai báo quyền `theme:global` có thể đọc và ghi đè bộ token toàn cục hoặc đặt hình nền cho ứng dụng:

```js
const current = await ctx.theme.get();

await ctx.theme.setTokens({
  '--vs-bg-app': 'rgba(16, 26, 36, 0.48)',
  '--vs-bg-sidebar': 'rgba(12, 22, 32, 0.64)',
  '--vs-glass-blur': '16px',
  '--vs-glass-opacity': '0.64',
  '--vs-accent': '#38bdf8',
});

// Đặt ảnh nền từ URL https://, data:image/*, blob: hoặc đường dẫn tương đối trong Vault (cần thêm vault:read)
await ctx.theme.setWallpaper('assets/wallpaper.jpg', {
  blurPx: 4,
  dimOpacity: 0.35,
});

// Hoàn tác toàn bộ override của plugin bất cứ lúc nào
await ctx.theme.reset();
```

Khi người dùng tắt hoặc gỡ plugin, Micro-Kernel sẽ tự động gỡ bỏ toàn bộ token và hình nền do plugin đó thiết lập.

---

## 6. Kiểm tra nhanh Theme bằng Developer CLI

Khi bật **Cài đặt → Chung → Nhà phát triển → Chế độ nhà phát triển (CLI)**, bạn có thể quét lại tức thì các thay đổi CSS và chụp ảnh màn hình trực tiếp từ Terminal:

```bash
vaultshell dev theme reload
vaultshell dev screenshot -o ./theme-preview.png
```

Xem hướng dẫn đầy đủ tại [`docs/DEVELOPER_CLI.md`](./DEVELOPER_CLI.md).
