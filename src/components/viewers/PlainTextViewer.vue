<script setup lang="ts">
import type { OpenTab } from '../../types';
import { useI18nStore } from '../../stores/i18n.store';

defineProps<{
  tab: OpenTab;
}>();

const emit = defineEmits<{
  (e: 'change', nextContent: string): void;
}>();

const i18n = useI18nStore();

function onInput(event: Event): void {
  const target = event.target as HTMLTextAreaElement;
  emit('change', target.value);
}
</script>

<template>
  <div class="w-full h-full flex flex-col">
    <textarea
      :value="tab.content"
      :placeholder="i18n.t('viewer.textPlaceholder')"
      spellcheck="false"
      class="w-full h-full resize-none bg-transparent text-[var(--vs-text-primary)] placeholder:text-[var(--vs-text-muted)] font-mono text-[13px] leading-relaxed p-6 focus:outline-none select-text"
      @input="onInput"
    />
  </div>
</template>
