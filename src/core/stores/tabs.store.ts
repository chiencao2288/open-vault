import { acceptHMRUpdate, defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { eventBus } from '../kernel/eventBus';
import type { MarkdownViewMode, OpenTab, VirtualTabSlot } from '../types';
import { detectFileKind, isLikelyBinaryText } from '../vault/fileKind';
import { getBasename } from '../vault/paths';
import type { VaultFileSystemAdapter } from '../vault/types';

const SELF_WRITE_SUPPRESS_MS = 2000;

/**
 * Pinia store managing open editor tabs, serialized per-path saves, race-safe
 * dirty buffer tracking, auto-save timers, and virtual tabs.
 */
export const useTabsStore = defineStore('core-tabs', () => {
  const openTabs = ref<OpenTab[]>([]);
  const activeTabPath = ref<string | null>(null);
  const autoSaveTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const writeQueues = new Map<string, Promise<void>>();
  const recentSelfWrites = new Map<string, number>();
  const inFlightOpens = new Map<string, Promise<void>>();
  let vaultGeneration = 0;
  let openRequestSeq = 0;

  const activeTab = computed<OpenTab | null>(
    () => openTabs.value.find((tab) => tab.path === activeTabPath.value) ?? null
  );

  const dirtyCount = computed<number>(() => openTabs.value.filter((t) => t.isDirty).length);

  function clearAutoSaveTimer(path: string): void {
    const existing = autoSaveTimers.get(path);
    if (existing !== undefined) {
      globalThis.clearTimeout(existing);
      autoSaveTimers.delete(path);
    }
  }

  function safeRevokeUrl(url?: string): void {
    if (url && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(url);
    }
  }

  /**
   * Opens a file from the active Vault into a workspace tab (or focuses it if already open).
   *
   * Coalesces concurrent opens for the same path and tracks monotonic request sequence
   * and Vault generation counters so stale async reads never duplicate tabs, steal focus
   * from a newer tab selection, or leak object URLs after a Vault switch.
   *
   * @param  adapter
   *         Active Vault filesystem adapter.
   * @param  path
   *         Vault-relative file path.
   * @param  opts
   *         Optional hydration flags (`forceText` for External file viewers).
   */
  async function openFile(
    adapter: VaultFileSystemAdapter,
    path: string,
    opts?: { forceText?: boolean }
  ): Promise<void> {
    const requestSeq = ++openRequestSeq;
    const gen = vaultGeneration;

    const existing = openTabs.value.find((t) => t.path === path);
    if (existing) {
      activeTabPath.value = existing.path;
      eventBus.emit('file:opened', { path: existing.path });
      return;
    }

    const existingFlight = inFlightOpens.get(path);
    if (existingFlight) {
      await existingFlight;
      if (gen !== vaultGeneration) return;
      const opened = openTabs.value.find((t) => t.path === path);
      if (opened && requestSeq === openRequestSeq) {
        activeTabPath.value = opened.path;
        eventBus.emit('file:opened', { path: opened.path });
      }
      return;
    }

    const loadPromise = (async () => {
      const name = getBasename(path);
      let kind = detectFileKind(name);
      const meta = await adapter.readFileMeta(path);
      if (gen !== vaultGeneration) return;

      let content = '';
      let binaryUrl: string | undefined;

      if (kind === 'markdown' || kind === 'text' || kind === 'svg') {
        content = await adapter.readTextFile(path);
      } else if (kind === 'binary') {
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
      if (gen !== vaultGeneration) return;

      if (kind === 'image' || kind === 'pdf' || kind === 'svg') {
        binaryUrl = await adapter.readBinaryUrl(path);
      }

      if (gen !== vaultGeneration) {
        safeRevokeUrl(binaryUrl);
        return;
      }

      // Guard against duplicate insertion if another open path completed meanwhile
      const alreadyOpen = openTabs.value.find((t) => t.path === path);
      if (alreadyOpen) {
        safeRevokeUrl(binaryUrl);
        if (requestSeq === openRequestSeq) {
          activeTabPath.value = alreadyOpen.path;
          eventBus.emit('file:opened', { path: alreadyOpen.path });
        }
        return;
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
      if (requestSeq === openRequestSeq) {
        activeTabPath.value = path;
        eventBus.emit('file:opened', { path });
      }
    })();

    inFlightOpens.set(path, loadPromise);
    try {
      await loadPromise;
    } finally {
      if (inFlightOpens.get(path) === loadPromise) {
        inFlightOpens.delete(path);
      }
    }
  }

  /**
   * Reloads raw text content for an already-open tab (e.g. a custom extension file
   * opened before its External plugin viewer was activated).
   *
   * @param  adapter
   *         Active Vault filesystem adapter.
   * @param  path
   *         Vault-relative file path.
   */
  async function hydrateTabText(adapter: VaultFileSystemAdapter, path: string): Promise<void> {
    const gen = vaultGeneration;
    const tab = openTabs.value.find((t) => t.path === path);
    if (!tab || tab.kind === 'virtual' || tab.content || tab.isDirty) return;
    try {
      const text = await adapter.readTextFile(path);
      if (gen !== vaultGeneration) return;
      const liveTab = openTabs.value.find((t) => t.path === path);
      if (!liveTab || liveTab.isDirty || liveTab.content) return;
      liveTab.content = text;
      liveTab.savedContent = text;
    } catch {
      // Ignore unreadable binary files
    }
  }

  /**
   * Reloads an open tab from disk when an external filesystem watcher event fires,
   * ONLY if the tab has no unsaved local edits (`!tab.isDirty`), no pending save,
   * and was not just written by Open Vault itself.
   *
   * @param  adapter
   *         Active Vault filesystem adapter.
   * @param  path
   *         Vault-relative path reported by `"vault:fs-change"`.
   */
  async function reloadTabFromDiskIfClean(
    adapter: VaultFileSystemAdapter,
    path: string
  ): Promise<void> {
    const lastWrite = recentSelfWrites.get(path);
    if (lastWrite && Date.now() - lastWrite < SELF_WRITE_SUPPRESS_MS) {
      return;
    }
    if (writeQueues.has(path) || autoSaveTimers.has(path)) {
      return;
    }
    const gen = vaultGeneration;
    const tab = openTabs.value.find((t) => t.path === path);
    if (!tab || tab.kind === 'virtual' || tab.isDirty) return;

    try {
      if (!(await adapter.exists(path))) {
        if (gen === vaultGeneration && openTabs.value.some((t) => t.path === path)) {
          forceCloseTab(path);
        }
        return;
      }
      if (gen !== vaultGeneration) return;

      const meta = await adapter.readFileMeta(path);
      if (gen !== vaultGeneration) return;

      const liveTab = openTabs.value.find((t) => t.path === path);
      if (!liveTab || liveTab.isDirty || writeQueues.has(path)) return;

      let textChanged = false;
      if (liveTab.kind === 'markdown' || liveTab.kind === 'text' || liveTab.kind === 'svg') {
        const freshText = await adapter.readTextFile(path);
        if (gen !== vaultGeneration) return;
        const stillLive = openTabs.value.find((t) => t.path === path);
        // Re-check dirty flag & write queue after async read so concurrent typing is never clobbered
        if (!stillLive || stillLive.isDirty || writeQueues.has(path)) return;
        textChanged = freshText !== stillLive.content;
        if (textChanged) {
          stillLive.content = freshText;
          stillLive.savedContent = freshText;
        }
        stillLive.size = meta.size;
        stillLive.lastModified = meta.lastModified;
      }

      if (liveTab.kind === 'image' || liveTab.kind === 'pdf' || (liveTab.kind === 'svg' && textChanged)) {
        const nextUrl = await adapter.readBinaryUrl(path);
        const stillLive = openTabs.value.find((t) => t.path === path);
        if (gen !== vaultGeneration || !stillLive || stillLive.isDirty) {
          safeRevokeUrl(nextUrl);
          return;
        }
        safeRevokeUrl(stillLive.binaryUrl);
        stillLive.binaryUrl = nextUrl;
        stillLive.size = meta.size;
        stillLive.lastModified = meta.lastModified;
      }
    } catch {
      // Ignore transient watcher read errors
    }
  }

  /**
   * Updates an open tab's buffer in memory and optionally schedules a debounced auto-save.
   *
   * @param  path
   *         Vault-relative file path.
   * @param  nextContent
   *         Updated text buffer.
   * @param  autoSaveOpts
   *         Optional auto-save configuration and callback.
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

    clearAutoSaveTimer(path);

    if (autoSaveOpts?.enabled && tab.isDirty) {
      const timerId = globalThis.setTimeout(() => {
        autoSaveTimers.delete(path);
        void autoSaveOpts.onAutoSave();
      }, Math.max(250, autoSaveOpts.delayMs));
      autoSaveTimers.set(path, timerId);
    }
  }

  /**
   * Persists an open tab's buffer to disk safely:
   * - Snapshots `const contentToWrite = tab.content` BEFORE `await`
   * - Serializes writes per path via a promise queue so overlapping saves never reorder
   * - Sets `tab.savedContent = contentToWrite` and recomputes `tab.isDirty = tab.content !== contentToWrite`
   *   so keystrokes typed during disk I/O are never falsely marked clean.
   *
   * @param  adapter
   *         Active Vault filesystem adapter.
   * @param  path
   *         Vault-relative file path.
   * @returns Saved {@link OpenTab} or `null` if not found.
   */
  async function saveTab(adapter: VaultFileSystemAdapter, path: string): Promise<OpenTab | null> {
    const tab = openTabs.value.find((t) => t.path === path);
    if (!tab || tab.kind === 'virtual') return null;

    clearAutoSaveTimer(path);

    const gen = vaultGeneration;
    const prevWrite = writeQueues.get(path) ?? Promise.resolve();
    let savedTab: OpenTab | null = null;

    const currentWrite = prevWrite
      .catch(() => {})
      .then(async () => {
        if (gen !== vaultGeneration) return;
        const liveTab = openTabs.value.find((t) => t.path === path);
        if (!liveTab) return;
        const contentToWrite = liveTab.content;

        recentSelfWrites.set(path, Date.now());
        await adapter.writeTextFile(path, contentToWrite);
        recentSelfWrites.set(path, Date.now());

        const meta = await adapter.readFileMeta(path);
        if (gen !== vaultGeneration) return;
        const stillLive = openTabs.value.find((t) => t.path === path);
        if (!stillLive) return;

        stillLive.savedContent = contentToWrite;
        stillLive.isDirty = stillLive.content !== contentToWrite;
        stillLive.size = meta.size;
        stillLive.lastModified = meta.lastModified;
        stillLive.lastSavedAt = Date.now();

        if (stillLive.kind === 'svg') {
          const nextUrl = await adapter.readBinaryUrl(path);
          if (gen !== vaultGeneration || !openTabs.value.includes(stillLive)) {
            safeRevokeUrl(nextUrl);
            return;
          }
          safeRevokeUrl(stillLive.binaryUrl);
          stillLive.binaryUrl = nextUrl;
        }

        eventBus.emit('file:saved', { path, timestamp: stillLive.lastSavedAt });
        eventBus.emit('file:modified', { path });
        savedTab = stillLive;
      });

    writeQueues.set(path, currentWrite);
    try {
      await currentWrite;
    } finally {
      if (writeQueues.get(path) === currentWrite) {
        writeQueues.delete(path);
      }
    }

    return savedTab;
  }

  /**
   * Flushes every dirty editable tab to disk (used before closing the window or switching Vaults).
   *
   * @param  adapter
   *         Active Vault filesystem adapter.
   */
  async function flushAllDirtyTabs(adapter: VaultFileSystemAdapter): Promise<void> {
    const dirtyPaths = openTabs.value
      .filter((t) => t.isDirty && t.kind !== 'virtual')
      .map((t) => t.path);
    for (const p of dirtyPaths) {
      await saveTab(adapter, p);
    }
  }

  /**
   * Closes a tab immediately, clearing its auto-save timer and revoking any object URL.
   *
   * @param  path
   *         Tab path or virtual URI.
   */
  function forceCloseTab(path: string): void {
    const idx = openTabs.value.findIndex((t) => t.path === path);
    if (idx === -1) return;

    clearAutoSaveTimer(path);
    recentSelfWrites.delete(path);

    const removed = openTabs.value[idx];
    safeRevokeUrl(removed.binaryUrl);
    openTabs.value.splice(idx, 1);

    if (activeTabPath.value === path) {
      openRequestSeq++;
      const nextTab = openTabs.value[Math.min(idx, openTabs.value.length - 1)] ?? null;
      activeTabPath.value = nextTab ? nextTab.path : null;
    }
  }

  /** Activates an open tab by path or virtual URI. */
  function setActiveTab(path: string): void {
    if (openTabs.value.some((t) => t.path === path)) {
      openRequestSeq++;
      activeTabPath.value = path;
    }
  }

  /**
   * Reorders an open tab from `fromIndex` to `toIndex` while preserving active selection
   * and dirty buffer state.
   *
   * @param  fromIndex
   *         Current zero-based index of the tab being moved.
   * @param  toIndex
   *         Target zero-based index within `openTabs`.
   */
  function reorderTab(fromIndex: number, toIndex: number): void {
    const len = openTabs.value.length;
    if (
      !Number.isInteger(fromIndex) ||
      !Number.isInteger(toIndex) ||
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= len ||
      toIndex >= len ||
      fromIndex === toIndex
    ) {
      return;
    }
    const [moved] = openTabs.value.splice(fromIndex, 1);
    if (!moved) return;
    openTabs.value.splice(toIndex, 0, moved);
  }

  /**
   * Opens (or focuses) a Virtual Tab registered in {@link slotRegistry}.
   *
   * @param  reg
   *         Virtual tab slot descriptor.
   * @param  titleOverride
   *         Optional custom tab title.
   */
  function openVirtualTab(reg: VirtualTabSlot, titleOverride?: string): void {
    openRequestSeq++;
    const path = `vs-view://${reg.pluginId}/${reg.viewId}`;
    const existing = openTabs.value.find((t) => t.path === path);
    if (existing) {
      if (titleOverride) existing.name = titleOverride;
      activeTabPath.value = path;
      return;
    }
    openTabs.value.push({
      path,
      name: titleOverride || reg.title,
      kind: 'virtual',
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

  /** Closes a Virtual Tab by plugin ID and view ID. */
  function closeVirtualTab(pluginId: string, viewId: string): void {
    forceCloseTab(`vs-view://${pluginId}/${viewId}`);
  }

  /** Renames a Virtual Tab's title in the top tab strip. */
  function setVirtualTabTitle(pluginId: string, viewId: string, title: string): void {
    const tab = openTabs.value.find((t) => t.path === `vs-view://${pluginId}/${viewId}`);
    if (tab) tab.name = title;
  }

  /** Sets the Markdown editor view mode (`'write' | 'split' | 'read'`) for a tab. */
  function setMarkdownMode(path: string, mode: MarkdownViewMode): void {
    const tab = openTabs.value.find((t) => t.path === path);
    if (tab) tab.mdMode = mode;
  }

  /**
   * Updates open tab paths (including all descendants of a renamed/moved folder),
   * remaps self-write suppression timestamps, and cancels stale auto-save timers
   * (optionally rescheduling auto-save onto the remapped path so dirty edits are not orphaned).
   *
   * @param  oldPath
   *         Previous Vault-relative path.
   * @param  newPath
   *         New Vault-relative path.
   * @param  autoSaveOpts
   *         Optional auto-save reschedule callback for dirty remapped tabs.
   */
  function remapRenamedPaths(
    oldPath: string,
    newPath: string,
    autoSaveOpts?: {
      enabled: boolean;
      delayMs: number;
      onAutoSave: (remappedPath: string) => Promise<void>;
    }
  ): void {
    if (!oldPath || oldPath === newPath) return;
    const prefix = `${oldPath}/`;

    // Cancel any pending auto-save timers under oldPath so they never write back to the old path
    for (const timerPath of Array.from(autoSaveTimers.keys())) {
      if (timerPath === oldPath || timerPath.startsWith(prefix)) {
        clearAutoSaveTimer(timerPath);
      }
    }

    // Remap recentSelfWrites entries so watcher events for the new path stay suppressed
    for (const [writePath, ts] of Array.from(recentSelfWrites.entries())) {
      if (writePath === oldPath) {
        recentSelfWrites.delete(writePath);
        recentSelfWrites.set(newPath, ts);
      } else if (writePath.startsWith(prefix)) {
        recentSelfWrites.delete(writePath);
        recentSelfWrites.set(`${newPath}/${writePath.slice(prefix.length)}`, ts);
      }
    }

    const remappedDirtyPaths: string[] = [];

    for (const tab of openTabs.value) {
      if (tab.path === oldPath) {
        tab.path = newPath;
        tab.name = getBasename(newPath);
        tab.kind = detectFileKind(tab.name);
        if (tab.isDirty && tab.kind !== 'virtual') {
          remappedDirtyPaths.push(tab.path);
        }
      } else if (tab.path.startsWith(prefix)) {
        tab.path = `${newPath}/${tab.path.slice(prefix.length)}`;
        if (tab.isDirty && tab.kind !== 'virtual') {
          remappedDirtyPaths.push(tab.path);
        }
      }
    }

    if (activeTabPath.value === oldPath) {
      activeTabPath.value = newPath;
    } else if (activeTabPath.value?.startsWith(prefix)) {
      activeTabPath.value = `${newPath}/${activeTabPath.value.slice(prefix.length)}`;
    }

    // Reschedule auto-save for any dirty tab whose pending timer was cancelled during rename/move
    if (autoSaveOpts?.enabled && remappedDirtyPaths.length > 0) {
      const delay = Math.max(250, autoSaveOpts.delayMs);
      for (const remappedPath of remappedDirtyPaths) {
        clearAutoSaveTimer(remappedPath);
        const timerId = globalThis.setTimeout(() => {
          autoSaveTimers.delete(remappedPath);
          void autoSaveOpts.onAutoSave(remappedPath);
        }, delay);
        autoSaveTimers.set(remappedPath, timerId);
      }
    }
  }

  /** Closes any open tabs matching a deleted file or inside a deleted folder. */
  function closeDeletedPaths(deletedPath: string): void {
    const prefix = `${deletedPath}/`;
    const toClose = openTabs.value
      .filter((t) => t.path === deletedPath || t.path.startsWith(prefix))
      .map((t) => t.path);
    for (const p of toClose) {
      forceCloseTab(p);
    }
  }

  /** Closes all open tabs, cancels all auto-save timers, invalidates in-flight loads, and revokes all object URLs. */
  function closeAllTabs(): void {
    vaultGeneration++;
    openRequestSeq++;
    for (const timer of autoSaveTimers.values()) {
      globalThis.clearTimeout(timer);
    }
    autoSaveTimers.clear();
    writeQueues.clear();
    recentSelfWrites.clear();
    inFlightOpens.clear();
    for (const tab of openTabs.value) {
      safeRevokeUrl(tab.binaryUrl);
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
    reloadTabFromDiskIfClean,
    openVirtualTab,
    closeVirtualTab,
    setVirtualTabTitle,
    updateTabContent,
    saveTab,
    flushAllDirtyTabs,
    forceCloseTab,
    setActiveTab,
    reorderTab,
    setMarkdownMode,
    remapRenamedPaths,
    closeDeletedPaths,
    closeAllTabs,
  };
});

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useTabsStore, import.meta.hot));
}
