# Hướng dẫn Phát triển Plugin cho Open Vault

Open Vault được xây dựng theo kiến trúc **Micro-Kernel**: phần lõi (`src/core/`) chỉ quản lý cửa sổ đơn (Single-Window), 6 UI Slots, bộ định tuyến Provider (`ProviderBroker`), Keystore mã hóa (`keystore.vault`), hộp cát cô lập (`Sandbox`), hệ thống Theme và Vault Storage. Mọi tính năng người dùng đều được gắn lên 6 UI Slots thông qua 2 hệ thống Plugin tách biệt rõ ràng.

---

## 1. Kiến trúc 2 Hệ thống Plugin

| Đặc điểm | Built-in Plugins (`src/builtins/*`) | External Sandboxed Plugins (`.openvault/plugins/<id>/`) |
| --- | --- | --- |
| **Nguồn gốc** | 9 plugin chính chủ đi kèm ứng dụng (`explorer`, `markdown`, `plaintext`, `pdf`, `image`, `browser`, `outline`, `file-info`, `workspace-status`) | Plugin cộng đồng cài từ **Cửa hàng**, tệp `.zip`, **GitHub/GitLab**, hoặc **Developer CLI** |
| **Môi trường chạy** | Chạy trực tiếp bằng Vue component trong Micro-Kernel | Chạy trong `<iframe sandbox="allow-scripts">` cô lập nguồn gốc (opaque origin), giao tiếp qua RPC có xác thực nonce |
| **Độ ưu tiên File Viewer (Slot 1)** | `priority: 0..50` (ví dụ Markdown/PDF/Image = `20`, PlainText = `5`) | `priority >= 100` — **tự động ghi đè Built-in Viewer** khi khai báo cùng phần mở rộng (`.md`, `.pdf`, `.csv`, ...) mà không làm hỏng Built-in |
| **Quyền hạn** | Tin cậy nội bộ | Phân quyền chi tiết theo 10 capability (`manifest.permissions`), hỏi duyệt 1 bước (`Hủy / Áp dụng`) trước khi ghi đĩa |
| **Dọn dẹp khi tắt** | Tự động thu hồi toàn bộ Slot, Command và Provider | Tự động tắt iframe, thu hồi toàn bộ 6 Slot, Command, Provider, Overlay, CSS và override Theme |

> **Quy tắc xung đột đuôi tệp:** External Plugin **được phép** ghi đè Built-in File Viewer (ví dụ cài một Markdown Editor nâng cao thay cho `builtin.markdown`), nhưng hai External Plugin **không được** tranh giành cùng một phần mở rộng trong cùng một Vault.

---

## 2. Cấu trúc Thư mục & `manifest.json`

Mỗi External Plugin nằm trong `.openvault/plugins/<plugin-id>/` với cấu trúc tối thiểu:

```text
my-plugin/
├── manifest.json   # Khai báo định danh, quyền, Provider và token CSS
├── main.js         # Entry ES Module (export default { activate, deactivate })
└── styles.css      # (Tùy chọn) CSS cô lập cho các view của plugin
```

### 2.1 Tham chiếu đầy đủ `manifest.json`

```json
{
  "id": "my-ai-assistant",
  "name": "My AI Assistant",
  "version": "1.0.0",
  "author": "Your Name",
  "description": "Trợ lý AI tóm tắt ghi chú dùng Provider chia sẻ.",
  "main": "main.js",
  "styles": "styles.css",
  "permissions": {
    "required": ["vault:read", "ui:view", "settings:storage"],
    "optional": ["ui:notify", "clipboard:access"],
    "reasons": {
      "vault:read": "Đọc nội dung ghi chú hiện tại để tóm tắt.",
      "ui:view": "Hiển thị bảng điều khiển AI ở thanh bên phải.",
      "clipboard:access": "Sao chép nhanh kết quả tóm tắt vào bộ nhớ tạm."
    }
  },
  "providers": {
    "export": [
      {
        "id": "ai.summarizer",
        "label": "My AI Summarizer",
        "description": "Cung cấp dịch vụ tóm tắt văn bản cho các plugin khác.",
        "methods": ["summarize"]
      }
    ],
    "request": [
      {
        "slot": "llm",
        "providerId": "ai.chat",
        "label": "Mô hình AI (Chat)",
        "description": "Chọn nhà cung cấp AI đã cài (OpenAI, Gemini, Ollama...) để xử lý yêu cầu.",
        "required": true
      }
    ]
  },
  "themeTokens": [
    {
      "variable": "--my-ai-accent",
      "label": "Màu nhấn khung chat",
      "type": "color",
      "defaultValue": "#38bdf8"
    }
  ]
}
```

> **Lưu ý bảo mật đường dẫn:** `main` và `styles` bắt buộc phải là đường dẫn tương đối bên trong thư mục plugin (từ chối `..`, đường dẫn tuyệt đối `/...`, ký tự ổ đĩa `:`...). `id` không được bắt đầu bằng tiền tố dành riêng `builtin.`.

### 2.2 Danh sách 10 Quyền hạn (`permissions`)

| Quyền | Phạm vi cho phép | API yêu cầu |
| --- | --- | --- |
| `vault:read` | Đọc tệp, thư mục, metadata trong Vault (luôn chặn `.openvault/`) | `ctx.vault.listFiles`, `listAllFiles`, `readFile`, `readBinary`, `exists`, `stat`, `list`, `ctx.workspace.openFile` |
| `vault:write` | Tạo, sửa, đổi tên, xóa tệp/thư mục người dùng (luôn chặn `.openvault/`) | `ctx.vault.writeFile`, `writeBinary`, `mkdir`, `remove`, `rename` |
| `ui:view` | Đăng ký UI lên 6 Slots, mở Dialog, Context Menu, Overlay | `ctx.workspace.registerFileView/registerView/openView`, `ctx.sidebar.registerPanel`, `ctx.ribbon`, `ctx.actionBar`, `ctx.statusBar`, `ctx.dialog`, `ctx.ui` |
| `ui:notify` | Hiển thị thông báo Toast, Trung tâm thông báo và thông báo OS | `ctx.notify.*`, `window.vs.notify(...)` |
| `settings:storage` | Đăng ký tab Cài đặt riêng và đọc/ghi `data.json` riêng của plugin | `ctx.settings.registerTab`, `getData`, `saveData` |
| `secrets:storage` | Lưu và đọc khóa bí mật (API key, token) trong **App Keystore mã hóa** (`keystore.vault`), cô lập theo `pluginId` | `ctx.secrets.get`, `set`, `delete`, `list` |
| `clipboard:access` | Đọc và ghi bộ nhớ tạm hệ thống | `ctx.clipboard.readText`, `ctx.clipboard.writeText` |
| `theme:css` | Cho phép người dùng tùy biến biến CSS và CSS riêng của plugin trong phạm vi `[data-vs-plugin-root="<id>"]` | `themeTokens`, `theme.json`, `styles.css` |
| `theme:global` | Đọc/đổi chế độ màu, ghi đè token `--vs-*` toàn cục và đặt hình nền | `ctx.theme.*` |
| `net:fetch` | Gọi HTTP(S) & SSE streaming không bị chặn CORS qua proxy Rust và cho phép tải ảnh/font/media từ `http(s):` trong view | `ctx.net.fetch`, `ctx.net.stream`, CSP `img-src/media-src` |

---

## 3. Gắn TypeScript Typings (`open-vault-plugin.d.ts`) để có Autocomplete đầy đủ

Open Vault cung cấp tệp khai báo chuẩn tại [`docs/open-vault-plugin.d.ts`](./open-vault-plugin.d.ts). Sao chép tệp này vào thư mục phát triển plugin của bạn để VS Code / WebStorm / Cursor hiển thị đầy đủ gợi ý code và TSDoc cho mọi hàm `ctx.*` và `window.vs`:

### Với JavaScript thuần (JSDoc — không cần bước build)

```js
/// <reference path="./open-vault-plugin.d.ts" />

/** @type {OpenVaultPlugin} */
export default {
  /** @param {PluginContext} ctx */
  async activate(ctx) {
    const active = await ctx.workspace.getActiveFile();
    await ctx.notify.info('Active file', active || 'Chưa mở tệp nào');
  },
};
```

### Với TypeScript (`main.ts` build ra `main.js`)

```ts
/// <reference path="./open-vault-plugin.d.ts" />

const plugin: OpenVaultPlugin = {
  async activate(ctx: PluginContext) {
    const apiKey = await ctx.secrets.get('api_key');
    if (!apiKey) {
      await ctx.notify.warn('Thiếu API Key', 'Hãy cấu hình trong Cài đặt plugin.');
    }
  },
};

export default plugin;
```

---

## 4. Tham chiếu đầy đủ `ctx.*` Runtime API

### 4.1 `ctx.vault` — Thao tác tệp trong Vault (`vault:read` / `vault:write`)

Mọi đường dẫn đều tương đối với gốc Vault. Thư mục `.openvault/` luôn bị lọc bỏ khỏi danh sách và bị từ chối khi đọc/ghi.

- `await ctx.vault.listFiles()` — Cây tệp hiển thị (`VaultNode[]`).
- `await ctx.vault.listAllFiles()` — Toàn bộ cây tệp kể cả dotfile người dùng (trừ `.openvault/`).
- `await ctx.vault.readFile(path)` / `await ctx.vault.readBinary(path)` — Đọc UTF-8 hoặc `Uint8Array`.
- `await ctx.vault.exists(path)` / `await ctx.vault.stat(path)` / `await ctx.vault.list(dir?)`.
- `await ctx.vault.writeFile(path, content)` / `await ctx.vault.writeBinary(path, data)`.
- `await ctx.vault.mkdir(path)` / `await ctx.vault.remove(path)` / `await ctx.vault.rename(oldPath, newPath)`.

### 4.2 `ctx.secrets` — Lưu trữ Khóa bí mật Mã hóa (`secrets:storage`)

> **Không bao giờ lưu API Key trong `ctx.settings.saveData()` (`data.json`)!** Dữ liệu trong `.openvault/` có thể bị đồng bộ lên Git hoặc Cloud ở dạng văn bản thuần.

Open Vault cung cấp **App Encrypted Keystore** (`keystore.vault`) nằm trong thư mục dữ liệu ứng dụng của hệ điều hành, mã hóa 2 lớp **AES-256-GCM + Argon2id** (hỗ trợ đặt Mật khẩu chính trong **Cài đặt → Chung → Bảo mật & Keystore**). Micro-Kernel tự động gắn namespace bằng `pluginId` đã xác thực — plugin A **tuyệt đối không thể** đọc hay liệt kê khóa của plugin B:

- `await ctx.secrets.set(key, value)` — Mã hóa và lưu khóa bí mật.
- `await ctx.secrets.get(key)` — Giải mã và trả về chuỗi hoặc `null`.
- `await ctx.secrets.delete(key)` — Xóa khóa (trả về `boolean`).
- `await ctx.secrets.list()` — Liệt kê danh sách **tên khóa** thuộc plugin hiện tại (không bao giờ trả về giá trị).

### 4.3 `ctx.providers` — Chia sẻ & Kết nối Capability Provider

Cơ chế **Shared Provider Broker** cho phép tách biệt nhà cung cấp dịch vụ (ví dụ: plugin *OpenAI Provider*, *Gemini Provider*, *Ollama Provider* giữ riêng API key trong `ctx.secrets` và xuất chuẩn `ai.chat`) với các plugin sử dụng dịch vụ (ví dụ: *AI Note Summarizer*, *Flashcard Generator* chỉ khai báo `providers.request` cho `ai.chat`).

Người dùng chỉ cần chọn Provider mong muốn trong hộp thoại cài đặt hoặc **Cài đặt → Plugin → [Tên plugin]**. Mọi tham số đầu vào và kết quả trả về đều được `structuredClone` cách ly bộ nhớ tuyệt đối.

- `ctx.providers.register({ id, label?, description?, methods })` — Xuất Provider (bắt buộc khai báo `id` trong `manifest.providers.export`). Trả về `{ dispose() }`.
- `await ctx.providers.call(requestSlot, methodName, payload?)` — Gọi hàm trên Provider đang được người dùng gắn vào `requestSlot` (bắt buộc khai báo `slot` trong `manifest.providers.request`).
- `await ctx.providers.list(providerId?)` — Liệt kê các Provider đang hoạt động (cả Built-in như `markdown.parser`, `web.browser` lẫn External).

### 4.4 Toàn bộ 6 UI Slots (`ui:view`)

1. **Slot 1 — File Viewers (`ctx.workspace.registerFileView`):**
   Đăng ký trình xem/chỉnh sửa tùy biến cho các đuôi tệp (`priority: 100`, ghi đè Built-in):
   ```js
   const fv = ctx.workspace.registerFileView({
     label: 'Kanban Board',
     extensions: ['.kanban'],
     view: { html: '<div id="board"></div>', script: '...' },
     onMessage(viewKey, event, payload) {
       // Xử lý sự kiện từ iframe file view
     },
   });
   // fv.postMessage(viewKey, event, payload)
   // fv.dispose()
   ```

2. **Slot 2 — Virtual Tabs (`ctx.workspace.registerView`):**
   Đăng ký tab độc lập không gắn với tệp (`vs-view://<pluginId>/<id>`):
   ```js
   const vt = ctx.workspace.registerView({
     id: 'dashboard',
     title: 'AI Studio',
     icon: 'sparkles',
     view: { html: '<h1>AI Studio</h1>', script: '...' },
     onMessage(event, payload) {},
   });
   await ctx.workspace.openView('dashboard');
   // ctx.workspace.closeView('dashboard')
   // ctx.workspace.setViewTitle('dashboard', 'AI Studio (2)')
   // vt.postMessage(event, payload) / vt.setHtml(html) / vt.dispose()
   ```

3. **Slot 3 — Left & Right Dock Sidebar Panels (`ctx.sidebar.registerPanel`):**
   Gắn bảng điều khiển tương tác trực tiếp vào thanh bên trái (`side: 'left'`) hoặc thanh bên phải (`side: 'right'`):
   ```js
   const panel = ctx.sidebar.registerPanel({
     id: 'assistant',
     side: 'right',
     title: 'Trợ lý AI',
     icon: 'sparkles',
     order: 60,
     view: {
       html: '<div class="p-3"><button id="run">Tóm tắt ghi chú</button><pre id="out"></pre></div>',
       script: `
         document.getElementById('run').onclick = () => window.vs.send('summarize');
         window.vs.on('result', (text) => { document.getElementById('out').textContent = text; });
       `,
     },
     async onMessage(event) {
       if (event === 'summarize') {
         const active = await ctx.workspace.getActiveFile();
         if (!active) return;
         const content = await ctx.vault.readFile(active);
         const res = await ctx.providers.call('llm', 'complete', { prompt: 'Tóm tắt:\n' + content });
         await panel.postMessage('result', res.text);
       }
     },
   });
   ```

4. **Slot 4 — Dock Ribbon Actions (`ctx.ribbon.addAction`):**
   Thêm nút bấm nhanh vào thanh Ribbon bên trái (`'left'`) hoặc bên phải (`'right'`):
   ```js
   ctx.ribbon.addAction({
     id: 'open-studio',
     side: 'left',
     label: 'Mở AI Studio',
     icon: 'sparkles',
     order: 80,
     onClick: () => ctx.workspace.openView('dashboard'),
   });
   ```

5. **Slot 5 — Workspace Action Bar (`ctx.actionBar.register`):**
   Thêm nút trên thanh công cụ phía trên vùng soạn thảo (có thể lọc theo `extensions`):
   ```js
   const btn = ctx.actionBar.register({
     id: 'format-md',
     label: 'Định dạng',
     align: 'right',
     priority: 80,
     extensions: ['.md'],
     onClick: async () => { /* ... */ },
   });
   // await btn.update({ active: true, label: 'Đang chạy...' });
   // await btn.dispose();
   ```

6. **Slot 6 — Workspace Status Bar (`ctx.statusBar.register`):**
   Thêm thông tin hoặc nút ở thanh trạng thái chân trang:
   ```js
   const item = ctx.statusBar.register({
     id: 'ai-state',
     label: 'AI: Sẵn sàng',
     align: 'right',
     priority: 120,
     onClick: () => ctx.workspace.openView('dashboard'),
   });
   // await item.update({ label: 'AI: Đang xử lý...', active: true });
   ```

### 4.5 Các API Tiện ích khác

- **`ctx.commands.register({ id, title, shortcut?, run })`**: Đăng ký lệnh vào Bảng lệnh nhanh (`Ctrl+K`) và gắn **phím tắt sống** (ví dụ `'Ctrl+Shift+A'`, `'Mod+Alt+S'`).
- **`ctx.workspace.openSettings()`**: Mở thẳng hộp thoại Cài đặt tới tab `plugin:<pluginId>` của plugin hiện tại (yêu cầu `ui:view` hoặc `settings:storage`).
- **`ctx.settings`**:
  - `const tab = ctx.settings.registerTab({ title, description?, fields?, view?, onMessage? })` — Hỗ trợ nhắn tin 2 chiều (`tab.postMessage(event, payload)` / `onMessage(event, payload)`), `tab.setHtml(html)`, `tab.dispose()`. View `kind === 'settings'` có thể gửi `window.vs.send('__resize', { height })` (tự động giới hạn an toàn `260px..4000px`) để khung cài đặt co giãn mượt theo nội dung.
  - `getData()`, `saveData(next)`.
- **`ctx.dialog`**: `alert(opts)`, `confirm(opts)` (`Promise<boolean>`), `prompt(opts)` (`Promise<string | null>`).
- **`ctx.notify`**: `info`, `success`, `warn`, `error`, `os`.
- **`ctx.ui`**: `mountOverlay(view, onMessage?)` (`{ postMessage, close }`), `showMenu(x, y, items)`, `closeMenu()`.
- **`ctx.clipboard`**: `writeText(text)`, `readText()` (yêu cầu `clipboard:access`).
- **`ctx.theme`**: `get()`, `list()`, `setMode('dark' | 'light')`, `setActive(themeId)`, `setTokens(tokens)`, `setWallpaper(urlOrPath, opts?)`, `reset()` (yêu cầu `theme:global`).
- **`ctx.net`** (yêu cầu `net:fetch`):
  - `await ctx.net.fetch(url, init?)`: Gọi HTTP(S) qua Rust proxy không bị CORS (hỗ trợ `body` dạng chuỗi/`Uint8Array`/`ArrayBuffer` và `timeoutMs`; `timeoutMs: 0` tắt giới hạn tổng thời gian trong khi vẫn giữ connect timeout 30s và bảo vệ SSRF).
  - `const stream = ctx.net.stream(url, init?, { onOpen?, onChunk?, onEnd?, onError? })`: Mở kết nối HTTP/SSE streaming dài hạn (mặc định `timeoutMs: 0`), truyền dần từng chunk `(chunkText, chunkBytesBase64)` vào sandbox, hỗ trợ hủy tức thì qua `await stream.abort()`, và tự động hủy sạch mọi luồng khi plugin bị tắt (`deactivate`).
- **`ctx.events.on(name, fn)`**: Nghe sự kiện lõi (`vault:opened`, `vault:closed`, `vault:fs-change`, `file:opened`, `file:dirty`, `file:saved`, `file:modified`, `file:created`, `file:deleted`, `file:renamed`, `theme:changed`, `plugin:enabled`, `plugin:disabled`, `provider:changed`).
- **`ctx.bus.on(name, fn)` / `ctx.bus.emit(name, payload)`**: Kênh pub/sub giữa các plugin.
- **`ctx.plugins.expose(methods)` / `list()` / `call(targetPluginId, method, ...args)`**: Gọi RPC trực tiếp theo ID plugin (có hỗ trợ trả về kết quả `async`).

---

## 5. Tham chiếu `window.vs` bên trong Sandboxed View

Mọi `view` HTML/CSS/JS (File Viewer, Virtual Tab, Sidebar Panel, Settings View, Overlay) đều chạy trong `<iframe sandbox="allow-scripts">` có sẵn biến CSS `--vs-*` đồng bộ tự động với Theme hiện tại và đối tượng toàn cục `window.vs`:

| Thuộc tính / Hàm | Mô tả |
| --- | --- |
| `window.vs.pluginId` | ID của plugin sở hữu view |
| `window.vs.viewKey` | Khóa định tuyến của view (`file:...`, `vs-view://...`, `sidebar:...`, `settings:...`) |
| `window.vs.kind` | `'view' \| 'file-view' \| 'sidebar' \| 'settings' \| 'overlay'` |
| `window.vs.data` | Dữ liệu khởi tạo (với `file-view` gồm `{ path, name, content, size, lastModified }`) |
| `window.vs.send(event, payload?)` | Gửi thông điệp về callback `onMessage` trong `main.js` (với `settings`, sự kiện đặc biệt `'__resize'` kèm `{ height }` tự động điều chỉnh chiều cao iframe trong khoảng `260..4000px`) |
| `window.vs.on(event, fn)` | Lắng nghe thông điệp từ `handle.postMessage(...)` (trả về hàm hủy đăng ký) |
| `window.vs.updateContent(next)` | Cập nhật nội dung bộ đệm tab tệp đang mở (`file-view`) |
| `window.vs.save()` | Lưu ngay tab tệp đang mở ra đĩa (`file-view`) |
| `window.vs.saveData(next)` | Lưu đối tượng cài đặt vào `data.json` (`settings`) |
| `window.vs.close()` | Đóng Virtual Tab hoặc Overlay hiện tại |
| `window.vs.setTitle(title)` | Đổi tiêu đề Virtual Tab (`view`) |
| `window.vs.openFile(path)` | Mở một tệp khác trong Vault (cần quyền `vault:read`) |
| `window.vs.notify(level, title, message?)` | Hiển thị Toast (cần quyền `ui:notify`) |

---

## 6. Ví dụ Hoàn chỉnh: Provider Plugin + Consumer Plugin

Dưới đây là mô hình kiến trúc chuẩn trong Open Vault gồm 2 plugin độc lập:
1. **`openai-provider`** — Lưu OpenAI API Key an toàn trong `ctx.secrets` và xuất Provider chuẩn **`ai.chat`**.
2. **`note-summarizer`** — Không hề chạm tới API Key; chỉ khai báo cần `ai.chat` trong `manifest.json` và gọi `ctx.providers.call('llm', 'complete', ...)`.

### 6.1 Provider Plugin (`openai-provider`)

**`openai-provider/manifest.json`:**
```json
{
  "id": "openai-provider",
  "name": "OpenAI Provider",
  "version": "1.0.0",
  "author": "Open Vault Community",
  "description": "Lưu API key trong Keystore mã hóa và cung cấp năng lực ai.chat cho các plugin khác.",
  "main": "main.js",
  "permissions": {
    "required": ["secrets:storage", "net:fetch", "settings:storage", "ui:view"],
    "optional": ["ui:notify"],
    "reasons": {
      "secrets:storage": "Lưu OpenAI API Key trong Keystore mã hóa AES-256-GCM.",
      "net:fetch": "Gửi yêu cầu tới api.openai.com."
    }
  },
  "providers": {
    "export": [
      {
        "id": "ai.chat",
        "label": "OpenAI Chat (GPT-4o-mini)",
        "description": "Hoàn thành hội thoại qua OpenAI Responses/Chat Completions API.",
        "methods": ["complete"]
      }
    ]
  }
}
```

**`openai-provider/main.js`:**
```js
/// <reference path="./open-vault-plugin.d.ts" />

/** @type {OpenVaultPlugin} */
export default {
  async activate(ctx) {
    // 1. Đăng ký lệnh nhập API Key an toàn vào Encrypted Keystore
    ctx.commands.register({
      id: 'set-api-key',
      title: 'Cấu hình OpenAI API Key (Keystore)',
      async run() {
        const key = await ctx.dialog.prompt({
          title: 'OpenAI API Key',
          message: 'Khóa sẽ được mã hóa trong keystore.vault (không lưu vào Vault).',
          placeholder: 'sk-...',
        });
        if (!key || !key.trim()) return;
        await ctx.secrets.set('openai_api_key', key.trim());
        await ctx.notify.success('OpenAI Provider', 'Đã lưu API Key vào Keystore mã hóa.');
      },
    });

    // 2. Đăng ký tab Cài đặt cho phép chọn Model
    await ctx.settings.registerTab({
      title: 'Cấu hình OpenAI',
      description: 'Model mặc định dùng khi các plugin khác gọi Provider ai.chat.',
      fields: [
        {
          key: 'model',
          label: 'Model mặc định',
          type: 'select',
          defaultValue: 'gpt-4o-mini',
          options: [
            { label: 'GPT-4o mini', value: 'gpt-4o-mini' },
            { label: 'GPT-4.1', value: 'gpt-4.1' },
          ],
        },
      ],
    });

    // 3. Xuất Provider `ai.chat` lên ProviderBroker
    ctx.providers.register({
      id: 'ai.chat',
      label: 'OpenAI Chat',
      description: 'Cung cấp phương thức complete({ prompt, system? }).',
      methods: {
        async complete(payload) {
          const req = /** @type {{ prompt?: string; system?: string }} */ (payload || {});
          const apiKey = await ctx.secrets.get('openai_api_key');
          if (!apiKey) {
            throw new Error('Chưa cấu hình OpenAI API Key. Hãy chạy lệnh "Cấu hình OpenAI API Key".');
          }
          const settings = await ctx.settings.getData();
          const model = String(settings.model || 'gpt-4o-mini');

          const res = await ctx.net.fetch('https://api.openai.com/v1/chat/completions', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify({
              model,
              messages: [
                ...(req.system ? [{ role: 'system', content: req.system }] : []),
                { role: 'user', content: String(req.prompt || '') },
              ],
            }),
            timeoutMs: 30000,
          });

          if (!res.ok) {
            throw new Error(`OpenAI API HTTP ${res.status}: ${await res.text()}`);
          }
          const json = await res.json();
          const text = json?.choices?.[0]?.message?.content ?? '';
          return { text, model };
        },
      },
    });
  },
};
```

### 6.2 Consumer Plugin (`note-summarizer`)

**`note-summarizer/manifest.json`:**
```json
{
  "id": "note-summarizer",
  "name": "Note Summarizer",
  "version": "1.0.0",
  "author": "Open Vault Community",
  "description": "Tóm tắt ghi chú đang mở bằng bất kỳ AI Provider nào người dùng chọn.",
  "main": "main.js",
  "permissions": {
    "required": ["vault:read", "ui:view", "ui:notify"],
    "optional": ["clipboard:access"],
    "reasons": {
      "vault:read": "Đọc nội dung ghi chú đang mở.",
      "ui:view": "Hiển thị panel tóm tắt ở Right Dock Sidebar."
    }
  },
  "providers": {
    "request": [
      {
        "slot": "llm",
        "providerId": "ai.chat",
        "label": "Nhà cung cấp AI",
        "description": "Chọn AI Provider đã cài (ví dụ OpenAI Provider) để tạo bản tóm tắt.",
        "required": true
      }
    ]
  }
}
```

**`note-summarizer/main.js`:**
```js
/// <reference path="./open-vault-plugin.d.ts" />

/** @type {OpenVaultPlugin} */
export default {
  async activate(ctx) {
    const panel = ctx.sidebar.registerPanel({
      id: 'summary-panel',
      side: 'right',
      title: 'Tóm tắt AI',
      icon: 'sparkles',
      order: 50,
      view: {
        html: `
          <div style="padding: 12px; display: flex; flex-direction: column; gap: 10px;">
            <button id="btn-run" style="padding: 8px 12px; border-radius: 6px; border: 0; background: var(--vs-accent); color: var(--vs-accent-fg); cursor: pointer;">
              Tóm tắt ghi chú hiện tại
            </button>
            <div id="output" style="white-space: pre-wrap; line-height: 1.5; color: var(--vs-text-secondary);">
              Nhấn nút phía trên để tóm tắt tệp đang mở.
            </div>
          </div>
        `,
        script: `
          const btn = document.getElementById('btn-run');
          const out = document.getElementById('output');
          btn.addEventListener('click', () => {
            out.textContent = 'Đang gọi AI Provider...';
            window.vs.send('run-summary');
          });
          window.vs.on('summary-ready', (data) => {
            out.textContent = data.text || '(Không có kết quả)';
          });
          window.vs.on('summary-error', (msg) => {
            out.textContent = 'Lỗi: ' + msg;
          });
        `,
      },
      async onMessage(event) {
        if (event !== 'run-summary') return;
        try {
          const activePath = await ctx.workspace.getActiveFile();
          if (!activePath) {
            await panel.postMessage('summary-error', 'Chưa có tệp nào đang mở.');
            return;
          }
          const content = await ctx.vault.readFile(activePath);
          // Gọi Provider đã được người dùng kết nối vào slot 'llm'
          const result = await ctx.providers.call('llm', 'complete', {
            system: 'Tóm tắt ngắn gọn thành 3-5 gạch đầu dòng bằng tiếng Việt.',
            prompt: content.slice(0, 12000),
          });
          await panel.postMessage('summary-ready', result);
        } catch (err) {
          await panel.postMessage('summary-error', String(err?.message || err));
        }
      },
    });

    ctx.commands.register({
      id: 'summarize-active',
      title: 'Tóm tắt ghi chú đang mở bằng AI',
      shortcut: 'Ctrl+Shift+M',
      run: () => panel.postMessage('summary-ready', { text: 'Mở Right Dock → Tóm tắt AI để chạy.' }),
    });
  },
};
```

---

## 7. Đóng gói, Cài đặt & Phát triển nóng

- **Cài qua giao diện:** Mở **Cài đặt (`Ctrl+,`) → Plugin → Thủ công** để kéo-thả tệp `.zip` hoặc nhập URL kho **GitHub / GitLab** (hỗ trợ nhánh có dấu `/` như `dev/v0.0.1`). Open Vault sẽ kiểm tra manifest & xung đột phần mở rộng trong bộ nhớ trước khi hiện hộp thoại duyệt 1 bước (`Hủy / Áp dụng`) gồm cả phần chọn quyền và kết nối Provider.
- **Phát triển nóng qua Terminal:** Bật **Chế độ nhà phát triển (CLI)** và dùng `<app> dev plugin install-dir ./my-plugin --enable --grant-required` cùng `<app> dev plugin reload my-plugin`. Xem chi tiết tại [`docs/DEVELOPER_CLI.md`](./DEVELOPER_CLI.md).
