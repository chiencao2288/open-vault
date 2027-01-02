import { acceptHMRUpdate, defineStore } from 'pinia';
import { computed, ref, shallowRef } from 'vue';
import { captureDevScreenshot } from '../dev/captureScreenshot';
import { commandRegistry } from '../kernel/commandRegistry';
import { eventBus } from '../kernel/eventBus';
import { providerBroker } from '../kernel/providerBroker';
import { keystoreClient } from '../kernel/secretsClient';
import { slotRegistry } from '../kernel/slotRegistry';
import {
  readVaultConfigFile,
  writeAppConfigFile,
  writeAppearanceConfigFile,
  writePluginsConfigFile,
  writeShortcutsConfigFile,
  writeVaultConfigFile,
} from '../kernel/storageService';
import { closeAllEmbeddedBrowsers, setWindowMode } from '../platform/windowControls';
import { clearPluginVaultRefreshTimer } from '../sandbox/vaultApi';
import { readComputedThemeTokens } from '../theme/domApplier';
import type {
  AppLanguage,
  AppearanceModePreference,
  CommandItem,
  ContextMenuEntry,
  InstalledPluginRecord,
  InstalledVaultTheme,
  PluginManifest,
  PluginMenuItem,
  PluginPermission,
  RecentVaultEntry,
  StoreCatalogEntry,
  SystemPrefs,
  VaultConfigFile,
  VaultNode,
  VaultSession,
} from '../types';
import { VAULT_SHELL_DIR } from '../vault/constants';
import {
  createNewLocalVault,
  importFolderFilesToOpfsVault,
  openExistingLocalVault,
  reopenRecentVault,
} from '../vault/opener';
import { getBasename, getParentPath, joinRelPath, validateEntryName } from '../vault/paths';
import {
  getLastVaultId,
  getRecentVaults,
  removeRecentVault,
  saveLastVaultId,
} from '../vault/recentVaults';
import { listenVaultFsChanges } from '../vault/tauriAdapter';
import { DirectoryPickerBlockedError, type VaultFileSystemAdapter } from '../vault/types';
import { useI18nStore } from './i18n.store';
import { useOverlayStore } from './overlay.store';
import { usePluginsStore, type StagedPluginPackage } from './plugins.store';
import { useShellStore } from './shell.store';
import { useTabsStore } from './tabs.store';
import { useThemeStore } from './theme.store';

/**
 * Primary single-window coordinator Pinia store for the active Open Vault session:
 * - Mounts/switches/closes local Vault adapters (single-window, zero multi-window spawning)
 * - Subscribes to native `"vault:fs-change"` events to auto-refresh tree & clean open tabs
 * - Persists `.vaultshell/config.json` (appearance, prefs, built-ins, plugins, provider bindings)
 * - Orchestrates 1-step Plugin install (`Hủy / Áp dụng`) and Core commands
 */
export const useVaultStore = defineStore('core-vault', () => {
  const i18n = useI18nStore();
  const overlay = useOverlayStore();
  const shell = useShellStore();
  const theme = useThemeStore();
  const tabs = useTabsStore();
  const pluginsStore = usePluginsStore();

  const adapter = shallowRef<VaultFileSystemAdapter | null>(null);
  const session = ref<VaultSession | null>(null);
  const tree = shallowRef<VaultNode[]>([]);
  const recentVaults = ref<RecentVaultEntry[]>(
    getRecentVaults().filter((item) => item.adapterKind !== 'opfs')
  );
  const isLoadingVault = ref<boolean>(false);
  const pickerBlockedNotice = ref<boolean>(false);

  let unlistenFsChanges: (() => void) | null = null;
  let fsRefreshTimer: ReturnType<typeof setTimeout> | null = null;
  let vaultMountSeq = 0;

  function clearFsWatcher(): void {
    if (fsRefreshTimer !== null) {
      globalThis.clearTimeout(fsRefreshTimer);
      fsRefreshTimer = null;
    }
    if (unlistenFsChanges) {
      unlistenFsChanges();
      unlistenFsChanges = null;
    }
  }

  function buildRemapAutoSaveOpts() {
    return {
      enabled: shell.systemPrefs.autoSave,
      delayMs: shell.systemPrefs.autoSaveDelayMs,
      onAutoSave: (remappedPath: string) => saveFile(remappedPath, true),
    };
  }

  // Bind Keystore interactive Master Password prompter
  keystoreClient.bindUnlockPrompter(() =>
    overlay.passwordPrompt({
      title: i18n.t('general.keystoreUnlockTitle'),
      message: i18n.t('general.keystoreUnlockMsg'),
      placeholder: i18n.t('general.keystorePwPlaceholder'),
      confirmLabel: i18n.t('general.keystoreUnlockBtn'),
      cancelLabel: i18n.t('common.cancel'),
    })
  );

  // Bind Micro-Kernel host bridge once
  pluginsStore.bindHostBridge({
    getAdapter: () => adapter.value,
    getTree: () => tree.value,
    listAllFiles: async () => (adapter.value ? adapter.value.listTree(true) : []),
    refreshTree: async () => {
      await refreshTree();
    },
    onEntryRenamed: (oldPath, newPath) => {
      tabs.remapRenamedPaths(oldPath, newPath, buildRemapAutoSaveOpts());
      shell.remapExpandedDirs(oldPath, newPath);
    },
    onEntryDeleted: (deletedPath) => {
      tabs.closeDeletedPaths(deletedPath);
      shell.pruneExpandedDirs(deletedPath);
    },
    getActiveTab: () => tabs.activeTab,
    openFile: (path) => openFile(path),
    updateFileContent: (path, content) => updateFileContent(path, content),
    saveFile: (path, silent) => saveFile(path, silent),
    openVirtualTab: (pluginId, viewId, titleOverride) => {
      const reg = slotRegistry.getVirtualTab(pluginId, viewId);
      if (reg) tabs.openVirtualTab(reg, titleOverride);
    },
    closeVirtualTab: (pluginId, viewId) => tabs.closeVirtualTab(pluginId, viewId),
    setVirtualTabTitle: (pluginId, viewId, title) =>
      tabs.setVirtualTabTitle(pluginId, viewId, title),
    notifyToast: ({
      source,
      level,
      title,
      message,
      durationMs,
      recordInCenter,
      enableOsNotification,
      action,
    }) => {
      overlay.pushToast({
        source,
        level,
        title,
        message,
        durationMs: durationMs ?? shell.systemPrefs.toastDurationMs,
        recordInCenter,
        enableOsNotification: enableOsNotification ?? shell.systemPrefs.enableOsNotifications,
        action,
      });
    },
    showAlertDialog: (opts) => overlay.alert(opts),
    showConfirmDialog: (opts) => overlay.confirm(opts),
    showPromptDialog: (opts) => overlay.prompt(opts),
    showMenu: (x, y, items: PluginMenuItem[]) => {
      const entries: ContextMenuEntry[] = items.map((item, idx) => {
        if (item.type === 'separator') {
          return { type: 'separator', id: item.id || `plugin-sep-${idx}` };
        }
        return {
          type: 'item',
          id: item.id || `plugin-item-${idx}`,
          label: item.label,
          shortcut: item.shortcut,
          danger: item.danger,
          disabled: item.disabled,
          onSelect: item.onSelect,
        };
      });
      overlay.openContextMenu(x, y, entries);
    },
    closeMenu: () => overlay.closeContextMenu(),
    persistPluginData: async (pluginId, data) => {
      if (!adapter.value) return;
      await pluginsStore.savePluginData(adapter.value, pluginId, data);
    },
    getThemeState: () => ({
      baseMode: theme.effectiveBaseMode,
      activeThemeId: theme.appearance.activeThemeId,
      tokens: readComputedThemeTokens(theme.effectiveBaseMode),
      wallpaperUrl: theme.activeWallpaper?.url ?? null,
    }),
    listThemes: () =>
      theme.installedThemes.map((t) => ({
        id: t.id,
        name: t.name,
        mode: t.mode,
      })),
    setThemeMode: (mode) => void setBaseMode(mode),
    setActiveTheme: (themeId) => void setActiveTheme(themeId),
    setPluginThemeTokens: (pluginId, tokens) => theme.setPluginThemeTokens(pluginId, tokens),
    setPluginWallpaper: (pluginId, url, opts) => theme.setPluginWallpaper(pluginId, url, opts),
    clearPluginThemeOverrides: (pluginId) => theme.clearPluginThemeOverrides(pluginId),
    t: (key, params) => i18n.t(key, params),
  });

  function registerCoreCommands(): void {
    commandRegistry.unregisterBySource('core');
    const coreList: CommandItem[] = [
      {
        id: 'core:toggle-theme',
        title: () =>
          theme.effectiveBaseMode === 'dark'
            ? i18n.t('cmd.switchToLight')
            : i18n.t('cmd.switchToDark'),
        category: () => i18n.t('cmd.catAppearance'),
        source: 'core',
        run: () => setBaseMode(theme.effectiveBaseMode === 'dark' ? 'light' : 'dark'),
      },
      {
        id: 'core:command-palette',
        title: () => i18n.t('cmd.commandPalette'),
        category: () => i18n.t('cmd.catSettings'),
        shortcut: 'Ctrl+K',
        source: 'core',
        run: () => {
          shell.commandPaletteOpen = !shell.commandPaletteOpen;
        },
      },
      {
        id: 'core:open-settings',
        title: () => i18n.t('cmd.openSettings'),
        category: () => i18n.t('cmd.catSettings'),
        shortcut: 'Ctrl+,',
        source: 'core',
        run: () => shell.openSettings('general'),
      },
      {
        id: 'core:open-shortcuts',
        title: () => i18n.t('cmd.openShortcuts'),
        category: () => i18n.t('cmd.catSettings'),
        source: 'core',
        run: () => shell.openSettings('shortcuts'),
      },
      {
        id: 'core:open-plugins',
        title: () => i18n.t('cmd.openPlugins'),
        category: () => i18n.t('cmd.catSettings'),
        source: 'core',
        run: () => shell.openSettings('plugins'),
      },
      {
        id: 'core:new-note',
        title: () => i18n.t('cmd.newNote'),
        category: () => i18n.t('cmd.catFile'),
        source: 'core',
        run: () => createNewNote(''),
      },
      {
        id: 'core:new-folder',
        title: () => i18n.t('cmd.newFolder'),
        category: () => i18n.t('cmd.catFile'),
        source: 'core',
        run: () => createNewFolder(''),
      },
      {
        id: 'core:save-active',
        title: () => i18n.t('cmd.saveActive'),
        category: () => i18n.t('cmd.catFile'),
        shortcut: 'Ctrl+S',
        source: 'core',
        run: () => saveFile(),
      },
      {
        id: 'core:toggle-sidebar',
        title: () =>
          shell.sidebarOpen ? i18n.t('cmd.hideSidebar') : i18n.t('cmd.showSidebar'),
        category: () => i18n.t('cmd.catVault'),
        shortcut: 'Ctrl+B',
        source: 'core',
        run: () => shell.toggleSidebar(),
      },
      {
        id: 'core:toggle-right-sidebar',
        title: () =>
          shell.rightSidebarOpen
            ? i18n.t('cmd.hideRightSidebar')
            : i18n.t('cmd.showRightSidebar'),
        category: () => i18n.t('cmd.catVault'),
        shortcut: 'Ctrl+Shift+B',
        source: 'core',
        run: () => shell.toggleRightSidebar(),
      },
      {
        id: 'core:refresh-tree',
        title: () => i18n.t('cmd.refreshTree'),
        category: () => i18n.t('cmd.catVault'),
        source: 'core',
        run: () => refreshTree(),
      },
      {
        id: 'core:rescan-appearance',
        title: () => i18n.t('cmd.rescanAppearance'),
        category: () => i18n.t('cmd.catAppearance'),
        source: 'core',
        run: () => rescanAppearance(),
      },
      {
        id: 'core:switch-vault',
        title: () => i18n.t('cmd.switchVault'),
        category: () => i18n.t('cmd.catVault'),
        source: 'core',
        run: () => openVaultSwitcher(),
      },
    ];
    for (const cmd of coreList) {
      commandRegistry.register(cmd);
    }
  }

  registerCoreCommands();

  const allCommands = computed<CommandItem[]>(() => {
    const base = [...commandRegistry.commands.value];
    if (shell.devCliEnabled) {
      base.push(
        {
          id: 'core:dev-screenshot',
          title: () => i18n.t('cmd.devScreenshot'),
          category: () => i18n.t('cmd.catDev'),
          shortcut: 'Ctrl+Shift+S',
          source: 'core',
          run: async () => {
            await captureDevScreenshot();
          },
        },
        {
          id: 'core:dev-reload-plugins',
          title: () => i18n.t('cmd.devReloadPlugins'),
          category: () => i18n.t('cmd.catDev'),
          source: 'core',
          run: async () => {
            await devReloadPlugins();
          },
        }
      );
    }
    return base;
  });

  function refreshRecentList(): void {
    recentVaults.value = getRecentVaults().filter((item) => item.adapterKind !== 'opfs');
  }

  /**
   * Persists modular configuration files inside `.openvault/`:
   * - `'app'` → `.openvault/app.json`
   * - `'appearance'` → `.openvault/appearance.json`
   * - `'plugins'` → `.openvault/plugins.json`
   * - `'shortcuts'` → `.openvault/shortcuts.json`
   * - `'all'` (default) → writes all four modular config files.
   */
  async function persistVaultConfig(
    scope: 'all' | 'app' | 'appearance' | 'plugins' | 'shortcuts' = 'all'
  ): Promise<void> {
    if (!adapter.value) return;
    try {
      if (scope === 'app') {
        await writeAppConfigFile(adapter.value, { ...shell.systemPrefs, language: i18n.lang });
        return;
      }
      if (scope === 'appearance') {
        await writeAppearanceConfigFile(adapter.value, { ...theme.appearance });
        return;
      }
      if (scope === 'plugins') {
        await writePluginsConfigFile(adapter.value, {
          builtins: pluginsStore.exportBuiltinsConfigSnapshot(),
          plugins: pluginsStore.exportExternalConfigSnapshot(),
        });
        return;
      }
      if (scope === 'shortcuts') {
        await writeShortcutsConfigFile(adapter.value, {
          ...commandRegistry.shortcutOverrides.value,
        });
        return;
      }
      const config: VaultConfigFile = {
        version: 3,
        appearance: { ...theme.appearance },
        systemPrefs: { ...shell.systemPrefs, language: i18n.lang },
        builtins: pluginsStore.exportBuiltinsConfigSnapshot(),
        plugins: pluginsStore.exportExternalConfigSnapshot(),
        shortcutOverrides: { ...commandRegistry.shortcutOverrides.value },
      };
      await writeVaultConfigFile(adapter.value, config);
    } catch (err) {
      console.warn(`[VaultStore] Failed persisting .openvault/${scope} config:`, err);
    }
  }

  /** Refreshes the Vault directory tree from the active filesystem adapter. */
  async function refreshTree(): Promise<void> {
    if (!adapter.value) {
      tree.value = [];
      return;
    }
    tree.value = await adapter.value.listTree(shell.systemPrefs.showHiddenFiles);
  }

  async function bindFsWatcher(expectedMountSeq: number): Promise<void> {
    clearFsWatcher();
    const unlisten = await listenVaultFsChanges((ev) => {
      if (expectedMountSeq !== vaultMountSeq || !adapter.value || !session.value) return;
      if (
        session.value.adapterKind === 'tauri-rust' &&
        ev.vaultRoot &&
        ev.vaultRoot !== session.value.locationLabel
      ) {
        return;
      }

      eventBus.emit('vault:fs-change', ev);

      // Debounce directory tree refresh
      if (fsRefreshTimer !== null) globalThis.clearTimeout(fsRefreshTimer);
      fsRefreshTimer = globalThis.setTimeout(() => {
        fsRefreshTimer = null;
        if (expectedMountSeq === vaultMountSeq) {
          void refreshTree();
        }
      }, 220);

      // Reload any clean unmodified open tabs affected by external edits
      if (Array.isArray(ev.paths)) {
        for (const relPath of ev.paths) {
          if (relPath && adapter.value) {
            void tabs.reloadTabFromDiskIfClean(adapter.value, relPath);
          }
        }
      }
    });

    if (expectedMountSeq !== vaultMountSeq) {
      unlisten();
      return;
    }
    unlistenFsChanges = unlisten;
  }

  async function mountAdapter(nextAdapter: VaultFileSystemAdapter): Promise<void> {
    if (tabs.dirtyCount > 0 && session.value && session.value.id !== nextAdapter.session.id) {
      if (shell.systemPrefs.autoSave && adapter.value) {
        try {
          await tabs.flushAllDirtyTabs(adapter.value);
        } catch {
          // Fall through to confirmation prompt when disk flush fails
        }
      }
      if (tabs.dirtyCount > 0) {
        const ok = await overlay.confirm({
          title: i18n.t('dialog.closeVaultTitle'),
          message: i18n.t('dialog.closeVaultMsg', { n: tabs.dirtyCount }),
          confirmLabel: i18n.t('dialog.closeVaultBtn'),
          danger: true,
        });
        if (!ok) return;
      }
    }

    const myMountSeq = ++vaultMountSeq;
    isLoadingVault.value = true;
    pickerBlockedNotice.value = false;
    try {
      clearFsWatcher();
      clearPluginVaultRefreshTimer();
      overlay.closeContextMenu();
      overlay.clearToasts();
      shell.closeLauncherModal();
      await closeAllEmbeddedBrowsers();
      await pluginsStore.teardownAll();
      tabs.closeAllTabs();
      theme.resetVaultAppearance();
      shell.collapseAllDirs();
      shell.rightSidebarOpen = false;

      if (myMountSeq !== vaultMountSeq) return;

      adapter.value = nextAdapter;
      session.value = nextAdapter.session;
      saveLastVaultId(nextAdapter.session.id);

      const config = await readVaultConfigFile(nextAdapter, i18n.lang);
      if (myMountSeq !== vaultMountSeq) return;

      shell.patchSystemPrefs(config.systemPrefs);
      if (config.systemPrefs.language) {
        i18n.setLanguage(config.systemPrefs.language);
      }

      if (config.shortcutOverrides !== undefined) {
        commandRegistry.setShortcutOverrides(config.shortcutOverrides);
      }

      await Promise.all([
        theme.loadFromVault(nextAdapter, config.appearance),
        refreshTree(),
      ]);
      if (myMountSeq !== vaultMountSeq) return;

      await pluginsStore.loadFromVault(nextAdapter, config);
      if (myMountSeq !== vaultMountSeq) return;

      await bindFsWatcher(myMountSeq);
      await setWindowMode('workspace');
      void keystoreClient.refreshStatus();

      refreshRecentList();
      eventBus.emit('vault:opened', { vault: nextAdapter.session });
    } catch (err) {
      overlay.pushToast({
        level: 'error',
        title: i18n.t('toast.vaultOpenError'),
        message: err instanceof Error ? err.message : String(err),
        durationMs: shell.systemPrefs.toastDurationMs,
      });
      throw err;
    } finally {
      if (myMountSeq === vaultMountSeq) {
        isLoadingVault.value = false;
      }
    }
  }

  /** Prompts for an existing folder and mounts it as the active Vault. */
  async function openExistingVault(): Promise<void> {
    try {
      const mounted = await openExistingLocalVault();
      if (mounted) await mountAdapter(mounted);
    } catch (err) {
      if (err instanceof DirectoryPickerBlockedError) {
        pickerBlockedNotice.value = true;
        overlay.pushToast({
          level: 'warning',
          title: i18n.t('toast.pickerBlockedTitle'),
          message: i18n.t('toast.pickerBlockedMsg'),
          durationMs: 5000,
        });
        return;
      }
      overlay.pushToast({
        level: 'error',
        title: i18n.t('toast.folderOpenError'),
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /** Prompts for a Vault name and creates a fresh empty Vault directory. */
  async function createVault(): Promise<void> {
    const name = await overlay.prompt({
      title: i18n.t('launcher.createPromptTitle'),
      message: i18n.t('launcher.createPromptMsg'),
      placeholder: i18n.t('launcher.createPromptPlaceholder'),
      confirmLabel: i18n.t('launcher.createPromptConfirm'),
    });
    if (!name || !name.trim()) return;

    try {
      const mounted = await createNewLocalVault(name.trim());
      if (mounted) await mountAdapter(mounted);
    } catch (err) {
      if (err instanceof DirectoryPickerBlockedError) {
        pickerBlockedNotice.value = true;
        overlay.pushToast({
          level: 'warning',
          title: i18n.t('toast.pickerBlockedTitle'),
          message: i18n.t('toast.pickerBlockedMsg'),
          durationMs: 5000,
        });
        return;
      }
      overlay.pushToast({
        level: 'error',
        title: i18n.t('toast.vaultCreateError'),
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /** Imports a browser `webkitdirectory` FileList into OPFS fallback storage. */
  async function importFolderFallback(files: FileList): Promise<void> {
    try {
      const mounted = await importFolderFilesToOpfsVault(files);
      await mountAdapter(mounted);
    } catch (err) {
      overlay.pushToast({
        level: 'error',
        title: i18n.t('toast.folderOpenError'),
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /** Reopens a Vault from the recent Vaults history. */
  async function reopenVault(entry: RecentVaultEntry): Promise<void> {
    try {
      const mounted = await reopenRecentVault(entry);
      await mountAdapter(mounted);
    } catch (err) {
      overlay.pushToast({
        level: 'error',
        title: i18n.t('toast.reopenError'),
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /** Removes an entry from recent Vaults history. */
  async function forgetRecentVault(id: string): Promise<void> {
    await removeRecentVault(id);
    if (getLastVaultId() === id) {
      saveLastVaultId(null);
    }
    refreshRecentList();
  }

  /** Restores the most recently opened Vault automatically on startup. */
  async function restoreLastVault(): Promise<boolean> {
    const lastId = getLastVaultId();
    if (!lastId) {
      await setWindowMode('launcher');
      return false;
    }
    const entry = recentVaults.value.find((item) => item.id === lastId);
    if (!entry) {
      saveLastVaultId(null);
      await setWindowMode('launcher');
      return false;
    }
    try {
      const mounted = await reopenRecentVault(entry);
      await mountAdapter(mounted);
      return true;
    } catch {
      saveLastVaultId(null);
      await setWindowMode('launcher');
      return false;
    }
  }

  /** Opens the single-window in-app Vault Switcher modal. */
  function openVaultSwitcher(): void {
    refreshRecentList();
    shell.openLauncherModal();
  }

  /** Closes the active Vault (flushing auto-save or prompting if unsaved edits exist) and returns to the Launcher. */
  async function closeVault(): Promise<void> {
    if (tabs.dirtyCount > 0) {
      if (shell.systemPrefs.autoSave && adapter.value) {
        try {
          await tabs.flushAllDirtyTabs(adapter.value);
        } catch {
          // Fall through to confirmation prompt if disk flush failed
        }
      }
      if (tabs.dirtyCount > 0) {
        const ok = await overlay.confirm({
          title: i18n.t('dialog.closeVaultTitle'),
          message: i18n.t('dialog.closeVaultMsg', { n: tabs.dirtyCount }),
          confirmLabel: i18n.t('dialog.closeVaultBtn'),
          danger: true,
        });
        if (!ok) return;
      }
    }

    vaultMountSeq++;
    clearFsWatcher();
    clearPluginVaultRefreshTimer();
    overlay.closeContextMenu();
    overlay.clearToasts();
    saveLastVaultId(null);
    await closeAllEmbeddedBrowsers();
    await pluginsStore.teardownAll();
    tabs.closeAllTabs();
    theme.resetVaultAppearance();
    shell.collapseAllDirs();
    shell.rightSidebarOpen = false;
    shell.closeLauncherModal();
    adapter.value = null;
    session.value = null;
    tree.value = [];
    await setWindowMode('launcher');
    eventBus.emit('vault:closed', {});
  }

  /**
   * Flushes or confirms dirty tabs before closing the application window.
   *
   * @returns `true` if the window is safe to close, `false` if the user cancelled.
   */
  async function confirmBeforeWindowClose(): Promise<boolean> {
    if (!adapter.value || tabs.dirtyCount === 0) {
      await closeAllEmbeddedBrowsers();
      return true;
    }
    if (shell.systemPrefs.autoSave) {
      try {
        await tabs.flushAllDirtyTabs(adapter.value);
        await closeAllEmbeddedBrowsers();
        return true;
      } catch {
        // Fall through to confirmation prompt if disk write failed
      }
    }
    const ok = await overlay.confirm({
      title: i18n.t('dialog.closeVaultTitle'),
      message: i18n.t('dialog.closeVaultMsg', { n: tabs.dirtyCount }),
      confirmLabel: i18n.t('common.confirm'),
      danger: true,
    });
    if (ok) {
      await closeAllEmbeddedBrowsers();
    }
    return ok;
  }

  // ==========================================================================
  // File & Tab Actions
  // ==========================================================================

  async function hydrateOpenTabsForPluginViews(): Promise<void> {
    if (!adapter.value) return;
    for (const tab of tabs.openTabs) {
      if (tab.kind === 'binary' && !tab.content) {
        if (slotRegistry.hasExternalFileViewerForFilename(tab.name)) {
          await tabs.hydrateTabText(adapter.value, tab.path);
        }
      }
    }
  }

  /** Opens a file from the active Vault into a workspace tab. */
  async function openFile(path: string): Promise<void> {
    if (!adapter.value) return;
    try {
      const forceText = slotRegistry.hasExternalFileViewerForFilename(getBasename(path));
      await tabs.openFile(adapter.value, path, { forceText });
    } catch (err) {
      overlay.pushToast({
        level: 'error',
        title: i18n.t('toast.fileOpenError'),
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /** Updates an open tab's buffer and triggers debounced auto-save if enabled. */
  function updateFileContent(path: string, nextContent: string): void {
    tabs.updateTabContent(path, nextContent, {
      enabled: shell.systemPrefs.autoSave,
      delayMs: shell.systemPrefs.autoSaveDelayMs,
      onAutoSave: () => saveFile(path, true),
    });
  }

  /** Saves an open tab to disk and refreshes themes/snippets when editing `.vaultshell/` CSS. */
  async function saveFile(path?: string, silent = false): Promise<void> {
    const targetPath = path ?? tabs.activeTabPath;
    if (!adapter.value || !targetPath) return;

    const existing = tabs.openTabs.find((t) => t.path === targetPath);
    if (!existing || existing.kind === 'virtual') return;

    try {
      const saved = await tabs.saveTab(adapter.value, targetPath);
      if (
        targetPath.startsWith(`${VAULT_SHELL_DIR}/themes/`) ||
        targetPath.startsWith(`${VAULT_SHELL_DIR}/snippets/`)
      ) {
        await theme.loadFromVault(adapter.value);
      }
      if (!silent && saved) {
        overlay.pushToast({
          level: 'success',
          title: i18n.t('toast.saved', { name: saved.name }),
          durationMs: Math.min(2200, shell.systemPrefs.toastDurationMs),
          recordInCenter: false,
        });
      }
    } catch (err) {
      overlay.pushToast({
        level: 'error',
        title: i18n.t('toast.saveError', { name: existing.name }),
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /** Closes an open tab, flushing dirty edits when auto-save is enabled or confirming otherwise. */
  async function closeTab(path: string): Promise<void> {
    const tab = tabs.openTabs.find((t) => t.path === path);
    if (!tab) return;
    if (tab.isDirty && tab.kind !== 'virtual' && shell.systemPrefs.autoSave && adapter.value) {
      try {
        await tabs.saveTab(adapter.value, path);
      } catch {
        // Fall through to confirmation prompt if save fails
      }
    }
    const latestTab = tabs.openTabs.find((t) => t.path === path);
    if (!latestTab) return;
    if (latestTab.isDirty) {
      const ok = await overlay.confirm({
        title: i18n.t('dialog.closeTabTitle', { name: latestTab.name }),
        message: i18n.t('dialog.closeTabMsg'),
        confirmLabel: i18n.t('dialog.closeTabBtn'),
        danger: true,
      });
      if (!ok) return;
    }
    tabs.forceCloseTab(path);
  }

  /** Prompts for a filename and creates a new note/file inside `parentDir`. */
  async function createNewNote(parentDir = ''): Promise<void> {
    if (!adapter.value) return;
    const rawName = await overlay.prompt({
      title: i18n.t('dialog.newNoteTitle'),
      message: parentDir ? i18n.t('dialog.inFolder', { dir: parentDir }) : i18n.t('dialog.inRoot'),
      placeholder: i18n.t('dialog.newNotePlaceholder'),
      confirmLabel: i18n.t('dialog.createFileBtn'),
    });
    if (!rawName || !rawName.trim()) return;

    try {
      const trimmed = rawName.trim();
      const withExt = trimmed.includes('.') ? trimmed : `${trimmed}.md`;
      const safeName = validateEntryName(withExt);
      const relPath = joinRelPath(parentDir, safeName);
      if (await adapter.value.exists(relPath)) {
        throw new Error(`"${safeName}" already exists.`);
      }
      const initial = safeName.endsWith('.md')
        ? `# ${safeName.replace(/\.md$/i, '')}\n\n`
        : '';

      await adapter.value.createFile(relPath, initial);
      if (parentDir) shell.expandDir(parentDir);
      await refreshTree();
      await openFile(relPath);
      eventBus.emit('file:created', { path: relPath, kind: 'file' });
      overlay.pushToast({
        level: 'success',
        title: i18n.t('toast.created', { name: safeName }),
        durationMs: shell.systemPrefs.toastDurationMs,
      });
    } catch (err) {
      overlay.pushToast({
        level: 'error',
        title: i18n.t('toast.createFileError'),
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /** Prompts for a folder name and creates a new directory inside `parentDir`. */
  async function createNewFolder(parentDir = ''): Promise<void> {
    if (!adapter.value) return;
    const rawName = await overlay.prompt({
      title: i18n.t('dialog.newFolderTitle'),
      message: parentDir ? i18n.t('dialog.inFolder', { dir: parentDir }) : i18n.t('dialog.inRoot'),
      placeholder: i18n.t('dialog.newFolderPlaceholder'),
      confirmLabel: i18n.t('dialog.createFolderBtn'),
    });
    if (!rawName || !rawName.trim()) return;

    try {
      const safeName = validateEntryName(rawName.trim());
      const relPath = joinRelPath(parentDir, safeName);
      if (await adapter.value.exists(relPath)) {
        throw new Error(`"${safeName}" already exists.`);
      }
      await adapter.value.createDirectory(relPath);
      if (parentDir) shell.expandDir(parentDir);
      shell.expandDir(relPath);
      await refreshTree();
      eventBus.emit('file:created', { path: relPath, kind: 'directory' });
      overlay.pushToast({
        level: 'success',
        title: i18n.t('toast.folderCreated', { name: safeName }),
        durationMs: shell.systemPrefs.toastDurationMs,
      });
    } catch (err) {
      overlay.pushToast({
        level: 'error',
        title: i18n.t('toast.createFolderError'),
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /** Prompts for a new name and renames a Vault file or directory. */
  async function renameEntry(node: VaultNode): Promise<void> {
    if (!adapter.value) return;
    const rawName = await overlay.prompt({
      title: i18n.t('dialog.renameTitle', { name: node.name }),
      placeholder: i18n.t('dialog.renamePlaceholder'),
      defaultValue: node.name,
      confirmLabel: i18n.t('common.rename'),
    });
    if (!rawName || !rawName.trim() || rawName.trim() === node.name) return;

    try {
      const safeName = validateEntryName(rawName.trim());
      const targetPath = joinRelPath(getParentPath(node.path), safeName);
      if (
        targetPath.toLowerCase() !== node.path.toLowerCase() &&
        (await adapter.value.exists(targetPath))
      ) {
        throw new Error(`"${safeName}" already exists.`);
      }
      const newPath = await adapter.value.renameEntry(node.path, safeName);
      tabs.remapRenamedPaths(node.path, newPath, buildRemapAutoSaveOpts());
      shell.remapExpandedDirs(node.path, newPath);
      await refreshTree();
      eventBus.emit('file:renamed', { oldPath: node.path, newPath });
      overlay.pushToast({
        level: 'success',
        title: i18n.t('toast.renamed', { name: getBasename(newPath) }),
      });
    } catch (err) {
      overlay.pushToast({
        level: 'error',
        title: i18n.t('toast.renameError'),
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /** Moves a file or folder into `destDir` (empty string for Vault root). */
  async function moveEntry(srcPath: string, destDir: string): Promise<void> {
    if (!adapter.value) return;
    try {
      const newPath = await adapter.value.moveEntry(srcPath, destDir);
      tabs.remapRenamedPaths(srcPath, newPath, buildRemapAutoSaveOpts());
      shell.remapExpandedDirs(srcPath, newPath);
      await refreshTree();
      eventBus.emit('file:renamed', { oldPath: srcPath, newPath });
    } catch (err) {
      overlay.pushToast({
        level: 'error',
        title: i18n.t('toast.renameError'),
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /** Deletes a file or directory (confirming when `confirmBeforeDelete` is enabled). */
  async function deleteEntry(node: VaultNode): Promise<void> {
    if (!adapter.value) return;
    if (shell.systemPrefs.confirmBeforeDelete) {
      const kind = node.kind === 'directory' ? i18n.t('dialog.kindDir') : i18n.t('dialog.kindFile');
      const ok = await overlay.confirm({
        title: i18n.t('dialog.deleteTitle', { kind, name: node.name }),
        message:
          node.kind === 'directory'
            ? i18n.t('dialog.deleteDirMsg')
            : i18n.t('dialog.deleteFileMsg'),
        confirmLabel: i18n.t('dialog.deleteConfirmBtn'),
        danger: true,
      });
      if (!ok) return;
    }

    try {
      await adapter.value.deleteEntry(node.path);
      tabs.closeDeletedPaths(node.path);
      shell.pruneExpandedDirs(node.path);
      await refreshTree();
      eventBus.emit('file:deleted', { path: node.path });
      overlay.pushToast({
        level: 'info',
        title: i18n.t('toast.deleted', { name: node.name }),
      });
    } catch (err) {
      overlay.pushToast({
        level: 'error',
        title: i18n.t('toast.deleteError'),
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // ==========================================================================
  // Appearance, Language & System Preferences
  // ==========================================================================

  async function setLanguage(next: AppLanguage): Promise<void> {
    i18n.setLanguage(next);
    shell.patchSystemPrefs({ language: next });
    await persistVaultConfig('app');
  }

  async function setBaseMode(mode: AppearanceModePreference): Promise<void> {
    theme.setBaseMode(mode);
    await persistVaultConfig('appearance');
  }

  async function setActiveTheme(themeId: string): Promise<void> {
    theme.setActiveTheme(themeId);
    await persistVaultConfig('appearance');
  }

  async function toggleSnippet(snippetId: string, enabled: boolean): Promise<void> {
    theme.setSnippetEnabled(snippetId, enabled);
    await persistVaultConfig('appearance');
  }

  async function rescanAppearance(): Promise<void> {
    if (!adapter.value) return;
    await theme.loadFromVault(adapter.value);
    overlay.pushToast({ level: 'info', title: i18n.t('toast.rescanDone') });
  }

  async function createNewTheme(): Promise<void> {
    if (!adapter.value) {
      overlay.pushToast({ level: 'warning', title: i18n.t('toast.openVaultBeforeTheme') });
      return;
    }
    const name = await overlay.prompt({
      title: i18n.t('dialog.createThemeTitle'),
      placeholder: i18n.t('dialog.createThemePlaceholder'),
      confirmLabel: i18n.t('dialog.createThemeBtn'),
    });
    if (!name || !name.trim()) return;

    try {
      const res = await theme.createStarterTheme(adapter.value, name.trim());
      await persistVaultConfig('appearance');
      await refreshTree();
      await openFile(res.cssPath);
      shell.closeSettings();
      overlay.pushToast({
        level: 'success',
        title: i18n.t('toast.themeCreated', { name: name.trim() }),
      });
    } catch (err) {
      overlay.pushToast({
        level: 'error',
        title: i18n.t('toast.themeCreateError'),
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async function importThemeFromFiles(fileList: FileList): Promise<void> {
    if (!adapter.value) return;
    let cssFile: File | null = null;
    let manifestFile: File | null = null;
    for (let i = 0; i < fileList.length; i++) {
      const f = fileList[i];
      if (f.name.toLowerCase().endsWith('.css')) cssFile = f;
      else if (f.name.toLowerCase().endsWith('.json')) manifestFile = f;
    }
    if (!cssFile) {
      overlay.pushToast({ level: 'warning', title: i18n.t('toast.missingCss') });
      return;
    }
    try {
      const cssText = await cssFile.text();
      const manifestJson = manifestFile ? await manifestFile.text() : undefined;
      await theme.importThemeFiles(adapter.value, {
        cssText,
        cssFileName: cssFile.name,
        manifestJson,
      });
      await persistVaultConfig('appearance');
      await refreshTree();
      overlay.pushToast({
        level: 'success',
        title: i18n.t('toast.themeImported', { name: cssFile.name }),
      });
    } catch (err) {
      overlay.pushToast({
        level: 'error',
        title: i18n.t('toast.themeImportError'),
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async function deleteTheme(target: InstalledVaultTheme): Promise<void> {
    if (!adapter.value) return;
    const ok = await overlay.confirm({
      title: i18n.t('dialog.deleteThemeTitle', { name: target.name }),
      message: i18n.t('dialog.deleteThemeMsg'),
      confirmLabel: i18n.t('dialog.deleteThemeBtn'),
      danger: true,
    });
    if (!ok) return;

    try {
      await theme.removeTheme(adapter.value, target);
      await persistVaultConfig('appearance');
      await refreshTree();
      overlay.pushToast({
        level: 'info',
        title: i18n.t('toast.themeDeleted', { name: target.name }),
      });
    } catch (err) {
      overlay.pushToast({
        level: 'error',
        title: i18n.t('toast.themeDeleteError'),
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async function createNewSnippet(): Promise<void> {
    if (!adapter.value) return;
    const name = await overlay.prompt({
      title: i18n.t('dialog.createSnippetTitle'),
      placeholder: i18n.t('dialog.createSnippetPlaceholder'),
      confirmLabel: i18n.t('dialog.createSnippetBtn'),
    });
    if (!name || !name.trim()) return;

    try {
      const res = await theme.createStarterSnippet(adapter.value, name.trim());
      await persistVaultConfig('appearance');
      await refreshTree();
      await openFile(res.path);
      shell.closeSettings();
      overlay.pushToast({
        level: 'success',
        title: i18n.t('toast.snippetCreated', { name: name.trim() }),
      });
    } catch (err) {
      overlay.pushToast({
        level: 'error',
        title: i18n.t('toast.snippetCreateError'),
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async function updateSystemPrefs(patch: Partial<SystemPrefs>): Promise<void> {
    const prevShowHidden = shell.systemPrefs.showHiddenFiles;
    shell.patchSystemPrefs(patch);
    if (patch.language) {
      i18n.setLanguage(patch.language);
    }
    if (
      patch.enableOsNotifications &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      window.Notification.permission === 'default'
    ) {
      void window.Notification.requestPermission();
    }
    await persistVaultConfig('app');
    if (patch.showHiddenFiles !== undefined && patch.showHiddenFiles !== prevShowHidden) {
      await refreshTree();
    }
  }

  /** Updates or clears a single command's custom keyboard shortcut and persists `.openvault/shortcuts.json`. */
  async function setCommandShortcut(commandId: string, shortcut: string | null): Promise<void> {
    commandRegistry.setCommandShortcut(commandId, shortcut);
    await persistVaultConfig('shortcuts');
  }

  /** Restores every command's keyboard shortcut back to its built-in default. */
  async function resetAllShortcuts(): Promise<void> {
    commandRegistry.resetShortcutOverrides();
    await persistVaultConfig('shortcuts');
  }

  // ==========================================================================
  // Built-in & External Plugin Workflows (1-Step Confirm Install + Provider Binding)
  // ==========================================================================

  function buildDefaultProviderBindings(manifest: PluginManifest): Record<string, string | null> {
    const out: Record<string, string | null> = {};
    for (const req of manifest.providers?.request ?? []) {
      const existing = providerBroker.getBinding(manifest.id, req.slot);
      if (existing) {
        out[req.slot] = existing;
      } else {
        const candidates = providerBroker.listExportedProviders(req.providerId);
        out[req.slot] = candidates[0]?.providerKey ?? null;
      }
    }
    return out;
  }

  async function finalizeStagedInstall(staged: StagedPluginPackage): Promise<boolean> {
    if (!adapter.value) return false;
    const defaultPerms: PluginPermission[] = [...staged.manifest.permissions.required];
    const defaultBindings = buildDefaultProviderBindings(staged.manifest);

    // 1-step confirmation dialog BEFORE writing anything to disk
    const confirmation = await overlay.confirmPluginInstall(
      staged.manifest,
      defaultPerms,
      defaultBindings
    );
    if (!confirmation) {
      return false;
    }

    const record = await pluginsStore.commitStagedPlugin(adapter.value, staged, {
      grantedPermissions: confirmation.grantedPermissions,
      providerBindings: confirmation.providerBindings,
      autoStart: true,
    });
    await persistVaultConfig('plugins');
    await hydrateOpenTabsForPluginViews();
    overlay.pushToast({
      level: 'success',
      title: i18n.t('toast.pluginInstalled', { name: record.manifest.name }),
      message: i18n.t('toast.pluginInstalledHint'),
    });
    return true;
  }

  /** Installs an External plugin from the Marketplace Store Catalog in 1 step. */
  async function installPluginFromStore(entry: StoreCatalogEntry): Promise<boolean> {
    if (!adapter.value) {
      overlay.pushToast({ level: 'warning', title: i18n.t('toast.openVaultBeforePlugin') });
      return false;
    }
    try {
      const staged = await pluginsStore.stagePluginBundle(adapter.value, entry.bundle);
      return await finalizeStagedInstall(staged);
    } catch (err) {
      overlay.pushToast({
        level: 'error',
        title: i18n.t('toast.pluginInstallError'),
        message: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  }

  /** Stages a `.zip` file, shows 1-step `Hủy / Áp dụng` dialog, and installs & activates on apply. */
  async function installPluginFromZip(file: File): Promise<boolean> {
    if (!adapter.value) {
      overlay.pushToast({ level: 'warning', title: i18n.t('toast.openVaultBeforePlugin') });
      return false;
    }
    if (!file.name.toLowerCase().endsWith('.zip')) {
      overlay.pushToast({ level: 'warning', title: i18n.t('toast.invalidZipFile') });
      return false;
    }
    try {
      const buffer = await file.arrayBuffer();
      const staged = await pluginsStore.stagePluginFromZip(adapter.value, buffer);
      return await finalizeStagedInstall(staged);
    } catch (err) {
      overlay.pushToast({
        level: 'error',
        title: i18n.t('toast.pluginInstallError'),
        message: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  }

  /** Stages a GitHub/GitLab repository, shows 1-step `Hủy / Áp dụng` dialog, and installs on apply. */
  async function installPluginFromGit(repoUrl: string, ref?: string): Promise<boolean> {
    if (!adapter.value) {
      overlay.pushToast({ level: 'warning', title: i18n.t('toast.openVaultBeforePlugin') });
      return false;
    }
    try {
      const staged = await pluginsStore.stagePluginFromGit(adapter.value, repoUrl, ref);
      return await finalizeStagedInstall(staged);
    } catch (err) {
      overlay.pushToast({
        level: 'error',
        title: i18n.t('toast.pluginInstallError'),
        message: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  }

  /** Toggles a Built-in plugin on or off and persists to `.vaultshell/config.json`. */
  async function toggleBuiltinPluginEnabled(pluginId: string, enabled: boolean): Promise<void> {
    const state = pluginsStore.builtinPlugins.find((b) => b.definition.id === pluginId);
    if (!state) return;
    const name = i18n.t(state.definition.nameKey);
    try {
      if (enabled) {
        await pluginsStore.startBuiltin(pluginId);
        overlay.pushToast({ level: 'success', title: i18n.t('toast.pluginEnabled', { name }) });
      } else {
        await pluginsStore.stopBuiltin(pluginId);
        overlay.pushToast({ level: 'info', title: i18n.t('toast.pluginDisabled', { name }) });
      }
      await persistVaultConfig('plugins');
    } catch (err) {
      overlay.pushToast({
        level: 'error',
        title: i18n.t('toast.pluginStartError', { name }),
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /** Toggles an External plugin on or off, prompting for missing required permissions if needed. */
  async function toggleExternalPluginEnabled(pluginId: string, enabled: boolean): Promise<void> {
    if (!adapter.value) return;
    const rec = pluginsStore.externalPlugins.find((p) => p.manifest.id === pluginId);
    if (!rec) return;

    if (!enabled) {
      await pluginsStore.stopExternalPlugin(pluginId);
      await persistVaultConfig('plugins');
      overlay.pushToast({
        level: 'info',
        title: i18n.t('toast.pluginDisabled', { name: rec.manifest.name }),
      });
      return;
    }

    const missingRequired = rec.manifest.permissions.required.filter(
      (p) => !rec.grantedPermissions.includes(p)
    );
    if (missingRequired.length > 0) {
      const approved = await overlay.requestPluginPermissions(rec.manifest, rec.grantedPermissions);
      if (!approved) return;
      pluginsStore.setGrantedPermissions(pluginId, approved);
    }

    try {
      await pluginsStore.startExternalPlugin(adapter.value, pluginId);
      await persistVaultConfig('plugins');
      await hydrateOpenTabsForPluginViews();
      overlay.pushToast({
        level: 'success',
        title: i18n.t('toast.pluginEnabled', { name: rec.manifest.name }),
      });
    } catch (err) {
      overlay.pushToast({
        level: 'error',
        title: i18n.t('toast.pluginStartError', { name: rec.manifest.name }),
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /** Opens the permissions editor modal for an External plugin. */
  async function configurePluginPermissions(pluginId: string): Promise<void> {
    if (!adapter.value) return;
    const rec = pluginsStore.externalPlugins.find((p) => p.manifest.id === pluginId);
    if (!rec) return;

    const approved = await overlay.requestPluginPermissions(rec.manifest, rec.grantedPermissions);
    if (!approved) return;

    pluginsStore.setGrantedPermissions(pluginId, approved);
    if (rec.enabled) {
      try {
        await pluginsStore.startExternalPlugin(adapter.value, pluginId);
        overlay.pushToast({
          level: 'success',
          title: i18n.t('toast.pluginPermsUpdated', { name: rec.manifest.name }),
        });
      } catch (err) {
        overlay.pushToast({
          level: 'error',
          title: i18n.t('toast.pluginStartError', { name: rec.manifest.name }),
          message: err instanceof Error ? err.message : String(err),
        });
      }
    } else {
      overlay.pushToast({ level: 'success', title: i18n.t('toast.pluginPermsSaved') });
    }
    await persistVaultConfig('plugins');
  }

  /** Grants a single permission immediately (e.g. `settings:storage` inside Plugin Settings). */
  async function quickGrantPluginPermission(
    pluginId: string,
    permission: PluginPermission
  ): Promise<void> {
    if (!adapter.value) return;
    const rec = pluginsStore.externalPlugins.find((p) => p.manifest.id === pluginId);
    if (!rec) return;
    const next = Array.from(new Set([...rec.grantedPermissions, permission]));
    pluginsStore.setGrantedPermissions(pluginId, next);
    if (rec.enabled) {
      await pluginsStore.startExternalPlugin(adapter.value, pluginId);
    }
    await persistVaultConfig('plugins');
  }

  /** Updates a Provider binding slot for a Built-in or External consumer plugin and persists `.openvault/plugins.json`. */
  async function setPluginProviderBinding(
    consumerPluginId: string,
    slot: string,
    providerKey: string | null
  ): Promise<void> {
    providerBroker.setBinding(consumerPluginId, slot, providerKey);
    await persistVaultConfig('plugins');
  }

  /** Persists plugin settings data (`data.json` or `builtins/<id>.json`). */
  async function savePluginData(
    pluginId: string,
    nextData: Record<string, unknown>
  ): Promise<void> {
    if (!adapter.value) return;
    await pluginsStore.savePluginData(adapter.value, pluginId, nextData);
  }

  /** Confirms and permanently uninstalls an External plugin. */
  async function uninstallPlugin(pluginId: string): Promise<void> {
    if (!adapter.value) return;
    const rec = pluginsStore.externalPlugins.find((p) => p.manifest.id === pluginId);
    if (!rec) return;
    const ok = await overlay.confirm({
      title: i18n.t('dialog.uninstallTitle', { name: rec.manifest.name }),
      message: i18n.t('dialog.uninstallMsg'),
      confirmLabel: i18n.t('dialog.uninstallBtn'),
      danger: true,
    });
    if (!ok) return;

    await pluginsStore.uninstallExternalPlugin(adapter.value, pluginId);
    if (shell.settingsTab === `plugin:${pluginId}`) {
      shell.settingsTab = 'plugins';
    }
    await persistVaultConfig('plugins');
    overlay.pushToast({
      level: 'info',
      title: i18n.t('toast.pluginUninstalled', { name: rec.manifest.name }),
    });
  }

  // ==========================================================================
  // Developer CLI Helpers
  // ==========================================================================

  async function devReloadPlugins(
    pluginId?: string
  ): Promise<InstalledPluginRecord | InstalledPluginRecord[]> {
    if (!adapter.value) throw new Error('No active Vault.');
    if (pluginId) {
      const updated = await pluginsStore.reloadExternalPluginFromDisk(adapter.value, pluginId);
      await hydrateOpenTabsForPluginViews();
      overlay.pushToast({
        level: 'success',
        title: i18n.t('toast.devPluginsReloaded'),
        message: updated.manifest.name,
      });
      return updated;
    }
    const config = await readVaultConfigFile(adapter.value, i18n.lang);
    await pluginsStore.loadFromVault(adapter.value, config);
    await hydrateOpenTabsForPluginViews();
    overlay.pushToast({ level: 'success', title: i18n.t('toast.devPluginsReloaded') });
    return [...pluginsStore.externalPlugins];
  }

  async function devInstallPluginBundle(opts: {
    manifestRaw: string;
    mainJs: string;
    stylesCss?: string;
    enable?: boolean;
    grantRequired?: boolean;
    grantPermissions?: PluginPermission[];
  }): Promise<InstalledPluginRecord> {
    if (!adapter.value) throw new Error('No active Vault.');
    const staged = await pluginsStore.stagePluginBundle(adapter.value, {
      manifestJson: opts.manifestRaw,
      mainJs: opts.mainJs,
      stylesCss: opts.stylesCss,
    });
    const perms = new Set<PluginPermission>(opts.grantPermissions ?? []);
    if (opts.grantRequired) {
      for (const p of staged.manifest.permissions.required) perms.add(p);
    }
    const rec = await pluginsStore.commitStagedPlugin(adapter.value, staged, {
      grantedPermissions: Array.from(perms),
      autoStart: Boolean(opts.enable),
    });
    await persistVaultConfig('plugins');
    await hydrateOpenTabsForPluginViews();
    return rec;
  }

  async function devSetPluginEnabled(opts: {
    pluginId: string;
    enabled: boolean;
    grantRequired?: boolean;
    grantPermissions?: PluginPermission[];
  }): Promise<InstalledPluginRecord> {
    if (!adapter.value) throw new Error('No active Vault.');
    const rec = pluginsStore.externalPlugins.find((p) => p.manifest.id === opts.pluginId);
    if (!rec) throw new Error(`Plugin '${opts.pluginId}' is not installed.`);

    if (!opts.enabled) {
      await pluginsStore.stopExternalPlugin(opts.pluginId);
      await persistVaultConfig('plugins');
      return rec;
    }

    const nextPerms = new Set<PluginPermission>(rec.grantedPermissions);
    if (opts.grantRequired) {
      for (const p of rec.manifest.permissions.required) nextPerms.add(p);
    }
    for (const p of opts.grantPermissions ?? []) nextPerms.add(p);
    pluginsStore.setGrantedPermissions(opts.pluginId, Array.from(nextPerms));
    await pluginsStore.startExternalPlugin(adapter.value, opts.pluginId);
    await persistVaultConfig('plugins');
    await hydrateOpenTabsForPluginViews();
    return rec;
  }

  return {
    adapter,
    session,
    tree,
    recentVaults,
    isLoadingVault,
    pickerBlockedNotice,
    allCommands,
    openExistingVault,
    createVault,
    importFolderFallback,
    reopenVault,
    forgetRecentVault,
    restoreLastVault,
    openVaultSwitcher,
    closeVault,
    confirmBeforeWindowClose,
    refreshTree,
    openFile,
    updateFileContent,
    saveFile,
    closeTab,
    createNewNote,
    createNewFolder,
    renameEntry,
    moveEntry,
    deleteEntry,
    setLanguage,
    setBaseMode,
    setActiveTheme,
    toggleSnippet,
    rescanAppearance,
    createNewTheme,
    importThemeFromFiles,
    deleteTheme,
    createNewSnippet,
    updateSystemPrefs,
    setCommandShortcut,
    resetAllShortcuts,
    installPluginFromStore,
    installPluginFromZip,
    installPluginFromGit,
    toggleBuiltinPluginEnabled,
    toggleExternalPluginEnabled,
    configurePluginPermissions,
    quickGrantPluginPermission,
    setPluginProviderBinding,
    savePluginData,
    uninstallPlugin,
    persistVaultConfig,
    devReloadPlugins,
    devInstallPluginBundle,
    devSetPluginEnabled,
  };
});

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useVaultStore, import.meta.hot));
}
