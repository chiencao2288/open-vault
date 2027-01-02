<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Info, Keyboard, Puzzle, SlidersHorizontal, X } from 'lucide-vue-next';
import type { TranslationKey } from '../../i18n/vi';
import { useI18nStore } from '../../stores/i18n.store';
import { usePluginsStore } from '../../stores/plugins.store';
import { useShellStore } from '../../stores/shell.store';
import { getFocusableElements, restoreFocusSafe, trapFocusInContainer } from '../focusTrap';
import GeneralSettings from './GeneralSettings.vue';

// Lazy-load secondary settings tabs so store catalog, sandbox frames, and shortcut tables stay off the hot path
const AboutSettings = defineAsyncComponent(() => import('./AboutSettings.vue'));
const PluginSettingsView = defineAsyncComponent(() => import('./PluginSettingsView.vue'));
const PluginsManager = defineAsyncComponent(() => import('./PluginsManager.vue'));
const ShortcutsSettings = defineAsyncComponent(() => import('./ShortcutsSettings.vue'));

const i18n = useI18nStore();
const pluginsStore = usePluginsStore();
const shell = useShellStore();

const dialogRef = ref<HTMLElement | null>(null);
const contentScrollRef = ref<HTMLDivElement | null>(null);
let previouslyFocused: HTMLElement | null = null;

const usesPinnedHeaderLayout = computed<boolean>(
  () => shell.settingsTab === 'plugins' || shell.settingsTab === 'shortcuts'
);

onMounted(async () => {
  previouslyFocused = document.activeElement as HTMLElement | null;
  await nextTick();
  const activeNav = dialogRef.value?.querySelector<HTMLElement>('[aria-current="page"]');
  const first = dialogRef.value ? getFocusableElements(dialogRef.value)[0] : null;
  (activeNav ?? first ?? dialogRef.value)?.focus();
});

onBeforeUnmount(() => {
  const target = previouslyFocused;
  previouslyFocused = null;
  if (target) {
    queueMicrotask(() => restoreFocusSafe(target));
  }
});

watch(
  () => shell.settingsTab,
  () => {
    contentScrollRef.value?.scrollTo({ top: 0 });
  }
);

const selectedPluginId = computed<string | null>(() => {
  if (!shell.settingsTab.startsWith('plugin:')) return null;
  return shell.settingsTab.slice('plugin:'.length);
});

const selectedExternal = computed(() => {
  if (!selectedPluginId.value) return null;
  return pluginsStore.externalPlugins.find((p) => p.manifest.id === selectedPluginId.value) ?? null;
});

const selectedBuiltin = computed(() => {
  if (!selectedPluginId.value) return null;
  return (
    pluginsStore.builtinPlugins.find((b) => b.definition.id === selectedPluginId.value) ?? null
  );
});

const activeHeading = computed(() => {
  if (shell.settingsTab === 'general') return i18n.t('general.title');
  if (shell.settingsTab === 'shortcuts') return i18n.t('shortcuts.title');
  if (shell.settingsTab === 'plugins') return i18n.t('plugins.title');
  if (shell.settingsTab === 'about') return i18n.t('about.title');
  if (selectedExternal.value) return selectedExternal.value.manifest.name;
  if (selectedBuiltin.value) return i18n.t(selectedBuiltin.value.definition.nameKey);
  return i18n.t('settings.title');
});

function formatPluginTabName(item: { id: string; name: string; isBuiltin: boolean }): string {
  return item.isBuiltin ? i18n.t(item.name as TranslationKey) : item.name;
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="shell.settingsOpen"
      role="dialog"
      aria-modal="true"
      :aria-label="i18n.t('settings.dialogAria')"
      class="fixed inset-0 z-50 flex items-center justify-center bg-[var(--vs-backdrop)] p-2 sm:p-6"
      @mousedown.self="shell.closeSettings()"
      @keydown.tab="trapFocusInContainer(dialogRef, $event)"
    >
      <div
        ref="dialogRef"
        tabindex="-1"
        class="w-full max-w-[920px] h-[min(660px,90vh)] rounded-[var(--vs-radius-md)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-app)] shadow-2xl overflow-hidden flex flex-col sm:flex-row focus:outline-none"
      >
        <!-- Left Navigation Sidebar -->
        <nav
          :aria-label="i18n.t('settings.title')"
          class="w-full sm:w-[218px] shrink-0 sm:h-full bg-[var(--vs-bg-sidebar)] border-b sm:border-b-0 sm:border-r border-[var(--vs-border)] py-3 px-2.5 flex sm:flex-col gap-3 sm:gap-5 overflow-x-auto sm:overflow-x-hidden sm:overflow-y-auto no-scrollbar select-none"
        >
          <!-- Section 1: System (General | Shortcuts | Plugins | About) -->
          <div class="shrink-0">
            <div
              class="hidden sm:block px-2.5 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--vs-text-muted)]"
            >
              {{ i18n.t('settings.coreSection') }}
            </div>
            <div class="flex sm:flex-col gap-1 sm:space-y-0.5">
              <button
                type="button"
                :aria-current="shell.settingsTab === 'general' ? 'page' : undefined"
                class="flex items-center gap-2.5 px-2.5 py-2 rounded-[var(--vs-radius-sm)] text-[13px] transition-colors cursor-pointer shrink-0 sm:w-full"
                :class="
                  shell.settingsTab === 'general'
                    ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)] font-medium'
                    : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
                "
                @click="shell.settingsTab = 'general'"
              >
                <SlidersHorizontal :size="15" class="shrink-0 opacity-85" />
                <span class="truncate">{{ i18n.t('settings.tabGeneral') }}</span>
              </button>

              <button
                type="button"
                :aria-current="shell.settingsTab === 'shortcuts' ? 'page' : undefined"
                class="flex items-center gap-2.5 px-2.5 py-2 rounded-[var(--vs-radius-sm)] text-[13px] transition-colors cursor-pointer shrink-0 sm:w-full"
                :class="
                  shell.settingsTab === 'shortcuts'
                    ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)] font-medium'
                    : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
                "
                @click="shell.settingsTab = 'shortcuts'"
              >
                <Keyboard :size="15" class="shrink-0 opacity-85" />
                <span class="truncate">{{ i18n.t('settings.tabShortcuts') }}</span>
              </button>

              <button
                type="button"
                :aria-current="shell.settingsTab === 'plugins' ? 'page' : undefined"
                class="flex items-center gap-2.5 px-2.5 py-2 rounded-[var(--vs-radius-sm)] text-[13px] transition-colors cursor-pointer shrink-0 sm:w-full"
                :class="
                  shell.settingsTab === 'plugins'
                    ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)] font-medium'
                    : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
                "
                @click="shell.settingsTab = 'plugins'"
              >
                <Puzzle :size="15" class="shrink-0 opacity-85" />
                <span class="truncate">{{ i18n.t('settings.tabPlugins') }}</span>
              </button>

              <button
                type="button"
                :aria-current="shell.settingsTab === 'about' ? 'page' : undefined"
                class="flex items-center gap-2.5 px-2.5 py-2 rounded-[var(--vs-radius-sm)] text-[13px] transition-colors cursor-pointer shrink-0 sm:w-full"
                :class="
                  shell.settingsTab === 'about'
                    ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)] font-medium'
                    : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
                "
                @click="shell.settingsTab = 'about'"
              >
                <Info :size="15" class="shrink-0 opacity-85" />
                <span class="truncate">{{ i18n.t('settings.tabAbout') }}</span>
              </button>
            </div>
          </div>

          <!-- Section 2: Active Configurable Plugins (visible on both desktop & mobile) -->
          <div
            v-if="pluginsStore.configurableActivePlugins.length > 0"
            class="shrink-0 flex sm:flex-col items-center sm:items-stretch gap-1 sm:gap-0 pl-2 sm:pl-0 border-l sm:border-l-0 border-[var(--vs-border)]"
          >
            <div
              class="hidden sm:block px-2.5 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--vs-text-muted)]"
            >
              {{ i18n.t('settings.pluginTabsSection') }}
            </div>
            <div class="flex sm:flex-col gap-1 sm:space-y-0.5">
              <button
                v-for="item in pluginsStore.configurableActivePlugins"
                :key="item.id"
                type="button"
                :aria-current="shell.settingsTab === `plugin:${item.id}` ? 'page' : undefined"
                :title="formatPluginTabName(item)"
                class="flex items-center gap-2.5 px-2.5 py-2 rounded-[var(--vs-radius-sm)] text-[13px] transition-colors cursor-pointer shrink-0 sm:w-full min-w-0"
                :class="
                  shell.settingsTab === `plugin:${item.id}`
                    ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)] font-medium'
                    : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
                "
                @click="shell.settingsTab = `plugin:${item.id}`"
              >
                <Puzzle :size="14" class="shrink-0 opacity-75" />
                <span class="truncate">{{ formatPluginTabName(item) }}</span>
              </button>
            </div>
          </div>
        </nav>

        <!-- Right Content Column -->
        <div class="flex-1 min-w-0 min-h-0 flex flex-col">
          <div
            class="h-[44px] shrink-0 px-5 sm:px-6 flex items-center justify-between border-b border-[var(--vs-border)] select-none"
          >
            <h2 class="text-[14px] font-semibold text-[var(--vs-text-primary)] truncate">
              {{ activeHeading }}
            </h2>
            <button
              type="button"
              :aria-label="i18n.t('settings.closeAria')"
              :title="i18n.t('settings.closeAria')"
              class="w-7 h-7 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-muted)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer shrink-0"
              @click="shell.closeSettings()"
            >
              <X :size="15" />
            </button>
          </div>

          <!-- Pinned-header views own their own internal scroll container -->
          <div
            v-if="usesPinnedHeaderLayout"
            class="flex-1 min-h-0 flex flex-col overflow-hidden"
          >
            <ShortcutsSettings v-if="shell.settingsTab === 'shortcuts'" />
            <PluginsManager v-else />
          </div>

          <!-- Standard scrollable settings pages -->
          <div
            v-else
            ref="contentScrollRef"
            class="flex-1 min-h-0 overflow-y-auto px-5 sm:px-6 py-5"
          >
            <GeneralSettings v-if="shell.settingsTab === 'general'" />
            <AboutSettings v-else-if="shell.settingsTab === 'about'" />
            <PluginSettingsView
              v-else-if="selectedExternal || selectedBuiltin"
              :key="selectedPluginId || ''"
              :external-plugin="selectedExternal"
              :builtin-plugin="selectedBuiltin"
            />
            <GeneralSettings v-else />
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
