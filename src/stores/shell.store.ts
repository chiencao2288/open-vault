import { acceptHMRUpdate, defineStore } from 'pinia';
import { ref } from 'vue';
import type { RightSidebarTabId, SettingsTabId, SystemPrefs } from '../types';
import { broadcastWindowSync } from '../lib/sync/windowSync';
import { DEFAULT_SYSTEM_PREFS } from '../lib/vault/constants';
import { loadLocalLanguage } from '../lib/i18n/storage';
import { isTauriRuntime } from '../lib/vault/tauriAdapter';
import {
  closeTauriSettingsWindow,
  closeTauriWindow,
  getCurrentThemeHint,
  isSettingsWindow,
  openTauriSettingsWindow,
} from '../lib/vault/tauriWindow';

/**
 * Pinia store managing workspace layout chrome and persistent UI preferences:
 * - Left File Explorer visibility, width, and folder expansion state
 * - Right Sidebar visibility (default hidden), width, and active panel tab
 * - Settings modal, Command Palette, and Notification Drawer toggles
 * - System preferences (auto-save, delete confirm, hidden files, notifications)
 */
export const useShellStore = defineStore('shell', () => {
  const sidebarOpen = ref<boolean>(true);
  const sidebarWidth = ref<number>(252);
  const expandedDirs = ref<Record<string, boolean>>({});

  // Strictly collapsed by default so there is no unwanted middle/right gap on first open
  const rightSidebarOpen = ref<boolean>(false);
  const rightSidebarWidth = ref<number>(272);
  const rightSidebarTab = ref<RightSidebarTabId>('outline');

  const settingsOpen = ref<boolean>(false);
  const settingsTab = ref<SettingsTabId>('general');
  const commandPaletteOpen = ref<boolean>(false);

  const systemPrefs = ref<SystemPrefs>({
    ...DEFAULT_SYSTEM_PREFS,
    language: loadLocalLanguage(),
  });

  /** Toggles left File Explorer panel visibility without losing expanded folder state. */
  function toggleSidebar(): void {
    sidebarOpen.value = !sidebarOpen.value;
  }

  /**
   * Explicitly sets left File Explorer panel visibility.
   *
   * @param open - Target visibility state.
   */
  function setSidebarOpen(open: boolean): void {
    sidebarOpen.value = open;
  }

  /**
   * Updates left File Explorer width, clamped to a comfortable desktop range.
   *
   * @param widthPx - Proposed width in pixels.
   */
  function setSidebarWidth(widthPx: number): void {
    sidebarWidth.value = Math.max(196, Math.min(420, Math.round(widthPx)));
  }

  /**
   * Checks whether a directory path is currently expanded in the File Explorer tree.
   *
   * @param path - Vault-relative directory path.
   * @returns `true` if expanded.
   */
  function isDirExpanded(path: string): boolean {
    return Boolean(expandedDirs.value[path]);
  }

  /**
   * Toggles expansion state for a directory path in the File Explorer tree.
   *
   * @param path - Vault-relative directory path.
   */
  function toggleDirExpanded(path: string): void {
    expandedDirs.value = {
      ...expandedDirs.value,
      [path]: !expandedDirs.value[path],
    };
  }

  /**
   * Expands a directory path (and all ancestor directory paths) in the File Explorer tree.
   *
   * @param dirPath - Vault-relative directory path.
   */
  function expandDir(dirPath: string): void {
    if (!dirPath) return;
    const parts = dirPath.split('/').filter(Boolean);
    const next = { ...expandedDirs.value };
    let acc = '';
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      next[acc] = true;
    }
    expandedDirs.value = next;
  }

  /** Collapses every expanded directory in the File Explorer tree. */
  function collapseAllDirs(): void {
    expandedDirs.value = {};
  }

  /** Toggles right sidebar visibility. */
  function toggleRightSidebar(): void {
    rightSidebarOpen.value = !rightSidebarOpen.value;
  }

  /**
   * Selects a right sidebar tab; clicking the active tab while open collapses the panel.
   *
   * @param tab - Target {@link RightSidebarTabId}.
   */
  function selectRightSidebarTab(tab: RightSidebarTabId): void {
    if (rightSidebarOpen.value && rightSidebarTab.value === tab) {
      rightSidebarOpen.value = false;
    } else {
      rightSidebarTab.value = tab;
      rightSidebarOpen.value = true;
    }
  }

  /**
   * Updates right sidebar width, clamped to a safe desktop range.
   *
   * @param widthPx - Proposed width in pixels.
   */
  function setRightSidebarWidth(widthPx: number): void {
    rightSidebarWidth.value = Math.max(210, Math.min(420, Math.round(widthPx)));
  }

  /**
   * Opens Settings (dedicated native window in Tauri desktop, or modal overlay in web browsers).
   *
   * @param tab - Target {@link SettingsTabId}.
   */
  function openSettings(tab: SettingsTabId = 'general'): void {
    settingsTab.value = tab;
    if (isSettingsWindow()) {
      return;
    }
    if (isTauriRuntime()) {
      broadcastWindowSync({ type: 'settings:focus-tab', tab });
      void openTauriSettingsWindow(tab, getCurrentThemeHint());
      return;
    }
    settingsOpen.value = true;
  }

  /** Closes the Settings window or modal. */
  function closeSettings(): void {
    if (isSettingsWindow()) {
      void closeTauriWindow();
      return;
    }
    settingsOpen.value = false;
    if (isTauriRuntime()) {
      void closeTauriSettingsWindow();
    }
  }

  /**
   * Replaces or merges system preferences in memory.
   *
   * @param patch - Partial preference fields to apply.
   */
  function patchSystemPrefs(patch: Partial<SystemPrefs>): void {
    systemPrefs.value = {
      ...systemPrefs.value,
      ...patch,
    };
  }

  return {
    sidebarOpen,
    sidebarWidth,
    expandedDirs,
    rightSidebarOpen,
    rightSidebarWidth,
    rightSidebarTab,
    settingsOpen,
    settingsTab,
    commandPaletteOpen,
    systemPrefs,
    toggleSidebar,
    setSidebarOpen,
    setSidebarWidth,
    isDirExpanded,
    toggleDirExpanded,
    expandDir,
    collapseAllDirs,
    toggleRightSidebar,
    selectRightSidebarTab,
    setRightSidebarWidth,
    openSettings,
    closeSettings,
    patchSystemPrefs,
  };
});

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useShellStore, import.meta.hot));
}
