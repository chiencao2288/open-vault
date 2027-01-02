<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { Search, X } from 'lucide-vue-next';
import { commandRegistry, resolveCommandText } from '../../kernel/commandRegistry';
import { useI18nStore } from '../../stores/i18n.store';
import { useShellStore } from '../../stores/shell.store';
import { useVaultStore } from '../../stores/vault.store';
import type { CommandItem } from '../../types';
import { restoreFocusSafe, trapFocusInContainer } from '../focusTrap';

const i18n = useI18nStore();
const shell = useShellStore();
const vault = useVaultStore();

const query = ref('');
const selectedIndex = ref(0);
const dialogRef = ref<HTMLElement | null>(null);
const inputRef = ref<HTMLInputElement | null>(null);
const listRef = ref<HTMLElement | null>(null);
let previouslyFocused: HTMLElement | null = null;
let commandWasExecuted = false;

const filteredCommands = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return vault.allCommands;
  return vault.allCommands.filter((cmd) => {
    const title = resolveCommandText(cmd.title).toLowerCase();
    const category = resolveCommandText(cmd.category).toLowerCase();
    const shortcut = commandRegistry.getEffectiveShortcut(cmd)?.toLowerCase() ?? '';
    return title.includes(q) || category.includes(q) || shortcut.includes(q);
  });
});

const activeOptionId = computed(() => {
  const cmd = filteredCommands.value[selectedIndex.value];
  return cmd ? `vs-cmd-opt-${cmd.id}` : undefined;
});

function scrollSelectedIntoView(): void {
  const container = listRef.value;
  if (!container) return;
  const activeEl = container.children[selectedIndex.value] as HTMLElement | undefined;
  activeEl?.scrollIntoView({ block: 'nearest' });
}

watch(
  () => shell.commandPaletteOpen,
  async (open) => {
    if (open) {
      previouslyFocused = document.activeElement as HTMLElement | null;
      commandWasExecuted = false;
      query.value = '';
      selectedIndex.value = 0;
      await nextTick();
      inputRef.value?.focus();
    } else if (!commandWasExecuted) {
      const target = previouslyFocused;
      previouslyFocused = null;
      await nextTick();
      restoreFocusSafe(target);
    }
  },
  { immediate: true, flush: 'post' }
);

onBeforeUnmount(() => {
  if (!commandWasExecuted) {
    const target = previouslyFocused;
    previouslyFocused = null;
    if (target) {
      queueMicrotask(() => restoreFocusSafe(target));
    }
  }
});

watch(filteredCommands, () => {
  selectedIndex.value = 0;
  listRef.value?.scrollTo({ top: 0 });
});

watch(selectedIndex, async () => {
  await nextTick();
  scrollSelectedIntoView();
});

function runCommand(cmd: CommandItem): void {
  commandWasExecuted = true;
  previouslyFocused = null;
  shell.commandPaletteOpen = false;
  void cmd.run();
}

function handleKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Tab') {
    trapFocusInContainer(dialogRef.value, event);
    return;
  }

  const list = filteredCommands.value;
  if (list.length === 0) return;

  if (event.key === 'ArrowDown') {
    event.preventDefault();
    selectedIndex.value = (selectedIndex.value + 1) % list.length;
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    selectedIndex.value = (selectedIndex.value - 1 + list.length) % list.length;
  } else if (event.key === 'Home' && event.target !== inputRef.value) {
    event.preventDefault();
    selectedIndex.value = 0;
  } else if (event.key === 'End' && event.target !== inputRef.value) {
    event.preventDefault();
    selectedIndex.value = list.length - 1;
  } else if (event.key === 'PageDown') {
    event.preventDefault();
    selectedIndex.value = Math.min(list.length - 1, selectedIndex.value + 6);
  } else if (event.key === 'PageUp') {
    event.preventDefault();
    selectedIndex.value = Math.max(0, selectedIndex.value - 6);
  } else if (event.key === 'Enter') {
    event.preventDefault();
    const target = list[selectedIndex.value];
    if (target) runCommand(target);
  }
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="shell.commandPaletteOpen"
      role="dialog"
      aria-modal="true"
      :aria-label="i18n.t('overlay.cmdAria')"
      class="fixed inset-0 z-[70] flex items-start justify-center pt-[14vh] px-4 bg-[var(--vs-backdrop)]"
      @mousedown.self="shell.commandPaletteOpen = false"
    >
      <div
        ref="dialogRef"
        class="w-full max-w-[540px] rounded-[var(--vs-radius-md)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-elevated)] shadow-2xl overflow-hidden"
        @keydown="handleKeyDown"
      >
        <div
          class="flex items-center gap-2.5 px-4 py-3 border-b border-[var(--vs-border)] focus-within:border-b-[var(--vs-accent)] transition-colors"
        >
          <Search :size="15" class="text-[var(--vs-text-muted)] shrink-0" />
          <input
            ref="inputRef"
            v-model="query"
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-autocomplete="list"
            aria-controls="vs-cmd-listbox"
            :aria-activedescendant="activeOptionId"
            :placeholder="i18n.t('overlay.cmdPlaceholder')"
            class="w-full bg-transparent text-[13.5px] text-[var(--vs-text-primary)] placeholder:text-[var(--vs-text-muted)] focus:outline-none"
          />
          <button
            v-if="query"
            type="button"
            :aria-label="i18n.t('common.clearSearch')"
            :title="i18n.t('common.clearSearch')"
            class="w-5 h-5 rounded flex items-center justify-center text-[var(--vs-text-muted)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] cursor-pointer shrink-0"
            @click="
              query = '';
              inputRef?.focus();
            "
          >
            <X :size="12" />
          </button>
        </div>

        <div
          id="vs-cmd-listbox"
          ref="listRef"
          role="listbox"
          :aria-label="i18n.t('overlay.cmdAria')"
          class="max-h-[min(340px,56vh)] overflow-y-auto p-1.5"
        >
          <div
            v-if="filteredCommands.length === 0"
            class="py-8 text-center text-[12.5px] text-[var(--vs-text-muted)]"
          >
            {{ i18n.t('overlay.cmdEmpty') }}
          </div>

          <button
            v-for="(cmd, idx) in filteredCommands"
            :id="`vs-cmd-opt-${cmd.id}`"
            :key="cmd.id"
            type="button"
            role="option"
            :aria-selected="idx === selectedIndex"
            class="w-full px-3 py-2 rounded-[var(--vs-radius-sm)] flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
            :class="
              idx === selectedIndex
                ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
                : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
            "
            @mouseenter="selectedIndex = idx"
            @click="runCommand(cmd)"
          >
            <div class="min-w-0 flex items-center gap-2">
              <span
                class="text-[11px] px-1.5 py-0.5 rounded bg-[var(--vs-bg-surface)] border border-[var(--vs-border)] text-[var(--vs-text-secondary)] shrink-0"
              >
                {{ resolveCommandText(cmd.category) }}
              </span>
              <span class="text-[13px] truncate">{{ resolveCommandText(cmd.title) }}</span>
            </div>
            <kbd
              v-if="commandRegistry.getEffectiveShortcut(cmd)"
              class="text-[11px] font-mono px-1.5 py-0.5 rounded bg-[var(--vs-bg-surface)] border border-[var(--vs-border)] text-[var(--vs-text-secondary)] shrink-0"
            >
              {{ commandRegistry.getEffectiveShortcut(cmd) }}
            </kbd>
          </button>
        </div>

        <div
          class="px-3.5 py-1.5 border-t border-[var(--vs-border)] bg-[var(--vs-bg-surface)]/70 flex items-center justify-between gap-3 text-[11px] text-[var(--vs-text-muted)] select-none"
        >
          <div class="flex items-center gap-3">
            <span class="inline-flex items-center gap-1">
              <kbd class="font-mono px-1 py-[1px] rounded border border-[var(--vs-border)] bg-[var(--vs-bg-elevated)] text-[10px]">↑↓</kbd>
              <span>{{ i18n.t('overlay.cmdHintNav') }}</span>
            </span>
            <span class="inline-flex items-center gap-1">
              <kbd class="font-mono px-1 py-[1px] rounded border border-[var(--vs-border)] bg-[var(--vs-bg-elevated)] text-[10px]">Enter</kbd>
              <span>{{ i18n.t('overlay.cmdHintRun') }}</span>
            </span>
          </div>
          <span class="inline-flex items-center gap-1">
            <kbd class="font-mono px-1 py-[1px] rounded border border-[var(--vs-border)] bg-[var(--vs-bg-elevated)] text-[10px]">Esc</kbd>
            <span>{{ i18n.t('overlay.cmdHintClose') }}</span>
          </span>
        </div>
      </div>
    </div>
  </Teleport>
</template>
