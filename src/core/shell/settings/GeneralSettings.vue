<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import {
  Check,
  Code2,
  KeyRound,
  Lock,
  Monitor,
  Moon,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sun,
  Trash2,
  Unlock,
  Upload,
} from 'lucide-vue-next';
import { keystoreClient } from '../../kernel/secretsClient';
import { isTauriRuntime } from '../../platform/capabilities';
import { useI18nStore } from '../../stores/i18n.store';
import { useOverlayStore } from '../../stores/overlay.store';
import { useShellStore } from '../../stores/shell.store';
import { useThemeStore } from '../../stores/theme.store';
import { useVaultStore } from '../../stores/vault.store';
import { DEFAULT_THEME_ID, getBaseTokens } from '../../theme/tokens';
import type { AppLanguage, VaultThemeSwatches } from '../../types';
import DropdownSelect, { type DropdownOption } from '../ui/DropdownSelect.vue';
import NumericStepper from '../ui/NumericStepper.vue';
import ThemeMiniPreview from '../ui/ThemeMiniPreview.vue';
import ToggleSwitch from '../ui/ToggleSwitch.vue';

const i18n = useI18nStore();
const overlay = useOverlayStore();
const shell = useShellStore();
const theme = useThemeStore();
const vault = useVaultStore();

const isDesktop = isTauriRuntime();
const isTogglingDevCli = ref(false);
const isUpdatingKeystore = ref(false);
const themeFileInputRef = ref<HTMLInputElement | null>(null);

onMounted(() => {
  void keystoreClient.refreshStatus();
  if (isDesktop) {
    void shell.refreshDevCliStatus();
  }
});

const languageOptions: DropdownOption[] = [
  { value: 'vi', label: 'Tiếng Việt' },
  { value: 'en', label: 'English' },
];

const defaultSwatches = computed<VaultThemeSwatches>(() => {
  const tokens = getBaseTokens(theme.resolvedUserBaseMode);
  return {
    bgApp: tokens['--vs-bg-app'],
    bgSidebar: tokens['--vs-bg-sidebar'],
    accent: tokens['--vs-accent'],
    textPrimary: tokens['--vs-text-primary'],
    border: tokens['--vs-border'],
  };
});

const keystoreStatusDesc = computed(() => {
  const ks = keystoreClient.status.value;
  if (!ks.hasMasterPassword) return i18n.t('general.keystoreModeDevice');
  return ks.unlocked
    ? i18n.t('general.keystoreModeMasterUnlocked')
    : i18n.t('general.keystoreModeMasterLocked');
});

function handleThemeImportChange(event: Event): void {
  const input = event.target as HTMLInputElement;
  if (input.files && input.files.length > 0) {
    void vault.importThemeFromFiles(input.files);
  }
  input.value = '';
}

async function handleOpenThemeCss(cssPath: string): Promise<void> {
  await vault.openFile(cssPath);
  shell.closeSettings();
}

async function handleOpenSnippet(path: string): Promise<void> {
  await vault.openFile(path);
  shell.closeSettings();
}

function handleLanguageChange(val: string): void {
  void vault.setLanguage(val === 'en' ? 'en' : ('vi' as AppLanguage));
}

const COLOR_MODES = ['dark', 'light', 'auto'] as const;

function handleBaseModeKeydown(event: KeyboardEvent): void {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  const idx = COLOR_MODES.indexOf(theme.appearance.baseMode);
  const delta = event.key === 'ArrowRight' ? 1 : -1;
  const next = COLOR_MODES[(idx + delta + COLOR_MODES.length) % COLOR_MODES.length];
  void vault.setBaseMode(next);
  const group = event.currentTarget as HTMLElement | null;
  const targetBtn = group?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[
    COLOR_MODES.indexOf(next)
  ];
  targetBtn?.focus();
}

async function handleSetOrChangeMasterPassword(): Promise<void> {
  if (isUpdatingKeystore.value) return;
  isUpdatingKeystore.value = true;
  try {
    const ks = keystoreClient.status.value;
    let currentPassword: string | null = null;
    if (ks.hasMasterPassword) {
      currentPassword = await overlay.passwordPrompt({
        title: i18n.t('general.keystoreCurrentPwTitle'),
        message: i18n.t('general.keystoreCurrentPwMsg'),
        confirmLabel: i18n.t('common.continue'),
      });
      if (currentPassword === null) return;
    }

    const newPassword = await overlay.passwordPrompt({
      title: i18n.t('general.keystoreNewPwTitle'),
      message: i18n.t('general.keystoreNewPwMsg'),
      confirmLabel: i18n.t('common.apply'),
    });
    if (newPassword === null || !newPassword.trim()) return;

    await keystoreClient.setMasterPassword(currentPassword, newPassword);
    overlay.pushToast({ level: 'success', title: i18n.t('general.keystoreUpdated') });
  } catch (err) {
    overlay.pushToast({
      level: 'error',
      title: i18n.t('general.keystoreError'),
      message: err instanceof Error ? err.message : String(err),
    });
  } finally {
    isUpdatingKeystore.value = false;
  }
}

async function handleClearMasterPassword(): Promise<void> {
  if (isUpdatingKeystore.value) return;
  isUpdatingKeystore.value = true;
  try {
    const currentPassword = await overlay.passwordPrompt({
      title: i18n.t('general.keystoreCurrentPwTitle'),
      message: i18n.t('general.keystoreCurrentPwMsg'),
      confirmLabel: i18n.t('general.keystoreClearMasterBtn'),
    });
    if (currentPassword === null) return;
    await keystoreClient.setMasterPassword(currentPassword, null);
    overlay.pushToast({ level: 'info', title: i18n.t('general.keystoreUpdated') });
  } catch (err) {
    overlay.pushToast({
      level: 'error',
      title: i18n.t('general.keystoreError'),
      message: err instanceof Error ? err.message : String(err),
    });
  } finally {
    isUpdatingKeystore.value = false;
  }
}

async function handleUnlockKeystore(): Promise<void> {
  if (isUpdatingKeystore.value) return;
  isUpdatingKeystore.value = true;
  try {
    const pw = await overlay.passwordPrompt({
      title: i18n.t('general.keystoreUnlockTitle'),
      message: i18n.t('general.keystoreUnlockMsg'),
      confirmLabel: i18n.t('general.keystoreUnlockBtn'),
    });
    if (pw === null) return;
    await keystoreClient.unlock(pw);
    overlay.pushToast({ level: 'success', title: i18n.t('general.keystoreUnlocked') });
  } catch (err) {
    overlay.pushToast({
      level: 'error',
      title: i18n.t('general.keystoreError'),
      message: err instanceof Error ? err.message : String(err),
    });
  } finally {
    isUpdatingKeystore.value = false;
  }
}

async function handleLockKeystore(): Promise<void> {
  if (isUpdatingKeystore.value) return;
  isUpdatingKeystore.value = true;
  try {
    await keystoreClient.lock();
    overlay.pushToast({ level: 'info', title: i18n.t('general.keystoreLocked') });
  } catch (err) {
    overlay.pushToast({
      level: 'error',
      title: i18n.t('general.keystoreError'),
      message: err instanceof Error ? err.message : String(err),
    });
  } finally {
    isUpdatingKeystore.value = false;
  }
}

async function handleToggleDevCli(next: boolean): Promise<void> {
  if (isTogglingDevCli.value) return;
  isTogglingDevCli.value = true;
  try {
    const status = await shell.setDevCliEnabled(next);
    if (status) {
      overlay.pushToast({
        level: status.running ? 'success' : 'info',
        title: status.running ? i18n.t('toast.devCliEnabled') : i18n.t('toast.devCliDisabled'),
      });
    }
  } catch (err) {
    overlay.pushToast({
      level: 'error',
      title: i18n.t('toast.devCliError'),
      message: err instanceof Error ? err.message : String(err),
    });
  } finally {
    isTogglingDevCli.value = false;
  }
}
</script>

<template>
  <div class="space-y-7 pb-6">
    <input
      ref="themeFileInputRef"
      type="file"
      accept=".css,.json"
      multiple
      class="hidden"
      @change="handleThemeImportChange"
    />

    <!-- Section: Appearance -->
    <section class="space-y-4">
      <h3 class="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--vs-text-muted)]">
        {{ i18n.t('general.sectionAppearance') }}
      </h3>

      <!-- Color Mode (Dark | Light | Auto — Icons Only) -->
      <div class="flex flex-wrap items-center justify-between gap-4 py-2 border-b border-[var(--vs-border)]">
        <div class="min-w-0 flex-1">
          <div class="text-[13px] font-medium text-[var(--vs-text-primary)]">
            {{ i18n.t('general.baseMode') }}
          </div>
          <div class="text-[12px] text-[var(--vs-text-muted)] mt-0.5">
            {{ i18n.t('general.baseModeDesc') }}
          </div>
        </div>

        <div
          role="radiogroup"
          :aria-label="i18n.t('general.baseMode')"
          class="inline-flex items-center rounded-[var(--vs-radius-sm)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-input)] p-0.5 shrink-0"
          @keydown="handleBaseModeKeydown"
        >
          <button
            type="button"
            role="radio"
            :tabindex="theme.appearance.baseMode === 'dark' ? 0 : -1"
            :aria-checked="theme.appearance.baseMode === 'dark'"
            :aria-label="i18n.t('general.modeDark')"
            :title="i18n.t('general.modeDark')"
            class="w-8 h-7 rounded flex items-center justify-center transition-colors cursor-pointer"
            :class="
              theme.appearance.baseMode === 'dark'
                ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
                : 'text-[var(--vs-text-secondary)] hover:text-[var(--vs-text-primary)]'
            "
            @click="vault.setBaseMode('dark')"
          >
            <Moon :size="15" />
          </button>
          <button
            type="button"
            role="radio"
            :tabindex="theme.appearance.baseMode === 'light' ? 0 : -1"
            :aria-checked="theme.appearance.baseMode === 'light'"
            :aria-label="i18n.t('general.modeLight')"
            :title="i18n.t('general.modeLight')"
            class="w-8 h-7 rounded flex items-center justify-center transition-colors cursor-pointer"
            :class="
              theme.appearance.baseMode === 'light'
                ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
                : 'text-[var(--vs-text-secondary)] hover:text-[var(--vs-text-primary)]'
            "
            @click="vault.setBaseMode('light')"
          >
            <Sun :size="15" />
          </button>
          <button
            type="button"
            role="radio"
            :tabindex="theme.appearance.baseMode === 'auto' ? 0 : -1"
            :aria-checked="theme.appearance.baseMode === 'auto'"
            :aria-label="i18n.t('general.modeAuto')"
            :title="i18n.t('general.modeAuto')"
            class="w-8 h-7 rounded flex items-center justify-center transition-colors cursor-pointer"
            :class="
              theme.appearance.baseMode === 'auto'
                ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
                : 'text-[var(--vs-text-secondary)] hover:text-[var(--vs-text-primary)]'
            "
            @click="vault.setBaseMode('auto')"
          >
            <Monitor :size="15" />
          </button>
        </div>
      </div>

      <!-- Vault Themes -->
      <div class="space-y-3 pt-1">
        <div class="flex items-center justify-between gap-2">
          <span class="text-[13px] font-medium text-[var(--vs-text-primary)]">
            {{ i18n.t('general.themes') }}
          </span>
          <div v-if="vault.session" class="flex items-center gap-1.5">
            <button
              type="button"
              class="inline-flex items-center gap-1 px-2.5 py-1 rounded-[var(--vs-radius-sm)] text-[12px] border border-[var(--vs-border-strong)] text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer"
              @click="themeFileInputRef?.click()"
            >
              <Upload :size="12" />
              <span>{{ i18n.t('general.importTheme') }}</span>
            </button>
            <button
              type="button"
              class="inline-flex items-center gap-1 px-2.5 py-1 rounded-[var(--vs-radius-sm)] text-[12px] border border-[var(--vs-border-strong)] text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer"
              @click="vault.createNewTheme()"
            >
              <Plus :size="12" />
              <span>{{ i18n.t('general.newTheme') }}</span>
            </button>
            <button
              type="button"
              :aria-label="i18n.t('common.rescan')"
              :title="i18n.t('common.rescan')"
              class="w-7 h-7 rounded-[var(--vs-radius-sm)] flex items-center justify-center border border-[var(--vs-border)] text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer"
              @click="vault.rescanAppearance()"
            >
              <RefreshCw :size="12" />
            </button>
          </div>
        </div>

        <p v-if="!vault.session" class="text-[12px] text-[var(--vs-text-muted)]">
          {{ i18n.t('general.openVaultForThemes') }}
        </p>

        <div class="grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-2.5">
          <button
            type="button"
            :aria-pressed="theme.appearance.activeThemeId === DEFAULT_THEME_ID"
            class="p-2.5 rounded-[var(--vs-radius-md)] border text-left transition-colors cursor-pointer"
            :class="
              theme.appearance.activeThemeId === DEFAULT_THEME_ID
                ? 'border-[var(--vs-accent)] bg-[var(--vs-accent-subtle)]'
                : 'border-[var(--vs-border)] bg-[var(--vs-bg-surface)] hover:border-[var(--vs-border-strong)]'
            "
            @click="vault.setActiveTheme(DEFAULT_THEME_ID)"
          >
            <ThemeMiniPreview :swatches="defaultSwatches" />
            <div class="mt-2 flex items-center justify-between gap-1">
              <div class="min-w-0">
                <div class="text-[12.5px] font-medium truncate text-[var(--vs-text-primary)]">
                  {{ i18n.t('general.defaultThemeName') }}
                </div>
                <div class="text-[11px] truncate text-[var(--vs-text-muted)]">
                  {{ i18n.t('general.defaultThemeDesc') }}
                </div>
              </div>
              <Check
                v-if="theme.appearance.activeThemeId === DEFAULT_THEME_ID"
                :size="14"
                class="text-[var(--vs-accent-text,var(--vs-accent))] shrink-0"
              />
            </div>
          </button>

          <div
            v-for="item in theme.installedThemes"
            :key="item.id"
            class="group p-2.5 rounded-[var(--vs-radius-md)] border text-left transition-colors"
            :class="
              theme.appearance.activeThemeId === item.id
                ? 'border-[var(--vs-accent)] bg-[var(--vs-accent-subtle)]'
                : 'border-[var(--vs-border)] bg-[var(--vs-bg-surface)] hover:border-[var(--vs-border-strong)]'
            "
          >
            <button
              type="button"
              :aria-pressed="theme.appearance.activeThemeId === item.id"
              class="w-full text-left cursor-pointer rounded-[var(--vs-radius-sm)]"
              @click="vault.setActiveTheme(item.id)"
            >
              <ThemeMiniPreview :swatches="item.swatches" />
            </button>
            <div class="mt-2 flex items-center justify-between gap-1">
              <button
                type="button"
                class="min-w-0 flex-1 text-left cursor-pointer rounded-[var(--vs-radius-sm)]"
                @click="vault.setActiveTheme(item.id)"
              >
                <div class="text-[12.5px] font-medium truncate text-[var(--vs-text-primary)]">
                  {{ item.name }}
                </div>
                <div class="text-[11px] truncate text-[var(--vs-text-muted)]">
                  v{{ item.version }} · {{ item.author }}
                </div>
              </button>
              <div class="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  :aria-label="i18n.t('general.editThemeCss', { name: item.name })"
                  :title="i18n.t('general.editThemeCss', { name: item.name })"
                  class="p-1 rounded text-[var(--vs-text-muted)] hover:text-[var(--vs-text-primary)] hover:bg-[var(--vs-bg-hover)] cursor-pointer"
                  @click="handleOpenThemeCss(item.cssPath)"
                >
                  <Code2 :size="12" />
                </button>
                <button
                  type="button"
                  :aria-label="i18n.t('general.deleteTheme', { name: item.name })"
                  :title="i18n.t('general.deleteTheme', { name: item.name })"
                  class="p-1 rounded text-[var(--vs-text-muted)] hover:text-[var(--vs-danger)] hover:bg-[var(--vs-danger-subtle)] transition-colors cursor-pointer"
                  @click="vault.deleteTheme(item)"
                >
                  <Trash2 :size="12" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- CSS Snippets -->
      <div v-if="vault.session" class="space-y-2.5 pt-2">
        <div class="flex items-center justify-between">
          <span class="text-[13px] font-medium text-[var(--vs-text-primary)]">
            {{ i18n.t('general.snippets') }}
          </span>
          <button
            type="button"
            class="inline-flex items-center gap-1 px-2.5 py-1 rounded-[var(--vs-radius-sm)] text-[12px] border border-[var(--vs-border-strong)] text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer"
            @click="vault.createNewSnippet()"
          >
            <Plus :size="12" />
            <span>{{ i18n.t('general.newSnippet') }}</span>
          </button>
        </div>

        <p v-if="theme.installedSnippets.length === 0" class="text-[12px] text-[var(--vs-text-muted)]">
          {{ i18n.t('general.noSnippets') }}
        </p>

        <div v-else class="space-y-1.5">
          <div
            v-for="snippet in theme.installedSnippets"
            :key="snippet.id"
            class="flex items-center justify-between gap-3 px-3 py-2 rounded-[var(--vs-radius-sm)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)]"
          >
            <button
              type="button"
              class="min-w-0 text-left text-[12.5px] font-medium text-[var(--vs-text-primary)] hover:underline truncate cursor-pointer"
              @click="handleOpenSnippet(snippet.path)"
            >
              {{ snippet.name }}.css
            </button>
            <ToggleSwitch
              :checked="snippet.enabled"
              :aria-label="i18n.t('general.toggleSnippet', { name: snippet.name })"
              @change="(val) => vault.toggleSnippet(snippet.id, val)"
            />
          </div>
        </div>
      </div>
    </section>

    <!-- Section: Language -->
    <section class="space-y-3 pt-2 border-t border-[var(--vs-border)]">
      <h3 class="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--vs-text-muted)]">
        {{ i18n.t('general.sectionLanguage') }}
      </h3>

      <div class="flex flex-wrap items-center justify-between gap-4 py-1">
        <div class="min-w-0 flex-1">
          <div class="text-[13px] font-medium text-[var(--vs-text-primary)]">
            {{ i18n.t('general.languageLabel') }}
          </div>
          <div class="text-[12px] text-[var(--vs-text-muted)] mt-0.5">
            {{ i18n.t('general.languageDesc') }}
          </div>
        </div>

        <DropdownSelect
          :model-value="i18n.lang"
          :options="languageOptions"
          :aria-label="i18n.t('general.languageLabel')"
          @update:model-value="handleLanguageChange"
        />
      </div>
    </section>

    <!-- Section: Files & Storage -->
    <section class="space-y-3.5 pt-2 border-t border-[var(--vs-border)]">
      <h3 class="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--vs-text-muted)]">
        {{ i18n.t('general.sectionFiles') }}
      </h3>

      <div class="flex items-center justify-between gap-4">
        <div class="min-w-0 flex-1">
          <div class="text-[13px] font-medium text-[var(--vs-text-primary)]">
            {{ i18n.t('general.autoSave') }}
          </div>
          <div class="text-[12px] text-[var(--vs-text-muted)] mt-0.5">
            {{ i18n.t('general.autoSaveDesc') }}
          </div>
        </div>
        <ToggleSwitch
          :checked="shell.systemPrefs.autoSave"
          :aria-label="i18n.t('general.autoSave')"
          @change="(val) => vault.updateSystemPrefs({ autoSave: val })"
        />
      </div>

      <div v-if="shell.systemPrefs.autoSave" class="flex flex-wrap items-center justify-between gap-4">
        <div class="min-w-0 flex-1">
          <div class="text-[13px] font-medium text-[var(--vs-text-primary)]">
            {{ i18n.t('general.autoSaveDelay') }}
          </div>
          <div class="text-[12px] text-[var(--vs-text-muted)] mt-0.5">
            {{ i18n.t('general.autoSaveDelayDesc') }}
          </div>
        </div>
        <NumericStepper
          :model-value="shell.systemPrefs.autoSaveDelayMs"
          :min="300"
          :max="5000"
          :step="100"
          unit="ms"
          :decrease-label="i18n.t('general.decrease', { label: i18n.t('general.autoSaveDelay') })"
          :increase-label="i18n.t('general.increase', { label: i18n.t('general.autoSaveDelay') })"
          @update:model-value="(val) => vault.updateSystemPrefs({ autoSaveDelayMs: val })"
        />
      </div>

      <div class="flex items-center justify-between gap-4">
        <div class="min-w-0 flex-1">
          <div class="text-[13px] font-medium text-[var(--vs-text-primary)]">
            {{ i18n.t('general.confirmDelete') }}
          </div>
          <div class="text-[12px] text-[var(--vs-text-muted)] mt-0.5">
            {{ i18n.t('general.confirmDeleteDesc') }}
          </div>
        </div>
        <ToggleSwitch
          :checked="shell.systemPrefs.confirmBeforeDelete"
          :aria-label="i18n.t('general.confirmDelete')"
          @change="(val) => vault.updateSystemPrefs({ confirmBeforeDelete: val })"
        />
      </div>

      <div class="flex items-center justify-between gap-4">
        <div class="min-w-0 flex-1">
          <div class="text-[13px] font-medium text-[var(--vs-text-primary)]">
            {{ i18n.t('general.showHidden') }}
          </div>
          <div class="text-[12px] text-[var(--vs-text-muted)] mt-0.5">
            {{ i18n.t('general.showHiddenDesc') }}
          </div>
        </div>
        <ToggleSwitch
          :checked="shell.systemPrefs.showHiddenFiles"
          :aria-label="i18n.t('general.showHidden')"
          @change="(val) => vault.updateSystemPrefs({ showHiddenFiles: val })"
        />
      </div>
    </section>

    <!-- Section: Encrypted Keystore -->
    <section class="space-y-3.5 pt-2 border-t border-[var(--vs-border)]">
      <h3 class="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--vs-text-muted)]">
        {{ i18n.t('general.sectionSecurity') }}
      </h3>

      <div
        class="p-3.5 rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] space-y-3"
      >
        <div class="flex items-start justify-between gap-3">
          <div class="flex items-start gap-2.5 min-w-0">
            <div
              class="w-8 h-8 rounded-[var(--vs-radius-sm)] flex items-center justify-center bg-[var(--vs-accent-subtle)] text-[var(--vs-accent-text,var(--vs-accent))] shrink-0 mt-0.5"
            >
              <ShieldCheck :size="16" />
            </div>
            <div class="min-w-0">
              <div class="text-[13px] font-medium text-[var(--vs-text-primary)]">
                {{ i18n.t('general.keystoreStatusLabel') }}
              </div>
              <div class="text-[12px] text-[var(--vs-text-muted)] mt-0.5">
                {{ keystoreStatusDesc }}
              </div>
            </div>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            :disabled="isUpdatingKeystore"
            class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--vs-radius-sm)] text-[12px] font-medium border border-[var(--vs-border-strong)] bg-[var(--vs-bg-elevated)] text-[var(--vs-text-primary)] hover:bg-[var(--vs-bg-hover)] disabled:opacity-50 cursor-pointer"
            @click="handleSetOrChangeMasterPassword"
          >
            <KeyRound :size="13" />
            <span>
              {{
                keystoreClient.status.value.hasMasterPassword
                  ? i18n.t('general.keystoreChangeMasterBtn')
                  : i18n.t('general.keystoreSetMasterBtn')
              }}
            </span>
          </button>

          <button
            v-if="keystoreClient.status.value.hasMasterPassword && keystoreClient.status.value.unlocked"
            type="button"
            :disabled="isUpdatingKeystore"
            class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--vs-radius-sm)] text-[12px] border border-[var(--vs-border-strong)] text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] disabled:opacity-50 cursor-pointer"
            @click="handleLockKeystore"
          >
            <Lock :size="13" />
            <span>{{ i18n.t('general.keystoreLockBtn') }}</span>
          </button>

          <button
            v-if="keystoreClient.status.value.hasMasterPassword && !keystoreClient.status.value.unlocked"
            type="button"
            :disabled="isUpdatingKeystore"
            class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--vs-radius-sm)] text-[12px] font-medium bg-[var(--vs-accent)] text-[var(--vs-accent-fg)] hover:bg-[var(--vs-accent-hover)] disabled:opacity-50 cursor-pointer"
            @click="handleUnlockKeystore"
          >
            <Unlock :size="13" />
            <span>{{ i18n.t('general.keystoreUnlockBtn') }}</span>
          </button>

          <button
            v-if="keystoreClient.status.value.hasMasterPassword"
            type="button"
            :disabled="isUpdatingKeystore"
            class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--vs-radius-sm)] text-[12px] border border-[var(--vs-border-strong)] text-[var(--vs-danger)] hover:bg-[var(--vs-danger-subtle)] transition-colors disabled:opacity-50 cursor-pointer"
            @click="handleClearMasterPassword"
          >
            <span>{{ i18n.t('general.keystoreClearMasterBtn') }}</span>
          </button>
        </div>
      </div>
    </section>

    <!-- Section: Notifications -->
    <section class="space-y-3.5 pt-2 border-t border-[var(--vs-border)]">
      <h3 class="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--vs-text-muted)]">
        {{ i18n.t('general.sectionNotifications') }}
      </h3>

      <div class="flex flex-wrap items-center justify-between gap-4">
        <div class="min-w-0 flex-1">
          <div class="text-[13px] font-medium text-[var(--vs-text-primary)]">
            {{ i18n.t('general.toastDuration') }}
          </div>
          <div class="text-[12px] text-[var(--vs-text-muted)] mt-0.5">
            {{ i18n.t('general.toastDurationDesc') }}
          </div>
        </div>
        <NumericStepper
          :model-value="shell.systemPrefs.toastDurationMs"
          :min="1500"
          :max="10000"
          :step="500"
          unit="ms"
          :decrease-label="i18n.t('general.decrease', { label: i18n.t('general.toastDuration') })"
          :increase-label="i18n.t('general.increase', { label: i18n.t('general.toastDuration') })"
          @update:model-value="(val) => vault.updateSystemPrefs({ toastDurationMs: val })"
        />
      </div>

      <div class="flex items-center justify-between gap-4">
        <div class="min-w-0 flex-1">
          <div class="text-[13px] font-medium text-[var(--vs-text-primary)]">
            {{ i18n.t('general.osNotifications') }}
          </div>
          <div class="text-[12px] text-[var(--vs-text-muted)] mt-0.5">
            {{ i18n.t('general.osNotificationsDesc') }}
          </div>
        </div>
        <ToggleSwitch
          :checked="shell.systemPrefs.enableOsNotifications"
          :aria-label="i18n.t('general.osNotifications')"
          @change="(val) => vault.updateSystemPrefs({ enableOsNotifications: val })"
        />
      </div>
    </section>

    <!-- Section: Developer (1 minimal toggle) -->
    <section v-if="isDesktop" class="space-y-3.5 pt-2 border-t border-[var(--vs-border)]">
      <h3 class="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--vs-text-muted)]">
        {{ i18n.t('general.sectionDeveloper') }}
      </h3>

      <div class="flex items-center justify-between gap-4">
        <div class="min-w-0 flex-1">
          <div class="text-[13px] font-medium text-[var(--vs-text-primary)]">
            {{ i18n.t('general.developerCli') }}
          </div>
          <div class="text-[12px] text-[var(--vs-text-muted)] mt-0.5">
            {{ i18n.t('general.developerCliDesc') }}
          </div>
        </div>
        <ToggleSwitch
          :checked="shell.devCliEnabled"
          :disabled="isTogglingDevCli"
          :aria-label="i18n.t('general.developerCli')"
          @change="handleToggleDevCli"
        />
      </div>
    </section>
  </div>
</template>
