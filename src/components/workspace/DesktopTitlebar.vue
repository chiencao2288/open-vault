<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { Copy, Layers, Minus, Settings, Square, X } from 'lucide-vue-next';
import type { ContextMenuEntry, OpenTab } from '../../types';
import {
  closeTauriWindow,
  isTauriWindowMaximized,
  minimizeTauriWindow,
  startDraggingTauriWindow,
  toggleMaximizeTauriWindow,
} from '../../lib/vault/tauriWindow';
import { useI18nStore } from '../../stores/i18n.store';
import { useOverlayStore } from '../../stores/overlay.store';
import { useTabsStore } from '../../stores/tabs.store';
import { useVaultStore } from '../../stores/vault.store';

const props = withDefaults(
  defineProps<{
    mode?: 'main' | 'settings' | 'launcher';
    showWindowControls?: boolean;
  }>(),
  {
    mode: 'main',
    showWindowControls: true,
  }
);

const i18n = useI18nStore();
const overlay = useOverlayStore();
const tabs = useTabsStore();
const vault = useVaultStore();

const isMaximized = ref(false);
const tabListRef = ref<HTMLElement | null>(null);

const canMaximize = computed(
  () => props.mode === 'settings' || (props.mode === 'main' && Boolean(vault.session))
);
const showWorkspaceTabs = computed(
  () => props.mode === 'main' && Boolean(vault.session)
);

async function syncMaximizedState(): Promise<void> {
  try {
    isMaximized.value = await isTauriWindowMaximized();
  } catch {
    // Ignore outside Tauri runtime
  }
}

async function handleMinimize(): Promise<void> {
  await minimizeTauriWindow();
}

async function handleToggleMaximize(): Promise<void> {
  try {
    isMaximized.value = await toggleMaximizeTauriWindow();
  } catch {
    isMaximized.value = !isMaximized.value;
  }
}

async function handleClose(): Promise<void> {
  await closeTauriWindow();
}

function handleDragMouseDown(event: MouseEvent): void {
  if (event.button !== 0) return;
  if (event.detail === 2) {
    if (canMaximize.value) {
      void handleToggleMaximize();
    }
    return;
  }
  void startDraggingTauriWindow();
}

function handleTabsWheel(event: WheelEvent): void {
  const el = tabListRef.value;
  if (!el) return;
  if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
    el.scrollLeft += event.deltaY;
  }
}

function handleTabContextMenu(event: MouseEvent, tab: OpenTab): void {
  event.preventDefault();
  event.stopPropagation();
  const entries: ContextMenuEntry[] = [
    {
      type: 'item',
      id: 'tab-close',
      label: i18n.t('canvas.closeTab'),
      onSelect: () => vault.closeTab(tab.path),
    },
    {
      type: 'item',
      id: 'tab-close-others',
      label: i18n.t('ctx.closeOtherTabs'),
      disabled: tabs.openTabs.length <= 1,
      onSelect: async () => {
        const others = tabs.openTabs.filter((t) => t.path !== tab.path).map((t) => t.path);
        for (const p of others) {
          await vault.closeTab(p);
        }
      },
    },
  ];
  overlay.openContextMenu(event.clientX, event.clientY, entries);
}

onMounted(() => {
  void syncMaximizedState();
  window.addEventListener('resize', syncMaximizedState);
});

onBeforeUnmount(() => {
  window.removeEventListener('resize', syncMaximizedState);
});
</script>

<template>
  <header
    data-testid="desktop-titlebar"
    class="h-[36px] w-full shrink-0 flex items-center justify-between bg-[var(--vs-bg-ribbon)] border-b border-[var(--vs-border)] select-none"
  >
    <!-- Compact Workspace Mode: Fixed Vault Brand + Open Note Tabs + Draggable Spacer -->
    <template v-if="showWorkspaceTabs">
      <!-- Fixed-width Vault Title (independent of sidebar resize/collapse) -->
      <div
        data-tauri-drag-region
        :title="`VaultShell — ${vault.session?.name || ''}`"
        class="h-full shrink-0 flex items-center gap-2 px-3 max-w-[220px] border-r border-[var(--vs-border)] cursor-default"
        @mousedown="handleDragMouseDown"
      >
        <Layers :size="14" class="text-[var(--vs-accent)] shrink-0 pointer-events-none" />
        <span class="text-[12px] font-semibold tracking-tight text-[var(--vs-text-primary)] truncate pointer-events-none">
          {{ vault.session?.name || 'VaultShell' }}
        </span>
      </div>

      <!-- Compact Scrollable Open Note Tabs (flush with NoteCanvas left edge) -->
      <div
        v-if="tabs.openTabs.length > 0"
        ref="tabListRef"
        role="tablist"
        class="min-w-0 max-w-full flex items-center gap-0.5 px-2 h-full overflow-x-auto no-scrollbar"
        @wheel.prevent="handleTabsWheel"
      >
        <div
          v-for="tab in tabs.openTabs"
          :key="tab.path"
          role="tab"
          :aria-selected="tab.path === tabs.activeTab?.path"
          :title="tab.path"
          class="group flex items-center gap-1.5 h-[26px] pl-2.5 pr-1.5 rounded-[var(--vs-radius-sm)] text-[12px] max-w-[176px] shrink-0 transition-colors cursor-pointer"
          :class="
            tab.path === tabs.activeTab?.path
              ? 'bg-[var(--vs-bg-app)] text-[var(--vs-text-primary)] font-medium border border-[var(--vs-border)]'
              : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
          "
          @mousedown.stop
          @click="tabs.setActiveTab(tab.path)"
          @auxclick.middle.prevent="vault.closeTab(tab.path)"
          @contextmenu="handleTabContextMenu($event, tab)"
        >
          <span class="truncate">{{ tab.name }}</span>
          <span
            v-if="tab.isDirty"
            :title="i18n.t('canvas.unsaved')"
            class="w-1.5 h-1.5 rounded-full bg-[var(--vs-accent)] shrink-0"
          />
          <button
            type="button"
            :aria-label="`${i18n.t('canvas.closeTab')} ${tab.name}`"
            class="w-4 h-4 rounded flex items-center justify-center text-[var(--vs-text-muted)] hover:bg-[var(--vs-bg-active)] hover:text-[var(--vs-text-primary)] opacity-60 group-hover:opacity-100 cursor-pointer shrink-0"
            @mousedown.stop
            @click.stop="vault.closeTab(tab.path)"
          >
            <X :size="11" />
          </button>
        </div>
      </div>

      <!-- Always-available Draggable Titlebar Spacer -->
      <div
        data-tauri-drag-region
        class="flex-1 min-w-[28px] h-full cursor-default"
        @mousedown="handleDragMouseDown"
      />
    </template>

    <!-- Launcher & Settings Window Title Region -->
    <div
      v-else
      data-tauri-drag-region
      class="flex-1 min-w-0 h-full flex items-center gap-2 px-3 cursor-default"
      @mousedown="handleDragMouseDown"
    >
      <Settings
        v-if="props.mode === 'settings'"
        :size="14"
        class="text-[var(--vs-accent)] shrink-0 pointer-events-none"
      />
      <Layers
        v-else
        :size="14"
        class="text-[var(--vs-accent)] shrink-0 pointer-events-none"
      />
      <span class="text-[12px] font-semibold tracking-tight text-[var(--vs-text-primary)] pointer-events-none">
        VaultShell
      </span>
      <span
        v-if="props.mode === 'settings'"
        class="text-[12px] text-[var(--vs-text-muted)] truncate pointer-events-none"
      >
        — {{ i18n.t('settings.title') }}<template v-if="vault.session"> ({{ vault.session.name }})</template>
      </span>
    </div>

    <!-- Native Window Action Controls (Minimize / Maximize-Restore / Close) -->
    <div v-if="props.showWindowControls" class="flex items-center h-full shrink-0">
      <button
        type="button"
        :aria-label="i18n.t('window.minimize')"
        :title="i18n.t('window.minimize')"
        class="w-[38px] h-full flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer"
        @click="handleMinimize"
      >
        <Minus :size="14" />
      </button>

      <button
        v-if="canMaximize"
        type="button"
        :aria-label="isMaximized ? i18n.t('window.restore') : i18n.t('window.maximize')"
        :title="isMaximized ? i18n.t('window.restore') : i18n.t('window.maximize')"
        class="w-[38px] h-full flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer"
        @click="handleToggleMaximize"
      >
        <Copy v-if="isMaximized" :size="12" />
        <Square v-else :size="12" />
      </button>

      <button
        type="button"
        :aria-label="i18n.t('window.close')"
        :title="i18n.t('window.close')"
        class="w-[38px] h-full flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-red-600 hover:text-white transition-colors cursor-pointer"
        @click="handleClose"
      >
        <X :size="14" />
      </button>
    </div>
  </header>
</template>
