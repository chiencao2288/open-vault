import type { PluginManifest } from '../../types';

export interface SandboxRpcRequest {
  channel: 'vs-plugin-rpc';
  nonce: string;
  kind: 'req';
  id: number;
  method: string;
  args: unknown[];
}

export interface SandboxRpcResponse {
  channel: 'vs-plugin-rpc';
  nonce: string;
  kind: 'res';
  id: number;
  ok: boolean;
  result?: unknown;
  error?: string;
}

export interface SandboxRpcEvent {
  channel: 'vs-plugin-rpc';
  nonce: string;
  kind: 'event';
  name: string;
  payload: unknown;
}

export interface SandboxHandle {
  pluginId: string;
  sendEvent: (name: string, payload?: unknown) => void;
  deactivate: () => Promise<void>;
  dispose: () => void;
}

function makeNonce(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

function buildHeadlessSandboxSrcdoc(
  nonce: string,
  meta: {
    pluginId: string;
    manifest: PluginManifest;
    hostWindow: 'main' | 'settings';
    pluginDir: string;
    configDir: string;
    mainJs: string;
  }
): string {
  const safeMeta = JSON.stringify(meta).replace(/</g, '\\u003c');
  const safeNonce = JSON.stringify(nonce);

  // Strict CSP: opaque origin (no allow-same-origin) + connect-src 'none' so plugins
  // can NEVER bypass ctx.net.fetch or access host window/document/localStorage/Tauri IPC.
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' blob: data:; style-src 'none'; img-src 'none'; connect-src 'none';" />
</head>
<body>
<script type="module">
const NONCE = ${safeNonce};
const META = ${safeMeta};

let reqSeq = 0;
let cbSeq = 0;
const pending = new Map();
const callbacks = new Map();
const eventListeners = new Map();
const busListeners = new Map();

function rpc(method, ...args) {
  return new Promise((resolve, reject) => {
    const id = ++reqSeq;
    pending.set(id, { resolve, reject });
    parent.postMessage({ channel: 'vs-plugin-rpc', nonce: NONCE, kind: 'req', id, method, args }, '*');
  });
}

function regCb(fn) {
  const id = 'cb_' + (++cbSeq);
  callbacks.set(id, fn);
  return id;
}

function dropCb(id) {
  callbacks.delete(id);
}

let pluginModule = null;

window.addEventListener('message', async (ev) => {
  const msg = ev.data;
  if (!msg || msg.channel !== 'vs-plugin-rpc' || msg.nonce !== NONCE) return;

  if (msg.kind === 'res') {
    const entry = pending.get(msg.id);
    if (!entry) return;
    pending.delete(msg.id);
    if (msg.ok) entry.resolve(msg.result);
    else entry.reject(new Error(msg.error || 'Plugin RPC error'));
    return;
  }

  if (msg.kind === 'event') {
    const name = msg.name;
    const p = msg.payload;

    if (name === '__callback') {
      const fn = callbacks.get(p.id);
      if (fn) {
        try {
          const out = await fn(...(p.args || []));
          if (p.replyId) {
            parent.postMessage({ channel: 'vs-plugin-rpc', nonce: NONCE, kind: 'req', id: 0, method: '__cbReply', args: [p.replyId, true, out] }, '*');
          }
        } catch (err) {
          if (p.replyId) {
            parent.postMessage({ channel: 'vs-plugin-rpc', nonce: NONCE, kind: 'req', id: 0, method: '__cbReply', args: [p.replyId, false, String(err?.message || err)] }, '*');
          }
        }
      }
      return;
    }

    if (name === '__deactivate') {
      try {
        if (pluginModule && typeof pluginModule.deactivate === 'function') {
          await pluginModule.deactivate();
        }
      } finally {
        parent.postMessage({ channel: 'vs-plugin-rpc', nonce: NONCE, kind: 'req', id: 0, method: '__deactivated', args: [p.replyId] }, '*');
      }
      return;
    }

    if (name.startsWith('host:')) {
      const evName = name.slice(5);
      const set = eventListeners.get(evName);
      if (set) for (const fn of set) { try { fn(p); } catch {} }
      return;
    }

    if (name.startsWith('bus:')) {
      const evName = name.slice(4);
      const set = busListeners.get(evName);
      if (set) for (const fn of set) { try { fn(p); } catch {} }
    }
  }
});

function bytesToBase64(bytes) {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

function base64ToBytes(b64) {
  if (!b64) return new Uint8Array(0);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const ctx = {
  pluginId: META.pluginId,
  manifest: META.manifest,
  hostWindow: META.hostWindow,
  paths: { pluginDir: META.pluginDir },
  vault: {
    configDir: META.configDir,
    listFiles: () => rpc('vault.listFiles'),
    listAllFiles: () => rpc('vault.listAllFiles'),
    readFile: (path) => rpc('vault.readFile', path),
    readBinary: async (path) => base64ToBytes(await rpc('vault.readBinary', path)),
    exists: (path) => rpc('vault.exists', path),
    stat: (path) => rpc('vault.stat', path),
    list: (dir = '') => rpc('vault.list', dir),
    writeFile: (path, content) => rpc('vault.writeFile', path, content),
    writeBinary: (path, data) => {
      const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
      return rpc('vault.writeBinary', path, bytesToBase64(u8));
    },
    mkdir: (path) => rpc('vault.mkdir', path),
    remove: (path) => rpc('vault.remove', path),
    rename: (oldPath, newPath) => rpc('vault.rename', oldPath, newPath),
  },
  workspace: {
    registerFileView: (def) => {
      const onMsgId = def.onMessage ? regCb(def.onMessage) : null;
      const p = rpc('workspace.registerFileView', {
        extensions: def.extensions,
        label: def.label,
        view: def.view,
        onMessageCbId: onMsgId,
      });
      return {
        postMessage: (viewKey, event, payload) => rpc('workspace.postViewMessage', viewKey, event, payload),
        dispose: () => {
          if (onMsgId) dropCb(onMsgId);
          return p.then((id) => rpc('workspace.disposeFileView', id));
        },
      };
    },
    registerView: (def) => {
      const onMsgId = def.onMessage ? regCb(def.onMessage) : null;
      const p = rpc('workspace.registerView', {
        id: def.id,
        title: def.title,
        icon: def.icon,
        view: def.view,
        onMessageCbId: onMsgId,
      });
      return {
        postMessage: (event, payload) => rpc('workspace.postViewMessage', 'vs-view://' + META.pluginId + '/' + def.id, event, payload),
        setHtml: (html) => rpc('workspace.setViewHtml', 'vs-view://' + META.pluginId + '/' + def.id, html),
        dispose: () => {
          if (onMsgId) dropCb(onMsgId);
          return p.then((id) => rpc('workspace.disposeView', id));
        },
      };
    },
    openView: (viewId, targetPluginId) => rpc('workspace.openView', viewId, targetPluginId),
    closeView: (viewId, targetPluginId) => rpc('workspace.closeView', viewId, targetPluginId),
    setViewTitle: (viewId, title, targetPluginId) => rpc('workspace.setViewTitle', viewId, title, targetPluginId),
    openFile: (path) => rpc('workspace.openFile', path),
    getActiveFile: () => rpc('workspace.getActiveFile'),
  },
  commands: {
    register: (def) => {
      const cbId = regCb(def.run);
      const p = rpc('commands.register', { id: def.id, title: def.title, shortcut: def.shortcut, cbId });
      return {
        dispose: () => {
          dropCb(cbId);
          return p.then((id) => rpc('commands.dispose', id));
        },
      };
    },
  },
  ribbon: {
    addAction: (def) => {
      const cbId = regCb(def.onClick);
      const p = rpc('ribbon.addAction', { id: def.id, label: def.label, iconText: def.iconText, icon: def.icon, cbId });
      return {
        dispose: () => {
          dropCb(cbId);
          return p.then((id) => rpc('ribbon.dispose', id));
        },
      };
    },
  },
  actionBar: {
    register: (def) => {
      const cbId = regCb(def.onClick);
      const p = rpc('actionBar.register', {
        id: def.id,
        label: def.label,
        title: def.title,
        align: def.align,
        priority: def.priority,
        active: def.active,
        disabled: def.disabled,
        iconText: def.iconText,
        extensions: def.extensions,
        cbId,
      });
      return {
        update: (patch) => p.then((id) => rpc('actionBar.update', id, patch)),
        dispose: () => {
          dropCb(cbId);
          return p.then((id) => rpc('actionBar.dispose', id));
        },
      };
    },
  },
  statusBar: {
    register: (def) => {
      const cbId = def.onClick ? regCb(def.onClick) : null;
      const p = rpc('statusBar.register', {
        id: def.id,
        label: def.label,
        title: def.title,
        align: def.align,
        priority: def.priority,
        active: def.active,
        iconText: def.iconText,
        cbId,
      });
      return {
        update: (patch) => p.then((id) => rpc('statusBar.update', id, patch)),
        dispose: () => {
          if (cbId) dropCb(cbId);
          return p.then((id) => rpc('statusBar.dispose', id));
        },
      };
    },
  },
  settings: {
    registerTab: (def) => rpc('settings.registerTab', {
      title: def.title,
      description: def.description,
      fields: def.fields,
      view: def.view,
    }),
    getData: () => rpc('settings.getData'),
    saveData: (next) => rpc('settings.saveData', next),
  },
  dialog: {
    alert: (opts) => rpc('dialog.alert', opts),
    confirm: (opts) => rpc('dialog.confirm', opts),
    prompt: (opts) => rpc('dialog.prompt', opts),
  },
  notify: {
    info: (title, message, opts) => rpc('notify.send', 'info', title, message, opts),
    success: (title, message, opts) => rpc('notify.send', 'success', title, message, opts),
    warn: (title, message, opts) => rpc('notify.send', 'warning', title, message, opts),
    error: (title, message, opts) => rpc('notify.send', 'error', title, message, opts),
    os: (title, message) => rpc('notify.send', 'info', title, message, { os: true }),
  },
  ui: {
    mountOverlay: (view, onMessage) => {
      const cbId = onMessage ? regCb(onMessage) : null;
      const p = rpc('ui.mountOverlay', { view, cbId });
      return {
        postMessage: (event, payload) => p.then((id) => rpc('ui.postOverlayMessage', id, event, payload)),
        close: () => {
          if (cbId) dropCb(cbId);
          return p.then((id) => rpc('ui.closeOverlay', id));
        },
      };
    },
    showMenu: (x, y, items) => {
      const serialized = items.map((item) => {
        if (item.type === 'separator') return { type: 'separator', id: item.id };
        return {
          type: 'item',
          id: item.id,
          label: item.label,
          shortcut: item.shortcut,
          danger: item.danger,
          disabled: item.disabled,
          cbId: regCb(item.onSelect),
        };
      });
      return rpc('ui.showMenu', x, y, serialized);
    },
    closeMenu: () => rpc('ui.closeMenu'),
  },
  clipboard: {
    writeText: (text) => rpc('clipboard.writeText', text),
    readText: () => rpc('clipboard.readText'),
  },
  theme: {
    get: () => rpc('theme.get'),
    list: () => rpc('theme.list'),
    setMode: (mode) => rpc('theme.setMode', mode),
    setActive: (themeId) => rpc('theme.setActive', themeId),
    setTokens: (tokens) => rpc('theme.setTokens', tokens),
    setWallpaper: (urlOrPath, opts) => rpc('theme.setWallpaper', urlOrPath, opts),
    reset: () => rpc('theme.reset'),
  },
  net: {
    fetch: async (url, init = {}) => {
      let bodyBase64 = null;
      if (init.body !== undefined && init.body !== null) {
        if (typeof init.body === 'string') {
          bodyBase64 = bytesToBase64(new TextEncoder().encode(init.body));
        } else if (init.body instanceof Uint8Array) {
          bodyBase64 = bytesToBase64(init.body);
        } else if (init.body instanceof ArrayBuffer) {
          bodyBase64 = bytesToBase64(new Uint8Array(init.body));
        }
      }
      const res = await rpc('net.fetch', String(url), {
        method: init.method || 'GET',
        headers: init.headers || {},
        bodyBase64,
        timeoutMs: init.timeoutMs,
      });
      return {
        ok: res.status >= 200 && res.status < 300,
        status: res.status,
        statusText: res.statusText,
        headers: new Headers(res.headers || []),
        text: async () => new TextDecoder('utf-8').decode(base64ToBytes(res.bodyBase64)),
        json: async () => JSON.parse(new TextDecoder('utf-8').decode(base64ToBytes(res.bodyBase64))),
        arrayBuffer: async () => base64ToBytes(res.bodyBase64).buffer,
      };
    },
  },
  events: {
    on: (name, fn) => {
      let set = eventListeners.get(name);
      if (!set) { set = new Set(); eventListeners.set(name, set); }
      set.add(fn);
      rpc('events.subscribe', name).catch(() => {});
      return () => { set.delete(fn); };
    },
  },
  bus: {
    on: (name, fn) => {
      let set = busListeners.get(name);
      if (!set) { set = new Set(); busListeners.set(name, set); }
      set.add(fn);
      rpc('bus.subscribe', name).catch(() => {});
      return () => { set.delete(fn); };
    },
    emit: (name, payload) => rpc('bus.emit', name, payload),
  },
  plugins: {
    expose: (methods) => {
      const names = Object.keys(methods || {}).filter((k) => typeof methods[k] === 'function');
      const cbMap = {};
      for (const k of names) cbMap[k] = regCb(methods[k]);
      return rpc('plugins.expose', cbMap);
    },
    list: () => rpc('plugins.list'),
    call: (targetPluginId, method, ...args) => rpc('plugins.call', targetPluginId, method, ...args),
  },
};

try {
  const blob = new Blob([META.mainJs], { type: 'text/javascript' });
  const modUrl = URL.createObjectURL(blob);
  const mod = await import(modUrl);
  URL.revokeObjectURL(modUrl);
  const entry = mod.default && typeof mod.default === 'object' ? mod.default : mod;
  pluginModule = entry;
  if (typeof entry.activate === 'function') {
    await entry.activate(ctx);
  }
  parent.postMessage({ channel: 'vs-plugin-rpc', nonce: NONCE, kind: 'req', id: 0, method: '__ready', args: [] }, '*');
} catch (err) {
  parent.postMessage({ channel: 'vs-plugin-rpc', nonce: NONCE, kind: 'req', id: 0, method: '__bootError', args: [String(err?.stack || err?.message || err)] }, '*');
}
</script>
</body>
</html>`;
}

/**
 * Spawns an opaque-origin `<iframe sandbox="allow-scripts">` hosting a single plugin's
 * JavaScript module. Communicates strictly over nonce-verified `postMessage` RPC.
 */
export async function launchPluginSandbox(opts: {
  pluginId: string;
  manifest: PluginManifest;
  hostWindow: 'main' | 'settings';
  pluginDir: string;
  configDir: string;
  mainJs: string;
  onRpc: (method: string, args: unknown[]) => Promise<unknown> | unknown;
}): Promise<SandboxHandle> {
  const nonce = makeNonce();
  const iframe = document.createElement('iframe');
  iframe.setAttribute('sandbox', 'allow-scripts');
  iframe.setAttribute('referrerpolicy', 'no-referrer');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.setAttribute('data-vs-plugin-sandbox', opts.pluginId);
  iframe.style.cssText =
    'position:fixed;width:0;height:0;border:0;opacity:0;pointer-events:none;left:-9999px;top:-9999px;';

  const pendingReplies = new Map<string, () => void>();
  let replySeq = 0;
  let disposed = false;

  const sendEvent = (name: string, payload?: unknown) => {
    if (disposed || !iframe.contentWindow) return;
    const msg: SandboxRpcEvent = {
      channel: 'vs-plugin-rpc',
      nonce,
      kind: 'event',
      name,
      payload,
    };
    iframe.contentWindow.postMessage(msg, '*');
  };

  let resolveBoot!: () => void;
  let rejectBoot!: (err: Error) => void;
  const bootPromise = new Promise<void>((resolve, reject) => {
    resolveBoot = resolve;
    rejectBoot = reject;
  });

  const bootTimer = window.setTimeout(() => {
    rejectBoot(new Error(`Plugin "${opts.pluginId}" timed out during activation.`));
  }, 10000);

  const onMessage = async (event: MessageEvent) => {
    if (disposed || event.source !== iframe.contentWindow) return;
    const data = event.data as SandboxRpcRequest | undefined;
    if (!data || data.channel !== 'vs-plugin-rpc' || data.nonce !== nonce || data.kind !== 'req') {
      return;
    }

    if (data.method === '__ready') {
      window.clearTimeout(bootTimer);
      resolveBoot();
      return;
    }
    if (data.method === '__bootError') {
      window.clearTimeout(bootTimer);
      rejectBoot(new Error(String(data.args?.[0] || 'Plugin activation failed')));
      return;
    }
    if (data.method === '__deactivated') {
      const replyId = String(data.args?.[0] || '');
      const done = pendingReplies.get(replyId);
      if (done) {
        pendingReplies.delete(replyId);
        done();
      }
      return;
    }

    if (data.method === '__cbReply') return;

    try {
      const result = await opts.onRpc(data.method, Array.isArray(data.args) ? data.args : []);
      if (!disposed && iframe.contentWindow) {
        const reply: SandboxRpcResponse = {
          channel: 'vs-plugin-rpc',
          nonce,
          kind: 'res',
          id: data.id,
          ok: true,
          result,
        };
        iframe.contentWindow.postMessage(reply, '*');
      }
    } catch (err) {
      if (!disposed && iframe.contentWindow) {
        const reply: SandboxRpcResponse = {
          channel: 'vs-plugin-rpc',
          nonce,
          kind: 'res',
          id: data.id,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        };
        iframe.contentWindow.postMessage(reply, '*');
      }
    }
  };

  window.addEventListener('message', onMessage);

  iframe.srcdoc = buildHeadlessSandboxSrcdoc(nonce, {
    pluginId: opts.pluginId,
    manifest: opts.manifest,
    hostWindow: opts.hostWindow,
    pluginDir: opts.pluginDir,
    configDir: opts.configDir,
    mainJs: opts.mainJs,
  });

  document.body.appendChild(iframe);

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    window.clearTimeout(bootTimer);
    window.removeEventListener('message', onMessage);
    pendingReplies.clear();
    iframe.remove();
  };

  const deactivate = async () => {
    if (disposed || !iframe.contentWindow) return;
    const replyId = `deact_${++replySeq}`;
    await new Promise<void>((resolve) => {
      const timer = window.setTimeout(() => {
        pendingReplies.delete(replyId);
        resolve();
      }, 1500);
      pendingReplies.set(replyId, () => {
        window.clearTimeout(timer);
        resolve();
      });
      sendEvent('__deactivate', { replyId });
    });
    dispose();
  };

  try {
    await bootPromise;
  } catch (err) {
    dispose();
    throw err;
  }

  return {
    pluginId: opts.pluginId,
    sendEvent,
    deactivate,
    dispose,
  };
}
