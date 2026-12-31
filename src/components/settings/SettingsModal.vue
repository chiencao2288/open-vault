<script setup lang="ts">
import { computed } from 'vue';
import { Puzzle, SlidersHorizontal, X } from 'lucide-vue-next';
import { useI18nStore } from '../../stores/i18n.store';
import { usePluginsStore } from '../../stores/plugins.store';
import { useShellStore } from '../../stores/shell.store';
import GeneralSettings from './GeneralSettings.vue';
import PluginDetailTab from './PluginDetailTab.vue';
import PluginsSettings from './PluginsSettings.vue';

const props = withDefaults(
  defineProps<{
    standalone?: boolean;
  }>(),
  {
    standalone: false,
  }
);

const i18n = useI18nStore();
const pluginsStore = usePluginsStore();
const shell = useShellStore();

const selectedPlugin = computed(() => {
  if (!shell.settingsTab.startsWith('plugin:')) return null;
  const id = shell.settingsTab.slice('plugin:'.length);
  return pluginsStore.plugins.find((p) => p.manifest.id === id) ?? null;
});

const activeHeading = computed(() => {
  if (shell.settingsTab === 'general') return i18n.t('general.title');
  if (shell.settingsTab === 'plugins') return i18n.t('plugins.title');
  return selectedPlugin.value?.manifest.name ?? i18n.t('settings.title');
});
</script>

<template>
  <!-- Standalone Dedicated Settings Window Mode -->
  <div
    v-if="props.standalone"
    class="flex-1 min-h-0 w-full bg-[var(--vs-bg-app)] overflow-hidden flex"
  >
    <!-- Left 2-Section Sidebar (System + Plugin) -->
    <aside
      class="w-[216px] shrink-0 h-full bg-[var(--vs-bg-sidebar)] border-r border-[var(--vs-border)] py-3.5 px-2.5 flex flex-col gap-5 overflow-y-auto select-none"
    >
      <!-- Section 1: System -->
      <div>
        <div
          class="px-2.5 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--vs-text-muted)]"
        >
          {{ i18n.t('settings.coreSection') }}
        </div>
        <div class="space-y-0.5">
          <button
            type="button"
            class="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[var(--vs-radius-sm)] text-[13px] transition-colors cursor-pointer"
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
            class="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[var(--vs-radius-sm)] text-[13px] transition-colors cursor-pointer"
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
        </div>
      </div>

      <!-- Section 2: Active Plugins -->
      <div>
        <div
          class="px-2.5 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--vs-text-muted)]"
        >
          {{ i18n.t('settings.pluginTabsSection') }}
        </div>
        <div
          v-if="pluginsStore.activePlugins.length === 0"
          class="px-2.5 py-1.5 text-[12px] text-[var(--vs-text-muted)]"
        >
          {{ i18n.t('settings.noActivePlugins') }}
        </div>
        <div v-else class="space-y-0.5">
          <button
            v-for="plugin in pluginsStore.activePlugins"
            :key="plugin.manifest.id"
            type="button"
            class="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[var(--vs-radius-sm)] text-[13px] transition-colors cursor-pointer"
            :class="
              shell.settingsTab === `plugin:${plugin.manifest.id}`
                ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)] font-medium'
                : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
            "
            @click="shell.settingsTab = `plugin:${plugin.manifest.id}`"
          >
            <Puzzle :size="14" class="shrink-0 opacity-75" />
            <span class="truncate">{{ plugin.manifest.name }}</span>
          </button>
        </div>
      </div>
    </aside>

    <!-- Right Content Column -->
    <div class="flex-1 min-w-0 h-full flex flex-col">
      <div
        class="h-[42px] shrink-0 px-6 flex items-center justify-between border-b border-[var(--vs-border)] select-none"
      >
        <h2 class="text-[14px] font-semibold text-[var(--vs-text-primary)] truncate">
          {{ activeHeading }}
        </h2>
      </div>

      <div class="flex-1 overflow-y-auto px-6 py-5">
        <GeneralSettings v-if="shell.settingsTab === 'general'" />
        <PluginsSettings v-else-if="shell.settingsTab === 'plugins'" />
        <PluginDetailTab v-else-if="selectedPlugin" :key="selectedPlugin.manifest.id" :plugin="selectedPlugin" />
        <PluginsSettings v-else />
      </div>
    </div>
  </div>

  <!-- Browser Fallback Modal Overlay Mode -->
  <Teleport v-else to="body">
    <div
      v-if="shell.settingsOpen"
      role="dialog"
      aria-modal="true"
      :aria-label="i18n.t('settings.dialogAria')"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 sm:p-6"
      @mousedown.self="shell.closeSettings()"
    >
      <div
        class="w-full max-w-[880px] h-[min(640px,86vh)] rounded-[var(--vs-radius-md)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-app)] shadow-2xl overflow-hidden flex"
      >
        <!-- Left 2-Section Sidebar (System + Plugin) without redundant top strip -->
        <aside
          class="w-[216px] shrink-0 h-full bg-[var(--vs-bg-sidebar)] border-r border-[var(--vs-border)] py-3.5 px-2.5 flex flex-col gap-5 overflow-y-auto select-none"
        >
          <!-- Section 1: System -->
          <div>
            <div
              class="px-2.5 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--vs-text-muted)]"
            >
              {{ i18n.t('settings.coreSection') }}
            </div>
            <div class="space-y-0.5">
              <button
                type="button"
                class="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[var(--vs-radius-sm)] text-[13px] transition-colors cursor-pointer"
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
                class="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[var(--vs-radius-sm)] text-[13px] transition-colors cursor-pointer"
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
            </div>
          </div>

          <!-- Section 2: Active Plugins -->
          <div>
            <div
              class="px-2.5 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--vs-text-muted)]"
            >
              {{ i18n.t('settings.pluginTabsSection') }}
            </div>
            <div
              v-if="pluginsStore.activePlugins.length === 0"
              class="px-2.5 py-1.5 text-[12px] text-[var(--vs-text-muted)]"
            >
              {{ i18n.t('settings.noActivePlugins') }}
            </div>
            <div v-else class="space-y-0.5">
              <button
                v-for="plugin in pluginsStore.activePlugins"
                :key="plugin.manifest.id"
                type="button"
                class="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[var(--vs-radius-sm)] text-[13px] transition-colors cursor-pointer"
                :class="
                  shell.settingsTab === `plugin:${plugin.manifest.id}`
                    ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)] font-medium'
                    : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
                "
                @click="shell.settingsTab = `plugin:${plugin.manifest.id}`"
              >
                <Puzzle :size="14" class="shrink-0 opacity-75" />
                <span class="truncate">{{ plugin.manifest.name }}</span>
              </button>
            </div>
          </div>
        </aside>

        <!-- Right Content Column (single compact top bar, zero extra middle gap) -->
        <div class="flex-1 min-w-0 h-full flex flex-col">
          <div
            class="h-[42px] shrink-0 px-6 flex items-center justify-between border-b border-[var(--vs-border)] select-none"
          >
            <h2 class="text-[14px] font-semibold text-[var(--vs-text-primary)] truncate">
              {{ activeHeading }}
            </h2>
            <button
              type="button"
              :aria-label="i18n.t('settings.closeAria')"
              class="w-7 h-7 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-muted)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer"
              @click="shell.closeSettings()"
            >
              <X :size="15" />
            </button>
          </div>

          <div class="flex-1 overflow-y-auto px-6 py-5">
            <GeneralSettings v-if="shell.settingsTab === 'general'" />
            <PluginsSettings v-else-if="shell.settingsTab === 'plugins'" />
            <PluginDetailTab v-else-if="selectedPlugin" :key="selectedPlugin.manifest.id" :plugin="selectedPlugin" />
            <PluginsSettings v-else />
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
