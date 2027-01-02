<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { useI18nStore, type OpenTab } from '../../core';

const props = defineProps<{
  tab: OpenTab;
}>();

const emit = defineEmits<{
  (e: 'change', nextContent: string): void;
  (e: 'save'): void;
}>();

const i18n = useI18nStore();
const textareaRef = ref<HTMLTextAreaElement | null>(null);
const isComposing = ref(false);

onMounted(() => {
  if (textareaRef.value) {
    textareaRef.value.value = props.tab.content || '';
  }
});

watch(
  () => props.tab.content,
  (nextVal) => {
    const el = textareaRef.value;
    const normalized = nextVal || '';
    if (el && !isComposing.value && el.value !== normalized) {
      const prevStart = el.selectionStart;
      const prevEnd = el.selectionEnd;
      const prevScrollTop = el.scrollTop;
      const hadFocus = document.activeElement === el;
      el.value = normalized;
      if (hadFocus) {
        const clampedStart = Math.min(prevStart, normalized.length);
        const clampedEnd = Math.min(prevEnd, normalized.length);
        el.setSelectionRange(clampedStart, clampedEnd);
      }
      el.scrollTop = prevScrollTop;
    }
  }
);

function handleCompositionStart(): void {
  isComposing.value = true;
}

function handleCompositionEnd(event: CompositionEvent): void {
  isComposing.value = false;
  const target = event.target as HTMLTextAreaElement;
  emit('change', target.value);
}

function handleInput(event: Event): void {
  const inputEvent = event as InputEvent;
  if (isComposing.value || inputEvent.isComposing) return;
  const target = event.target as HTMLTextAreaElement;
  emit('change', target.value);
}

function handleKeyDown(event: KeyboardEvent): void {
  if (isComposing.value || event.isComposing) return;
  if (event.key !== 'Tab') return;

  event.preventDefault();
  const el = event.target as HTMLTextAreaElement;
  const start = el.selectionStart;
  const end = el.selectionEnd;
  const val = el.value;
  const INDENT = '  ';

  if (!event.shiftKey) {
    if (start === end) {
      const next = val.slice(0, start) + INDENT + val.slice(end);
      el.value = next;
      el.setSelectionRange(start + INDENT.length, start + INDENT.length);
      emit('change', next);
      return;
    }

    const blockStart = val.lastIndexOf('\n', start - 1) + 1;
    const effectiveEnd = end > start && val[end - 1] === '\n' ? end - 1 : end;
    const blockEndIdx = val.indexOf('\n', effectiveEnd);
    const blockEnd = blockEndIdx === -1 ? val.length : blockEndIdx;

    const lines = val.slice(blockStart, blockEnd).split('\n');
    const indented = lines.map((line) => `${INDENT}${line}`).join('\n');
    const next = val.slice(0, blockStart) + indented + val.slice(blockEnd);

    const newStart = start + INDENT.length;
    const newEnd = end + lines.length * INDENT.length;
    el.value = next;
    el.setSelectionRange(newStart, newEnd);
    emit('change', next);
    return;
  }

  // Shift+Tab: Outdent single line or multi-line selection
  const blockStart = val.lastIndexOf('\n', start - 1) + 1;
  const effectiveEnd = end > start && val[end - 1] === '\n' ? end - 1 : end;
  const blockEndIdx = val.indexOf('\n', effectiveEnd);
  const blockEnd = blockEndIdx === -1 ? val.length : blockEndIdx;

  const lines = val.slice(blockStart, blockEnd).split('\n');
  let removedFirst = 0;
  let totalRemoved = 0;

  const outdentedLines = lines.map((line, idx) => {
    let removeCount = 0;
    if (line.startsWith(INDENT)) {
      removeCount = INDENT.length;
    } else if (line.startsWith('\t') || line.startsWith(' ')) {
      removeCount = 1;
    }
    if (idx === 0) removedFirst = removeCount;
    totalRemoved += removeCount;
    return line.slice(removeCount);
  });

  if (totalRemoved === 0) return;

  const next = val.slice(0, blockStart) + outdentedLines.join('\n') + val.slice(blockEnd);
  const newStart = Math.max(blockStart, start - removedFirst);
  const newEnd = Math.max(newStart, end - totalRemoved);
  el.value = next;
  el.setSelectionRange(newStart, newEnd);
  emit('change', next);
}
</script>

<template>
  <div class="w-full h-full flex flex-col">
    <textarea
      ref="textareaRef"
      :placeholder="i18n.t('viewer.textPlaceholder')"
      spellcheck="false"
      class="w-full h-full resize-none bg-transparent text-[var(--vs-text-primary)] placeholder:text-[var(--vs-text-muted)] font-mono text-[13px] leading-relaxed p-6 focus:outline-none select-text"
      @compositionstart="handleCompositionStart"
      @compositionend="handleCompositionEnd"
      @input="handleInput"
      @keydown="handleKeyDown"
    />
  </div>
</template>
