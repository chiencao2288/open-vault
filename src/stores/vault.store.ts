import { acceptHMRUpdate, defineStore } from 'pinia';
import { computed, ref, shallowRef } from 'vue';
import type {
  AppLanguage,
  CommandItem,
  ContextMenuEntry,
  InstalledVaultTheme,
  PluginMenuItem,
  PluginPermission,
  PluginThemeConfig,
  RecentVaultEntry,
  SystemPrefs,
  ThemeBaseMode,
  VaultConfigFile,
  VaultNode,
  VaultSession,
} from '../types';
import { eventBus } from '../lib/event-bus/eventBus';
import {
  broadcastWindowSync,
  setSyncedActiveVault,
  type WindowSyncMessage,
} from '../lib/sync/windowSync';
import { saveLocalBaseMode } from '../lib/theme/domApplier';
import { DEFAULT_THEME_ID, getBaseTokens } from '../lib/theme/tokens';
import { DEFAULT_SYSTEM_PREFS, getDefaultVaultConfig, VAULT_SHELL_DIR } from '../lib/vault/constants';
import {
  createNewLocalVault,
  importFolderFilesToOpfsVault,
  openExistingLocalVault,
  reopenRecentVault,
} from '../lib/vault/opener';
import { getBasename, joinRelPath, validateEntryName } from '../lib/vault/paths';
import {
  getLastVaultId,
  getRecentVaults,
  removeRecentVault,
  saveLastVaultId,
} from '../lib/vault/recentVaults';
import { isTauriRuntime, TauriRustVaultAdapter } from '../lib/vault/tauriAdapter';
import {
  closeTauriLauncherWindow,
  focusTauriMainWindow,
  getCurrentThemeHint,
  isLauncherWindow,
  isSettingsWindow,
  openTauriLauncherWindow,
} from '../lib/vault/tauriWindow';
import { DirectoryPickerBlockedError, type VaultFileSystemAdapter } from '../lib/vault/types';
import { useI18nStore } from './i18n.store';
import { useOverlayStore } from './overlay.store';
import { usePluginsStore } from './plugins.store';
import { useShellStore } from './shell.store';
import { useTabsStore } from './tabs.store';
import { useThemeStore } from './theme.store';

const VAULT_CONFIG_PATH = `${VAULT_SHELL_DIR}/config.json`;

/**
 * Primary coordinator Pinia store for the active Vault filesystem, file tree,
 * Vault config persistence, and cross-store workflows (CRUD, themes, plugins, commands).
 */
export const useVaultStore = defineStore('vault', () => {
  const i18n = useI18nStore();
  const overlay = useOverlayStore();
  const shell = useShellStore();
  const theme = useThemeStore();
  const tabs = useTabsStore();
  const pluginsStore = usePluginsStore();

  const adapter = shallowRef<VaultFileSystemAdapter | null>(null);
  const session = ref<VaultSession | null>(null);
  const tree = ref<VaultNode[]>([]);
  const recentVaults = ref<RecentVaultEntry[]>(
    getRecentVaults().filter((item) => item.adapterKind !== 'opfs')
  );
  const isLoadingVault = ref<boolean>(false);
  const pickerBlockedNotice = ref<boolean>(false);

  // Bind PluginRuntime bridge once
  pluginsStore.bindHostBridge({
    getAdapter: () => adapter.value,
    getTree: () => tree.value,
    refreshTree: async () => {
      await refreshTree();
    },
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
    openFile: (path) => openFile(path),
    getActiveFilePath: () => {
      const active = tabs.activeTab;
      return active && active.kind !== 'plugin-view' ? active.path : null;
    },
    openPluginView: (reg) => tabs.openPluginView(reg),
    closePluginView: (pluginId, viewId) => tabs.closePluginView(pluginId, viewId),
    setPluginViewTitle: (pluginId, viewId, title) =>
      tabs.setPluginViewTitle(pluginId, viewId, title),
    listAllFiles: async () => (adapter.value ? adapter.value.listTree(true) : []),
    getThemeState: () => ({
      baseMode: theme.effectiveBaseMode,
      activeThemeId: theme.appearance.activeThemeId,
      tokens: {
        ...getBaseTokens(theme.effectiveBaseMode),
        ...theme.mergedPluginTokens,
      },
      wallpaperUrl: theme.activeWallpaper?.url ?? null,
    }),
    listThemes: () =>
      theme.installedThemes.map((t) => ({
        id: t.id,
        name: t.name,
        mode: t.mode,
      })),
    setThemeMode: (mode) => setBaseMode(mode),
    setActiveTheme: (themeId) => setActiveTheme(themeId),
    setPluginThemeTokens: (pluginId, tokens) => theme.setPluginThemeTokens(pluginId, tokens),
    setPluginWallpaper: (pluginId, url, opts) => theme.setPluginWallpaper(pluginId, url, opts),
    clearPluginThemeOverrides: (pluginId) => theme.clearPluginThemeOverrides(pluginId),
  });

  function refreshRecentList(): void {
    recentVaults.value = getRecentVaults().filter((item) => item.adapterKind !== 'opfs');
  }

  async function readVaultConfig(target: VaultFileSystemAdapter): Promise<VaultConfigFile> {
    const fallback = getDefaultVaultConfig();
    if (!(await target.exists(VAULT_CONFIG_PATH))) {
      await target.writeTextFile(VAULT_CONFIG_PATH, JSON.stringify(fallback, null, 2));
      return fallback;
    }
    try {
      const parsed = JSON.parse(await target.readTextFile(VAULT_CONFIG_PATH)) as Partial<VaultConfigFile>;
      return {
        version: 2,
        appearance: {
          ...fallback.appearance,
          ...(parsed.appearance || {}),
        },
        systemPrefs: {
          ...DEFAULT_SYSTEM_PREFS,
          language: i18n.lang,
          ...(parsed.systemPrefs || {}),
        },
        plugins: parsed.plugins && typeof parsed.plugins === 'object' ? parsed.plugins : {},
      };
    } catch {
      return fallback;
    }
  }

  /** Persists current appearance, system preferences, and plugin enablement to `.vaultshell/config.json`. */
  async function persistVaultConfig(): Promise<void> {
    if (!adapter.value) return;
    const config: VaultConfigFile = {
      version: 2,
      appearance: { ...theme.appearance },
      systemPrefs: { ...shell.systemPrefs, language: i18n.lang },
      plugins: pluginsStore.exportConfigSnapshot(),
    };
    try {
      await adapter.value.writeTextFile(VAULT_CONFIG_PATH, JSON.stringify(config, null, 2));
    } catch (err) {
      console.warn('[VaultStore] Failed persisting config.json:', err);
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

  async function mountAdapter(nextAdapter: VaultFileSystemAdapter): Promise<void> {
    // When running inside the standalone Vault Launcher window, hand off selection to main.
    if (isLauncherWindow()) {
      const entry: RecentVaultEntry = {
        id: nextAdapter.session.id,
        name: nextAdapter.session.name,
        adapterKind: nextAdapter.session.adapterKind,
        locationLabel: nextAdapter.session.locationLabel,
        lastOpenedAt: Date.now(),
      };
      broadcastWindowSync({ type: 'sync:open-vault', entry });
      void focusTauriMainWindow();
      void closeTauriLauncherWindow();
      return;
    }

    isLoadingVault.value = true;
    pickerBlockedNotice.value = false;
    try {
      overlay.clearToasts();
      await pluginsStore.teardownAll();
      tabs.closeAllTabs();
      shell.collapseAllDirs();
      shell.rightSidebarOpen = false;

      adapter.value = nextAdapter;
      session.value = nextAdapter.session;
      saveLastVaultId(nextAdapter.session.id);

      const config = await readVaultConfig(nextAdapter);
      shell.patchSystemPrefs(config.systemPrefs);
      if (config.systemPrefs.language) {
        i18n.setLanguage(config.systemPrefs.language);
      }

      await theme.loadFromVault(nextAdapter, config.appearance);
      await refreshTree();
      await pluginsStore.loadFromVault(nextAdapter, config.plugins);

      refreshRecentList();
      if (!isSettingsWindow()) {
        const descriptor =
          nextAdapter.session.adapterKind === 'tauri-rust'
            ? { rootPath: nextAdapter.session.locationLabel, name: nextAdapter.session.name }
            : null;
        setSyncedActiveVault(descriptor);
        broadcastWindowSync({ type: 'vault:changed', vault: descriptor });
      }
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
      isLoadingVault.value = false;
    }
  }

  /** Opens an existing local folder as a Vault. */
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

  /** Prompts for a Vault name and creates a fresh empty Vault directory on disk. */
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

  /**
   * Imports a browser `webkitdirectory` FileList when direct `showDirectoryPicker` is blocked.
   *
   * @param files - Selected folder FileList.
   */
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

  /**
   * Reopens a Vault from the recent Vaults list.
   *
   * @param entry - Recent Vault descriptor.
   */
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

  /**
   * Removes an entry from the recent Vaults list.
   *
   * @param id - Recent Vault identifier.
   */
  async function forgetRecentVault(id: string): Promise<void> {
    await removeRecentVault(id);
    if (getLastVaultId() === id) {
      saveLastVaultId(null);
    }
    refreshRecentList();
  }

  /**
   * Automatically restores the last opened Vault on startup if still available.
   * Silently clears the saved ID if the Vault can no longer be reopened.
   */
  async function restoreLastVault(): Promise<boolean> {
    const lastId = getLastVaultId();
    if (!lastId) return false;
    const entry = recentVaults.value.find((item) => item.id === lastId);
    if (!entry) {
      saveLastVaultId(null);
      return false;
    }
    try {
      const mounted = await reopenRecentVault(entry);
      await mountAdapter(mounted);
      return true;
    } catch {
      saveLastVaultId(null);
      return false;
    }
  }

  /**
   * Opens the standalone Vault Launcher window in Tauri desktop so users can switch
   * Vaults without tearing down their active workspace until they pick another Vault.
   */
  function openVaultSwitcher(): void {
    if (isTauriRuntime() && session.value) {
      void openTauriLauncherWindow(getCurrentThemeHint());
      return;
    }
    void closeVault();
  }

  /** Closes the active Vault (prompting if there are unsaved changes) and returns to the Launcher. */
  async function closeVault(): Promise<void> {
    if (tabs.dirtyCount > 0) {
      const ok = await overlay.confirm({
        title: i18n.t('dialog.closeVaultTitle'),
        message: i18n.t('dialog.closeVaultMsg', { n: tabs.dirtyCount }),
        confirmLabel: i18n.t('dialog.closeVaultBtn'),
        danger: true,
      });
      if (!ok) return;
    }

    overlay.clearToasts();
    saveLastVaultId(null);
    await pluginsStore.teardownAll();
    tabs.closeAllTabs();
    theme.resetVaultAppearance();
    shell.collapseAllDirs();
    shell.rightSidebarOpen = false;
    adapter.value = null;
    session.value = null;
    tree.value = [];
    if (!isSettingsWindow()) {
      setSyncedActiveVault(null);
      broadcastWindowSync({ type: 'vault:changed', vault: null });
    }
    eventBus.emit('vault:closed', {});
  }

  /**
   * Lightweight Vault attachment used exclusively by the standalone Settings window
   * so themes, snippets, system prefs, and plugins can be inspected and edited live.
   */
  async function attachSettingsVault(rootPath: string, name: string): Promise<void> {
    try {
      await pluginsStore.teardownAll();
      const nextAdapter = new TauriRustVaultAdapter(rootPath, name);
      adapter.value = nextAdapter;
      session.value = nextAdapter.session;

      const config = await readVaultConfig(nextAdapter);
      shell.patchSystemPrefs(config.systemPrefs);
      if (config.systemPrefs.language) {
        i18n.setLanguage(config.systemPrefs.language);
      }
      await theme.loadFromVault(nextAdapter, config.appearance);
      await pluginsStore.loadFromVault(nextAdapter, config.plugins);
    } catch (err) {
      console.warn('[VaultStore] Failed attaching vault in Settings window:', err);
    }
  }

  /** Detaches the active Vault inside the standalone Settings window when main closes it. */
  async function detachSettingsVault(): Promise<void> {
    await pluginsStore.teardownAll();
    theme.resetVaultAppearance();
    adapter.value = null;
    session.value = null;
    tree.value = [];
  }

  function broadcastAppearance(rescan = false): void {
    broadcastWindowSync({
      type: 'sync:appearance',
      baseMode: theme.appearance.baseMode,
      activeThemeId: theme.appearance.activeThemeId,
      enabledSnippets: [...theme.appearance.enabledSnippets],
      rescan,
    });
  }

  /** Applies an incoming synchronization message sent by another VaultShell window. */
  async function applyRemoteSync(msg: WindowSyncMessage): Promise<void> {
    switch (msg.type) {
      case 'settings:focus-tab':
        if (isSettingsWindow()) {
          shell.settingsTab = msg.tab;
        }
        break;
      case 'vault:changed':
        if (isLauncherWindow()) {
          refreshRecentList();
          break;
        }
        if (isSettingsWindow()) {
          if (msg.vault) {
            await attachSettingsVault(msg.vault.rootPath, msg.vault.name);
          } else {
            await detachSettingsVault();
          }
        }
        break;
      case 'sync:open-vault':
        if (!isSettingsWindow() && !isLauncherWindow()) {
          if (tabs.dirtyCount > 0 && msg.entry.id !== session.value?.id) {
            const ok = await overlay.confirm({
              title: i18n.t('dialog.closeVaultTitle'),
              message: i18n.t('dialog.closeVaultMsg', { n: tabs.dirtyCount }),
              confirmLabel: i18n.t('dialog.closeVaultBtn'),
              danger: true,
            });
            if (!ok) break;
          }
          await reopenVault(msg.entry);
        }
        break;
      case 'sync:language':
        i18n.setLanguage(msg.lang);
        shell.patchSystemPrefs({ language: msg.lang });
        break;
      case 'sync:system-prefs':
        shell.patchSystemPrefs(msg.patch);
        if (msg.patch.language) {
          i18n.setLanguage(msg.patch.language);
        }
        if (msg.refreshTree && !isSettingsWindow()) {
          await refreshTree();
        }
        break;
      case 'sync:appearance': {
        const nextAppearance = {
          baseMode: msg.baseMode,
          activeThemeId: msg.activeThemeId,
          enabledSnippets: [...msg.enabledSnippets],
        };
        saveLocalBaseMode(msg.baseMode);
        const missingTheme =
          nextAppearance.activeThemeId !== DEFAULT_THEME_ID &&
          !theme.installedThemes.some((t) => t.id === nextAppearance.activeThemeId);
        const missingSnippet = nextAppearance.enabledSnippets.some(
          (id) => !theme.installedSnippets.some((s) => s.id === id)
        );
        if ((msg.rescan || missingTheme || missingSnippet) && adapter.value) {
          await theme.loadFromVault(adapter.value, nextAppearance);
          if (msg.rescan && !isSettingsWindow()) {
            await refreshTree();
          }
        } else {
          theme.appearance = nextAppearance;
          theme.installedSnippets = theme.installedSnippets.map((s) => ({
            ...s,
            enabled: nextAppearance.enabledSnippets.includes(s.id),
          }));
          theme.syncDom();
        }
        break;
      }
      case 'sync:plugins':
        if (adapter.value) {
          const config = await readVaultConfig(adapter.value);
          await pluginsStore.teardownAll();
          await pluginsStore.loadFromVault(adapter.value, config.plugins);
          await hydrateOpenTabsForPluginViews();
        }
        break;
      case 'sync:open-file':
        if (!isSettingsWindow() && adapter.value) {
          await openFile(msg.path);
        }
        break;
    }
  }

  // ---------------------------------------------------------------------------
  // File & Tab Actions
  // ---------------------------------------------------------------------------

  /**
   * Reloads text buffers for already-open `binary` tabs that now match an active
   * plugin file viewer (for example `.quote` opened before enabling `notebook-quote`).
   */
  async function hydrateOpenTabsForPluginViews(): Promise<void> {
    if (!adapter.value || isSettingsWindow()) return;
    for (const tab of tabs.openTabs) {
      if (tab.kind === 'binary' && !tab.content) {
        if (pluginsStore.getFileViewsForFilename(tab.name).length > 0) {
          await tabs.hydrateTabText(adapter.value, tab.path);
        }
      }
    }
  }

  /**
   * Opens a file from the active Vault into a workspace tab.
   *
   * @param path - Vault-relative file path.
   */
  async function openFile(path: string): Promise<void> {
    if (isSettingsWindow()) {
      broadcastWindowSync({ type: 'sync:open-file', path });
      void focusTauriMainWindow();
      return;
    }
    if (!adapter.value) return;
    try {
      const forceText =
        pluginsStore.getFileViewsForFilename(getBasename(path)).length > 0;
      await tabs.openFile(adapter.value, path, { forceText });
    } catch (err) {
      overlay.pushToast({
        level: 'error',
        title: i18n.t('toast.fileOpenError'),
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /**
   * Updates an open tab's buffer and triggers auto-save if enabled.
   *
   * @param path - Vault-relative file path.
   * @param nextContent - Updated text content.
   */
  function updateFileContent(path: string, nextContent: string): void {
    tabs.updateTabContent(path, nextContent, {
      enabled: shell.systemPrefs.autoSave,
      delayMs: shell.systemPrefs.autoSaveDelayMs,
      onAutoSave: () => saveFile(path, true),
    });
  }

  /**
   * Saves an open tab to disk and refreshes theme/snippet styles when editing `.vaultshell/` CSS.
   *
   * @param path - Target file path (defaults to active tab).
   * @param silent - When `true`, suppresses the success toast (used by auto-save).
   */
  async function saveFile(path?: string, silent = false): Promise<void> {
    const targetPath = path ?? tabs.activeTabPath;
    if (!adapter.value || !targetPath) return;

    const existing = tabs.openTabs.find((t) => t.path === targetPath);
    if (!existing) return;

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

  /**
   * Closes an open tab, asking confirmation when unsaved edits exist.
   *
   * @param path - Vault-relative file path.
   */
  async function closeTab(path: string): Promise<void> {
    const tab = tabs.openTabs.find((t) => t.path === path);
    if (!tab) return;
    if (tab.isDirty) {
      const ok = await overlay.confirm({
        title: i18n.t('dialog.closeTabTitle', { name: tab.name }),
        message: i18n.t('dialog.closeTabMsg'),
        confirmLabel: i18n.t('dialog.closeTabBtn'),
        danger: true,
      });
      if (!ok) return;
    }
    tabs.forceCloseTab(path);
  }

  /**
   * Prompts for a filename and creates a new note/file inside `parentDir` (or Vault root).
   *
   * @param parentDir - Optional parent directory path.
   */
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

  /**
   * Prompts for a folder name and creates a new folder inside `parentDir` (or Vault root).
   *
   * @param parentDir - Optional parent directory path.
   */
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

  /**
   * Prompts for a new name and renames a Vault file or directory.
   *
   * @param node - Target {@link VaultNode}.
   */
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
      const nextPath = await adapter.value.renameEntry(node.path, rawName.trim());
      tabs.remapRenamedPaths(node.path, nextPath);
      await refreshTree();
      eventBus.emit('file:renamed', { oldPath: node.path, newPath: nextPath });
      overlay.pushToast({
        level: 'success',
        title: i18n.t('toast.renamed', { name: getBasename(nextPath) }),
        durationMs: shell.systemPrefs.toastDurationMs,
      });
    } catch (err) {
      overlay.pushToast({
        level: 'error',
        title: i18n.t('toast.renameError'),
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /**
   * Deletes a Vault file or directory (honoring `confirmBeforeDelete` preference).
   *
   * @param node - Target {@link VaultNode}.
   */
  async function deleteEntry(node: VaultNode): Promise<void> {
    if (!adapter.value) return;
    if (shell.systemPrefs.confirmBeforeDelete) {
      const ok = await overlay.confirm({
        title: i18n.t('dialog.deleteTitle', {
          kind: node.kind === 'directory' ? i18n.t('dialog.kindDir') : i18n.t('dialog.kindFile'),
          name: node.name,
        }),
        message:
          node.kind === 'directory' ? i18n.t('dialog.deleteDirMsg') : i18n.t('dialog.deleteFileMsg'),
        confirmLabel: i18n.t('dialog.deleteConfirmBtn'),
        danger: true,
      });
      if (!ok) return;
    }

    try {
      await adapter.value.deleteEntry(node.path);
      tabs.closeDeletedPaths(node.path);
      await refreshTree();
      eventBus.emit('file:deleted', { path: node.path });
      overlay.pushToast({
        level: 'success',
        title: i18n.t('toast.deleted', { name: node.name }),
        durationMs: shell.systemPrefs.toastDurationMs,
      });
    } catch (err) {
      overlay.pushToast({
        level: 'error',
        title: i18n.t('toast.deleteError'),
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // ---------------------------------------------------------------------------
  // System Prefs, Appearance & Plugin Coordination
  // ---------------------------------------------------------------------------

  /**
   * Updates one or more system preferences and persists them to Vault config.
   *
   * @param patch - Partial preference fields.
   */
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
      try {
        await window.Notification.requestPermission();
      } catch {
        // Ignore permission prompt error
      }
    }
    await persistVaultConfig();
    const showHiddenChanged =
      patch.showHiddenFiles !== undefined && patch.showHiddenFiles !== prevShowHidden;
    if (showHiddenChanged && !isSettingsWindow()) {
      await refreshTree();
    }
    broadcastWindowSync({
      type: 'sync:system-prefs',
      patch,
      refreshTree: showHiddenChanged,
    });
    if (patch.language) {
      broadcastWindowSync({ type: 'sync:language', lang: patch.language });
    }
  }

  /**
   * Updates application language and syncs it with Vault preferences.
   *
   * @param lang - Target {@link AppLanguage}.
   */
  async function setLanguage(lang: AppLanguage): Promise<void> {
    await updateSystemPrefs({ language: lang });
  }

  /**
   * Switches base color mode (`'dark'` | `'light'`) and persists to Vault config.
   *
   * @param mode - Target {@link ThemeBaseMode}.
   */
  async function setBaseMode(mode: ThemeBaseMode): Promise<void> {
    theme.setBaseMode(mode);
    await persistVaultConfig();
    broadcastAppearance(false);
  }

  /**
   * Switches active Vault theme and persists to Vault config.
   *
   * @param themeId - Target theme ID.
   */
  async function setActiveTheme(themeId: string): Promise<void> {
    theme.setActiveTheme(themeId);
    await persistVaultConfig();
    broadcastAppearance(false);
  }

  /**
   * Toggles a Vault CSS snippet and persists to Vault config.
   *
   * @param snippetId - Snippet identifier.
   * @param enabled - Target state.
   */
  async function toggleSnippet(snippetId: string, enabled: boolean): Promise<void> {
    theme.setSnippetEnabled(snippetId, enabled);
    await persistVaultConfig();
    broadcastAppearance(false);
  }

  /** Rescans Vault themes and snippets from disk. */
  async function rescanAppearance(): Promise<void> {
    if (!adapter.value) return;
    await theme.loadFromVault(adapter.value);
    broadcastAppearance(true);
    overlay.pushToast({
      level: 'info',
      title: i18n.t('toast.rescanDone'),
      durationMs: 2200,
      recordInCenter: false,
    });
  }

  /** Prompts for a theme name, creates a starter Vault theme, and opens its CSS file. */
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
      await persistVaultConfig();
      if (!isSettingsWindow()) {
        await refreshTree();
      }
      broadcastAppearance(true);
      await openFile(res.cssPath);
      if (!isSettingsWindow()) {
        shell.closeSettings();
      }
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

  /**
   * Imports local `.css` (and optional `manifest.json`) files as a Vault theme.
   *
   * @param files - Selected files from `<input type="file" />`.
   */
  async function importThemeFromFiles(files: FileList): Promise<void> {
    if (!adapter.value) {
      overlay.pushToast({ level: 'warning', title: i18n.t('toast.openVaultBeforeTheme') });
      return;
    }
    const list = Array.from(files);
    const cssFile = list.find((f) => f.name.toLowerCase().endsWith('.css'));
    if (!cssFile) {
      overlay.pushToast({ level: 'error', title: i18n.t('toast.missingCss') });
      return;
    }
    const manifestFile = list.find((f) => f.name.toLowerCase() === 'manifest.json');
    try {
      const cssText = await cssFile.text();
      const manifestJson = manifestFile ? await manifestFile.text() : undefined;
      await theme.importThemeFiles(adapter.value, {
        cssText,
        cssFileName: cssFile.name,
        manifestJson,
      });
      await persistVaultConfig();
      if (!isSettingsWindow()) {
        await refreshTree();
      }
      broadcastAppearance(true);
      overlay.pushToast({
        level: 'success',
        title: i18n.t('toast.themeImported', { name: cssFile.name.replace(/\.css$/i, '') }),
      });
    } catch (err) {
      overlay.pushToast({
        level: 'error',
        title: i18n.t('toast.themeImportError'),
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /**
   * Confirms and deletes an installed Vault theme.
   *
   * @param target - Theme to delete.
   */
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
      await persistVaultConfig();
      if (!isSettingsWindow()) {
        await refreshTree();
      }
      broadcastAppearance(true);
      overlay.pushToast({
        level: 'success',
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

  /** Prompts for a snippet name, creates a starter CSS snippet, and opens it for editing. */
  async function createNewSnippet(): Promise<void> {
    if (!adapter.value) {
      overlay.pushToast({ level: 'warning', title: i18n.t('toast.openVaultBeforeTheme') });
      return;
    }
    const name = await overlay.prompt({
      title: i18n.t('dialog.createSnippetTitle'),
      placeholder: i18n.t('dialog.createSnippetPlaceholder'),
      confirmLabel: i18n.t('dialog.createSnippetBtn'),
    });
    if (!name || !name.trim()) return;

    try {
      const res = await theme.createStarterSnippet(adapter.value, name.trim());
      await persistVaultConfig();
      if (!isSettingsWindow()) {
        await refreshTree();
      }
      broadcastAppearance(true);
      await openFile(res.path);
      if (!isSettingsWindow()) {
        shell.closeSettings();
      }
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

  /**
   * Extracts and installs a plugin from a user-selected `.zip` package into `.vaultshell/plugins/`.
   *
   * @param file - Selected `.zip` File object.
   * @returns `true` if installation succeeded.
   */
  async function installPluginFromZip(file: File): Promise<boolean> {
    if (!adapter.value) {
      overlay.pushToast({ level: 'warning', title: i18n.t('toast.openVaultBeforePlugin') });
      return false;
    }
    if (!file.name.toLowerCase().endsWith('.zip')) {
      overlay.pushToast({ level: 'error', title: i18n.t('toast.invalidZipFile') });
      return false;
    }
    try {
      const buffer = await file.arrayBuffer();
      const rec = await pluginsStore.installPluginFromZip(adapter.value, buffer);
      await persistVaultConfig();
      broadcastWindowSync({ type: 'sync:plugins' });
      overlay.pushToast({
        level: 'success',
        title: i18n.t('toast.pluginInstalled', { name: rec.manifest.name }),
        message: i18n.t('toast.pluginInstalledHint'),
      });
      return true;
    } catch (err) {
      overlay.pushToast({
        level: 'error',
        title: i18n.t('toast.pluginInstallError'),
        message: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  }

  /**
   * Installs a plugin from a GitHub or GitLab repository URL.
   *
   * @param repoUrl - Repository URL or `owner/repo` shorthand.
   * @param ref - Optional branch/tag override.
   */
  async function installPluginFromGit(repoUrl: string, ref?: string): Promise<boolean> {
    if (!adapter.value) {
      overlay.pushToast({ level: 'warning', title: i18n.t('toast.openVaultBeforePlugin') });
      return false;
    }
    try {
      const rec = await pluginsStore.installFromGit(adapter.value, repoUrl, ref);
      await persistVaultConfig();
      broadcastWindowSync({ type: 'sync:plugins' });
      overlay.pushToast({
        level: 'success',
        title: i18n.t('toast.pluginInstalled', { name: rec.manifest.name }),
        message: i18n.t('toast.pluginInstalledHint'),
      });
      return true;
    } catch (err) {
      overlay.pushToast({
        level: 'error',
        title: i18n.t('toast.pluginInstallError'),
        message: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  }

  /**
   * Toggles an installed plugin on or off, prompting for permissions when enabling
   * a plugin whose required capabilities have not yet been granted.
   *
   * @param pluginId - Target plugin identifier.
   * @param nextEnabled - Desired enabled state.
   */
  async function togglePluginEnabled(pluginId: string, nextEnabled: boolean): Promise<void> {
    if (!adapter.value) return;
    const rec = pluginsStore.plugins.find((p) => p.manifest.id === pluginId);
    if (!rec) return;

    if (!nextEnabled) {
      await pluginsStore.stopPlugin(pluginId);
      await persistVaultConfig();
      broadcastWindowSync({ type: 'sync:plugins' });
      if (shell.settingsTab === `plugin:${pluginId}`) {
        shell.settingsTab = 'plugins';
      }
      overlay.pushToast({
        level: 'info',
        title: i18n.t('toast.pluginDisabled', { name: rec.manifest.name }),
      });
      return;
    }

    const required = rec.manifest.permissions.required;
    const missingRequired = required.some((p) => !rec.grantedPermissions.includes(p));
    if (missingRequired || (rec.grantedPermissions.length === 0 && required.length > 0)) {
      const approved = await overlay.requestPluginPermissions(
        rec.manifest,
        rec.grantedPermissions.length > 0 ? rec.grantedPermissions : required
      );
      if (!approved) return;
      pluginsStore.setGrantedPermissions(pluginId, approved);
    }

    try {
      await pluginsStore.startPlugin(adapter.value, pluginId);
      await persistVaultConfig();
      await hydrateOpenTabsForPluginViews();
      broadcastWindowSync({ type: 'sync:plugins' });
      overlay.pushToast({
        level: 'success',
        title: i18n.t('toast.pluginEnabled', { name: rec.manifest.name }),
      });
    } catch (err) {
      await persistVaultConfig();
      broadcastWindowSync({ type: 'sync:plugins' });
      overlay.pushToast({
        level: 'error',
        title: i18n.t('toast.pluginStartError', { name: rec.manifest.name }),
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /**
   * Opens the permission approval dialog for an installed plugin and reloads it if active.
   *
   * @param pluginId - Target plugin identifier.
   */
  async function configurePluginPermissions(pluginId: string): Promise<void> {
    if (!adapter.value) return;
    const rec = pluginsStore.plugins.find((p) => p.manifest.id === pluginId);
    if (!rec) return;

    const approved = await overlay.requestPluginPermissions(
      rec.manifest,
      rec.grantedPermissions
    );
    if (!approved) return;

    pluginsStore.setGrantedPermissions(pluginId, approved);
    if (rec.enabled) {
      try {
        await pluginsStore.startPlugin(adapter.value, pluginId);
      } catch (err) {
        overlay.pushToast({
          level: 'error',
          title: i18n.t('toast.pluginStartError', { name: rec.manifest.name }),
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }
    await persistVaultConfig();
    broadcastWindowSync({ type: 'sync:plugins' });
    overlay.pushToast({
      level: 'success',
      title: i18n.t('toast.pluginPermsUpdated', { name: rec.manifest.name }),
      message: i18n.t('toast.pluginPermsSaved'),
    });
  }

  /**
   * Confirms and uninstalls a plugin from the active Vault.
   *
   * @param pluginId - Target plugin identifier.
   */
  async function uninstallPlugin(pluginId: string): Promise<void> {
    if (!adapter.value) return;
    const rec = pluginsStore.plugins.find((p) => p.manifest.id === pluginId);
    if (!rec) return;

    const ok = await overlay.confirm({
      title: i18n.t('dialog.uninstallTitle', { name: rec.manifest.name }),
      message: i18n.t('dialog.uninstallMsg'),
      confirmLabel: i18n.t('dialog.uninstallBtn'),
      danger: true,
    });
    if (!ok) return;

    await pluginsStore.uninstallPlugin(adapter.value, pluginId);
    await persistVaultConfig();
    broadcastWindowSync({ type: 'sync:plugins' });
    if (shell.settingsTab === `plugin:${pluginId}`) {
      shell.settingsTab = 'plugins';
    }
    overlay.pushToast({
      level: 'success',
      title: i18n.t('toast.pluginUninstalled', { name: rec.manifest.name }),
    });
  }

  /**
   * Saves per-plugin `data.json` through the active Vault adapter.
   *
   * @param pluginId - Target plugin identifier.
   * @param nextData - Replacement data payload.
   */
  async function savePluginData(pluginId: string, nextData: Record<string, unknown>): Promise<void> {
    if (!adapter.value) return;
    await pluginsStore.savePluginData(adapter.value, pluginId, nextData);
    broadcastWindowSync({ type: 'sync:plugins' });
  }

  /**
   * Saves per-plugin isolated theme overrides (`theme.json`) and updates mounted Shadow DOM hosts.
   *
   * @param pluginId - Target plugin identifier.
   * @param nextTheme - Updated {@link PluginThemeConfig}.
   */
  async function savePluginThemeConfig(
    pluginId: string,
    nextTheme: PluginThemeConfig
  ): Promise<void> {
    if (!adapter.value) return;
    await pluginsStore.savePluginThemeConfig(adapter.value, pluginId, nextTheme);
    broadcastWindowSync({ type: 'sync:plugins' });
  }

  /**
   * Grants a specific capability permission directly from a plugin settings detail view.
   *
   * @param pluginId - Target plugin identifier.
   * @param perm - Permission to grant.
   */
  async function quickGrantPluginPermission(
    pluginId: string,
    perm: PluginPermission
  ): Promise<void> {
    if (!adapter.value) return;
    const rec = pluginsStore.plugins.find((p) => p.manifest.id === pluginId);
    if (!rec) return;
    const next = Array.from(new Set([...rec.grantedPermissions, perm]));
    pluginsStore.setGrantedPermissions(pluginId, next);
    if (rec.enabled) {
      try {
        await pluginsStore.startPlugin(adapter.value, pluginId);
      } catch (err) {
        overlay.pushToast({
          level: 'error',
          title: i18n.t('toast.pluginStartError', { name: rec.manifest.name }),
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }
    await persistVaultConfig();
    broadcastWindowSync({ type: 'sync:plugins' });
  }

  // ---------------------------------------------------------------------------
  // Command Palette Registry (Core + Active Plugins)
  // ---------------------------------------------------------------------------

  const allCommands = computed<CommandItem[]>(() => {
    const core: CommandItem[] = [
      {
        id: 'core:toggle-theme',
        title:
          theme.effectiveBaseMode === 'dark'
            ? i18n.t('cmd.switchToLight')
            : i18n.t('cmd.switchToDark'),
        category: i18n.t('cmd.catAppearance'),
        source: 'core',
        run: () => setBaseMode(theme.effectiveBaseMode === 'dark' ? 'light' : 'dark'),
      },
      {
        id: 'core:open-settings',
        title: i18n.t('cmd.openSettings'),
        category: i18n.t('cmd.catSettings'),
        shortcut: 'Ctrl+,',
        source: 'core',
        run: () => shell.openSettings('general'),
      },
      {
        id: 'core:open-plugins',
        title: i18n.t('cmd.openPlugins'),
        category: i18n.t('cmd.catSettings'),
        source: 'core',
        run: () => shell.openSettings('plugins'),
      },
    ];

    if (session.value) {
      core.push(
        {
          id: 'core:new-note',
          title: i18n.t('cmd.newNote'),
          category: i18n.t('cmd.catFile'),
          source: 'core',
          run: () => createNewNote(''),
        },
        {
          id: 'core:new-folder',
          title: i18n.t('cmd.newFolder'),
          category: i18n.t('cmd.catFile'),
          source: 'core',
          run: () => createNewFolder(''),
        },
        {
          id: 'core:save-active',
          title: i18n.t('cmd.saveActive'),
          category: i18n.t('cmd.catFile'),
          shortcut: 'Ctrl+S',
          source: 'core',
          run: () => saveFile(),
        },
        {
          id: 'core:toggle-sidebar',
          title: shell.sidebarOpen ? i18n.t('cmd.hideSidebar') : i18n.t('cmd.showSidebar'),
          category: i18n.t('cmd.catVault'),
          shortcut: 'Ctrl+B',
          source: 'core',
          run: () => shell.toggleSidebar(),
        },
        {
          id: 'core:toggle-right-sidebar',
          title: shell.rightSidebarOpen
            ? i18n.t('cmd.hideRightSidebar')
            : i18n.t('cmd.showRightSidebar'),
          category: i18n.t('cmd.catVault'),
          shortcut: 'Ctrl+Shift+B',
          source: 'core',
          run: () => shell.toggleRightSidebar(),
        },
        {
          id: 'core:refresh-tree',
          title: i18n.t('cmd.refreshTree'),
          category: i18n.t('cmd.catVault'),
          source: 'core',
          run: () => refreshTree(),
        },
        {
          id: 'core:rescan-appearance',
          title: i18n.t('cmd.rescanAppearance'),
          category: i18n.t('cmd.catAppearance'),
          source: 'core',
          run: () => rescanAppearance(),
        },
        {
          id: 'core:switch-vault',
          title: i18n.t('cmd.switchVault'),
          category: i18n.t('cmd.catVault'),
          source: 'core',
          run: () => openVaultSwitcher(),
        }
      );
    }

    return [...core, ...pluginsStore.pluginCommands];
  });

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
    restoreLastVault,
    openVaultSwitcher,
    forgetRecentVault,
    closeVault,
    attachSettingsVault,
    detachSettingsVault,
    applyRemoteSync,
    refreshTree,
    openFile,
    updateFileContent,
    saveFile,
    closeTab,
    createNewNote,
    createNewFolder,
    renameEntry,
    deleteEntry,
    updateSystemPrefs,
    setLanguage,
    setBaseMode,
    setActiveTheme,
    toggleSnippet,
    rescanAppearance,
    createNewTheme,
    importThemeFromFiles,
    deleteTheme,
    createNewSnippet,
    installPluginFromZip,
    installPluginFromGit,
    togglePluginEnabled,
    configurePluginPermissions,
    uninstallPlugin,
    savePluginData,
    savePluginThemeConfig,
    quickGrantPluginPermission,
  };
});

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useVaultStore, import.meta.hot));
}
