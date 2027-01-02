import { markRaw, ref } from 'vue';
import type {
  ActionBarSlot,
  Disposable,
  FileViewerSlot,
  OpenTab,
  RibbonActionSlot,
  SidebarPanelSlot,
  SlotSide,
  StatusBarSlot,
  VirtualTabSlot,
} from '../types';
import { getExtension } from '../vault/fileKind';

function normalizeExt(ext: string): string {
  const clean = ext.trim().toLowerCase();
  if (!clean) return '';
  if (clean === '*') return '*';
  return clean.startsWith('.') ? clean : `.${clean}`;
}

/**
 * Reactive Micro-Kernel Slot Registry managing all 6 extensible UI slots:
 * 1. `FileViewerSlot` (External `priority >= 100` overrides Built-in `priority 0..50`)
 * 2. `VirtualTabSlot`
 * 3. `SidebarPanelSlot` (Left & Right Dock panels)
 * 4. `RibbonActionSlot` (Left & Right Dock action buttons)
 * 5. `ActionBarSlot` (Top workspace toolbar left/center/right items & components)
 * 6. `StatusBarSlot` (Bottom workspace footer left/center/right items)
 *
 * Every entry is tagged with its owning `pluginId` so disabling or uninstalling a plugin
 * atomically purges all UI contributions without leaving orphan DOM nodes.
 */
export class SlotRegistry {
  readonly fileViewers = ref<FileViewerSlot[]>([]);
  readonly virtualTabs = ref<VirtualTabSlot[]>([]);
  readonly sidebarPanels = ref<SidebarPanelSlot[]>([]);
  readonly ribbonActions = ref<RibbonActionSlot[]>([]);
  readonly actionBarItems = ref<ActionBarSlot[]>([]);
  readonly statusBarItems = ref<StatusBarSlot[]>([]);

  /**
   * Registers a File Viewer into Slot 1.
   *
   * @param  slot
   *         File viewer descriptor (Built-in Vue component or External sandbox view).
   * @returns Disposable handle removing this viewer.
   */
  registerFileViewer(slot: FileViewerSlot): Disposable {
    const normalized: FileViewerSlot = {
      ...slot,
      extensions: slot.extensions.map(normalizeExt).filter(Boolean),
      component: slot.component ? markRaw(slot.component) : undefined,
    };
    const next = this.fileViewers.value.filter((item) => item.id !== normalized.id);
    next.push(normalized);
    next.sort((a, b) => b.priority - a.priority);
    this.fileViewers.value = next;
    return {
      dispose: () => {
        this.fileViewers.value = this.fileViewers.value.filter((item) => item.id !== normalized.id);
      },
    };
  }

  /**
   * Resolves the highest-priority {@link FileViewerSlot} capable of rendering `tab`.
   *
   * External viewers (`priority >= 100`) automatically take precedence over Built-in
   * viewers (`priority 0..50`).
   *
   * @param  tab
   *         Active workspace tab to resolve.
   * @returns Highest-priority matching {@link FileViewerSlot}, or `null` if none match.
   */
  resolveFileViewer(tab: OpenTab): FileViewerSlot | null {
    if (tab.kind === 'virtual') return null;
    const ext = getExtension(tab.name);
    for (const viewer of this.fileViewers.value) {
      if (viewer.matcher && viewer.matcher(tab)) {
        return viewer;
      }
      if (ext && viewer.extensions.includes(ext)) {
        return viewer;
      }
      if (viewer.extensions.includes('*')) {
        return viewer;
      }
    }
    return null;
  }

  /**
   * Checks whether any External plugin (`priority >= 100`) currently claims `filename`.
   *
   * @param  filename
   *         File name or relative path.
   * @returns `true` if an External file viewer matches `filename`.
   */
  hasExternalFileViewerForFilename(filename: string): boolean {
    const ext = getExtension(filename);
    return this.fileViewers.value.some(
      (v) => v.priority >= 100 && ((ext && v.extensions.includes(ext)) || v.extensions.includes('*'))
    );
  }

  /**
   * Returns all currently registered External file viewers (`priority >= 100`) for conflict checks.
   *
   * @returns Array of external {@link FileViewerSlot} entries.
   */
  getExternalFileViewers(): FileViewerSlot[] {
    return this.fileViewers.value.filter((v) => v.priority >= 100);
  }

  /**
   * Registers a Virtual Tab renderer into Slot 2.
   *
   * @param  slot
   *         Virtual tab descriptor.
   * @returns Disposable handle removing this virtual tab registration.
   */
  registerVirtualTab(slot: VirtualTabSlot): Disposable {
    const normalized: VirtualTabSlot = {
      ...slot,
      icon: typeof slot.icon === 'object' && slot.icon !== null ? markRaw(slot.icon) : slot.icon,
      component: slot.component ? markRaw(slot.component) : undefined,
    };
    const next = this.virtualTabs.value.filter((item) => item.id !== normalized.id);
    next.push(normalized);
    this.virtualTabs.value = next;
    return {
      dispose: () => {
        this.virtualTabs.value = this.virtualTabs.value.filter((item) => item.id !== normalized.id);
      },
    };
  }

  /**
   * Looks up a registered Virtual Tab by owning plugin ID and view ID.
   *
   * @param  pluginId
   *         Owning Built-in or External plugin identifier.
   * @param  viewId
   *         Plugin-local view identifier.
   * @returns Matching {@link VirtualTabSlot} or `undefined`.
   */
  getVirtualTab(pluginId: string, viewId: string): VirtualTabSlot | undefined {
    return this.virtualTabs.value.find(
      (item) => item.pluginId === pluginId && item.viewId === viewId
    );
  }

  /**
   * Registers a Left or Right Dock Sidebar Panel into Slot 3.
   *
   * @param  slot
   *         Sidebar panel descriptor.
   * @returns Disposable handle removing this panel.
   */
  registerSidebarPanel(slot: SidebarPanelSlot): Disposable {
    const normalized: SidebarPanelSlot = {
      ...slot,
      icon: slot.icon ? markRaw(slot.icon) : undefined,
      component: slot.component ? markRaw(slot.component) : undefined,
    };
    const next = this.sidebarPanels.value.filter((item) => item.id !== normalized.id);
    next.push(normalized);
    next.sort((a, b) => a.order - b.order);
    this.sidebarPanels.value = next;
    return {
      dispose: () => {
        this.sidebarPanels.value = this.sidebarPanels.value.filter(
          (item) => item.id !== normalized.id
        );
      },
    };
  }

  /**
   * Lists registered sidebar panels for a given dock side, sorted by `order`.
   *
   * @param  side
   *         Target dock side (`'left'` or `'right'`).
   * @returns Ordered array of {@link SidebarPanelSlot} entries.
   */
  getSidebarPanels(side: SlotSide): SidebarPanelSlot[] {
    return this.sidebarPanels.value.filter((p) => p.side === side);
  }

  /**
   * Registers a Left or Right Dock Ribbon Action into Slot 4.
   *
   * @param  slot
   *         Ribbon action button descriptor.
   * @returns Disposable handle removing this action.
   */
  registerRibbonAction(slot: RibbonActionSlot): Disposable {
    const normalized: RibbonActionSlot = {
      ...slot,
      icon: slot.icon ? markRaw(slot.icon) : undefined,
    };
    const next = this.ribbonActions.value.filter((item) => item.id !== normalized.id);
    next.push(normalized);
    next.sort((a, b) => a.order - b.order);
    this.ribbonActions.value = next;
    return {
      dispose: () => {
        this.ribbonActions.value = this.ribbonActions.value.filter(
          (item) => item.id !== normalized.id
        );
      },
    };
  }

  /**
   * Lists registered ribbon action buttons for a given dock side, sorted by `order`.
   *
   * @param  side
   *         Target dock side (`'left'` or `'right'`).
   * @returns Ordered array of {@link RibbonActionSlot} entries.
   */
  getRibbonActions(side: SlotSide): RibbonActionSlot[] {
    return this.ribbonActions.value.filter((a) => a.side === side);
  }

  /**
   * Registers a Workspace Action Bar entry (Vue component or button) into Slot 5.
   *
   * @param  slot
   *         Action bar entry descriptor.
   * @returns Disposable handle removing this entry.
   */
  registerActionBarItem(slot: ActionBarSlot): Disposable {
    const normalized: ActionBarSlot = {
      ...slot,
      extensions: slot.extensions?.map(normalizeExt).filter(Boolean),
      component: slot.component ? markRaw(slot.component) : undefined,
    };
    const next = this.actionBarItems.value.filter((item) => item.id !== normalized.id);
    next.push(normalized);
    next.sort((a, b) => a.priority - b.priority);
    this.actionBarItems.value = next;
    return {
      dispose: () => {
        this.actionBarItems.value = this.actionBarItems.value.filter(
          (item) => item.id !== normalized.id
        );
      },
    };
  }

  /**
   * Updates mutable fields on an existing Action Bar item (used by External plugin RPC updates).
   *
   * @param  id
   *         Registered action bar item ID.
   * @param  patch
   *         Partial fields to merge.
   */
  updateActionBarItem(id: string, patch: Partial<ActionBarSlot>): void {
    const idx = this.actionBarItems.value.findIndex((i) => i.id === id);
    if (idx === -1) return;
    const current = this.actionBarItems.value[idx];
    const updated: ActionBarSlot = {
      ...current,
      ...patch,
      extensions: patch.extensions
        ? patch.extensions.map(normalizeExt).filter(Boolean)
        : current.extensions,
    };
    const next = [...this.actionBarItems.value];
    next.splice(idx, 1, updated);
    next.sort((a, b) => a.priority - b.priority);
    this.actionBarItems.value = next;
  }

  /**
   * Returns Action Bar entries matching the currently active workspace tab.
   *
   * @param  tab
   *         Active workspace tab or `null`.
   * @returns Ordered array of visible {@link ActionBarSlot} entries.
   */
  getActionBarItemsForTab(tab: OpenTab | null): ActionBarSlot[] {
    const ext = tab && tab.kind !== 'virtual' ? getExtension(tab.name) : '';
    return this.actionBarItems.value.filter((item) => {
      if (item.when && !item.when(tab)) return false;
      if (item.extensions && item.extensions.length > 0) {
        if (!ext) return false;
        if (!item.extensions.includes('*') && !item.extensions.includes(ext)) return false;
      }
      return true;
    });
  }

  /**
   * Registers a Workspace Status Bar entry into Slot 6.
   *
   * @param  slot
   *         Status bar item descriptor.
   * @returns Disposable handle removing this entry.
   */
  registerStatusBarItem(slot: StatusBarSlot): Disposable {
    const next = this.statusBarItems.value.filter((item) => item.id !== slot.id);
    next.push(slot);
    next.sort((a, b) => a.priority - b.priority);
    this.statusBarItems.value = next;
    return {
      dispose: () => {
        this.statusBarItems.value = this.statusBarItems.value.filter((item) => item.id !== slot.id);
      },
    };
  }

  /**
   * Updates mutable fields on an existing Status Bar item.
   *
   * @param  id
   *         Registered status bar item ID.
   * @param  patch
   *         Partial fields to merge.
   */
  updateStatusBarItem(id: string, patch: Partial<StatusBarSlot>): void {
    const idx = this.statusBarItems.value.findIndex((i) => i.id === id);
    if (idx === -1) return;
    const next = [...this.statusBarItems.value];
    next.splice(idx, 1, { ...next[idx], ...patch });
    next.sort((a, b) => a.priority - b.priority);
    this.statusBarItems.value = next;
  }

  /**
   * Atomically removes every UI slot contribution owned by `pluginId`.
   *
   * @param  pluginId
   *         Plugin identifier being stopped or uninstalled.
   */
  unregisterByPlugin(pluginId: string): void {
    this.fileViewers.value = this.fileViewers.value.filter((i) => i.pluginId !== pluginId);
    this.virtualTabs.value = this.virtualTabs.value.filter((i) => i.pluginId !== pluginId);
    this.sidebarPanels.value = this.sidebarPanels.value.filter((i) => i.pluginId !== pluginId);
    this.ribbonActions.value = this.ribbonActions.value.filter((i) => i.pluginId !== pluginId);
    this.actionBarItems.value = this.actionBarItems.value.filter((i) => i.pluginId !== pluginId);
    this.statusBarItems.value = this.statusBarItems.value.filter((i) => i.pluginId !== pluginId);
  }

  /** Clears all slot registrations across every UI slot. */
  clearAll(): void {
    this.fileViewers.value = [];
    this.virtualTabs.value = [];
    this.sidebarPanels.value = [];
    this.ribbonActions.value = [];
    this.actionBarItems.value = [];
    this.statusBarItems.value = [];
  }
}

/** Shared Micro-Kernel UI Slot Registry singleton. */
export const slotRegistry = new SlotRegistry();
