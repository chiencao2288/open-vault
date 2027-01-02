<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { eventBus } from '../kernel/eventBus';
import { readComputedThemeTokens } from '../theme/domApplier';
import { usePluginsStore } from '../stores/plugins.store';
import { useThemeStore } from '../stores/theme.store';
import type { PluginPermission, PluginViewDescriptor } from '../types';
import { isReservedVaultShellPath, sanitizeRelPath } from '../vault/paths';
import { stripDangerousPluginCss } from './cssIsolation';
import { buildSandboxedViewSrcdoc } from './sandboxView';
import { pluginStyleRegistry } from './styleRegistry';

/**
 * Renders an External plugin's HTML/CSS/JS descriptor inside an opaque-origin
 * `<iframe sandbox="allow-scripts">` and enforces capability permissions before
 * relaying privileged view actions (`open-file`, `update-content`, `save`, `notify`).
 */
const props = withDefaults(
  defineProps<{
    pluginId: string;
    viewKey: string;
    kind: 'view' | 'file-view' | 'sidebar' | 'settings' | 'overlay';
    descriptor: PluginViewDescriptor;
    data?: unknown;
    className?: string;
  }>(),
  {
    className: 'w-full h-full',
  }
);

const emit = defineEmits<{
  (e: 'plugin-message', event: string, payload: unknown): void;
  (e: 'resize', heightPx: number): void;
  (e: 'update-content', nextContent: string): void;
  (e: 'save'): void;
  (e: 'save-data', nextData: Record<string, unknown>): void;
  (e: 'close'): void;
  (e: 'set-title', title: string): void;
  (e: 'open-file', path: string): void;
  (e: 'notify', level: string, title: string, message?: string): void;
}>();

const MIN_SETTINGS_FRAME_HEIGHT = 260;
const MAX_SETTINGS_FRAME_HEIGHT = 4000;

const theme = useThemeStore();
const pluginsStore = usePluginsStore();
const iframeRef = ref<HTMLIFrameElement | null>(null);
const dynamicHeightPx = ref<number | null>(null);

const frameStyle = computed<Record<string, string> | undefined>(() =>
  props.kind === 'settings' && dynamicHeightPx.value !== null
    ? { height: `${dynamicHeightPx.value}px` }
    : undefined
);

const nonce =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

const grantedSet = computed<ReadonlySet<PluginPermission>>(() => {
  const rec = pluginsStore.externalPlugins.find((p) => p.manifest.id === props.pluginId);
  return new Set(rec?.grantedPermissions ?? []);
});

let currentPluginCss = '';
let loadedStyleSignature = '';
let unsubStyle: (() => void) | null = null;
let unsubMsg: (() => void) | null = null;
let unsubHtml: (() => void) | null = null;

function hasPerm(perm: PluginPermission): boolean {
  if (grantedSet.value.has(perm)) return true;
  eventBus.emit('plugin:permission-denied', { pluginId: props.pluginId, permission: perm });
  return false;
}

function currentTokens(): Record<string, string> {
  return readComputedThemeTokens(theme.effectiveBaseMode);
}

function sanitizedDescriptorCss(): string {
  return props.descriptor.css ? stripDangerousPluginCss(props.descriptor.css) : '';
}

function buildStyleSignature(tokens: Record<string, string>, pluginCss: string): string {
  return JSON.stringify([theme.effectiveBaseMode, tokens, pluginCss, sanitizedDescriptorCss()]);
}

function syncFrameStyles(): void {
  postToFrame('theme', currentTokens());
  postToFrame('css', `${currentPluginCss}\n${sanitizedDescriptorCss()}`);
}

function safeInitialData(): unknown {
  // Enforce `vault:read` before injecting file content into file-view iframes
  if (props.kind === 'file-view' && !grantedSet.value.has('vault:read')) {
    return null;
  }
  return props.data;
}

function postToFrame(type: string, payload: unknown, eventName?: string): void {
  const win = iframeRef.value?.contentWindow;
  if (!win) return;
  win.postMessage({ channel: 'vs-view-rpc', nonce, type, payload, event: eventName }, '*');
}

function loadFrame(): void {
  const iframe = iframeRef.value;
  if (!iframe) return;
  dynamicHeightPx.value = null;
  const tokens = currentTokens();
  loadedStyleSignature = buildStyleSignature(tokens, currentPluginCss);
  iframe.srcdoc = buildSandboxedViewSrcdoc(nonce, {
    pluginId: props.pluginId,
    viewKey: props.viewKey,
    kind: props.kind,
    descriptor: props.descriptor,
    pluginCss: currentPluginCss,
    themeTokens: tokens,
    data: safeInitialData(),
    allowNetworkMedia: grantedSet.value.has('net:fetch'),
    transparentBackground: props.kind === 'overlay',
  });
}

function handleFrameLoad(): void {
  syncFrameStyles();
}

function handleWindowMessage(ev: MessageEvent): void {
  const iframe = iframeRef.value;
  if (!iframe || ev.source !== iframe.contentWindow || ev.origin !== 'null') return;
  const msg = ev.data as {
    channel?: string;
    nonce?: string;
    viewKey?: string;
    type?: string;
    payload?: unknown;
  };
  if (!msg || msg.channel !== 'vs-view-rpc' || msg.nonce !== nonce) return;

  switch (msg.type) {
    case 'message': {
      const p = msg.payload as { event?: string; payload?: unknown } | undefined;
      if (p?.event === '__resize' && props.kind === 'settings') {
        const raw =
          typeof p.payload === 'number'
            ? p.payload
            : (p.payload as { height?: unknown } | null)?.height;
        const numeric = Number(raw);
        if (Number.isFinite(numeric)) {
          const clamped = Math.max(
            MIN_SETTINGS_FRAME_HEIGHT,
            Math.min(MAX_SETTINGS_FRAME_HEIGHT, Math.ceil(numeric))
          );
          dynamicHeightPx.value = clamped;
          emit('resize', clamped);
        }
        break;
      }
      if (p?.event) emit('plugin-message', p.event, p.payload);
      break;
    }
    case 'update-content':
      if (!hasPerm('vault:write')) return;
      emit('update-content', String(msg.payload ?? ''));
      break;
    case 'save':
      if (!hasPerm('vault:write')) return;
      emit('save');
      break;
    case 'save-data':
      if (!hasPerm('settings:storage')) return;
      if (msg.payload && typeof msg.payload === 'object') {
        emit('save-data', msg.payload as Record<string, unknown>);
      }
      break;
    case 'close':
      emit('close');
      break;
    case 'set-title':
      emit('set-title', String(msg.payload ?? ''));
      break;
    case 'open-file': {
      if (!hasPerm('vault:read')) return;
      try {
        const cleanPath = sanitizeRelPath(String(msg.payload ?? ''));
        if (!cleanPath || isReservedVaultShellPath(cleanPath)) return;
        emit('open-file', cleanPath);
      } catch {
        // Ignore invalid or traversal file paths from sandboxed plugin views
      }
      break;
    }
    case 'notify': {
      if (!hasPerm('ui:notify')) return;
      const n = msg.payload as { level?: string; title?: string; message?: string } | undefined;
      if (n?.title) emit('notify', n.level || 'info', n.title, n.message);
      break;
    }
  }
}

function subscribePluginStyles(pluginId: string): void {
  unsubStyle?.();
  unsubStyle = pluginStyleRegistry.subscribe(pluginId, (css) => {
    currentPluginCss = css;
    postToFrame('css', `${css}\n${sanitizedDescriptorCss()}`);
  });
}

onMounted(() => {
  window.addEventListener('message', handleWindowMessage);

  subscribePluginStyles(props.pluginId);

  unsubMsg = eventBus.on('plugin:view-message', (ev) => {
    if (ev.pluginId === props.pluginId && ev.viewKey === props.viewKey) {
      postToFrame('message', ev.payload, ev.event);
    }
  });

  unsubHtml = eventBus.on('plugin:view-html', (ev) => {
    if (ev.pluginId === props.pluginId && ev.viewKey === props.viewKey) {
      postToFrame('html', ev.html);
    }
  });

  loadFrame();
});

onActivated(() => {
  const nextSignature = buildStyleSignature(currentTokens(), currentPluginCss);
  if (nextSignature !== loadedStyleSignature) {
    loadFrame();
  } else {
    syncFrameStyles();
  }
});

watch(
  () => [
    theme.effectiveBaseMode,
    theme.appearance.activeThemeId,
    theme.appearance.enabledSnippets.length,
    theme.mergedPluginTokens,
  ],
  () => {
    postToFrame('theme', currentTokens());
  }
);

watch(
  () => props.pluginId,
  (nextPluginId) => {
    subscribePluginStyles(nextPluginId);
  }
);

watch(
  () => [
    props.pluginId,
    props.viewKey,
    grantedSet.value.has('net:fetch'),
    grantedSet.value.has('vault:read'),
  ],
  () => {
    loadFrame();
  }
);

onBeforeUnmount(() => {
  window.removeEventListener('message', handleWindowMessage);
  unsubStyle?.();
  unsubMsg?.();
  unsubHtml?.();
  if (iframeRef.value) {
    iframeRef.value.removeAttribute('srcdoc');
    iframeRef.value.src = 'about:blank';
  }
});
</script>

<template>
  <iframe
    ref="iframeRef"
    sandbox="allow-scripts"
    referrerpolicy="no-referrer"
    :class="className"
    :style="frameStyle"
    class="border-0 bg-transparent block"
    @load="handleFrameLoad"
  />
</template>
