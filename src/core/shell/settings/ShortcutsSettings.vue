<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { Keyboard, RotateCcw, Search, X } from 'lucide-vue-next';
import {
  commandRegistry,
  formatKeyboardEventShortcut,
  resolveCommandText,
} from '../../kernel/commandRegistry';
import { useI18nStore } from '../../stores/i18n.store';
import { useVaultStore } from '../../stores/vault.store';
import type { CommandItem } from '../../types';

const i18n = useI18nStore();
const vault = useVaultStore();

const search = ref('');
const recordingCmdId = ref<string | null>(null);

interface CommandRow {
  cmd: CommandItem;
  title: string;
  category: string;
  effectiveShortcut: string | undefined;
  defaultShortcut: string | undefined;
  isCustomized: boolean;
}

const rows = computed<CommandRow[]>(() => {
  const q = search.value.trim().toLowerCase();
  const overrides = commandRegistry.shortcutOverrides.value;
  return vault.allCommands
    .map((cmd) => {
      const title = resolveCommandText(cmd.title);
      const category = resolveCommandText(cmd.category);
      const effectiveShortcut = commandRegistry.getEffectiveShortcut(cmd);
      const isCustomized = Object.prototype.hasOwnProperty.call(overrides, cmd.id);
      return {
        cmd,
        title,
        category,
        effectiveShortcut,
        defaultShortcut: cmd.shortcut || undefined,
        isCustomized,
      };
    })
    .filter((row) => {
      if (!q) return true;
      return (
        row.title.toLowerCase().includes(q) ||
        row.category.toLowerCase().includes(q) ||
        (row.effectiveShortcut && row.effectiveShortcut.toLowerCase().includes(q))
      );
    });
});

const shortcutUsageCounts = computed<Map<string, number>>(() => {
  const counts = new Map<string, number>();
  for (const cmd of vault.allCommands) {
    const sc = commandRegistry.getEffectiveShortcut(cmd)?.toLowerCase();
    if (sc) counts.set(sc, (counts.get(sc) ?? 0) + 1);
  }
  return counts;
});

const hasAnyOverride = computed(
  () => Object.keys(commandRegistry.shortcutOverrides.value).length > 0
);

function isConflict(shortcut?: string): boolean {
  if (!shortcut) return false;
  return (shortcutUsageCounts.value.get(shortcut.toLowerCase()) ?? 0) > 1;
}

function onCapturePointerDown(event: MouseEvent): void {
  if (!recordingCmdId.value) return;
  const target = event.target instanceof Element ? event.target : null;
  if (target?.closest(`[data-shortcut-recorder="${CSS.escape(recordingCmdId.value)}"]`)) {
    return;
  }
  stopRecording();
}

function stopRecording(): void {
  recordingCmdId.value = null;
  commandRegistry.isRecordingShortcut.value = false;
  window.removeEventListener('keydown', onCaptureKeyDown, true);
  window.removeEventListener('mousedown', onCapturePointerDown, true);
  window.removeEventListener('blur', stopRecording);
}

function onCaptureKeyDown(event: KeyboardEvent): void {
  if (!recordingCmdId.value) return;
  event.preventDefault();
  event.stopPropagation();
  event.stopImmediatePropagation();

  if (event.key === 'Escape') {
    stopRecording();
    return;
  }

  if (
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    (event.key === 'Backspace' || event.key === 'Delete')
  ) {
    const targetId = recordingCmdId.value;
    stopRecording();
    void vault.setCommandShortcut(targetId, '');
    return;
  }

  const formatted = formatKeyboardEventShortcut(event);
  if (!formatted) return;

  const targetId = recordingCmdId.value;
  stopRecording();
  void vault.setCommandShortcut(targetId, formatted);
}

function startRecording(commandId: string): void {
  if (recordingCmdId.value === commandId) {
    stopRecording();
    return;
  }
  stopRecording();
  recordingCmdId.value = commandId;
  commandRegistry.isRecordingShortcut.value = true;
  window.addEventListener('keydown', onCaptureKeyDown, true);
  window.addEventListener('mousedown', onCapturePointerDown, true);
  window.addEventListener('blur', stopRecording);
}

function clearShortcut(commandId: string): void {
  stopRecording();
  void vault.setCommandShortcut(commandId, '');
}

function resetShortcut(commandId: string): void {
  stopRecording();
  void vault.setCommandShortcut(commandId, null);
}

function resetAll(): void {
  stopRecording();
  void vault.resetAllShortcuts();
}

onBeforeUnmount(() => {
  stopRecording();
});
</script>

<template>
  <div class="h-full min-h-0 flex flex-col overflow-hidden">
    <!-- PINNED TOP HEADER: Search, Reset & Hint -->
    <div
      class="shrink-0 px-5 sm:px-6 pt-4 pb-3 border-b border-[var(--vs-border)] bg-[var(--vs-bg-app)] space-y-2.5 select-none"
    >
      <div class="flex flex-wrap items-center justify-between gap-2.5">
        <div class="relative flex-1 min-w-[200px]">
          <Search
            :size="14"
            class="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--vs-text-muted)]"
          />
          <input
            v-model="search"
            type="text"
            :aria-label="i18n.t('shortcuts.searchPlaceholder')"
            :placeholder="i18n.t('shortcuts.searchPlaceholder')"
            class="w-full pl-8 pr-7 py-1.5 rounded-[var(--vs-radius-sm)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-input)] text-[12.5px] text-[var(--vs-text-primary)] placeholder:text-[var(--vs-text-muted)] focus:outline-none focus:border-[var(--vs-accent)]"
          />
          <button
            v-if="search"
            type="button"
            :aria-label="i18n.t('common.clearSearch')"
            :title="i18n.t('common.clearSearch')"
            class="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--vs-text-muted)] hover:text-[var(--vs-text-primary)] cursor-pointer"
            @click="search = ''"
          >
            <X :size="12" />
          </button>
        </div>

        <button
          type="button"
          :disabled="!hasAnyOverride"
          class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--vs-radius-sm)] text-[12px] border border-[var(--vs-border-strong)] text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
          @click="resetAll"
        >
          <RotateCcw :size="13" />
          <span>{{ i18n.t('shortcuts.resetAllBtn') }}</span>
        </button>
      </div>

      <p class="text-[11.5px] text-[var(--vs-text-muted)]">
        {{ i18n.t('shortcuts.helpFooter') }}
      </p>
    </div>

    <!-- SCROLLABLE COMMAND SHORTCUT LIST -->
    <div class="flex-1 min-h-0 overflow-y-auto px-5 sm:px-6 py-4">
      <div
        v-if="rows.length === 0"
        class="p-8 rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] text-center text-[12.5px] text-[var(--vs-text-muted)]"
      >
        {{ i18n.t('shortcuts.empty') }}
      </div>

      <div
        v-else
        class="rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] divide-y divide-[var(--vs-border)]"
      >
        <div
          v-for="row in rows"
          :key="row.cmd.id"
          class="px-3.5 py-2.5 flex items-center justify-between gap-3 hover:bg-[var(--vs-bg-hover)]/45 transition-colors"
        >
          <div class="min-w-0 flex-1 flex items-center gap-2">
            <span
              class="text-[10.5px] px-1.5 py-0.5 rounded bg-[var(--vs-bg-elevated)] border border-[var(--vs-border)] text-[var(--vs-text-muted)] shrink-0"
            >
              {{ row.category }}
            </span>
            <span class="text-[12.5px] font-medium text-[var(--vs-text-primary)] truncate">
              {{ row.title }}
            </span>
            <span
              v-if="row.isCustomized"
              class="text-[10px] px-1.5 py-0.5 rounded bg-[var(--vs-accent-subtle)] text-[var(--vs-accent-text,var(--vs-accent))] font-medium shrink-0"
            >
              {{ i18n.t('shortcuts.customBadge') }}
            </span>
            <span
              v-if="isConflict(row.effectiveShortcut)"
              class="text-[10px] px-1.5 py-0.5 rounded bg-[var(--vs-warning-subtle)] text-[var(--vs-warning)] font-medium shrink-0"
            >
              {{ i18n.t('shortcuts.conflictBadge') }}
            </span>
          </div>

          <div class="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              :data-shortcut-recorder="row.cmd.id"
              :aria-label="`${row.title}: ${row.effectiveShortcut || i18n.t('shortcuts.unbound')}`"
              :title="i18n.t('shortcuts.clickToEdit')"
              :aria-pressed="recordingCmdId === row.cmd.id"
              aria-live="polite"
              class="min-w-[110px] h-7 px-2.5 rounded-[var(--vs-radius-sm)] border text-[11.5px] font-mono inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              :class="
                recordingCmdId === row.cmd.id
                  ? 'border-[var(--vs-accent)] bg-[var(--vs-accent-subtle)] text-[var(--vs-accent-text,var(--vs-accent))] ring-2 ring-[var(--vs-accent)]/30'
                  : row.effectiveShortcut
                    ? 'border-[var(--vs-border-strong)] bg-[var(--vs-bg-elevated)] text-[var(--vs-text-primary)] hover:border-[var(--vs-accent)]'
                    : 'border-dashed border-[var(--vs-border-strong)] bg-transparent text-[var(--vs-text-muted)] hover:border-[var(--vs-accent)] hover:text-[var(--vs-text-primary)]'
              "
              @click="startRecording(row.cmd.id)"
            >
              <Keyboard v-if="recordingCmdId === row.cmd.id" :size="12" />
              <span>
                {{
                  recordingCmdId === row.cmd.id
                    ? i18n.t('shortcuts.recordHint')
                    : row.effectiveShortcut || i18n.t('shortcuts.unbound')
                }}
              </span>
            </button>

            <button
              v-if="row.isCustomized"
              type="button"
              :title="i18n.t('shortcuts.resetBtn')"
              :aria-label="`${i18n.t('shortcuts.resetBtn')} — ${row.title}`"
              class="w-7 h-7 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-muted)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] cursor-pointer"
              @click="resetShortcut(row.cmd.id)"
            >
              <RotateCcw :size="12" />
            </button>

            <button
              v-if="row.effectiveShortcut"
              type="button"
              :title="i18n.t('shortcuts.clearBtn')"
              :aria-label="`${i18n.t('shortcuts.clearBtn')} — ${row.title}`"
              class="w-7 h-7 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-muted)] hover:bg-[var(--vs-danger-subtle)] hover:text-[var(--vs-danger)] transition-colors cursor-pointer"
              @click="clearShortcut(row.cmd.id)"
            >
              <X :size="12" />
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
