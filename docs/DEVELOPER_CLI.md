# Hướng dẫn Chế độ Nhà phát triển & App CLI (`dev`)

Open Vault tích hợp sẵn **Chế độ nhà phát triển (Developer CLI Bridge)** ngay trong tệp thực thi của ứng dụng Desktop (Tauri v2). Nhà phát triển **Plugin / Theme**, script build watch hoặc công cụ kiểm thử tự động có thể điều khiển trực tiếp cửa sổ Open Vault đang chạy từ Terminal để cài nóng plugin, tải lại mã nguồn, quét lại theme, chạy lệnh và chụp ảnh giao diện thực tế mà **không cần biên dịch lại ứng dụng**.

---

## 1. Bật / Tắt Chế độ Nhà phát triển

Theo mặc định, chế độ này **TẮT** để đảm bảo an toàn tối đa. Có 2 cách bật:

1. **Trong giao diện ứng dụng (lưu cho các phiên sau):**
   - Mở **Cài đặt (`Ctrl+,`) → Chung → Nhà phát triển**.
   - Bật công tắc **Chế độ nhà phát triển (CLI)**.
   - Khi tắt công tắc, cầu nối HTTP nội bộ đóng ngay lập tức và xóa tệp khóa phiên mà không cần khởi động lại ứng dụng.
2. **Bật tạm thời cho 1 phiên từ Terminal:**
   ```bash
   vaultshell --dev
   ```
   *(Hoặc chạy ứng dụng với biến môi trường `VAULTSHELL_DEV_CLI=1`.)*

---

## 2. Cơ chế Bảo mật

- **Chỉ lắng nghe nội bộ (`127.0.0.1`):** Mặc định lắng nghe trên `127.0.0.1:3031` (tự chuyển cổng trống nếu bận, hoặc tùy chỉnh qua `VAULTSHELL_DEV_PORT`).
- **Tách khỏi dữ liệu Vault:** Trạng thái bật/tắt được lưu ở thư mục cấu hình của hệ điều hành (`~/.config/open-vault/dev-settings.json` trên Linux, `~/Library/Application Support/open-vault/dev-settings.json` trên macOS, `%APPDATA%\open-vault\dev-settings.json` trên Windows) — **không bao giờ lưu trong `.openvault/config.json`** để tránh Vault tải từ ngoài tự ý bật cầu nối CLI.
- **Khóa phiên ngẫu nhiên (`0600`):** Mỗi lần bật, ứng dụng tạo khóa 128-bit lưu vào `dev-server.json` chỉ cho phép tài khoản chủ sở hữu OS đọc (`chmod 0600`).
- **Chống CSRF / DNS Rebinding:** Từ chối mọi request chứa header `Origin`, sai `Host`, hoặc thiếu `X-VaultShell-Dev-Token`.

---

## 3. Tiện ích nhanh trong Ứng dụng khi đang ở Chế độ Nhà phát triển

- **Phím tắt `Ctrl/Cmd + Shift + S`:** Chụp ảnh PNG cửa sổ hiện tại ngay lập tức.
- **Bảng lệnh nhanh (`Ctrl/Cmd + K`):**
  - `[Dev] Chụp ảnh màn hình cửa sổ` (`core:dev-screenshot`)
  - `[Dev] Tải lại tất cả Plugin từ đĩa` (`core:dev-reload-plugins`)

---

## 4. Tham chiếu Lệnh CLI (`<app> dev ...`)

Mọi lệnh đều chạy trực tiếp từ file thực thi ứng dụng (ví dụ `vaultshell` hoặc đường dẫn tới binary release) mà không mở thêm cửa sổ GUI mới. Thêm cờ `--json` vào bất kỳ lệnh nào để xuất dữ liệu JSON chuẩn cho script tự động.

### 4.1 Trợ giúp, Trạng thái & Cửa sổ

```bash
# Xem toàn bộ trợ giúp CLI
vaultshell --help
vaultshell dev --help

# Xem trạng thái Server, Vault đang mở, tab đang active, theme và số plugin
vaultshell dev status
vaultshell dev status --json

# Liệt kê cửa sổ đang mở và kích thước thực tế
vaultshell dev windows
vaultshell dev windows --json
```

### 4.2 Chụp ảnh màn hình (`screenshot` / `shot`)

Chụp ảnh PNG sắc nét trực tiếp từ WebView của ứng dụng (hoạt động tốt trên cả Linux Wayland mà không cần quyền chụp màn hình của hệ điều hành):

```bash
# Chụp cửa sổ chính vào thư mục screenshot mặc định
vaultshell dev screenshot

# Lưu trực tiếp ra đường dẫn chỉ định
vaultshell dev screenshot -o ./preview.png

# Chụp theo nhãn cửa sổ (-w) và gắn hậu tố tên tệp (-t)
vaultshell dev screenshot -w main -t plugin-sidebar -o ./sidebar.png

# Chụp tất cả cửa sổ đang hiển thị
vaultshell dev screenshot --all -t audit

# Chụp toàn bộ chiều dài tài liệu trong WebView và trả metadata JSON
vaultshell dev screenshot --full --json
```

> Thư mục lưu mặc định khi không truyền `-o/--out`: `~/.local/share/open-vault/screenshots` trên Linux (`%LOCALAPPDATA%\open-vault\screenshots` trên Windows), hoặc biến môi trường `VAULTSHELL_SCREENSHOT_DIR`.

### 4.3 Phát triển & Tải lại nóng Plugin (`plugins` / `plugin` / `reload`)

```bash
# Liệt kê tất cả plugin trong Vault đang mở kèm trạng thái, quyền và lỗi (nếu có)
vaultshell dev plugins
vaultshell dev plugin list --json

# Cài đặt hoặc cập nhật trực tiếp từ thư mục mã nguồn/build của plugin vào Vault đang mở
#   --enable          : bật và kích hoạt ngay sau khi chép
#   --grant-required  : tự cấp các quyền khai báo trong manifest.permissions.required
#   --grant <p1,p2>   : cấp thêm quyền cụ thể (ví dụ secrets:storage,ui:notify)
vaultshell dev plugin install-dir ./dist --enable --grant-required
vaultshell dev plugin install-dir ./my-plugin --enable --grant-required --grant secrets:storage,ui:notify

# Tải lại nóng 1 plugin cụ thể từ .openvault/plugins/<id>/ sau khi sửa code
vaultshell dev plugin reload my-plugin
vaultshell dev reload my-plugin

# Quét lại và tải lại toàn bộ plugin trong Vault
vaultshell dev plugin reload

# Bật / tắt nhanh plugin đã cài
vaultshell dev plugin enable my-plugin --grant-required
vaultshell dev plugin disable my-plugin
```

> Nếu hàm `activate(ctx)` của plugin ném lỗi, các lệnh `install-dir`, `reload`, `enable` sẽ thoát với mã lỗi `1` và in nguyên văn thông báo lỗi ra Terminal.

### 4.4 Quét lại Theme & CSS Snippets (`theme`)

```bash
# Quét lại .openvault/themes/ và .openvault/snippets/ rồi áp dụng ngay lên giao diện
vaultshell dev theme reload
```

### 4.5 Điều hướng Vault, Mở tệp, Mở Cài đặt & Chạy lệnh

```bash
# Mở một thư mục bất kỳ trên máy làm Vault hiện tại
vaultshell dev open-vault /duong/dan/toi/test-vault

# Mở một tệp trong Vault (tiện kiểm thử File Viewer tùy biến của plugin)
vaultshell dev open-file samples/roadmap.kanban

# Liệt kê toàn bộ lệnh (Core, Built-in và External Plugin) và thực thi lệnh theo ID
vaultshell dev commands
vaultshell dev command my-plugin:open-dashboard

# Mở hộp thoại Cài đặt tại tab chỉ định (general | plugins | about | plugin:<plugin-id>)
vaultshell dev settings general
vaultshell dev settings plugins
vaultshell dev settings plugin:my-plugin
```

---

## 5. Ví dụ Quy trình Vòng lặp Phát triển Plugin

```bash
# 1. Mở Vault thử nghiệm
vaultshell dev open-vault ~/Vaults/PluginSandbox

# 2. Cài nóng thư mục plugin đang code, cấp quyền bắt buộc và kích hoạt
vaultshell dev plugin install-dir ./my-plugin --enable --grant-required

# 3. Mở tệp mẫu hoặc tab Cài đặt của plugin để kiểm tra
vaultshell dev open-file demo/sample.md
vaultshell dev settings plugin:my-plugin

# 4. Chụp ảnh giao diện kiểm chứng kết quả
vaultshell dev screenshot -o ./check.png
```
