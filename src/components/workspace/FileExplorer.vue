<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import {
  ChevronsDownUp,
  FolderPlus,
  Search,
  SquarePen,
  X,
} from 'lucide-vue-next';
import type { VaultNode } from '../../types';
import { useResizablePanel } from '../../composables/useResizablePanel';
import { useI18nStore } from '../../stores/i18n.store';
import { useShellStore } from '../../stores/shell.store';
import { useVaultStore } from '../../stores/vault.store';
import FileTreeNode from './FileTreeNode.vue';

const i18n = useI18nStore();
const shell = useShellStore();
const vault = useVaultStore();

const searchOpen = ref(false);
const filterQuery = ref('');
const searchInputRef = ref<HTMLInputElement | null>(null);

const { isResizing, startResize } = useResizablePanel({
  side: 'left',
  getWidth: () => shell.sidebarWidth,
  onResize: (nextWidth) => shell.setSidebarWidth(nextWidth),
});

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

const visibleTree = computed(() => filterTreeNodes(vault.tree, filterQuery.value));
const isFiltering = computed(() => filterQuery.value.trim().length > 0);
</script>

<template>
  <aside
    data-testid="file-explorer"
    class="relative shrink-0 h-full flex flex-col bg-[var(--vs-bg-sidebar)] border-r border-[var(--vs-border)] select-none"
    :style="{ width: `${shell.sidebarWidth}px` }"
  >
    <!-- Clean Notebook Sidebar Bar (all 4 icon-only actions grouped on the right) -->
    <div class="h-[32px] px-2 flex items-center justify-end gap-0.5 border-b border-[var(--vs-border)]">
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

    <!-- On-demand Notebook Search Input (shown cleanly only when toggled) -->
    <div v-if="searchOpen" class="px-2 pt-2 pb-1">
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
          aria-label="Close search"
          class="text-[var(--vs-text-muted)] hover:text-[var(--vs-text-primary)] cursor-pointer"
          @click="closeSearch"
        >
          <X :size="12" />
        </button>
      </div>
    </div>

    <!-- Notebook Tree Content -->
    <div class="flex-1 overflow-y-auto px-1.5 py-2">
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

    <!-- Right-edge Resize Handle -->
    <div
      class="absolute top-0 right-0 w-[4px] h-full cursor-col-resize transition-colors"
      :class="isResizing ? 'bg-[var(--vs-accent)]' : 'hover:bg-[var(--vs-accent)]/60'"
      @mousedown="startResize"
    />
  </aside>
</template>
