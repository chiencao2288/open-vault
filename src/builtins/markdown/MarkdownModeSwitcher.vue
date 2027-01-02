<script setup lang="ts">
import { computed } from 'vue';
import { BookOpen, Columns2, PenLine } from 'lucide-vue-next';
import {
  useI18nStore,
  useTabsStore,
  type MarkdownViewMode,
  type OpenTab,
} from '../../core';

const props = defineProps<{
  tab?: OpenTab | null;
}>();

const i18n = useI18nStore();
const tabs = useTabsStore();

const activeTab = computed(() => props.tab ?? tabs.activeTab);

const modes = computed<
  Array<{ id: MarkdownViewMode; label: string; icon: typeof PenLine }>
>(() => [
  { id: 'write', label: i18n.t('canvas.modeWrite'), icon: PenLine },
  { id: 'split', label: i18n.t('canvas.modeSplit'), icon: Columns2 },
  { id: 'read', label: i18n.t('canvas.modeRead'), icon: BookOpen },
]);

function selectMode(mode: MarkdownViewMode): void {
  if (!activeTab.value) return;
  tabs.setMarkdownMode(activeTab.value.path, mode);
}
</script>

<template>
  <div
    v-if="activeTab"
    role="group"
    aria-label="Markdown view mode"
    data-testid="markdown-mode-switcher"
    class="inline-flex items-center p-[2px] rounded-[var(--vs-radius-sm)] bg-[var(--vs-bg-surface)] border border-[var(--vs-border)] select-none"
  >
    <button
      v-for="mode in modes"
      :key="mode.id"
      type="button"
      :aria-pressed="activeTab.mdMode === mode.id"
      :title="mode.label"
      class="inline-flex items-center gap-1 h-[20px] px-2 rounded-[3px] text-[11px] font-medium transition-colors cursor-pointer"
      :class="
        activeTab.mdMode === mode.id
          ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)] shadow-2xs'
          : 'text-[var(--vs-text-muted)] hover:text-[var(--vs-text-primary)] hover:bg-[var(--vs-bg-hover)]/60'
      "
      @click="selectMode(mode.id)"
    >
      <component :is="mode.icon" :size="11.5" class="shrink-0" />
      <span>{{ mode.label }}</span>
    </button>
  </div>
</template>
