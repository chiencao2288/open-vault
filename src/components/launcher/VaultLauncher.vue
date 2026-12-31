<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  Clock,
  FolderOpen,
  FolderPlus,
  FolderUp,
  Layers,
  Settings,
  Trash2,
} from 'lucide-vue-next';
import type { RecentVaultEntry } from '../../types';
import { isTauriRuntime } from '../../lib/vault/tauriAdapter';
import { useI18nStore } from '../../stores/i18n.store';
import { useShellStore } from '../../stores/shell.store';
import { useVaultStore } from '../../stores/vault.store';

const i18n = useI18nStore();
const shell = useShellStore();
const vault = useVaultStore();

const folderInputRef = ref<HTMLInputElement | null>(null);

const isDesktopCompact = computed(() => {
  if (isTauriRuntime()) return true;
  if (typeof window !== 'undefined') {
    return new URLSearchParams(window.location.search).get('desktop') === '1';
  }
  return false;
});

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
    class="relative w-full h-full bg-[var(--vs-bg-app)] text-[var(--vs-text-primary)] overflow-hidden"
    :class="isDesktopCompact ? 'flex' : 'flex items-center justify-center p-6 overflow-auto'"
  >
    <!-- Top-right Settings button (browser full-page mode only; desktop mode embeds it in the main pane) -->
    <button
      v-if="!isDesktopCompact"
      type="button"
      :aria-label="i18n.t('launcher.settingsAria')"
      :title="i18n.t('launcher.settingsAria')"
      class="absolute top-4 right-4 w-9 h-9 rounded-[var(--vs-radius-md)] flex items-center justify-center text-[var(--vs-text-secondary)] hover:text-[var(--vs-text-primary)] hover:bg-[var(--vs-bg-hover)] transition-colors cursor-pointer"
      @click="shell.openSettings('general')"
    >
      <Settings :size="17" />
    </button>

    <!-- Hidden fallback folder picker when browser restricts showDirectoryPicker -->
    <input
      ref="folderInputRef"
      type="file"
      webkitdirectory
      multiple
      class="hidden"
      @change="handleFolderFallbackChange"
    />

    <div
      class="bg-[var(--vs-bg-sidebar)] overflow-hidden grid"
      :class="
        isDesktopCompact
          ? 'w-full h-full grid-cols-[250px_1fr]'
          : 'w-full max-w-[780px] rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] shadow-2xl grid-cols-1 md:grid-cols-[270px_1fr] md:min-h-[300px]'
      "
    >
      <!-- Left: Recent Vaults -->
      <aside
        class="flex flex-col min-h-0 bg-[var(--vs-bg-ribbon)] p-4"
        :class="
          isDesktopCompact
            ? 'border-r border-[var(--vs-border)]'
            : 'border-b md:border-b-0 md:border-r border-[var(--vs-border)]'
        "
      >
        <div class="flex items-center gap-2 mb-3 shrink-0">
          <Clock :size="13" class="text-[var(--vs-text-muted)]" />
          <h2 class="text-[11px] font-semibold uppercase tracking-wider text-[var(--vs-text-muted)]">
            {{ i18n.t('launcher.recentTitle') }}
          </h2>
        </div>

        <div
          v-if="vault.recentVaults.length === 0"
          class="flex-1 flex items-center justify-center px-3 py-6 text-center text-[12px] leading-relaxed text-[var(--vs-text-muted)]"
        >
          {{ i18n.t('launcher.recentEmpty') }}
        </div>

        <ul
          v-else
          class="flex-1 min-h-0 space-y-1 overflow-y-auto"
          :class="isDesktopCompact ? '' : 'max-h-[260px]'"
        >
          <li
            v-for="entry in vault.recentVaults"
            :key="entry.id"
            class="group flex items-center justify-between gap-1 rounded-[var(--vs-radius-sm)] px-2.5 py-2 hover:bg-[var(--vs-bg-hover)] transition-colors"
          >
            <button
              type="button"
              class="min-w-0 flex-1 text-left cursor-pointer"
              @click="handleReopen(entry)"
            >
              <div class="text-[13px] font-medium truncate text-[var(--vs-text-primary)]">
                {{ entry.name }}
              </div>
              <div class="text-[11px] truncate text-[var(--vs-text-muted)]">
                {{ formatRelativeTime(entry.lastOpenedAt) }}
              </div>
            </button>
            <button
              type="button"
              :aria-label="i18n.t('launcher.removeRecent')"
              :title="i18n.t('launcher.removeRecent')"
              class="opacity-0 group-hover:opacity-100 p-1 rounded text-[var(--vs-text-muted)] hover:text-red-400 hover:bg-[var(--vs-bg-active)] transition-all cursor-pointer"
              @click.stop="vault.forgetRecentVault(entry.id)"
            >
              <Trash2 :size="13" />
            </button>
          </li>
        </ul>
      </aside>

      <!-- Right: Brand & Primary Actions -->
      <main class="relative flex flex-col justify-center p-6 md:p-7 gap-5 min-w-0">
        <!-- Settings gear tucked cleanly inside the compact launcher pane -->
        <button
          v-if="isDesktopCompact"
          type="button"
          :aria-label="i18n.t('launcher.settingsAria')"
          :title="i18n.t('launcher.settingsAria')"
          class="absolute top-3.5 right-3.5 w-8 h-8 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-secondary)] hover:text-[var(--vs-text-primary)] hover:bg-[var(--vs-bg-hover)] transition-colors cursor-pointer"
          @click="shell.openSettings('general')"
        >
          <Settings :size="16" />
        </button>

        <div class="flex items-center gap-3 pr-8">
          <div
            class="w-10 h-10 rounded-[var(--vs-radius-md)] flex items-center justify-center bg-[var(--vs-accent-subtle)] text-[var(--vs-accent)] border border-[var(--vs-border)]"
          >
            <Layers :size="20" />
          </div>
          <div>
            <h1 class="text-[19px] font-semibold tracking-tight text-[var(--vs-text-primary)]">
              VaultShell
            </h1>
            <p class="text-[12.5px] text-[var(--vs-text-secondary)]">
              {{ i18n.t('launcher.subtitle') }}
            </p>
          </div>
        </div>

        <div class="space-y-3">
          <!-- Open Existing Folder -->
          <div
            class="flex items-center justify-between gap-4 p-3.5 rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)]"
          >
            <div class="min-w-0">
              <div class="text-[13.5px] font-medium text-[var(--vs-text-primary)]">
                {{ i18n.t('launcher.openTitle') }}
              </div>
              <div class="text-[12px] text-[var(--vs-text-muted)] mt-0.5">
                {{ i18n.t('launcher.openDesc') }}
              </div>
            </div>
            <button
              type="button"
              :disabled="vault.isLoadingVault"
              class="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[var(--vs-radius-sm)] text-[12.5px] font-medium bg-[var(--vs-accent)] text-[var(--vs-accent-fg)] hover:bg-[var(--vs-accent-hover)] transition-colors cursor-pointer disabled:opacity-50"
              @click="vault.openExistingVault()"
            >
              <FolderOpen :size="14" />
              <span>{{ i18n.t('launcher.openBtn') }}</span>
            </button>
          </div>

          <!-- Create New Vault -->
          <div
            class="flex items-center justify-between gap-4 p-3.5 rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)]"
          >
            <div class="min-w-0">
              <div class="text-[13.5px] font-medium text-[var(--vs-text-primary)]">
                {{ i18n.t('launcher.createTitle') }}
              </div>
              <div class="text-[12px] text-[var(--vs-text-muted)] mt-0.5">
                {{ i18n.t('launcher.createDesc') }}
              </div>
            </div>
            <button
              type="button"
              :disabled="vault.isLoadingVault"
              class="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[var(--vs-radius-sm)] text-[12.5px] font-medium border border-[var(--vs-border-strong)] bg-[var(--vs-bg-elevated)] text-[var(--vs-text-primary)] hover:bg-[var(--vs-bg-hover)] transition-colors cursor-pointer disabled:opacity-50"
              @click="vault.createVault()"
            >
              <FolderPlus :size="14" />
              <span>{{ i18n.t('launcher.createBtn') }}</span>
            </button>
          </div>

          <!-- Fallback import shown ONLY when browser restricts showDirectoryPicker -->
          <div
            v-if="vault.pickerBlockedNotice"
            class="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-[var(--vs-radius-md)] border border-[var(--vs-accent)]/40 bg-[var(--vs-accent-subtle)]"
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
      </main>
    </div>
  </div>
</template>
