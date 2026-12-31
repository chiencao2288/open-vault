<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { Search } from 'lucide-vue-next';
import type { CommandItem } from '../../types';
import { useI18nStore } from '../../stores/i18n.store';
import { useShellStore } from '../../stores/shell.store';
import { useVaultStore } from '../../stores/vault.store';

const i18n = useI18nStore();
const shell = useShellStore();
const vault = useVaultStore();

const query = ref('');
const selectedIndex = ref(0);
const inputRef = ref<HTMLInputElement | null>(null);

const filteredCommands = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return vault.allCommands;
  return vault.allCommands.filter(
    (cmd) =>
      cmd.title.toLowerCase().includes(q) || cmd.category.toLowerCase().includes(q)
  );
});

watch(
  () => shell.commandPaletteOpen,
  async (open) => {
    if (open) {
      query.value = '';
      selectedIndex.value = 0;
      await nextTick();
      inputRef.value?.focus();
    }
  }
);

watch(filteredCommands, () => {
  selectedIndex.value = 0;
});

function runCommand(cmd: CommandItem): void {
  shell.commandPaletteOpen = false;
  void cmd.run();
}

function handleKeyDown(event: KeyboardEvent): void {
  const list = filteredCommands.value;
  if (list.length === 0) return;

  if (event.key === 'ArrowDown') {
    event.preventDefault();
    selectedIndex.value = (selectedIndex.value + 1) % list.length;
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    selectedIndex.value = (selectedIndex.value - 1 + list.length) % list.length;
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
      class="fixed inset-0 z-50 flex items-start justify-center pt-[14vh] px-4 bg-black/55"
      @mousedown.self="shell.commandPaletteOpen = false"
    >
      <div
        class="w-full max-w-[540px] rounded-[var(--vs-radius-md)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-elevated)] shadow-2xl overflow-hidden"
      >
        <div class="flex items-center gap-2.5 px-4 py-3 border-b border-[var(--vs-border)]">
          <Search :size="15" class="text-[var(--vs-text-muted)] shrink-0" />
          <input
            ref="inputRef"
            v-model="query"
            type="text"
            :placeholder="i18n.t('overlay.cmdPlaceholder')"
            class="w-full bg-transparent text-[13.5px] text-[var(--vs-text-primary)] placeholder:text-[var(--vs-text-muted)] focus:outline-none"
            @keydown="handleKeyDown"
          />
        </div>

        <div class="max-h-[340px] overflow-y-auto p-1.5">
          <div
            v-if="filteredCommands.length === 0"
            class="py-8 text-center text-[12.5px] text-[var(--vs-text-muted)]"
          >
            {{ i18n.t('overlay.cmdEmpty') }}
          </div>

          <button
            v-for="(cmd, idx) in filteredCommands"
            :key="cmd.id"
            type="button"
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
              <span class="text-[11px] px-1.5 py-0.5 rounded bg-[var(--vs-bg-surface)] text-[var(--vs-text-muted)] shrink-0">
                {{ cmd.category }}
              </span>
              <span class="text-[13px] truncate">{{ cmd.title }}</span>
            </div>
            <span
              v-if="cmd.shortcut"
              class="text-[11px] font-mono text-[var(--vs-text-muted)] shrink-0"
            >
              {{ cmd.shortcut }}
            </span>
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
