<script setup lang="ts">
import { computed } from 'vue';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  FileCode,
  FileImage,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Pencil,
  Trash2,
} from 'lucide-vue-next';
import type { ContextMenuEntry, VaultNode } from '../../types';
import { detectFileKind } from '../../lib/vault/fileKind';
import { useI18nStore } from '../../stores/i18n.store';
import { useOverlayStore } from '../../stores/overlay.store';
import { useShellStore } from '../../stores/shell.store';
import { useTabsStore } from '../../stores/tabs.store';
import { useVaultStore } from '../../stores/vault.store';

defineOptions({ name: 'FileTreeNode' });

const props = defineProps<{
  node: VaultNode;
  depth: number;
  forceExpanded?: boolean;
}>();

const i18n = useI18nStore();
const overlay = useOverlayStore();
const shell = useShellStore();
const tabs = useTabsStore();
const vault = useVaultStore();

const isDirectory = computed(() => props.node.kind === 'directory');
const isExpanded = computed(
  () => props.forceExpanded || shell.isDirExpanded(props.node.path)
);
const isActive = computed(() => !isDirectory.value && tabs.activeTabPath === props.node.path);
const isDirty = computed(
  () => !isDirectory.value && tabs.openTabs.some((t) => t.path === props.node.path && t.isDirty)
);

const fileKind = computed(() =>
  isDirectory.value ? null : detectFileKind(props.node.name)
);

function handleRowClick(): void {
  if (isDirectory.value) {
    shell.toggleDirExpanded(props.node.path);
  } else {
    void vault.openFile(props.node.path);
  }
}

function handleContextMenu(event: MouseEvent): void {
  event.preventDefault();
  event.stopPropagation();

  const entries: ContextMenuEntry[] = [];

  if (isDirectory.value) {
    entries.push(
      {
        type: 'item',
        id: 'tree-new-note',
        label: i18n.t('explorer.newNoteInDir'),
        icon: FilePlus,
        onSelect: () => vault.createNewNote(props.node.path),
      },
      {
        type: 'item',
        id: 'tree-new-folder',
        label: i18n.t('explorer.newSubfolder'),
        icon: FolderPlus,
        onSelect: () => vault.createNewFolder(props.node.path),
      },
      { type: 'separator', id: 'tree-sep-1' }
    );
  } else {
    entries.push(
      {
        type: 'item',
        id: 'tree-open',
        label: i18n.t('common.openFile'),
        icon: FileText,
        onSelect: () => vault.openFile(props.node.path),
      },
      { type: 'separator', id: 'tree-sep-1' }
    );
  }

  entries.push(
    {
      type: 'item',
      id: 'tree-rename',
      label: i18n.t('common.rename'),
      icon: Pencil,
      onSelect: () => vault.renameEntry(props.node),
    },
    {
      type: 'item',
      id: 'tree-copy-path',
      label: i18n.t('ctx.copyPath'),
      icon: Copy,
      onSelect: async () => {
        await navigator.clipboard?.writeText(props.node.path).catch(() => {});
        overlay.pushToast({
          level: 'info',
          title: i18n.t('ctx.pathCopied'),
          message: props.node.path,
          durationMs: 1800,
          recordInCenter: false,
        });
      },
    },
    { type: 'separator', id: 'tree-sep-2' },
    {
      type: 'item',
      id: 'tree-delete',
      label: i18n.t('common.delete'),
      icon: Trash2,
      danger: true,
      onSelect: () => vault.deleteEntry(props.node),
    }
  );

  overlay.openContextMenu(event.clientX, event.clientY, entries);
}
</script>

<template>
  <div>
    <button
      type="button"
      :aria-expanded="isDirectory ? isExpanded : undefined"
      :aria-current="isActive ? 'page' : undefined"
      class="group w-full flex items-center gap-1.5 py-[5px] pr-2 rounded-[var(--vs-radius-sm)] text-left text-[12.5px] transition-colors cursor-pointer select-none"
      :class="
        isActive
          ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)] font-medium'
          : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
      "
      :style="{ paddingLeft: `${8 + depth * 14}px` }"
      @click="handleRowClick"
      @contextmenu="handleContextMenu"
    >
      <!-- Expand/Collapse chevron for folders -->
      <span v-if="isDirectory" class="w-3.5 h-3.5 flex items-center justify-center shrink-0 opacity-75">
        <ChevronDown v-if="isExpanded" :size="13" />
        <ChevronRight v-else :size="13" />
      </span>
      <span v-else class="w-3.5 shrink-0" />

      <!-- Node Icon -->
      <FolderOpen
        v-if="isDirectory && isExpanded"
        :size="14"
        class="shrink-0 text-[var(--vs-accent)]"
      />
      <Folder
        v-else-if="isDirectory"
        :size="14"
        class="shrink-0 text-[var(--vs-text-muted)]"
      />
      <FileImage
        v-else-if="fileKind === 'image' || fileKind === 'svg'"
        :size="14"
        class="shrink-0 text-[var(--vs-text-muted)]"
      />
      <FileCode
        v-else-if="fileKind === 'text'"
        :size="14"
        class="shrink-0 text-[var(--vs-text-muted)]"
      />
      <FileText
        v-else
        :size="14"
        class="shrink-0 text-[var(--vs-text-muted)]"
      />

      <!-- Node Name -->
      <span class="truncate flex-1">{{ node.name }}</span>

      <!-- Unsaved dirty indicator -->
      <span
        v-if="isDirty"
        :title="i18n.t('explorer.unsaved')"
        class="w-1.5 h-1.5 rounded-full bg-[var(--vs-accent)] shrink-0"
      />
    </button>

    <!-- Recursive Children -->
    <div v-if="isDirectory && isExpanded && node.children && node.children.length > 0">
      <FileTreeNode
        v-for="child in node.children"
        :key="child.path"
        :node="child"
        :depth="depth + 1"
        :force-expanded="forceExpanded"
      />
    </div>
  </div>
</template>
