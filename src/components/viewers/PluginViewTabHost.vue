<script setup lang="ts">
import { computed } from 'vue';
import type { OpenTab } from '../../types';
import { eventBus } from '../../lib/event-bus/eventBus';
import { useI18nStore } from '../../stores/i18n.store';
import { useOverlayStore } from '../../stores/overlay.store';
import { usePluginsStore } from '../../stores/plugins.store';
import { useTabsStore } from '../../stores/tabs.store';
import { useVaultStore } from '../../stores/vault.store';
import SandboxedPluginFrame from './SandboxedPluginFrame.vue';

const props = defineProps<{
  tab: OpenTab;
}>();

const i18n = useI18nStore();
const overlay = useOverlayStore();
const pluginsStore = usePluginsStore();
const tabs = useTabsStore();
const vault = useVaultStore();

const registration = computed(() => {
  const ref = props.tab.viewRef;
  return ref ? pluginsStore.getPluginView(ref.pluginId, ref.viewId) : undefined;
});

function handlePluginMessage(event: string, payload: unknown): void {
  if (!registration.value) return;
  eventBus.emit('plugin:view-message', {
    pluginId: registration.value.pluginId,
    viewKey: `incoming:${props.tab.path}`,
    event,
    payload,
  });
}

function handleNotify(level: string, title: string, message?: string): void {
  const lvl =
    level === 'success' || level === 'warning' || level === 'error' ? level : 'info';
  overlay.pushToast({ source: registration.value?.pluginName, level: lvl, title, message });
}
</script>

<template>
  <div class="w-full h-full overflow-hidden bg-transparent">
    <div
      v-if="!registration"
      class="m-6 p-4 rounded-[var(--vs-radius-md)] border border-red-500/40 bg-red-500/10 text-red-400 text-[12.5px]"
    >
      {{ i18n.t('viewer.pluginError', { name: 'Plugin' }) }}
    </div>

    <SandboxedPluginFrame
      v-else
      :key="props.tab.path"
      :plugin-id="registration.pluginId"
      :view-key="props.tab.path"
      kind="view"
      :descriptor="registration.view"
      @plugin-message="handlePluginMessage"
      @close="tabs.forceCloseTab(props.tab.path)"
      @set-title="(t) => tabs.setPluginViewTitle(registration!.pluginId, registration!.viewId, t)"
      @open-file="(p) => vault.openFile(p)"
      @notify="handleNotify"
    />
  </div>
</template>
