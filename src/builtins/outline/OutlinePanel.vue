<script setup lang="ts">
import { computed } from 'vue';
import { useI18nStore, useTabsStore } from '../../core';
import { extractMarkdownOutline, type OutlineHeading } from '../markdown/parser/outline';

const i18n = useI18nStore();
const tabs = useTabsStore();

const activeTab = computed(() => tabs.activeTab);

const outlineItems = computed<OutlineHeading[]>(() => {
  if (!activeTab.value || activeTab.value.kind !== 'markdown') return [];
  return extractMarkdownOutline(activeTab.value.content || '');
});

function scrollTextareaToLine(path: string, targetLine: number): boolean {
  const editors = Array.from(
    document.querySelectorAll<HTMLTextAreaElement>('textarea[data-vs-md-editor="true"]')
  );
  const textarea =
    editors.find((el) => el.getAttribute('data-vs-editor-path') === path) ?? editors[0];
  if (!textarea || textarea.offsetParent === null) return false;

  const lines = textarea.value.split('\n');
  const clampedIdx = Math.max(0, Math.min(lines.length - 1, targetLine - 1));
  let charOffset = 0;
  for (let i = 0; i < clampedIdx; i++) {
    charOffset += lines[i].length + 1;
  }

  textarea.focus();
  textarea.setSelectionRange(charOffset, charOffset);

  const style = window.getComputedStyle(textarea);
  const parsedLineHeight = parseFloat(style.lineHeight);
  const fontSize = parseFloat(style.fontSize) || 13.5;
  const lineHeight = Number.isFinite(parsedLineHeight) ? parsedLineHeight : fontSize * 1.625;
  const targetScrollTop = Math.max(0, clampedIdx * lineHeight - 24);
  textarea.scrollTo({ top: targetScrollTop, behavior: 'smooth' });
  return true;
}

function findActivePreviewRoot(path: string): ParentNode {
  const previews = Array.from(
    document.querySelectorAll<HTMLElement>('[data-vs-preview-path]')
  );
  const matched = previews.find(
    (el) => el.getAttribute('data-vs-preview-path') === path && el.offsetParent !== null
  );
  return matched ?? document;
}

function scrollPreviewToHeading(path: string, item: OutlineHeading): boolean {
  const root = findActivePreviewRoot(path);
  const byLine = Array.from(
    root.querySelectorAll<HTMLElement>(`[data-vs-heading-line="${item.line}"]`)
  ).find((el) => el.offsetParent !== null);

  if (byLine) {
    byLine.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return true;
  }

  const byText = Array.from(root.querySelectorAll<HTMLElement>('[data-vs-heading]')).find(
    (el) => el.offsetParent !== null && el.getAttribute('data-vs-heading') === item.text
  );
  if (byText) {
    byText.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return true;
  }
  return false;
}

function jumpToHeading(item: OutlineHeading): void {
  const tab = activeTab.value;
  if (!tab) return;

  if (tab.mdMode === 'write') {
    scrollTextareaToLine(tab.path, item.line);
    return;
  }

  if (tab.mdMode === 'split') {
    scrollPreviewToHeading(tab.path, item);
    scrollTextareaToLine(tab.path, item.line);
    return;
  }

  scrollPreviewToHeading(tab.path, item);
}
</script>

<template>
  <div class="w-full h-full overflow-y-auto p-3 select-none">
    <div
      v-if="!activeTab || activeTab.kind === 'virtual'"
      class="py-8 text-center text-[12px] text-[var(--vs-text-muted)]"
    >
      {{ i18n.t('rightPanel.noFileOpen') }}
    </div>

    <div
      v-else-if="outlineItems.length === 0"
      class="py-6 text-center text-[12px] text-[var(--vs-text-muted)]"
    >
      {{ i18n.t('rightPanel.outlineEmpty') }}
    </div>

    <ul v-else class="space-y-0.5">
      <li v-for="(item, idx) in outlineItems" :key="`${item.line}-${idx}`">
        <button
          type="button"
          :title="item.text"
          class="w-full text-left py-1.5 pr-2 rounded-[var(--vs-radius-sm)] text-[12.5px] text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors truncate cursor-pointer"
          :style="{ paddingLeft: `${8 + (item.level - 1) * 12}px` }"
          @click="jumpToHeading(item)"
        >
          {{ item.text }}
        </button>
      </li>
    </ul>
  </div>
</template>
