<script setup lang="ts">
import { computed } from 'vue';
import {
  Bell,
  Command,
  FolderSync,
  Moon,
  PanelLeft,
  PanelRight,
  Puzzle,
  Settings,
  Sun,
} from 'lucide-vue-next';
import { slotRegistry } from '../kernel/slotRegistry';
import { resolvePluginIcon } from '../kernel/pluginIcons';
import { useI18nStore } from '../stores/i18n.store';
import { useOverlayStore } from '../stores/overlay.store';
import { CORE_NOTIFICATIONS_PANEL_ID, useShellStore } from '../stores/shell.store';
import { useThemeStore } from '../stores/theme.store';
import { useVaultStore } from '../stores/vault.store';
import type { RibbonActionSlot, SidebarPanelSlot, SlotSide } from '../types';

const props = defineProps<{
  side: SlotSide;
}>();

const i18n = useI18nStore();
const overlay = useOverlayStore();
const shell = useShellStore();
const theme = useThemeStore();
const vault = useVaultStore();

const panels = computed<SidebarPanelSlot[]>(() => slotRegistry.getSidebarPanels(props.side));
const actions = computed<RibbonActionSlot[]>(() => slotRegistry.getRibbonActions(props.side));

function resolveText(v: string | (() => string)): string {
  return typeof v === 'function' ? v() : v;
}

function isPanelActive(panelId: string): boolean {
  if (props.side === 'left') {
    return shell.sidebarOpen && shell.resolvedLeftPanelId === panelId;
  }
  return shell.rightSidebarOpen && shell.resolvedRightPanelId === panelId;
}

function handlePanelClick(panelId: string): void {
  if (props.side === 'left') shell.selectLeftSidebarPanel(panelId);
  else shell.selectRightSidebarPanel(panelId);
}

function isActionActive(action: RibbonActionSlot): boolean {
  if (typeof action.active === 'function') return action.active();
  return Boolean(action.active);
}

function toggleColorMode(): void {
  void vault.setBaseMode(theme.effectiveBaseMode === 'dark' ? 'light' : 'dark');
}
</script>

<template>
  <nav
    :aria-label="props.side === 'left' ? i18n.t('ribbon.navAria') : i18n.t('rightRibbon.navAria')"
    class="vs-glass-ribbon w-[44px] h-full shrink-0 flex flex-col items-center justify-between py-2.5 bg-[var(--vs-bg-ribbon)] select-none"
    :class="props.side === 'left' ? 'border-r border-[var(--vs-border)]' : 'border-l border-[var(--vs-border)]'"
  >
    <!-- Top Section: Slot-Registered Sidebar Panels & Ribbon Actions -->
    <div class="flex-1 min-h-0 w-full overflow-y-auto no-scrollbar flex flex-col items-center gap-1.5">
      <!-- Fallback sidebar toggle if no panels are registered yet -->
      <button
        v-if="panels.length === 0 && props.side === 'left'"
        type="button"
        :title="shell.sidebarOpen ? i18n.t('ribbon.hideSidebar') : i18n.t('ribbon.showSidebar')"
        :aria-label="shell.sidebarOpen ? i18n.t('ribbon.hideSidebar') : i18n.t('ribbon.showSidebar')"
        :aria-pressed="shell.sidebarOpen"
        class="relative w-8 h-8 rounded-[var(--vs-radius-sm)] flex items-center justify-center transition-colors cursor-pointer"
        :class="
          shell.sidebarOpen
            ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
            : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
        "
        @click="shell.toggleSidebar()"
      >
        <PanelLeft :size="17" />
      </button>

      <!-- Registered Sidebar Panel Switchers (Slot 3) -->
      <button
        v-for="panel in panels"
        :key="panel.id"
        type="button"
        :title="resolveText(panel.title)"
        :aria-label="resolveText(panel.title)"
        :aria-pressed="isPanelActive(panel.id)"
        class="relative w-8 h-8 shrink-0 rounded-[var(--vs-radius-sm)] flex items-center justify-center transition-colors cursor-pointer"
        :class="
          isPanelActive(panel.id)
            ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
            : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
        "
        @click="handlePanelClick(panel.id)"
      >
        <span
          v-if="isPanelActive(panel.id)"
          aria-hidden="true"
          class="pointer-events-none absolute top-1.5 bottom-1.5 w-[2px] rounded-full bg-[var(--vs-accent)]"
          :class="props.side === 'left' ? '-left-[6px]' : '-right-[6px]'"
        />
        <component :is="panel.icon" v-if="panel.icon" :size="17" />
        <component
          :is="resolvePluginIcon(panel.iconName)"
          v-else-if="resolvePluginIcon(panel.iconName)"
          :size="17"
        />
        <span v-else-if="panel.iconText" class="text-[12px] font-semibold leading-none">
          {{ panel.iconText }}
        </span>
        <PanelRight v-else-if="props.side === 'right'" :size="17" />
        <PanelLeft v-else :size="17" />
      </button>

      <!-- Core Command Palette shortcut on Left Ribbon -->
      <button
        v-if="props.side === 'left'"
        type="button"
        :title="i18n.t('ribbon.commandPalette')"
        :aria-label="i18n.t('ribbon.commandPalette')"
        class="w-8 h-8 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer"
        @click="shell.commandPaletteOpen = true"
      >
        <Command :size="17" />
      </button>

      <!-- Divider when custom ribbon actions exist -->
      <div
        v-if="actions.length > 0"
        class="w-5 my-1 border-t border-[var(--vs-border)]"
      />

      <!-- Registered Ribbon Actions (Slot 4) -->
      <button
        v-for="action in actions"
        :key="action.id"
        type="button"
        :title="resolveText(action.label)"
        :aria-label="resolveText(action.label)"
        :aria-pressed="action.active !== undefined ? isActionActive(action) : undefined"
        class="w-8 h-8 rounded-[var(--vs-radius-sm)] flex items-center justify-center transition-colors cursor-pointer"
        :class="
          isActionActive(action)
            ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
            : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
        "
        @click="action.onClick()"
      >
        <component :is="action.icon" v-if="action.icon" :size="17" />
        <component
          :is="resolvePluginIcon(action.iconName)"
          v-else-if="resolvePluginIcon(action.iconName)"
          :size="17"
        />
        <span v-else-if="action.iconText" class="text-[12px] font-semibold leading-none">
          {{ action.iconText }}
        </span>
        <Puzzle v-else :size="16" />
      </button>
    </div>

    <!-- Bottom Section: Core Shell Utilities -->
    <div class="shrink-0 pt-2 flex flex-col items-center gap-1.5">
      <template v-if="props.side === 'left'">
        <!-- Notification Center Toggle (opens in Right Dock) -->
        <button
          type="button"
          :title="i18n.t('ribbon.notifications')"
          :aria-label="i18n.t('ribbon.notifications')"
          :aria-pressed="
            shell.rightSidebarOpen && shell.resolvedRightPanelId === CORE_NOTIFICATIONS_PANEL_ID
          "
          class="relative w-8 h-8 rounded-[var(--vs-radius-sm)] flex items-center justify-center transition-colors cursor-pointer"
          :class="
            shell.rightSidebarOpen && shell.resolvedRightPanelId === CORE_NOTIFICATIONS_PANEL_ID
              ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
              : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
          "
          @click="shell.selectRightSidebarPanel(CORE_NOTIFICATIONS_PANEL_ID)"
        >
          <Bell :size="17" />
          <span
            v-if="overlay.unreadCount > 0"
            class="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[var(--vs-accent)] ring-2 ring-[var(--vs-bg-ribbon)]"
          />
        </button>

        <!-- Switch Vault (In-Window Modal) -->
        <button
          type="button"
          :title="i18n.t('ribbon.switchVault')"
          :aria-label="i18n.t('ribbon.switchVault')"
          class="w-8 h-8 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer"
          @click="vault.openVaultSwitcher()"
        >
          <FolderSync :size="17" />
        </button>

        <!-- Open Settings (In-Window Modal) -->
        <button
          type="button"
          :title="i18n.t('ribbon.settings')"
          :aria-label="i18n.t('ribbon.settings')"
          class="w-8 h-8 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer"
          @click="shell.openSettings('general')"
        >
          <Settings :size="17" />
        </button>
      </template>

      <template v-else>
        <!-- Quick Dark/Light Theme Toggle -->
        <button
          type="button"
          :title="i18n.t('rightRibbon.toggleTheme')"
          :aria-label="i18n.t('rightRibbon.toggleTheme')"
          class="w-8 h-8 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer"
          @click="toggleColorMode"
        >
          <Sun v-if="theme.effectiveBaseMode === 'dark'" :size="16" />
          <Moon v-else :size="16" />
        </button>
      </template>
    </div>
  </nav>
</template>
