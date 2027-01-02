<script setup lang="ts">
import { computed } from 'vue';
import { slotRegistry } from '../kernel/slotRegistry';
import type { StatusBarSlot, StatusBarTone } from '../types';

const visibleItems = computed<StatusBarSlot[]>(() =>
  slotRegistry.statusBarItems.value.filter((item) =>
    typeof item.visible === 'function' ? item.visible() : true
  )
);

const leftItems = computed(() => visibleItems.value.filter((i) => i.align === 'left'));
const centerItems = computed(() => visibleItems.value.filter((i) => i.align === 'center'));
const rightItems = computed(() =>
  visibleItems.value.filter((i) => i.align !== 'left' && i.align !== 'center')
);

function resolveText(v?: string | (() => string)): string {
  if (!v) return '';
  return typeof v === 'function' ? v() : v;
}

function resolveTone(item: StatusBarSlot): StatusBarTone {
  if (!item.tone) return 'muted';
  return typeof item.tone === 'function' ? item.tone() : item.tone;
}

function resolveActive(item: StatusBarSlot): boolean {
  if (!item.active) return false;
  return typeof item.active === 'function' ? item.active() : item.active;
}

function toneClass(item: StatusBarSlot): string {
  const tone = resolveTone(item);
  if (tone === 'accent') return 'text-[var(--vs-accent-text,var(--vs-accent))] font-medium';
  if (tone === 'default') return 'text-[var(--vs-text-primary)]';
  return 'text-[var(--vs-text-muted)]';
}
</script>

<template>
  <footer
    data-testid="workspace-status-bar"
    class="vs-glass-ribbon h-[26px] w-full shrink-0 px-2.5 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 bg-[var(--vs-bg-ribbon)] border-t border-[var(--vs-border)] text-[11px] select-none overflow-hidden"
  >
    <!-- Left Zone (100% Slot 6 Driven) -->
    <div data-slot="left" class="flex items-center justify-start gap-2 min-w-0 overflow-hidden">
      <template v-for="item in leftItems" :key="item.id">
        <button
          v-if="item.onClick"
          type="button"
          :aria-label="resolveText(item.title) || resolveText(item.label)"
          :title="resolveText(item.title) || resolveText(item.label)"
          class="inline-flex items-center gap-1 px-1.5 h-[20px] rounded transition-colors cursor-pointer shrink-0"
          :class="
            resolveActive(item)
              ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)] font-medium'
              : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
          "
          @click="item.onClick()"
        >
          <span v-if="item.iconText" class="text-[10.5px] opacity-80">{{ item.iconText }}</span>
          <span class="truncate max-w-[240px]">{{ resolveText(item.label) }}</span>
        </button>
        <span
          v-else
          :title="resolveText(item.title) || resolveText(item.label)"
          class="inline-flex items-center gap-1 truncate max-w-[280px] tabular-nums"
          :class="toneClass(item)"
        >
          <span v-if="item.iconText" class="text-[10.5px] opacity-80">{{ item.iconText }}</span>
          <span class="truncate">{{ resolveText(item.label) }}</span>
        </span>
      </template>
    </div>

    <!-- Center Zone (100% Slot 6 Driven) -->
    <div data-slot="center" class="flex items-center justify-center gap-2 min-w-0 overflow-hidden">
      <template v-for="item in centerItems" :key="item.id">
        <button
          v-if="item.onClick"
          type="button"
          :aria-label="resolveText(item.title) || resolveText(item.label)"
          :title="resolveText(item.title) || resolveText(item.label)"
          class="inline-flex items-center gap-1 px-1.5 h-[20px] rounded transition-colors cursor-pointer shrink-0"
          :class="
            resolveActive(item)
              ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)] font-medium'
              : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
          "
          @click="item.onClick()"
        >
          <span v-if="item.iconText" class="text-[10.5px] opacity-80">{{ item.iconText }}</span>
          <span>{{ resolveText(item.label) }}</span>
        </button>
        <span
          v-else
          :title="resolveText(item.title) || resolveText(item.label)"
          class="inline-flex items-center gap-1 tabular-nums"
          :class="toneClass(item)"
        >
          <span v-if="item.iconText" class="text-[10.5px] opacity-80">{{ item.iconText }}</span>
          <span>{{ resolveText(item.label) }}</span>
        </span>
      </template>
    </div>

    <!-- Right Zone (100% Slot 6 Driven) -->
    <div data-slot="right" class="flex items-center justify-end gap-2.5 min-w-0 overflow-hidden">
      <template v-for="item in rightItems" :key="item.id">
        <button
          v-if="item.onClick"
          type="button"
          :aria-label="resolveText(item.title) || resolveText(item.label)"
          :title="resolveText(item.title) || resolveText(item.label)"
          class="inline-flex items-center gap-1 px-1.5 h-[20px] rounded transition-colors cursor-pointer shrink-0 whitespace-nowrap"
          :class="
            resolveActive(item)
              ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)] font-medium'
              : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
          "
          @click="item.onClick()"
        >
          <span v-if="item.iconText" class="text-[10.5px] opacity-80">{{ item.iconText }}</span>
          <span>{{ resolveText(item.label) }}</span>
        </button>
        <span
          v-else
          :title="resolveText(item.title) || resolveText(item.label)"
          class="inline-flex items-center gap-1 tabular-nums whitespace-nowrap truncate"
          :class="toneClass(item)"
        >
          <span v-if="item.iconText" class="text-[10.5px] opacity-80">{{ item.iconText }}</span>
          <span class="truncate">{{ resolveText(item.label) }}</span>
        </span>
      </template>
    </div>
  </footer>
</template>
