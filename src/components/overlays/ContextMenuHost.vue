<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import type { ContextMenuEntry } from '../../types';
import { clampMenuPosition } from '../../lib/desktop-guard/menuPosition';
import { useI18nStore } from '../../stores/i18n.store';
import { useOverlayStore } from '../../stores/overlay.store';

const i18n = useI18nStore();
const overlay = useOverlayStore();

const menuRef = ref<HTMLElement | null>(null);
const measured = ref({ width: 224, height: 240 });

watch(
  () => overlay.contextMenu,
  async (val) => {
    if (!val) return;
    await nextTick();
    if (menuRef.value) {
      const rect = menuRef.value.getBoundingClientRect();
      measured.value = { width: rect.width || 224, height: rect.height || 240 };
    }
  }
);

const pos = computed(() => {
  const menu = overlay.contextMenu;
  if (!menu) return { left: 0, top: 0 };
  return clampMenuPosition(
    menu.x,
    menu.y,
    measured.value.width,
    measured.value.height,
    typeof window !== 'undefined' ? window.innerWidth : 1440,
    typeof window !== 'undefined' ? window.innerHeight : 900
  );
});

function handleSelect(entry: Extract<ContextMenuEntry, { type: 'item' }>): void {
  if (entry.disabled) return;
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
      data-vs-context-menu="true"
      :aria-label="i18n.t('ctx.menuAria')"
      class="fixed z-[90] min-w-[210px] py-1.5 rounded-[var(--vs-radius-md)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-elevated)] shadow-2xl select-none"
      :style="{ left: `${pos.left}px`, top: `${pos.top}px` }"
      @contextmenu.prevent
    >
      <template v-for="entry in overlay.contextMenu.entries" :key="entry.id">
        <div
          v-if="entry.type === 'separator'"
          class="my-1.5 border-t border-[var(--vs-border)]"
        />
        <button
          v-else
          type="button"
          role="menuitem"
          :disabled="entry.disabled"
          class="w-full px-3 py-1.5 flex items-center justify-between gap-4 text-left text-[12.5px] transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed hover:bg-[var(--vs-bg-hover)]"
          :class="entry.danger ? 'text-red-400' : 'text-[var(--vs-text-primary)]'"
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
