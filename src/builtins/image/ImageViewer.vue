<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import {
  Code,
  Image as ImageIcon,
  Maximize2,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from 'lucide-vue-next';
import { useI18nStore, type OpenTab } from '../../core';
import { sanitizeSvgForPreview } from './svgSanitizer';

const MIN_ZOOM = 10;
const MAX_ZOOM = 800;

const props = defineProps<{
  tab: OpenTab;
}>();

const emit = defineEmits<{
  (e: 'change', nextContent: string): void;
  (e: 'save'): void;
}>();

const i18n = useI18nStore();

const viewportRef = ref<HTMLDivElement | null>(null);
const textareaRef = ref<HTMLTextAreaElement | null>(null);

const zoom = ref(100);
const showSvgSource = ref(false);
const loadError = ref(false);
const naturalWidth = ref(0);
const naturalHeight = ref(0);

// Live temporary Blob URL for previewing unsaved SVG edits immediately
let liveSvgBlobUrl: string | null = null;
const liveSvgUrlRef = ref<string | null>(null);

const fitToWindowLabel = computed(() =>
  i18n.lang === 'vi' ? 'Vừa khung cửa sổ' : 'Fit to window'
);

const activeImageSrc = computed<string>(() => {
  if (props.tab.kind === 'svg') {
    if (liveSvgUrlRef.value) return liveSvgUrlRef.value;
    if (props.tab.content.trim().length === 0 && props.tab.isDirty) return '';
  }
  return props.tab.binaryUrl || '';
});

/**
 * Computes explicit pixel dimensions on the inner wrapper (`margin: auto` inside an
 * `overflow-auto flex` stage) so images larger than the viewport overflow strictly
 * into positive scrollable coordinates instead of clipping past the top/left edges.
 */
const scaledWrapperStyle = computed<Record<string, string>>(() => {
  if (naturalWidth.value <= 0 || naturalHeight.value <= 0) {
    return {};
  }
  const factor = zoom.value / 100;
  const w = Math.max(1, Math.round(naturalWidth.value * factor));
  const h = Math.max(1, Math.round(naturalHeight.value * factor));
  return {
    width: `${w}px`,
    height: `${h}px`,
  };
});

function revokeLiveSvgUrl(): void {
  if (liveSvgBlobUrl) {
    URL.revokeObjectURL(liveSvgBlobUrl);
    liveSvgBlobUrl = null;
  }
  liveSvgUrlRef.value = null;
}

function refreshLiveSvgUrl(): void {
  if (props.tab.kind === 'svg' && props.tab.content.trim().length > 0) {
    const safeSvg = sanitizeSvgForPreview(props.tab.content);
    const blob = new Blob([safeSvg], { type: 'image/svg+xml;charset=utf-8' });
    const nextUrl = URL.createObjectURL(blob);
    if (liveSvgBlobUrl) {
      URL.revokeObjectURL(liveSvgBlobUrl);
    }
    liveSvgBlobUrl = nextUrl;
    liveSvgUrlRef.value = nextUrl;
  } else {
    revokeLiveSvgUrl();
  }
}

function clampZoom(value: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(value)));
}

function zoomOut(): void {
  const step = zoom.value <= 100 ? 15 : 25;
  zoom.value = clampZoom(zoom.value - step);
}

function zoomIn(): void {
  const step = zoom.value < 100 ? 15 : 25;
  zoom.value = clampZoom(zoom.value + step);
}

function resetZoom(): void {
  zoom.value = 100;
}

function fitToWindow(): void {
  const viewport = viewportRef.value;
  if (!viewport || naturalWidth.value <= 0 || naturalHeight.value <= 0) return;
  const availW = Math.max(64, viewport.clientWidth - 48);
  const availH = Math.max(64, viewport.clientHeight - 48);
  const ratio = Math.min(availW / naturalWidth.value, availH / naturalHeight.value);
  zoom.value = clampZoom(ratio * 100);
}

function handleWheel(event: WheelEvent): void {
  if (!event.ctrlKey && !event.metaKey) return;
  event.preventDefault();
  const multiplier = event.deltaY < 0 ? 1.12 : 1 / 1.12;
  const next = clampZoom(zoom.value * multiplier);
  if (next === zoom.value) {
    zoom.value = clampZoom(zoom.value + (event.deltaY < 0 ? 5 : -5));
  } else {
    zoom.value = next;
  }
}

function handleImageLoad(event: Event): void {
  const img = event.target as HTMLImageElement | null;
  if (!img) return;
  loadError.value = false;
  const w = img.naturalWidth || img.width || 300;
  const h = img.naturalHeight || img.height || 150;
  naturalWidth.value = w;
  naturalHeight.value = h;
}

function handleImageError(): void {
  loadError.value = true;
}

function toggleSvgView(): void {
  const nextShowSource = !showSvgSource.value;
  showSvgSource.value = nextShowSource;
  if (!nextShowSource) {
    loadError.value = false;
    refreshLiveSvgUrl();
  }
}

const isSvgComposing = ref(false);

function onSvgCompositionStart(): void {
  isSvgComposing.value = true;
}

function onSvgCompositionEnd(event: CompositionEvent): void {
  isSvgComposing.value = false;
  const target = event.target as HTMLTextAreaElement;
  emit('change', target.value);
}

function onSvgInput(event: Event): void {
  const inputEvent = event as InputEvent;
  if (isSvgComposing.value || inputEvent.isComposing) return;
  const target = event.target as HTMLTextAreaElement;
  emit('change', target.value);
}

function onSvgKeydown(event: KeyboardEvent): void {
  if (event.isComposing || event.keyCode === 229) return;

  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    emit('save');
    return;
  }

  if (event.key === 'Tab') {
    event.preventDefault();
    const el = event.target as HTMLTextAreaElement | null;
    if (!el) return;

    const start = el.selectionStart;
    const end = el.selectionEnd;
    const value = el.value;

    if (event.shiftKey && start === end) {
      const lineStart = value.lastIndexOf('\n', start - 1) + 1;
      const linePrefix = value.slice(lineStart, start);
      const removeLen = linePrefix.startsWith('  ') ? 2 : linePrefix.startsWith('\t') ? 1 : 0;
      if (removeLen > 0) {
        const nextVal = value.slice(0, lineStart) + value.slice(lineStart + removeLen);
        const nextPos = Math.max(lineStart, start - removeLen);
        emit('change', nextVal);
        void nextTick(() => {
          if (textareaRef.value) {
            textareaRef.value.selectionStart = nextPos;
            textareaRef.value.selectionEnd = nextPos;
          }
        });
      }
      return;
    }

    const indent = '  ';
    const nextVal = value.slice(0, start) + indent + value.slice(end);
    const nextPos = start + indent.length;
    emit('change', nextVal);
    void nextTick(() => {
      if (textareaRef.value) {
        textareaRef.value.selectionStart = nextPos;
        textareaRef.value.selectionEnd = nextPos;
      }
    });
  }
}

watch(
  () => props.tab.path,
  () => {
    loadError.value = false;
    naturalWidth.value = 0;
    naturalHeight.value = 0;
    zoom.value = 100;
    showSvgSource.value = false;
    refreshLiveSvgUrl();
  }
);

watch(
  [() => props.tab.binaryUrl, () => props.tab.content],
  () => {
    loadError.value = false;
    if (props.tab.kind === 'svg' && !showSvgSource.value) {
      refreshLiveSvgUrl();
    }
  },
  { immediate: true }
);

onBeforeUnmount(() => {
  revokeLiveSvgUrl();
});
</script>

<template>
  <div class="w-full h-full flex flex-col overflow-hidden bg-[var(--vs-bg-app)]">
    <!-- Image / SVG Toolbar -->
    <div
      class="h-[34px] shrink-0 px-3 flex items-center justify-between gap-2 border-b border-[var(--vs-border)] bg-[var(--vs-bg-surface)] select-none"
    >
      <div class="flex items-center gap-1">
        <template v-if="!showSvgSource">
          <button
            type="button"
            :disabled="zoom <= MIN_ZOOM"
            :aria-label="i18n.t('viewer.zoomOut')"
            :title="i18n.t('viewer.zoomOut')"
            class="w-6 h-6 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            @click="zoomOut"
          >
            <ZoomOut :size="14" />
          </button>

          <button
            type="button"
            :title="i18n.t('viewer.zoomReset')"
            class="min-w-[46px] h-[22px] px-1.5 rounded-[var(--vs-radius-sm)] text-[11.5px] font-mono tabular-nums text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] cursor-pointer"
            @click="resetZoom"
          >
            {{ zoom }}%
          </button>

          <button
            type="button"
            :disabled="zoom >= MAX_ZOOM"
            :aria-label="i18n.t('viewer.zoomIn')"
            :title="i18n.t('viewer.zoomIn')"
            class="w-6 h-6 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            @click="zoomIn"
          >
            <ZoomIn :size="14" />
          </button>

          <div class="w-px h-3.5 bg-[var(--vs-border)] mx-1" />

          <button
            type="button"
            :aria-label="i18n.t('viewer.zoomReset')"
            :title="i18n.t('viewer.zoomReset')"
            class="w-6 h-6 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] cursor-pointer"
            @click="resetZoom"
          >
            <RotateCcw :size="13" />
          </button>

          <button
            type="button"
            :disabled="naturalWidth <= 0 || naturalHeight <= 0"
            :aria-label="fitToWindowLabel"
            :title="fitToWindowLabel"
            class="w-6 h-6 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            @click="fitToWindow"
          >
            <Maximize2 :size="13" />
          </button>

          <span
            v-if="naturalWidth > 0 && naturalHeight > 0"
            class="ml-2 text-[11px] font-mono tabular-nums text-[var(--vs-text-muted)]"
          >
            {{ naturalWidth }} × {{ naturalHeight }}
          </span>
        </template>

        <span v-else class="text-[11.5px] font-medium text-[var(--vs-text-secondary)]">
          {{ i18n.t('viewer.svgSource') }}
        </span>
      </div>

      <button
        v-if="tab.kind === 'svg'"
        type="button"
        class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[var(--vs-radius-sm)] text-[11.5px] text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] cursor-pointer"
        @click="toggleSvgView"
      >
        <ImageIcon v-if="showSvgSource" :size="13" />
        <Code v-else :size="13" />
        <span>{{ showSvgSource ? i18n.t('viewer.viewImage') : i18n.t('viewer.viewSvgCode') }}</span>
      </button>
    </div>

    <!-- SVG Source Editor -->
    <textarea
      v-if="tab.kind === 'svg' && showSvgSource"
      ref="textareaRef"
      :value="tab.content"
      spellcheck="false"
      data-selectable="true"
      class="flex-1 w-full resize-none bg-transparent text-[var(--vs-text-primary)] font-mono text-[13px] leading-relaxed p-6 focus:outline-none select-text"
      @compositionstart="onSvgCompositionStart"
      @compositionend="onSvgCompositionEnd"
      @input="onSvgInput"
      @keydown="onSvgKeydown"
    />

    <!-- Scrollable Image Canvas (margin: auto avoids top/left negative overflow clipping) -->
    <div
      v-else
      ref="viewportRef"
      class="flex-1 min-h-0 overflow-auto flex p-6 bg-[var(--vs-bg-app)]"
      @wheel="handleWheel"
    >
      <div
        v-if="loadError || !activeImageSrc"
        class="m-auto text-[13px] text-[var(--vs-text-muted)]"
      >
        {{ i18n.t('viewer.imageError') }}
      </div>

      <div
        v-else
        class="m-auto shrink-0 flex items-center justify-center"
        :style="scaledWrapperStyle"
      >
        <img
          :src="activeImageSrc"
          :alt="tab.name"
          draggable="false"
          class="block max-w-none rounded shadow-md select-none"
          :class="naturalWidth > 0 && naturalHeight > 0 ? 'w-full h-full object-contain' : ''"
          @load="handleImageLoad"
          @error="handleImageError"
        />
      </div>
    </div>
  </div>
</template>
