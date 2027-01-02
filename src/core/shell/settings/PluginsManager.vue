<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import {
  BadgeCheck,
  Download,
  FileArchive,
  GitBranch,
  Puzzle,
  Search,
  Settings2,
  Shield,
  Store,
  Trash2,
  X,
} from 'lucide-vue-next';
import { getPermissionMetaLocalized } from '../../i18n/permissions';
import { fetchStoreCatalog } from '../../sandbox/storeCatalog';
import { useI18nStore } from '../../stores/i18n.store';
import { usePluginsStore } from '../../stores/plugins.store';
import { useShellStore } from '../../stores/shell.store';
import { useVaultStore } from '../../stores/vault.store';
import type { PluginsSubTabId, StoreCatalogEntry } from '../../types';
import ToggleSwitch from '../ui/ToggleSwitch.vue';

const i18n = useI18nStore();
const pluginsStore = usePluginsStore();
const shell = useShellStore();
const vault = useVaultStore();

const subTab = ref<PluginsSubTabId>('installed');
const installedKind = ref<'builtin' | 'external'>('builtin');
const installedSearch = ref('');
const listScrollRef = ref<HTMLDivElement | null>(null);

const zipInputRef = ref<HTMLInputElement | null>(null);
const isExtractingZip = ref(false);
const isDraggingZip = ref(false);

// Store catalog state
const storeEntries = ref<StoreCatalogEntry[]>([]);
const storeSearch = ref('');
const storeCategory = ref<'all' | StoreCatalogEntry['category']>('all');
const installingStoreId = ref<string | null>(null);

// Git install form
const gitRepo = ref('');
const gitRef = ref('');
const isGitInstalling = ref(false);
const gitError = ref('');

onMounted(async () => {
  storeEntries.value = await fetchStoreCatalog();
});

watch([subTab, installedKind], () => {
  listScrollRef.value?.scrollTo({ top: 0 });
});

const totalInstalledCount = computed(
  () => pluginsStore.builtinPlugins.length + pluginsStore.externalPlugins.length
);

const installedExternalIds = computed(
  () => new Set(pluginsStore.externalPlugins.map((p) => p.manifest.id))
);

const filteredBuiltins = computed(() => {
  const q = installedSearch.value.trim().toLowerCase();
  if (!q) return pluginsStore.builtinPlugins;
  return pluginsStore.builtinPlugins.filter((b) => {
    const name = i18n.t(b.definition.nameKey).toLowerCase();
    const desc = i18n.t(b.definition.descKey).toLowerCase();
    return name.includes(q) || desc.includes(q) || b.definition.id.toLowerCase().includes(q);
  });
});

const filteredExternals = computed(() => {
  const q = installedSearch.value.trim().toLowerCase();
  if (!q) return pluginsStore.externalPlugins;
  return pluginsStore.externalPlugins.filter(
    (p) =>
      p.manifest.name.toLowerCase().includes(q) ||
      p.manifest.description.toLowerCase().includes(q) ||
      p.manifest.id.toLowerCase().includes(q)
  );
});

const filteredStoreEntries = computed(() => {
  const q = storeSearch.value.trim().toLowerCase();
  return storeEntries.value.filter((entry) => {
    if (storeCategory.value !== 'all' && entry.category !== storeCategory.value) return false;
    if (!q) return true;
    const summary = i18n.lang === 'en' ? entry.summaryEn : entry.summaryVi;
    return (
      entry.name.toLowerCase().includes(q) ||
      entry.author.toLowerCase().includes(q) ||
      summary.toLowerCase().includes(q)
    );
  });
});

function hasBuiltinSettings(pluginId: string): boolean {
  const state = pluginsStore.builtinPlugins.find((b) => b.definition.id === pluginId);
  if (!state || !state.enabled) return false;
  return Boolean(
    state.definition.settingsComponent ||
      (state.definition.settingsFields && state.definition.settingsFields.length > 0) ||
      (state.definition.providers?.request && state.definition.providers.request.length > 0)
  );
}

async function handleStoreInstall(entry: StoreCatalogEntry): Promise<void> {
  if (installingStoreId.value) return;
  installingStoreId.value = entry.id;
  try {
    const ok = await vault.installPluginFromStore(entry);
    if (ok) {
      subTab.value = 'installed';
      installedKind.value = 'external';
    }
  } finally {
    installingStoreId.value = null;
  }
}

async function installZipFile(file: File): Promise<void> {
  isExtractingZip.value = true;
  try {
    const ok = await vault.installPluginFromZip(file);
    if (ok) {
      subTab.value = 'installed';
      installedKind.value = 'external';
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
      installedKind.value = 'external';
    }
  } finally {
    isGitInstalling.value = false;
  }
}
</script>

<template>
  <div class="h-full min-h-0 flex flex-col overflow-hidden">
    <input
      ref="zipInputRef"
      type="file"
      accept=".zip,application/zip,application/x-zip-compressed"
      class="hidden"
      @change="handleZipPick"
    />

    <!-- PINNED TOP HEADER: Primary Tabs + Contextual Sub-Tabs & Search -->
    <div
      class="shrink-0 px-5 sm:px-6 pt-4 pb-3 border-b border-[var(--vs-border)] bg-[var(--vs-bg-app)] space-y-3 select-none"
    >
      <!-- Row 1: Primary Tabs (Đã cài | Cửa hàng | Thủ công) -->
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          :aria-label="i18n.t('plugins.title')"
          class="inline-flex items-center rounded-[var(--vs-radius-sm)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] p-0.5"
        >
          <button
            type="button"
            role="tab"
            :aria-selected="subTab === 'installed'"
            class="px-3 py-1 rounded text-[12px] font-medium transition-colors cursor-pointer"
            :class="
              subTab === 'installed'
                ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
                : 'text-[var(--vs-text-secondary)] hover:text-[var(--vs-text-primary)]'
            "
            @click="subTab = 'installed'"
          >
            {{ i18n.t('plugins.subInstalled', { count: totalInstalledCount }) }}
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="subTab === 'store'"
            class="px-3 py-1 rounded text-[12px] font-medium transition-colors cursor-pointer"
            :class="
              subTab === 'store'
                ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
                : 'text-[var(--vs-text-secondary)] hover:text-[var(--vs-text-primary)]'
            "
            @click="subTab = 'store'"
          >
            {{ i18n.t('plugins.subStore') }}
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="subTab === 'manual'"
            class="px-3 py-1 rounded text-[12px] font-medium transition-colors cursor-pointer"
            :class="
              subTab === 'manual'
                ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
                : 'text-[var(--vs-text-secondary)] hover:text-[var(--vs-text-primary)]'
            "
            @click="subTab = 'manual'"
          >
            {{ i18n.t('plugins.subManual') }}
          </button>
        </div>
      </div>

      <!-- Row 2A (Pinned): Child Sub-Tabs Tích hợp | Mở rộng + Search when on Đã cài -->
      <div
        v-if="subTab === 'installed'"
        class="flex flex-wrap items-center justify-between gap-2.5"
      >
        <div role="tablist" :aria-label="i18n.t('plugins.installedTabsAria')" class="flex items-center gap-1.5">
          <button
            type="button"
            role="tab"
            :aria-selected="installedKind === 'builtin'"
            class="px-3 py-1 rounded-[var(--vs-radius-sm)] text-[12px] font-medium transition-colors cursor-pointer"
            :class="
              installedKind === 'builtin'
                ? 'bg-[var(--vs-accent-subtle)] text-[var(--vs-accent-text,var(--vs-accent))]'
                : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
            "
            @click="installedKind = 'builtin'"
          >
            {{ i18n.t('plugins.installedBuiltin', { count: pluginsStore.builtinPlugins.length }) }}
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="installedKind === 'external'"
            class="px-3 py-1 rounded-[var(--vs-radius-sm)] text-[12px] font-medium transition-colors cursor-pointer"
            :class="
              installedKind === 'external'
                ? 'bg-[var(--vs-accent-subtle)] text-[var(--vs-accent-text,var(--vs-accent))]'
                : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
            "
            @click="installedKind = 'external'"
          >
            {{ i18n.t('plugins.installedExternal', { count: pluginsStore.externalPlugins.length }) }}
          </button>
        </div>

        <div class="relative flex-1 min-w-[180px] max-w-[260px]">
          <Search
            :size="13.5"
            class="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--vs-text-muted)]"
          />
          <input
            v-model="installedSearch"
            type="text"
            :aria-label="i18n.t('common.search')"
            :placeholder="i18n.t('common.search')"
            class="w-full pl-8 pr-7 py-1 rounded-[var(--vs-radius-sm)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-input)] text-[12px] text-[var(--vs-text-primary)] placeholder:text-[var(--vs-text-muted)] focus:outline-none focus:border-[var(--vs-accent)]"
          />
          <button
            v-if="installedSearch"
            type="button"
            :aria-label="i18n.t('common.clearSearch')"
            :title="i18n.t('common.clearSearch')"
            class="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--vs-text-muted)] hover:text-[var(--vs-text-primary)] cursor-pointer"
            @click="installedSearch = ''"
          >
            <X :size="12" />
          </button>
        </div>
      </div>

      <!-- Row 2B (Pinned): Store Search + Category Filters when on Cửa hàng -->
      <div
        v-else-if="subTab === 'store' && vault.session"
        class="flex flex-wrap items-center gap-2.5"
      >
        <div class="relative flex-1 min-w-[200px]">
          <Search
            :size="14"
            class="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--vs-text-muted)]"
          />
          <input
            v-model="storeSearch"
            type="text"
            :aria-label="i18n.t('plugins.storeSearchPlaceholder')"
            :placeholder="i18n.t('plugins.storeSearchPlaceholder')"
            class="w-full pl-8 pr-7 py-1.5 rounded-[var(--vs-radius-sm)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-input)] text-[12.5px] text-[var(--vs-text-primary)] placeholder:text-[var(--vs-text-muted)] focus:outline-none focus:border-[var(--vs-accent)]"
          />
          <button
            v-if="storeSearch"
            type="button"
            :aria-label="i18n.t('common.clearSearch')"
            :title="i18n.t('common.clearSearch')"
            class="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--vs-text-muted)] hover:text-[var(--vs-text-primary)] cursor-pointer"
            @click="storeSearch = ''"
          >
            <X :size="12" />
          </button>
        </div>

        <div
          role="group"
          :aria-label="i18n.t('plugins.storeCategoriesAria')"
          class="flex flex-wrap items-center gap-1"
        >
          <button
            v-for="cat in [
              { id: 'all', label: i18n.t('plugins.storeCatAll') },
              { id: 'ai', label: i18n.t('plugins.storeCatAi') },
              { id: 'productivity', label: i18n.t('plugins.storeCatProductivity') },
              { id: 'sync', label: i18n.t('plugins.storeCatSync') },
              { id: 'learning', label: i18n.t('plugins.storeCatLearning') },
              { id: 'utility', label: i18n.t('plugins.storeCatUtility') },
            ]"
            :key="cat.id"
            type="button"
            :aria-pressed="storeCategory === cat.id"
            class="px-2.5 py-1 rounded-[var(--vs-radius-sm)] text-[11.5px] font-medium transition-colors cursor-pointer"
            :class="
              storeCategory === cat.id
                ? 'bg-[var(--vs-accent)] text-[var(--vs-accent-fg)]'
                : 'bg-[var(--vs-bg-surface)] text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)]'
            "
            @click="storeCategory = cat.id as 'all' | StoreCatalogEntry['category']"
          >
            {{ cat.label }}
          </button>
        </div>
      </div>
    </div>

    <!-- SCROLLABLE CONTENT BODY -->
    <div ref="listScrollRef" class="flex-1 min-h-0 overflow-y-auto px-5 sm:px-6 py-4">
      <!-- TAB 1: Đã cài -->
      <div v-if="subTab === 'installed'" class="pb-4">
        <!-- Child Sub-Tab A: Built-in Plugins (Tích hợp) -->
        <section v-if="installedKind === 'builtin'" class="space-y-2.5">
          <div
            v-if="!vault.session"
            class="px-4 py-3 rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] text-[12.5px] text-[var(--vs-text-muted)]"
          >
            {{ i18n.t('plugins.openVaultFirst') }}
          </div>

          <div
            v-if="filteredBuiltins.length === 0"
            class="p-8 rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] text-center text-[12.5px] text-[var(--vs-text-muted)]"
          >
            {{ i18n.t('plugins.installedEmptySearch') }}
          </div>

          <div
            v-for="b in filteredBuiltins"
            :key="b.definition.id"
            class="p-3.5 rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] flex items-start justify-between gap-4"
          >
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-2">
                <span class="text-[13px] font-semibold text-[var(--vs-text-primary)]">
                  {{ i18n.t(b.definition.nameKey) }}
                </span>
                <span class="text-[10.5px] px-1.5 py-0.5 rounded bg-[var(--vs-accent-subtle)] text-[var(--vs-accent-text,var(--vs-accent))] font-medium">
                  {{ i18n.t('plugins.badgeBuiltin') }}
                </span>
                <span class="text-[11px] font-mono text-[var(--vs-text-muted)]">
                  v{{ b.definition.version }}
                </span>
              </div>
              <p class="text-[12px] text-[var(--vs-text-secondary)] mt-1">
                {{ i18n.t(b.definition.descKey) }}
              </p>
              <p v-if="b.errorMessage" class="text-[11.5px] text-[var(--vs-danger)] mt-1 font-mono break-words">
                {{ b.errorMessage }}
              </p>
            </div>

            <div class="flex items-center gap-2 shrink-0">
              <button
                v-if="vault.session && hasBuiltinSettings(b.definition.id)"
                type="button"
                class="inline-flex items-center gap-1 px-2.5 py-1 rounded-[var(--vs-radius-sm)] text-[11.5px] border border-[var(--vs-border-strong)] text-[var(--vs-text-primary)] hover:bg-[var(--vs-bg-hover)] cursor-pointer"
                @click="shell.settingsTab = `plugin:${b.definition.id}`"
              >
                <Settings2 :size="12" />
                <span>{{ i18n.t('plugins.configureBtn') }}</span>
              </button>
              <ToggleSwitch
                :checked="b.enabled"
                :disabled="!vault.session"
                :aria-label="i18n.t('plugins.toggleAria', { name: i18n.t(b.definition.nameKey) })"
                @change="(val) => vault.toggleBuiltinPluginEnabled(b.definition.id, val)"
              />
            </div>
          </div>
        </section>

        <!-- Child Sub-Tab B: External Installed Plugins (Mở rộng) -->
        <section v-else class="space-y-3">
          <div
            v-if="!vault.session"
            class="px-4 py-3 rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] text-[12.5px] text-[var(--vs-text-muted)]"
          >
            {{ i18n.t('plugins.openVaultFirst') }}
          </div>

          <template v-else>
            <div
              v-if="pluginsStore.externalPlugins.length === 0"
              class="p-7 rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] text-center space-y-3"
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
                <p class="text-[12px] text-[var(--vs-text-muted)] mt-1 max-w-[380px] mx-auto">
                  {{ i18n.t('plugins.emptyDesc') }}
                </p>
              </div>
              <div class="flex items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--vs-radius-sm)] text-[12px] font-medium bg-[var(--vs-accent)] text-[var(--vs-accent-fg)] hover:bg-[var(--vs-accent-hover)] cursor-pointer"
                  @click="subTab = 'store'"
                >
                  <Store :size="13" />
                  <span>{{ i18n.t('plugins.browseStoreBtn') }}</span>
                </button>
                <button
                  type="button"
                  class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--vs-radius-sm)] text-[12px] font-medium border border-[var(--vs-border-strong)] text-[var(--vs-text-primary)] hover:bg-[var(--vs-bg-hover)] cursor-pointer"
                  @click="subTab = 'manual'"
                >
                  <FileArchive :size="13" />
                  <span>{{ i18n.t('plugins.installManualBtn') }}</span>
                </button>
              </div>
            </div>

            <div
              v-else-if="filteredExternals.length === 0"
              class="p-8 rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] text-center text-[12.5px] text-[var(--vs-text-muted)]"
            >
              {{ i18n.t('plugins.installedEmptySearch') }}
            </div>

            <div
              v-for="plugin in filteredExternals"
              :key="plugin.manifest.id"
              class="p-4 rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] space-y-3"
            >
              <div class="flex items-start justify-between gap-4">
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-2">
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
                          ? 'bg-[var(--vs-success-subtle)] text-[var(--vs-success)]'
                          : plugin.status === 'error'
                            ? 'bg-[var(--vs-danger-subtle)] text-[var(--vs-danger)]'
                            : 'bg-[var(--vs-bg-elevated)] border border-[var(--vs-border)] text-[var(--vs-text-muted)]'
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
                  <p class="text-[12px] text-[var(--vs-text-secondary)] mt-1 break-words">
                    {{ plugin.manifest.description }}
                  </p>
                  <p v-if="plugin.errorMessage" class="text-[11.5px] text-[var(--vs-danger)] mt-1 font-mono break-words">
                    {{ plugin.errorMessage }}
                  </p>
                </div>

                <ToggleSwitch
                  :checked="plugin.enabled"
                  :aria-label="i18n.t('plugins.toggleAria', { name: plugin.manifest.name })"
                  @change="(val) => vault.toggleExternalPluginEnabled(plugin.manifest.id, val)"
                />
              </div>

              <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--vs-border)]">
                <div class="min-w-0 flex-1 text-[11.5px] text-[var(--vs-text-muted)] break-words">
                  <span class="mr-1">{{ i18n.t('plugins.grantedPerms') }}</span>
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

                <div class="flex items-center gap-1.5 shrink-0">
                  <button
                    v-if="plugin.enabled"
                    type="button"
                    class="inline-flex items-center gap-1 px-2.5 py-1 rounded-[var(--vs-radius-sm)] text-[11.5px] border border-[var(--vs-border-strong)] text-[var(--vs-text-primary)] hover:bg-[var(--vs-bg-hover)] transition-colors cursor-pointer"
                    @click="shell.settingsTab = `plugin:${plugin.manifest.id}`"
                  >
                    <Settings2 :size="12" />
                    <span>{{ i18n.t('plugins.configureBtn') }}</span>
                  </button>
                  <button
                    type="button"
                    class="inline-flex items-center gap-1 px-2.5 py-1 rounded-[var(--vs-radius-sm)] text-[11.5px] border border-[var(--vs-border-strong)] text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer"
                    @click="vault.configurePluginPermissions(plugin.manifest.id)"
                  >
                    <Shield :size="12" />
                    <span>{{ i18n.t('plugins.permissionsBtn') }}</span>
                  </button>
                  <button
                    type="button"
                    class="inline-flex items-center gap-1 px-2.5 py-1 rounded-[var(--vs-radius-sm)] text-[11.5px] border border-[var(--vs-border-strong)] text-[var(--vs-danger)] hover:bg-[var(--vs-danger-subtle)] transition-colors cursor-pointer"
                    @click="vault.uninstallPlugin(plugin.manifest.id)"
                  >
                    <Trash2 :size="12" />
                    <span>{{ i18n.t('plugins.uninstallBtn') }}</span>
                  </button>
                </div>
              </div>
            </div>
          </template>
        </section>
      </div>

      <!-- TAB 2: Cửa hàng -->
      <div v-else-if="subTab === 'store'" class="pb-4">
        <div
          v-if="!vault.session"
          class="px-4 py-3 rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] text-[12.5px] text-[var(--vs-text-muted)]"
        >
          {{ i18n.t('plugins.openVaultFirst') }}
        </div>
        <template v-else>
          <div
            v-if="filteredStoreEntries.length === 0"
            class="p-8 rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] text-center text-[12.5px] text-[var(--vs-text-muted)]"
          >
            {{ i18n.t('plugins.storeEmpty') }}
          </div>

          <div v-else class="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div
              v-for="entry in filteredStoreEntries"
              :key="entry.id"
              class="p-4 rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] flex flex-col justify-between gap-3"
            >
              <div>
                <div class="flex items-start justify-between gap-2">
                  <div class="min-w-0">
                    <div class="flex items-center gap-1.5">
                      <span class="text-[13.5px] font-semibold text-[var(--vs-text-primary)] truncate">
                        {{ entry.name }}
                      </span>
                      <span
                        v-if="entry.verified"
                        :title="i18n.t('plugins.badgeVerified')"
                        :aria-label="i18n.t('plugins.badgeVerified')"
                        class="inline-flex shrink-0 text-[var(--vs-accent-text,var(--vs-accent))]"
                      >
                        <BadgeCheck :size="14" />
                      </span>
                    </div>
                    <div class="text-[11px] text-[var(--vs-text-muted)] mt-0.5">
                      {{ entry.author }} · v{{ entry.version }} ·
                      {{
                        i18n.t('plugins.storeDownloads', {
                          count: entry.downloads.toLocaleString(i18n.lang === 'vi' ? 'vi-VN' : 'en-US'),
                        })
                      }}
                    </div>
                  </div>
                  <span
                    v-if="installedExternalIds.has(entry.id)"
                    class="text-[10.5px] px-1.5 py-0.5 rounded bg-[var(--vs-success-subtle)] text-[var(--vs-success)] font-medium shrink-0"
                  >
                    {{ i18n.t('plugins.badgeInstalled') }}
                  </span>
                </div>
                <p class="text-[12px] text-[var(--vs-text-secondary)] mt-2 leading-relaxed">
                  {{ i18n.lang === 'en' ? entry.summaryEn : entry.summaryVi }}
                </p>
              </div>

              <div class="flex items-center justify-end pt-2 border-t border-[var(--vs-border)]">
                <button
                  type="button"
                  :disabled="installingStoreId === entry.id"
                  class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--vs-radius-sm)] text-[12px] font-medium bg-[var(--vs-accent)] text-[var(--vs-accent-fg)] hover:bg-[var(--vs-accent-hover)] disabled:opacity-50 cursor-pointer"
                  @click="handleStoreInstall(entry)"
                >
                  <Download :size="13" />
                  <span>
                    {{
                      installingStoreId === entry.id
                        ? i18n.t('plugins.storeInstalling')
                        : installedExternalIds.has(entry.id)
                          ? i18n.t('plugins.storeReinstallBtn')
                          : i18n.t('plugins.storeInstallBtn')
                    }}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </template>
      </div>

      <!-- TAB 3: Thủ công (Combined ZIP Dropzone + Git Repo Installer) -->
      <div v-else class="space-y-5 pb-4">
        <div
          v-if="!vault.session"
          class="px-4 py-3 rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] text-[12.5px] text-[var(--vs-text-muted)]"
        >
          {{ i18n.t('plugins.openVaultFirst') }}
        </div>
        <template v-else>
          <!-- ZIP Installer -->
          <div
            class="p-4 rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] space-y-4"
          >
            <div>
              <h4 class="text-[13.5px] font-semibold text-[var(--vs-text-primary)]">
                {{ i18n.t('plugins.manualZipHeading') }}
              </h4>
              <p class="text-[12px] text-[var(--vs-text-muted)] mt-1">
                {{ i18n.t('plugins.manualZipDesc') }}
              </p>
            </div>

            <div
              role="button"
              tabindex="0"
              class="p-6 rounded-[var(--vs-radius-md)] border-2 border-dashed flex flex-col items-center justify-center text-center gap-2.5 transition-colors cursor-pointer"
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
                class="w-10 h-10 rounded-[var(--vs-radius-md)] flex items-center justify-center bg-[var(--vs-accent-subtle)] text-[var(--vs-accent-text,var(--vs-accent))] border border-[var(--vs-border)]"
              >
                <FileArchive :size="18" />
              </div>

              <div class="space-y-0.5">
                <div class="text-[12.5px] font-medium text-[var(--vs-text-primary)]">
                  {{
                    isExtractingZip ? i18n.t('plugins.zipExtracting') : i18n.t('plugins.zipDropPrompt')
                  }}
                </div>
                <div class="text-[11.5px] text-[var(--vs-text-muted)]">
                  {{ i18n.t('plugins.zipHint') }}
                </div>
              </div>

              <button
                type="button"
                :disabled="isExtractingZip"
                class="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--vs-radius-sm)] text-[12px] font-medium bg-[var(--vs-accent)] text-[var(--vs-accent-fg)] hover:bg-[var(--vs-accent-hover)] disabled:opacity-50 cursor-pointer"
                @click.stop="zipInputRef?.click()"
              >
                <FileArchive :size="13" />
                <span>{{ i18n.t('plugins.pickZipBtn') }}</span>
              </button>
            </div>
          </div>

          <!-- Git Repository Installer -->
          <form
            class="p-4 rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] space-y-4"
            @submit.prevent="handleGitInstall"
          >
            <div>
              <h4 class="text-[13.5px] font-semibold text-[var(--vs-text-primary)] flex items-center gap-1.5">
                <GitBranch :size="14" class="text-[var(--vs-accent-text,var(--vs-accent))]" />
                <span>{{ i18n.t('plugins.gitHeading') }}</span>
              </h4>
              <p class="text-[12px] text-[var(--vs-text-muted)] mt-1">
                {{ i18n.t('plugins.gitDesc') }}
              </p>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  for="vs-git-repo-input"
                  class="block text-[12px] font-medium text-[var(--vs-text-secondary)] mb-1"
                >
                  {{ i18n.t('plugins.gitRepoLabel') }}
                </label>
                <input
                  id="vs-git-repo-input"
                  v-model="gitRepo"
                  type="text"
                  :placeholder="i18n.t('plugins.gitRepoPlaceholder')"
                  class="w-full px-3 py-2 rounded-[var(--vs-radius-sm)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-input)] text-[12.5px] text-[var(--vs-text-primary)] placeholder:text-[var(--vs-text-muted)] focus:outline-none focus:border-[var(--vs-accent)]"
                />
              </div>

              <div>
                <label
                  for="vs-git-ref-input"
                  class="block text-[12px] font-medium text-[var(--vs-text-secondary)] mb-1"
                >
                  {{ i18n.t('plugins.gitBranchLabel') }}
                </label>
                <input
                  id="vs-git-ref-input"
                  v-model="gitRef"
                  type="text"
                  :placeholder="i18n.t('plugins.gitBranchPlaceholder')"
                  class="w-full px-3 py-2 rounded-[var(--vs-radius-sm)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-input)] text-[12.5px] text-[var(--vs-text-primary)] placeholder:text-[var(--vs-text-muted)] focus:outline-none focus:border-[var(--vs-accent)]"
                />
              </div>
            </div>

            <p v-if="gitError" class="text-[12px] text-[var(--vs-danger)]">{{ gitError }}</p>

            <div class="flex justify-end">
              <button
                type="submit"
                :disabled="isGitInstalling"
                class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[var(--vs-radius-sm)] text-[12.5px] font-medium bg-[var(--vs-accent)] text-[var(--vs-accent-fg)] hover:bg-[var(--vs-accent-hover)] disabled:opacity-50 cursor-pointer"
              >
                <Download :size="14" />
                <span>
                  {{
                    isGitInstalling ? i18n.t('plugins.gitInstalling') : i18n.t('plugins.gitInstallBtn')
                  }}
                </span>
              </button>
            </div>
          </form>
        </template>
      </div>
    </div>
  </div>
</template>
