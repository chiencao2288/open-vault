<script setup lang="ts">
import { computed } from 'vue';
import {
  BookOpen,
  Columns2,
  Command,
  Copy,
  FilePlus,
  FileText,
  FolderPlus,
  Link2,
  PenLine,
  Save,
  X,
} from 'lucide-vue-next';
import { eventBus } from '../kernel/eventBus';
import { slotRegistry } from '../kernel/slotRegistry';
import { buildClipboardContextEntries } from '../platform/contextMenuHelpers';
import SandboxedPluginFrame from '../sandbox/SandboxedPluginFrame.vue';
import { useI18nStore } from '../stores/i18n.store';
import { useOverlayStore } from '../stores/overlay.store';
import { useShellStore } from '../stores/shell.store';
import { useTabsStore } from '../stores/tabs.store';
import { useVaultStore } from '../stores/vault.store';
import type { ActionBarSlot, ContextMenuEntry, FileViewerSlot, VirtualTabSlot } from '../types';
import BinaryFallbackView from './BinaryFallbackView.vue';

const i18n = useI18nStore();
const overlay = useOverlayStore();
const shell = useShellStore();
const tabs = useTabsStore();
const vault = useVaultStore();

const activeTab = computed(() => tabs.activeTab);

// Slot 1: File Viewer resolution (External priority >= 100 overrides Built-in priority 0..50)
const activeFileViewer = computed<FileViewerSlot | null>(() => {
  const tab = activeTab.value;
  if (!tab || tab.kind === 'virtual') return null;
  return slotRegistry.resolveFileViewer(tab);
});

// Slot 2: Virtual Tab resolution
const activeVirtualTab = computed<VirtualTabSlot | null>(() => {
  const tab = activeTab.value;
  if (!tab || tab.kind !== 'virtual' || !tab.viewRef) return null;
  return slotRegistry.getVirtualTab(tab.viewRef.pluginId, tab.viewRef.viewId) ?? null;
});

// Slot 5: 3-Zone ActionBar resolution (Left | Center | Right)
const visibleActionItems = computed<ActionBarSlot[]>(() =>
  slotRegistry.getActionBarItemsForTab(activeTab.value)
);

const leftActions = computed(() => visibleActionItems.value.filter((i) => i.align === 'left'));
const centerActions = computed(() => visibleActionItems.value.filter((i) => i.align === 'center'));
const rightActions = computed(() => visibleActionItems.value.filter((i) => i.align === 'right'));

const showActionBar = computed(
  () =>
    leftActions.value.length > 0 ||
    centerActions.value.length > 0 ||
    rightActions.value.length > 0
);

function handleSandboxFileMessage(viewer: FileViewerSlot, event: string, payload: unknown): void {
  if (!activeTab.value) return;
  eventBus.emit('plugin:view-message', {
    pluginId: viewer.pluginId,
    viewKey: `incoming:file:${activeTab.value.path}`,
    event,
    payload,
  });
}

function handleSandboxVirtualMessage(reg: VirtualTabSlot, event: string, payload: unknown): void {
  eventBus.emit('plugin:view-message', {
    pluginId: reg.pluginId,
    viewKey: `incoming:vs-view://${reg.pluginId}/${reg.viewId}`,
    event,
    payload,
  });
}

function handleSandboxNotify(source: string, level: string, title: string, message?: string): void {
  const lvl =
    level === 'success' || level === 'warning' || level === 'error' ? level : 'info';
  overlay.pushToast({ source, level: lvl, title, message });
}

function handleCanvasContextMenu(event: MouseEvent): void {
  if (event.defaultPrevented) return;
  // Let inline toolbar <input> controls (e.g. Browser URL bar, PDF search box) use pure clipboard menu
  if (event.target instanceof HTMLInputElement) return;
  event.preventDefault();
  event.stopPropagation();

  const tab = activeTab.value;

  // Empty workspace (no open tab): quick workspace creation & command actions
  if (!tab) {
    const entries: ContextMenuEntry[] = [
      {
        type: 'item',
        id: 'canvas-empty-new-note',
        label: i18n.t('explorer.newNote'),
        icon: FilePlus,
        onSelect: () => vault.createNewNote(''),
      },
      {
        type: 'item',
        id: 'canvas-empty-new-folder',
        label: i18n.t('explorer.newFolder'),
        icon: FolderPlus,
        onSelect: () => vault.createNewFolder(''),
      },
      { type: 'separator', id: 'canvas-empty-sep' },
      {
        type: 'item',
        id: 'canvas-empty-cmd',
        label: i18n.t('ctx.commandPalette'),
        shortcut: 'Ctrl+K',
        icon: Command,
        onSelect: () => {
          shell.commandPaletteOpen = true;
        },
      },
    ];
    overlay.openContextMenu(event.clientX, event.clientY, entries);
    return;
  }

  // Active Document / Viewer context menu (strictly document-focused — zero sidebar clutter)
  const entries: ContextMenuEntry[] = buildClipboardContextEntries(event.target, i18n.t);

  // If right-clicking an anchor link inside rendered content, offer Copy Link
  const anchorEl =
    event.target instanceof Element
      ? (event.target.closest('a[href]') as HTMLAnchorElement | null)
      : null;
  const linkHref = anchorEl?.getAttribute('href')?.trim() || '';
  if (linkHref && !linkHref.startsWith('#')) {
    entries.push({
      type: 'item',
      id: 'canvas-copy-link',
      label: i18n.t('ctx.copyLink'),
      icon: Link2,
      onSelect: async () => {
        await navigator.clipboard?.writeText(linkHref).catch(() => {});
        overlay.pushToast({
          level: 'info',
          title: i18n.t('ctx.linkCopied'),
          message: linkHref,
          durationMs: 1800,
          recordInCenter: false,
        });
      },
    });
  }

  // Markdown view-mode quick switches
  if (tab.kind === 'markdown') {
    if (entries.length > 0) entries.push({ type: 'separator', id: 'canvas-sep-md' });
    if (tab.mdMode !== 'write') {
      entries.push({
        type: 'item',
        id: 'canvas-md-write',
        label: i18n.t('ctx.switchToWrite'),
        icon: PenLine,
        onSelect: () => tabs.setMarkdownMode(tab.path, 'write'),
      });
    }
    if (tab.mdMode !== 'split') {
      entries.push({
        type: 'item',
        id: 'canvas-md-split',
        label: i18n.t('ctx.switchToSplit'),
        icon: Columns2,
        onSelect: () => tabs.setMarkdownMode(tab.path, 'split'),
      });
    }
    if (tab.mdMode !== 'read') {
      entries.push({
        type: 'item',
        id: 'canvas-md-read',
        label: i18n.t('ctx.switchToRead'),
        icon: BookOpen,
        onSelect: () => tabs.setMarkdownMode(tab.path, 'read'),
      });
    }
  }

  // Document-level actions (Save, Copy Path, Close Tab)
  if (entries.length > 0) entries.push({ type: 'separator', id: 'canvas-sep-doc' });

  if (tab.kind === 'markdown' || tab.kind === 'text' || tab.kind === 'svg') {
    entries.push({
      type: 'item',
      id: 'canvas-save',
      label: i18n.t('ctx.saveFile'),
      shortcut: 'Ctrl+S',
      icon: Save,
      disabled: !tab.isDirty,
      onSelect: () => vault.saveFile(tab.path),
    });
  }

  if (tab.kind !== 'virtual') {
    entries.push({
      type: 'item',
      id: 'canvas-copy-path',
      label: i18n.t('ctx.copyPath'),
      icon: Copy,
      onSelect: async () => {
        await navigator.clipboard?.writeText(tab.path).catch(() => {});
        overlay.pushToast({
          level: 'info',
          title: i18n.t('ctx.pathCopied'),
          message: tab.path,
          durationMs: 1800,
          recordInCenter: false,
        });
      },
    });
  }

  entries.push({
    type: 'item',
    id: 'canvas-close-tab',
    label: i18n.t('canvas.closeTab'),
    shortcut: 'Ctrl+W',
    icon: X,
    onSelect: () => vault.closeTab(tab.path),
  });

  overlay.openContextMenu(event.clientX, event.clientY, entries);
}

/**
 * Resolves the single active viewer component, cache key, and props for `<KeepAlive>`
 * in strict slot precedence:
 * VirtualTab (Built-in / External) -> External FileViewer (>= 100) -> Built-in FileViewer (0..50) -> BinaryFallbackView.
 */
const activeViewerRender = computed(() => {
  const tab = activeTab.value;
  if (!tab) return null;

  // Slot 2: Virtual Tab
  if (tab.kind === 'virtual' && activeVirtualTab.value) {
    const vtab = activeVirtualTab.value;
    if (vtab.component) {
      return {
        component: vtab.component,
        key: `vtab:${tab.path}`,
        props: { tab },
      };
    }
    if (vtab.sandboxView) {
      return {
        component: SandboxedPluginFrame,
        key: `svtab:${tab.path}`,
        props: {
          pluginId: vtab.pluginId,
          viewKey: tab.path,
          kind: 'view' as const,
          descriptor: vtab.sandboxView,
          className: 'w-full h-full',
          onPluginMessage: (ev: string, payload: unknown) =>
            handleSandboxVirtualMessage(vtab, ev, payload),
          onClose: () => tabs.closeVirtualTab(vtab.pluginId, vtab.viewId),
          onSetTitle: (title: string) => tabs.setVirtualTabTitle(vtab.pluginId, vtab.viewId, title),
          onOpenFile: (path: string) => vault.openFile(path),
          onNotify: (lvl: string, title: string, msg?: string) =>
            handleSandboxNotify(vtab.pluginName, lvl, title, msg),
        },
      };
    }
  }

  // Slot 1: External Sandboxed File Viewer (priority >= 100)
  if (activeFileViewer.value?.sandboxView) {
    const viewer = activeFileViewer.value;
    return {
      component: SandboxedPluginFrame,
      key: `sfv:${viewer.id}:${tab.path}`,
      props: {
        pluginId: viewer.pluginId,
        viewKey: `file:${tab.path}`,
        kind: 'file-view' as const,
        descriptor: viewer.sandboxView,
        data: {
          path: tab.path,
          name: tab.name,
          content: tab.content,
          size: tab.size,
          lastModified: tab.lastModified,
        },
        className: 'w-full h-full',
        onPluginMessage: (ev: string, payload: unknown) =>
          handleSandboxFileMessage(viewer, ev, payload),
        onUpdateContent: (next: string) => vault.updateFileContent(tab.path, next),
        onSave: () => vault.saveFile(tab.path),
        onOpenFile: (path: string) => vault.openFile(path),
        onNotify: (lvl: string, title: string, msg?: string) =>
          handleSandboxNotify(viewer.pluginName, lvl, title, msg),
      },
    };
  }

  // Slot 1: Built-in Vue File Viewer (priority 0..50)
  if (activeFileViewer.value?.component) {
    const viewer = activeFileViewer.value;
    return {
      component: viewer.component,
      key: `bfv:${viewer.id}:${tab.path}`,
      props: {
        tab,
        onChange: (next: string) => vault.updateFileContent(tab.path, next),
        onSave: () => vault.saveFile(tab.path),
      },
    };
  }

  // Pure Fallback when no plugin claims the active file
  return {
    component: BinaryFallbackView,
    key: `fallback:${tab.path}`,
    props: { tab },
  };
});
</script>

<template>
  <main
    class="vs-glass-surface flex-1 min-w-0 h-full flex flex-col bg-[var(--vs-bg-app)] overflow-hidden"
    @contextmenu="handleCanvasContextMenu"
  >
    <!-- Slot 5: Pure 3-Zone Action Bar (Left | Center | Right) -->
    <div
      v-if="showActionBar"
      data-testid="workspace-action-bar"
      class="h-[32px] w-full shrink-0 px-2.5 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 bg-[var(--vs-bg-sidebar)] border-b border-[var(--vs-border)] select-none"
    >
      <!-- Left Zone -->
      <div data-slot="left" class="flex items-center justify-start gap-1 min-w-0 overflow-hidden">
        <template v-for="item in leftActions" :key="item.id">
          <component :is="item.component" v-if="item.component" :tab="activeTab" />
          <button
            v-else
            type="button"
            :disabled="item.disabled"
            :aria-label="item.title || item.label"
            :aria-pressed="item.active !== undefined ? Boolean(item.active) : undefined"
            :title="item.title || item.label"
            class="inline-flex items-center gap-1 h-[22px] px-2 rounded-[var(--vs-radius-sm)] text-[11.5px] font-medium transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed shrink-0"
            :class="
              item.active
                ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
                : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
            "
            @click="item.onClick && item.onClick()"
          >
            <span v-if="item.iconText" class="text-[11px] opacity-85">{{ item.iconText }}</span>
            <span class="truncate max-w-[140px]">{{ item.label }}</span>
          </button>
        </template>
      </div>

      <!-- Center Zone -->
      <div data-slot="center" class="flex items-center justify-center gap-1 min-w-0">
        <template v-for="item in centerActions" :key="item.id">
          <component :is="item.component" v-if="item.component" :tab="activeTab" />
          <button
            v-else
            type="button"
            :disabled="item.disabled"
            :aria-label="item.title || item.label"
            :aria-pressed="item.active !== undefined ? Boolean(item.active) : undefined"
            :title="item.title || item.label"
            class="inline-flex items-center gap-1 h-[22px] px-2 rounded-[var(--vs-radius-sm)] text-[11.5px] font-medium transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed shrink-0"
            :class="
              item.active
                ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
                : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
            "
            @click="item.onClick && item.onClick()"
          >
            <span v-if="item.iconText" class="text-[11px] opacity-85">{{ item.iconText }}</span>
            <span class="truncate max-w-[140px]">{{ item.label }}</span>
          </button>
        </template>
      </div>

      <!-- Right Zone -->
      <div data-slot="right" class="flex items-center justify-end gap-1.5 min-w-0 overflow-hidden">
        <template v-for="item in rightActions" :key="item.id">
          <component :is="item.component" v-if="item.component" :tab="activeTab" />
          <button
            v-else
            type="button"
            :disabled="item.disabled"
            :aria-label="item.title || item.label"
            :aria-pressed="item.active !== undefined ? Boolean(item.active) : undefined"
            :title="item.title || item.label"
            class="inline-flex items-center gap-1 h-[22px] px-2 rounded-[var(--vs-radius-sm)] text-[11.5px] font-medium transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed shrink-0"
            :class="
              item.active
                ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
                : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
            "
            @click="item.onClick && item.onClick()"
          >
            <span v-if="item.iconText" class="text-[11px] opacity-85">{{ item.iconText }}</span>
            <span class="truncate max-w-[140px]">{{ item.label }}</span>
          </button>
        </template>
      </div>
    </div>

    <!-- Empty Workspace State -->
    <div
      v-if="!activeTab"
      class="flex-1 flex flex-col items-center justify-center p-8 text-center"
    >
      <div
        class="w-12 h-12 rounded-[var(--vs-radius-md)] flex items-center justify-center bg-[var(--vs-bg-surface)] border border-[var(--vs-border)] text-[var(--vs-text-muted)] mb-4"
      >
        <FileText :size="22" />
      </div>
      <h2 class="text-[16px] font-semibold text-[var(--vs-text-primary)]">
        {{ i18n.t('canvas.emptyTitle') }}
      </h2>
      <p class="text-[13px] text-[var(--vs-text-secondary)] mt-1.5 max-w-[340px] leading-relaxed">
        {{ i18n.t('canvas.emptyDesc') }}
      </p>
      <div class="flex flex-wrap items-center justify-center gap-2.5 mt-5">
        <button
          type="button"
          class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[var(--vs-radius-sm)] text-[12.5px] font-medium bg-[var(--vs-accent)] text-[var(--vs-accent-fg)] hover:bg-[var(--vs-accent-hover)] transition-colors cursor-pointer"
          @click="vault.createNewNote('')"
        >
          <FilePlus :size="14" />
          <span>{{ i18n.t('canvas.newNoteBtn') }}</span>
        </button>
        <button
          type="button"
          class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[var(--vs-radius-sm)] text-[12.5px] font-medium border border-[var(--vs-border-strong)] bg-[var(--vs-bg-surface)] text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer"
          @click="shell.commandPaletteOpen = true"
        >
          <Command :size="14" />
          <span>{{ i18n.t('canvas.commandBtn') }}</span>
        </button>
      </div>
    </div>

    <!-- Active Tab Viewer Area (100% Slot-Resolved, Zero Hardcoded Viewers) -->
    <div v-else-if="activeViewerRender" class="flex-1 min-h-0 overflow-hidden">
      <KeepAlive :max="3">
        <component
          :is="activeViewerRender.component"
          :key="activeViewerRender.key"
          v-bind="activeViewerRender.props"
        />
      </KeepAlive>
    </div>
  </main>
</template>
