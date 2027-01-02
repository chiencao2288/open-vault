import type { TranslationKey } from '../i18n/vi';
import { buildIsolatedPluginStylesheet } from '../sandbox/cssIsolation';
import { findExtensionConflict, normalizeFileExtensions } from '../sandbox/extensionConflicts';
import { hostFetch } from '../sandbox/netFetch';
import { mountPluginOverlay, type PluginOverlayHandle } from '../sandbox/overlayHost';
import { assertPluginPermission } from '../sandbox/permissions';
import { launchPluginSandbox, type SandboxHandle } from '../sandbox/sandboxHost';
import { pluginStyleRegistry } from '../sandbox/styleRegistry';
import { buildPluginVaultApi } from '../sandbox/vaultApi';
import { readComputedThemeTokens } from '../theme/domApplier';
import { isSafeWallpaperUrl } from '../theme/globalOverride';
import type {
  BuiltinPluginContext,
  BuiltinPluginDefinition,
  Disposable,
  OpenTab,
  OpenVaultEventMap,
  PluginBarAlignment,
  PluginManifest,
  PluginMenuItem,
  PluginPermission,
  PluginSettingsTabRegistration,
  PluginThemeConfig,
  PluginViewDescriptor,
  ThemeBaseMode,
  ToastLevel,
  VaultNode,
} from '../types';
import { VAULT_SHELL_DIR } from '../vault/constants';
import { isReservedVaultShellPath, sanitizeRelPath } from '../vault/paths';
import type { VaultFileSystemAdapter } from '../vault/types';
import { commandRegistry } from './commandRegistry';
import { eventBus, pluginBus } from './eventBus';
import { providerBroker } from './providerBroker';
import { keystoreClient } from './secretsClient';
import { slotRegistry } from './slotRegistry';

/**
 * Host store callbacks wired into {@link PluginKernel} to keep the Micro-Kernel
 * free of circular imports on Pinia stores.
 */
export interface KernelHostBridge {
  getAdapter: () => VaultFileSystemAdapter | null;
  getTree: () => VaultNode[];
  listAllFiles: () => Promise<VaultNode[]>;
  refreshTree: () => Promise<void>;
  onEntryRenamed?: (oldPath: string, newPath: string) => void;
  onEntryDeleted?: (deletedPath: string) => void;
  getActiveTab: () => OpenTab | null;
  openFile: (path: string) => Promise<void>;
  updateFileContent: (path: string, content: string) => void;
  saveFile: (path?: string, silent?: boolean) => Promise<void>;
  openVirtualTab: (pluginId: string, viewId: string, titleOverride?: string) => void;
  closeVirtualTab: (pluginId: string, viewId: string) => void;
  setVirtualTabTitle: (pluginId: string, viewId: string, title: string) => void;
  openPluginSettings?: (pluginId: string) => void;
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
  getPluginData: (pluginId: string) => Record<string, unknown>;
  persistPluginData: (pluginId: string, data: Record<string, unknown>) => Promise<void>;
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
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
  onRegistryChanged: () => void;
}

interface ExposedApiRecord {
  sandbox: SandboxHandle;
  methods: Record<string, string>;
}

interface ActiveExternalHandle {
  pluginId: string;
  sandbox: SandboxHandle;
  cleanupFns: Array<() => void>;
  overlays: Map<string, PluginOverlayHandle>;
}

interface ActiveBuiltinHandle {
  pluginId: string;
  cleanupFns: Array<() => void | Promise<void>>;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

const FORBIDDEN_METHOD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function sanitizeCallbackMap(raw: unknown): Record<string, string> {
  const out: Record<string, string> = Object.create(null);
  if (!raw || typeof raw !== 'object') return out;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (FORBIDDEN_METHOD_KEYS.has(key) || typeof value !== 'string' || !value) continue;
    out[key] = value;
  }
  return out;
}

function assertNonReservedPluginPath(rawPath: string): string {
  const clean = sanitizeRelPath(rawPath);
  if (isReservedVaultShellPath(clean)) {
    throw new Error('Access to the reserved ".openvault" directory is forbidden for plugins.');
  }
  return clean;
}

function base64ToBytes(b64: string): Uint8Array {
  if (!b64) return new Uint8Array(0);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Central Open Vault Micro-Kernel orchestrating both:
 * - **Built-in Plugins** (first-party Vue modules registering into the 6 UI slots)
 * - **External Sandboxed Plugins** (isolated opaque-origin iframes over nonce-verified RPC)
 *
 * Guarantees atomic resource teardown across {@link slotRegistry}, {@link providerBroker},
 * {@link commandRegistry}, {@link pluginStyleRegistry}, and global theme overrides whenever
 * any plugin stops.
 */
export class PluginKernel {
  private host: KernelHostBridge | null = null;
  private readonly builtinDefinitions = new Map<string, BuiltinPluginDefinition>();
  private readonly activeBuiltins = new Map<string, ActiveBuiltinHandle>();
  private readonly activeExternals = new Map<string, ActiveExternalHandle>();
  private readonly exposedPluginApis = new Map<string, ExposedApiRecord>();
  private readonly externalSettingsTabs = new Map<string, PluginSettingsTabRegistration>();
  private readonly lifecycleTokens = new Map<string, number>();
  private readonly pluginLocks = new Map<string, Promise<void>>();
  private seq = 0;

  private bumpLifecycleToken(pluginId: string): number {
    const next = (this.lifecycleTokens.get(pluginId) ?? 0) + 1;
    this.lifecycleTokens.set(pluginId, next);
    return next;
  }

  private async withPluginLock<T>(pluginId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.pluginLocks.get(pluginId) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const nextTail = prev.catch(() => {}).then(() => gate);
    this.pluginLocks.set(pluginId, nextTail);

    await prev.catch(() => {});
    try {
      return await fn();
    } finally {
      release();
      if (this.pluginLocks.get(pluginId) === nextTail) {
        this.pluginLocks.delete(pluginId);
      }
    }
  }

  /**
   * Attaches the host Pinia store bridge to the Micro-Kernel.
   *
   * @param  bridge
   *         Host store callback bridge.
   */
  bindHostBridge(bridge: KernelHostBridge): void {
    this.host = bridge;
  }

  private requireHost(): KernelHostBridge {
    if (!this.host) {
      throw new Error('PluginKernel host bridge has not been bound.');
    }
    return this.host;
  }

  // ==========================================================================
  // Built-in Plugin Lifecycle
  // ==========================================================================

  /**
   * Registers a Built-in plugin definition with the Micro-Kernel (typically during boot).
   *
   * @param  def
   *         Static {@link BuiltinPluginDefinition}.
   */
  registerBuiltinDefinition(def: BuiltinPluginDefinition): void {
    this.builtinDefinitions.set(def.id, def);
  }

  /**
   * Lists all registered Built-in plugin definitions in registration order.
   *
   * @returns Array of {@link BuiltinPluginDefinition} items.
   */
  listBuiltinDefinitions(): BuiltinPluginDefinition[] {
    return Array.from(this.builtinDefinitions.values());
  }

  /**
   * Activates a registered Built-in plugin, creating its scoped {@link BuiltinPluginContext}.
   *
   * @param  pluginId
   *         Built-in plugin identifier.
   */
  async activateBuiltin(pluginId: string): Promise<void> {
    const def = this.builtinDefinitions.get(pluginId);
    if (!def) throw new Error(`Unknown built-in plugin: "${pluginId}".`);

    const token = this.bumpLifecycleToken(pluginId);
    return this.withPluginLock(pluginId, async () => {
      if (token !== this.lifecycleTokens.get(pluginId)) return;

      await this.deactivateBuiltinUnlocked(pluginId);
      if (token !== this.lifecycleTokens.get(pluginId)) return;

      const host = this.requireHost();
      const cleanupFns: Array<() => void | Promise<void>> = [];

      if (def.providers?.request && def.providers.request.length > 0) {
        providerBroker.registerConsumerRequests(pluginId, def.providers.request);
      }

      const displayName = () => host.t(def.nameKey);
      const track = (d: Disposable): Disposable => {
        cleanupFns.push(() => d.dispose());
        return d;
      };

      const ctx: BuiltinPluginContext = {
        pluginId,
        registerFileViewer: (slot) =>
          track(
            slotRegistry.registerFileViewer({
              ...slot,
              id: `${pluginId}:${slot.id}`,
              pluginId,
              pluginName: displayName(),
            })
          ),
        registerVirtualTab: (slot) =>
          track(
            slotRegistry.registerVirtualTab({
              ...slot,
              id: `${pluginId}:${slot.viewId}`,
              pluginId,
              pluginName: displayName(),
            })
          ),
        openVirtualTab: (viewId, titleOverride, targetPluginId) => {
          host.openVirtualTab(targetPluginId || pluginId, viewId, titleOverride);
        },
        closeVirtualTab: (viewId, targetPluginId) => {
          host.closeVirtualTab(targetPluginId || pluginId, viewId);
        },
        setVirtualTabTitle: (viewId, title, targetPluginId) => {
          host.setVirtualTabTitle(targetPluginId || pluginId, viewId, title);
        },
        registerSidebarPanel: (slot) =>
          track(
            slotRegistry.registerSidebarPanel({
              ...slot,
              id: `${pluginId}:${slot.id}`,
              pluginId,
            })
          ),
        registerRibbonAction: (slot) =>
          track(
            slotRegistry.registerRibbonAction({
              ...slot,
              id: `${pluginId}:${slot.id}`,
              pluginId,
            })
          ),
        registerActionBarItem: (slot) =>
          track(
            slotRegistry.registerActionBarItem({
              ...slot,
              id: `${pluginId}:${slot.id}`,
              pluginId,
            })
          ),
        registerStatusBarItem: (slot) =>
          track(
            slotRegistry.registerStatusBarItem({
              ...slot,
              id: `${pluginId}:${slot.id}`,
              pluginId,
            })
          ),
        registerCommand: (cmd) =>
          track(
            commandRegistry.register({
              ...cmd,
              id: `${pluginId}:${cmd.id}`,
              category: cmd.category ?? displayName,
              source: pluginId,
            })
          ),
        registerProvider: (providerDef) => {
          const methods = Object.keys(providerDef.methods || {});
          return track(
            providerBroker.registerProvider({
              ownerPluginId: pluginId,
              ownerName: displayName(),
              providerId: providerDef.id,
              label: providerDef.label,
              description: providerDef.description,
              methods,
              invoke: async (methodName, payload) => {
                const fn = providerDef.methods[methodName];
                if (typeof fn !== 'function') {
                  throw new Error(`Provider "${providerDef.label}" does not implement "${methodName}".`);
                }
                return fn(payload);
              },
            })
          );
        },
        callProvider: <T = unknown>(
          requestSlot: string,
          methodName: string,
          payload?: unknown
        ): Promise<T> => providerBroker.callProvider<T>(pluginId, requestSlot, methodName, payload),
        secrets: keystoreClient.createScopedSecretsApi(pluginId),
        onEvent: <K extends keyof OpenVaultEventMap>(
          event: K,
          listener: (payload: OpenVaultEventMap[K]) => void
        ): Disposable => {
          const unsub = eventBus.on(event, listener);
          return track({ dispose: unsub });
        },
        t: (key, params) => host.t(key, params),
        notify: (opts) =>
          host.notifyToast({
            source: displayName(),
            level: opts.level ?? 'info',
            title: opts.title,
            message: opts.message,
          }),
        getData: () => host.getPluginData(pluginId),
        saveData: (data) => host.persistPluginData(pluginId, data),
        workspace: {
          getAdapter: () => host.getAdapter(),
          getTree: () => host.getTree(),
          getActiveTab: () => host.getActiveTab(),
          openFile: (path) => host.openFile(path),
          updateFileContent: (path, content) => host.updateFileContent(path, content),
          saveFile: (path, silent) => host.saveFile(path, silent),
          getThemeMode: () => host.getThemeState().baseMode,
        },
      };

      try {
        const maybeCleanup = await def.activate(ctx);
        if (typeof maybeCleanup === 'function') {
          cleanupFns.push(maybeCleanup);
        }

        // If superseded by a concurrent deactivate/re-activate while awaiting, clean up immediately
        if (token !== this.lifecycleTokens.get(pluginId)) {
          this.closeOwnedVirtualTabs(pluginId);
          await this.runCleanupList(cleanupFns);
          this.cleanupBuiltinRegistries(pluginId);
          return;
        }

        this.activeBuiltins.set(pluginId, { pluginId, cleanupFns });
        host.onRegistryChanged();
        eventBus.emit('plugin:enabled', { pluginId });
      } catch (err) {
        this.closeOwnedVirtualTabs(pluginId);
        await this.runCleanupList(cleanupFns);
        this.cleanupBuiltinRegistries(pluginId);
        throw err;
      }
    });
  }

  private closeOwnedVirtualTabs(pluginId: string): void {
    const tabsToClose = slotRegistry.virtualTabs.value.filter((v) => v.pluginId === pluginId);
    for (const tab of tabsToClose) {
      this.host?.closeVirtualTab(pluginId, tab.viewId);
    }
  }

  private cleanupBuiltinRegistries(pluginId: string): void {
    this.closeOwnedVirtualTabs(pluginId);
    slotRegistry.unregisterByPlugin(pluginId);
    providerBroker.unregisterByPlugin(pluginId);
    commandRegistry.unregisterBySource(pluginId);
  }

  private async deactivateBuiltinUnlocked(pluginId: string): Promise<void> {
    this.closeOwnedVirtualTabs(pluginId);
    const active = this.activeBuiltins.get(pluginId);
    if (active) {
      this.activeBuiltins.delete(pluginId);
      await this.runCleanupList(active.cleanupFns);
    }
    this.cleanupBuiltinRegistries(pluginId);
    this.host?.onRegistryChanged();
    eventBus.emit('plugin:disabled', { pluginId });
  }

  /**
   * Deactivates an active Built-in plugin and atomically releases all its slots,
   * virtual tabs, commands, event subscriptions, and exported providers.
   *
   * @param  pluginId
   *         Built-in plugin identifier.
   */
  async deactivateBuiltin(pluginId: string): Promise<void> {
    this.bumpLifecycleToken(pluginId);
    return this.withPluginLock(pluginId, async () => {
      await this.deactivateBuiltinUnlocked(pluginId);
    });
  }

  // ==========================================================================
  // External Sandboxed Plugin Lifecycle
  // ==========================================================================

  /**
   * Activates an External plugin inside an isolated sandbox iframe and bridges its
   * RPC calls into {@link slotRegistry}, {@link providerBroker}, {@link commandRegistry},
   * and {@link keystoreClient}.
   *
   * @param  manifest
   *         Validated {@link PluginManifest}.
   * @param  grantedPermissions
   *         Capabilities approved by the user.
   * @param  mainJs
   *         Entry JavaScript source text.
   * @param  baseStylesCss
   *         Bundled `styles.css` text (may be empty).
   * @param  themeConfig
   *         Per-plugin scoped style config (`theme.json`).
   */
  async activateExternalPlugin(
    manifest: PluginManifest,
    grantedPermissions: PluginPermission[],
    mainJs: string,
    baseStylesCss: string,
    themeConfig: PluginThemeConfig
  ): Promise<void> {
    const pluginId = manifest.id;
    const token = this.bumpLifecycleToken(pluginId);

    return this.withPluginLock(pluginId, async () => {
      if (token !== this.lifecycleTokens.get(pluginId)) return;

      await this.deactivateExternalUnlocked(pluginId);
      if (token !== this.lifecycleTokens.get(pluginId)) return;

      const host = this.requireHost();
      const ownedPrefix = `${pluginId}:`;
      const isOwnedId = (fullId: string): boolean => fullId.startsWith(ownedPrefix);

      const granted = new Set<PluginPermission>(grantedPermissions);
      const cleanupFns: Array<() => void> = [];
      const overlays = new Map<string, PluginOverlayHandle>();
      const subscribedHostEvents = new Set<string>();
      const subscribedBusEvents = new Set<string>();
      const fileViewMsgCallbacks = new Map<string, string>();
      const viewMsgCallbacks = new Map<string, string>();
      const activeNetControllers = new Map<string, AbortController>();
      let activeWallpaperBlobUrl: string | null = null;

      const abortAllNetRequests = () => {
        for (const controller of activeNetControllers.values()) {
          try {
            controller.abort();
          } catch {
            // Ignore abort errors during teardown
          }
        }
        activeNetControllers.clear();
      };
      cleanupFns.push(abortAllNetRequests);

      const revokeActiveWallpaperBlob = () => {
        if (activeWallpaperBlobUrl) {
          URL.revokeObjectURL(activeWallpaperBlobUrl);
          activeWallpaperBlobUrl = null;
        }
      };
      cleanupFns.push(revokeActiveWallpaperBlob);

      const vaultApi = buildPluginVaultApi(host, pluginId, granted);
      const scopedSecrets = keystoreClient.createScopedSecretsApi(pluginId, () =>
        assertPluginPermission(pluginId, granted, 'secrets:storage')
      );

      if (manifest.providers?.request && manifest.providers.request.length > 0) {
        providerBroker.registerConsumerRequests(pluginId, manifest.providers.request);
      }

      const declaredExportIds = new Set((manifest.providers?.export ?? []).map((p) => p.id));

      // Register isolated plugin CSS in memory only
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
        const active = this.activeExternals.get(pluginId);
        if (!active) return;
        if (targetKey.startsWith('file:')) {
          for (const cbId of fileViewMsgCallbacks.values()) {
            active.sandbox.sendEvent('__callback', {
              id: cbId,
              args: [targetKey, ev.event, ev.payload],
            });
          }
        } else {
          const cbId = viewMsgCallbacks.get(targetKey);
          if (cbId) {
            active.sandbox.sendEvent('__callback', {
              id: cbId,
              args: [ev.event, ev.payload],
            });
          }
        }
      });
      cleanupFns.push(unsubIncoming);

      const handleRpc = async (
        method: string,
        args: unknown[],
        sandbox: SandboxHandle
      ): Promise<unknown> => {
        if (token !== this.lifecycleTokens.get(pluginId)) {
          throw new Error(`Plugin "${pluginId}" is no longer active.`);
        }
        switch (method) {
        // ---- Vault API ----
        case 'vault.listFiles':
          return vaultApi.listFiles();
        case 'vault.listAllFiles':
          return vaultApi.listAllFiles();
        case 'vault.readFile':
          return vaultApi.readFile(String(args[0] ?? ''));
        case 'vault.readBinary':
          return bytesToBase64(await vaultApi.readBinary(String(args[0] ?? '')));
        case 'vault.exists':
          return vaultApi.exists(String(args[0] ?? ''));
        case 'vault.stat':
          return vaultApi.stat(String(args[0] ?? ''));
        case 'vault.list':
          return vaultApi.list(String(args[0] ?? ''));
        case 'vault.writeFile':
          return vaultApi.writeFile(String(args[0] ?? ''), String(args[1] ?? ''));
        case 'vault.writeBinary':
          return vaultApi.writeBinary(String(args[0] ?? ''), base64ToBytes(String(args[1] ?? '')));
        case 'vault.mkdir':
          return vaultApi.mkdir(String(args[0] ?? ''));
        case 'vault.remove':
          return vaultApi.remove(String(args[0] ?? ''));
        case 'vault.rename':
          return vaultApi.rename(String(args[0] ?? ''), String(args[1] ?? ''));

        // ---- Host-Authenticated Keystore (`ctx.secrets`) ----
        case 'secrets.get':
          return scopedSecrets.get(String(args[0] ?? ''));
        case 'secrets.set':
          await scopedSecrets.set(String(args[0] ?? ''), String(args[1] ?? ''));
          return true;
        case 'secrets.delete':
          return scopedSecrets.delete(String(args[0] ?? ''));
        case 'secrets.list':
          return scopedSecrets.list();

        // ---- Shared Capability Providers (`ctx.providers`) ----
        case 'providers.register': {
          const def = args[0] as {
            id: string;
            label?: string;
            description?: string;
            cbMap?: Record<string, string>;
          };
          const providerId = String(def?.id || '').trim();
          if (!declaredExportIds.has(providerId)) {
            throw new Error(
              `Plugin "${pluginId}" tried to export undeclared provider "${providerId}". Add it to manifest.providers.export.`
            );
          }
          const cbMap = sanitizeCallbackMap(def.cbMap);
          const decl = manifest.providers?.export?.find((e) => e.id === providerId);
          const methods = Object.keys(cbMap);
          providerBroker.registerProvider({
            ownerPluginId: pluginId,
            ownerName: manifest.name,
            providerId,
            label: String(def.label || decl?.label || manifest.name),
            description: def.description || decl?.description,
            methods,
            invoke: async (methodName, payload) => {
              if (
                FORBIDDEN_METHOD_KEYS.has(methodName) ||
                !Object.prototype.hasOwnProperty.call(cbMap, methodName)
              ) {
                throw new Error(`Provider "${providerId}" does not implement "${methodName}".`);
              }
              const cbId = cbMap[methodName];
              return sandbox.invokeCallback(cbId, [payload]);
            },
          });
          host.onRegistryChanged();
          return `${pluginId}:${providerId}`;
        }
        case 'providers.unregister': {
          const providerKey = String(args[0] ?? '');
          if (!isOwnedId(providerKey)) return false;
          providerBroker.unregisterProviderKey(providerKey);
          host.onRegistryChanged();
          return true;
        }
        case 'providers.call':
          return providerBroker.callProvider(
            pluginId,
            String(args[0] ?? ''),
            String(args[1] ?? ''),
            args[2]
          );
        case 'providers.list':
          return providerBroker.listExportedProviders(
            args[0] !== undefined ? String(args[0]) : undefined
          );

        // ---- Sidebar Panels (Slot 3) ----
        case 'sidebar.registerPanel': {
          assertPluginPermission(pluginId, granted, 'ui:view');
          const def = args[0] as {
            id: string;
            side: 'left' | 'right';
            title: string;
            icon?: string;
            iconText?: string;
            order?: number;
            view: PluginViewDescriptor;
            onMessageCbId?: string | null;
          };
          const localId = String(def.id || `panel_${++this.seq}`);
          const fullId = `${pluginId}:${localId}`;
          const viewKey = `sidebar:${pluginId}:${localId}`;
          if (def.onMessageCbId) viewMsgCallbacks.set(viewKey, def.onMessageCbId);
          slotRegistry.registerSidebarPanel({
            id: fullId,
            pluginId,
            side: def.side === 'left' ? 'left' : 'right',
            title: String(def.title || manifest.name),
            iconName: def.icon,
            iconText: def.iconText,
            order: typeof def.order === 'number' ? def.order : 100,
            sandboxView: def.view || { html: '' },
          });
          host.onRegistryChanged();
          return fullId;
        }
        case 'sidebar.disposePanel': {
          const fullId = String(args[0] ?? '');
          if (!isOwnedId(fullId)) return false;
          const localId = fullId.slice(ownedPrefix.length);
          viewMsgCallbacks.delete(`sidebar:${pluginId}:${localId}`);
          slotRegistry.sidebarPanels.value = slotRegistry.sidebarPanels.value.filter(
            (p) => p.id !== fullId
          );
          host.onRegistryChanged();
          return true;
        }

        // ---- File Viewers (Slot 1) & Virtual Tabs (Slot 2) ----
        case 'workspace.registerFileView': {
          assertPluginPermission(pluginId, granted, 'ui:view');
          const def = args[0] as {
            extensions: string[];
            label: string;
            view: PluginViewDescriptor;
            onMessageCbId?: string | null;
          };
          const normalizedExts = normalizeFileExtensions(def.extensions || []);
          const existingOwners = slotRegistry.getExternalFileViewers().map((v) => ({
            pluginId: v.pluginId,
            pluginName: v.pluginName,
            extensions: v.extensions,
          }));
          const conflict = findExtensionConflict(normalizedExts, existingOwners, pluginId);
          if (conflict) {
            throw new Error(
              `File extension "${conflict.extension}" is already claimed by external plugin "${conflict.pluginName}".`
            );
          }
          const viewId = `fv_${++this.seq}`;
          const fullId = `${pluginId}:${viewId}`;
          if (def.onMessageCbId) fileViewMsgCallbacks.set(viewId, def.onMessageCbId);
          slotRegistry.registerFileViewer({
            id: fullId,
            pluginId,
            pluginName: manifest.name,
            label: String(def.label || manifest.name),
            extensions: normalizedExts,
            priority: 100,
            viewId,
            sandboxView: def.view || { html: '' },
          });
          host.onRegistryChanged();
          return fullId;
        }
        case 'workspace.disposeFileView': {
          const fullId = String(args[0] ?? '');
          if (!isOwnedId(fullId)) return false;
          fileViewMsgCallbacks.delete(fullId.slice(ownedPrefix.length));
          slotRegistry.fileViewers.value = slotRegistry.fileViewers.value.filter(
            (v) => v.id !== fullId
          );
          host.onRegistryChanged();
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
          const viewId = String(def.id || `view_${++this.seq}`);
          const viewKey = `vs-view://${pluginId}/${viewId}`;
          if (def.onMessageCbId) viewMsgCallbacks.set(viewKey, def.onMessageCbId);
          slotRegistry.registerVirtualTab({
            id: `${pluginId}:${viewId}`,
            pluginId,
            pluginName: manifest.name,
            viewId,
            title: String(def.title || manifest.name),
            icon: def.icon,
            sandboxView: def.view || { html: '' },
          });
          host.onRegistryChanged();
          return viewId;
        }
        case 'workspace.disposeView': {
          const viewId = String(args[0] ?? '');
          viewMsgCallbacks.delete(`vs-view://${pluginId}/${viewId}`);
          host.closeVirtualTab(pluginId, viewId);
          slotRegistry.virtualTabs.value = slotRegistry.virtualTabs.value.filter(
            (v) => !(v.pluginId === pluginId && v.viewId === viewId)
          );
          host.onRegistryChanged();
          return true;
        }
        case 'workspace.postViewMessage':
          eventBus.emit('plugin:view-message', {
            pluginId,
            viewKey: String(args[0] ?? ''),
            event: String(args[1] ?? ''),
            payload: args[2],
          });
          return true;
        case 'workspace.setViewHtml':
          eventBus.emit('plugin:view-html', {
            pluginId,
            viewKey: String(args[0] ?? ''),
            html: String(args[1] ?? ''),
          });
          return true;
        case 'workspace.openView': {
          assertPluginPermission(pluginId, granted, 'ui:view');
          const viewId = String(args[0] ?? '');
          const targetId = String(args[1] || pluginId);
          const reg = slotRegistry.getVirtualTab(targetId, viewId);
          if (!reg) throw new Error(`Virtual view "${targetId}:${viewId}" is not registered.`);
          host.openVirtualTab(targetId, viewId);
          return true;
        }
        case 'workspace.closeView': {
          const targetId = args[1] !== undefined && args[1] !== '' ? String(args[1]) : pluginId;
          if (targetId !== pluginId) {
            throw new Error('Plugins may only close their own virtual views.');
          }
          host.closeVirtualTab(pluginId, String(args[0] ?? ''));
          return true;
        }
        case 'workspace.setViewTitle': {
          const targetId = args[2] !== undefined && args[2] !== '' ? String(args[2]) : pluginId;
          if (targetId !== pluginId) {
            throw new Error('Plugins may only rename their own virtual views.');
          }
          host.setVirtualTabTitle(pluginId, String(args[0] ?? ''), String(args[1] ?? ''));
          return true;
        }
        case 'workspace.openFile': {
          assertPluginPermission(pluginId, granted, 'vault:read');
          const safePath = assertNonReservedPluginPath(String(args[0] ?? ''));
          await host.openFile(safePath);
          return true;
        }
        case 'workspace.getActiveFile': {
          const active = host.getActiveTab();
          return active && active.kind !== 'virtual' ? active.path : null;
        }
        case 'workspace.openSettings':
          if (!granted.has('ui:view') && !granted.has('settings:storage')) {
            assertPluginPermission(pluginId, granted, 'ui:view');
          }
          host.openPluginSettings?.(pluginId);
          return true;

        // ---- Commands ----
        case 'commands.register': {
          const def = args[0] as { id: string; title: string; shortcut?: string; cbId: string };
          const fullId = `${pluginId}:${def.id}`;
          commandRegistry.register({
            id: fullId,
            title: String(def.title),
            category: manifest.name,
            shortcut: def.shortcut,
            source: pluginId,
            run: () => {
              sandbox.sendEvent('__callback', { id: def.cbId, args: [] });
            },
          });
          host.onRegistryChanged();
          return fullId;
        }
        case 'commands.dispose': {
          const fullId = String(args[0] ?? '');
          if (!isOwnedId(fullId)) return false;
          commandRegistry.commands.value = commandRegistry.commands.value.filter(
            (c) => c.id !== fullId
          );
          host.onRegistryChanged();
          return true;
        }

        // ---- Ribbon Actions (Slot 4) ----
        case 'ribbon.addAction': {
          assertPluginPermission(pluginId, granted, 'ui:view');
          const def = args[0] as {
            id: string;
            side?: 'left' | 'right';
            label: string;
            iconText?: string;
            icon?: string;
            order?: number;
            cbId: string;
          };
          const fullId = `${pluginId}:${def.id}`;
          slotRegistry.registerRibbonAction({
            id: fullId,
            pluginId,
            side: def.side === 'right' ? 'right' : 'left',
            label: def.label,
            iconName: def.icon,
            iconText: def.iconText,
            order: typeof def.order === 'number' ? def.order : 100,
            onClick: () => {
              sandbox.sendEvent('__callback', { id: def.cbId, args: [] });
            },
          });
          host.onRegistryChanged();
          return fullId;
        }
        case 'ribbon.dispose': {
          const fullId = String(args[0] ?? '');
          if (!isOwnedId(fullId)) return false;
          slotRegistry.ribbonActions.value = slotRegistry.ribbonActions.value.filter(
            (a) => a.id !== fullId
          );
          host.onRegistryChanged();
          return true;
        }

        // ---- ActionBar (Slot 5) ----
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
          slotRegistry.registerActionBarItem({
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
            onClick: () => {
              sandbox.sendEvent('__callback', { id: def.cbId, args: [] });
            },
          });
          host.onRegistryChanged();
          return fullId;
        }
        case 'actionBar.update': {
          const fullId = String(args[0] ?? '');
          if (!isOwnedId(fullId)) return false;
          const patch = args[1] as Record<string, unknown>;
          if (patch && typeof patch === 'object') {
            slotRegistry.updateActionBarItem(fullId, {
              ...(patch.label !== undefined ? { label: String(patch.label) } : {}),
              ...(patch.title !== undefined ? { title: String(patch.title) } : {}),
              ...(patch.align !== undefined ? { align: patch.align as PluginBarAlignment } : {}),
              ...(patch.priority !== undefined ? { priority: Number(patch.priority) } : {}),
              ...(patch.active !== undefined ? { active: Boolean(patch.active) } : {}),
              ...(patch.disabled !== undefined ? { disabled: Boolean(patch.disabled) } : {}),
              ...(patch.iconText !== undefined ? { iconText: String(patch.iconText) } : {}),
              ...(Array.isArray(patch.extensions)
                ? { extensions: patch.extensions.map(String) }
                : {}),
            });
            host.onRegistryChanged();
          }
          return true;
        }
        case 'actionBar.dispose': {
          const fullId = String(args[0] ?? '');
          if (!isOwnedId(fullId)) return false;
          slotRegistry.actionBarItems.value = slotRegistry.actionBarItems.value.filter(
            (i) => i.id !== fullId
          );
          host.onRegistryChanged();
          return true;
        }

        // ---- StatusBar (Slot 6) ----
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
          slotRegistry.registerStatusBarItem({
            id: fullId,
            pluginId,
            label: def.label,
            title: def.title,
            align: def.align ?? 'right',
            priority: def.priority ?? 100,
            active: def.active ?? false,
            iconText: def.iconText,
            onClick: def.cbId
              ? () => {
                  sandbox.sendEvent('__callback', { id: def.cbId!, args: [] });
                }
              : undefined,
          });
          host.onRegistryChanged();
          return fullId;
        }
        case 'statusBar.update': {
          const fullId = String(args[0] ?? '');
          if (!isOwnedId(fullId)) return false;
          const patch = args[1] as Record<string, unknown>;
          if (patch && typeof patch === 'object') {
            slotRegistry.updateStatusBarItem(fullId, {
              ...(patch.label !== undefined ? { label: String(patch.label) } : {}),
              ...(patch.title !== undefined ? { title: String(patch.title) } : {}),
              ...(patch.align !== undefined ? { align: patch.align as PluginBarAlignment } : {}),
              ...(patch.priority !== undefined ? { priority: Number(patch.priority) } : {}),
              ...(patch.active !== undefined ? { active: Boolean(patch.active) } : {}),
              ...(patch.iconText !== undefined ? { iconText: String(patch.iconText) } : {}),
            });
            host.onRegistryChanged();
          }
          return true;
        }
        case 'statusBar.dispose': {
          const fullId = String(args[0] ?? '');
          if (!isOwnedId(fullId)) return false;
          slotRegistry.statusBarItems.value = slotRegistry.statusBarItems.value.filter(
            (i) => i.id !== fullId
          );
          host.onRegistryChanged();
          return true;
        }

        // ---- Settings ----
        case 'settings.registerTab': {
          assertPluginPermission(pluginId, granted, 'settings:storage');
          const def = args[0] as Omit<PluginSettingsTabRegistration, 'pluginId'> & {
            onMessageCbId?: string | null;
          };
          const viewKey = `settings:${pluginId}`;
          if (def.onMessageCbId) {
            viewMsgCallbacks.set(viewKey, def.onMessageCbId);
          } else {
            viewMsgCallbacks.delete(viewKey);
          }
          this.externalSettingsTabs.set(pluginId, {
            pluginId,
            title: def.title,
            description: def.description,
            fields: def.fields,
            view: def.view,
          });
          host.onRegistryChanged();
          return true;
        }
        case 'settings.disposeTab': {
          viewMsgCallbacks.delete(`settings:${pluginId}`);
          this.externalSettingsTabs.delete(pluginId);
          host.onRegistryChanged();
          return true;
        }
        case 'settings.getData':
          assertPluginPermission(pluginId, granted, 'settings:storage');
          return host.getPluginData(pluginId);
        case 'settings.saveData':
          assertPluginPermission(pluginId, granted, 'settings:storage');
          await host.persistPluginData(
            pluginId,
            args[0] && typeof args[0] === 'object' ? (args[0] as Record<string, unknown>) : {}
          );
          return true;

        // ---- Dialogs ----
        case 'dialog.alert':
          assertPluginPermission(pluginId, granted, 'ui:view');
          return host.showAlertDialog(
            args[0] as { title: string; message: string; confirmLabel?: string }
          );
        case 'dialog.confirm':
          assertPluginPermission(pluginId, granted, 'ui:view');
          return host.showConfirmDialog(
            args[0] as {
              title: string;
              message: string;
              confirmLabel?: string;
              cancelLabel?: string;
              danger?: boolean;
            }
          );
        case 'dialog.prompt':
          assertPluginPermission(pluginId, granted, 'ui:view');
          return host.showPromptDialog(
            args[0] as {
              title: string;
              message?: string;
              placeholder?: string;
              defaultValue?: string;
              confirmLabel?: string;
              cancelLabel?: string;
            }
          );

        // ---- Notifications ----
        case 'notify.send': {
          assertPluginPermission(pluginId, granted, 'ui:notify');
          const level = args[0] as ToastLevel;
          const opts = (args[3] || {}) as {
            durationMs?: number;
            recordInCenter?: boolean;
            os?: boolean;
          };
          host.notifyToast({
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

        // ---- Overlays & Menus ----
        case 'ui.mountOverlay': {
          assertPluginPermission(pluginId, granted, 'ui:view');
          const def = args[0] as { view: PluginViewDescriptor; cbId?: string | null };
          const id = `ov_${++this.seq}`;
          const ovHandle = mountPluginOverlay({
            pluginId,
            viewKey: id,
            descriptor: def.view || { html: '' },
            themeTokens: readComputedThemeTokens(host.getThemeState().baseMode),
            allowNetworkMedia: granted.has('net:fetch'),
            onMessage: def.cbId
              ? (event, payload) =>
                  sandbox.sendEvent('__callback', { id: def.cbId!, args: [event, payload] })
              : undefined,
            onNotify: (level, title, message) => {
              if (!granted.has('ui:notify')) return;
              host.notifyToast({
                source: manifest.name,
                level: (level as ToastLevel) || 'info',
                title,
                message,
              });
            },
            onOpenFile: (path) => {
              if (granted.has('vault:read')) void host.openFile(path);
            },
            onClosed: () => {
              overlays.delete(id);
            },
          });
          overlays.set(id, ovHandle);
          return id;
        }
        case 'ui.postOverlayMessage':
          overlays.get(String(args[0] ?? ''))?.postMessage(String(args[1] ?? ''), args[2]);
          return true;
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
              onSelect: () => {
                sandbox.sendEvent('__callback', { id: item.cbId, args: [] });
              },
            };
          });
          host.showMenu(Number(args[0] ?? 0), Number(args[1] ?? 0), mapped);
          return true;
        }
        case 'ui.closeMenu':
          host.closeMenu();
          return true;

        // ---- Clipboard (gated) ----
        case 'clipboard.writeText':
          if (!granted.has('clipboard:access') && !granted.has('ui:view')) {
            assertPluginPermission(pluginId, granted, 'clipboard:access');
          }
          try {
            if (!navigator.clipboard?.writeText) return false;
            await navigator.clipboard.writeText(String(args[0] ?? ''));
            return true;
          } catch {
            return false;
          }
        case 'clipboard.readText':
          assertPluginPermission(pluginId, granted, 'clipboard:access');
          try {
            if (!navigator.clipboard?.readText) return '';
            return await navigator.clipboard.readText();
          } catch {
            return '';
          }

        // ---- Global Theme (`theme:global`) ----
        case 'theme.get':
          assertPluginPermission(pluginId, granted, 'theme:global');
          return host.getThemeState();
        case 'theme.list':
          assertPluginPermission(pluginId, granted, 'theme:global');
          return host.listThemes();
        case 'theme.setMode':
          assertPluginPermission(pluginId, granted, 'theme:global');
          host.setThemeMode(args[0] === 'light' ? 'light' : 'dark');
          return true;
        case 'theme.setActive':
          assertPluginPermission(pluginId, granted, 'theme:global');
          host.setActiveTheme(String(args[0] ?? 'default'));
          return true;
        case 'theme.setTokens':
          assertPluginPermission(pluginId, granted, 'theme:global');
          host.setPluginThemeTokens(
            pluginId,
            args[0] && typeof args[0] === 'object' ? (args[0] as Record<string, unknown>) : {}
          );
          return true;
        case 'theme.setWallpaper': {
          assertPluginPermission(pluginId, granted, 'theme:global');
          const raw = args[0];
          const opts = args[1] as { blurPx?: number; dimOpacity?: number } | undefined;
          if (!raw) {
            revokeActiveWallpaperBlob();
            host.setPluginWallpaper(pluginId, null);
            return true;
          }
          const str = String(raw).trim();
          if (isSafeWallpaperUrl(str)) {
            revokeActiveWallpaperBlob();
            host.setPluginWallpaper(pluginId, str, opts);
            return true;
          }
          assertPluginPermission(pluginId, granted, 'vault:read');
          const safeWallpaperPath = assertNonReservedPluginPath(str);
          const adapter = host.getAdapter();
          if (!adapter) throw new Error('No active Vault.');
          const blobUrl = await adapter.readBinaryUrl(safeWallpaperPath);
          if (token !== this.lifecycleTokens.get(pluginId)) {
            URL.revokeObjectURL(blobUrl);
            return false;
          }
          revokeActiveWallpaperBlob();
          activeWallpaperBlobUrl = blobUrl;
          host.setPluginWallpaper(pluginId, blobUrl, opts);
          return true;
        }
        case 'theme.reset':
          assertPluginPermission(pluginId, granted, 'theme:global');
          revokeActiveWallpaperBlob();
          host.clearPluginThemeOverrides(pluginId);
          return true;

        // ---- Network (`net:fetch`) ----
        case 'net.fetch': {
          assertPluginPermission(pluginId, granted, 'net:fetch');
          const url = String(args[0] ?? '');
          const init = (args[1] || {}) as {
            method?: string;
            headers?: Record<string, string>;
            bodyBase64?: string | null;
            timeoutMs?: number;
          };
          const reqId = `${pluginId}:fetch_${++this.seq}`;
          const controller = new AbortController();
          activeNetControllers.set(reqId, controller);
          try {
            const body = init.bodyBase64 ? base64ToBytes(init.bodyBase64) : undefined;
            const res = await hostFetch(url, {
              method: init.method || 'GET',
              headers: init.headers,
              body,
              signal: controller.signal,
              timeoutMs: init.timeoutMs,
            });
            const resBytes = new Uint8Array(await res.arrayBuffer());
            return {
              status: res.status,
              statusText: res.statusText,
              headers: Array.from(res.headers.entries()),
              bodyBase64: bytesToBase64(resBytes),
            };
          } finally {
            activeNetControllers.delete(reqId);
          }
        }
        case 'net.stream': {
          assertPluginPermission(pluginId, granted, 'net:fetch');
          const url = String(args[0] ?? '');
          const init = (args[1] || {}) as {
            method?: string;
            headers?: Record<string, string>;
            bodyBase64?: string | null;
            timeoutMs?: number;
            onOpenCbId?: string | null;
            onChunkCbId?: string | null;
            onEndCbId?: string | null;
            onErrorCbId?: string | null;
          };
          const streamId = `${pluginId}:stream_${++this.seq}`;
          const controller = new AbortController();
          activeNetControllers.set(streamId, controller);

          void (async () => {
            try {
              const body = init.bodyBase64 ? base64ToBytes(init.bodyBase64) : undefined;
              const res = await hostFetch(url, {
                method: init.method || 'GET',
                headers: init.headers,
                body,
                signal: controller.signal,
                timeoutMs: init.timeoutMs !== undefined ? init.timeoutMs : 0,
              });

              if (controller.signal.aborted || token !== this.lifecycleTokens.get(pluginId)) {
                return;
              }

              if (init.onOpenCbId) {
                sandbox.sendEvent('__callback', {
                  id: init.onOpenCbId,
                  args: [
                    {
                      status: res.status,
                      statusText: res.statusText,
                      headers: Array.from(res.headers.entries()),
                    },
                  ],
                });
              }

              if (res.body) {
                const reader = res.body.getReader();
                const decoder = new TextDecoder('utf-8');
                try {
                  while (!controller.signal.aborted && token === this.lifecycleTokens.get(pluginId)) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    if (value && value.byteLength > 0 && init.onChunkCbId) {
                      const chunkText = decoder.decode(value, { stream: true });
                      const chunkBytesBase64 = bytesToBase64(value);
                      sandbox.sendEvent('__callback', {
                        id: init.onChunkCbId,
                        args: [chunkText, chunkBytesBase64],
                      });
                    }
                  }
                  const trailing = decoder.decode();
                  if (
                    trailing &&
                    !controller.signal.aborted &&
                    token === this.lifecycleTokens.get(pluginId) &&
                    init.onChunkCbId
                  ) {
                    sandbox.sendEvent('__callback', {
                      id: init.onChunkCbId,
                      args: [trailing, ''],
                    });
                  }
                } finally {
                  reader.releaseLock();
                }
              }

              if (
                !controller.signal.aborted &&
                token === this.lifecycleTokens.get(pluginId) &&
                init.onEndCbId
              ) {
                sandbox.sendEvent('__callback', { id: init.onEndCbId, args: [] });
              }
            } catch (err) {
              if (
                !controller.signal.aborted &&
                token === this.lifecycleTokens.get(pluginId) &&
                init.onErrorCbId
              ) {
                const message = err instanceof Error ? err.message : String(err);
                sandbox.sendEvent('__callback', { id: init.onErrorCbId, args: [message] });
              }
            } finally {
              activeNetControllers.delete(streamId);
            }
          })();

          return streamId;
        }
        case 'net.streamAbort': {
          const streamId = String(args[0] ?? '');
          if (!isOwnedId(streamId)) return false;
          const controller = activeNetControllers.get(streamId);
          if (controller) {
            activeNetControllers.delete(streamId);
            try {
              controller.abort();
            } catch {
              // Ignore abort errors
            }
            return true;
          }
          return false;
        }

        // ---- Kernel Events & Cross-Plugin Bus ----
        case 'events.subscribe': {
          const evName = String(args[0] ?? '') as keyof OpenVaultEventMap;
          if (!subscribedHostEvents.has(evName)) {
            subscribedHostEvents.add(evName);
            const unsub = eventBus.on(evName, (payload) => {
              sandbox.sendEvent(`host:${evName}`, payload);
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
              sandbox.sendEvent(`bus:${evName}`, payload);
            });
            cleanupFns.push(unsub);
          }
          return true;
        }
        case 'bus.emit':
          pluginBus.emit(String(args[0] ?? ''), args[1]);
          return true;

        // ---- Cross-Plugin Exposed API (with real async return values) ----
        case 'plugins.expose': {
          const methods = sanitizeCallbackMap(args[0]);
          this.exposedPluginApis.set(pluginId, { sandbox, methods });
          pluginBus.emit('plugin-api:ready', { pluginId });
          return true;
        }
        case 'plugins.list':
          return Array.from(this.exposedPluginApis.keys());
        case 'plugins.call': {
          const targetId = String(args[0] ?? '');
          const fnName = String(args[1] ?? '');
          const target = this.exposedPluginApis.get(targetId);
          if (
            !target ||
            FORBIDDEN_METHOD_KEYS.has(fnName) ||
            !Object.prototype.hasOwnProperty.call(target.methods, fnName)
          ) {
            throw new Error(`Plugin API "${targetId}.${fnName}" is not available.`);
          }
          return target.sandbox.invokeCallback(target.methods[fnName], args.slice(2));
        }

        default:
          throw new Error(`Unknown plugin RPC method: "${method}"`);
      }
    };

      try {
        const sandbox = await launchPluginSandbox({
          pluginId,
          manifest,
          pluginDir: `${VAULT_SHELL_DIR}/plugins/${pluginId}`,
          mainJs,
          onRpc: handleRpc,
        });

        // If superseded by a concurrent deactivate/re-activate while sandbox was booting, tear down immediately
        if (token !== this.lifecycleTokens.get(pluginId)) {
          for (const ov of overlays.values()) ov.close();
          overlays.clear();
          await this.runCleanupList(cleanupFns);
          sandbox.dispose();
          this.cleanupExternalRegistries(pluginId);
          return;
        }

        this.activeExternals.set(pluginId, {
          pluginId,
          sandbox,
          cleanupFns,
          overlays,
        });
        host.onRegistryChanged();
        eventBus.emit('plugin:enabled', { pluginId });
      } catch (err) {
        await this.runCleanupList(cleanupFns);
        for (const ov of overlays.values()) ov.close();
        overlays.clear();
        this.cleanupExternalRegistries(pluginId);
        throw err;
      }
    });
  }

  private async deactivateExternalUnlocked(pluginId: string): Promise<void> {
    const active = this.activeExternals.get(pluginId);
    if (active) {
      this.activeExternals.delete(pluginId);
      for (const ov of active.overlays.values()) {
        try {
          ov.close();
        } catch {
          // Ignore overlay cleanup errors
        }
      }
      active.overlays.clear();
      await this.runCleanupList(active.cleanupFns);
      try {
        await active.sandbox.deactivate();
      } catch {
        active.sandbox.dispose();
      }
    }
    this.cleanupExternalRegistries(pluginId);
    this.host?.onRegistryChanged();
    eventBus.emit('plugin:disabled', { pluginId });
  }

  /**
   * Deactivates an External plugin, gracefully invoking its `deactivate()` hook and
   * purging every UI slot, Provider, command, overlay, style, and theme override it owned.
   *
   * @param  pluginId
   *         External plugin identifier.
   */
  async deactivateExternalPlugin(pluginId: string): Promise<void> {
    this.bumpLifecycleToken(pluginId);
    return this.withPluginLock(pluginId, async () => {
      await this.deactivateExternalUnlocked(pluginId);
    });
  }

  /**
   * Rebuilds and pushes updated isolated CSS for an active External plugin.
   *
   * @param  pluginId
   *         External plugin identifier.
   * @param  baseStylesCss
   *         Bundled `styles.css` content.
   * @param  themeConfig
   *         Updated {@link PluginThemeConfig}.
   */
  updateExternalPluginStyles(
    pluginId: string,
    baseStylesCss: string,
    themeConfig: PluginThemeConfig
  ): void {
    const isolated = buildIsolatedPluginStylesheet(pluginId, baseStylesCss, themeConfig);
    pluginStyleRegistry.set(pluginId, isolated);
  }

  /**
   * Looks up an External plugin's registered Settings tab descriptor.
   *
   * @param  pluginId
   *         External plugin identifier.
   * @returns Registered {@link PluginSettingsTabRegistration} or `undefined`.
   */
  getExternalSettingsTab(pluginId: string): PluginSettingsTabRegistration | undefined {
    return this.externalSettingsTabs.get(pluginId);
  }

  /**
   * Deactivates all running External plugins and all active Built-in plugins.
   */
  async deactivateAll(): Promise<void> {
    // Immediately invalidate every in-flight activation across all tracked plugins
    for (const id of Array.from(this.lifecycleTokens.keys())) {
      this.bumpLifecycleToken(id);
    }
    const extIds = Array.from(this.activeExternals.keys());
    if (extIds.length > 0) {
      await Promise.allSettled(extIds.map((id) => this.deactivateExternalPlugin(id)));
    }
    const builtinIds = Array.from(this.activeBuiltins.keys());
    for (const id of builtinIds) {
      await this.deactivateBuiltin(id);
    }
    // Wait for any remaining queued plugin locks to drain before final cleanup
    const pendingLocks = Array.from(this.pluginLocks.values());
    if (pendingLocks.length > 0) {
      await Promise.allSettled(pendingLocks);
    }
    this.exposedPluginApis.clear();
    this.externalSettingsTabs.clear();
  }

  private cleanupExternalRegistries(pluginId: string): void {
    const tabsToClose = slotRegistry.virtualTabs.value.filter((v) => v.pluginId === pluginId);
    for (const tab of tabsToClose) {
      this.host?.closeVirtualTab(pluginId, tab.viewId);
    }
    slotRegistry.unregisterByPlugin(pluginId);
    providerBroker.unregisterByPlugin(pluginId);
    commandRegistry.unregisterBySource(pluginId);
    this.exposedPluginApis.delete(pluginId);
    this.externalSettingsTabs.delete(pluginId);
    pluginStyleRegistry.clear(pluginId);
    this.host?.clearPluginThemeOverrides(pluginId);
  }

  private async runCleanupList(fns: Array<() => void | Promise<void>>): Promise<void> {
    for (const fn of fns) {
      try {
        await fn();
      } catch (err) {
        console.warn('[PluginKernel] Cleanup callback threw:', err);
      }
    }
  }
}

/** Shared Open Vault Micro-Kernel singleton. */
export const pluginKernel = new PluginKernel();
