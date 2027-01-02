<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { Bell, CheckCheck, PanelLeft, PanelRight, Trash2, X } from 'lucide-vue-next';
import { eventBus } from '../kernel/eventBus';
import { slotRegistry } from '../kernel/slotRegistry';
import { buildClipboardContextEntries } from '../platform/contextMenuHelpers';
import { isEditableElement } from '../platform/desktopGuard';
import { useResizablePanel } from '../platform/useResizablePanel';
import SandboxedPluginFrame from '../sandbox/SandboxedPluginFrame.vue';
import { useI18nStore } from '../stores/i18n.store';
import { useOverlayStore } from '../stores/overlay.store';
import { CORE_NOTIFICATIONS_PANEL_ID, useShellStore } from '../stores/shell.store';
import { useVaultStore } from '../stores/vault.store';
import type { ContextMenuEntry, SidebarPanelSlot, SlotSide } from '../types';

const props = defineProps<{
  side: SlotSide;
}>();

const i18n = useI18nStore();
const overlay = useOverlayStore();
const shell = useShellStore();
const vault = useVaultStore();

const isNarrowScreen = ref(typeof window !== 'undefined' ? window.innerWidth < 768 : false);

function onViewportResize(): void {
  isNarrowScreen.value = window.innerWidth < 768;
}

onMounted(() => {
  window.addEventListener('resize', onViewportResize);
});

onBeforeUnmount(() => {
  window.removeEventListener('resize', onViewportResize);
});

const isOpen = computed(() =>
  props.side === 'left' ? shell.sidebarOpen : shell.rightSidebarOpen
);

const panelWidth = computed(() =>
  props.side === 'left' ? shell.sidebarWidth : shell.rightSidebarWidth
);

const activePanelId = computed(() =>
  props.side === 'left' ? shell.resolvedLeftPanelId : shell.resolvedRightPanelId
);

const isNotificationsPanel = computed(
  () => props.side === 'right' && activePanelId.value === CORE_NOTIFICATIONS_PANEL_ID
);

const activePanel = computed<SidebarPanelSlot | null>(() => {
  if (!activePanelId.value || isNotificationsPanel.value) return null;
  return (
    slotRegistry
      .getSidebarPanels(props.side)
      .find((p) => p.id === activePanelId.value) ?? null
  );
});

const panelTitle = computed(() => {
  if (isNotificationsPanel.value) return i18n.t('overlay.notiTitle');
  if (!activePanel.value) return '';
  return typeof activePanel.value.title === 'function'
    ? activePanel.value.title()
    : activePanel.value.title;
});

const { isResizing, startResize } = useResizablePanel({
  side: props.side,
  getWidth: () => panelWidth.value,
  onResize: (nextWidth) => {
    if (props.side === 'left') shell.setSidebarWidth(nextWidth);
    else shell.setRightSidebarWidth(nextWidth);
  },
});

function closeDock(): void {
  if (props.side === 'left') shell.sidebarOpen = false;
  else shell.rightSidebarOpen = false;
}

function handleSidebarContextMenu(event: MouseEvent): void {
  if (event.defaultPrevented) return;
  if (isEditableElement(event.target)) return;
  event.preventDefault();
  event.stopPropagation();

  const entries: ContextMenuEntry[] = buildClipboardContextEntries(event.target, i18n.t);

  if (isNotificationsPanel.value) {
    if (entries.length > 0) entries.push({ type: 'separator', id: 'noti-sep-clip' });
    entries.push(
      {
        type: 'item',
        id: 'noti-mark-all-read',
        label: i18n.t('overlay.markAllRead'),
        icon: CheckCheck,
        disabled: overlay.unreadCount === 0,
        onSelect: () => overlay.markAllNotificationsRead(),
      },
      {
        type: 'item',
        id: 'noti-clear-all',
        label: i18n.t('overlay.clearAll'),
        icon: Trash2,
        danger: true,
        disabled: overlay.notifications.length === 0,
        onSelect: () => overlay.clearNotifications(),
      }
    );
  }

  if (entries.length > 0) entries.push({ type: 'separator', id: 'sidebar-sep-close' });
  entries.push({
    type: 'item',
    id: `sidebar-hide-${props.side}`,
    label:
      props.side === 'left'
        ? i18n.t('ctx.hideLeftSidebar')
        : i18n.t('ctx.hideRightSidebar'),
    shortcut: props.side === 'left' ? 'Ctrl+B' : 'Ctrl+Shift+B',
    icon: props.side === 'left' ? PanelLeft : PanelRight,
    onSelect: () => closeDock(),
  });

  overlay.openContextMenu(event.clientX, event.clientY, entries);
}

function handleSandboxMessage(panel: SidebarPanelSlot, event: string, payload: unknown): void {
  const localId = panel.id.startsWith(`${panel.pluginId}:`)
    ? panel.id.slice(panel.pluginId.length + 1)
    : panel.id;
  eventBus.emit('plugin:view-message', {
    pluginId: panel.pluginId,
    viewKey: `incoming:sidebar:${panel.pluginId}:${localId}`,
    event,
    payload,
  });
}

function handleSandboxNotify(panel: SidebarPanelSlot, level: string, title: string, message?: string): void {
  const lvl =
    level === 'success' || level === 'warning' || level === 'error' ? level : 'info';
  overlay.pushToast({ source: panel.pluginId, level: lvl, title, message });
}

function handleResizeKeydown(event: KeyboardEvent): void {
  const step = event.shiftKey ? 32 : 16;
  const delta =
    event.key === 'ArrowRight'
      ? props.side === 'left'
        ? step
        : -step
      : event.key === 'ArrowLeft'
        ? props.side === 'left'
          ? -step
          : step
        : 0;
  if (delta === 0) return;
  event.preventDefault();
  if (props.side === 'left') shell.setSidebarWidth(panelWidth.value + delta);
  else shell.setRightSidebarWidth(panelWidth.value + delta);
}

function formatNotiTime(timestamp: number): string {
  const diffMin = Math.floor((Date.now() - timestamp) / 60000);
  if (diffMin < 1) return i18n.t('time.justNow');
  if (diffMin < 60) return i18n.t('time.minutesAgo', { n: diffMin });
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return i18n.t('time.hoursAgo', { n: diffHr });
  return i18n.t('time.daysAgo', { n: Math.floor(diffHr / 24) });
}
</script>

<template>
  <!-- Mobile Backdrop when open as Drawer (< 768px) -->
  <div
    v-if="isOpen && isNarrowScreen && (activePanel || isNotificationsPanel)"
    class="fixed inset-0 z-30 bg-[var(--vs-backdrop)]"
    @click="closeDock"
  />

  <aside
    v-if="isOpen && (activePanel || isNotificationsPanel)"
    :data-testid="props.side === 'left' ? 'left-dock-sidebar' : 'right-dock-sidebar'"
    :aria-label="panelTitle || (props.side === 'left' ? i18n.t('ribbon.navAria') : i18n.t('rightRibbon.navAria'))"
    class="vs-glass-sidebar h-full shrink-0 flex flex-col bg-[var(--vs-bg-sidebar)] overflow-hidden"
    @contextmenu="handleSidebarContextMenu"
    :class="[
      isNarrowScreen
        ? props.side === 'left'
          ? 'fixed top-[36px] bottom-[26px] left-[44px] z-40 shadow-2xl border-r border-[var(--vs-border-strong)]'
          : 'fixed top-[36px] bottom-[26px] right-[44px] z-40 shadow-2xl border-l border-[var(--vs-border-strong)]'
        : props.side === 'left'
          ? 'relative border-r border-[var(--vs-border)]'
          : 'relative border-l border-[var(--vs-border)]',
    ]"
    :style="{ width: isNarrowScreen ? 'min(300px, calc(100vw - 64px))' : `${panelWidth}px` }"
  >
    <!-- Panel Header (shown for right panels, sandboxed panels, and notifications) -->
    <div
      v-if="props.side === 'right' || activePanel?.sandboxView"
      class="h-[36px] shrink-0 px-3 flex items-center justify-between border-b border-[var(--vs-border)] select-none"
    >
      <span class="min-w-0 text-[11.5px] font-semibold uppercase tracking-wider text-[var(--vs-text-muted)] truncate">
        {{ panelTitle }}
      </span>
      <div class="flex items-center gap-1 shrink-0">
        <template v-if="isNotificationsPanel">
          <button
            type="button"
            :disabled="overlay.unreadCount === 0"
            :title="i18n.t('overlay.markAllRead')"
            :aria-label="i18n.t('overlay.markAllRead')"
            class="w-6 h-6 rounded flex items-center justify-center text-[var(--vs-text-muted)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
            @click="overlay.markAllNotificationsRead()"
          >
            <CheckCheck :size="13" />
          </button>
          <button
            type="button"
            :disabled="overlay.notifications.length === 0"
            :title="i18n.t('overlay.clearAll')"
            :aria-label="i18n.t('overlay.clearAll')"
            class="w-6 h-6 rounded flex items-center justify-center text-[var(--vs-text-muted)] hover:bg-[var(--vs-danger-subtle)] hover:text-[var(--vs-danger)] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
            @click="overlay.clearNotifications()"
          >
            <Trash2 :size="13" />
          </button>
        </template>
        <button
          type="button"
          :title="i18n.t('common.close')"
          :aria-label="i18n.t('common.close')"
          class="w-6 h-6 rounded flex items-center justify-center text-[var(--vs-text-muted)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer"
          @click="closeDock"
        >
          <X :size="13" />
        </button>
      </div>
    </div>

    <!-- Panel Body -->
    <div class="flex-1 min-h-0 overflow-hidden flex flex-col">
      <!-- Core Notification Center Inbox -->
      <div v-if="isNotificationsPanel" class="flex-1 overflow-y-auto p-2.5 space-y-2">
        <div
          v-if="overlay.notifications.length === 0"
          class="h-full flex flex-col items-center justify-center text-center p-6 text-[var(--vs-text-muted)]"
        >
          <Bell :size="20" class="opacity-45 mb-2" />
          <p class="text-[12px]">{{ i18n.t('overlay.notiEmpty') }}</p>
        </div>

        <div
          v-for="noti in overlay.notifications"
          :key="noti.id"
          class="min-w-0 p-2.5 rounded-[var(--vs-radius-sm)] border bg-[var(--vs-bg-surface)] space-y-1 transition-colors"
          :class="
            noti.read
              ? 'border-[var(--vs-border)]'
              : 'border-[var(--vs-border-strong)] border-l-2 border-l-[var(--vs-accent)]'
          "
        >
          <div class="flex items-center justify-between gap-2 text-[11px] text-[var(--vs-text-muted)]">
            <span class="font-medium truncate">{{ noti.source }}</span>
            <span class="shrink-0 tabular-nums">{{ formatNotiTime(noti.timestamp) }}</span>
          </div>
          <div class="text-[12.5px] font-medium text-[var(--vs-text-primary)] break-words">
            {{ noti.title }}
          </div>
          <div v-if="noti.body" class="text-[11.5px] text-[var(--vs-text-secondary)] break-words">
            {{ noti.body }}
          </div>
        </div>
      </div>

      <!-- Built-in Vue Sidebar Panel Component (Slot 3) -->
      <component
        :is="activePanel.component"
        v-else-if="activePanel?.component"
        :key="activePanel.id"
      />

      <!-- External Sandboxed Sidebar Panel (Slot 3) -->
      <SandboxedPluginFrame
        v-else-if="activePanel?.sandboxView"
        :key="activePanel.id"
        :plugin-id="activePanel.pluginId"
        :view-key="`sidebar:${activePanel.pluginId}:${activePanel.id.slice(activePanel.pluginId.length + 1)}`"
        kind="sidebar"
        :descriptor="activePanel.sandboxView"
        class-name="w-full h-full"
        @plugin-message="(ev, payload) => handleSandboxMessage(activePanel!, ev, payload)"
        @open-file="(path) => vault.openFile(path)"
        @notify="(lvl, title, msg) => handleSandboxNotify(activePanel!, lvl, title, msg)"
      />
    </div>

    <!-- Desktop Drag & Keyboard Resize Handle -->
    <div
      v-if="!isNarrowScreen"
      role="separator"
      aria-orientation="vertical"
      :aria-label="props.side === 'left' ? i18n.t('dock.resizeLeft') : i18n.t('dock.resizeRight')"
      :aria-valuenow="panelWidth"
      :aria-valuemin="props.side === 'left' ? 196 : 210"
      :aria-valuemax="420"
      tabindex="0"
      class="absolute top-0 bottom-0 w-[4px] cursor-col-resize transition-colors z-10 focus-visible:bg-[var(--vs-accent)]"
      :class="[
        props.side === 'left' ? 'right-0' : 'left-0',
        isResizing ? 'bg-[var(--vs-accent)]' : 'hover:bg-[var(--vs-accent)]/60',
      ]"
      @mousedown="startResize"
      @keydown="handleResizeKeydown"
    />
  </aside>
</template>
