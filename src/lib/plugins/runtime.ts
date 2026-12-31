import type {
  CommandItem,
  PluginActionBarItem,
  PluginBarAlignment,
  PluginFileViewRegistration,
  PluginManifest,
  PluginMenuItem,
  PluginPermission,
  PluginRibbonAction,
  PluginSettingsTabRegistration,
  PluginStatusBarItem,
  PluginThemeConfig,
  PluginViewDescriptor,
  PluginViewRegistration,
  ThemeBaseMode,
  ToastLevel,
  VaultNode,
} from '../../types';
import { eventBus, TypedEventBus } from '../event-bus/eventBus';
import { isSafeWallpaperUrl } from '../theme/globalOverride';
import { VAULT_SHELL_DIR } from '../vault/constants';
import type { VaultFileSystemAdapter } from '../vault/types';
import { isSettingsWindow } from '../vault/tauriWindow';
import { buildIsolatedPluginStylesheet } from './cssIsolation';
import { findExtensionConflict, normalizeFileExtensions } from './extensionConflicts';
import { hostFetch } from './netFetch';
import { mountPluginOverlay, type PluginOverlayHandle } from './overlayHost';
import { assertPluginPermission } from './permissions';
import { launchPluginSandbox, type SandboxHandle } from './sandboxHost';
import { pluginStyleRegistry } from './styleRegistry';
import { buildPluginVaultApi } from './vaultApi';

/** Callbacks provided by core Pinia stores to bind {@link PluginRuntime} without circular imports. */
export interface PluginHostBridge {
  getAdapter: () => VaultFileSystemAdapter | null;
  getTree: () => VaultNode[];
  refreshTree: () => Promise<void>;
  notifyToast: (opts: {
    source: string;
    level: ToastLevel;
    title: string;
    message?: string;
    durationMs?: number;
    recordInCenter?: boolean;
    enableOsNotification?: boolean;
    action?: { label: string; onClick: () => void };
  }) => void;
  showAlertDialog: (opts: {
    title: string;
    message: string;
    confirmLabel?: string;
  }) => Promise<void>;
  showConfirmDialog: (opts: {
    title: string;
    message: string;
    confirmLabel?: string;
    cancelLabel?: string;
    danger?: boolean;
  }) => Promise<boolean>;
  showPromptDialog: (opts: {
    title: string;
    message?: string;
    placeholder?: string;
    defaultValue?: string;
    confirmLabel?: string;
    cancelLabel?: string;
  }) => Promise<string | null>;
  showMenu: (x: number, y: number, items: PluginMenuItem[]) => void;
  closeMenu: () => void;
  persistPluginData: (pluginId: string, data: Record<string, unknown>) => Promise<void>;
  getPluginData: (pluginId: string) => Record<string, unknown>;
  onRegistryChanged: () => void;
  openFile: (path: string) => Promise<void>;
  getActiveFilePath: () => string | null;
  openPluginView: (reg: PluginViewRegistration) => void;
  closePluginView: (pluginId: string, viewId: string) => void;
  setPluginViewTitle: (pluginId: string, viewId: string, title: string) => void;
  listAllFiles: () => Promise<VaultNode[]>;
  getThemeState: () => {
    baseMode: ThemeBaseMode;
    activeThemeId: string;
    tokens: Record<string, string>;
    wallpaperUrl: string | null;
  };
  listThemes: () => Array<{ id: string; name: string; mode: string }>;
  setThemeMode: (mode: ThemeBaseMode) => void;
  setActiveTheme: (themeId: string) => void;
  setPluginThemeTokens: (pluginId: string, tokens: Record<string, unknown>) => void;
  setPluginWallpaper: (
    pluginId: string,
    url: string | null,
    opts?: { blurPx?: number; dimOpacity?: number }
  ) => void;
  clearPluginThemeOverrides: (pluginId: string) => void;
}

export const pluginBus = new TypedEventBus<Record<string, unknown>>();

interface ExposedApiRecord {
  sandbox: SandboxHandle;
  methods: Record<string, string>;
}

const exposedPluginApis = new Map<string, ExposedApiRecord>();

interface LoadedPluginHandle {
  pluginId: string;
  sandbox: SandboxHandle;
  cleanupFns: Array<() => void>;
  overlays: Map<string, PluginOverlayHandle>;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  if (!b64) return new Uint8Array(0);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Sandboxed runtime executing every plugin inside an opaque-origin
 * `<iframe sandbox="allow-scripts">` communicating solely through permission-gated
 * `postMessage` RPC. Plugins can never touch host `window`, `document`, `localStorage`,
 * or `window.__TAURI_INTERNALS__`.
 */
export class PluginRuntime {
  private readonly host: PluginHostBridge;
  private readonly active = new Map<string, LoadedPluginHandle>();
  private readonly commands = new Map<string, CommandItem>();
  private readonly fileViews = new Map<string, PluginFileViewRegistration[]>();
  private readonly ribbonActions = new Map<string, PluginRibbonAction[]>();
  private readonly actionBarItems = new Map<string, PluginActionBarItem[]>();
  private readonly statusBarItems = new Map<string, PluginStatusBarItem[]>();
  private readonly settingsTabs = new Map<string, PluginSettingsTabRegistration>();
  private readonly views = new Map<string, PluginViewRegistration[]>();
  private seq = 0;

  constructor(host: PluginHostBridge) {
    this.host = host;
  }

  async activatePlugin(
    manifest: PluginManifest,
    grantedPermissions: PluginPermission[],
    mainJs: string,
    baseStylesCss: string,
    themeConfig: PluginThemeConfig
  ): Promise<void> {
    await this.deactivatePlugin(manifest.id);

    const pluginId = manifest.id;
    const granted = new Set<PluginPermission>(grantedPermissions);
    const cleanupFns: Array<() => void> = [];
    const overlays = new Map<string, PluginOverlayHandle>();
    const subscribedHostEvents = new Set<string>();
    const subscribedBusEvents = new Set<string>();
    const vaultApi = buildPluginVaultApi(this.host, pluginId, granted);
    const fileViewMsgCallbacks = new Map<string, string>();
    const viewMsgCallbacks = new Map<string, string>();

    // Register isolated plugin CSS in memory only (sandboxed view iframes subscribe to it).
    const effectiveThemeConfig: PluginThemeConfig = granted.has('theme:css')
      ? themeConfig
      : { variables: {}, customCss: '' };
    if (granted.has('theme:css') || baseStylesCss.trim()) {
      const isolated = buildIsolatedPluginStylesheet(pluginId, baseStylesCss, effectiveThemeConfig);
      pluginStyleRegistry.set(pluginId, isolated);
    } else {
      pluginStyleRegistry.clear(pluginId);
    }

    // Route incoming messages from sandboxed view iframes back to the plugin sandbox
    const unsubIncoming = eventBus.on('plugin:view-message', (ev) => {
      if (ev.pluginId !== pluginId || !ev.viewKey.startsWith('incoming:')) return;
      const targetKey = ev.viewKey.slice('incoming:'.length);
      const handle = this.active.get(pluginId);
      if (!handle) return;
      if (targetKey.startsWith('file:')) {
        for (const cbId of fileViewMsgCallbacks.values()) {
          handle.sandbox.sendEvent('__callback', {
            id: cbId,
            args: [targetKey, ev.event, ev.payload],
          });
        }
      } else {
        const cbId = viewMsgCallbacks.get(targetKey);
        if (cbId) {
          handle.sandbox.sendEvent('__callback', {
            id: cbId,
            args: [ev.event, ev.payload],
          });
        }
      }
    });
    cleanupFns.push(unsubIncoming);

    const callPluginCb = (sandboxRef: () => SandboxHandle | undefined, cbId: string, args: unknown[] = []) => {
      sandboxRef()?.sendEvent('__callback', { id: cbId, args });
    };

    let sandboxHandle: SandboxHandle | null = null;
    const getSandbox = () => sandboxHandle ?? undefined;

    const handleRpc = async (method: string, args: unknown[]): Promise<unknown> => {
      switch (method) {
        // ---- Vault API ----
        case 'vault.listFiles': return vaultApi.listFiles();
        case 'vault.listAllFiles': return vaultApi.listAllFiles();
        case 'vault.readFile': return vaultApi.readFile(String(args[0] ?? ''));
        case 'vault.readBinary': {
          const bytes = await vaultApi.readBinary(String(args[0] ?? ''));
          return bytesToBase64(bytes);
        }
        case 'vault.exists': return vaultApi.exists(String(args[0] ?? ''));
        case 'vault.stat': return vaultApi.stat(String(args[0] ?? ''));
        case 'vault.list': return vaultApi.list(String(args[0] ?? ''));
        case 'vault.writeFile': return vaultApi.writeFile(String(args[0] ?? ''), String(args[1] ?? ''));
        case 'vault.writeBinary':
          return vaultApi.writeBinary(String(args[0] ?? ''), base64ToBytes(String(args[1] ?? '')));
        case 'vault.mkdir': return vaultApi.mkdir(String(args[0] ?? ''));
        case 'vault.remove': return vaultApi.remove(String(args[0] ?? ''));
        case 'vault.rename': return vaultApi.rename(String(args[0] ?? ''), String(args[1] ?? ''));

        // ---- Workspace API ----
        case 'workspace.registerFileView': {
          assertPluginPermission(pluginId, granted, 'ui:view');
          const def = args[0] as {
            extensions: string[];
            label: string;
            view: PluginViewDescriptor;
            onMessageCbId?: string | null;
          };
          const normalizedExts = normalizeFileExtensions(def.extensions || []);
          const existingOwners: Array<{ pluginId: string; pluginName: string; extensions: string[] }> = [];
          for (const [ownerId, regs] of this.fileViews.entries()) {
            for (const r of regs) {
              existingOwners.push({ pluginId: ownerId, pluginName: r.pluginName, extensions: r.extensions });
            }
          }
          const conflict = findExtensionConflict(normalizedExts, existingOwners, pluginId);
          if (conflict) {
            throw new Error(
              `Đuôi tệp "${conflict.extension}" đã được đăng ký bởi plugin "${conflict.pluginName}". Chỉ một plugin được xử lý mỗi định dạng tệp.`
            );
          }
          const viewId = `fv_${++this.seq}`;
          const reg: PluginFileViewRegistration = {
            pluginId,
            pluginName: manifest.name,
            extensions: normalizedExts,
            label: String(def.label || manifest.name),
            viewId,
            view: def.view || { html: '' },
          };
          if (def.onMessageCbId) fileViewMsgCallbacks.set(viewId, def.onMessageCbId);
          const list = this.fileViews.get(pluginId) ?? [];
          list.push(reg);
          this.fileViews.set(pluginId, list);
          this.host.onRegistryChanged();
          return viewId;
        }
        case 'workspace.disposeFileView': {
          const viewId = String(args[0] ?? '');
          fileViewMsgCallbacks.delete(viewId);
          const cur = this.fileViews.get(pluginId);
          if (cur) {
            this.fileViews.set(pluginId, cur.filter((r) => r.viewId !== viewId));
            this.host.onRegistryChanged();
          }
          return true;
        }
        case 'workspace.registerView': {
          assertPluginPermission(pluginId, granted, 'ui:view');
          const def = args[0] as {
            id: string;
            title: string;
            icon?: string;
            view: PluginViewDescriptor;
            onMessageCbId?: string | null;
          };
          const viewKey = `vs-view://${pluginId}/${def.id}`;
          const reg: PluginViewRegistration = {
            pluginId,
            pluginName: manifest.name,
            viewId: def.id,
            title: String(def.title || manifest.name),
            icon: def.icon,
            view: def.view || { html: '' },
          };
          if (def.onMessageCbId) viewMsgCallbacks.set(viewKey, def.onMessageCbId);
          const list = (this.views.get(pluginId) ?? []).filter((v) => v.viewId !== def.id);
          list.push(reg);
          this.views.set(pluginId, list);
          this.host.onRegistryChanged();
          return def.id;
        }
        case 'workspace.disposeView': {
          const viewId = String(args[0] ?? '');
          viewMsgCallbacks.delete(`vs-view://${pluginId}/${viewId}`);
          this.host.closePluginView(pluginId, viewId);
          const cur = this.views.get(pluginId);
          if (cur) {
            this.views.set(pluginId, cur.filter((v) => v.viewId !== viewId));
            this.host.onRegistryChanged();
          }
          return true;
        }
        case 'workspace.postViewMessage': {
          eventBus.emit('plugin:view-message', {
            pluginId,
            viewKey: String(args[0] ?? ''),
            event: String(args[1] ?? ''),
            payload: args[2],
          });
          return true;
        }
        case 'workspace.setViewHtml': {
          eventBus.emit('plugin:view-html', {
            pluginId,
            viewKey: String(args[0] ?? ''),
            html: String(args[1] ?? ''),
          });
          return true;
        }
        case 'workspace.openView': {
          assertPluginPermission(pluginId, granted, 'ui:view');
          const viewId = String(args[0] ?? '');
          const targetId = String(args[1] || pluginId);
          const reg = this.getPluginView(targetId, viewId);
          if (!reg) throw new Error(`View "${targetId}:${viewId}" is not registered.`);
          this.host.openPluginView(reg);
          return true;
        }
        case 'workspace.closeView':
          this.host.closePluginView(String(args[1] || pluginId), String(args[0] ?? ''));
          return true;
        case 'workspace.setViewTitle':
          this.host.setPluginViewTitle(
            String(args[2] || pluginId),
            String(args[0] ?? ''),
            String(args[1] ?? '')
          );
          return true;
        case 'workspace.openFile':
          assertPluginPermission(pluginId, granted, 'vault:read');
          await this.host.openFile(String(args[0] ?? ''));
          return true;
        case 'workspace.getActiveFile':
          return this.host.getActiveFilePath();

        // ---- Commands ----
        case 'commands.register': {
          const def = args[0] as { id: string; title: string; shortcut?: string; cbId: string };
          const fullId = `${pluginId}:${def.id}`;
          this.commands.set(fullId, {
            id: fullId,
            title: String(def.title),
            category: manifest.name,
            shortcut: def.shortcut,
            source: pluginId,
            run: () => callPluginCb(getSandbox, def.cbId),
          });
          this.host.onRegistryChanged();
          return fullId;
        }
        case 'commands.dispose':
          this.commands.delete(String(args[0] ?? ''));
          this.host.onRegistryChanged();
          return true;

        // ---- Ribbon ----
        case 'ribbon.addAction': {
          assertPluginPermission(pluginId, granted, 'ui:view');
          const def = args[0] as { id: string; label: string; iconText?: string; icon?: string; cbId: string };
          const fullId = `${pluginId}:${def.id}`;
          const list = (this.ribbonActions.get(pluginId) ?? []).filter((a) => a.id !== fullId);
          list.push({
            id: fullId,
            pluginId,
            label: def.label,
            iconText: def.iconText,
            icon: def.icon,
            onClick: () => callPluginCb(getSandbox, def.cbId),
          });
          this.ribbonActions.set(pluginId, list);
          this.host.onRegistryChanged();
          return fullId;
        }
        case 'ribbon.dispose': {
          const fullId = String(args[0] ?? '');
          const cur = this.ribbonActions.get(pluginId);
          if (cur) {
            this.ribbonActions.set(pluginId, cur.filter((a) => a.id !== fullId));
            this.host.onRegistryChanged();
          }
          return true;
        }

        // ---- ActionBar ----
        case 'actionBar.register': {
          assertPluginPermission(pluginId, granted, 'ui:view');
          const def = args[0] as {
            id: string;
            label: string;
            title?: string;
            align?: PluginBarAlignment;
            priority?: number;
            active?: boolean;
            disabled?: boolean;
            iconText?: string;
            extensions?: string[];
            cbId: string;
          };
          const fullId = `${pluginId}:${def.id}`;
          const list = (this.actionBarItems.get(pluginId) ?? []).filter((i) => i.id !== fullId);
          list.push({
            id: fullId,
            pluginId,
            label: def.label,
            title: def.title,
            align: def.align ?? 'right',
            priority: def.priority ?? 100,
            active: def.active ?? false,
            disabled: def.disabled ?? false,
            iconText: def.iconText,
            extensions: def.extensions,
            onClick: () => callPluginCb(getSandbox, def.cbId),
          });
          this.actionBarItems.set(pluginId, list);
          this.host.onRegistryChanged();
          return fullId;
        }
        case 'actionBar.update': {
          const fullId = String(args[0] ?? '');
          const patch = args[1] as Partial<PluginActionBarItem>;
          const target = this.actionBarItems.get(pluginId)?.find((e) => e.id === fullId);
          if (target && patch && typeof patch === 'object') {
            Object.assign(target, {
              ...(patch.label !== undefined ? { label: String(patch.label) } : {}),
              ...(patch.title !== undefined ? { title: String(patch.title) } : {}),
              ...(patch.align !== undefined ? { align: patch.align } : {}),
              ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
              ...(patch.active !== undefined ? { active: Boolean(patch.active) } : {}),
              ...(patch.disabled !== undefined ? { disabled: Boolean(patch.disabled) } : {}),
              ...(patch.iconText !== undefined ? { iconText: String(patch.iconText) } : {}),
              ...(patch.extensions !== undefined ? { extensions: patch.extensions } : {}),
            });
            this.host.onRegistryChanged();
          }
          return true;
        }
        case 'actionBar.dispose': {
          const fullId = String(args[0] ?? '');
          const cur = this.actionBarItems.get(pluginId);
          if (cur) {
            this.actionBarItems.set(pluginId, cur.filter((e) => e.id !== fullId));
            this.host.onRegistryChanged();
          }
          return true;
        }

        // ---- StatusBar ----
        case 'statusBar.register': {
          assertPluginPermission(pluginId, granted, 'ui:view');
          const def = args[0] as {
            id: string;
            label: string;
            title?: string;
            align?: PluginBarAlignment;
            priority?: number;
            active?: boolean;
            iconText?: string;
            cbId?: string | null;
          };
          const fullId = `${pluginId}:${def.id}`;
          const list = (this.statusBarItems.get(pluginId) ?? []).filter((i) => i.id !== fullId);
          list.push({
            id: fullId,
            pluginId,
            label: def.label,
            title: def.title,
            align: def.align ?? 'right',
            priority: def.priority ?? 100,
            active: def.active ?? false,
            iconText: def.iconText,
            onClick: def.cbId ? () => callPluginCb(getSandbox, def.cbId!) : undefined,
          });
          this.statusBarItems.set(pluginId, list);
          this.host.onRegistryChanged();
          return fullId;
        }
        case 'statusBar.update': {
          const fullId = String(args[0] ?? '');
          const patch = args[1] as Partial<PluginStatusBarItem>;
          const target = this.statusBarItems.get(pluginId)?.find((e) => e.id === fullId);
          if (target && patch && typeof patch === 'object') {
            Object.assign(target, {
              ...(patch.label !== undefined ? { label: String(patch.label) } : {}),
              ...(patch.title !== undefined ? { title: String(patch.title) } : {}),
              ...(patch.align !== undefined ? { align: patch.align } : {}),
              ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
              ...(patch.active !== undefined ? { active: Boolean(patch.active) } : {}),
              ...(patch.iconText !== undefined ? { iconText: String(patch.iconText) } : {}),
            });
            this.host.onRegistryChanged();
          }
          return true;
        }
        case 'statusBar.dispose': {
          const fullId = String(args[0] ?? '');
          const cur = this.statusBarItems.get(pluginId);
          if (cur) {
            this.statusBarItems.set(pluginId, cur.filter((e) => e.id !== fullId));
            this.host.onRegistryChanged();
          }
          return true;
        }

        // ---- Settings ----
        case 'settings.registerTab': {
          assertPluginPermission(pluginId, granted, 'settings:storage');
          const def = args[0] as Omit<PluginSettingsTabRegistration, 'pluginId'>;
          this.settingsTabs.set(pluginId, { pluginId, ...def });
          this.host.onRegistryChanged();
          return true;
        }
        case 'settings.getData':
          assertPluginPermission(pluginId, granted, 'settings:storage');
          return this.host.getPluginData(pluginId);
        case 'settings.saveData':
          assertPluginPermission(pluginId, granted, 'settings:storage');
          await this.host.persistPluginData(
            pluginId,
            args[0] && typeof args[0] === 'object' ? (args[0] as Record<string, unknown>) : {}
          );
          return true;

        // ---- Dialogs ----
        case 'dialog.alert':
          assertPluginPermission(pluginId, granted, 'ui:view');
          return this.host.showAlertDialog(args[0] as { title: string; message: string; confirmLabel?: string });
        case 'dialog.confirm':
          assertPluginPermission(pluginId, granted, 'ui:view');
          return this.host.showConfirmDialog(
            args[0] as { title: string; message: string; confirmLabel?: string; cancelLabel?: string; danger?: boolean }
          );
        case 'dialog.prompt':
          assertPluginPermission(pluginId, granted, 'ui:view');
          return this.host.showPromptDialog(
            args[0] as { title: string; message?: string; placeholder?: string; defaultValue?: string; confirmLabel?: string; cancelLabel?: string }
          );

        // ---- Notify ----
        case 'notify.send': {
          assertPluginPermission(pluginId, granted, 'ui:notify');
          const level = args[0] as ToastLevel;
          const opts = (args[3] || {}) as {
            durationMs?: number;
            recordInCenter?: boolean;
            os?: boolean;
          };
          this.host.notifyToast({
            source: manifest.name,
            level: level || 'info',
            title: String(args[1] ?? ''),
            message: args[2] !== undefined ? String(args[2]) : undefined,
            durationMs: opts.durationMs,
            recordInCenter: opts.recordInCenter,
            enableOsNotification: opts.os,
          });
          return true;
        }

        // ---- UI Overlay & Menu ----
        case 'ui.mountOverlay': {
          assertPluginPermission(pluginId, granted, 'ui:view');
          const def = args[0] as { view: PluginViewDescriptor; cbId?: string | null };
          const id = `ov_${++this.seq}`;
          const ovHandle = mountPluginOverlay({
            pluginId,
            viewKey: id,
            descriptor: def.view || { html: '' },
            themeTokens: this.host.getThemeState().tokens,
            onMessage: def.cbId
              ? (event, payload) => callPluginCb(getSandbox, def.cbId!, [event, payload])
              : undefined,
            onNotify: (level, title, message) => {
              if (!granted.has('ui:notify')) return;
              this.host.notifyToast({
                source: manifest.name,
                level: (level as ToastLevel) || 'info',
                title,
                message,
              });
            },
            onOpenFile: (path) => {
              if (granted.has('vault:read')) void this.host.openFile(path);
            },
          });
          overlays.set(id, ovHandle);
          return id;
        }
        case 'ui.postOverlayMessage': {
          overlays.get(String(args[0] ?? ''))?.postMessage(String(args[1] ?? ''), args[2]);
          return true;
        }
        case 'ui.closeOverlay': {
          const id = String(args[0] ?? '');
          overlays.get(id)?.close();
          overlays.delete(id);
          return true;
        }
        case 'ui.showMenu': {
          assertPluginPermission(pluginId, granted, 'ui:view');
          const rawItems = (args[2] || []) as Array<
            | { type: 'separator'; id?: string }
            | {
                type: 'item';
                id?: string;
                label: string;
                shortcut?: string;
                danger?: boolean;
                disabled?: boolean;
                cbId: string;
              }
          >;
          const mapped: PluginMenuItem[] = rawItems.map((item) => {
            if (item.type === 'separator') return { type: 'separator', id: item.id };
            return {
              type: 'item',
              id: item.id,
              label: item.label,
              shortcut: item.shortcut,
              danger: item.danger,
              disabled: item.disabled,
              onSelect: () => callPluginCb(getSandbox, item.cbId),
            };
          });
          this.host.showMenu(Number(args[0] ?? 0), Number(args[1] ?? 0), mapped);
          return true;
        }
        case 'ui.closeMenu':
          this.host.closeMenu();
          return true;

        // ---- Clipboard ----
        case 'clipboard.writeText':
          try {
            if (!navigator.clipboard?.writeText) return false;
            await navigator.clipboard.writeText(String(args[0] ?? ''));
            return true;
          } catch {
            return false;
          }
        case 'clipboard.readText':
          try {
            if (!navigator.clipboard?.readText) return '';
            return await navigator.clipboard.readText();
          } catch {
            return '';
          }

        // ---- Global Theme API (theme:global) ----
        case 'theme.get':
          assertPluginPermission(pluginId, granted, 'theme:global');
          return this.host.getThemeState();
        case 'theme.list':
          assertPluginPermission(pluginId, granted, 'theme:global');
          return this.host.listThemes();
        case 'theme.setMode':
          assertPluginPermission(pluginId, granted, 'theme:global');
          this.host.setThemeMode(args[0] === 'light' ? 'light' : 'dark');
          return true;
        case 'theme.setActive':
          assertPluginPermission(pluginId, granted, 'theme:global');
          this.host.setActiveTheme(String(args[0] ?? 'default'));
          return true;
        case 'theme.setTokens':
          assertPluginPermission(pluginId, granted, 'theme:global');
          this.host.setPluginThemeTokens(
            pluginId,
            args[0] && typeof args[0] === 'object' ? (args[0] as Record<string, unknown>) : {}
          );
          return true;
        case 'theme.setWallpaper': {
          assertPluginPermission(pluginId, granted, 'theme:global');
          const raw = args[0];
          const opts = args[1] as { blurPx?: number; dimOpacity?: number } | undefined;
          if (!raw) {
            this.host.setPluginWallpaper(pluginId, null);
            return true;
          }
          const str = String(raw).trim();
          if (isSafeWallpaperUrl(str)) {
            this.host.setPluginWallpaper(pluginId, str, opts);
            return true;
          }
          // Resolve Vault-relative image path cleanly
          assertPluginPermission(pluginId, granted, 'vault:read');
          const adapter = this.host.getAdapter();
          if (!adapter) throw new Error('No active Vault.');
          const blobUrl = await adapter.readBinaryUrl(str);
          this.host.setPluginWallpaper(pluginId, blobUrl, opts);
          cleanupFns.push(() => URL.revokeObjectURL(blobUrl));
          return true;
        }
        case 'theme.reset':
          assertPluginPermission(pluginId, granted, 'theme:global');
          this.host.clearPluginThemeOverrides(pluginId);
          return true;

        // ---- Network ----
        case 'net.fetch': {
          assertPluginPermission(pluginId, granted, 'net:fetch');
          const url = String(args[0] ?? '');
          const init = (args[1] || {}) as {
            method?: string;
            headers?: Record<string, string>;
            bodyBase64?: string | null;
            timeoutMs?: number;
          };
          const body = init.bodyBase64 ? base64ToBytes(init.bodyBase64) : undefined;
          const res = await hostFetch(url, {
            method: init.method || 'GET',
            headers: init.headers,
            body,
            timeoutMs: init.timeoutMs,
          });
          const resBytes = new Uint8Array(await res.arrayBuffer());
          return {
            status: res.status,
            statusText: res.statusText,
            headers: Array.from(res.headers.entries()),
            bodyBase64: bytesToBase64(resBytes),
          };
        }

        // ---- Events & Bus ----
        case 'events.subscribe': {
          const evName = String(args[0] ?? '') as keyof import('../../types').VaultShellEventMap;
          if (!subscribedHostEvents.has(evName)) {
            subscribedHostEvents.add(evName);
            const unsub = eventBus.on(evName, (payload) => {
              getSandbox()?.sendEvent(`host:${evName}`, payload);
            });
            cleanupFns.push(unsub);
          }
          return true;
        }
        case 'bus.subscribe': {
          const evName = String(args[0] ?? '');
          if (!subscribedBusEvents.has(evName)) {
            subscribedBusEvents.add(evName);
            const unsub = pluginBus.on(evName, (payload) => {
              getSandbox()?.sendEvent(`bus:${evName}`, payload);
            });
            cleanupFns.push(unsub);
          }
          return true;
        }
        case 'bus.emit':
          pluginBus.emit(String(args[0] ?? ''), args[1]);
          return true;

        // ---- Cross-plugin API ----
        case 'plugins.expose': {
          const methods = (args[0] || {}) as Record<string, string>;
          if (sandboxHandle) {
            exposedPluginApis.set(pluginId, { sandbox: sandboxHandle, methods });
            pluginBus.emit('plugin-api:ready', { pluginId });
          }
          return true;
        }
        case 'plugins.list':
          return Array.from(exposedPluginApis.keys());
        case 'plugins.call': {
          const targetId = String(args[0] ?? '');
          const fnName = String(args[1] ?? '');
          const target = exposedPluginApis.get(targetId);
          if (!target || !target.methods[fnName]) {
            throw new Error(`Plugin API "${targetId}.${fnName}" is not available.`);
          }
          target.sandbox.sendEvent('__callback', {
            id: target.methods[fnName],
            args: args.slice(2),
          });
          return true;
        }

        default:
          throw new Error(`Unknown plugin RPC method: ${method}`);
      }
    };

    try {
      sandboxHandle = await launchPluginSandbox({
        pluginId,
        manifest,
        hostWindow: isSettingsWindow() ? 'settings' : 'main',
        pluginDir: `${VAULT_SHELL_DIR}/plugins/${pluginId}`,
        configDir: VAULT_SHELL_DIR,
        mainJs,
        onRpc: handleRpc,
      });

      this.active.set(pluginId, { pluginId, sandbox: sandboxHandle, cleanupFns, overlays });
      eventBus.emit('plugin:enabled', { pluginId });
      this.host.onRegistryChanged();
    } catch (err) {
      console.error(`[PluginRuntime] Failed activating sandboxed plugin "${pluginId}":`, err);
      for (const ov of overlays.values()) ov.close();
      this.cleanupPluginResources(pluginId, cleanupFns);
      throw err;
    }
  }

  updatePluginStyles(
    pluginId: string,
    baseStylesCss: string,
    themeConfig: PluginThemeConfig
  ): void {
    const isolated = buildIsolatedPluginStylesheet(pluginId, baseStylesCss, themeConfig);
    pluginStyleRegistry.set(pluginId, isolated);
  }

  async deactivatePlugin(pluginId: string): Promise<void> {
    const handle = this.active.get(pluginId);
    if (!handle) {
      pluginStyleRegistry.clear(pluginId);
      this.host.clearPluginThemeOverrides(pluginId);
      return;
    }
    this.active.delete(pluginId);

    for (const ov of handle.overlays.values()) ov.close();
    handle.overlays.clear();

    try {
      await handle.sandbox.deactivate();
    } catch {
      handle.sandbox.dispose();
    }

    this.cleanupPluginResources(pluginId, handle.cleanupFns);
    eventBus.emit('plugin:disabled', { pluginId });
    this.host.onRegistryChanged();
  }

  async deactivateAll(): Promise<void> {
    for (const id of Array.from(this.active.keys())) {
      await this.deactivatePlugin(id);
    }
  }

  getPluginCommands(): CommandItem[] {
    return Array.from(this.commands.values());
  }

  getFileViewsForFilename(fileName: string): PluginFileViewRegistration[] {
    const lower = fileName.toLowerCase();
    const matched: PluginFileViewRegistration[] = [];
    for (const list of this.fileViews.values()) {
      for (const reg of list) {
        const hit = reg.extensions.some((ext) => {
          const clean = ext.toLowerCase().trim();
          return clean === '*' || lower.endsWith(clean.startsWith('.') ? clean : `.${clean}`);
        });
        if (hit) matched.push(reg);
      }
    }
    return matched;
  }

  getRibbonActions(): PluginRibbonAction[] {
    const out: PluginRibbonAction[] = [];
    for (const list of this.ribbonActions.values()) out.push(...list);
    return out;
  }

  getPluginView(pluginId: string, viewId: string): PluginViewRegistration | undefined {
    return this.views.get(pluginId)?.find((v) => v.viewId === viewId);
  }

  getPluginViews(): PluginViewRegistration[] {
    const out: PluginViewRegistration[] = [];
    for (const list of this.views.values()) out.push(...list);
    return out;
  }

  getActionBarItems(fileName?: string): PluginActionBarItem[] {
    const lower = fileName?.toLowerCase();
    const out: PluginActionBarItem[] = [];
    for (const list of this.actionBarItems.values()) {
      for (const item of list) {
        if (item.extensions && item.extensions.length > 0 && lower) {
          const hit = item.extensions.some((ext) => {
            const clean = ext.toLowerCase().trim();
            return clean === '*' || lower.endsWith(clean.startsWith('.') ? clean : `.${clean}`);
          });
          if (!hit) continue;
        }
        out.push(item);
      }
    }
    return out.sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100));
  }

  getStatusBarItems(): PluginStatusBarItem[] {
    const out: PluginStatusBarItem[] = [];
    for (const list of this.statusBarItems.values()) out.push(...list);
    return out.sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100));
  }

  getSettingsTab(pluginId: string): PluginSettingsTabRegistration | undefined {
    return this.settingsTabs.get(pluginId);
  }

  private cleanupPluginResources(pluginId: string, cleanupFns: Array<() => void>): void {
    for (const fn of cleanupFns) {
      try {
        fn();
      } catch {
        // Ignore teardown errors
      }
    }
    for (const [cmdId, cmd] of this.commands.entries()) {
      if (cmd.source === pluginId) this.commands.delete(cmdId);
    }
    for (const view of this.views.get(pluginId) ?? []) {
      this.host.closePluginView(pluginId, view.viewId);
    }
    this.views.delete(pluginId);
    if (exposedPluginApis.delete(pluginId)) {
      pluginBus.emit('plugin-api:removed', { pluginId });
    }
    this.fileViews.delete(pluginId);
    this.ribbonActions.delete(pluginId);
    this.actionBarItems.delete(pluginId);
    this.statusBarItems.delete(pluginId);
    this.settingsTabs.delete(pluginId);
    pluginStyleRegistry.clear(pluginId);
    this.host.clearPluginThemeOverrides(pluginId);
  }
}
