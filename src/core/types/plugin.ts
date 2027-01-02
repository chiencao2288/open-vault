import type { Component } from 'vue';
import type { TranslationKey } from '../i18n/vi';
import type { VaultFileSystemAdapter } from '../vault/types';
import type {
  CommandItem,
  OpenTab,
  OpenVaultEventMap,
  ThemeBaseMode,
  ToastLevel,
  VaultNode,
} from './index';
import type { ManifestProvidersConfig, ProviderHandlerMap } from './providers';
import type {
  ActionBarSlot,
  FileViewerSlot,
  RibbonActionSlot,
  SidebarPanelSlot,
  StatusBarSlot,
  VirtualTabSlot,
} from './slots';

/**
 * All capability permissions enforced by the Open Vault plugin sandbox.
 */
export type PluginPermission =
  | 'vault:read'
  | 'vault:write'
  | 'ui:view'
  | 'ui:notify'
  | 'theme:css'
  | 'theme:global'
  | 'settings:storage'
  | 'net:fetch'
  | 'secrets:storage'
  | 'clipboard:access';

/**
 * Cleanup handle returned by registration methods on plugin contexts.
 */
export interface Disposable {
  /** Releases the registered resource immediately. */
  dispose: () => void;
}

/**
 * Customizable CSS token exposed by a plugin in its manifest.
 */
export interface PluginThemeTokenDef {
  /** Custom property name (must start with `--` and not `--vs-`). */
  variable: string;
  /** Human-readable token label. */
  label: string;
  /** Control type for editing this token. */
  type: 'color' | 'text';
  /** Default CSS value. */
  defaultValue: string;
}

/**
 * Declarative setting field rendered inside `PluginSettingsView.vue`.
 */
export interface PluginSettingFieldDef {
  /** Key stored inside the plugin's `data.json`. */
  key: string;
  /** Human-readable field label. */
  label: string;
  /** Optional helper text shown beneath the label. */
  description?: string;
  /** Input control type. */
  type: 'text' | 'number' | 'boolean' | 'select';
  /** Default value when unset in `data.json`. */
  defaultValue: string | number | boolean;
  /** Select options (required when `type === 'select'`). */
  options?: Array<{ label: string; value: string }>;
}

/**
 * Validated metadata parsed from an External plugin's `manifest.json`.
 */
export interface PluginManifest {
  /** Unique normalized plugin slug identifier. */
  id: string;
  /** Display name of the plugin. */
  name: string;
  /** Semantic version string. */
  version: string;
  /** Author name or organization. */
  author: string;
  /** Concise description of plugin capabilities. */
  description: string;
  /** Relative path to the entry JavaScript file inside the plugin directory. */
  main: string;
  /** Optional relative path to a bundled stylesheet. */
  styles?: string;
  /** Declared required and optional capability permissions. */
  permissions: {
    required: PluginPermission[];
    optional?: PluginPermission[];
    reasons?: Partial<Record<PluginPermission, string>>;
  };
  /** Optional theme custom properties exposed by the plugin. */
  themeTokens?: PluginThemeTokenDef[];
  /** Optional shared Provider exports and consumer requests. */
  providers?: ManifestProvidersConfig;
}

/**
 * Per-plugin scoped CSS variable and custom stylesheet overrides (`theme.json`).
 */
export interface PluginThemeConfig {
  /** Scoped CSS variable overrides. */
  variables: Record<string, string>;
  /** Scoped custom CSS text. */
  customCss: string;
}

/**
 * Sandboxed HTML/CSS/JS payload rendered inside an isolated `<iframe sandbox="allow-scripts">`.
 */
export interface PluginViewDescriptor {
  /** Initial HTML markup injected inside `<div id="app">`. */
  html: string;
  /** Optional stylesheet scoped to the sandboxed view. */
  css?: string;
  /** Optional inline module script executed inside the sandboxed view. */
  script?: string;
}

/**
 * Custom Settings tab metadata registered by an External plugin.
 */
export interface PluginSettingsTabRegistration {
  /** Owning plugin identifier. */
  pluginId: string;
  /** Settings heading. */
  title: string;
  /** Optional descriptive subtitle. */
  description?: string;
  /** Optional declarative settings fields. */
  fields?: PluginSettingFieldDef[];
  /** Optional sandboxed HTML settings view. */
  view?: PluginViewDescriptor;
}

/**
 * Response metadata emitted when a streaming HTTP / SSE request receives its response head.
 */
export interface PluginNetStreamMeta {
  /** HTTP status code. */
  status: number;
  /** HTTP status reason phrase. */
  statusText: string;
  /** Response headers as `[name, value]` pairs. */
  headers: Array<[string, string]>;
}

/**
 * Request configuration accepted by `ctx.net.stream(...)`.
 */
export interface PluginNetStreamInit {
  /** HTTP method (default `'GET'`). */
  method?: string;
  /** Request headers map. */
  headers?: Record<string, string>;
  /** Optional UTF-8 string or binary request body. */
  body?: string | Uint8Array | ArrayBuffer | null;
  /** Optional total request timeout in milliseconds (defaults to `0` for long-lived SSE streams). */
  timeoutMs?: number;
}

/**
 * Streaming lifecycle callbacks passed to `ctx.net.stream(...)`.
 */
export interface PluginNetStreamHandlers {
  /** Invoked once HTTP response headers arrive. */
  onOpen?: (meta: PluginNetStreamMeta) => void;
  /** Invoked for each streamed response chunk with decoded UTF-8 text and Base64 raw bytes. */
  onChunk?: (chunkText: string, chunkBytesBase64: string) => void;
  /** Invoked when the stream completes cleanly. */
  onEnd?: () => void;
  /** Invoked when the stream fails or permission is denied. */
  onError?: (message: string) => void;
}

/**
 * Live handle returned by `ctx.net.stream(...)`.
 */
export interface PluginNetStreamHandle {
  /** Immediately aborts the underlying HTTP stream and cleans up its callbacks. */
  abort: () => Promise<void>;
}

/**
 * Menu entry passed by a plugin to `ctx.ui.showMenu(...)`.
 */
export type PluginMenuItem =
  | {
      type: 'separator';
      id?: string;
    }
  | {
      type: 'item';
      id?: string;
      label: string;
      shortcut?: string;
      danger?: boolean;
      disabled?: boolean;
      onSelect: () => void | Promise<void>;
    };

/**
 * Runtime state record of an installed External plugin.
 */
export interface InstalledPluginRecord {
  /** Parsed plugin manifest. */
  manifest: PluginManifest;
  /** Whether the user enabled this plugin in the active Vault. */
  enabled: boolean;
  /** Capabilities explicitly approved by the user. */
  grantedPermissions: PluginPermission[];
  /** Live execution status. */
  status: 'idle' | 'active' | 'error';
  /** Error message captured when activation failed. */
  errorMessage?: string;
  /** Whether the plugin bundles a non-empty `styles.css`. */
  hasStyles: boolean;
  /** Private plugin settings persisted in `data.json`. */
  data: Record<string, unknown>;
  /** Per-plugin scoped style config persisted in `theme.json`. */
  themeConfig: PluginThemeConfig;
}

/**
 * Host-authenticated secret storage interface exposed as `ctx.secrets`.
 */
export interface ScopedSecretsApi {
  /** Retrieves a decrypted secret value or `null` if unset. */
  get: (key: string) => Promise<string | null>;
  /** Encrypts and stores a secret value under `key`. */
  set: (key: string, value: string) => Promise<void>;
  /** Deletes a stored secret, returning `true` if a key was removed. */
  delete: (key: string) => Promise<boolean>;
  /** Lists secret key names owned by this plugin (never returns values). */
  list: () => Promise<string[]>;
}

/**
 * Full host context injected into Built-in plugins during `activate(ctx)`.
 */
export interface BuiltinPluginContext {
  /** Identifier of the activating Built-in plugin. */
  readonly pluginId: string;
  /** Registers a File Viewer into Slot 1 (auto-cleaned on deactivation). */
  registerFileViewer: (
    def: Omit<FileViewerSlot, 'id' | 'pluginId' | 'pluginName'> & { id: string }
  ) => Disposable;
  /** Registers a Virtual Tab view into Slot 2 (auto-cleaned on deactivation). */
  registerVirtualTab: (
    def: Omit<VirtualTabSlot, 'id' | 'pluginId' | 'pluginName'>
  ) => Disposable;
  /** Opens a Virtual Tab registered by this or another plugin. */
  openVirtualTab: (viewId: string, titleOverride?: string, targetPluginId?: string) => void;
  /** Closes a Virtual Tab. */
  closeVirtualTab: (viewId: string, targetPluginId?: string) => void;
  /** Updates a Virtual Tab's title. */
  setVirtualTabTitle: (viewId: string, title: string, targetPluginId?: string) => void;
  /** Registers a Left or Right Dock Sidebar Panel into Slot 3. */
  registerSidebarPanel: (
    def: Omit<SidebarPanelSlot, 'id' | 'pluginId'> & { id: string }
  ) => Disposable;
  /** Registers a Left or Right Dock Ribbon Action into Slot 4. */
  registerRibbonAction: (
    def: Omit<RibbonActionSlot, 'id' | 'pluginId'> & { id: string }
  ) => Disposable;
  /** Registers an Action Bar item or Vue component into Slot 5. */
  registerActionBarItem: (
    def: Omit<ActionBarSlot, 'id' | 'pluginId'> & { id: string }
  ) => Disposable;
  /** Registers a Status Bar item into Slot 6. */
  registerStatusBarItem: (
    def: Omit<StatusBarSlot, 'id' | 'pluginId'> & { id: string }
  ) => Disposable;
  /** Registers a command into the global Command Palette & shortcut engine. */
  registerCommand: (
    def: Omit<CommandItem, 'id' | 'source' | 'category'> & { id: string; category?: string }
  ) => Disposable;
  /** Exports a shared Provider callable by other Built-in or External plugins. */
  registerProvider: (def: {
    id: string;
    label: string;
    description?: string;
    methods: ProviderHandlerMap;
  }) => Disposable;
  /** Invokes a method on a shared Provider bound to `requestSlot`. */
  callProvider: <T = unknown>(
    requestSlot: string,
    methodName: string,
    payload?: unknown
  ) => Promise<T>;
  /** Host-authenticated encrypted secrets API scoped to this Built-in plugin. */
  readonly secrets: ScopedSecretsApi;
  /** Subscribes to strongly-typed kernel events (auto-unsubscribed on deactivation). */
  onEvent: <K extends keyof OpenVaultEventMap>(
    event: K,
    listener: (payload: OpenVaultEventMap[K]) => void
  ) => Disposable;
  /** Translates a localization key using the active language. */
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
  /** Displays a toast notification. */
  notify: (opts: { level?: ToastLevel; title: string; message?: string }) => void;
  /** Returns a shallow clone of this Built-in plugin's persisted settings object. */
  getData: () => Record<string, unknown>;
  /** Persists updated settings for this Built-in plugin to `.vaultshell/builtins/<id>.json`. */
  saveData: (data: Record<string, unknown>) => Promise<void>;
  /** Direct read access to active Vault state & actions. */
  readonly workspace: {
    getAdapter: () => VaultFileSystemAdapter | null;
    getTree: () => VaultNode[];
    getActiveTab: () => OpenTab | null;
    openFile: (path: string) => Promise<void>;
    updateFileContent: (path: string, content: string) => void;
    saveFile: (path?: string, silent?: boolean) => Promise<void>;
    getThemeMode: () => ThemeBaseMode;
  };
}

/**
 * Contract implemented by every Built-in plugin module under `src/builtins/`.
 */
export interface BuiltinPluginDefinition {
  /** Unique Built-in plugin identifier (e.g. `'builtin.markdown'`). */
  id: string;
  /** Localization key for the plugin's display name. */
  nameKey: TranslationKey;
  /** Localization key for the plugin's concise description. */
  descKey: TranslationKey;
  /** Semantic version string. */
  version: string;
  /** Whether the plugin is enabled by default in new Vaults. */
  defaultEnabled: boolean;
  /** Optional shared Provider exports and consumer requests. */
  providers?: ManifestProvidersConfig;
  /** Optional declarative settings fields. */
  settingsFields?: PluginSettingFieldDef[];
  /** Optional custom Vue settings component. */
  settingsComponent?: Component;
  /** Activates the Built-in plugin and optionally returns a cleanup callback. */
  activate: (
    ctx: BuiltinPluginContext
  ) => void | Promise<void> | (() => void | Promise<void>);
}

/**
 * Live runtime status record for a registered Built-in plugin.
 */
export interface BuiltinPluginState {
  /** Static Built-in definition. */
  definition: BuiltinPluginDefinition;
  /** Current user-configured enablement state. */
  enabled: boolean;
  /** Live execution status. */
  status: 'idle' | 'active' | 'error';
  /** Error message if activation threw. */
  errorMessage?: string;
  /** Persisted per-plugin settings object. */
  data: Record<string, unknown>;
}

/**
 * Entry shown inside the Marketplace (`Cửa hàng`) catalog.
 */
export interface StoreCatalogEntry {
  /** Unique plugin identifier matching `manifest.id`. */
  id: string;
  /** Display name. */
  name: string;
  /** Semantic version. */
  version: string;
  /** Author name. */
  author: string;
  /** Category badge key. */
  category: 'ai' | 'productivity' | 'sync' | 'learning' | 'utility';
  /** Localized Vietnamese summary. */
  summaryVi: string;
  /** Localized English summary. */
  summaryEn: string;
  /** Approximate download count for realistic catalog presentation. */
  downloads: number;
  /** Verified badge indicator. */
  verified?: boolean;
  /** Embedded runnable plugin bundle for instant 1-click install demo. */
  bundle: {
    manifestJson: string;
    mainJs: string;
    stylesCss?: string;
  };
}

/**
 * Result returned when the user approves the 1-step Plugin Install Confirmation dialog.
 */
export interface InstallConfirmationResult {
  /** Approved permissions list. */
  grantedPermissions: PluginPermission[];
  /** Selected provider bindings (`requestSlot -> providerKey | null`). */
  providerBindings: Record<string, string | null>;
}
