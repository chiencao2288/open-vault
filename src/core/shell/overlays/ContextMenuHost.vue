<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { clampMenuPosition } from '../../platform/desktopGuard';
import { useI18nStore } from '../../stores/i18n.store';
import { useOverlayStore } from '../../stores/overlay.store';
import type { ContextMenuEntry } from '../../types';
import { restoreFocusSafe } from '../focusTrap';

const i18n = useI18nStore();
const overlay = useOverlayStore();

const menuRef = ref<HTMLElement | null>(null);
const isMeasured = ref(false);
const measured = ref({ width: 224, height: 240 });
const viewport = ref({
  width: typeof window !== 'undefined' ? window.innerWidth : 1440,
  height: typeof window !== 'undefined' ? window.innerHeight : 900,
});
const focusedItemId = ref<string | null>(null);
let previouslyFocused: HTMLElement | null = null;
let itemWasSelected = false;

const actionableItems = computed(() => {
  const entries = overlay.contextMenu?.entries ?? [];
  return entries.filter(
    (e): e is Extract<ContextMenuEntry, { type: 'item' }> => e.type === 'item' && !e.disabled
  );
});

function estimateMenuSize(entries: ContextMenuEntry[]): { width: number; height: number } {
  let height = 14;
  for (const entry of entries) {
    height += entry.type === 'separator' ? 13 : 31;
  }
  return { width: 228, height: Math.min(height, viewport.value.height - 16) };
}

function closeOnViewportEvent(): void {
  if (overlay.contextMenu) {
    overlay.closeContextMenu();
  }
}

function closeOnExternalScroll(event: Event): void {
  if (!overlay.contextMenu) return;
  if (menuRef.value && event.target instanceof Node && menuRef.value.contains(event.target)) {
    return;
  }
  overlay.closeContextMenu();
}

function focusItemById(id: string | null): void {
  focusedItemId.value = id;
  if (!id || !menuRef.value) return;
  const btn = menuRef.value.querySelector<HTMLButtonElement>(`[data-ctx-id="${CSS.escape(id)}"]`);
  btn?.focus();
}

function handleMenuKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    overlay.closeContextMenu();
    return;
  }
  if (event.key === 'Tab') {
    event.preventDefault();
    overlay.closeContextMenu();
    return;
  }

  const items = actionableItems.value;
  if (items.length === 0) return;

  const currentIdx = items.findIndex((item) => item.id === focusedItemId.value);

  if (event.key === 'ArrowDown') {
    event.preventDefault();
    const nextIdx = currentIdx < 0 ? 0 : (currentIdx + 1) % items.length;
    focusItemById(items[nextIdx]?.id ?? null);
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    const prevIdx = currentIdx <= 0 ? items.length - 1 : currentIdx - 1;
    focusItemById(items[prevIdx]?.id ?? null);
  } else if (event.key === 'Home') {
    event.preventDefault();
    focusItemById(items[0]?.id ?? null);
  } else if (event.key === 'End') {
    event.preventDefault();
    focusItemById(items[items.length - 1]?.id ?? null);
  }
}

watch(
  () => overlay.contextMenu,
  async (val, prev) => {
    if (!val) {
      focusedItemId.value = null;
      isMeasured.value = false;
      window.removeEventListener('resize', closeOnViewportEvent);
      window.removeEventListener('blur', closeOnViewportEvent);
      window.removeEventListener('scroll', closeOnExternalScroll, true);
      if (!itemWasSelected) {
        const target = previouslyFocused;
        previouslyFocused = null;
        await nextTick();
        restoreFocusSafe(target);
      } else {
        previouslyFocused = null;
      }
      return;
    }

    if (!prev) {
      previouslyFocused = document.activeElement as HTMLElement | null;
    }
    itemWasSelected = false;
    isMeasured.value = false;
    viewport.value = {
      width: window.innerWidth,
      height: window.innerHeight,
    };
    measured.value = estimateMenuSize(val.entries);
    window.addEventListener('resize', closeOnViewportEvent);
    window.addEventListener('blur', closeOnViewportEvent);
    window.addEventListener('scroll', closeOnExternalScroll, true);

    await nextTick();
    if (menuRef.value) {
      const rect = menuRef.value.getBoundingClientRect();
      measured.value = { width: rect.width || 224, height: rect.height || 240 };
      isMeasured.value = true;
      menuRef.value.focus();
    }
  }
);

onBeforeUnmount(() => {
  window.removeEventListener('resize', closeOnViewportEvent);
  window.removeEventListener('blur', closeOnViewportEvent);
  window.removeEventListener('scroll', closeOnExternalScroll, true);
});

const pos = computed(() => {
  const menu = overlay.contextMenu;
  if (!menu) return { left: 0, top: 0 };
  return clampMenuPosition(
    menu.x,
    menu.y,
    measured.value.width,
    measured.value.height,
    viewport.value.width,
    viewport.value.height
  );
});

function handleSelect(entry: Extract<ContextMenuEntry, { type: 'item' }>): void {
  if (entry.disabled) return;
  itemWasSelected = true;
  overlay.closeContextMenu();
  void entry.onSelect();
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="overlay.contextMenu"
      ref="menuRef"
      role="menu"
      tabindex="-1"
      data-vs-context-menu="true"
      :aria-label="i18n.t('ctx.menuAria')"
      class="fixed z-[90] min-w-[210px] max-w-[calc(100vw-16px)] max-h-[calc(100vh-16px)] overflow-y-auto py-1.5 rounded-[var(--vs-radius-md)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-elevated)] shadow-2xl select-none focus:outline-none"
      :style="{
        left: `${pos.left}px`,
        top: `${pos.top}px`,
        visibility: isMeasured ? 'visible' : 'hidden',
      }"
      @keydown="handleMenuKeyDown"
      @contextmenu.prevent
    >
      <template v-for="entry in overlay.contextMenu.entries" :key="entry.id">
        <div
          v-if="entry.type === 'separator'"
          role="separator"
          class="my-1.5 border-t border-[var(--vs-border)]"
        />
        <button
          v-else
          type="button"
          role="menuitem"
          :data-ctx-id="entry.id"
          :disabled="entry.disabled"
          class="w-full px-3 py-1.5 flex items-center justify-between gap-4 text-left text-[12.5px] transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed hover:bg-[var(--vs-bg-hover)] focus:bg-[var(--vs-bg-hover)] focus:outline-none"
          :class="entry.danger ? 'text-[var(--vs-danger)]' : 'text-[var(--vs-text-primary)]'"
          @mouseenter="focusedItemId = entry.id"
          @focus="focusedItemId = entry.id"
          @click="handleSelect(entry)"
        >
          <span class="flex items-center gap-2 min-w-0">
            <component :is="entry.icon" v-if="entry.icon" :size="14" class="shrink-0 opacity-80" />
            <span class="truncate">{{ entry.label }}</span>
          </span>
          <span
            v-if="entry.shortcut"
            class="text-[11px] font-mono text-[var(--vs-text-muted)] shrink-0"
          >
            {{ entry.shortcut }}
          </span>
        </button>
      </template>
    </div>
  </Teleport>
</template>
