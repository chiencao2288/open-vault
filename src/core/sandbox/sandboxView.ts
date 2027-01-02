import type { PluginViewDescriptor } from '../types';
import { normalizePluginScopeId, stripDangerousPluginCss } from './cssIsolation';

/**
 * Initialization parameters passed to {@link buildSandboxedViewSrcdoc}.
 */
export interface ViewFrameInit {
  /** Owning plugin identifier (bound onto `data-vs-plugin-root`). */
  pluginId: string;
  /** Unique view instance routing key. */
  viewKey: string;
  /** Host container kind. */
  kind: 'view' | 'file-view' | 'sidebar' | 'settings' | 'overlay';
  /** Plugin view HTML/CSS/JS descriptor. */
  descriptor: PluginViewDescriptor;
  /** Sanitized, scoped stylesheet from {@link pluginStyleRegistry}. */
  pluginCss: string;
  /** Effective `--vs-*` design tokens read from host `:root`. */
  themeTokens: Record<string, string>;
  /** Initial data payload injected into `window.vs.data`. */
  data?: unknown;
  /** Whether the plugin holds `net:fetch` (unlocking remote `http(s):` images/media). */
  allowNetworkMedia?: boolean;
  /** When `true` (e.g. overlays), keeps the outer iframe surface transparent. */
  transparentBackground?: boolean;
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Generates an isolated `srcdoc` HTML document rendered inside `<iframe sandbox="allow-scripts">`.
 *
 * Security & visual guarantees:
 * - Opaque origin (no `allow-same-origin`, zero access to host DOM, storage, or Tauri IPC).
 * - Strict CSP locking `connect-src 'none'` and `img-src data: blob:` by default;
 *   remote `https: http:` media is permitted ONLY when the plugin holds `net:fetch`.
 * - Applies `background: var(--vs-bg-app); color: var(--vs-text-primary); color-scheme: dark light;`
 *   (or `transparent` for full-viewport overlays) to eliminate white-background flashes in Dark Mode.
 * - Sets `data-vs-plugin-root="<pluginId>"` on `<div id="app">` so `cssIsolation.ts` scoped rules match 100%.
 *
 * @param  nonce
 *         Per-instance cryptographic nonce verified on every `postMessage`.
 * @param  init
 *         View descriptor, styles, tokens, and CSP flags.
 * @returns Complete HTML string ready for `iframe.srcdoc`.
 */
export function buildSandboxedViewSrcdoc(nonce: string, init: ViewFrameInit): string {
  const tokenCss = Object.entries(init.themeTokens)
    .filter(([k, v]) => k.startsWith('--vs-') && !/[{};]/.test(String(v)))
    .map(([k, v]) => `  ${k}: ${v};`)
    .join('\n');

  const safeScopeId = normalizePluginScopeId(init.pluginId);
  const safeNonce = JSON.stringify(nonce);
  const safeMeta = JSON.stringify({
    pluginId: init.pluginId,
    viewKey: init.viewKey,
    kind: init.kind,
    data: init.data ?? null,
  })
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

  const sanitizedDescriptorCss = init.descriptor.css
    ? stripDangerousPluginCss(init.descriptor.css)
    : '';
  const safeCss = `${init.pluginCss || ''}\n${sanitizedDescriptorCss}`.replace(
    /<\/style/gi,
    '<\\/style'
  );
  const safeScript = (init.descriptor.script || '').replace(/<\/script/gi, '<\\/script');

  const imgSrc = init.allowNetworkMedia ? 'data: blob: https: http:' : 'data: blob:';
  const fontSrc = init.allowNetworkMedia ? 'data: https: http:' : 'data:';
  const mediaSrc = init.allowNetworkMedia ? 'data: blob: https: http:' : 'data: blob:';
  const csp = `default-src 'none'; script-src 'unsafe-inline' blob: data:; style-src 'unsafe-inline'; img-src ${imgSrc}; font-src ${fontSrc}; media-src ${mediaSrc}; connect-src 'none';`;

  const bgCss = init.transparentBackground ? 'transparent' : 'var(--vs-bg-app, #1f1f1f)';

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<style id="vs-tokens">
:root {
${tokenCss}
}
</style>
<style id="vs-base">
* { box-sizing: border-box; }
:root { color-scheme: dark light; }
html, body {
  margin: 0;
  padding: 0;
  width: 100%;
  min-height: 100%;
  background: ${bgCss};
  color: var(--vs-text-primary, #d4d4d4);
  font-family: var(--vs-font-ui, 'Inter', 'Noto Sans', system-ui, sans-serif);
  font-size: var(--vs-font-size-ui, 13px);
  -webkit-font-smoothing: antialiased;
}
</style>
<style id="vs-plugin-css">
${safeCss}
</style>
</head>
<body>
<div id="app" data-vs-plugin-root="${escapeAttr(safeScopeId)}">${init.descriptor.html || ''}</div>
<script>
(function () {
  var NONCE = ${safeNonce};
  var META = ${safeMeta};
  var listeners = Object.create(null);

  function post(type, payload) {
    parent.postMessage({ channel: 'vs-view-rpc', nonce: NONCE, viewKey: META.viewKey, type: type, payload: payload }, '*');
  }

  window.addEventListener('message', function (ev) {
    if (ev.source !== parent) return;
    var msg = ev.data;
    if (!msg || msg.channel !== 'vs-view-rpc' || msg.nonce !== NONCE) return;
    if (msg.type === 'theme') {
      var lines = [];
      var payload = msg.payload && typeof msg.payload === 'object' ? msg.payload : {};
      var keys = Object.keys(payload);
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        var v = String(payload[k] == null ? '' : payload[k]);
        if (/^--vs-[a-zA-Z0-9_-]+$/.test(k) && !/[{};]/.test(v)) {
          lines.push('  ' + k + ': ' + v + ';');
        }
      }
      var el = document.getElementById('vs-tokens');
      if (el) el.textContent = ':root {\\n' + lines.join('\\n') + '\\n}';
      return;
    }
    if (msg.type === 'css') {
      var pel = document.getElementById('vs-plugin-css');
      if (pel) pel.textContent = String(msg.payload || '');
      return;
    }
    if (msg.type === 'html') {
      var app = document.getElementById('app');
      if (app) app.innerHTML = String(msg.payload || '');
      return;
    }
    if (msg.type === 'message') {
      var list = typeof msg.event === 'string' ? listeners[msg.event] : null;
      if (list) list.forEach(function (fn) { try { fn(msg.payload); } catch (e) {} });
    }
  });

  window.vs = {
    pluginId: META.pluginId,
    viewKey: META.viewKey,
    kind: META.kind,
    data: META.data,
    send: function (event, payload) { post('message', { event: event, payload: payload }); },
    on: function (event, fn) {
      if (typeof event !== 'string' || typeof fn !== 'function') return function () {};
      if (!listeners[event]) listeners[event] = [];
      listeners[event].push(fn);
      return function () {
        listeners[event] = (listeners[event] || []).filter(function (f) { return f !== fn; });
      };
    },
    updateContent: function (next) { post('update-content', String(next)); },
    save: function () { post('save', null); },
    saveData: function (next) { post('save-data', next); },
    close: function () { post('close', null); },
    setTitle: function (title) { post('set-title', String(title)); },
    openFile: function (path) { post('open-file', String(path)); },
    notify: function (level, title, message) { post('notify', { level: level, title: title, message: message }); },
  };
})();
</script>
${safeScript ? `<script type="module">\n${safeScript}\n</script>` : ''}
</body>
</html>`;
}
