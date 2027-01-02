<script setup lang="ts">
import { computed, nextTick, provide, ref, watch } from 'vue';
import {
  ChevronsDownUp,
  Eye,
  EyeOff,
  FilePlus,
  FolderPlus,
  RefreshCw,
  Search,
  SquarePen,
  X,
} from 'lucide-vue-next';
import {
  getParentPath,
  useI18nStore,
  useOverlayStore,
  useShellStore,
  useTabsStore,
  useVaultStore,
  type ContextMenuEntry,
  type VaultNode,
} from '../../core';
import FileTreeNode from './FileTreeNode.vue';

const DRAG_MIME = 'application/x-openvault-path';

const i18n = useI18nStore();
const overlay = useOverlayStore();
const shell = useShellStore();
const tabs = useTabsStore();
const vault = useVaultStore();

const searchOpen = ref(false);
const filterQuery = ref('');
const searchInputRef = ref<HTMLInputElement | null>(null);
const draggedPath = ref<string | null>(null);
const isRootDragOver = ref(false);

provide('explorer-dragged-path', draggedPath);

// Auto-expand ancestor folders whenever the active workspace tab changes
watch(
  () => tabs.activeTabPath,
  (path) => {
    if (!path || path.startsWith('vs-view://')) return;
    const parent = getParentPath(path);
    if (parent) {
      shell.expandDir(parent);
    }
  },
  { immediate: true }
);

async function toggleSearch(): Promise<void> {
  if (searchOpen.value) {
    filterQuery.value = '';
    searchOpen.value = false;
    return;
  }
  searchOpen.value = true;
  await nextTick();
  searchInputRef.value?.focus();
}

function closeSearch(): void {
  filterQuery.value = '';
  searchOpen.value = false;
}

function filterTreeNodes(nodes: VaultNode[], query: string): VaultNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return nodes;
  const matched: VaultNode[] = [];
  for (const node of nodes) {
    if (node.kind === 'directory') {
      const children = filterTreeNodes(node.children || [], q);
      if (node.name.toLowerCase().includes(q) || children.length > 0) {
        matched.push({ ...node, children });
      }
    } else if (node.name.toLowerCase().includes(q)) {
      matched.push(node);
    }
  }
  return matched;
}

function canDropToRoot(srcPath: string | null): boolean {
  if (!srcPath) return false;
  return Boolean(getParentPath(srcPath));
}

function handleRootDragOver(event: DragEvent): void {
  if (!canDropToRoot(draggedPath.value)) return;
  event.preventDefault();
  if (event.dataTransfer) {
    event.dataTransfer.dropEffect = 'move';
  }
  isRootDragOver.value = true;
}

function handleRootDragLeave(event: DragEvent): void {
  const current = event.currentTarget as HTMLElement | null;
  const related = event.relatedTarget as Node | null;
  if (current && related && current.contains(related)) return;
  isRootDragOver.value = false;
}

async function handleRootDrop(event: DragEvent): Promise<void> {
  isRootDragOver.value = false;
  const srcPath =
    draggedPath.value || event.dataTransfer?.getData(DRAG_MIME) || '';
  if (!canDropToRoot(srcPath)) return;
  event.preventDefault();
  draggedPath.value = null;
  await vault.moveEntry(srcPath, '');
}

const visibleTree = computed(() => filterTreeNodes(vault.tree, filterQuery.value));
const isFiltering = computed(() => filterQuery.value.trim().length > 0);

function handleExplorerContextMenu(event: MouseEvent): void {
  const target = event.target as HTMLElement | null;
  // Let the search input use the standard text clipboard menu
  if (target?.closest('input, textarea')) return;
  event.preventDefault();
  event.stopPropagation();

  const showingHidden = shell.systemPrefs.showHiddenFiles;
  const entries: ContextMenuEntry[] = [
    {
      type: 'item',
      id: 'exp-new-note',
      label: i18n.t('explorer.newNote'),
      icon: FilePlus,
      onSelect: () => vault.createNewNote(''),
    },
    {
      type: 'item',
      id: 'exp-new-folder',
      label: i18n.t('explorer.newFolder'),
      icon: FolderPlus,
      onSelect: () => vault.createNewFolder(''),
    },
    { type: 'separator', id: 'exp-sep-1' },
    {
      type: 'item',
      id: 'exp-search',
      label: i18n.t('explorer.searchNotes'),
      icon: Search,
      onSelect: () => {
        if (!searchOpen.value) void toggleSearch();
        else searchInputRef.value?.focus();
      },
    },
    {
      type: 'item',
      id: 'exp-collapse-all',
      label: i18n.t('explorer.collapseAll'),
      icon: ChevronsDownUp,
      onSelect: () => shell.collapseAllDirs(),
    },
    {
      type: 'item',
      id: 'exp-refresh',
      label: i18n.t('explorer.refresh'),
      icon: RefreshCw,
      onSelect: () => vault.refreshTree(),
    },
    { type: 'separator', id: 'exp-sep-2' },
    {
      type: 'item',
      id: 'exp-toggle-hidden',
      label: showingHidden ? i18n.t('ctx.hideHiddenFiles') : i18n.t('ctx.showHiddenFiles'),
      icon: showingHidden ? EyeOff : Eye,
      onSelect: () => vault.updateSystemPrefs({ showHiddenFiles: !showingHidden }),
    },
  ];

  overlay.openContextMenu(event.clientX, event.clientY, entries);
}
</script>

<template>
  <div
    data-testid="file-explorer"
    class="w-full h-full flex flex-col select-none"
    @contextmenu="handleExplorerContextMenu"
  >
    <!-- Compact Explorer Action Header -->
    <div class="h-[32px] px-2 flex items-center justify-end gap-0.5 border-b border-[var(--vs-border)] shrink-0">
      <button
        type="button"
        :aria-label="i18n.t('explorer.newNote')"
        :title="i18n.t('explorer.newNote')"
        class="w-6 h-6 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer"
        @click="vault.createNewNote('')"
      >
        <SquarePen :size="14" />
      </button>
      <button
        type="button"
        :aria-label="i18n.t('explorer.newFolder')"
        :title="i18n.t('explorer.newFolder')"
        class="w-6 h-6 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer"
        @click="vault.createNewFolder('')"
      >
        <FolderPlus :size="14" />
      </button>
      <button
        type="button"
        :aria-label="i18n.t('explorer.collapseAll')"
        :title="i18n.t('explorer.collapseAll')"
        class="w-6 h-6 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer"
        @click="shell.collapseAllDirs()"
      >
        <ChevronsDownUp :size="14" />
      </button>
      <button
        type="button"
        :aria-label="i18n.t('explorer.refresh')"
        :title="i18n.t('explorer.refresh')"
        class="w-6 h-6 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer"
        @click="vault.refreshTree()"
      >
        <RefreshCw :size="13" />
      </button>
      <button
        type="button"
        :aria-label="i18n.t('explorer.searchNotes')"
        :aria-pressed="searchOpen"
        :title="i18n.t('explorer.searchNotes')"
        class="w-6 h-6 rounded-[var(--vs-radius-sm)] flex items-center justify-center transition-colors cursor-pointer"
        :class="
          searchOpen
            ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
            : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
        "
        @click="toggleSearch"
      >
        <Search :size="13.5" />
      </button>
    </div>

    <!-- On-demand Quick Filter Input -->
    <div v-if="searchOpen" class="px-2 pt-2 pb-1 shrink-0">
      <div
        class="flex items-center gap-1.5 px-2 py-1 rounded-[var(--vs-radius-sm)] bg-[var(--vs-bg-surface)] border border-[var(--vs-border)] focus-within:border-[var(--vs-accent)] transition-colors"
      >
        <Search :size="12" class="text-[var(--vs-text-muted)] shrink-0" />
        <input
          ref="searchInputRef"
          v-model="filterQuery"
          type="text"
          :placeholder="i18n.t('explorer.filterPlaceholder')"
          class="w-full bg-transparent text-[12px] text-[var(--vs-text-primary)] placeholder:text-[var(--vs-text-muted)] focus:outline-none"
          @keydown.escape.stop="closeSearch"
        />
        <button
          type="button"
          :aria-label="i18n.t('common.close')"
          class="text-[var(--vs-text-muted)] hover:text-[var(--vs-text-primary)] cursor-pointer"
          @click="closeSearch"
        >
          <X :size="12" />
        </button>
      </div>
    </div>

    <!-- Scrollable Vault Directory Tree (also accepts root-level drops) -->
    <div
      class="flex-1 min-h-0 overflow-y-auto px-1.5 py-2 transition-colors"
      :class="isRootDragOver ? 'bg-[var(--vs-accent-subtle)]/40 ring-1 ring-inset ring-[var(--vs-accent)]/60' : ''"
      @dragover="handleRootDragOver"
      @dragleave="handleRootDragLeave"
      @drop="handleRootDrop"
    >
      <div
        v-if="vault.tree.length === 0"
        class="px-3 py-8 text-center space-y-3"
      >
        <p class="text-[12px] text-[var(--vs-text-muted)]">
          {{ i18n.t('explorer.emptyVault') }}
        </p>
        <div class="flex flex-col gap-1.5">
          <button
            type="button"
            class="w-full py-1.5 px-2.5 rounded-[var(--vs-radius-sm)] text-[12px] font-medium bg-[var(--vs-accent)] text-[var(--vs-accent-fg)] hover:bg-[var(--vs-accent-hover)] transition-colors cursor-pointer"
            @click="vault.createNewNote('')"
          >
            {{ i18n.t('explorer.createFirstNote') }}
          </button>
          <button
            type="button"
            class="w-full py-1.5 px-2.5 rounded-[var(--vs-radius-sm)] text-[12px] border border-[var(--vs-border-strong)] text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer"
            @click="vault.createNewFolder('')"
          >
            {{ i18n.t('explorer.createFolder') }}
          </button>
        </div>
      </div>

      <div
        v-else-if="visibleTree.length === 0"
        class="px-3 py-6 text-center text-[12px] text-[var(--vs-text-muted)]"
      >
        {{ i18n.t('explorer.noMatch', { q: filterQuery }) }}
      </div>

      <div v-else class="space-y-0.5">
        <FileTreeNode
          v-for="node in visibleTree"
          :key="node.path"
          :node="node"
          :depth="0"
          :force-expanded="isFiltering"
        />
      </div>
    </div>
  </div>
</template>
