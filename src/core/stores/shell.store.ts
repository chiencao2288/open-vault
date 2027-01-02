import { acceptHMRUpdate, defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';
import { loadLocalLanguage } from '../i18n/storage';
import { slotRegistry } from '../kernel/slotRegistry';
import { getTauriInternals } from '../platform/capabilities';
import { hideAllEmbeddedBrowsers } from '../platform/windowControls';
import type { DevCliStatus, SettingsTabId, SystemPrefs } from '../types';
import { DEFAULT_SYSTEM_PREFS } from '../vault/constants';

/** Special built-in Core sidebar panel ID for the Notification Center inbox. */
export const CORE_NOTIFICATIONS_PANEL_ID = 'core:notifications';

/**
 * Pure single-window Pinia store managing workspace layout chrome:
 * - Generic Left & Right Dock visibility, width, and active panel IDs (driven by `slotRegistry`)
 * - In-window Settings modal, Vault Switcher modal, and Command Palette toggles
 * - Folder expansion state (shared helper for explorer plugins)
 * - System preferences and Developer CLI Bridge status
 *
 * Automatically calls {@link hideAllEmbeddedBrowsers} whenever any modal opens so
 * native child webviews never obscure modal surfaces.
 */
export const useShellStore = defineStore('core-shell', () => {
  const sidebarOpen = ref<boolean>(true);
  const sidebarWidth = ref<number>(252);
  const leftSidebarPanelId = ref<string | null>(null);
  const expandedDirs = ref<Record<string, boolean>>({});

  const rightSidebarOpen = ref<boolean>(false);
  const rightSidebarWidth = ref<number>(272);
  const rightSidebarPanelId = ref<string | null>(null);

  const settingsOpen = ref<boolean>(false);
  const settingsTab = ref<SettingsTabId>('general');
  const launcherModalOpen = ref<boolean>(false);
  const commandPaletteOpen = ref<boolean>(false);

  const systemPrefs = ref<SystemPrefs>({
    ...DEFAULT_SYSTEM_PREFS,
    language: loadLocalLanguage(),
  });

  const devCliStatus = ref<DevCliStatus | null>(null);
  const devCliEnabled = computed<boolean>(() => Boolean(devCliStatus.value?.running));

  // Ensure native embedded browser child webviews never cover in-window modals
  watch(
    () => settingsOpen.value || launcherModalOpen.value || commandPaletteOpen.value,
    (anyModalOpen) => {
      if (anyModalOpen) {
        void hideAllEmbeddedBrowsers();
      }
    }
  );

  /**
   * Resolves the currently active Left Dock panel ID, automatically falling back to
   * the first registered left panel when unset or unregistered.
   */
  const resolvedLeftPanelId = computed<string | null>(() => {
    const panels = slotRegistry.getSidebarPanels('left');
    if (leftSidebarPanelId.value && panels.some((p) => p.id === leftSidebarPanelId.value)) {
      return leftSidebarPanelId.value;
    }
    return panels[0]?.id ?? null;
  });

  /**
   * Resolves the currently active Right Dock panel ID (supporting both plugin panels
   * and the core Notification Center panel).
   */
  const resolvedRightPanelId = computed<string | null>(() => {
    if (rightSidebarPanelId.value === CORE_NOTIFICATIONS_PANEL_ID) {
      return CORE_NOTIFICATIONS_PANEL_ID;
    }
    const panels = slotRegistry.getSidebarPanels('right');
    if (rightSidebarPanelId.value && panels.some((p) => p.id === rightSidebarPanelId.value)) {
      return rightSidebarPanelId.value;
    }
    return panels[0]?.id ?? CORE_NOTIFICATIONS_PANEL_ID;
  });

  /** Hydrates Developer CLI Bridge status from the native Tauri backend. */
  async function refreshDevCliStatus(): Promise<DevCliStatus | null> {
    const tauri = getTauriInternals();
    if (!tauri) return null;
    try {
      const status = await tauri.invoke<DevCliStatus>('dev_get_cli_status');
      devCliStatus.value = status;
      return status;
    } catch {
      return null;
    }
  }

  /**
   * Enables or disables the native Developer CLI Bridge (`127.0.0.1`) at runtime.
   *
   * @param  enabled
   *         Desired enabled state.
   * @returns Updated {@link DevCliStatus} or `null` outside Tauri.
   */
  async function setDevCliEnabled(enabled: boolean): Promise<DevCliStatus | null> {
    const tauri = getTauriInternals();
    if (!tauri) return null;
    const status = await tauri.invoke<DevCliStatus>('dev_set_cli_enabled', { enabled });
    devCliStatus.value = status;
    return status;
  }

  /** Toggles Left Dock panel visibility. */
  function toggleSidebar(): void {
    sidebarOpen.value = !sidebarOpen.value;
  }

  /**
   * Selects a Left Dock sidebar panel; clicking the already-active panel collapses the dock.
   *
   * @param  panelId
   *         Registered left {@link SidebarPanelSlot} ID.
   */
  function selectLeftSidebarPanel(panelId: string): void {
    if (sidebarOpen.value && resolvedLeftPanelId.value === panelId) {
      sidebarOpen.value = false;
    } else {
      leftSidebarPanelId.value = panelId;
      sidebarOpen.value = true;
    }
  }

  /** Updates Left Dock width, clamped to a comfortable desktop range. */
  function setSidebarWidth(widthPx: number): void {
    sidebarWidth.value = Math.max(196, Math.min(420, Math.round(widthPx)));
  }

  /** Checks whether a directory path is currently expanded in the explorer tree. */
  function isDirExpanded(path: string): boolean {
    return Boolean(expandedDirs.value[path]);
  }

  /** Toggles expansion state for a directory path. */
  function toggleDirExpanded(path: string): void {
    expandedDirs.value = {
      ...expandedDirs.value,
      [path]: !expandedDirs.value[path],
    };
  }

  /** Expands a directory path and all ancestor paths. */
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

  /** Collapses every expanded directory. */
  function collapseAllDirs(): void {
    expandedDirs.value = {};
  }

  /**
   * Remaps expanded folder keys when a directory is renamed or moved so its
   * expanded state (and that of any expanded descendants) is preserved cleanly.
   *
   * @param  oldPath
   *         Previous Vault-relative directory path.
   * @param  newPath
   *         New Vault-relative directory path.
   */
  function remapExpandedDirs(oldPath: string, newPath: string): void {
    if (!oldPath || oldPath === newPath) return;
    const prefix = `${oldPath}/`;
    const next: Record<string, boolean> = {};
    let changed = false;

    for (const [key, val] of Object.entries(expandedDirs.value)) {
      if (key === oldPath) {
        if (val) next[newPath] = true;
        changed = true;
      } else if (key.startsWith(prefix)) {
        const remapped = `${newPath}/${key.slice(prefix.length)}`;
        if (val) next[remapped] = true;
        changed = true;
      } else {
        next[key] = val;
      }
    }

    if (changed) {
      expandedDirs.value = next;
    }
  }

  /**
   * Removes expanded folder state entries for a deleted directory and its descendants.
   *
   * @param  deletedPath
   *         Deleted Vault-relative path.
   */
  function pruneExpandedDirs(deletedPath: string): void {
    if (!deletedPath) return;
    const prefix = `${deletedPath}/`;
    const next: Record<string, boolean> = {};
    let changed = false;

    for (const [key, val] of Object.entries(expandedDirs.value)) {
      if (key === deletedPath || key.startsWith(prefix)) {
        changed = true;
        continue;
      }
      next[key] = val;
    }

    if (changed) {
      expandedDirs.value = next;
    }
  }

  /** Toggles Right Dock panel visibility. */
  function toggleRightSidebar(): void {
    rightSidebarOpen.value = !rightSidebarOpen.value;
  }

  /**
   * Selects a Right Dock panel (plugin panel or `CORE_NOTIFICATIONS_PANEL_ID`);
   * clicking the active panel while open collapses the right dock.
   *
   * @param  panelId
   *         Target right panel identifier.
   */
  function selectRightSidebarPanel(panelId: string): void {
    if (rightSidebarOpen.value && resolvedRightPanelId.value === panelId) {
      rightSidebarOpen.value = false;
    } else {
      rightSidebarPanelId.value = panelId;
      rightSidebarOpen.value = true;
    }
  }

  /** Updates Right Dock width, clamped to a safe desktop range. */
  function setRightSidebarWidth(widthPx: number): void {
    rightSidebarWidth.value = Math.max(210, Math.min(420, Math.round(widthPx)));
  }

  /**
   * Opens the single-window in-app Settings modal on `tab`.
   *
   * @param  tab
   *         Target {@link SettingsTabId} (defaults to `'general'`).
   */
  function openSettings(tab: SettingsTabId = 'general'): void {
    settingsTab.value = tab;
    settingsOpen.value = true;
  }

  /** Closes the in-app Settings modal. */
  function closeSettings(): void {
    settingsOpen.value = false;
  }

  /** Opens the in-app Vault Switcher modal overlay. */
  function openLauncherModal(): void {
    launcherModalOpen.value = true;
  }

  /** Closes the in-app Vault Switcher modal overlay. */
  function closeLauncherModal(): void {
    launcherModalOpen.value = false;
  }

  /** Merges partial system preferences in memory. */
  function patchSystemPrefs(patch: Partial<SystemPrefs>): void {
    systemPrefs.value = {
      ...systemPrefs.value,
      ...patch,
    };
  }

  return {
    sidebarOpen,
    sidebarWidth,
    leftSidebarPanelId,
    resolvedLeftPanelId,
    expandedDirs,
    rightSidebarOpen,
    rightSidebarWidth,
    rightSidebarPanelId,
    resolvedRightPanelId,
    settingsOpen,
    settingsTab,
    launcherModalOpen,
    commandPaletteOpen,
    systemPrefs,
    devCliStatus,
    devCliEnabled,
    toggleSidebar,
    selectLeftSidebarPanel,
    setSidebarWidth,
    isDirExpanded,
    toggleDirExpanded,
    expandDir,
    collapseAllDirs,
    remapExpandedDirs,
    pruneExpandedDirs,
    toggleRightSidebar,
    selectRightSidebarPanel,
    setRightSidebarWidth,
    openSettings,
    closeSettings,
    openLauncherModal,
    closeLauncherModal,
    patchSystemPrefs,
    refreshDevCliStatus,
    setDevCliEnabled,
  };
});

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useShellStore, import.meta.hot));
}
