<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  Check,
  Code2,
  Moon,
  Plus,
  RefreshCw,
  Sun,
  Trash2,
  Upload,
} from 'lucide-vue-next';
import { DEFAULT_THEME_ID, getBaseTokens } from '../../lib/theme/tokens';
import type { AppLanguage, VaultThemeSwatches } from '../../types';
import { useI18nStore } from '../../stores/i18n.store';
import { useShellStore } from '../../stores/shell.store';
import { useThemeStore } from '../../stores/theme.store';
import { useVaultStore } from '../../stores/vault.store';
import DropdownSelect, { type DropdownOption } from '../ui/DropdownSelect.vue';
import NumericStepper from '../ui/NumericStepper.vue';
import ToggleSwitch from '../ui/ToggleSwitch.vue';
import ThemeMiniPreview from './ThemeMiniPreview.vue';

const i18n = useI18nStore();
const shell = useShellStore();
const theme = useThemeStore();
const vault = useVaultStore();

const themeFileInputRef = ref<HTMLInputElement | null>(null);

const languageOptions: DropdownOption[] = [
  { value: 'vi', label: 'Tiếng Việt' },
  { value: 'en', label: 'English' },
];

const defaultSwatches = computed<VaultThemeSwatches>(() => {
  const tokens = getBaseTokens(theme.appearance.baseMode);
  return {
    bgApp: tokens['--vs-bg-app'],
    bgSidebar: tokens['--vs-bg-sidebar'],
    accent: tokens['--vs-accent'],
    textPrimary: tokens['--vs-text-primary'],
    border: tokens['--vs-border'],
  };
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
</script>

<template>
  <div class="space-y-7 pb-6">
    <!-- Hidden file input for importing themes -->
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

      <!-- Base Color Mode -->
      <div
        class="flex items-center justify-between gap-4 py-2 border-b border-[var(--vs-border)]"
      >
        <div>
          <div class="text-[13px] font-medium text-[var(--vs-text-primary)]">
            {{ i18n.t('general.baseMode') }}
          </div>
          <div class="text-[12px] text-[var(--vs-text-muted)] mt-0.5">
            {{ i18n.t('general.baseModeDesc') }}
          </div>
        </div>

        <div
          class="inline-flex items-center rounded-[var(--vs-radius-sm)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-input)] p-0.5 shrink-0"
        >
          <button
            type="button"
            class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-[12px] font-medium transition-colors cursor-pointer"
            :class="
              theme.appearance.baseMode === 'dark'
                ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
                : 'text-[var(--vs-text-secondary)] hover:text-[var(--vs-text-primary)]'
            "
            @click="vault.setBaseMode('dark')"
          >
            <Moon :size="13" />
            <span>{{ i18n.t('general.modeDark') }}</span>
          </button>
          <button
            type="button"
            class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-[12px] font-medium transition-colors cursor-pointer"
            :class="
              theme.appearance.baseMode === 'light'
                ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
                : 'text-[var(--vs-text-secondary)] hover:text-[var(--vs-text-primary)]'
            "
            @click="vault.setBaseMode('light')"
          >
            <Sun :size="13" />
            <span>{{ i18n.t('general.modeLight') }}</span>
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

        <p
          v-if="!vault.session"
          class="text-[12px] text-[var(--vs-text-muted)]"
        >
          {{ i18n.t('general.openVaultForThemes') }}
        </p>

        <div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
          <!-- Built-in Default Theme Card -->
          <div
            role="button"
            tabindex="0"
            class="p-2.5 rounded-[var(--vs-radius-md)] border text-left transition-colors cursor-pointer"
            :class="
              theme.appearance.activeThemeId === DEFAULT_THEME_ID
                ? 'border-[var(--vs-accent)] bg-[var(--vs-accent-subtle)]'
                : 'border-[var(--vs-border)] bg-[var(--vs-bg-surface)] hover:border-[var(--vs-border-strong)]'
            "
            @click="vault.setActiveTheme(DEFAULT_THEME_ID)"
            @keydown.enter.prevent="vault.setActiveTheme(DEFAULT_THEME_ID)"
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
                class="text-[var(--vs-accent)] shrink-0"
              />
            </div>
          </div>

          <!-- Installed Custom Vault Themes -->
          <div
            v-for="item in theme.installedThemes"
            :key="item.id"
            role="button"
            tabindex="0"
            class="group p-2.5 rounded-[var(--vs-radius-md)] border text-left transition-colors cursor-pointer"
            :class="
              theme.appearance.activeThemeId === item.id
                ? 'border-[var(--vs-accent)] bg-[var(--vs-accent-subtle)]'
                : 'border-[var(--vs-border)] bg-[var(--vs-bg-surface)] hover:border-[var(--vs-border-strong)]'
            "
            @click="vault.setActiveTheme(item.id)"
            @keydown.enter.prevent="vault.setActiveTheme(item.id)"
          >
            <ThemeMiniPreview :swatches="item.swatches" />
            <div class="mt-2 flex items-center justify-between gap-1">
              <div class="min-w-0">
                <div class="text-[12.5px] font-medium truncate text-[var(--vs-text-primary)]">
                  {{ item.name }}
                </div>
                <div class="text-[11px] truncate text-[var(--vs-text-muted)]">
                  v{{ item.version }} · {{ item.author }}
                </div>
              </div>
              <div class="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  :aria-label="i18n.t('general.editThemeCss', { name: item.name })"
                  :title="i18n.t('general.editThemeCss', { name: item.name })"
                  class="p-1 rounded text-[var(--vs-text-muted)] hover:text-[var(--vs-text-primary)] hover:bg-[var(--vs-bg-hover)] cursor-pointer"
                  @click.stop="handleOpenThemeCss(item.cssPath)"
                >
                  <Code2 :size="12" />
                </button>
                <button
                  type="button"
                  :aria-label="i18n.t('general.deleteTheme', { name: item.name })"
                  :title="i18n.t('general.deleteTheme', { name: item.name })"
                  class="p-1 rounded text-[var(--vs-text-muted)] hover:text-red-400 hover:bg-[var(--vs-bg-hover)] cursor-pointer"
                  @click.stop="vault.deleteTheme(item)"
                >
                  <Trash2 :size="12" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- CSS Snippets (when Vault open) -->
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

        <p
          v-if="theme.installedSnippets.length === 0"
          class="text-[12px] text-[var(--vs-text-muted)]"
        >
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
              class="text-[12.5px] font-medium text-[var(--vs-text-primary)] hover:underline truncate cursor-pointer"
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

      <div class="flex items-center justify-between gap-4 py-1">
        <div>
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
        <div>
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

      <div v-if="shell.systemPrefs.autoSave" class="flex items-center justify-between gap-4">
        <div>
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
        <div>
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
        <div>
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

    <!-- Section: Notifications -->
    <section class="space-y-3.5 pt-2 border-t border-[var(--vs-border)]">
      <h3 class="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--vs-text-muted)]">
        {{ i18n.t('general.sectionNotifications') }}
      </h3>

      <div class="flex items-center justify-between gap-4">
        <div>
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
        <div>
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
  </div>
</template>
