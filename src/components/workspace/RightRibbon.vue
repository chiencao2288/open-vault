<script setup lang="ts">
import { Bell, Info, ListTree, Moon, PanelRight, Sun } from 'lucide-vue-next';
import { useI18nStore } from '../../stores/i18n.store';
import { useOverlayStore } from '../../stores/overlay.store';
import { useShellStore } from '../../stores/shell.store';
import { useThemeStore } from '../../stores/theme.store';
import { useVaultStore } from '../../stores/vault.store';

const i18n = useI18nStore();
const overlay = useOverlayStore();
const shell = useShellStore();
const theme = useThemeStore();
const vault = useVaultStore();
</script>

<template>
  <nav
    :aria-label="i18n.t('rightRibbon.navAria')"
    class="w-[44px] shrink-0 h-full flex flex-col items-center justify-between py-2.5 bg-[var(--vs-bg-ribbon)] border-l border-[var(--vs-border)] select-none"
  >
    <div class="flex flex-col items-center gap-1.5">
      <button
        type="button"
        :aria-label="
          shell.rightSidebarOpen
            ? i18n.t('rightRibbon.hideSidebar')
            : i18n.t('rightRibbon.showSidebar')
        "
        :aria-pressed="shell.rightSidebarOpen"
        :title="
          shell.rightSidebarOpen
            ? i18n.t('rightRibbon.hideSidebar')
            : i18n.t('rightRibbon.showSidebar')
        "
        class="w-8 h-8 rounded-[var(--vs-radius-sm)] flex items-center justify-center transition-colors cursor-pointer"
        :class="
          shell.rightSidebarOpen
            ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
            : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
        "
        @click="shell.toggleRightSidebar()"
      >
        <PanelRight :size="17" />
      </button>

      <button
        type="button"
        :aria-label="i18n.t('rightRibbon.outline')"
        :aria-pressed="shell.rightSidebarOpen && shell.rightSidebarTab === 'outline'"
        :title="i18n.t('rightRibbon.outline')"
        class="w-8 h-8 rounded-[var(--vs-radius-sm)] flex items-center justify-center transition-colors cursor-pointer"
        :class="
          shell.rightSidebarOpen && shell.rightSidebarTab === 'outline'
            ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
            : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
        "
        @click="shell.selectRightSidebarTab('outline')"
      >
        <ListTree :size="17" />
      </button>

      <button
        type="button"
        :aria-label="i18n.t('rightRibbon.info')"
        :aria-pressed="shell.rightSidebarOpen && shell.rightSidebarTab === 'info'"
        :title="i18n.t('rightRibbon.info')"
        class="w-8 h-8 rounded-[var(--vs-radius-sm)] flex items-center justify-center transition-colors cursor-pointer"
        :class="
          shell.rightSidebarOpen && shell.rightSidebarTab === 'info'
            ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
            : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
        "
        @click="shell.selectRightSidebarTab('info')"
      >
        <Info :size="17" />
      </button>

      <button
        type="button"
        :aria-label="i18n.t('ribbon.notifications')"
        :aria-pressed="shell.rightSidebarOpen && shell.rightSidebarTab === 'notifications'"
        :title="i18n.t('ribbon.notifications')"
        class="relative w-8 h-8 rounded-[var(--vs-radius-sm)] flex items-center justify-center transition-colors cursor-pointer"
        :class="
          shell.rightSidebarOpen && shell.rightSidebarTab === 'notifications'
            ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
            : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
        "
        @click="shell.selectRightSidebarTab('notifications')"
      >
        <Bell :size="17" />
        <span
          v-if="overlay.unreadCount > 0"
          class="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[var(--vs-accent)]"
        />
      </button>
    </div>

    <div class="flex flex-col items-center gap-1.5">
      <button
        type="button"
        :aria-label="i18n.t('rightRibbon.toggleTheme')"
        :title="i18n.t('rightRibbon.toggleTheme')"
        class="w-8 h-8 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer"
        @click="vault.setBaseMode(theme.effectiveBaseMode === 'dark' ? 'light' : 'dark')"
      >
        <Sun v-if="theme.effectiveBaseMode === 'dark'" :size="17" />
        <Moon v-else :size="17" />
      </button>
    </div>
  </nav>
</template>
