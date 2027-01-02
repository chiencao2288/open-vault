<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ChevronLeft, ChevronRight, Copy, Minus, Square, X } from 'lucide-vue-next';
import { usePlatformCapabilities } from '../platform/capabilities';
import {
  closeWindow,
  isWindowMaximized,
  minimizeWindow,
  startDraggingWindow,
  toggleMaximizeWindow,
} from '../platform/windowControls';
import { useI18nStore } from '../stores/i18n.store';
import { useOverlayStore } from '../stores/overlay.store';
import { useTabsStore } from '../stores/tabs.store';
import { useVaultStore } from '../stores/vault.store';
import type { ContextMenuEntry, OpenTab } from '../types';
import { prefersReducedMotion } from './focusTrap';

const i18n = useI18nStore();
const overlay = useOverlayStore();
const tabs = useTabsStore();
const vault = useVaultStore();
const capabilities = usePlatformCapabilities();

const isMaximized = ref(false);
const tabListRef = ref<HTMLElement | null>(null);
const draggingTabPath = ref<string | null>(null);
const dragOffsetX = ref<number>(0);
const canScrollLeft = ref(false);
const canScrollRight = ref(false);
let tabResizeObserver: ResizeObserver | null = null;

const DRAG_THRESHOLD_PX = 5;
let dragCandidate: {
  path: string;
  startX: number;
  anchorX: number;
  lastClientX: number;
  initialIndex: number;
  isDragging: boolean;
} | null = null;
let suppressNextTabClick = false;
const activeFlipAnims = new WeakMap<HTMLElement, Animation>();

const showWorkspaceTabs = computed(() => Boolean(vault.session));
const showWindowControls = computed(() => capabilities.value.supportsWindowControls);
const canMaximize = computed(() => showWindowControls.value);

async function syncMaximizedState(): Promise<void> {
  if (!showWindowControls.value) return;
  try {
    isMaximized.value = await isWindowMaximized();
  } catch {
    // Ignore outside desktop runtime
  }
}

async function handleMinimize(): Promise<void> {
  await minimizeWindow();
}

async function handleToggleMaximize(): Promise<void> {
  try {
    isMaximized.value = await toggleMaximizeWindow();
  } catch {
    isMaximized.value = !isMaximized.value;
  }
}

async function handleClose(): Promise<void> {
  const safe = await vault.confirmBeforeWindowClose();
  if (!safe) return;
  await closeWindow();
}

function handleDragMouseDown(event: MouseEvent): void {
  if (!showWindowControls.value || event.button !== 0) return;
  if (event.detail === 2) {
    if (canMaximize.value) {
      void handleToggleMaximize();
    }
    return;
  }
  void startDraggingWindow();
}

function updateTabScrollHints(): void {
  const el = tabListRef.value;
  if (!el) {
    canScrollLeft.value = false;
    canScrollRight.value = false;
    return;
  }
  canScrollLeft.value = el.scrollLeft > 2;
  canScrollRight.value = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
}

function scrollTabsBy(deltaPx: number): void {
  const el = tabListRef.value;
  if (!el) return;
  el.scrollBy({
    left: deltaPx,
    behavior: prefersReducedMotion() ? 'auto' : 'smooth',
  });
}

function handleTabsWheel(event: WheelEvent): void {
  const el = tabListRef.value;
  if (!el) return;
  if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
    if (el.scrollWidth > el.clientWidth) {
      event.preventDefault();
      el.scrollLeft += event.deltaY;
      updateTabScrollHints();
    }
  }
}

function runFlipAnimation(el: HTMLElement, fromDx: number, durationMs = 170): void {
  if (prefersReducedMotion() || Math.abs(fromDx) < 0.5 || typeof el.animate !== 'function') return;
  activeFlipAnims.get(el)?.cancel();
  const anim = el.animate(
    [
      { transform: `translate3d(${fromDx}px, 0, 0)` },
      { transform: 'translate3d(0, 0, 0)' },
    ],
    {
      duration: durationMs,
      easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
    }
  );
  activeFlipAnims.set(el, anim);
  anim.onfinish = () => {
    if (activeFlipAnims.get(el) === anim) activeFlipAnims.delete(el);
  };
  anim.oncancel = () => {
    if (activeFlipAnims.get(el) === anim) activeFlipAnims.delete(el);
  };
}

function reorderWithFlip(fromIdx: number, toIdx: number, draggedPath?: string): void {
  const listEl = tabListRef.value;
  if (!listEl || fromIdx === toIdx) {
    tabs.reorderTab(fromIdx, toIdx);
    return;
  }

  // Snapshot layout offsetLeft (unaffected by CSS transforms) before reordering
  const beforeOffsets = new Map<string, number>();
  for (const el of Array.from(listEl.querySelectorAll<HTMLElement>('[data-tab-path]'))) {
    const p = el.dataset.tabPath;
    if (p) beforeOffsets.set(p, el.offsetLeft);
  }
  const draggedBefore = draggedPath ? beforeOffsets.get(draggedPath) : undefined;

  tabs.reorderTab(fromIdx, toIdx);

  void nextTick(() => {
    const currentList = tabListRef.value;
    if (!currentList) return;
    for (const el of Array.from(currentList.querySelectorAll<HTMLElement>('[data-tab-path]'))) {
      const p = el.dataset.tabPath;
      if (!p) continue;
      const prev = beforeOffsets.get(p);
      if (prev === undefined) continue;
      const delta = prev - el.offsetLeft;
      if (draggedPath && p === draggedPath) {
        // Keep the dragged tab locked 1:1 under the pointer after its layout slot shifts
        if (dragCandidate && dragCandidate.path === draggedPath && draggedBefore !== undefined) {
          dragCandidate.anchorX += el.offsetLeft - draggedBefore;
          dragOffsetX.value = clampDragOffset(
            currentList,
            el,
            dragCandidate.lastClientX - dragCandidate.anchorX
          );
        }
      } else {
        runFlipAnimation(el, delta, 170);
      }
    }
  });
}

function clampDragOffset(listEl: HTMLElement, tabEl: HTMLElement, rawOffset: number): number {
  const minOffset = -tabEl.offsetLeft;
  const maxOffset = Math.max(0, listEl.scrollWidth - (tabEl.offsetLeft + tabEl.offsetWidth));
  return Math.max(minOffset - 8, Math.min(maxOffset + 8, rawOffset));
}

function settleDraggedTab(path: string, fromOffsetX: number): void {
  if (Math.abs(fromOffsetX) < 0.5) return;
  const listEl = tabListRef.value;
  if (!listEl) return;
  for (const el of Array.from(listEl.querySelectorAll<HTMLElement>('[data-tab-path]'))) {
    if (el.dataset.tabPath === path) {
      runFlipAnimation(el, fromOffsetX, 150);
      break;
    }
  }
}

function cleanupTabDragListeners(): void {
  window.removeEventListener('pointermove', handleTabPointerMove);
  window.removeEventListener('pointerup', handleTabPointerEnd);
  window.removeEventListener('pointercancel', handleTabPointerEnd);
  window.removeEventListener('keydown', handleTabDragKeydown, true);
}

function handleTabDragKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || !dragCandidate) return;
  const active = dragCandidate;
  const finalOffset = dragOffsetX.value;
  if (active.isDragging) {
    event.preventDefault();
    event.stopPropagation();
    const curIdx = tabs.openTabs.findIndex((t) => t.path === active.path);
    if (curIdx !== -1 && curIdx !== active.initialIndex) {
      reorderWithFlip(curIdx, active.initialIndex);
    } else {
      settleDraggedTab(active.path, finalOffset);
    }
  }
  dragCandidate = null;
  draggingTabPath.value = null;
  dragOffsetX.value = 0;
  cleanupTabDragListeners();
}

function handleTabPointerDown(event: PointerEvent, tab: OpenTab): void {
  if (event.button !== 0 || tabs.openTabs.length <= 1) return;
  const target = event.target as HTMLElement | null;
  if (target?.closest('button')) return;
  const idx = tabs.openTabs.findIndex((t) => t.path === tab.path);
  if (idx === -1) return;

  dragCandidate = {
    path: tab.path,
    startX: event.clientX,
    anchorX: event.clientX,
    lastClientX: event.clientX,
    initialIndex: idx,
    isDragging: false,
  };
  dragOffsetX.value = 0;
  cleanupTabDragListeners();
  window.addEventListener('pointermove', handleTabPointerMove);
  window.addEventListener('pointerup', handleTabPointerEnd);
  window.addEventListener('pointercancel', handleTabPointerEnd);
  window.addEventListener('keydown', handleTabDragKeydown, true);
}

function handleTabPointerMove(event: PointerEvent): void {
  if (!dragCandidate) return;
  dragCandidate.lastClientX = event.clientX;
  if (!dragCandidate.isDragging) {
    if (Math.abs(event.clientX - dragCandidate.startX) < DRAG_THRESHOLD_PX) {
      return;
    }
    dragCandidate.isDragging = true;
    draggingTabPath.value = dragCandidate.path;
    suppressNextTabClick = true;
    tabs.setActiveTab(dragCandidate.path);
  }

  const listEl = tabListRef.value;
  if (!listEl) return;

  // Gently auto-scroll tab list when dragging near the left or right edge
  const listRect = listEl.getBoundingClientRect();
  const edgeZone = 28;
  const prevScroll = listEl.scrollLeft;
  if (event.clientX < listRect.left + edgeZone) {
    listEl.scrollLeft -= 12;
  } else if (event.clientX > listRect.right - edgeZone) {
    listEl.scrollLeft += 12;
  }
  const scrollDelta = listEl.scrollLeft - prevScroll;
  if (scrollDelta !== 0) {
    dragCandidate.anchorX -= scrollDelta;
  }

  const currentIdx = tabs.openTabs.findIndex((t) => t.path === dragCandidate!.path);
  if (currentIdx === -1) return;

  const tabEls = Array.from(listEl.querySelectorAll<HTMLElement>('[data-tab-path]'));
  if (tabEls.length <= 1) return;

  const draggedEl = tabEls[currentIdx];
  if (draggedEl) {
    dragOffsetX.value = clampDragOffset(
      listEl,
      draggedEl,
      event.clientX - dragCandidate.anchorX
    );
  }

  // Compare pointer position in scroll-content coordinates against untransformed layout midpoints
  // so mid-FLIP sibling animations never cause ping-pong swap jitter.
  const pointerContentX = event.clientX - listRect.left + listEl.scrollLeft;
  let targetIdx = currentIdx;
  for (let i = 0; i < tabEls.length; i++) {
    const el = tabEls[i];
    const midX = el.offsetLeft + el.offsetWidth / 2;
    if (i < currentIdx && pointerContentX < midX) {
      targetIdx = i;
      break;
    }
    if (i > currentIdx && pointerContentX > midX) {
      targetIdx = i;
    }
  }

  if (targetIdx !== currentIdx) {
    reorderWithFlip(currentIdx, targetIdx, dragCandidate.path);
  }
}

function handleTabPointerEnd(): void {
  const active = dragCandidate;
  const wasDragging = Boolean(active?.isDragging);
  const finalOffset = dragOffsetX.value;
  dragCandidate = null;
  draggingTabPath.value = null;
  dragOffsetX.value = 0;
  cleanupTabDragListeners();
  if (wasDragging && active) {
    settleDraggedTab(active.path, finalOffset);
    window.setTimeout(() => {
      suppressNextTabClick = false;
    }, 0);
  }
}

function handleTabClick(path: string): void {
  if (suppressNextTabClick) {
    suppressNextTabClick = false;
    return;
  }
  tabs.setActiveTab(path);
}

function focusTabAtIndex(idx: number): void {
  const tab = tabs.openTabs[idx];
  if (!tab) return;
  tabs.setActiveTab(tab.path);
  void nextTick(() => {
    const el = tabListRef.value?.querySelector<HTMLElement>(
      `[data-tab-path="${CSS.escape(tab.path)}"]`
    );
    el?.focus();
  });
}

function handleTabKeydown(event: KeyboardEvent, tab: OpenTab, idx: number): void {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    tabs.setActiveTab(tab.path);
    return;
  }
  if (event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    event.preventDefault();
    const nextIdx = event.key === 'ArrowLeft' ? idx - 1 : idx + 1;
    if (nextIdx >= 0 && nextIdx < tabs.openTabs.length) {
      reorderWithFlip(idx, nextIdx);
      void nextTick(() => {
        const el = tabListRef.value?.querySelector<HTMLElement>(
          `[data-tab-path="${CSS.escape(tab.path)}"]`
        );
        el?.focus();
      });
    }
    return;
  }
  if (!event.altKey && !event.ctrlKey && !event.metaKey) {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      focusTabAtIndex((idx - 1 + tabs.openTabs.length) % tabs.openTabs.length);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      focusTabAtIndex((idx + 1) % tabs.openTabs.length);
    } else if (event.key === 'Home') {
      event.preventDefault();
      focusTabAtIndex(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      focusTabAtIndex(tabs.openTabs.length - 1);
    }
  }
}

function handleTabContextMenu(event: MouseEvent, tab: OpenTab): void {
  event.preventDefault();
  event.stopPropagation();
  const idx = tabs.openTabs.findIndex((t) => t.path === tab.path);
  const rightTabs = idx !== -1 ? tabs.openTabs.slice(idx + 1).map((t) => t.path) : [];

  const entries: ContextMenuEntry[] = [
    {
      type: 'item',
      id: 'tab-close',
      label: i18n.t('canvas.closeTab'),
      shortcut: 'Ctrl+W',
      icon: X,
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
    {
      type: 'item',
      id: 'tab-close-right',
      label: i18n.t('ctx.closeTabsToRight'),
      disabled: rightTabs.length === 0,
      onSelect: async () => {
        for (const p of rightTabs) {
          await vault.closeTab(p);
        }
      },
    },
    {
      type: 'item',
      id: 'tab-close-all',
      label: i18n.t('ctx.closeAllTabs'),
      disabled: tabs.openTabs.length === 0,
      onSelect: async () => {
        const all = tabs.openTabs.map((t) => t.path);
        for (const p of all) {
          await vault.closeTab(p);
        }
      },
    },
  ];

  if (tab.kind !== 'virtual') {
    entries.push(
      { type: 'separator', id: 'tab-sep-path' },
      {
        type: 'item',
        id: 'tab-copy-path',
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
      }
    );
  }

  overlay.openContextMenu(event.clientX, event.clientY, entries);
}

onMounted(() => {
  void syncMaximizedState();
  window.addEventListener('resize', syncMaximizedState);
  window.addEventListener('resize', updateTabScrollHints);
  if (typeof ResizeObserver !== 'undefined') {
    tabResizeObserver = new ResizeObserver(() => updateTabScrollHints());
    if (tabListRef.value) tabResizeObserver.observe(tabListRef.value);
  }
  void nextTick(() => updateTabScrollHints());
});

watch(tabListRef, (el, prev) => {
  if (prev) tabResizeObserver?.unobserve(prev);
  if (el) {
    tabResizeObserver?.observe(el);
    void nextTick(() => updateTabScrollHints());
  } else {
    canScrollLeft.value = false;
    canScrollRight.value = false;
  }
});

watch(
  () => tabs.openTabs.length,
  async () => {
    await nextTick();
    updateTabScrollHints();
  }
);

watch(
  () => tabs.activeTab?.path,
  async () => {
    if (draggingTabPath.value) return;
    await nextTick();
    const activeEl = tabListRef.value?.querySelector<HTMLElement>('[aria-selected="true"]');
    activeEl?.scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      block: 'nearest',
      inline: 'nearest',
    });
    updateTabScrollHints();
  }
);

onBeforeUnmount(() => {
  window.removeEventListener('resize', syncMaximizedState);
  window.removeEventListener('resize', updateTabScrollHints);
  tabResizeObserver?.disconnect();
  tabResizeObserver = null;
  cleanupTabDragListeners();
});
</script>

<template>
  <header
    data-testid="desktop-titlebar"
    class="vs-glass-ribbon h-[36px] w-full shrink-0 flex items-center justify-between bg-[var(--vs-bg-ribbon)] border-b border-[var(--vs-border)] select-none"
  >
    <!-- Workspace Mode: Vault Title + Clean Tabs (NO dirty dots) + Draggable Spacer -->
    <template v-if="showWorkspaceTabs">
      <div
        data-tauri-drag-region
        :title="`Open Vault — ${vault.session?.name || ''}`"
        class="h-full shrink-0 flex items-center gap-2 px-3 max-w-[140px] sm:max-w-[190px] border-r border-[var(--vs-border)] cursor-default"
        @mousedown="handleDragMouseDown"
      >
        <Layers :size="14" class="text-[var(--vs-accent-text,var(--vs-accent))] shrink-0 pointer-events-none" />
        <span
          class="text-[12px] font-semibold tracking-tight text-[var(--vs-text-primary)] truncate pointer-events-none"
        >
          {{ vault.session?.name || 'Open Vault' }}
        </span>
      </div>

      <!-- Scrollable Open Tabs (Clean: zero dirty dot indicator; smooth FLIP drag-to-reorder) -->
      <div
        v-if="tabs.openTabs.length > 0"
        class="min-w-0 max-w-full h-full flex items-center"
      >
        <button
          v-if="canScrollLeft"
          type="button"
          :aria-label="i18n.t('canvas.scrollTabsLeft')"
          :title="i18n.t('canvas.scrollTabsLeft')"
          class="w-5 h-[26px] ml-1 shrink-0 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer"
          @mousedown.stop
          @click="scrollTabsBy(-160)"
        >
          <ChevronLeft :size="13" />
        </button>

        <div
          ref="tabListRef"
          role="tablist"
          :aria-label="i18n.t('canvas.openTabsAria')"
          class="relative min-w-0 max-w-full flex items-center gap-0.5 px-1.5 h-full overflow-x-auto no-scrollbar"
          :class="draggingTabPath ? 'cursor-grabbing' : ''"
          @wheel="handleTabsWheel"
          @scroll="updateTabScrollHints"
        >
          <div
            v-for="(tab, idx) in tabs.openTabs"
            :key="tab.path"
            :data-tab-path="tab.path"
            role="tab"
            :tabindex="tab.path === tabs.activeTab?.path ? 0 : -1"
            :aria-selected="tab.path === tabs.activeTab?.path"
            :title="tab.kind === 'virtual' ? tab.name : tab.path"
            :style="
              draggingTabPath === tab.path
                ? { transform: `translate3d(${dragOffsetX}px, 0, 0)` }
                : undefined
            "
            class="group relative flex items-center gap-1.5 h-[26px] pl-2.5 pr-1.5 rounded-[var(--vs-radius-sm)] text-[12px] max-w-[176px] shrink-0 border transition-colors will-change-transform"
            :class="[
              draggingTabPath === tab.path
                ? 'bg-[var(--vs-bg-elevated)] text-[var(--vs-text-primary)] font-medium border-[var(--vs-accent)] ring-1 ring-[var(--vs-accent)]/40 shadow-lg cursor-grabbing z-20'
                : tab.path === tabs.activeTab?.path
                  ? 'bg-[var(--vs-bg-app)] text-[var(--vs-text-primary)] font-medium border-[var(--vs-border-strong)] shadow-2xs cursor-pointer'
                  : 'border-transparent text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] cursor-pointer',
              draggingTabPath && draggingTabPath !== tab.path ? 'opacity-80' : '',
            ]"
            @mousedown.stop
            @pointerdown.stop="handleTabPointerDown($event, tab)"
            @click="handleTabClick(tab.path)"
            @keydown="handleTabKeydown($event, tab, idx)"
            @auxclick.middle.prevent="vault.closeTab(tab.path)"
            @contextmenu="handleTabContextMenu($event, tab)"
          >
            <!-- Subtle top active-tab accent bar (active tab indicator only, never dirty status) -->
            <span
              v-if="tab.path === tabs.activeTab?.path"
              aria-hidden="true"
              class="pointer-events-none absolute top-0 left-1.5 right-1.5 h-[2px] rounded-b bg-[var(--vs-accent)]"
            />
            <span class="truncate pointer-events-none">{{ tab.name }}</span>
            <button
              type="button"
              :tabindex="tab.path === tabs.activeTab?.path ? 0 : -1"
              :aria-label="`${i18n.t('canvas.closeTab')} ${tab.name}`"
              :title="i18n.t('canvas.closeTab')"
              class="w-4 h-4 rounded flex items-center justify-center text-[var(--vs-text-muted)] hover:bg-[var(--vs-bg-active)] hover:text-[var(--vs-text-primary)] opacity-60 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity cursor-pointer shrink-0"
              @mousedown.stop
              @pointerdown.stop
              @click.stop="vault.closeTab(tab.path)"
            >
              <X :size="11" />
            </button>
          </div>
        </div>

        <button
          v-if="canScrollRight"
          type="button"
          :aria-label="i18n.t('canvas.scrollTabsRight')"
          :title="i18n.t('canvas.scrollTabsRight')"
          class="w-5 h-[26px] mr-1 shrink-0 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer"
          @mousedown.stop
          @click="scrollTabsBy(160)"
        >
          <ChevronRight :size="13" />
        </button>
      </div>

      <div
        data-tauri-drag-region
        class="flex-1 min-w-[28px] h-full cursor-default"
        @mousedown="handleDragMouseDown"
      />
    </template>

    <!-- Launcher Mode Title Region -->
    <div
      v-else
      data-tauri-drag-region
      class="flex-1 min-w-0 h-full flex items-center gap-2 px-3 cursor-default"
      @mousedown="handleDragMouseDown"
    >
      <img
        src="/icon.png"
        alt=""
        aria-hidden="true"
        class="w-[18px] h-[18px] shrink-0 select-none pointer-events-none"
      />
      <span
        class="text-[12px] font-semibold tracking-tight text-[var(--vs-text-primary)] pointer-events-none"
      >
        Open Vault
      </span>
    </div>

    <!-- Desktop Window Controls (Hidden automatically on Android / Web) -->
    <div
      v-if="showWindowControls"
      class="flex items-center h-full shrink-0"
      @mousedown.stop
    >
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
        class="w-[38px] h-full flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-danger-solid)] hover:text-white focus-visible:bg-[var(--vs-danger-solid)] focus-visible:text-white transition-colors cursor-pointer"
        @click="handleClose"
      >
        <X :size="14" />
      </button>
    </div>
  </header>
</template>
