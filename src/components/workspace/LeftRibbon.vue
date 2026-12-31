<script setup lang="ts">
import {
  FolderSync,
  PanelLeft,
  Search,
  Settings,
} from 'lucide-vue-next';
import { resolvePluginIcon } from '../../lib/plugins/pluginIcons';
import { useI18nStore } from '../../stores/i18n.store';
import { usePluginsStore } from '../../stores/plugins.store';
import { useShellStore } from '../../stores/shell.store';
import { useVaultStore } from '../../stores/vault.store';

const i18n = useI18nStore();
const pluginsStore = usePluginsStore();
const shell = useShellStore();
const vault = useVaultStore();
</script>

<template>
  <nav
    :aria-label="i18n.t('ribbon.navAria')"
    class="w-[44px] shrink-0 h-full flex flex-col items-center justify-between py-2.5 bg-[var(--vs-bg-ribbon)] border-r border-[var(--vs-border)] select-none"
  >
    <!-- Top Controls -->
    <div class="flex flex-col items-center gap-1.5">
      <button
        type="button"
        :aria-label="shell.sidebarOpen ? i18n.t('ribbon.hideSidebar') : i18n.t('ribbon.showSidebar')"
        :aria-pressed="shell.sidebarOpen"
        :title="shell.sidebarOpen ? i18n.t('ribbon.hideSidebar') : i18n.t('ribbon.showSidebar')"
        class="w-8 h-8 rounded-[var(--vs-radius-sm)] flex items-center justify-center transition-colors cursor-pointer"
        :class="
          shell.sidebarOpen
            ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
            : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
        "
        @click="shell.toggleSidebar()"
      >
        <PanelLeft :size="17" />
      </button>

      <button
        type="button"
        :aria-label="i18n.t('ribbon.commandPalette')"
        :title="i18n.t('ribbon.commandPalette')"
        class="w-8 h-8 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer"
        @click="shell.commandPaletteOpen = true"
      >
        <Search :size="17" />
      </button>

      <!-- Plugin-registered ribbon actions -->
      <div
        v-if="pluginsStore.pluginRibbonActions.length > 0"
        class="w-5 h-px bg-[var(--vs-border)] my-1"
      />
      <button
        v-for="action in pluginsStore.pluginRibbonActions"
        :key="action.id"
        type="button"
        :aria-label="action.label"
        :title="action.label"
        class="w-8 h-8 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[11px] font-semibold text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer"
        @click="action.onClick()"
      >
        <component :is="resolvePluginIcon(action.icon)" v-if="resolvePluginIcon(action.icon)" :size="17" />
        <template v-else>
          {{ action.iconText || action.label.slice(0, 2).toUpperCase() }}
        </template>
      </button>
    </div>

    <!-- Bottom Controls -->
    <div class="flex flex-col items-center gap-1.5">
      <button
        type="button"
        :aria-label="i18n.t('ribbon.switchVault')"
        :title="i18n.t('ribbon.switchVault')"
        class="w-8 h-8 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer"
        @click="vault.openVaultSwitcher()"
      >
        <FolderSync :size="17" />
      </button>

      <button
        type="button"
        :aria-label="i18n.t('ribbon.settings')"
        :title="i18n.t('ribbon.settings')"
        class="w-8 h-8 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer"
        @click="shell.openSettings('general')"
      >
        <Settings :size="17" />
      </button>
    </div>
  </nav>
</template>
