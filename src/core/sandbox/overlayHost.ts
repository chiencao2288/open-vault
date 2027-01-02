import type { PluginViewDescriptor } from '../types';
import { isReservedVaultShellPath, sanitizeRelPath } from '../vault/paths';
import { stripDangerousPluginCss } from './cssIsolation';
import { sanitizeRpcValue } from './sandboxHost';
import { buildSandboxedViewSrcdoc } from './sandboxView';
import { pluginStyleRegistry } from './styleRegistry';

/**
 * Live handle to a mounted full-viewport sandboxed plugin overlay.
 */
export interface PluginOverlayHandle {
  /** Sends a custom event payload into the overlay iframe. */
  postMessage: (event: string, payload?: unknown) => void;
  /** Unmounts the overlay iframe and cleans up all event listeners. */
  close: () => void;
}

/**
 * Mounts a full-viewport sandboxed `<iframe sandbox="allow-scripts">` overlay for
 * plugin modals and popups inside an opaque origin.
 *
 * @param  opts
 *         Overlay plugin ID, view descriptor, theme tokens, CSP flags, and callbacks.
 * @returns Handle for messaging and closing the overlay.
 */
export function mountPluginOverlay(opts: {
  pluginId: string;
  viewKey: string;
  descriptor: PluginViewDescriptor;
  themeTokens: Record<string, string>;
  allowNetworkMedia?: boolean;
  onMessage?: (event: string, payload: unknown) => void;
  onNotify?: (level: string, title: string, message?: string) => void;
  onOpenFile?: (path: string) => void;
  onClosed?: () => void;
}): PluginOverlayHandle {
  const nonce =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function'
        ? Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
            b.toString(16).padStart(2, '0')
          ).join('')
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

  const safeDescriptorCss = opts.descriptor.css
    ? stripDangerousPluginCss(opts.descriptor.css)
    : '';
  const unsubscribe = pluginStyleRegistry.subscribe(opts.pluginId, (css) => {
    pluginCss = css;
    postToFrame('css', `${css}\n${safeDescriptorCss}`);
  });

  const onWindowMessage = (ev: MessageEvent) => {
    if (closed || ev.source !== iframe.contentWindow) return;
    if (ev.origin !== undefined && ev.origin !== 'null') return;
    const msg = ev.data as {
      channel?: string;
      nonce?: string;
      type?: string;
      payload?: unknown;
    };
    if (!msg || typeof msg !== 'object' || msg.channel !== 'vs-view-rpc' || msg.nonce !== nonce) {
      return;
    }
    if (msg.type === 'close') {
      close();
      return;
    }
    if (msg.type === 'message') {
      const p = msg.payload as { event?: string; payload?: unknown } | undefined;
      if (p?.event && typeof p.event === 'string') {
        opts.onMessage?.(p.event, sanitizeRpcValue(p.payload));
      }
      return;
    }
    if (msg.type === 'notify') {
      const n = msg.payload as { level?: string; title?: string; message?: string } | undefined;
      if (n?.title) opts.onNotify?.(n.level || 'info', n.title, n.message);
      return;
    }
    if (msg.type === 'open-file') {
      const rawPath = String(msg.payload ?? '');
      try {
        const clean = sanitizeRelPath(rawPath);
        if (clean && !isReservedVaultShellPath(clean)) {
          opts.onOpenFile?.(clean);
        }
      } catch {
        // Reject traversal or malformed paths from sandboxed overlays
      }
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
    opts.onClosed?.();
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
    allowNetworkMedia: opts.allowNetworkMedia,
    transparentBackground: true,
  });

  document.body.appendChild(iframe);

  return {
    postMessage: (event: string, payload?: unknown) => postToFrame('message', payload, event),
    close,
  };
}
