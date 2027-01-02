<script setup lang="ts">
import { ref } from 'vue';
import {
  Clock,
  FolderOpen,
  FolderPlus,
  FolderUp,
  Layers,
  Settings,
  Trash2,
  X,
} from 'lucide-vue-next';
import { useI18nStore } from '../stores/i18n.store';
import { useShellStore } from '../stores/shell.store';
import { useVaultStore } from '../stores/vault.store';
import type { RecentVaultEntry } from '../types';

const props = withDefaults(
  defineProps<{
    /** When `true`, renders inside an in-window Vault Switcher modal overlay. */
    modal?: boolean;
  }>(),
  {
    modal: false,
  }
);

const i18n = useI18nStore();
const shell = useShellStore();
const vault = useVaultStore();

const folderInputRef = ref<HTMLInputElement | null>(null);

function formatRelativeTime(timestamp: number): string {
  const diffMin = Math.floor((Date.now() - timestamp) / 60000);
  if (diffMin < 1) return i18n.t('time.justNow');
  if (diffMin < 60) return i18n.t('time.minutesAgo', { n: diffMin });
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return i18n.t('time.hoursAgo', { n: diffHr });
  return i18n.t('time.daysAgo', { n: Math.floor(diffHr / 24) });
}

function handleFolderFallbackChange(event: Event): void {
  const input = event.target as HTMLInputElement;
  if (input.files && input.files.length > 0) {
    void vault.importFolderFallback(input.files);
  }
  input.value = '';
}

function handleReopen(entry: RecentVaultEntry): void {
  void vault.reopenVault(entry);
}
</script>

<template>
  <div
    class="relative w-full text-[var(--vs-text-primary)]"
    :class="props.modal ? 'mx-auto max-w-[800px]' : 'h-full bg-[var(--vs-bg-app)] overflow-hidden'"
  >
    <input
      ref="folderInputRef"
      type="file"
      webkitdirectory
      multiple
      class="hidden"
      @change="handleFolderFallbackChange"
    />

    <div
      class="grid grid-cols-1 w-full overflow-hidden"
      :class="
        props.modal
          ? 'sm:grid-cols-[270px_1fr] max-w-[800px] min-h-[420px] max-h-[calc(100vh-32px)] rounded-[var(--vs-radius-lg)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-sidebar)] shadow-2xl'
          : 'sm:grid-cols-[300px_1fr] h-full bg-[var(--vs-bg-app)]'
      "
    >
      <!-- Left: Recent Vaults -->
      <aside
        class="flex flex-col min-h-0 bg-[var(--vs-bg-ribbon)] p-5 border-b sm:border-b-0 sm:border-r border-[var(--vs-border)]"
      >
        <div class="flex items-center gap-2 mb-3 shrink-0">
          <Clock :size="13" class="text-[var(--vs-text-muted)]" />
          <h2 class="text-[11px] font-semibold uppercase tracking-wider text-[var(--vs-text-muted)]">
            {{ i18n.t('launcher.recentTitle') }}
          </h2>
        </div>

        <div
          v-if="vault.recentVaults.length === 0"
          class="flex-1 flex flex-col items-center justify-center gap-2.5 px-4 text-center"
        >
          <div
            class="w-9 h-9 rounded-full flex items-center justify-center bg-[var(--vs-bg-surface)] border border-[var(--vs-border)] text-[var(--vs-text-muted)]"
          >
            <FolderOpen :size="16" />
          </div>
          <p class="text-[12px] leading-relaxed text-[var(--vs-text-muted)] max-w-[200px]">
            {{ i18n.t('launcher.recentEmpty') }}
          </p>
        </div>

        <ul v-else class="flex-1 min-h-0 space-y-1 overflow-y-auto pr-0.5">
          <li
            v-for="entry in vault.recentVaults"
            :key="entry.id"
            class="group flex items-center justify-between gap-1 rounded-[var(--vs-radius-sm)] px-2.5 py-2 hover:bg-[var(--vs-bg-hover)] transition-colors"
            :class="
              vault.session?.id === entry.id
                ? 'bg-[var(--vs-bg-active)] border-l-2 border-l-[var(--vs-accent)]'
                : ''
            "
          >
            <button
              type="button"
              :aria-current="vault.session?.id === entry.id ? 'true' : undefined"
              class="min-w-0 flex-1 text-left cursor-pointer"
              @click="handleReopen(entry)"
            >
              <div class="flex items-center gap-1.5 min-w-0">
                <span class="text-[13px] font-medium truncate text-[var(--vs-text-primary)]">
                  {{ entry.name }}
                </span>
                <span
                  v-if="vault.session?.id === entry.id"
                  class="shrink-0 text-[10px] font-medium px-1.5 py-0.5 rounded bg-[var(--vs-accent-subtle)] text-[var(--vs-accent-text,var(--vs-accent))]"
                >
                  {{ i18n.t('launcher.currentBadge') }}
                </span>
              </div>
              <div class="text-[11px] truncate text-[var(--vs-text-muted)] mt-0.5">
                {{ formatRelativeTime(entry.lastOpenedAt) }}
              </div>
            </button>
            <button
              type="button"
              :aria-label="i18n.t('launcher.removeRecent')"
              :title="i18n.t('launcher.removeRecent')"
              class="opacity-60 sm:opacity-0 group-hover:opacity-100 focus-visible:opacity-100 p-1 rounded text-[var(--vs-text-muted)] hover:text-[var(--vs-danger)] hover:bg-[var(--vs-danger-subtle)] transition-all cursor-pointer shrink-0"
              @click.stop="vault.forgetRecentVault(entry.id)"
            >
              <Trash2 :size="13" />
            </button>
          </li>
        </ul>
      </aside>

      <!-- Right: Brand & Primary Actions -->
      <main
        class="relative flex flex-col justify-center min-w-0 overflow-y-auto"
        :class="props.modal ? 'p-7 bg-[var(--vs-bg-sidebar)]' : 'px-10 py-8 bg-[var(--vs-bg-app)]'"
      >
        <!-- Top-right action: Close modal (switcher) OR Settings gear (full launcher) -->
        <button
          v-if="props.modal"
          type="button"
          :aria-label="i18n.t('common.close')"
          :title="i18n.t('common.close')"
          class="absolute top-3.5 right-3.5 w-8 h-8 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-muted)] hover:text-[var(--vs-text-primary)] hover:bg-[var(--vs-bg-hover)] transition-colors cursor-pointer"
          @click="shell.closeLauncherModal()"
        >
          <X :size="16" />
        </button>
        <button
          v-else
          type="button"
          :aria-label="i18n.t('launcher.settingsAria')"
          :title="i18n.t('launcher.settingsAria')"
          class="absolute top-4 right-4 w-8 h-8 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-secondary)] hover:text-[var(--vs-text-primary)] hover:bg-[var(--vs-bg-hover)] transition-colors cursor-pointer"
          @click="shell.openSettings('general')"
        >
          <Settings :size="16" />
        </button>

        <div
          class="w-full mx-auto flex flex-col gap-6"
          :class="props.modal ? 'max-w-[460px]' : 'max-w-[520px]'"
        >
          <div class="flex items-center gap-3.5 pr-8">
            <div
              class="w-12 h-12 rounded-xl flex items-center justify-center bg-[var(--vs-accent-subtle)] text-[var(--vs-accent-text,var(--vs-accent))] border border-[var(--vs-border-strong)] shrink-0 shadow-sm"
            >
              <Layers :size="24" />
            </div>
            <div class="min-w-0">
              <h1 class="text-[21px] font-semibold tracking-tight text-[var(--vs-text-primary)] truncate">
                {{ props.modal ? i18n.t('launcher.switcherTitle') : 'Open Vault' }}
              </h1>
              <p class="text-[12.5px] leading-snug text-[var(--vs-text-secondary)] mt-0.5">
                {{ i18n.t('launcher.subtitle') }}
              </p>
            </div>
          </div>

          <div class="space-y-3">
            <div
              class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 p-4 rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] hover:border-[var(--vs-border-strong)] transition-colors"
            >
              <div class="min-w-0">
                <div class="text-[13.5px] font-medium text-[var(--vs-text-primary)]">
                  {{ i18n.t('launcher.openTitle') }}
                </div>
                <div class="text-[12px] text-[var(--vs-text-muted)] mt-0.5 leading-snug">
                  {{ i18n.t('launcher.openDesc') }}
                </div>
              </div>
              <button
                type="button"
                :disabled="vault.isLoadingVault"
                class="shrink-0 sm:min-w-[126px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-[var(--vs-radius-sm)] text-[12.5px] font-medium bg-[var(--vs-accent)] text-[var(--vs-accent-fg)] hover:bg-[var(--vs-accent-hover)] transition-colors cursor-pointer disabled:opacity-50"
                @click="vault.openExistingVault()"
              >
                <FolderOpen :size="14" />
                <span>{{ i18n.t('launcher.openBtn') }}</span>
              </button>
            </div>

            <div
              class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 p-4 rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] hover:border-[var(--vs-border-strong)] transition-colors"
            >
              <div class="min-w-0">
                <div class="text-[13.5px] font-medium text-[var(--vs-text-primary)]">
                  {{ i18n.t('launcher.createTitle') }}
                </div>
                <div class="text-[12px] text-[var(--vs-text-muted)] mt-0.5 leading-snug">
                  {{ i18n.t('launcher.createDesc') }}
                </div>
              </div>
              <button
                type="button"
                :disabled="vault.isLoadingVault"
                class="shrink-0 sm:min-w-[126px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-[var(--vs-radius-sm)] text-[12.5px] font-medium border border-[var(--vs-border-strong)] bg-[var(--vs-bg-elevated)] text-[var(--vs-text-primary)] hover:bg-[var(--vs-bg-hover)] transition-colors cursor-pointer disabled:opacity-50"
                @click="vault.createVault()"
              >
                <FolderPlus :size="14" />
                <span>{{ i18n.t('launcher.createBtn') }}</span>
              </button>
            </div>

            <div
              v-if="vault.pickerBlockedNotice"
              class="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 rounded-[var(--vs-radius-md)] border border-[var(--vs-accent)]/40 bg-[var(--vs-accent-subtle)]"
            >
              <span class="text-[12px] text-[var(--vs-text-secondary)]">
                {{ i18n.t('toast.pickerBlockedMsg') }}
              </span>
              <button
                type="button"
                class="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--vs-radius-sm)] text-[12px] font-medium bg-[var(--vs-accent)] text-[var(--vs-accent-fg)] hover:bg-[var(--vs-accent-hover)] cursor-pointer"
                @click="folderInputRef?.click()"
              >
                <FolderUp :size="13" />
                <span>{{ i18n.t('launcher.importFolderBtn') }}</span>
              </button>
            </div>
          </div>
        </div>
      </main>
    </div>
  </div>
</template>
