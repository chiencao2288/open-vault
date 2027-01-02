<script setup lang="ts">
import { ref } from 'vue';
import { ChevronDown, ChevronRight } from 'lucide-vue-next';

/**
 * Normalized recursive bookmark node extracted from a PDF document's outline tree.
 */
export interface PdfOutlineItem {
  /** Stable tree node identifier for Vue list reconciliation. */
  id: string;
  /** Visible bookmark heading text. */
  title: string;
  /** 1-indexed destination page number, or `null` if the outline item has no page target. */
  pageNumber: number | null;
  /** Whether the PDF outline entry specifies bold styling. */
  bold: boolean;
  /** Whether the PDF outline entry specifies italic styling. */
  italic: boolean;
  /** Nested child bookmark entries. */
  children: PdfOutlineItem[];
}

const props = defineProps<{
  item: PdfOutlineItem;
  depth: number;
  activePage: number;
}>();

const emit = defineEmits<{
  (e: 'navigate', pageNumber: number): void;
}>();

const expanded = ref(props.depth < 2);

function handleClick(): void {
  if (props.item.pageNumber !== null) {
    emit('navigate', props.item.pageNumber);
  } else if (props.item.children.length > 0) {
    expanded.value = !expanded.value;
  }
}
</script>

<template>
  <div>
    <div
      class="group flex items-center gap-1 pr-2 py-1 rounded-[var(--vs-radius-sm)] text-[12px] transition-colors cursor-pointer"
      :class="
        item.pageNumber === activePage
          ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)] font-medium'
          : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
      "
      :style="{ paddingLeft: `${6 + depth * 12}px` }"
      @click="handleClick"
    >
      <button
        v-if="item.children.length > 0"
        type="button"
        class="w-4 h-4 shrink-0 flex items-center justify-center rounded text-[var(--vs-text-muted)] hover:text-[var(--vs-text-primary)] cursor-pointer"
        @click.stop="expanded = !expanded"
      >
        <ChevronDown v-if="expanded" :size="12" />
        <ChevronRight v-else :size="12" />
      </button>
      <span v-else class="w-4 shrink-0" />

      <span
        class="flex-1 min-w-0 truncate"
        :class="[item.bold ? 'font-semibold' : '', item.italic ? 'italic' : '']"
        :title="item.title"
      >
        {{ item.title }}
      </span>

      <span
        v-if="item.pageNumber !== null"
        class="text-[10.5px] font-mono tabular-nums text-[var(--vs-text-muted)] shrink-0"
      >
        {{ item.pageNumber }}
      </span>
    </div>

    <div v-if="expanded && item.children.length > 0" class="mt-0.5 space-y-0.5">
      <PdfOutlineNode
        v-for="child in item.children"
        :key="child.id"
        :item="child"
        :depth="depth + 1"
        :active-page="activePage"
        @navigate="(p) => emit('navigate', p)"
      />
    </div>
  </div>
</template>
