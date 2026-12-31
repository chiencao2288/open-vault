import type { PluginViewDescriptor } from '../../types';
import { buildSandboxedViewSrcdoc } from './sandboxView';
import { pluginStyleRegistry } from './styleRegistry';

export interface PluginOverlayHandle {
  postMessage: (event: string, payload?: unknown) => void;
  close: () => void;
}

/**
 * Mounts a full-viewport sandboxed `<iframe sandbox="allow-scripts">` overlay for plugin
 * modals/popups. Runs in an opaque origin with zero access to host DOM, storage, or Tauri IPC.
 */
export function mountPluginOverlay(opts: {
  pluginId: string;
  viewKey: string;
  descriptor: PluginViewDescriptor;
  themeTokens: Record<string, string>;
  onMessage?: (event: string, payload: unknown) => void;
  onNotify?: (level: string, title: string, message?: string) => void;
  onOpenFile?: (path: string) => void;
}): PluginOverlayHandle {
  const nonce =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

  const iframe = document.createElement('iframe');
  iframe.setAttribute('sandbox', 'allow-scripts');
  iframe.setAttribute('referrerpolicy', 'no-referrer');
  iframe.setAttribute('data-vs-plugin-overlay', opts.pluginId);
  iframe.style.cssText =
    'position:fixed;inset:0;width:100vw;height:100vh;border:0;z-index:100;background:transparent;';

  let closed = false;
  let pluginCss = '';

  const postToFrame = (type: string, payload: unknown, event?: string) => {
    if (closed || !iframe.contentWindow) return;
    iframe.contentWindow.postMessage(
      { channel: 'vs-view-rpc', nonce, type, payload, event },
      '*'
    );
  };

  const unsubscribe = pluginStyleRegistry.subscribe(opts.pluginId, (css) => {
    pluginCss = css;
    postToFrame('css', `${css}\n${opts.descriptor.css || ''}`);
  });

  const onWindowMessage = (ev: MessageEvent) => {
    if (closed || ev.source !== iframe.contentWindow) return;
    const msg = ev.data as {
      channel?: string;
      nonce?: string;
      type?: string;
      payload?: unknown;
    };
    if (!msg || msg.channel !== 'vs-view-rpc' || msg.nonce !== nonce) return;
    if (msg.type === 'close') {
      close();
      return;
    }
    if (msg.type === 'message') {
      const p = msg.payload as { event?: string; payload?: unknown } | undefined;
      if (p?.event) opts.onMessage?.(p.event, p.payload);
      return;
    }
    if (msg.type === 'notify') {
      const n = msg.payload as { level?: string; title?: string; message?: string } | undefined;
      if (n?.title) opts.onNotify?.(n.level || 'info', n.title, n.message);
      return;
    }
    if (msg.type === 'open-file') {
      opts.onOpenFile?.(String(msg.payload ?? ''));
    }
  };

  const onKeyDown = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') close();
  };

  const close = () => {
    if (closed) return;
    closed = true;
    window.removeEventListener('message', onWindowMessage);
    window.removeEventListener('keydown', onKeyDown);
    unsubscribe();
    iframe.remove();
  };

  window.addEventListener('message', onWindowMessage);
  window.addEventListener('keydown', onKeyDown);

  iframe.srcdoc = buildSandboxedViewSrcdoc(nonce, {
    pluginId: opts.pluginId,
    viewKey: opts.viewKey,
    kind: 'overlay',
    descriptor: opts.descriptor,
    pluginCss,
    themeTokens: opts.themeTokens,
  });

  document.body.appendChild(iframe);

  return {
    postMessage: (event: string, payload?: unknown) => postToFrame('message', payload, event),
    close,
  };
}
