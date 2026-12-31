<script setup lang="ts">
import type { OpenTab, PluginFileViewRegistration } from '../../types';
import { eventBus } from '../../lib/event-bus/eventBus';
import { useOverlayStore } from '../../stores/overlay.store';
import { useVaultStore } from '../../stores/vault.store';
import SandboxedPluginFrame from './SandboxedPluginFrame.vue';

const props = defineProps<{
  registration: PluginFileViewRegistration;
  tab: OpenTab;
}>();

const emit = defineEmits<{
  (e: 'change', nextContent: string): void;
  (e: 'save'): Promise<void> | void;
}>();

const overlay = useOverlayStore();
const vault = useVaultStore();

function handlePluginMessage(event: string, payload: unknown): void {
  eventBus.emit('plugin:view-message', {
    pluginId: props.registration.pluginId,
    viewKey: `incoming:file:${props.tab.path}`,
    event,
    payload,
  });
}

function handleNotify(level: string, title: string, message?: string): void {
  const lvl =
    level === 'success' || level === 'warning' || level === 'error' ? level : 'info';
  overlay.pushToast({ source: props.registration.pluginName, level: lvl, title, message });
}
</script>

<template>
  <div class="w-full h-full overflow-hidden bg-transparent">
    <SandboxedPluginFrame
      :key="`${props.registration.pluginId}:${props.tab.path}`"
      :plugin-id="props.registration.pluginId"
      :view-key="`file:${props.tab.path}`"
      kind="file-view"
      :descriptor="props.registration.view"
      :data="{ path: props.tab.path, name: props.tab.name, content: props.tab.content }"
      @plugin-message="handlePluginMessage"
      @update-content="(next) => emit('change', next)"
      @save="() => emit('save')"
      @open-file="(p) => vault.openFile(p)"
      @notify="handleNotify"
    />
  </div>
</template>
