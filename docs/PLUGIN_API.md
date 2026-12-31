# VaultShell Plugin API

VaultShell chạy mỗi plugin trong một **sandbox cách ly thật sự** (`<iframe sandbox="allow-scripts">` không có `allow-same-origin`, CSP `connect-src 'none'`). Plugin **không thể** truy cập `window.parent`, `document` của ứng dụng chính, `localStorage`, hay `window.__TAURI_INTERNALS__`. Mọi tương tác đều đi qua **RPC (`postMessage`) có kiểm tra quyền**.

---

## 1. Cấu trúc gói plugin

```text
my-plugin/
├── manifest.json   # Bắt buộc: metadata & danh sách quyền
├── main.js         # Bắt buộc: ES module export default { activate(ctx), deactivate() }
└── styles.css      # Tùy chọn: CSS cô lập riêng cho các iframe UI của plugin
```

Cài đặt bằng **Cài đặt → Plugin** (từ file `.zip` hoặc GitHub/GitLab repository).

### `manifest.json`

```json
{
  "id": "my-plugin",
  "name": "My Plugin",
  "version": "1.0.0",
  "author": "You",
  "description": "Mô tả ngắn gọn về plugin.",
  "main": "main.js",
  "styles": "styles.css",
  "permissions": {
    "required": ["vault:read", "ui:view"],
    "optional": ["ui:notify", "settings:storage", "net:fetch", "theme:global"],
    "reasons": {
      "vault:read": "Đọc danh sách ghi chú trong Vault.",
      "theme:global": "Áp dụng nền kính mờ cho ứng dụng."
    }
  }
}
```

### Danh sách quyền (`permissions`)

| Quyền | Mức độ | Cho phép dùng |
| --- | --- | --- |
| `vault:read` | Trung bình | `ctx.vault.{listFiles, listAllFiles, readFile, readBinary, exists, stat, list}`, `ctx.workspace.openFile`, đường dẫn Vault cho `ctx.theme.setWallpaper` |
| `vault:write` | Cao | `ctx.vault.{writeFile, writeBinary, mkdir, remove, rename}` |
| `ui:view` | Thấp | `ctx.workspace.{registerFileView, registerView, openView}`, `ctx.ribbon.addAction`, `ctx.actionBar.register`, `ctx.statusBar.register`, `ctx.ui.{mountOverlay, showMenu}`, `ctx.dialog.{alert, confirm, prompt}` |
| `ui:notify` | Thấp | `ctx.notify.{info, success, warn, error, os}` |
| `settings:storage` | Thấp | `ctx.settings.{registerTab, getData, saveData}` |
| `theme:css` | Thấp | Áp dụng `styles.css` riêng bên trong các iframe UI của plugin |
| `theme:global` | Cao | `ctx.theme.{get, list, setMode, setActive, setTokens, setWallpaper, reset}` (tự revert khi tắt/gỡ plugin) |
| `net:fetch` | Cao | `ctx.net.fetch` (chạy qua Rust backend, không dính CORS) |

---

## 2. Entry point (`main.js`)

```js
export default {
  async activate(ctx) {
    // Khởi tạo commands, views, listeners...
  },
  async deactivate() {
    // Tùy chọn: dọn dẹp trạng thái (tài nguyên đăng ký qua ctx tự thu hồi)
  }
};
```

Thông tin có sẵn trên `ctx`:
- `ctx.pluginId`: `string`
- `ctx.manifest`: đối tượng `manifest.json` đã validate
- `ctx.hostWindow`: `'main' | 'settings'`
- `ctx.paths.pluginDir`: đường dẫn tương đối thư mục plugin

---

## 3. Tham chiếu API trên `ctx`

### `ctx.vault`
- `configDir`: tên thư mục cấu hình ẩn của Vault
- *(cần `vault:read`)*:
  - `listFiles()` → cây tệp hiển thị (tôn trọng cài đặt ẩn/hiện dotfiles)
  - `listAllFiles()` → `Promise<VaultNode[]>` (bao gồm cả dot-folders)
  - `readFile(path)` → `Promise<string>`
  - `readBinary(path)` → `Promise<Uint8Array>`
  - `exists(path)` → `Promise<boolean>`
  - `stat(path)` → `Promise<{ size, mtime, kind } | null>`
  - `list(dir = '')` → `Promise<Array<{ name, kind: 'file' | 'directory' }>>`
- *(cần `vault:write`)*:
  - `writeFile(path, content)` → `Promise<void>`
  - `writeBinary(path, Uint8Array | ArrayBuffer)` → `Promise<void>`
  - `mkdir(path)` → `Promise<void>`
  - `remove(path)` → `Promise<void>`
  - `rename(oldPath, newPath)` → `Promise<void>` *(hỗ trợ di chuyển khác thư mục)*

> Mọi đường dẫn chứa `..` đều bị từ chối. Các thao tác ghi tự động phát sự kiện `file:created` / `file:modified` / `file:deleted` / `file:renamed`.

---

### `ctx.workspace`
Mọi giao diện plugin (`view`) được truyền dưới dạng descriptor:

```ts
type PluginViewDescriptor = {
  html: string;
  css?: string;
  script?: string;
};
```

- `registerFileView({ extensions, label, view, onMessage? })` *(cần `ui:view`)*
  - **Độc quyền đuôi tệp:** mỗi đuôi tệp (không tính trình xem mặc định) chỉ cho phép **1 plugin** đăng ký. Nếu trùng với plugin khác, cả quá trình **cài đặt** lẫn **bật** đều bị từ chối.
  - Trả về `{ postMessage(viewKey, event, payload), dispose() }`.
- `registerView({ id, title, icon?, view, onMessage? })` *(cần `ui:view`)*
  - Đăng ký tab ảo không gắn với file nào.
  - Trả về `{ postMessage(event, payload), setHtml(html), dispose() }`.
- `openView(viewId, targetPluginId?)` *(cần `ui:view`)*
- `closeView(viewId, targetPluginId?)`
- `setViewTitle(viewId, title, targetPluginId?)`
- `openFile(path)` *(cần `vault:read`)*
- `getActiveFile()` → `Promise<string | null>`

---

### `ctx.commands`, `ctx.ribbon`, `ctx.actionBar`, `ctx.statusBar`
- `ctx.commands.register({ id, title, shortcut?, run })` → `{ dispose() }`
- `ctx.ribbon.addAction({ id, label, iconText?, icon?, onClick })` *(cần `ui:view`)* → `{ dispose() }`
- `ctx.actionBar.register({ id, label, title?, align?, priority?, active?, disabled?, iconText?, extensions?, onClick })` *(cần `ui:view`)* → `{ update(patch), dispose() }`
  - `align`: `'left' | 'center' | 'right'`
  - Thanh action bar chỉ hiển thị khi có ít nhất 1 item đang khớp tệp hiện tại.
- `ctx.statusBar.register({ id, label, title?, align?, priority?, active?, iconText?, onClick? })` *(cần `ui:view`)* → `{ update(patch), dispose() }`

---

### `ctx.settings` *(cần `settings:storage`)*
- `registerTab({ title, description?, fields?, view? })`
  - `fields`: mảng `{ key, label, description?, type: 'text' | 'number' | 'boolean' | 'select', defaultValue, options? }`
  - `view`: `PluginViewDescriptor` tùy chỉnh render trong iframe sandbox
- `getData()` → `Promise<Record<string, unknown>>`
- `saveData(next)` → `Promise<void>`

---

### `ctx.dialog` *(cần `ui:view`)*
Sử dụng trực tiếp modal chuẩn theo theme của VaultShell (đóng được bằng `Escape`):
- `alert({ title, message, confirmLabel? })` → `Promise<void>`
- `confirm({ title, message, confirmLabel?, cancelLabel?, danger? })` → `Promise<boolean>`
- `prompt({ title, message?, placeholder?, defaultValue?, confirmLabel?, cancelLabel? })` → `Promise<string | null>`

---

### `ctx.notify` *(cần `ui:notify`)*
```ts
type NotifyOptions = {
  durationMs?: number;
  recordInCenter?: boolean;
  os?: boolean;
};
```
- `ctx.notify.info(title, message?, opts?)`
- `ctx.notify.success(title, message?, opts?)`
- `ctx.notify.warn(title, message?, opts?)`
- `ctx.notify.error(title, message?, opts?)`
- `ctx.notify.os(title, message?)`

---

### `ctx.ui` *(cần `ui:view`)*
- `mountOverlay(view, onMessage?)` → `{ postMessage(event, payload), close() }` *(overlay toàn màn hình trong iframe sandbox, tự đóng bằng `Escape`)*
- `showMenu(x, y, items)` — mở context menu theo theme VaultShell:
  ```js
  ctx.ui.showMenu(x, y, [
    { type: 'item', id: 'edit', label: 'Sửa', shortcut: 'F2', onSelect: () => {} },
    { type: 'separator' },
    { type: 'item', id: 'del', label: 'Xóa', danger: true, onSelect: () => {} },
  ]);
  ```
- `closeMenu()`

---

### `ctx.clipboard`
- `writeText(text)` → `Promise<boolean>`
- `readText()` → `Promise<string>`

---

### `ctx.theme` *(cần `theme:global`)*
Cho phép plugin thay đổi giao diện global an toàn qua whitelist token `--vs-*`. Mọi thay đổi **tự động khôi phục** khi tắt hoặc gỡ plugin.
- `get()` → `Promise<{ baseMode, activeThemeId, tokens, wallpaperUrl }>`
- `list()` → `Promise<Array<{ id, name, mode }>>`
- `setMode('dark' | 'light')`
- `setActive(themeId)`
- `setTokens(partialTokens)` *(chỉ chấp nhận các biến trong whitelist, xem [THEME_API.md](./THEME_API.md))*
- `setWallpaper(urlOrVaultPath | null, { blurPx?, dimOpacity? })` *(chấp nhận `https:`, `http:`, `blob:`, `data:image/...` hoặc đường dẫn ảnh trong Vault nếu có `vault:read`)*
- `reset()` — xóa toàn bộ override của riêng plugin này

---

### `ctx.net` *(cần `net:fetch`)*
- `fetch(url, { method?, headers?, body?, timeoutMs? })` → `{ ok, status, statusText, headers, text(), json(), arrayBuffer() }`
  - Chạy qua Rust backend trên desktop nên **không dính CORS**.
  - `fetch()` trực tiếp trong iframe bị chặn bởi CSP `connect-src 'none'`.

---

### `ctx.events`, `ctx.bus`, `ctx.plugins`
- `ctx.events.on(eventName, fn)` → `unsubscribe`
  - Sự kiện: `vault:opened`, `vault:closed`, `file:opened`, `file:dirty`, `file:saved`, `file:modified`, `file:created`, `file:deleted`, `file:renamed`, `theme:changed`, `plugin:enabled`, `plugin:disabled`, `plugin:permission-denied`.
- `ctx.bus.on(name, fn)` / `ctx.bus.emit(name, payload?)` — pub/sub giữa các plugin.
- `ctx.plugins.expose({ methodName: (...args) => ... })` / `list()` / `call(targetPluginId, methodName, ...args)` — gọi API công khai giữa các plugin qua RPC.

---

## 4. Giao tiếp bên trong View Iframe (`window.vs`)

Trong `view.script` của mọi `view` / `file-view` / `settings` / `overlay`, VaultShell cung cấp sẵn `window.vs` (và tự động đồng bộ biến `--vs-*` trực tiếp mỗi khi người dùng đổi theme; nền iframe mặc định trong suốt để hiệu ứng kính mờ xuyên qua):

- `vs.pluginId`, `vs.viewKey`, `vs.kind`, `vs.data`
- `vs.send(event, payload)` — gửi sự kiện về `onMessage` ở `main.js`
- `vs.on(event, handler)` — nhận message từ `postMessage(...)` ở `main.js`
- `vs.updateContent(next)` / `vs.save()` *(dùng cho `file-view`)*
- `vs.saveData(next)` *(dùng cho `settings`)*
- `vs.close()` / `vs.setTitle(title)` *(dùng cho `view` / `overlay`)*
- `vs.openFile(path)` / `vs.notify(level, title, message?)`

---

## 5. Ví dụ nhanh

```js
export default {
  async activate(ctx) {
    const home = ctx.workspace.registerView({
      id: 'home',
      title: 'Trang chủ',
      view: {
        html: `
          <div class="card">
            <h2>Chào buổi chiều</h2>
            <button id="btn">Tạo ghi chú nhanh</button>
          </div>
        `,
        css: `
          .card {
            margin: 32px auto;
            max-width: 520px;
            padding: 24px;
            border-radius: 12px;
            background: var(--vs-bg-surface);
            border: 1px solid var(--vs-border);
            backdrop-filter: blur(var(--vs-glass-blur, 14px));
          }
          button {
            margin-top: 12px;
            padding: 8px 14px;
            border-radius: 6px;
            border: 0;
            background: var(--vs-accent);
            color: var(--vs-accent-fg);
            cursor: pointer;
          }
        `,
        script: `
          document.getElementById('btn').onclick = () => vs.send('new-note');
        `
      },
      async onMessage(event) {
        if (event === 'new-note') {
          const name = await ctx.dialog.prompt({
            title: 'Ghi chú mới',
            placeholder: 'ten-ghi-chu.md',
          });
          if (!name) return;
          await ctx.vault.writeFile(name, '# ' + name.replace(/\\.md$/, '') + '\\n');
          await ctx.workspace.openFile(name);
          ctx.notify.success('Đã tạo ghi chú', name);
        }
      }
    });

    ctx.ribbon.addAction({
      id: 'open-home',
      label: 'Trang chủ',
      icon: 'home',
      onClick: () => ctx.workspace.openView('home'),
    });

    ctx.commands.register({
      id: 'open-home-cmd',
      title: 'Mở Trang chủ',
      run: () => ctx.workspace.openView('home'),
    });
  }
};
```
