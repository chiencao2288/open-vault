# Chạy VaultShell trên Desktop & Android (Tauri v2)

## 1. Công cụ cần thiết
- Rust toolchain (`rustup`) + Tauri CLI v2: `cargo install tauri-cli --version "^2.0"`
- Build Android: cài Android Studio (SDK + NDK) và thiết lập biến `ANDROID_HOME`, `NDK_HOME`.

## 2. Chạy trên Desktop (Windows / macOS / Linux)
```bash
npm install
cargo tauri dev
```

## 3. Khởi tạo & chạy trên Android
```bash
rustup target add aarch64-linux-android armv7-linux-androideabi
cargo tauri android init
cargo tauri android dev
```
