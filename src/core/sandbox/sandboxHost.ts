import type { PluginManifest } from '../types';

/** Outbound RPC call from a plugin sandbox iframe to the host kernel. */
export interface SandboxRpcRequest {
  channel: 'vs-plugin-rpc';
  nonce: string;
  kind: 'req';
  id: number;
  method: string;
  args: unknown[];
}

/** Response sent from the host kernel back into a plugin sandbox iframe. */
export interface SandboxRpcResponse {
  channel: 'vs-plugin-rpc';
  nonce: string;
  kind: 'res';
  id: number;
  ok: boolean;
  result?: unknown;
  error?: string;
}

/** Event or callback dispatch sent from the host kernel into a plugin sandbox iframe. */
export interface SandboxRpcEvent {
  channel: 'vs-plugin-rpc';
  nonce: string;
  kind: 'event';
  name: string;
  payload: unknown;
}

/**
 * Live handle to a running headless plugin sandbox iframe.
 */
export interface SandboxHandle {
  /** Plugin identifier owning this sandbox. */
  pluginId: string;
  /** Sends a fire-and-forget event into the sandbox. */
  sendEvent: (name: string, payload?: unknown) => void;
  /** Invokes a registered sandbox callback and awaits its serialized return value. */
  invokeCallback: (cbId: string, args?: unknown[], timeoutMs?: number) => Promise<unknown>;
  /** Gracefully invokes `deactivate()` inside the sandbox and disposes the iframe. */
  deactivate: () => Promise<void>;
  /** Immediately terminates the iframe and rejects any pending callback promises. */
  dispose: () => void;
}

const POISONED_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Recursively strips prototype-pollution keys (`__proto__`, `constructor`, `prototype`)
 * from plain objects arriving over the plugin `postMessage` IPC boundary.
 *
 * @param  value
 *         Arbitrary structured-cloned IPC value.
 * @param  depth
 *         Internal recursion depth guard.
 * @returns Sanitized value safe for host consumption.
 */
export function sanitizeRpcValue(value: unknown, depth = 0): unknown {
  if (depth > 24 || value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeRpcValue(item, depth + 1));
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    return value;
  }
  const clean: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (POISONED_OBJECT_KEYS.has(key)) continue;
    clean[key] = sanitizeRpcValue((value as Record<string, unknown>)[key], depth + 1);
  }
  return clean;
}

function makeNonce(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const buf = new Uint8Array(16);
    crypto.getRandomValues(buf);
    return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

function buildHeadlessSandboxSrcdoc(
  nonce: string,
  meta: {
    pluginId: string;
    manifest: PluginManifest;
    pluginDir: string;
    mainJs: string;
  }
): string {
  const safeMeta = JSON.stringify(meta)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  const safeNonce = JSON.stringify(nonce);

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
let activeMenuCbIds = [];
let activeSettingsTabCbId = null;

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
  if (ev.source !== parent) return;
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
      if (!fn) {
        if (p.replyId) {
          parent.postMessage({ channel: 'vs-plugin-rpc', nonce: NONCE, kind: 'req', id: 0, method: '__cbReply', args: [p.replyId, false, 'Callback not found: ' + p.id] }, '*');
        }
        return;
      }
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

function encodeBodyBase64(body) {
  if (body === undefined || body === null) return null;
  if (typeof body === 'string') return bytesToBase64(new TextEncoder().encode(body));
  if (body instanceof Uint8Array) return bytesToBase64(body);
  if (body instanceof ArrayBuffer) return bytesToBase64(new Uint8Array(body));
  if (ArrayBuffer.isView(body)) {
    return bytesToBase64(new Uint8Array(body.buffer, body.byteOffset, body.byteLength));
  }
  return null;
}

const ctx = {
  pluginId: META.pluginId,
  manifest: META.manifest,
  paths: { pluginDir: META.pluginDir },
  vault: {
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
  secrets: {
    get: (key) => rpc('secrets.get', key),
    set: (key, value) => rpc('secrets.set', key, value),
    delete: (key) => rpc('secrets.delete', key),
    list: () => rpc('secrets.list'),
  },
  providers: {
    register: (def) => {
      const methodMap = def.methods || {};
      const cbMap = {};
      for (const key of Object.keys(methodMap)) {
        if (typeof methodMap[key] === 'function') {
          cbMap[key] = regCb(methodMap[key]);
        }
      }
      const p = rpc('providers.register', {
        id: def.id,
        label: def.label,
        description: def.description,
        cbMap,
      });
      return {
        dispose: () => {
          for (const id of Object.values(cbMap)) dropCb(id);
          return p.then((providerKey) => rpc('providers.unregister', providerKey)).catch(() => {});
        },
      };
    },
    call: (requestSlot, methodName, payload) =>
      rpc('providers.call', requestSlot, methodName, payload),
    list: (providerId) => rpc('providers.list', providerId),
  },
  sidebar: {
    registerPanel: (def) => {
      const onMsgId = def.onMessage ? regCb(def.onMessage) : null;
      const p = rpc('sidebar.registerPanel', {
        id: def.id,
        side: def.side === 'left' ? 'left' : 'right',
        title: def.title,
        icon: def.icon,
        iconText: def.iconText,
        order: def.order,
        view: def.view,
        onMessageCbId: onMsgId,
      });
      return {
        postMessage: (event, payload) =>
          rpc('workspace.postViewMessage', 'sidebar:' + META.pluginId + ':' + def.id, event, payload),
        setHtml: (html) =>
          rpc('workspace.setViewHtml', 'sidebar:' + META.pluginId + ':' + def.id, html),
        dispose: () => {
          if (onMsgId) dropCb(onMsgId);
          return p.then((fullId) => rpc('sidebar.disposePanel', fullId)).catch(() => {});
        },
      };
    },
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
          return p.then((id) => rpc('workspace.disposeFileView', id)).catch(() => {});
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
          return p.then((id) => rpc('workspace.disposeView', id)).catch(() => {});
        },
      };
    },
    openView: (viewId, targetPluginId) => rpc('workspace.openView', viewId, targetPluginId),
    closeView: (viewId, targetPluginId) => rpc('workspace.closeView', viewId, targetPluginId),
    setViewTitle: (viewId, title, targetPluginId) => rpc('workspace.setViewTitle', viewId, title, targetPluginId),
    openFile: (path) => rpc('workspace.openFile', path),
    getActiveFile: () => rpc('workspace.getActiveFile'),
    openSettings: () => rpc('workspace.openSettings'),
  },
  commands: {
    register: (def) => {
      const cbId = regCb(def.run);
      const p = rpc('commands.register', { id: def.id, title: def.title, shortcut: def.shortcut, cbId });
      return {
        dispose: () => {
          dropCb(cbId);
          return p.then((id) => rpc('commands.dispose', id)).catch(() => {});
        },
      };
    },
  },
  ribbon: {
    addAction: (def) => {
      const cbId = regCb(def.onClick);
      const p = rpc('ribbon.addAction', {
        id: def.id,
        side: def.side === 'right' ? 'right' : 'left',
        label: def.label,
        iconText: def.iconText,
        icon: def.icon,
        order: def.order,
        cbId,
      });
      return {
        dispose: () => {
          dropCb(cbId);
          return p.then((id) => rpc('ribbon.dispose', id)).catch(() => {});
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
          return p.then((id) => rpc('actionBar.dispose', id)).catch(() => {});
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
          return p.then((id) => rpc('statusBar.dispose', id)).catch(() => {});
        },
      };
    },
  },
  settings: {
    registerTab: (def) => {
      if (activeSettingsTabCbId) {
        dropCb(activeSettingsTabCbId);
        activeSettingsTabCbId = null;
      }
      const onMsgId = def.onMessage ? regCb(def.onMessage) : null;
      activeSettingsTabCbId = onMsgId;
      const p = rpc('settings.registerTab', {
        title: def.title,
        description: def.description,
        fields: def.fields,
        view: def.view,
        onMessageCbId: onMsgId,
      });
      p.catch(() => {});
      return {
        postMessage: (event, payload) =>
          rpc('workspace.postViewMessage', 'settings:' + META.pluginId, event, payload),
        setHtml: (html) =>
          rpc('workspace.setViewHtml', 'settings:' + META.pluginId, html),
        dispose: () => {
          if (onMsgId) {
            dropCb(onMsgId);
            if (activeSettingsTabCbId === onMsgId) activeSettingsTabCbId = null;
          }
          return p.then(() => rpc('settings.disposeTab')).catch(() => {});
        },
      };
    },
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
          return p.then((id) => rpc('ui.closeOverlay', id)).catch(() => {});
        },
      };
    },
    showMenu: (x, y, items) => {
      for (const oldId of activeMenuCbIds) dropCb(oldId);
      activeMenuCbIds = [];
      const serialized = items.map((item) => {
        if (item.type === 'separator') return { type: 'separator', id: item.id };
        const cbId = regCb(item.onSelect);
        activeMenuCbIds.push(cbId);
        return {
          type: 'item',
          id: item.id,
          label: item.label,
          shortcut: item.shortcut,
          danger: item.danger,
          disabled: item.disabled,
          cbId,
        };
      });
      return rpc('ui.showMenu', x, y, serialized);
    },
    closeMenu: () => {
      for (const oldId of activeMenuCbIds) dropCb(oldId);
      activeMenuCbIds = [];
      return rpc('ui.closeMenu');
    },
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
      const opts = init || {};
      const bodyBase64 = encodeBodyBase64(opts.body);
      const res = await rpc('net.fetch', String(url), {
        method: opts.method || 'GET',
        headers: opts.headers || {},
        bodyBase64,
        timeoutMs: opts.timeoutMs,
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
    stream: (url, init = {}, handlers = {}) => {
      const opts = init || {};
      const h = handlers || {};
      const bodyBase64 = encodeBodyBase64(opts.body);
      let aborted = false;
      let abortSent = false;
      let cleaned = false;
      const cbIds = [];
      const cleanupCbs = () => {
        if (cleaned) return;
        cleaned = true;
        for (const id of cbIds) dropCb(id);
      };
      const sendAbort = (streamId) => {
        if (!streamId || abortSent) return Promise.resolve();
        abortSent = true;
        return rpc('net.streamAbort', streamId).catch(() => {});
      };

      const onOpenCbId = typeof h.onOpen === 'function' ? regCb((meta) => h.onOpen(meta)) : null;
      const onChunkCbId = typeof h.onChunk === 'function' ? regCb((text, b64) => h.onChunk(text, b64)) : null;
      const onEndCbId = regCb(() => {
        cleanupCbs();
        if (typeof h.onEnd === 'function') h.onEnd();
      });
      const onErrorCbId = regCb((message) => {
        cleanupCbs();
        if (typeof h.onError === 'function') h.onError(message);
      });
      if (onOpenCbId) cbIds.push(onOpenCbId);
      if (onChunkCbId) cbIds.push(onChunkCbId);
      cbIds.push(onEndCbId, onErrorCbId);

      const startPromise = rpc('net.stream', String(url), {
        method: opts.method || 'GET',
        headers: opts.headers || {},
        bodyBase64,
        timeoutMs: opts.timeoutMs !== undefined ? opts.timeoutMs : 0,
        onOpenCbId,
        onChunkCbId,
        onEndCbId,
        onErrorCbId,
      });

      startPromise.then(
        (streamId) => {
          if (aborted) void sendAbort(streamId);
        },
        (err) => {
          cleanupCbs();
          if (!aborted && typeof h.onError === 'function') {
            h.onError(String(err?.message || err));
          }
        }
      );

      return {
        abort: () => {
          aborted = true;
          cleanupCbs();
          return startPromise.then((streamId) => sendAbort(streamId)).catch(() => {});
        },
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
 * Spawns an opaque-origin `<iframe sandbox="allow-scripts">` hosting a single External
 * plugin's JavaScript module. Communicates strictly over nonce-verified `postMessage` RPC
 * and supports full async return values for callbacks (`invokeCallback`) including during
 * `activate(ctx)`.
 *
 * @param  opts
 *         Plugin metadata, source code, and host RPC handler.
 * @returns Active {@link SandboxHandle} once `activate(ctx)` resolves.
 */
export async function launchPluginSandbox(opts: {
  pluginId: string;
  manifest: PluginManifest;
  pluginDir: string;
  mainJs: string;
  onRpc: (method: string, args: unknown[], handle: SandboxHandle) => Promise<unknown> | unknown;
}): Promise<SandboxHandle> {
  const nonce = makeNonce();
  const iframe = document.createElement('iframe');
  iframe.setAttribute('sandbox', 'allow-scripts');
  iframe.setAttribute('referrerpolicy', 'no-referrer');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.setAttribute('data-vs-plugin-sandbox', opts.pluginId);
  iframe.style.cssText =
    'position:fixed;width:0;height:0;border:0;opacity:0;pointer-events:none;left:-9999px;top:-9999px;';

  const pendingDeactivate = new Map<
    string,
    { resolve: () => void; timer: ReturnType<typeof setTimeout> }
  >();
  const pendingCallbacks = new Map<
    string,
    { resolve: (val: unknown) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();
  let replySeq = 0;
  let disposed = false;
  let bootSettled = false;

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

  const invokeCallback = (
    cbId: string,
    args: unknown[] = [],
    timeoutMs = 30000
  ): Promise<unknown> => {
    if (disposed || !iframe.contentWindow) {
      return Promise.reject(new Error(`Plugin "${opts.pluginId}" sandbox is not running.`));
    }
    const replyId = `cbr_${++replySeq}`;
    return new Promise((resolve, reject) => {
      const timer = globalThis.setTimeout(() => {
        pendingCallbacks.delete(replyId);
        reject(new Error(`Plugin "${opts.pluginId}" callback timed out after ${timeoutMs}ms.`));
      }, timeoutMs);
      pendingCallbacks.set(replyId, { resolve, reject, timer });
      sendEvent('__callback', { id: cbId, args, replyId });
    });
  };

  let resolveBoot!: () => void;
  let rejectBoot!: (err: Error) => void;
  const bootPromise = new Promise<void>((resolve, reject) => {
    resolveBoot = () => {
      if (bootSettled) return;
      bootSettled = true;
      resolve();
    };
    rejectBoot = (err: Error) => {
      if (bootSettled) return;
      bootSettled = true;
      reject(err);
    };
  });

  const bootTimer = globalThis.setTimeout(() => {
    rejectBoot(new Error(`Plugin "${opts.pluginId}" timed out during activation.`));
  }, 10000);

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    globalThis.clearTimeout(bootTimer);
    window.removeEventListener('message', onMessage);
    rejectBoot(new Error(`Plugin "${opts.pluginId}" sandbox was disposed before activation completed.`));
    for (const entry of pendingCallbacks.values()) {
      globalThis.clearTimeout(entry.timer);
      entry.reject(new Error(`Plugin "${opts.pluginId}" sandbox was disposed.`));
    }
    pendingCallbacks.clear();
    for (const entry of pendingDeactivate.values()) {
      globalThis.clearTimeout(entry.timer);
      entry.resolve();
    }
    pendingDeactivate.clear();
    iframe.remove();
  };

  const deactivate = async () => {
    if (disposed || !iframe.contentWindow) {
      dispose();
      return;
    }
    const replyId = `deact_${++replySeq}`;
    await new Promise<void>((resolve) => {
      const timer = globalThis.setTimeout(() => {
        pendingDeactivate.delete(replyId);
        resolve();
      }, 1500);
      pendingDeactivate.set(replyId, { resolve, timer });
      sendEvent('__deactivate', { replyId });
    });
    dispose();
  };

  // Create handle upfront so RPC handlers invoked during activate(ctx) have immediate access
  const handle: SandboxHandle = {
    pluginId: opts.pluginId,
    sendEvent,
    invokeCallback,
    deactivate,
    dispose,
  };

  const onMessage = async (event: MessageEvent) => {
    if (disposed || event.source !== iframe.contentWindow) return;
    if (event.origin !== undefined && event.origin !== 'null') return;
    const data = event.data as SandboxRpcRequest | undefined;
    if (
      !data ||
      typeof data !== 'object' ||
      data.channel !== 'vs-plugin-rpc' ||
      typeof data.nonce !== 'string' ||
      data.nonce !== nonce ||
      data.kind !== 'req' ||
      typeof data.method !== 'string'
    ) {
      return;
    }

    if (data.method === '__ready') {
      globalThis.clearTimeout(bootTimer);
      resolveBoot();
      return;
    }
    if (data.method === '__bootError') {
      globalThis.clearTimeout(bootTimer);
      rejectBoot(new Error(String(data.args?.[0] || 'Plugin activation failed')));
      return;
    }
    if (data.method === '__deactivated') {
      const replyId = String(data.args?.[0] || '');
      const entry = pendingDeactivate.get(replyId);
      if (entry) {
        globalThis.clearTimeout(entry.timer);
        pendingDeactivate.delete(replyId);
        entry.resolve();
      }
      return;
    }
    if (data.method === '__cbReply') {
      const replyId = String(data.args?.[0] || '');
      const ok = Boolean(data.args?.[1]);
      const payload = data.args?.[2];
      const entry = pendingCallbacks.get(replyId);
      if (entry) {
        globalThis.clearTimeout(entry.timer);
        pendingCallbacks.delete(replyId);
        if (ok) entry.resolve(payload);
        else entry.reject(new Error(String(payload || 'Plugin callback error')));
      }
      return;
    }

    try {
      const safeArgs = Array.isArray(data.args)
        ? data.args.map((arg) => sanitizeRpcValue(arg))
        : [];
      const result = await opts.onRpc(data.method, safeArgs, handle);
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
    pluginDir: opts.pluginDir,
    mainJs: opts.mainJs,
  });

  document.body.appendChild(iframe);

  try {
    await bootPromise;
  } catch (err) {
    dispose();
    throw err;
  }

  return handle;
}
