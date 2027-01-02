<script setup lang="ts">
import { FileQuestion, Puzzle } from 'lucide-vue-next';
import { useI18nStore } from '../stores/i18n.store';
import { useShellStore } from '../stores/shell.store';
import type { OpenTab } from '../types';

defineProps<{
  tab: OpenTab;
}>();

const i18n = useI18nStore();
const shell = useShellStore();
</script>

<template>
  <div class="w-full h-full flex flex-col items-center justify-center p-8 text-center">
    <div
      class="w-12 h-12 rounded-[var(--vs-radius-md)] flex items-center justify-center bg-[var(--vs-bg-surface)] border border-[var(--vs-border)] text-[var(--vs-text-muted)] mb-4"
    >
      <FileQuestion :size="22" />
    </div>
    <h3 class="text-[15px] font-semibold text-[var(--vs-text-primary)] max-w-[380px] break-words">
      {{ tab.name }}
    </h3>
    <p class="text-[12.5px] text-[var(--vs-text-muted)] mt-2 max-w-[380px] leading-relaxed">
      {{ i18n.t('viewer.binaryUnsupported') }}
    </p>
    <button
      type="button"
      class="mt-4 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[var(--vs-radius-sm)] text-[12.5px] font-medium border border-[var(--vs-border-strong)] bg-[var(--vs-bg-surface)] text-[var(--vs-text-primary)] hover:bg-[var(--vs-bg-hover)] transition-colors cursor-pointer"
      @click="shell.openSettings('plugins')"
    >
      <Puzzle :size="14" />
      <span>{{ i18n.t('viewer.openPlugins') }}</span>
    </button>
  </div>
</template>
