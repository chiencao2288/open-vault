<script setup lang="ts">
import { computed, inject, ref, type Ref } from 'vue';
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
import {
  detectFileKind,
  getParentPath,
  useI18nStore,
  useOverlayStore,
  useShellStore,
  useTabsStore,
  useVaultStore,
  type ContextMenuEntry,
  type VaultNode,
} from '../../core';

defineOptions({ name: 'FileTreeNode' });

const props = defineProps<{
  node: VaultNode;
  depth: number;
  forceExpanded?: boolean;
}>();

const DRAG_MIME = 'application/x-openvault-path';
const draggedPath = inject<Ref<string | null>>('explorer-dragged-path', ref(null));

const i18n = useI18nStore();
const overlay = useOverlayStore();
const shell = useShellStore();
const tabs = useTabsStore();
const vault = useVaultStore();

const isDragOver = ref(false);

const isDirectory = computed(() => props.node.kind === 'directory');
const isExpanded = computed(
  () => props.forceExpanded || shell.isDirExpanded(props.node.path)
);
const isActive = computed(() => !isDirectory.value && tabs.activeTabPath === props.node.path);

const fileKind = computed(() =>
  isDirectory.value ? null : detectFileKind(props.node.name)
);

function canDropIntoThisDir(srcPath: string | null): boolean {
  if (!isDirectory.value || !srcPath) return false;
  if (srcPath === props.node.path) return false;
  // Cannot move a folder into one of its own descendants
  if (props.node.path.startsWith(`${srcPath}/`)) return false;
  // No-op if already directly inside this directory
  if (getParentPath(srcPath) === props.node.path) return false;
  return true;
}

function handleDragStart(event: DragEvent): void {
  draggedPath.value = props.node.path;
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData(DRAG_MIME, props.node.path);
    event.dataTransfer.setData('text/plain', props.node.path);
  }
}

function handleDragEnd(): void {
  draggedPath.value = null;
  isDragOver.value = false;
}

function handleDragOver(event: DragEvent): void {
  if (!canDropIntoThisDir(draggedPath.value)) return;
  event.preventDefault();
  event.stopPropagation();
  if (event.dataTransfer) {
    event.dataTransfer.dropEffect = 'move';
  }
  isDragOver.value = true;
}

function handleDragLeave(event: DragEvent): void {
  const current = event.currentTarget as HTMLElement | null;
  const related = event.relatedTarget as Node | null;
  if (current && related && current.contains(related)) return;
  isDragOver.value = false;
}

async function handleDrop(event: DragEvent): Promise<void> {
  isDragOver.value = false;
  if (!isDirectory.value) return;
  const srcPath =
    draggedPath.value || event.dataTransfer?.getData(DRAG_MIME) || '';
  if (!canDropIntoThisDir(srcPath)) return;

  event.preventDefault();
  event.stopPropagation();
  draggedPath.value = null;
  shell.expandDir(props.node.path);
  await vault.moveEntry(srcPath, props.node.path);
}

function handleRowClick(): void {
  if (isDirectory.value) {
    shell.toggleDirExpanded(props.node.path);
  } else {
    void vault.openFile(props.node.path);
  }
}

function handleRowKeyDown(event: KeyboardEvent): void {
  if (event.isComposing || event.keyCode === 229) return;
  if (event.key === 'ArrowRight' && isDirectory.value && !isExpanded.value) {
    event.preventDefault();
    shell.expandDir(props.node.path);
    return;
  }
  if (event.key === 'ArrowLeft' && isDirectory.value && isExpanded.value) {
    event.preventDefault();
    shell.toggleDirExpanded(props.node.path);
    return;
  }
  if (event.key === 'F2' && !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault();
    void vault.renameEntry(props.node);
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
      draggable="true"
      :aria-expanded="isDirectory ? isExpanded : undefined"
      :aria-current="isActive ? 'page' : undefined"
      class="group w-full flex items-center gap-1.5 py-[5px] pr-2 rounded-[var(--vs-radius-sm)] text-left text-[12.5px] transition-colors cursor-pointer select-none"
      :class="[
        isDragOver
          ? 'bg-[var(--vs-accent-subtle)] text-[var(--vs-text-primary)] ring-1 ring-inset ring-[var(--vs-accent)]'
          : isActive
            ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)] font-medium'
            : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]',
      ]"
      :style="{ paddingLeft: `${8 + depth * 14}px` }"
      @click="handleRowClick"
      @keydown="handleRowKeyDown"
      @contextmenu="handleContextMenu"
      @dragstart="handleDragStart"
      @dragend="handleDragEnd"
      @dragover="handleDragOver"
      @dragleave="handleDragLeave"
      @drop="handleDrop"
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

      <!-- Node Name (intentionally clean: no dirty/unsaved status dots) -->
      <span class="truncate flex-1">{{ node.name }}</span>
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
