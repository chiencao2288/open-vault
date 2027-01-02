import type { Component } from 'vue';
import type { ProviderBindingMap } from './providers';
import type {
  InstallConfirmationResult,
  PluginManifest,
  PluginPermission,
} from './plugin';

export * from './slots';
export * from './providers';
export * from './plugin';

// ============================================================================
// Platform & Keystore Types
// ============================================================================

/**
 * Runtime platform capabilities reported by the native Tauri backend (or web fallback).
 */
export interface PlatformCapabilities {
  /** Operating system identifier (`'linux'`, `'macos'`, `'windows'`, `'android'`, `'ios'`, `'web'`). */
  platform: string;
  /** `true` on touch-first mobile platforms (`android` / `ios`). */
  isMobile: boolean;
  /** `true` when custom frameless desktop window controls (`- □ ×`) should be rendered. */
  supportsWindowControls: boolean;
  /** `true` when native child webviews (`browser_*` commands) are available. */
  supportsEmbeddedBrowser: boolean;
}

/**
 * Status snapshot returned by the Rust AES-256-GCM Keystore IPC commands.
 */
export interface KeystoreStatus {
  /** Whether the encrypted keystore file has been initialized on disk. */
  initialized: boolean;
  /** Whether secret reads/writes are currently unlocked in memory. */
  unlocked: boolean;
  /** Whether the user configured an optional Master Password. */
  hasMasterPassword: boolean;
  /** Absolute filesystem path to the encrypted keystore blob. */
  storagePath: string;
}

// ============================================================================
// Vault & Filesystem Domain Types
// ============================================================================

/** Backing storage adapter kind. */
export type AdapterKind = 'tauri-rust' | 'fs-access' | 'opfs';

/**
 * Recursive file or directory entry inside a mounted Vault.
 */
export interface VaultNode {
  /** Entry filename or folder name. */
  name: string;
  /** Vault-relative normalized POSIX path. */
  path: string;
  /** Entry kind. */
  kind: 'file' | 'directory';
  /** File byte length (present for files). */
  size?: number;
  /** Last modified timestamp in epoch milliseconds (present for files). */
  lastModified?: number;
  /** Nested children (present for directories). */
  children?: VaultNode[];
}

/**
 * Persisted entry in the Recent Vaults history.
 */
export interface RecentVaultEntry {
  /** Unique recent vault identifier. */
  id: string;
  /** Vault display name. */
  name: string;
  /** Backing adapter kind. */
  adapterKind: AdapterKind;
  /** Path or display label for the vault location. */
  locationLabel: string;
  /** Epoch milliseconds when this vault was last opened. */
  lastOpenedAt: number;
}

/**
 * Active mounted Vault session metadata.
 */
export interface VaultSession {
  /** Unique vault session identifier. */
  id: string;
  /** Vault display name. */
  name: string;
  /** Backing adapter kind. */
  adapterKind: AdapterKind;
  /** Native path or display location. */
  locationLabel: string;
}

/** Markdown editor layout mode. */
export type MarkdownViewMode = 'write' | 'split' | 'read';

/**
 * Open workspace tab state representing either a Vault file or a Virtual Tab.
 */
export interface OpenTab {
  /** Vault-relative file path or virtual URI (`vs-view://<pluginId>/<viewId>`). */
  path: string;
  /** Display name rendered in the top tab strip. */
  name: string;
  /** Coarse file classification used for buffer hydration and built-in fallbacks. */
  kind: 'markdown' | 'text' | 'image' | 'svg' | 'pdf' | 'binary' | 'virtual';
  /** Virtual tab reference (set only when `kind === 'virtual'`). */
  viewRef?: { pluginId: string; viewId: string };
  /** In-memory editable text content. */
  content: string;
  /** Last content confirmed written to disk. */
  savedContent: string;
  /** Blob object URL for binary assets (revoked on tab close). */
  binaryUrl?: string;
  /** File size in bytes. */
  size: number;
  /** Last modified timestamp in epoch milliseconds. */
  lastModified: number;
  /** Whether `content` differs from `savedContent`. */
  isDirty: boolean;
  /** Epoch milliseconds of the most recent successful save. */
  lastSavedAt?: number;
  /** Per-tab Markdown view layout mode (`write` | `split` | `read`). */
  mdMode: MarkdownViewMode;
}

// ============================================================================
// Appearance & Theme Domain Types
// ============================================================================

/** Concrete resolved color scheme applied to the DOM. */
export type ThemeBaseMode = 'dark' | 'light';

/** User-selectable color mode preference (including OS-following `'auto'`). */
export type AppearanceModePreference = 'dark' | 'light' | 'auto';

/** Theme manifest declared color mode. */
export type VaultThemeMode = 'dark' | 'light' | 'auto';

/**
 * Full semantic `--vs-*` CSS custom property dictionary.
 */
export interface ThemeTokens {
  '--vs-bg-app': string;
  '--vs-bg-sidebar': string;
  '--vs-bg-ribbon': string;
  '--vs-bg-surface': string;
  '--vs-bg-elevated': string;
  '--vs-bg-hover': string;
  '--vs-bg-active': string;
  '--vs-bg-input': string;
  '--vs-border': string;
  '--vs-border-strong': string;
  '--vs-text-primary': string;
  '--vs-text-secondary': string;
  '--vs-text-muted': string;
  '--vs-accent': string;
  '--vs-accent-hover': string;
  '--vs-accent-fg': string;
  '--vs-accent-subtle': string;
  '--vs-font-display': string;
  '--vs-font-ui': string;
  '--vs-font-note': string;
  '--vs-font-mono': string;
  '--vs-font-size-ui': string;
  '--vs-font-size-note': string;
  '--vs-note-max-width': string;
  '--vs-radius-sm': string;
  '--vs-radius-md': string;
}

/**
 * Color swatches extracted from a Vault theme for mini-card previews.
 */
export interface VaultThemeSwatches {
  bgApp: string;
  bgSidebar: string;
  accent: string;
  textPrimary: string;
  border: string;
}

/**
 * Optional `manifest.json` metadata bundled with a folder-based Vault theme.
 */
export interface VaultThemeManifest {
  id: string;
  name: string;
  version: string;
  author: string;
  description?: string;
  mode?: VaultThemeMode;
}

/**
 * Discovered custom Vault theme under `.vaultshell/themes/`.
 */
export interface InstalledVaultTheme {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  mode: VaultThemeMode;
  sourceKind: 'folder' | 'file';
  cssPath: string;
  manifestPath?: string;
  cssText: string;
  swatches: VaultThemeSwatches;
}

/**
 * Discovered user CSS snippet under `.vaultshell/snippets/`.
 */
export interface InstalledCssSnippet {
  id: string;
  name: string;
  path: string;
  enabled: boolean;
  cssText: string;
}

/**
 * Persisted appearance configuration stored inside `.vaultshell/config.json`.
 */
export interface AppearanceConfig {
  baseMode: AppearanceModePreference;
  activeThemeId: string;
  enabledSnippets: string[];
}

// ============================================================================
// System Preferences, i18n, Overlays & Shell Types
// ============================================================================

/** Supported UI languages. */
export type AppLanguage = 'vi' | 'en';

/** Navigation tab identifiers inside the Settings modal. */
export type SettingsTabId =
  | 'general'
  | 'shortcuts'
  | 'plugins'
  | 'about'
  | `plugin:${string}`;

/** Single selectable option rendered inside `DropdownSelect.vue`. */
export interface DropdownOption {
  /** Machine-readable option value. */
  value: string;
  /** Localized human-readable label. */
  label: string;
}

/** Sub-tabs inside the Plugin Manager (`PluginsManager.vue`). */
export type PluginsSubTabId = 'installed' | 'store' | 'manual';

/**
 * Status payload returned by Tauri's `dev_get_cli_status` / `dev_set_cli_enabled`.
 */
export interface DevCliStatus {
  enabled: boolean;
  persistedEnabled: boolean;
  sessionForced: boolean;
  running: boolean;
  host: string;
  port: number | null;
  url: string | null;
  pid: number;
  screenshotDir: string;
  configPath: string;
  serverInfoPath: string;
  exePath: string;
  cliCommand: string;
}

/**
 * User system preferences persisted per Vault.
 */
export interface SystemPrefs {
  language: AppLanguage;
  autoSave: boolean;
  autoSaveDelayMs: number;
  confirmBeforeDelete: boolean;
  toastDurationMs: number;
  enableOsNotifications: boolean;
  showHiddenFiles: boolean;
}

/** Severity tier for toast and inbox notifications. */
export type ToastLevel = 'info' | 'success' | 'warning' | 'error';

/** Floating toast notification item. */
export interface ToastItem {
  id: string;
  level: ToastLevel;
  title: string;
  message?: string;
  durationMs: number;
  action?: {
    label: string;
    onClick: () => void;
  };
}

/** Recorded notification entry inside the Notification Center panel. */
export interface NotificationItem {
  id: string;
  source: string;
  level: ToastLevel;
  title: string;
  body?: string;
  timestamp: number;
  read: boolean;
}

/**
 * Entry rendered inside `ContextMenuHost.vue`.
 */
export type ContextMenuEntry =
  | {
      type: 'separator';
      id: string;
    }
  | {
      type: 'item';
      id: string;
      label: string;
      shortcut?: string;
      icon?: Component;
      danger?: boolean;
      disabled?: boolean;
      onSelect: () => void | Promise<void>;
    };

/**
 * Discriminated union of FIFO-queued modal dialog requests managed by `useOverlayStore`.
 */
export type DialogRequest =
  | {
      kind: 'alert';
      title: string;
      message: string;
      confirmLabel?: string;
      resolve: () => void;
    }
  | {
      kind: 'confirm';
      title: string;
      message: string;
      confirmLabel?: string;
      cancelLabel?: string;
      danger?: boolean;
      resolve: (ok: boolean) => void;
    }
  | {
      kind: 'prompt';
      title: string;
      message?: string;
      placeholder?: string;
      defaultValue?: string;
      confirmLabel?: string;
      cancelLabel?: string;
      resolve: (value: string | null) => void;
    }
  | {
      kind: 'password';
      title: string;
      message?: string;
      placeholder?: string;
      confirmLabel?: string;
      cancelLabel?: string;
      resolve: (value: string | null) => void;
    }
  | {
      kind: 'permissions';
      manifest: PluginManifest;
      initialGranted: PluginPermission[];
      resolve: (granted: PluginPermission[] | null) => void;
    }
  | {
      kind: 'installConfirm';
      manifest: PluginManifest;
      initialGranted: PluginPermission[];
      initialBindings: Record<string, string | null>;
      resolve: (result: InstallConfirmationResult | null) => void;
    };

/**
 * Registered command shown in the Command Palette and matched against global shortcuts.
 */
export interface CommandItem {
  /** Globally unique command identifier. */
  id: string;
  /** Human-readable command title (or reactive getter). */
  title: string | (() => string);
  /** Category badge text (or reactive getter). */
  category: string | (() => string);
  /** Optional keyboard shortcut string (e.g. `'Ctrl+Shift+M'`). */
  shortcut?: string;
  /** Origin identifier (`'core'`, `'builtin.*'`, or external plugin ID). */
  source: 'core' | string;
  /** Action invoked when executed. */
  run: () => void | Promise<void>;
}

/**
 * Persisted `.vaultshell/config.json` schema (v3).
 */
export interface VaultConfigFile {
  version: number;
  appearance: AppearanceConfig;
  systemPrefs: SystemPrefs;
  builtins?: Record<
    string,
    {
      enabled: boolean;
      providerBindings?: Record<string, string | null>;
    }
  >;
  plugins: Record<
    string,
    {
      enabled: boolean;
      grantedPermissions: PluginPermission[];
      providerBindings?: Record<string, string | null>;
    }
  >;
  /** Custom user keyboard shortcut overrides (`commandId -> shortcutString`, `""` disables). */
  shortcutOverrides?: Record<string, string>;
  /** Legacy-safe flat snapshot of provider bindings if migrated. */
  providerBindings?: ProviderBindingMap;
}

/**
 * Strongly-typed kernel event map for Open Vault.
 */
export type OpenVaultEventMap = {
  'vault:opened': { vault: VaultSession };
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
  'plugin:view-message': { pluginId: string; viewKey: string; event: string; payload: unknown };
  'plugin:view-html': { pluginId: string; viewKey: string; html: string };
  'provider:changed': { providerId: string };
};

/** Backwards-compatible alias for {@link OpenVaultEventMap}. */
export type VaultShellEventMap = OpenVaultEventMap;
