<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { PluginViewDescriptor } from '../../types';
import { eventBus } from '../../lib/event-bus/eventBus';
import { buildSandboxedViewSrcdoc } from '../../lib/plugins/sandboxView';
import { pluginStyleRegistry } from '../../lib/plugins/styleRegistry';
import { getBaseTokens } from '../../lib/theme/tokens';
import { useThemeStore } from '../../stores/theme.store';

const props = withDefaults(
  defineProps<{
    pluginId: string;
    viewKey: string;
    kind: 'view' | 'file-view' | 'settings' | 'overlay';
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
  (e: 'update-content', nextContent: string): void;
  (e: 'save'): void;
  (e: 'save-data', nextData: Record<string, unknown>): void;
  (e: 'close'): void;
  (e: 'set-title', title: string): void;
  (e: 'open-file', path: string): void;
  (e: 'notify', level: string, title: string, message?: string): void;
}>();

const theme = useThemeStore();
const iframeRef = ref<HTMLIFrameElement | null>(null);

const nonce =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

let currentPluginCss = '';
let unsubStyle: (() => void) | null = null;
let unsubMsg: (() => void) | null = null;
let unsubHtml: (() => void) | null = null;

function currentTokens(): Record<string, string> {
  return {
    ...getBaseTokens(theme.effectiveBaseMode),
    ...theme.mergedPluginTokens,
  };
}

function postToFrame(type: string, payload: unknown, eventName?: string): void {
  const win = iframeRef.value?.contentWindow;
  if (!win) return;
  win.postMessage(
    { channel: 'vs-view-rpc', nonce, type, payload, event: eventName },
    '*'
  );
}

function loadFrame(): void {
  const iframe = iframeRef.value;
  if (!iframe) return;
  iframe.srcdoc = buildSandboxedViewSrcdoc(nonce, {
    pluginId: props.pluginId,
    viewKey: props.viewKey,
    kind: props.kind,
    descriptor: props.descriptor,
    pluginCss: currentPluginCss,
    themeTokens: currentTokens(),
    data: props.data,
  });
}

function handleWindowMessage(ev: MessageEvent): void {
  const iframe = iframeRef.value;
  if (!iframe || ev.source !== iframe.contentWindow) return;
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
      if (p?.event) emit('plugin-message', p.event, p.payload);
      break;
    }
    case 'update-content':
      emit('update-content', String(msg.payload ?? ''));
      break;
    case 'save':
      emit('save');
      break;
    case 'save-data':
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
    case 'open-file':
      emit('open-file', String(msg.payload ?? ''));
      break;
    case 'notify': {
      const n = msg.payload as { level?: string; title?: string; message?: string } | undefined;
      if (n?.title) emit('notify', n.level || 'info', n.title, n.message);
      break;
    }
  }
}

onMounted(() => {
  window.addEventListener('message', handleWindowMessage);

  unsubStyle = pluginStyleRegistry.subscribe(props.pluginId, (css) => {
    currentPluginCss = css;
    postToFrame('css', `${css}\n${props.descriptor.css || ''}`);
  });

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

watch(
  () => [theme.effectiveBaseMode, theme.mergedPluginTokens],
  () => {
    postToFrame('theme', currentTokens());
  },
  { deep: true }
);

watch(
  () => [props.pluginId, props.viewKey],
  () => {
    loadFrame();
  }
);

onBeforeUnmount(() => {
  window.removeEventListener('message', handleWindowMessage);
  unsubStyle?.();
  unsubMsg?.();
  unsubHtml?.();
});
</script>

<template>
  <iframe
    ref="iframeRef"
    sandbox="allow-scripts"
    referrerpolicy="no-referrer"
    :class="className"
    class="border-0 bg-transparent block"
  />
</template>
