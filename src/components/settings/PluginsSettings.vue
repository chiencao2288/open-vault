<script setup lang="ts">
import { ref } from 'vue';
import {
  Download,
  FileArchive,
  GitBranch,
  Puzzle,
  Settings2,
  Shield,
  Trash2,
} from 'lucide-vue-next';
import { getPermissionMetaLocalized } from '../../lib/i18n/permissions';
import { useI18nStore } from '../../stores/i18n.store';
import { usePluginsStore } from '../../stores/plugins.store';
import { useShellStore } from '../../stores/shell.store';
import { useVaultStore } from '../../stores/vault.store';
import ToggleSwitch from '../ui/ToggleSwitch.vue';

const i18n = useI18nStore();
const pluginsStore = usePluginsStore();
const shell = useShellStore();
const vault = useVaultStore();

const subTab = ref<'installed' | 'git' | 'zip'>('installed');
const zipInputRef = ref<HTMLInputElement | null>(null);
const isExtractingZip = ref(false);
const isDraggingZip = ref(false);

// Git install form
const gitRepo = ref('');
const gitRef = ref('');
const isGitInstalling = ref(false);
const gitError = ref('');

async function installZipFile(file: File): Promise<void> {
  isExtractingZip.value = true;
  try {
    const ok = await vault.installPluginFromZip(file);
    if (ok) {
      subTab.value = 'installed';
    }
  } finally {
    isExtractingZip.value = false;
  }
}

function handleZipPick(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) {
    void installZipFile(file);
  }
  input.value = '';
}

function handleZipDrop(event: DragEvent): void {
  isDraggingZip.value = false;
  const file = event.dataTransfer?.files?.[0];
  if (file) {
    void installZipFile(file);
  }
}

async function handleGitInstall(): Promise<void> {
  gitError.value = '';
  if (!gitRepo.value.trim()) {
    gitError.value = i18n.t('plugins.gitEmptyError');
    return;
  }
  isGitInstalling.value = true;
  try {
    const ok = await vault.installPluginFromGit(
      gitRepo.value.trim(),
      gitRef.value.trim() || undefined
    );
    if (ok) {
      gitRepo.value = '';
      gitRef.value = '';
      subTab.value = 'installed';
    }
  } finally {
    isGitInstalling.value = false;
  }
}
</script>

<template>
  <div class="space-y-5 pb-6">
    <!-- Hidden .zip file picker -->
    <input
      ref="zipInputRef"
      type="file"
      accept=".zip,application/zip,application/x-zip-compressed"
      class="hidden"
      @change="handleZipPick"
    />

    <div
      v-if="!vault.session"
      class="p-6 rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] text-center text-[13px] text-[var(--vs-text-muted)]"
    >
      {{ i18n.t('plugins.openVaultFirst') }}
    </div>

    <template v-else>
      <!-- Top Bar: Sub-tabs -->
      <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--vs-border)]">
        <div
          class="inline-flex items-center rounded-[var(--vs-radius-sm)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] p-0.5"
        >
          <button
            type="button"
            class="px-3 py-1 rounded text-[12px] font-medium transition-colors cursor-pointer"
            :class="
              subTab === 'installed'
                ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
                : 'text-[var(--vs-text-secondary)] hover:text-[var(--vs-text-primary)]'
            "
            @click="subTab = 'installed'"
          >
            {{ i18n.t('plugins.subInstalled', { count: pluginsStore.plugins.length }) }}
          </button>
          <button
            type="button"
            class="px-3 py-1 rounded text-[12px] font-medium transition-colors cursor-pointer"
            :class="
              subTab === 'git'
                ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
                : 'text-[var(--vs-text-secondary)] hover:text-[var(--vs-text-primary)]'
            "
            @click="subTab = 'git'"
          >
            {{ i18n.t('plugins.subGit') }}
          </button>
          <button
            type="button"
            class="px-3 py-1 rounded text-[12px] font-medium transition-colors cursor-pointer"
            :class="
              subTab === 'zip'
                ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
                : 'text-[var(--vs-text-secondary)] hover:text-[var(--vs-text-primary)]'
            "
            @click="subTab = 'zip'"
          >
            {{ i18n.t('plugins.subZip') }}
          </button>
        </div>
      </div>

      <!-- Installed Plugins List -->
      <div v-if="subTab === 'installed'" class="space-y-3">
        <div
          v-if="pluginsStore.plugins.length === 0"
          class="p-8 rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] text-center space-y-3"
        >
          <div
            class="w-10 h-10 mx-auto rounded-[var(--vs-radius-md)] flex items-center justify-center bg-[var(--vs-bg-elevated)] text-[var(--vs-text-muted)]"
          >
            <Puzzle :size="18" />
          </div>
          <div>
            <div class="text-[13.5px] font-medium text-[var(--vs-text-primary)]">
              {{ i18n.t('plugins.emptyTitle') }}
            </div>
            <p class="text-[12px] text-[var(--vs-text-muted)] mt-1 max-w-[360px] mx-auto">
              {{ i18n.t('plugins.emptyDesc') }}
            </p>
          </div>
          <div class="flex items-center justify-center gap-2 pt-1">
            <button
              type="button"
              class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--vs-radius-sm)] text-[12px] font-medium bg-[var(--vs-accent)] text-[var(--vs-accent-fg)] hover:bg-[var(--vs-accent-hover)] cursor-pointer"
              @click="subTab = 'git'"
            >
              <GitBranch :size="13" />
              <span>{{ i18n.t('plugins.installFromGitBtn') }}</span>
            </button>
            <button
              type="button"
              class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--vs-radius-sm)] text-[12px] font-medium border border-[var(--vs-border-strong)] text-[var(--vs-text-primary)] hover:bg-[var(--vs-bg-hover)] cursor-pointer"
              @click="zipInputRef?.click()"
            >
              <FileArchive :size="13" />
              <span>{{ i18n.t('plugins.pickZipBtn') }}</span>
            </button>
          </div>
        </div>

        <div
          v-for="plugin in pluginsStore.plugins"
          :key="plugin.manifest.id"
          class="p-4 rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] space-y-3"
        >
          <div class="flex items-start justify-between gap-4">
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <span class="text-[13.5px] font-semibold text-[var(--vs-text-primary)]">
                  {{ plugin.manifest.name }}
                </span>
                <span class="text-[11px] font-mono text-[var(--vs-text-muted)]">
                  v{{ plugin.manifest.version }}
                </span>
                <span
                  class="text-[11px] px-1.5 py-0.5 rounded font-medium"
                  :class="
                    plugin.status === 'active'
                      ? 'bg-emerald-500/15 text-emerald-400'
                      : plugin.status === 'error'
                        ? 'bg-red-500/15 text-red-400'
                        : 'bg-[var(--vs-bg-elevated)] text-[var(--vs-text-muted)]'
                  "
                >
                  {{
                    plugin.status === 'active'
                      ? i18n.t('plugins.statusActive')
                      : plugin.status === 'error'
                        ? i18n.t('plugins.statusError')
                        : i18n.t('plugins.statusIdle')
                  }}
                </span>
              </div>
              <p class="text-[12px] text-[var(--vs-text-secondary)] mt-1">
                {{ plugin.manifest.description }}
              </p>
              <p
                v-if="plugin.errorMessage"
                class="text-[11.5px] text-red-400 mt-1 font-mono"
              >
                {{ plugin.errorMessage }}
              </p>
            </div>

            <ToggleSwitch
              :checked="plugin.enabled"
              :aria-label="i18n.t('plugins.toggleAria', { name: plugin.manifest.name })"
              @change="(val) => vault.togglePluginEnabled(plugin.manifest.id, val)"
            />
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--vs-border)]">
            <div class="text-[11.5px] text-[var(--vs-text-muted)]">
              <span>{{ i18n.t('plugins.grantedPerms') }} </span>
              <span v-if="plugin.grantedPermissions.length === 0">
                {{ i18n.t('plugins.noPerms') }}
              </span>
              <span v-else class="text-[var(--vs-text-secondary)]">
                {{
                  plugin.grantedPermissions
                    .map((p) => getPermissionMetaLocalized(i18n.lang)[p]?.label || p)
                    .join(', ')
                }}
              </span>
            </div>

            <div class="flex items-center gap-1.5">
              <button
                v-if="plugin.enabled"
                type="button"
                class="inline-flex items-center gap-1 px-2.5 py-1 rounded-[var(--vs-radius-sm)] text-[11.5px] border border-[var(--vs-border-strong)] text-[var(--vs-text-primary)] hover:bg-[var(--vs-bg-hover)] cursor-pointer"
                @click="shell.settingsTab = `plugin:${plugin.manifest.id}`"
              >
                <Settings2 :size="12" />
                <span>{{ i18n.t('plugins.configureBtn') }}</span>
              </button>
              <button
                type="button"
                class="inline-flex items-center gap-1 px-2.5 py-1 rounded-[var(--vs-radius-sm)] text-[11.5px] border border-[var(--vs-border-strong)] text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] cursor-pointer"
                @click="vault.configurePluginPermissions(plugin.manifest.id)"
              >
                <Shield :size="12" />
                <span>{{ i18n.t('plugins.permissionsBtn') }}</span>
              </button>
              <button
                type="button"
                class="inline-flex items-center gap-1 px-2.5 py-1 rounded-[var(--vs-radius-sm)] text-[11.5px] border border-[var(--vs-border)] text-red-400 hover:bg-red-500/10 cursor-pointer"
                @click="vault.uninstallPlugin(plugin.manifest.id)"
              >
                <Trash2 :size="12" />
                <span>{{ i18n.t('plugins.uninstallBtn') }}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Git Repository Installer -->
      <form
        v-else-if="subTab === 'git'"
        class="p-4 rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] space-y-4"
        @submit.prevent="handleGitInstall"
      >
        <div>
          <h4 class="text-[13.5px] font-semibold text-[var(--vs-text-primary)]">
            {{ i18n.t('plugins.gitHeading') }}
          </h4>
          <p class="text-[12px] text-[var(--vs-text-muted)] mt-1">
            {{ i18n.t('plugins.gitDesc') }}
          </p>
        </div>

        <div class="space-y-3">
          <div>
            <label class="block text-[12px] font-medium text-[var(--vs-text-secondary)] mb-1">
              {{ i18n.t('plugins.gitRepoLabel') }}
            </label>
            <input
              v-model="gitRepo"
              type="text"
              :placeholder="i18n.t('plugins.gitRepoPlaceholder')"
              class="w-full px-3 py-2 rounded-[var(--vs-radius-sm)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-input)] text-[12.5px] text-[var(--vs-text-primary)] placeholder:text-[var(--vs-text-muted)] focus:outline-none focus:border-[var(--vs-accent)]"
            />
          </div>

          <div>
            <label class="block text-[12px] font-medium text-[var(--vs-text-secondary)] mb-1">
              {{ i18n.t('plugins.gitBranchLabel') }}
            </label>
            <input
              v-model="gitRef"
              type="text"
              :placeholder="i18n.t('plugins.gitBranchPlaceholder')"
              class="w-full px-3 py-2 rounded-[var(--vs-radius-sm)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-input)] text-[12.5px] text-[var(--vs-text-primary)] placeholder:text-[var(--vs-text-muted)] focus:outline-none focus:border-[var(--vs-accent)]"
            />
          </div>

          <p v-if="gitError" class="text-[12px] text-red-400">{{ gitError }}</p>
        </div>

        <div class="flex justify-end">
          <button
            type="submit"
            :disabled="isGitInstalling"
            class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[var(--vs-radius-sm)] text-[12.5px] font-medium bg-[var(--vs-accent)] text-[var(--vs-accent-fg)] hover:bg-[var(--vs-accent-hover)] disabled:opacity-50 cursor-pointer"
          >
            <Download :size="14" />
            <span>
              {{ isGitInstalling ? i18n.t('plugins.gitInstalling') : i18n.t('plugins.gitInstallBtn') }}
            </span>
          </button>
        </div>
      </form>

      <!-- ZIP Package Installer -->
      <div
        v-else
        class="p-4 rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] space-y-4"
      >
        <div>
          <h4 class="text-[13.5px] font-semibold text-[var(--vs-text-primary)]">
            {{ i18n.t('plugins.zipHeading') }}
          </h4>
          <p class="text-[12px] text-[var(--vs-text-muted)] mt-1">
            {{ i18n.t('plugins.zipDesc') }}
          </p>
        </div>

        <div
          role="button"
          tabindex="0"
          class="p-8 rounded-[var(--vs-radius-md)] border-2 border-dashed flex flex-col items-center justify-center text-center gap-3 transition-colors cursor-pointer"
          :class="
            isDraggingZip
              ? 'border-[var(--vs-accent)] bg-[var(--vs-accent-subtle)]'
              : 'border-[var(--vs-border-strong)] bg-[var(--vs-bg-input)]/50 hover:border-[var(--vs-accent)]/70 hover:bg-[var(--vs-bg-hover)]/40'
          "
          @click="!isExtractingZip && zipInputRef?.click()"
          @keydown.enter.prevent="!isExtractingZip && zipInputRef?.click()"
          @keydown.space.prevent="!isExtractingZip && zipInputRef?.click()"
          @dragover.prevent="isDraggingZip = true"
          @dragleave.prevent="isDraggingZip = false"
          @drop.prevent="handleZipDrop"
        >
          <div
            class="w-11 h-11 rounded-[var(--vs-radius-md)] flex items-center justify-center bg-[var(--vs-accent-subtle)] text-[var(--vs-accent)] border border-[var(--vs-border)]"
          >
            <FileArchive :size="20" />
          </div>

          <div class="space-y-1">
            <div class="text-[13px] font-medium text-[var(--vs-text-primary)]">
              {{ isExtractingZip ? i18n.t('plugins.zipExtracting') : i18n.t('plugins.zipDropPrompt') }}
            </div>
            <div class="text-[11.5px] text-[var(--vs-text-muted)]">
              {{ i18n.t('plugins.zipHint') }}
            </div>
          </div>

          <button
            type="button"
            :disabled="isExtractingZip"
            class="mt-1 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[var(--vs-radius-sm)] text-[12.5px] font-medium bg-[var(--vs-accent)] text-[var(--vs-accent-fg)] hover:bg-[var(--vs-accent-hover)] disabled:opacity-50 cursor-pointer"
            @click.stop="zipInputRef?.click()"
          >
            <FileArchive :size="14" />
            <span>{{ i18n.t('plugins.pickZipBtn') }}</span>
          </button>
        </div>
      </div>
    </template>
  </div>
</template>
