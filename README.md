# Open Vault

Không gian ghi chú & quản lý tri thức cục bộ (Local-First) theo kiến trúc **Micro-Kernel** — gọn nhẹ, lưu trữ trực tiếp trên thiết bị, tùy biến giao diện sâu và mở rộng linh hoạt qua hệ thống Plugin hộp cát bảo mật.

## Kiến trúc Cốt lõi

- **Micro-Kernel thuần khiết (`src/core/`):** Thiết kế cửa sổ đơn (Single-Window) sẵn sàng cho Desktop (Tauri v2) và Mobile, quản lý **6 UI Slots** (`FileViewer`, `VirtualTab`, `SidebarPanel`, `RibbonAction`, `ActionBar`, `StatusBar`), Command Palette & phím tắt sống, Theme Engine (Sáng / Tối / Theo hệ thống) và Watcher tự đồng bộ tệp.
- **9 Built-in Plugins mô-đun (`src/builtins/`):** Toàn bộ tính năng mặc định được tách thành 9 plugin chính chủ có thể bật/tắt độc lập — `explorer`, `markdown` (kèm Provider `markdown.parser`), `plaintext`, `pdf` (tải bất đồng bộ theo yêu cầu), `image` (hỗ trợ ảnh & SVG chỉnh sửa trực tiếp), `browser` (Child WebView tích hợp kèm Provider `web.browser`), `outline`, `file-info`, và `workspace-status`.
- **Sandboxed External Plugins:** Plugin cộng đồng cài đặt 1 bước (`Hủy / Áp dụng`) từ Cửa hàng, `.zip`, GitHub/GitLab hoặc Developer CLI; chạy trong `<iframe sandbox="allow-scripts">` cô lập nguồn gốc với **10 quyền hạn** rõ ràng, CSS cô lập theo `[data-vs-plugin-root]`, và khả năng ghi đè Built-in File Viewer sạch sẽ.
- **Shared Capability Providers (`ProviderBroker`):** Cho phép Plugin xuất dịch vụ dùng chung (ví dụ AI Provider xuất `ai.chat`) để các plugin tiêu thụ gọi qua kết nối do người dùng chọn trong Cài đặt, cô lập dữ liệu hoàn toàn qua `structuredClone`.
- **App Encrypted Keystore (`keystore.vault`):** Lưu trữ API Key & thông tin nhạy cảm mã hóa 2 lớp **AES-256-GCM + Argon2id** ở thư mục dữ liệu OS (tách hoàn toàn khỏi thư mục Vault), cô lập quyền truy cập theo từng `pluginId`.

## Yêu cầu Môi trường

- **Node.js 20+**
- **Rust toolchain** (khi biên dịch ứng dụng Desktop Tauri v2)

## Phát triển

```bash
npm install
npm run dev
```

## Kiểm thử & Kiểm tra Kiểu (QA)

```bash
# Typecheck mã nguồn chính & SDK typings
npm run lint
npx tsc --noEmit --ignoreConfig --strict --lib es2022,dom docs/open-vault-plugin.d.ts

# Chạy toàn bộ bộ Unit Test (Micro-Kernel, Sandbox, Theme, Desktop Guard, Markdown Parser)
npm test

# Chạy bộ Unit Test Rust Core Platform (Keystore, Storage, Net, Browser)
cargo test --manifest-path src-tauri/Cargo.toml
```

## Tài liệu Dành cho Nhà phát triển

- [Plugin API (`docs/PLUGIN_API.md`)](./docs/PLUGIN_API.md) — Kiến trúc 2 hệ thống Plugin, `manifest.json`, 10 quyền hạn, `ctx.secrets`, `ctx.providers`, 6 UI Slots, `window.vs` và ví dụ Provider + Consumer hoàn chỉnh.
- [Plugin SDK TypeScript Typings (`docs/open-vault-plugin.d.ts`)](./docs/open-vault-plugin.d.ts) — Khai báo kiểu chính thức với TSDoc đầy đủ cho IDE autocomplete.
- [Theme & CSS Guide (`docs/THEME_API.md`)](./docs/THEME_API.md) — Cấu trúc Vault Theme, danh sách token `--vs-*`, chế độ Sáng/Tối/Auto, Glassmorphism và `ctx.theme`.
- [Developer Mode & App CLI (`docs/DEVELOPER_CLI.md`)](./docs/DEVELOPER_CLI.md) — Bật Chế độ nhà phát triển và sử dụng lệnh `<app> dev ...` để cài nóng, reload và chụp ảnh kiểm thử Plugin/Theme.

## Build Release

```bash
# Build frontend production bundle
npm run build

# Build ứng dụng Desktop Tauri v2 release
cargo build --manifest-path src-tauri/Cargo.toml --release --features tauri/custom-protocol
```

Hoặc với `cargo-tauri`:

```bash
cargo tauri build
```
