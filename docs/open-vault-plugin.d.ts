/**
 * Open Vault External Plugin SDK — Official TypeScript Declaration File.
 *
 * Attach this file to your JavaScript or TypeScript plugin to get full IDE autocomplete,
 * type checking, and hover documentation for every `ctx.*` sandbox RPC and `window.vs` view API.
 *
 * @example JavaScript with JSDoc + triple-slash reference
 * ```js
 * /// <reference path="./open-vault-plugin.d.ts" />
 *
 * /** @type {OpenVaultPlugin} *\/
 * export default {
 *   async activate(ctx) {
 *     await ctx.notify.success('Hello', 'Plugin activated!');
 *   },
 * };
 * ```
 */

// ============================================================================
// Core Manifest, Permissions & Shared Data Types
// ============================================================================

/**
 * Capability permissions declared in `manifest.json` and enforced by the Open Vault Micro-Kernel.
 *
 * - `'vault:read'`       — Read Vault files, metadata, directory trees, and open files.
 * - `'vault:write'`      — Create, modify, rename, and delete user files inside the Vault (`.openvault/` is always blocked).
 * - `'ui:view'`          — Register UI views across Slots 1–6 (File Viewers, Virtual Tabs, Sidebar Panels, Ribbon, Action Bar, Status Bar, Overlays, Menus, Dialogs).
 * - `'ui:notify'`        — Display toast notifications, Notification Center entries, and OS notifications.
 * - `'settings:storage'` — Register a Settings tab and persist private JSON settings in `data.json`.
 * - `'secrets:storage'`  — Store and read sensitive credentials inside the OS-level encrypted Keystore (`keystore.vault`, isolated by `pluginId`).
 * - `'clipboard:access'` — Read from and write to the system clipboard.
 * - `'theme:css'`        — Apply per-plugin scoped CSS variables and custom styles inside `[data-vs-plugin-root="<id>"]`.
 * - `'theme:global'`     — Inspect or override global `--vs-*` theme tokens and application wallpaper.
 * - `'net:fetch'`        — Make CORS-free outbound HTTP(S) and streaming SSE requests through the native Rust proxy (`ctx.net.fetch`, `ctx.net.stream`) and load remote media in sandboxed views.
 */
type PluginPermission =
  | 'vault:read'
  | 'vault:write'
  | 'ui:view'
  | 'ui:notify'
  | 'settings:storage'
  | 'secrets:storage'
  | 'clipboard:access'
  | 'theme:css'
  | 'theme:global'
  | 'net:fetch';

/** Horizontal alignment zone inside the top Action Bar or bottom Status Bar. */
type PluginBarAlignment = 'left' | 'center' | 'right';

/** Dock side for Sidebar Panels and Ribbon Actions. */
type SlotSide = 'left' | 'right';

/** Toast and notification severity level. */
type ToastLevel = 'info' | 'success' | 'warning' | 'error';

/** Concrete UI color scheme mode. */
type ThemeBaseMode = 'dark' | 'light';

/**
 * Whitelisted global `--vs-*` semantic CSS custom properties controllable via `ctx.theme.setTokens`.
 */
type GlobalThemeTokenName =
  | '--vs-bg-app'
  | '--vs-bg-sidebar'
  | '--vs-bg-ribbon'
  | '--vs-bg-surface'
  | '--vs-bg-elevated'
  | '--vs-bg-hover'
  | '--vs-bg-active'
  | '--vs-bg-input'
  | '--vs-border'
  | '--vs-border-strong'
  | '--vs-text-primary'
  | '--vs-text-secondary'
  | '--vs-text-muted'
  | '--vs-accent'
  | '--vs-accent-hover'
  | '--vs-accent-fg'
  | '--vs-accent-subtle'
  | '--vs-font-display'
  | '--vs-font-ui'
  | '--vs-font-note'
  | '--vs-font-mono'
  | '--vs-font-size-ui'
  | '--vs-font-size-note'
  | '--vs-note-max-width'
  | '--vs-radius-sm'
  | '--vs-radius-md'
  | '--vs-glass-blur'
  | '--vs-glass-opacity';

/**
 * Shared Provider contract exported by a plugin in `manifest.json`.
 */
interface ProviderExportDeclaration {
  /** Well-known provider contract identifier (e.g. `'ai.chat'`, `'web.browser'`). */
  id: string;
  /** Human-readable provider display name shown in Settings and install dropdowns. */
  label: string;
  /** Optional description of the capability provided. */
  description?: string;
  /** Optional list of public method names exposed by this provider. */
  methods?: string[];
}

/**
 * Shared Provider dependency slot declared by a consumer plugin in `manifest.json`.
 */
interface ProviderRequestDeclaration {
  /** Local slot key passed as the first argument to `ctx.providers.call(slot, method, payload)`. */
  slot: string;
  /** Well-known provider contract ID to match against active exporters (e.g. `'ai.chat'`). */
  providerId: string;
  /** Human-readable label shown to the user during installation and in Settings. */
  label: string;
  /** Optional description explaining why this plugin uses the provider. */
  description?: string;
  /** When `true`, signals that this provider slot is required for core plugin features. */
  required?: boolean;
}

/**
 * Provider declarations under `manifest.json -> providers`.
 */
interface ManifestProvidersConfig {
  /** Shared providers implemented and exported by this plugin. */
  export?: ProviderExportDeclaration[];
  /** Shared provider slots requested by this plugin and bound by the user. */
  request?: ProviderRequestDeclaration[];
}

/**
 * Scoped CSS custom property configurable by users in the plugin's Settings tab.
 */
interface PluginThemeTokenDef {
  /** CSS variable name starting with `--` (cannot start with `--vs-`). */
  variable: string;
  /** Human-readable label. */
  label: string;
  /** Control type rendered in Settings. */
  type: 'color' | 'text';
  /** Default CSS value. */
  defaultValue: string;
}

/**
 * Declarative form field rendered automatically inside the plugin's Settings tab.
 */
interface PluginSettingFieldDef {
  /** Property key persisted in `data.json`. */
  key: string;
  /** Field label. */
  label: string;
  /** Optional helper description. */
  description?: string;
  /** Input control type. */
  type: 'text' | 'number' | 'boolean' | 'select';
  /** Default value when not yet stored in `data.json`. */
  defaultValue: string | number | boolean;
  /** Choice list when `type === 'select'`. */
  options?: Array<{ label: string; value: string }>;
}

/**
 * Validated metadata parsed from `manifest.json`.
 */
interface PluginManifest {
  /** Unique lowercase plugin slug (cannot start with reserved `'builtin.'`). */
  id: string;
  /** Display name of the plugin. */
  name: string;
  /** Semantic version string (e.g. `'1.0.0'`). */
  version: string;
  /** Author name or organization. */
  author: string;
  /** Concise plugin description. */
  description: string;
  /** Relative path to the entry JavaScript module inside the plugin directory. */
  main: string;
  /** Optional relative path to a bundled CSS stylesheet (default `'styles.css'`). */
  styles?: string;
  /** Required and optional capability permissions. */
  permissions: {
    required: PluginPermission[];
    optional?: PluginPermission[];
    reasons?: Partial<Record<PluginPermission, string>>;
  };
  /** Optional customizable per-plugin CSS tokens. */
  themeTokens?: PluginThemeTokenDef[];
  /** Optional shared Provider exports and consumer slot requests. */
  providers?: ManifestProvidersConfig;
}

/**
 * Recursive file or directory entry inside the active Vault.
 */
interface VaultNode {
  /** Basename of the file or folder. */
  name: string;
  /** Normalized POSIX path relative to the Vault root. */
  path: string;
  /** Entry type. */
  kind: 'file' | 'directory';
  /** File size in bytes (files only). */
  size?: number;
  /** Last modified timestamp in epoch milliseconds (files only). */
  lastModified?: number;
  /** Child nodes (directories only). */
  children?: VaultNode[];
}

/**
 * Direct child entry returned by `ctx.vault.list(...)`.
 */
interface VaultDirectoryEntry {
  /** Entry filename or folder name. */
  name: string;
  /** Entry type. */
  kind: 'file' | 'directory';
}

/**
 * Metadata record returned by `ctx.vault.stat(...)`.
 */
interface PluginFileStat {
  /** File byte size (`0` for directories). */
  size: number;
  /** Last modified timestamp in epoch milliseconds (`0` for directories). */
  mtime: number;
  /** Entry type. */
  kind: 'file' | 'directory';
}

/**
 * Sandboxed HTML/CSS/JS payload rendered inside an isolated `<iframe sandbox="allow-scripts">`.
 */
interface PluginViewDescriptor {
  /** Initial HTML markup injected inside `<div id="app" data-vs-plugin-root="<pluginId>">`. */
  html: string;
  /** Optional CSS stylesheet injected inside the sandboxed view. */
  css?: string;
  /** Optional ES module JavaScript executed inside the sandboxed view (with `window.vs` available). */
  script?: string;
}

/**
 * Descriptor of an active shared Provider returned by `ctx.providers.list(...)`.
 */
interface ExportedProviderDescriptor {
  /** Globally unique composite provider key (`"<ownerPluginId>:<providerId>"`). */
  providerKey: string;
  /** Identifier of the Built-in or External plugin exporting this provider. */
  ownerPluginId: string;
  /** Human-readable name of the owning plugin. */
  ownerName: string;
  /** Well-known provider contract identifier (e.g. `'ai.chat'`). */
  providerId: string;
  /** Human-readable label shown in provider binding selectors. */
  label: string;
  /** Optional description of the provider. */
  description?: string;
  /** List of publicly callable method names. */
  methods: string[];
}

/**
 * Menu entry accepted by `ctx.ui.showMenu(...)`.
 */
type PluginMenuItem =
  | {
      type: 'separator';
      id?: string;
    }
  | {
      type: 'item';
      id?: string;
      /** Display text for the menu item. */
      label: string;
      /** Optional shortcut hint badge (e.g. `'Ctrl+D'`). */
      shortcut?: string;
      /** Highlights the item as a destructive action. */
      danger?: boolean;
      /** Disables clicking the item. */
      disabled?: boolean;
      /** Callback invoked when the user clicks this item. */
      onSelect: () => void | Promise<void>;
    };

/**
 * Asynchronous disposable handle returned by registration methods.
 */
interface AsyncDisposable {
  /** Unregisters the resource and frees its sandbox callbacks. */
  dispose(): Promise<void>;
}

// ============================================================================
// Sub-API Interfaces on PluginContext (`ctx.*`)
// ============================================================================

/**
 * Capability-gated Vault filesystem API (`ctx.vault`).
 *
 * Access to the reserved `.openvault/` directory is strictly blocked for all External plugins.
 */
interface PluginVaultApi {
  /**
   * Returns the visible Vault directory tree (`.openvault/` stripped).
   *
   * @returns Promise resolving to the top-level {@link VaultNode} array.
   * @throws {Error} When `'vault:read'` permission is not granted.
   */
  listFiles(): Promise<VaultNode[]>;

  /**
   * Returns the full Vault directory tree including user dotfiles (`.openvault/` stripped).
   *
   * @returns Promise resolving to the full {@link VaultNode} tree.
   * @throws {Error} When `'vault:read'` permission is not granted.
   */
  listAllFiles(): Promise<VaultNode[]>;

  /**
   * Reads a UTF-8 text file relative to the Vault root.
   *
   * @param path Vault-relative file path (e.g. `'notes/todo.md'`).
   * @returns Promise resolving to the file's text contents.
   * @throws {Error} When `'vault:read'` is missing, path is reserved, or file does not exist.
   */
  readFile(path: string): Promise<string>;

  /**
   * Reads raw binary bytes from a Vault file.
   *
   * @param path Vault-relative file path.
   * @returns Promise resolving to a `Uint8Array` of raw bytes.
   * @throws {Error} When `'vault:read'` is missing or path is reserved.
   */
  readBinary(path: string): Promise<Uint8Array>;

  /**
   * Checks whether a file or directory exists at `path`.
   *
   * @param path Vault-relative path.
   * @returns Promise resolving to `true` if the path exists.
   * @throws {Error} When `'vault:read'` is missing or path is reserved.
   */
  exists(path: string): Promise<boolean>;

  /**
   * Returns metadata (`size`, `mtime`, `kind`) for a Vault file or directory, or `null` if absent.
   *
   * @param path Vault-relative path.
   * @returns Promise resolving to {@link PluginFileStat} or `null`.
   * @throws {Error} When `'vault:read'` is missing or path is reserved.
   */
  stat(path: string): Promise<PluginFileStat | null>;

  /**
   * Lists immediate children of a Vault directory (`.openvault/` stripped).
   *
   * @param dir Vault-relative directory path (defaults to `''` for Vault root).
   * @returns Promise resolving to direct {@link VaultDirectoryEntry} items.
   * @throws {Error} When `'vault:read'` is missing or path is reserved.
   */
  list(dir?: string): Promise<VaultDirectoryEntry[]>;

  /**
   * Creates or overwrites a UTF-8 text file inside the Vault.
   *
   * @param path Vault-relative file path.
   * @param content UTF-8 text content to write.
   * @returns Promise resolving once written.
   * @throws {Error} When `'vault:write'` is missing or path is reserved.
   */
  writeFile(path: string, content: string): Promise<void>;

  /**
   * Creates or overwrites a binary file inside the Vault.
   *
   * @param path Vault-relative file path.
   * @param data Binary buffer to write.
   * @returns Promise resolving once written.
   * @throws {Error} When `'vault:write'` is missing or path is reserved.
   */
  writeBinary(path: string, data: Uint8Array | ArrayBuffer): Promise<void>;

  /**
   * Creates a directory (and missing parent directories) inside the Vault.
   *
   * @param path Vault-relative directory path.
   * @returns Promise resolving once created.
   * @throws {Error} When `'vault:write'` is missing or path is reserved.
   */
  mkdir(path: string): Promise<void>;

  /**
   * Permanently deletes a file or directory inside the Vault.
   *
   * @param path Vault-relative file or directory path.
   * @returns Promise resolving once deleted.
   * @throws {Error} When `'vault:write'` is missing or path is empty/reserved.
   */
  remove(path: string): Promise<void>;

  /**
   * Renames or moves a file or directory inside the Vault.
   *
   * @param oldPath Current Vault-relative path.
   * @param newPath Destination Vault-relative path.
   * @returns Promise resolving once renamed/moved.
   * @throws {Error} When `'vault:write'` is missing or paths are invalid/reserved.
   */
  rename(oldPath: string, newPath: string): Promise<void>;
}

/**
 * Host-authenticated encrypted secrets API (`ctx.secrets`).
 *
 * Backed by the native Rust 2-layer AES-256-GCM + Argon2id Keystore (`keystore.vault`) stored
 * in the OS application data directory — never inside the Vault folder so secrets are never
 * accidentally committed to Git or synced in plaintext.
 *
 * Every key is automatically namespaced by the authenticated `pluginId`; one plugin can never
 * read or enumerate another plugin's secrets.
 *
 * Requires `'secrets:storage'` permission.
 */
interface PluginSecretsApi {
  /**
   * Retrieves and decrypts a secret owned by this plugin.
   *
   * @param key Plugin-local secret key name (e.g. `'openai_api_key'`).
   * @returns Promise resolving to the plaintext secret string, or `null` if not set.
   * @throws {Error} When `'secrets:storage'` is missing or the user cancels Keystore unlock.
   */
  get(key: string): Promise<string | null>;

  /**
   * Encrypts and persists a secret value under `key` inside `keystore.vault`.
   *
   * @param key Plugin-local secret key name.
   * @param value Sensitive string value (such as an API key or OAuth token).
   * @returns Promise resolving once encrypted and saved atomically.
   * @throws {Error} When `'secrets:storage'` is missing or the user cancels Keystore unlock.
   */
  set(key: string, value: string): Promise<void>;

  /**
   * Deletes a stored secret owned by this plugin.
   *
   * @param key Plugin-local secret key name.
   * @returns Promise resolving to `true` if a key existed and was removed, `false` otherwise.
   * @throws {Error} When `'secrets:storage'` is missing.
   */
  delete(key: string): Promise<boolean>;

  /**
   * Lists the secret key names owned by this plugin (never returns secret values).
   *
   * @returns Promise resolving to an array of key names.
   * @throws {Error} When `'secrets:storage'` is missing.
   */
  list(): Promise<string[]>;
}

/**
 * Registration descriptor passed to `ctx.providers.register(...)`.
 */
interface PluginProviderDefinition {
  /** Provider contract ID (must be declared in `manifest.json -> providers.export`). */
  id: string;
  /** Optional display label overriding the manifest label. */
  label?: string;
  /** Optional human-readable description. */
  description?: string;
  /** Map of publicly callable async or sync method handlers. */
  methods: Record<string, (payload: unknown) => unknown | Promise<unknown>>;
}

/**
 * Shared Capability Provider Broker API (`ctx.providers`).
 *
 * Enables decoupled inter-plugin collaboration (e.g. an AI Provider plugin exporting `'ai.chat'`
 * using its own private `ctx.secrets` key while consumer plugins call `ctx.providers.call('llm', ...)`
 * without ever seeing the API key). All payloads and return values are structured-cloned.
 */
interface PluginProvidersApi {
  /**
   * Registers a shared Provider declared under `manifest.json -> providers.export`.
   *
   * @param def Provider metadata and method handlers.
   * @returns Disposable handle unregistering the provider.
   * @throws {Error} When `def.id` was not declared in `manifest.providers.export`.
   */
  register(def: PluginProviderDefinition): AsyncDisposable;

  /**
   * Invokes a method on the active Provider bound by the user to `requestSlot`.
   *
   * @typeParam T Expected return type of the provider method.
   * @param requestSlot Local slot key declared under `manifest.json -> providers.request`.
   * @param methodName Public method name exposed by the bound provider.
   * @param payload Optional serializable input payload.
   * @returns Promise resolving to the structured-cloned result from the provider.
   * @throws {Error} When `requestSlot` is undeclared, unbound, or the bound provider is inactive.
   */
  call<T = unknown>(requestSlot: string, methodName: string, payload?: unknown): Promise<T>;

  /**
   * Lists currently active exported Providers across Built-in and External plugins.
   *
   * @param providerId Optional provider contract ID filter (e.g. `'ai.chat'`).
   * @returns Promise resolving to matching {@link ExportedProviderDescriptor} entries.
   */
  list(providerId?: string): Promise<ExportedProviderDescriptor[]>;
}

/**
 * Registration descriptor for Slot 3: Left or Right Dock Sidebar Panel.
 */
interface SidebarPanelDefinition {
  /** Plugin-local panel identifier. */
  id: string;
  /** Target dock side (`'left'` or `'right'`, defaults to `'right'`). */
  side?: SlotSide;
  /** Panel title shown in the sidebar header and ribbon tooltip. */
  title: string;
  /** Optional Lucide kebab-case icon name (e.g. `'sparkles'`, `'bot'`, `'database'`). */
  icon?: string;
  /** Optional short text or emoji fallback glyph. */
  iconText?: string;
  /** Sort priority within the target dock ribbon (lower appears first; default `100`). */
  order?: number;
  /** Sandboxed HTML/CSS/JS view rendered inside the sidebar panel. */
  view: PluginViewDescriptor;
  /** Optional handler receiving messages posted from the panel via `window.vs.send(event, payload)`. */
  onMessage?: (event: string, payload: unknown) => void | Promise<void>;
}

/**
 * Live handle controlling a registered Sidebar Panel (`ctx.sidebar.registerPanel`).
 */
interface SidebarPanelHandle extends AsyncDisposable {
  /**
   * Sends an event message to the panel's `window.vs.on(event, fn)` listeners.
   *
   * @param event Event name.
   * @param payload Serializable payload.
   */
  postMessage(event: string, payload?: unknown): Promise<void>;

  /**
   * Replaces the inner HTML of `<div id="app">` inside the sandboxed sidebar panel.
   *
   * @param html New HTML string.
   */
  setHtml(html: string): Promise<void>;
}

/**
 * Dock Sidebar Panel API (`ctx.sidebar`, Slot 3). Requires `'ui:view'` permission.
 */
interface PluginSidebarApi {
  /**
   * Registers a custom sandboxed panel in either the Left or Right Dock sidebar.
   *
   * @param def Sidebar panel descriptor.
   * @returns Live {@link SidebarPanelHandle} for messaging, updating HTML, and disposal.
   * @throws {Error} When `'ui:view'` permission is not granted.
   */
  registerPanel(def: SidebarPanelDefinition): SidebarPanelHandle;
}

/**
 * Registration descriptor for Slot 1: Custom File Viewer (`ctx.workspace.registerFileView`).
 *
 * External File Viewers automatically receive priority `100`, overriding Built-in viewers
 * (priority `0..50`) cleanly without modifying built-in state.
 */
interface FileViewDefinition {
  /** File extensions handled by this viewer (e.g. `['.kanban', '.csv']` or `['.md']`). */
  extensions: string[];
  /** Human-readable viewer label. */
  label: string;
  /** Sandboxed HTML/CSS/JS view rendered when a matching file tab is active. */
  view: PluginViewDescriptor;
  /**
   * Optional handler receiving messages posted from any open instance of this file view
   * via `window.vs.send(event, payload)`.
   *
   * @param viewKey Unique instance key (e.g. `'file:notes/board.kanban'`).
   * @param event Event name sent by the view.
   * @param payload Serializable payload.
   */
  onMessage?: (viewKey: string, event: string, payload: unknown) => void | Promise<void>;
}

/**
 * Live handle returned by `ctx.workspace.registerFileView(...)`.
 */
interface FileViewHandle extends AsyncDisposable {
  /**
   * Posts a message to a specific open file view instance.
   *
   * @param viewKey Target file view key (e.g. `'file:path/to/file.ext'`).
   * @param event Event name.
   * @param payload Serializable payload.
   */
  postMessage(viewKey: string, event: string, payload?: unknown): Promise<void>;
}

/**
 * Registration descriptor for Slot 2: Virtual Tab (`ctx.workspace.registerView`).
 */
interface VirtualViewDefinition {
  /** Plugin-local virtual view identifier (opened at URI `vs-view://<pluginId>/<id>`). */
  id: string;
  /** Default tab title displayed in the top tab strip. */
  title: string;
  /** Optional Lucide kebab-case icon name. */
  icon?: string;
  /** Sandboxed HTML/CSS/JS view rendered inside the virtual tab. */
  view: PluginViewDescriptor;
  /** Optional handler receiving messages sent by the view via `window.vs.send(event, payload)`. */
  onMessage?: (event: string, payload: unknown) => void | Promise<void>;
}

/**
 * Live handle returned by `ctx.workspace.registerView(...)`.
 */
interface VirtualViewHandle extends AsyncDisposable {
  /**
   * Posts a message into the open virtual tab's `window.vs.on(event, fn)` listeners.
   *
   * @param event Event name.
   * @param payload Serializable payload.
   */
  postMessage(event: string, payload?: unknown): Promise<void>;

  /**
   * Replaces `<div id="app">` HTML inside the open virtual tab.
   *
   * @param html New HTML string.
   */
  setHtml(html: string): Promise<void>;
}

/**
 * Workspace Canvas, File Viewers (Slot 1), and Virtual Tabs (Slot 2) API (`ctx.workspace`).
 */
interface PluginWorkspaceApi {
  /**
   * Registers a custom File Viewer for one or more extensions (Slot 1, priority `100`).
   *
   * @param def File viewer descriptor.
   * @returns Live {@link FileViewHandle}.
   * @throws {Error} When `'ui:view'` is missing or another External plugin already owns an extension.
   */
  registerFileView(def: FileViewDefinition): FileViewHandle;

  /**
   * Registers a non-file Virtual Tab view (Slot 2).
   *
   * @param def Virtual view descriptor.
   * @returns Live {@link VirtualViewHandle}.
   * @throws {Error} When `'ui:view'` is missing.
   */
  registerView(def: VirtualViewDefinition): VirtualViewHandle;

  /**
   * Opens or focuses a registered Virtual Tab.
   *
   * @param viewId Virtual view identifier.
   * @param targetPluginId Optional owning plugin ID (defaults to this plugin).
   * @throws {Error} When `'ui:view'` is missing or the view is not registered.
   */
  openView(viewId: string, targetPluginId?: string): Promise<void>;

  /**
   * Closes an open Virtual Tab.
   *
   * @param viewId Virtual view identifier.
   * @param targetPluginId Optional owning plugin ID (defaults to this plugin).
   */
  closeView(viewId: string, targetPluginId?: string): Promise<void>;

  /**
   * Updates the display title of an open Virtual Tab.
   *
   * @param viewId Virtual view identifier.
   * @param title New tab title.
   * @param targetPluginId Optional owning plugin ID (defaults to this plugin).
   */
  setViewTitle(viewId: string, title: string, targetPluginId?: string): Promise<void>;

  /**
   * Opens a Vault file in a workspace tab.
   *
   * @param path Vault-relative file path.
   * @throws {Error} When `'vault:read'` permission is missing.
   */
  openFile(path: string): Promise<void>;

  /**
   * Returns the Vault-relative path of the active file tab, or `null` if none or a virtual tab is active.
   *
   * @returns Promise resolving to the active file path or `null`.
   */
  getActiveFile(): Promise<string | null>;

  /**
   * Opens Open Vault's Settings modal directly to this plugin's Settings tab (`plugin:<pluginId>`).
   * Requires either `'ui:view'` or `'settings:storage'` permission.
   *
   * @returns Promise resolving once the Settings modal is opened.
   * @throws {Error} When neither `'ui:view'` nor `'settings:storage'` permission is granted.
   */
  openSettings(): Promise<void>;
}

/**
 * Command definition passed to `ctx.commands.register(...)`.
 */
interface CommandDefinition {
  /** Plugin-local command ID (registered globally as `<pluginId>:<id>`). */
  id: string;
  /** Human-readable command title displayed in the Command Palette (`Ctrl+K`). */
  title: string;
  /** Optional live keyboard shortcut (e.g. `'Ctrl+Shift+M'`, `'Mod+Alt+P'`). */
  shortcut?: string;
  /** Callback executed when the command is invoked via Command Palette, shortcut, or CLI. */
  run: () => void | Promise<void>;
}

/**
 * Global Command Palette & Shortcut Registry API (`ctx.commands`).
 */
interface PluginCommandsApi {
  /**
   * Registers a command in the global Command Palette and live keyboard shortcut engine.
   *
   * @param def Command definition.
   * @returns Disposable handle removing the command.
   */
  register(def: CommandDefinition): AsyncDisposable;
}

/**
 * Ribbon Action button descriptor (Slot 4).
 */
interface RibbonActionDefinition {
  /** Plugin-local action ID. */
  id: string;
  /** Target dock ribbon (`'left'` or `'right'`, defaults to `'left'`). */
  side?: SlotSide;
  /** Tooltip and aria-label text. */
  label: string;
  /** Optional Lucide kebab-case icon name. */
  icon?: string;
  /** Optional short text or emoji glyph fallback. */
  iconText?: string;
  /** Sort priority within the target dock ribbon (lower appears first; default `100`). */
  order?: number;
  /** Handler invoked when the user clicks the ribbon button. */
  onClick: () => void | Promise<void>;
}

/**
 * Left & Right Dock Ribbon Actions API (`ctx.ribbon`, Slot 4). Requires `'ui:view'`.
 */
interface PluginRibbonApi {
  /**
   * Adds an action button to the Left or Right Dock ribbon.
   *
   * @param def Ribbon action descriptor.
   * @returns Disposable handle removing the button.
   * @throws {Error} When `'ui:view'` is missing.
   */
  addAction(def: RibbonActionDefinition): AsyncDisposable;
}

/**
 * Action Bar button descriptor (Slot 5).
 */
interface ActionBarItemDefinition {
  /** Plugin-local item ID. */
  id: string;
  /** Button label text. */
  label: string;
  /** Optional hover tooltip. */
  title?: string;
  /** Horizontal alignment zone (`'left' | 'center' | 'right'`, defaults to `'right'`). */
  align?: PluginBarAlignment;
  /** Sort order within the alignment zone (default `100`). */
  priority?: number;
  /** Active highlight state. */
  active?: boolean;
  /** Disabled state. */
  disabled?: boolean;
  /** Optional short glyph/icon prefix. */
  iconText?: string;
  /** Optional list of file extensions that show this item (e.g. `['.md']`). */
  extensions?: string[];
  /** Click handler. */
  onClick: () => void | Promise<void>;
}

/**
 * Mutable patch fields accepted by {@link ActionBarItemHandle.update}.
 */
type ActionBarItemPatch = Partial<Omit<ActionBarItemDefinition, 'id' | 'onClick'>>;

/**
 * Live handle returned by `ctx.actionBar.register(...)`.
 */
interface ActionBarItemHandle extends AsyncDisposable {
  /**
   * Updates mutable properties (label, active, disabled, extensions, etc.) live.
   *
   * @param patch Partial properties to update.
   */
  update(patch: ActionBarItemPatch): Promise<void>;
}

/**
 * Workspace Action Bar API (`ctx.actionBar`, Slot 5). Requires `'ui:view'`.
 */
interface PluginActionBarApi {
  /**
   * Registers an interactive button in the workspace top Action Bar.
   *
   * @param def Action bar item descriptor.
   * @returns Live {@link ActionBarItemHandle} supporting updates and disposal.
   * @throws {Error} When `'ui:view'` is missing.
   */
  register(def: ActionBarItemDefinition): ActionBarItemHandle;
}

/**
 * Status Bar item descriptor (Slot 6).
 */
interface StatusBarItemDefinition {
  /** Plugin-local item ID. */
  id: string;
  /** Text label rendered in the bottom Status Bar. */
  label: string;
  /** Optional tooltip text. */
  title?: string;
  /** Horizontal alignment zone (`'left' | 'center' | 'right'`, defaults to `'right'`). */
  align?: PluginBarAlignment;
  /** Sort order within the alignment zone (default `100`). */
  priority?: number;
  /** Active accent state. */
  active?: boolean;
  /** Optional short glyph/icon prefix. */
  iconText?: string;
  /** Optional click handler making the status bar item clickable. */
  onClick?: () => void | Promise<void>;
}

/**
 * Mutable patch fields accepted by {@link StatusBarItemHandle.update}.
 */
type StatusBarItemPatch = Partial<Omit<StatusBarItemDefinition, 'id' | 'onClick'>>;

/**
 * Live handle returned by `ctx.statusBar.register(...)`.
 */
interface StatusBarItemHandle extends AsyncDisposable {
  /**
   * Updates status bar text, tooltip, or state reactively.
   *
   * @param patch Partial properties to update.
   */
  update(patch: StatusBarItemPatch): Promise<void>;
}

/**
 * Workspace Status Bar API (`ctx.statusBar`, Slot 6). Requires `'ui:view'`.
 */
interface PluginStatusBarApi {
  /**
   * Registers an indicator or clickable button in the bottom Status Bar.
   *
   * @param def Status bar item descriptor.
   * @returns Live {@link StatusBarItemHandle}.
   * @throws {Error} When `'ui:view'` is missing.
   */
  register(def: StatusBarItemDefinition): StatusBarItemHandle;
}

/**
 * Settings tab registration descriptor passed to `ctx.settings.registerTab(...)`.
 */
interface SettingsTabDefinition {
  /** Settings section title. */
  title: string;
  /** Optional description rendered below the title. */
  description?: string;
  /** Optional declarative settings form fields bound to `data.json`. */
  fields?: PluginSettingFieldDef[];
  /**
   * Optional custom sandboxed HTML settings view (`kind === 'settings'`).
   * The view may emit `window.vs.send('__resize', { height })` (clamped safely to `260..4000` px)
   * so its iframe automatically matches content height inside Open Vault Settings.
   */
  view?: PluginViewDescriptor;
  /**
   * Optional handler receiving bidirectional messages posted from the custom settings view
   * via `window.vs.send(event, payload)`.
   *
   * @param event Event name sent by the settings view.
   * @param payload Serializable payload.
   */
  onMessage?: (event: string, payload: unknown) => void | Promise<void>;
}

/**
 * Live handle returned by `ctx.settings.registerTab(...)` for messaging, updating, and disposing
 * a custom sandboxed Settings view.
 */
interface SettingsTabHandle extends AsyncDisposable {
  /**
   * Posts an event message to the custom settings view's `window.vs.on(event, fn)` listeners.
   *
   * @param event Event name.
   * @param payload Optional serializable payload.
   */
  postMessage(event: string, payload?: unknown): Promise<void>;

  /**
   * Replaces `<div id="app">` HTML inside the custom sandboxed settings view.
   *
   * @param html New HTML string.
   */
  setHtml(html: string): Promise<void>;
}

/**
 * Plugin Settings & Private JSON Storage API (`ctx.settings`). Requires `'settings:storage'`.
 */
interface PluginSettingsApi {
  /**
   * Registers declarative fields and/or a custom sandboxed view inside the plugin's Settings tab.
   *
   * @param def Settings tab descriptor.
   * @returns Live {@link SettingsTabHandle} for posting messages, updating HTML, and disposal.
   * @throws {Error} When `'settings:storage'` is missing.
   */
  registerTab(def: SettingsTabDefinition): SettingsTabHandle;

  /**
   * Loads the plugin's private JSON data object persisted in `.openvault/plugins/<id>/data.json`.
   *
   * @typeParam T Shape of stored settings data.
   * @returns Promise resolving to a shallow copy of the plugin's data object.
   * @throws {Error} When `'settings:storage'` is missing.
   */
  getData<T extends Record<string, unknown> = Record<string, unknown>>(): Promise<T>;

  /**
   * Persists the plugin's private JSON data object to `.openvault/plugins/<id>/data.json`.
   *
   * @param next Replacement JSON-serializable object.
   * @throws {Error} When `'settings:storage'` is missing.
   */
  saveData(next: Record<string, unknown>): Promise<void>;
}

/** Options for `ctx.dialog.alert(...)`. */
interface AlertDialogOptions {
  /** Dialog heading. */
  title: string;
  /** Body message text. */
  message: string;
  /** Optional confirm button label. */
  confirmLabel?: string;
}

/** Options for `ctx.dialog.confirm(...)`. */
interface ConfirmDialogOptions {
  /** Dialog heading. */
  title: string;
  /** Body message text. */
  message: string;
  /** Optional confirm button label. */
  confirmLabel?: string;
  /** Optional cancel button label. */
  cancelLabel?: string;
  /** Highlights the confirm button as a destructive action. */
  danger?: boolean;
}

/** Options for `ctx.dialog.prompt(...)`. */
interface PromptDialogOptions {
  /** Dialog heading. */
  title: string;
  /** Optional descriptive message. */
  message?: string;
  /** Input placeholder text. */
  placeholder?: string;
  /** Initial input value. */
  defaultValue?: string;
  /** Optional confirm button label. */
  confirmLabel?: string;
  /** Optional cancel button label. */
  cancelLabel?: string;
}

/**
 * Native-styled FIFO Modal Dialogs API (`ctx.dialog`). Requires `'ui:view'`.
 */
interface PluginDialogApi {
  /** Displays an informational alert dialog. */
  alert(opts: AlertDialogOptions): Promise<void>;
  /** Displays a confirmation dialog, resolving to `true` if confirmed or `false` if cancelled. */
  confirm(opts: ConfirmDialogOptions): Promise<boolean>;
  /** Displays a text input prompt, resolving to the entered string or `null` if cancelled. */
  prompt(opts: PromptDialogOptions): Promise<string | null>;
}

/** Optional notification delivery settings. */
interface NotifyOptions {
  /** Auto-dismiss duration in milliseconds. */
  durationMs?: number;
  /** Whether to record the notification in the Right Dock Notification Center (default `true`). */
  recordInCenter?: boolean;
  /** Whether to also dispatch an OS desktop notification if enabled by the user. */
  os?: boolean;
}

/**
 * Toast & Notification Center API (`ctx.notify`). Requires `'ui:notify'`.
 */
interface PluginNotifyApi {
  /** Displays an informational toast notification. */
  info(title: string, message?: string, opts?: NotifyOptions): Promise<void>;
  /** Displays a success toast notification. */
  success(title: string, message?: string, opts?: NotifyOptions): Promise<void>;
  /** Displays a warning toast notification. */
  warn(title: string, message?: string, opts?: NotifyOptions): Promise<void>;
  /** Displays an error toast notification. */
  error(title: string, message?: string, opts?: NotifyOptions): Promise<void>;
  /** Dispatches an OS-level notification alongside an info toast. */
  os(title: string, message?: string): Promise<void>;
}

/**
 * Live handle controlling a full-viewport transparent plugin overlay (`ctx.ui.mountOverlay`).
 */
interface OverlayHandle {
  /** Sends a message into the overlay's `window.vs.on(event, fn)` listeners. */
  postMessage(event: string, payload?: unknown): Promise<void>;
  /** Closes and removes the overlay iframe immediately. */
  close(): Promise<void>;
}

/**
 * Overlays & Context Menus API (`ctx.ui`). Requires `'ui:view'`.
 */
interface PluginUiApi {
  /**
   * Mounts a transparent sandboxed overlay iframe over the workspace (ideal for custom modals or popovers).
   *
   * @param view Sandboxed HTML/CSS/JS descriptor.
   * @param onMessage Optional handler for messages sent from the overlay via `window.vs.send(...)`.
   * @returns Live {@link OverlayHandle}.
   * @throws {Error} When `'ui:view'` is missing.
   */
  mountOverlay(
    view: PluginViewDescriptor,
    onMessage?: (event: string, payload: unknown) => void | Promise<void>
  ): OverlayHandle;

  /**
   * Opens a native-styled floating context menu at viewport coordinates `(x, y)`.
   *
   * @param x Horizontal viewport coordinate in CSS pixels.
   * @param y Vertical viewport coordinate in CSS pixels.
   * @param items Menu items and separators.
   * @throws {Error} When `'ui:view'` is missing.
   */
  showMenu(x: number, y: number, items: PluginMenuItem[]): Promise<void>;

  /** Closes the currently open context menu, if any. */
  closeMenu(): Promise<void>;
}

/**
 * System Clipboard API (`ctx.clipboard`).
 *
 * `readText()` strictly requires `'clipboard:access'`.
 * `writeText()` requires `'clipboard:access'` (or `'ui:view'`).
 */
interface PluginClipboardApi {
  /**
   * Writes plain text to the system clipboard.
   *
   * @param text Text to copy.
   * @returns Promise resolving to `true` on success or `false` if clipboard access failed.
   */
  writeText(text: string): Promise<boolean>;

  /**
   * Reads plain text from the system clipboard.
   *
   * @returns Promise resolving to the clipboard string (or `''` if unavailable).
   * @throws {Error} When `'clipboard:access'` permission is not granted.
   */
  readText(): Promise<string>;
}

/** Snapshot returned by `ctx.theme.get()`. */
interface ThemeStateSnapshot {
  /** Concrete resolved color mode (`'dark'` or `'light'`). */
  baseMode: ThemeBaseMode;
  /** Currently active Vault theme ID (`'default'` or custom theme slug). */
  activeThemeId: string;
  /** Effective computed `--vs-*` design tokens. */
  tokens: Record<string, string>;
  /** Active wallpaper URL, or `null` if none is set. */
  wallpaperUrl: string | null;
}

/** Summary entry returned by `ctx.theme.list()`. */
interface ThemeSummary {
  /** Theme slug identifier. */
  id: string;
  /** Display name. */
  name: string;
  /** Declared theme mode (`'dark'`, `'light'`, or `'auto'`). */
  mode: string;
}

/** Visual parameters for `ctx.theme.setWallpaper(...)`. */
interface WallpaperOptions {
  /** Backdrop blur radius in pixels (clamped `0..64`). */
  blurPx?: number;
  /** Darkening scrim opacity over the wallpaper (clamped `0..0.95`). */
  dimOpacity?: number;
}

/**
 * Global Theme & Wallpaper API (`ctx.theme`). Requires `'theme:global'` permission.
 */
interface PluginThemeApi {
  /** Returns the current color mode, active theme ID, computed `--vs-*` tokens, and wallpaper URL. */
  get(): Promise<ThemeStateSnapshot>;
  /** Lists all custom themes installed in `.openvault/themes/`. */
  list(): Promise<ThemeSummary[]>;
  /** Switches the application color mode (`'dark'` or `'light'`). */
  setMode(mode: ThemeBaseMode): Promise<void>;
  /** Activates a Vault theme by ID (or `'default'`). */
  setActive(themeId: string): Promise<void>;
  /**
   * Overrides whitelisted `--vs-*` design tokens globally (automatically reverted when plugin stops).
   *
   * @param tokens Partial map of whitelisted {@link GlobalThemeTokenName} values.
   */
  setTokens(tokens: Partial<Record<GlobalThemeTokenName, string>>): Promise<void>;
  /**
   * Sets or clears the application wallpaper backdrop.
   * Accepts `https://`, `http://`, `data:image/*`, `blob:`, a Vault-relative image path
   * (requires `'vault:read'`), or `null` to clear.
   *
   * @param urlOrPath Image URL, Vault-relative path, or `null` to remove wallpaper.
   * @param opts Optional blur and dim scrim settings.
   */
  setWallpaper(urlOrPath: string | null, opts?: WallpaperOptions): Promise<void>;
  /** Clears all global token and wallpaper overrides contributed by this plugin. */
  reset(): Promise<void>;
}

/** Request options accepted by `ctx.net.fetch(...)`. */
interface PluginNetFetchInit {
  /** HTTP method (default `'GET'`). */
  method?: string;
  /** Request headers map. */
  headers?: Record<string, string>;
  /** Optional UTF-8 string or binary request body. */
  body?: string | Uint8Array | ArrayBuffer | null;
  /**
   * Optional total request timeout in milliseconds.
   * Defaults to `60000` ms when omitted; set to `0` to disable the total request timeout
   * (the 30-second connect timeout and SSRF/redirect guards remain active).
   */
  timeoutMs?: number;
}

/** Request options accepted by `ctx.net.stream(...)`. */
interface PluginNetStreamInit {
  /** HTTP method (default `'GET'`). */
  method?: string;
  /** Request headers map. */
  headers?: Record<string, string>;
  /** Optional UTF-8 string or binary request body. */
  body?: string | Uint8Array | ArrayBuffer | null;
  /**
   * Optional total request timeout in milliseconds.
   * Defaults to `0` (no total request timeout) so long-lived Server-Sent Events (SSE)
   * and streaming connections stay open until aborted via {@link PluginNetStreamHandle.abort}
   * or closed by the server.
   */
  timeoutMs?: number;
}

/** Response metadata delivered to {@link PluginNetStreamHandlers.onOpen}. */
interface PluginNetStreamMeta {
  /** HTTP status code (e.g. `200`). */
  status: number;
  /** HTTP status reason phrase (e.g. `'OK'`). */
  statusText: string;
  /** Response headers as `[name, value]` pairs. */
  headers: Array<[string, string]>;
}

/** Lifecycle callbacks for a streaming HTTP / SSE request started via `ctx.net.stream(...)`. */
interface PluginNetStreamHandlers {
  /** Invoked once HTTP response headers arrive. */
  onOpen?: (meta: PluginNetStreamMeta) => void;
  /**
   * Invoked for each streamed response chunk.
   *
   * @param chunkText Incrementally decoded UTF-8 text (preserves multibyte sequences across chunk boundaries).
   * @param chunkBytesBase64 Standard Base64 encoding of the raw bytes in this chunk.
   */
  onChunk?: (chunkText: string, chunkBytesBase64: string) => void;
  /** Invoked when the remote server closes the stream cleanly. */
  onEnd?: () => void;
  /** Invoked when the connection fails, permission is denied, or the stream terminates with an error. */
  onError?: (message: string) => void;
}

/** Live handle controlling an active streaming HTTP / SSE connection (`ctx.net.stream`). */
interface PluginNetStreamHandle {
  /** Aborts the underlying HTTP stream immediately and releases its sandbox callbacks. */
  abort(): Promise<void>;
}

/** Response object returned by `ctx.net.fetch(...)`. */
interface PluginNetResponse {
  /** `true` when HTTP status is in `200..299`. */
  readonly ok: boolean;
  /** HTTP status code (e.g. `200`, `404`). */
  readonly status: number;
  /** HTTP status text. */
  readonly statusText: string;
  /** Standard `Headers` object containing response headers. */
  readonly headers: Headers;
  /** Decodes the response body as UTF-8 text. */
  text(): Promise<string>;
  /** Parses the response body as JSON. */
  json<T = unknown>(): Promise<T>;
  /** Returns the raw response body as an `ArrayBuffer`. */
  arrayBuffer(): Promise<ArrayBuffer>;
}

/**
 * CORS-free Native HTTP & SSE Streaming Proxy API (`ctx.net`). Requires `'net:fetch'` permission.
 */
interface PluginNetApi {
  /**
   * Performs an outbound HTTP(S) request through Open Vault's native Rust `reqwest` proxy
   * (bypasses browser CORS restrictions; cloud metadata/link-local SSRF rules apply).
   *
   * @param url Target `http://` or `https://` URL.
   * @param init Optional HTTP method, headers, body, and timeout.
   * @returns Promise resolving to a {@link PluginNetResponse}.
   * @throws {Error} When `'net:fetch'` permission is missing or the request fails.
   */
  fetch(url: string, init?: PluginNetFetchInit): Promise<PluginNetResponse>;

  /**
   * Opens a CORS-free streaming HTTP(S) / Server-Sent Events (SSE) connection through Open Vault's
   * native Rust `reqwest` proxy and delivers incremental chunks back into the sandbox.
   *
   * Defaults to `timeoutMs: 0` (no total request timeout while keeping the 30-second connect
   * timeout and all SSRF/redirect guards intact). Every active stream is automatically aborted
   * when the plugin is deactivated.
   *
   * @param url Target `http://` or `https://` URL.
   * @param init Optional HTTP method, headers, body, and timeout (`timeoutMs` defaults to `0`).
   * @param handlers Optional streaming lifecycle callbacks (`onOpen`, `onChunk`, `onEnd`, `onError`).
   * @returns Live {@link PluginNetStreamHandle} allowing cancellation via `abort()`.
   */
  stream(
    url: string,
    init?: PluginNetStreamInit,
    handlers?: PluginNetStreamHandlers
  ): PluginNetStreamHandle;
}

/**
 * Strongly-typed kernel events delivered via `ctx.events.on(name, fn)`.
 */
interface OpenVaultEventMap {
  'vault:opened': { vault: { id: string; name: string; adapterKind: string; locationLabel: string } };
  'vault:closed': Record<string, never>;
  'vault:fs-change': { vaultRoot: string; kind: string; paths: string[] };
  'file:opened': { path: string };
  'file:dirty': { path: string };
  'file:saved': { path: string; timestamp: number };
  'file:modified': { path: string };
  'file:created': { path: string; kind: 'file' | 'directory' };
  'file:deleted': { path: string };
  'file:renamed': { oldPath: string; newPath: string };
  'theme:changed': { baseMode: ThemeBaseMode; activeThemeId: string };
  'plugin:enabled': { pluginId: string };
  'plugin:disabled': { pluginId: string };
  'plugin:permission-denied': { pluginId: string; permission: PluginPermission };
  'provider:changed': { providerId: string };
}

/**
 * Host Kernel Lifecycle Event Subscription API (`ctx.events`).
 */
interface PluginEventsApi {
  /**
   * Subscribes to a host kernel event.
   *
   * @param name Event name from {@link OpenVaultEventMap}.
   * @param fn Listener invoked whenever the event fires.
   * @returns Unsubscribe function.
   */
  on<K extends keyof OpenVaultEventMap>(
    name: K,
    fn: (payload: OpenVaultEventMap[K]) => void
  ): () => void;
}

/**
 * Cross-Plugin Pub/Sub Event Bus API (`ctx.bus`).
 */
interface PluginBusApi {
  /**
   * Subscribes to a custom cross-plugin event channel.
   *
   * @param name Custom event topic name.
   * @param fn Listener invoked with the emitted payload.
   * @returns Unsubscribe function.
   */
  on<T = unknown>(name: string, fn: (payload: T) => void): () => void;

  /**
   * Emits a custom event to all plugins subscribed on `ctx.bus`.
   *
   * @param name Custom event topic name.
   * @param payload Serializable payload.
   */
  emit(name: string, payload?: unknown): Promise<void>;
}

/**
 * Direct Cross-Plugin RPC API (`ctx.plugins`).
 *
 * For user-selectable, capability-typed services (such as AI models or formatters),
 * prefer `ctx.providers` so users can bind their preferred Provider in Settings.
 */
interface PluginCrossCallApi {
  /**
   * Exposes callable async/sync methods to other External plugins by plugin ID.
   *
   * @param methods Map of method names to implementations.
   */
  expose(methods: Record<string, (...args: unknown[]) => unknown | Promise<unknown>>): Promise<void>;

  /** Lists IDs of currently active External plugins exposing direct methods. */
  list(): Promise<string[]>;

  /**
   * Calls an exposed method on another active External plugin and awaits its serialized return value.
   *
   * @typeParam T Expected return type.
   * @param targetPluginId Identifier of the target plugin.
   * @param method Name of the exposed method.
   * @param args Serializable arguments forwarded to the method.
   * @returns Promise resolving to the method's return value.
   */
  call<T = unknown>(targetPluginId: string, method: string, ...args: unknown[]): Promise<T>;
}

// ============================================================================
// Primary PluginContext & Plugin Entry Module Contract
// ============================================================================

/**
 * Complete sandboxed RPC context injected into `activate(ctx)` of an Open Vault External plugin.
 */
interface PluginContext {
  /** Normalized unique identifier of this plugin (from `manifest.json`). */
  readonly pluginId: string;
  /** Validated manifest metadata of this plugin. */
  readonly manifest: PluginManifest;
  /** Vault-relative path metadata for this plugin's installation folder. */
  readonly paths: {
    /** Vault-relative path to this plugin's directory (`.openvault/plugins/<pluginId>`). */
    readonly pluginDir: string;
  };
  /** Capability-gated Vault file & directory operations (`vault:read`, `vault:write`). */
  readonly vault: PluginVaultApi;
  /** Encrypted OS-level Keystore secrets isolated by `pluginId` (`secrets:storage`). */
  readonly secrets: PluginSecretsApi;
  /** Shared Capability Provider Broker for exporting and consuming services. */
  readonly providers: PluginProvidersApi;
  /** Left & Right Dock Sidebar Panels (Slot 3, `ui:view`). */
  readonly sidebar: PluginSidebarApi;
  /** File Viewers (Slot 1), Virtual Tabs (Slot 2), and active tab helpers. */
  readonly workspace: PluginWorkspaceApi;
  /** Global Command Palette & live keyboard shortcut registration. */
  readonly commands: PluginCommandsApi;
  /** Left & Right Dock Ribbon Action buttons (Slot 4, `ui:view`). */
  readonly ribbon: PluginRibbonApi;
  /** Top Workspace Action Bar items (Slot 5, `ui:view`). */
  readonly actionBar: PluginActionBarApi;
  /** Bottom Workspace Status Bar items (Slot 6, `ui:view`). */
  readonly statusBar: PluginStatusBarApi;
  /** Plugin Settings tab registration and private `data.json` storage (`settings:storage`). */
  readonly settings: PluginSettingsApi;
  /** Native-styled modal alert, confirm, and prompt dialogs (`ui:view`). */
  readonly dialog: PluginDialogApi;
  /** Toast, Notification Center, and OS notifications (`ui:notify`). */
  readonly notify: PluginNotifyApi;
  /** Transparent overlays and floating context menus (`ui:view`). */
  readonly ui: PluginUiApi;
  /** System clipboard access (`clipboard:access`). */
  readonly clipboard: PluginClipboardApi;
  /** Global theme tokens and wallpaper controls (`theme:global`). */
  readonly theme: PluginThemeApi;
  /** CORS-free native HTTP(S) client (`net:fetch`). */
  readonly net: PluginNetApi;
  /** Host kernel lifecycle event subscriptions. */
  readonly events: PluginEventsApi;
  /** Cross-plugin pub/sub event bus. */
  readonly bus: PluginBusApi;
  /** Direct cross-plugin exposed method RPC. */
  readonly plugins: PluginCrossCallApi;
}

/**
 * Entry module contract exported by an External plugin's `main.js`.
 *
 * May be exported either as `export default { activate, deactivate }` or as named exports
 * `export async function activate(ctx) {}` / `export async function deactivate() {}`.
 */
interface OpenVaultPlugin {
  /**
   * Called once when the plugin is enabled inside an active Vault.
   *
   * @param ctx Sandboxed {@link PluginContext} providing all capability-gated host APIs.
   */
  activate(ctx: PluginContext): void | Promise<void>;

  /**
   * Optional graceful teardown hook called before the sandbox iframe is disposed
   * (timeout: `1500ms`). All registered slots, providers, commands, overlays, styles,
   * and theme overrides are automatically purged by the Micro-Kernel upon deactivation.
   */
  deactivate?(): void | Promise<void>;
}

// ============================================================================
// Sandboxed View Runtime API (`window.vs` inside view iframes)
// ============================================================================

/**
 * Initial data payload injected into `window.vs.data` for File Viewer views (`kind === 'file-view'`).
 */
interface FileViewInitialData {
  /** Vault-relative file path. */
  path: string;
  /** File basename. */
  name: string;
  /** Current text content of the open file tab. */
  content: string;
  /** File size in bytes. */
  size: number;
  /** Last modified timestamp in epoch milliseconds. */
  lastModified: number;
}

/**
 * Bridge API injected onto `window.vs` inside every sandboxed UI view iframe
 * (File Viewers, Virtual Tabs, Sidebar Panels, Settings Views, and Overlays).
 */
interface OpenVaultViewApi {
  /** Owning plugin identifier. */
  readonly pluginId: string;
  /** Unique view instance routing key (e.g. `'file:notes/a.kanban'`, `'vs-view://id/view'`, `'sidebar:id:panel'`). */
  readonly viewKey: string;
  /** Host container kind rendering this iframe. */
  readonly kind: 'view' | 'file-view' | 'sidebar' | 'settings' | 'overlay';
  /** Initial data payload supplied by the host (for File Viewers, matches {@link FileViewInitialData}). */
  readonly data: unknown;

  /**
   * Sends an event message back to the plugin's headless sandbox `onMessage` handler.
   *
   * In Settings views (`kind === 'settings'`), sending the reserved event `'__resize'` with
   * `{ height: number }` automatically resizes the iframe height (clamped safely to `260..4000` px)
   * without forwarding a message to `onMessage`.
   *
   * @param event Event name.
   * @param payload Optional serializable payload.
   */
  send(event: string, payload?: unknown): void;

  /**
   * Subscribes to messages sent from the plugin's headless sandbox via `handle.postMessage(...)`.
   *
   * @param event Event name.
   * @param fn Callback receiving the message payload.
   * @returns Unsubscribe function.
   */
  on<T = unknown>(event: string, fn: (payload: T) => void): () => void;

  /**
   * Updates the active file tab's in-memory text buffer (marks the tab dirty and triggers auto-save if enabled).
   * Applicable when `kind === 'file-view'`.
   *
   * @param next Updated full file content string.
   */
  updateContent(next: string): void;

  /**
   * Saves the active file tab immediately to disk. Applicable when `kind === 'file-view'`.
   */
  save(): void;

  /**
   * Persists updated plugin settings data (`data.json`). Applicable when `kind === 'settings'`.
   *
   * @param next Updated settings object.
   */
  saveData(next: Record<string, unknown>): void;

  /**
   * Closes the current Virtual Tab or Overlay.
   */
  close(): void;

  /**
   * Updates the Virtual Tab title in the top tab strip. Applicable when `kind === 'view'`.
   *
   * @param title New tab title.
   */
  setTitle(title: string): void;

  /**
   * Opens a Vault file in a workspace tab (requires the owning plugin to hold `'vault:read'`).
   *
   * @param path Vault-relative file path.
   */
  openFile(path: string): void;

  /**
   * Displays a toast notification (requires the owning plugin to hold `'ui:notify'`).
   *
   * @param level Severity tier (`'info' | 'success' | 'warning' | 'error'`).
   * @param title Notification heading.
   * @param message Optional secondary detail text.
   */
  notify(level: ToastLevel, title: string, message?: string): void;
}

interface Window {
  /**
   * Sandboxed view bridge injected by Open Vault inside Plugin UI view iframes
   * (File Viewers, Virtual Tabs, Sidebar Panels, Settings Views, and Overlays).
   */
  readonly vs?: OpenVaultViewApi;
}
