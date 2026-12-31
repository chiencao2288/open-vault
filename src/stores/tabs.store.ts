import { acceptHMRUpdate, defineStore } from 'pinia';
import { computed, ref } from 'vue';
import type { MarkdownViewMode, OpenTab, PluginViewRegistration } from '../types';
import { eventBus } from '../lib/event-bus/eventBus';
import { detectFileKind, isLikelyBinaryText } from '../lib/vault/fileKind';
import { getBasename } from '../lib/vault/paths';
import type { VaultFileSystemAdapter } from '../lib/vault/types';

/**
 * Pinia store managing open editor tabs, dirty buffer states, markdown view modes,
 * viewer selection, and debounced auto-save timers.
 */
export const useTabsStore = defineStore('tabs', () => {
  const openTabs = ref<OpenTab[]>([]);
  const activeTabPath = ref<string | null>(null);
  const autoSaveTimers = new Map<string, number>();

  const activeTab = computed<OpenTab | null>(
    () => openTabs.value.find((tab) => tab.path === activeTabPath.value) ?? null
  );

  const dirtyCount = computed<number>(() => openTabs.value.filter((t) => t.isDirty).length);

  /**
   * Opens a file from the active Vault into a tab (or activates it if already open).
   *
   * @param adapter - Active Vault filesystem adapter.
   * @param path - Vault-relative file path.
   */
  async function openFile(
    adapter: VaultFileSystemAdapter,
    path: string,
    opts?: { forceText?: boolean }
  ): Promise<void> {
    const existing = openTabs.value.find((t) => t.path === path);
    if (existing) {
      activeTabPath.value = existing.path;
      eventBus.emit('file:opened', { path: existing.path });
      return;
    }

    const name = getBasename(path);
    let kind = detectFileKind(name);
    const meta = await adapter.readFileMeta(path);

    let content = '';
    let binaryUrl: string | undefined;

    if (kind === 'markdown' || kind === 'text' || kind === 'svg') {
      content = await adapter.readTextFile(path);
    } else if (kind === 'binary') {
      // Fallback unknown extensions to plain text when readable; keep BinaryViewer for true binaries
      const MAX_AUTO_TEXT_BYTES = 5 * 1024 * 1024;
      if (meta.size <= MAX_AUTO_TEXT_BYTES) {
        try {
          const decoded = await adapter.readTextFile(path);
          if (!isLikelyBinaryText(decoded)) {
            content = decoded;
            kind = 'text';
          } else if (opts?.forceText) {
            content = decoded;
          }
        } catch {
          content = '';
        }
      }
    }
    if (kind === 'image' || kind === 'pdf' || kind === 'svg') {
      binaryUrl = await adapter.readBinaryUrl(path);
    }

    const tab: OpenTab = {
      path,
      name,
      kind,
      content,
      savedContent: content,
      binaryUrl,
      size: meta.size,
      lastModified: meta.lastModified,
      isDirty: false,
      mdMode: 'read',
    };

    openTabs.value.push(tab);
    activeTabPath.value = path;
    eventBus.emit('file:opened', { path });
  }

  /**
   * Reloads raw text content for an already-open tab (e.g. a `binary` file like `.quote`
   * that gained a plugin file viewer after it was already opened).
   *
   * @param adapter - Active Vault filesystem adapter.
   * @param path - Vault-relative file path.
   */
  async function hydrateTabText(adapter: VaultFileSystemAdapter, path: string): Promise<void> {
    const tab = openTabs.value.find((t) => t.path === path);
    if (!tab || tab.kind === 'plugin-view' || tab.content) return;
    try {
      const text = await adapter.readTextFile(path);
      tab.content = text;
      tab.savedContent = text;
    } catch {
      // Ignore unreadable binary assets
    }
  }

  /**
   * Updates in-memory text content of an open tab and optionally schedules auto-save.
   *
   * @param path - Vault-relative file path.
   * @param nextContent - Updated text buffer.
   * @param autoSaveOpts - Optional auto-save callback and delay.
   */
  function updateTabContent(
    path: string,
    nextContent: string,
    autoSaveOpts?: { enabled: boolean; delayMs: number; onAutoSave: () => Promise<void> }
  ): void {
    const tab = openTabs.value.find((t) => t.path === path);
    if (!tab) return;

    tab.content = nextContent;
    tab.isDirty = tab.content !== tab.savedContent;

    if (tab.isDirty) {
      eventBus.emit('file:dirty', { path });
    }

    const existingTimer = autoSaveTimers.get(path);
    if (existingTimer) {
      window.clearTimeout(existingTimer);
      autoSaveTimers.delete(path);
    }

    if (autoSaveOpts?.enabled && tab.isDirty) {
      const timerId = window.setTimeout(() => {
        autoSaveTimers.delete(path);
        void autoSaveOpts.onAutoSave();
      }, Math.max(250, autoSaveOpts.delayMs));
      autoSaveTimers.set(path, timerId);
    }
  }

  /**
   * Persists an open tab's buffer to disk and refreshes its metadata.
   *
   * @param adapter - Active Vault filesystem adapter.
   * @param path - Vault-relative file path.
   * @returns Saved {@link OpenTab} or `null` if not found.
   */
  async function saveTab(adapter: VaultFileSystemAdapter, path: string): Promise<OpenTab | null> {
    const tab = openTabs.value.find((t) => t.path === path);
    if (!tab) return null;

    const timer = autoSaveTimers.get(path);
    if (timer) {
      window.clearTimeout(timer);
      autoSaveTimers.delete(path);
    }

    await adapter.writeTextFile(path, tab.content);
    const meta = await adapter.readFileMeta(path);
    tab.savedContent = tab.content;
    tab.isDirty = false;
    tab.size = meta.size;
    tab.lastModified = meta.lastModified;
    tab.lastSavedAt = Date.now();

    if (tab.kind === 'svg') {
      if (tab.binaryUrl) URL.revokeObjectURL(tab.binaryUrl);
      tab.binaryUrl = await adapter.readBinaryUrl(path);
    }

    eventBus.emit('file:saved', { path, timestamp: tab.lastSavedAt });
    eventBus.emit('file:modified', { path });
    return tab;
  }

  /**
   * Closes a tab immediately and revokes any object URL it held.
   *
   * @param path - Vault-relative file path.
   */
  function forceCloseTab(path: string): void {
    const idx = openTabs.value.findIndex((t) => t.path === path);
    if (idx === -1) return;

    const timer = autoSaveTimers.get(path);
    if (timer) {
      window.clearTimeout(timer);
      autoSaveTimers.delete(path);
    }

    const removed = openTabs.value[idx];
    if (removed.binaryUrl) {
      URL.revokeObjectURL(removed.binaryUrl);
    }
    openTabs.value.splice(idx, 1);

    if (activeTabPath.value === path) {
      const nextTab = openTabs.value[Math.min(idx, openTabs.value.length - 1)] ?? null;
      activeTabPath.value = nextTab ? nextTab.path : null;
    }
  }

  /**
   * Sets the active tab by file path.
   *
   * @param path - Vault-relative file path.
   */
  function setActiveTab(path: string): void {
    if (openTabs.value.some((t) => t.path === path)) {
      activeTabPath.value = path;
    }
  }

  /**
   * Opens (or focuses) a plugin-registered workspace view as a virtual tab.
   *
   * @param reg - Plugin view registration.
   */
  function openPluginView(reg: PluginViewRegistration): void {
    const path = `vs-view://${reg.pluginId}/${reg.viewId}`;
    const existing = openTabs.value.find((t) => t.path === path);
    if (existing) {
      activeTabPath.value = path;
      return;
    }
    openTabs.value.push({
      path,
      name: reg.title,
      kind: 'plugin-view',
      viewRef: { pluginId: reg.pluginId, viewId: reg.viewId },
      content: '',
      savedContent: '',
      size: 0,
      lastModified: 0,
      isDirty: false,
      mdMode: 'read',
    });
    activeTabPath.value = path;
  }

  /**
   * Closes the virtual tab of a plugin view (no-op when not open).
   *
   * @param pluginId - Owning plugin identifier.
   * @param viewId - Plugin-local view identifier.
   */
  function closePluginView(pluginId: string, viewId: string): void {
    forceCloseTab(`vs-view://${pluginId}/${viewId}`);
  }

  /**
   * Renames the virtual tab of a plugin view.
   *
   * @param pluginId - Owning plugin identifier.
   * @param viewId - Plugin-local view identifier.
   * @param title - New tab title.
   */
  function setPluginViewTitle(pluginId: string, viewId: string, title: string): void {
    const tab = openTabs.value.find((t) => t.path === `vs-view://${pluginId}/${viewId}`);
    if (tab) tab.name = title;
  }

  /**
   * Updates the Markdown editor view mode (`'write'` | `'split'` | `'read'`) for a tab.
   *
   * @param path - Vault-relative file path.
   * @param mode - Desired {@link MarkdownViewMode}.
   */
  function setMarkdownMode(path: string, mode: MarkdownViewMode): void {
    const tab = openTabs.value.find((t) => t.path === path);
    if (tab) tab.mdMode = mode;
  }

  /**
   * Updates open tab paths when a file or parent directory is renamed.
   *
   * @param oldPath - Previous Vault-relative path.
   * @param newPath - New Vault-relative path.
   */
  function remapRenamedPaths(oldPath: string, newPath: string): void {
    const prefix = `${oldPath}/`;
    for (const tab of openTabs.value) {
      if (tab.path === oldPath) {
        tab.path = newPath;
        tab.name = getBasename(newPath);
        tab.kind = detectFileKind(tab.name);
      } else if (tab.path.startsWith(prefix)) {
        tab.path = `${newPath}/${tab.path.slice(prefix.length)}`;
      }
    }
    if (activeTabPath.value === oldPath) {
      activeTabPath.value = newPath;
    } else if (activeTabPath.value?.startsWith(prefix)) {
      activeTabPath.value = `${newPath}/${activeTabPath.value.slice(prefix.length)}`;
    }
  }

  /**
   * Closes any open tabs matching a deleted file or inside a deleted folder.
   *
   * @param deletedPath - Deleted Vault-relative path.
   */
  function closeDeletedPaths(deletedPath: string): void {
    const prefix = `${deletedPath}/`;
    const toClose = openTabs.value
      .filter((t) => t.path === deletedPath || t.path.startsWith(prefix))
      .map((t) => t.path);
    for (const p of toClose) {
      forceCloseTab(p);
    }
  }

  /** Closes all open tabs and revokes all binary object URLs (when closing a Vault). */
  function closeAllTabs(): void {
    for (const timer of autoSaveTimers.values()) {
      window.clearTimeout(timer);
    }
    autoSaveTimers.clear();
    for (const tab of openTabs.value) {
      if (tab.binaryUrl) URL.revokeObjectURL(tab.binaryUrl);
    }
    openTabs.value = [];
    activeTabPath.value = null;
  }

  return {
    openTabs,
    activeTabPath,
    activeTab,
    dirtyCount,
    openFile,
    hydrateTabText,
    openPluginView,
    closePluginView,
    setPluginViewTitle,
    updateTabContent,
    saveTab,
    forceCloseTab,
    setActiveTab,
    setMarkdownMode,
    remapRenamedPaths,
    closeDeletedPaths,
    closeAllTabs,
  };
});

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useTabsStore, import.meta.hot));
}
