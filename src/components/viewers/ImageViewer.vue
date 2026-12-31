<script setup lang="ts">
import { ref } from 'vue';
import { Code, Image as ImageIcon, RotateCcw, ZoomIn, ZoomOut } from 'lucide-vue-next';
import type { OpenTab } from '../../types';
import { useI18nStore } from '../../stores/i18n.store';

defineProps<{
  tab: OpenTab;
}>();

const emit = defineEmits<{
  (e: 'change', nextContent: string): void;
}>();

const i18n = useI18nStore();
const zoom = ref(100);
const showSvgSource = ref(false);
const loadError = ref(false);

function zoomOut(): void {
  zoom.value = Math.max(25, zoom.value - 25);
}

function zoomIn(): void {
  zoom.value = Math.min(400, zoom.value + 25);
}

function resetZoom(): void {
  zoom.value = 100;
}

function onSvgInput(event: Event): void {
  const target = event.target as HTMLTextAreaElement;
  emit('change', target.value);
}
</script>

<template>
  <div class="w-full h-full flex flex-col overflow-hidden">
    <!-- Image / SVG Zoom Bar -->
    <div
      class="h-[34px] shrink-0 px-4 flex items-center justify-between border-b border-[var(--vs-border)] bg-[var(--vs-bg-surface)] select-none"
    >
      <div class="flex items-center gap-1.5">
        <button
          v-if="!showSvgSource"
          type="button"
          :aria-label="i18n.t('viewer.zoomOut')"
          class="p-1 rounded text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] cursor-pointer"
          @click="zoomOut"
        >
          <ZoomOut :size="14" />
        </button>
        <span
          v-if="!showSvgSource"
          class="text-[11.5px] font-mono tabular-nums text-[var(--vs-text-secondary)] min-w-[44px] text-center"
        >
          {{ zoom }}%
        </span>
        <button
          v-if="!showSvgSource"
          type="button"
          :aria-label="i18n.t('viewer.zoomIn')"
          class="p-1 rounded text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] cursor-pointer"
          @click="zoomIn"
        >
          <ZoomIn :size="14" />
        </button>
        <button
          v-if="!showSvgSource"
          type="button"
          :aria-label="i18n.t('viewer.zoomReset')"
          class="p-1 rounded text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] cursor-pointer"
          @click="resetZoom"
        >
          <RotateCcw :size="13" />
        </button>
        <span v-else class="text-[11.5px] font-medium text-[var(--vs-text-secondary)]">
          {{ i18n.t('viewer.svgSource') }}
        </span>
      </div>

      <button
        v-if="tab.kind === 'svg'"
        type="button"
        class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11.5px] text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] cursor-pointer"
        @click="showSvgSource = !showSvgSource"
      >
        <ImageIcon v-if="showSvgSource" :size="13" />
        <Code v-else :size="13" />
        <span>{{ showSvgSource ? i18n.t('viewer.viewImage') : i18n.t('viewer.viewSvgCode') }}</span>
      </button>
    </div>

    <!-- SVG Source Editor -->
    <textarea
      v-if="tab.kind === 'svg' && showSvgSource"
      :value="tab.content"
      spellcheck="false"
      class="flex-1 w-full resize-none bg-transparent text-[var(--vs-text-primary)] font-mono text-[13px] leading-relaxed p-6 focus:outline-none select-text"
      @input="onSvgInput"
    />

    <!-- Image Canvas -->
    <div
      v-else
      class="flex-1 overflow-auto flex items-center justify-center p-8 bg-[var(--vs-bg-app)]"
    >
      <div v-if="loadError || !tab.binaryUrl" class="text-[13px] text-[var(--vs-text-muted)]">
        {{ i18n.t('viewer.imageError') }}
      </div>
      <img
        v-else
        :src="tab.binaryUrl"
        :alt="tab.name"
        class="max-w-none rounded shadow-md transition-transform duration-150"
        :style="{ transform: `scale(${zoom / 100})`, transformOrigin: 'center center' }"
        @error="loadError = true"
      />
    </div>
  </div>
</template>
