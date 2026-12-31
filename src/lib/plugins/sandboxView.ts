import type { PluginViewDescriptor } from '../../types';

export interface ViewFrameInit {
  pluginId: string;
  viewKey: string;
  kind: 'view' | 'file-view' | 'settings' | 'overlay';
  descriptor: PluginViewDescriptor;
  pluginCss: string;
  themeTokens: Record<string, string>;
  data?: unknown;
}

/**
 * Generates an isolated, transparent-background `srcdoc` HTML page for rendering
 * a plugin's custom UI inside `<iframe sandbox="allow-scripts">`.
 * No `allow-same-origin`, no host DOM access, no direct network access (`connect-src 'none'`).
 */
export function buildSandboxedViewSrcdoc(nonce: string, init: ViewFrameInit): string {
  const tokenCss = Object.entries(init.themeTokens)
    .filter(([k, v]) => k.startsWith('--vs-') && !/[{};]/.test(String(v)))
    .map(([k, v]) => `  ${k}: ${v};`)
    .join('\n');

  const safeNonce = JSON.stringify(nonce);
  const safeMeta = JSON.stringify({
    pluginId: init.pluginId,
    viewKey: init.viewKey,
    kind: init.kind,
    data: init.data ?? null,
  }).replace(/</g, '\\u003c');

  const safeCss = `${init.pluginCss || ''}\n${init.descriptor.css || ''}`.replace(
    /<\/style/gi,
    '<\\/style'
  );
  const safeScript = (init.descriptor.script || '').replace(/<\/script/gi, '<\\/script');

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' blob: data:; style-src 'unsafe-inline'; img-src data: blob: https: http:; font-src data: https: http:; media-src data: blob: https: http:; connect-src 'none';" />
<style id="vs-tokens">
:root {
${tokenCss}
}
</style>
<style id="vs-base">
* { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  width: 100%;
  min-height: 100%;
  background: transparent;
  color: var(--vs-text-primary, #d4d4d4);
  font-family: var(--vs-font-ui, system-ui, sans-serif);
  font-size: var(--vs-font-size-ui, 13px);
  -webkit-font-smoothing: antialiased;
}
</style>
<style id="vs-plugin-css">
${safeCss}
</style>
</head>
<body>
<div id="app">${init.descriptor.html || ''}</div>
<script>
(function () {
  var NONCE = ${safeNonce};
  var META = ${safeMeta};
  var listeners = {};

  function post(type, payload) {
    parent.postMessage({ channel: 'vs-view-rpc', nonce: NONCE, viewKey: META.viewKey, type: type, payload: payload }, '*');
  }

  window.addEventListener('message', function (ev) {
    var msg = ev.data;
    if (!msg || msg.channel !== 'vs-view-rpc' || msg.nonce !== NONCE) return;
    if (msg.type === 'theme') {
      var lines = [];
      for (var k in msg.payload) {
        if (k.indexOf('--vs-') === 0) lines.push('  ' + k + ': ' + msg.payload[k] + ';');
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
      var list = listeners[msg.event];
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
