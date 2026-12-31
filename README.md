# VaultShell

Không gian ghi chú Markdown nhẹ, lưu trữ trực tiếp trên máy, hỗ trợ tùy biến giao diện và mở rộng qua hệ thống Plugin phân quyền.

## Yêu cầu

- Node.js 20+
- Rust toolchain (khi build ứng dụng desktop Tauri)

## Phát triển

```bash
npm install
npm run dev
```

## Kiểm thử & Typecheck

```bash
npm run lint
npm test
```

## Tài liệu phát triển

- [Plugin API (`docs/PLUGIN_API.md`)](./docs/PLUGIN_API.md) — Kiến trúc sandbox `iframe`, quyền, `ctx.*` RPC, `window.vs` view SDK và ví dụ mẫu.
- [Theme & CSS Guide (`docs/THEME_API.md`)](./docs/THEME_API.md) — Định dạng theme, danh sách token `--vs-*`, glassmorphism/wallpaper và `ctx.theme`.

## Build Release

```bash
# Frontend bundle
npm run build

# Desktop release binary (Tauri v2, nhúng sẵn frontend)
cargo build --manifest-path src-tauri/Cargo.toml --release --features tauri/custom-protocol
```

Nếu đã cài `cargo-tauri`:

```bash
cargo tauri build
```
