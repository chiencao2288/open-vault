import type { Component } from 'vue';

// ============================================================================
// Vault & Filesystem Domain Types
// ============================================================================

export type AdapterKind = 'tauri-rust' | 'fs-access' | 'opfs';

export interface VaultNode {
  name: string;
  path: string;
  kind: 'file' | 'directory';
  size?: number;
  lastModified?: number;
  children?: VaultNode[];
}

export interface RecentVaultEntry {
  id: string;
  name: string;
  adapterKind: AdapterKind;
  locationLabel: string;
  lastOpenedAt: number;
}

export interface VaultSession {
  id: string;
  name: string;
  adapterKind: AdapterKind;
  locationLabel: string;
}

export type MarkdownViewMode = 'write' | 'split' | 'read';

export interface OpenTab {
  path: string;
  name: string;
  kind: 'markdown' | 'text' | 'image' | 'svg' | 'pdf' | 'binary' | 'plugin-view';
  /** Set only for virtual plugin view tabs (`kind === 'plugin-view'`). */
  viewRef?: { pluginId: string; viewId: string };
  content: string;
  savedContent: string;
  binaryUrl?: string;
  size: number;
  lastModified: number;
  isDirty: boolean;
  lastSavedAt?: number;
  mdMode: MarkdownViewMode;
}

// ============================================================================
// Appearance & Theme Domain Types
// ============================================================================

export type ThemeBaseMode = 'dark' | 'light';
export type VaultThemeMode = 'dark' | 'light' | 'auto';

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

export interface VaultThemeSwatches {
  bgApp: string;
  bgSidebar: string;
  accent: string;
  textPrimary: string;
  border: string;
}

export interface VaultThemeManifest {
  id: string;
  name: string;
  version: string;
  author: string;
  description?: string;
  mode?: VaultThemeMode;
}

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

export interface InstalledCssSnippet {
  id: string;
  name: string;
  path: string;
  enabled: boolean;
  cssText: string;
}

export interface AppearanceConfig {
  baseMode: ThemeBaseMode;
  activeThemeId: string;
  enabledSnippets: string[];
}

// ============================================================================
// System Preferences, i18n, Overlays & Shell Types
// ============================================================================

export type AppLanguage = 'vi' | 'en';
export type SettingsTabId = 'general' | 'plugins' | `plugin:${string}`;
export type RightSidebarTabId = 'outline' | 'info' | 'notifications';

export interface SystemPrefs {
  language: AppLanguage;
  autoSave: boolean;
  autoSaveDelayMs: number;
  confirmBeforeDelete: boolean;
  toastDurationMs: number;
  enableOsNotifications: boolean;
  showHiddenFiles: boolean;
}

export type ToastLevel = 'info' | 'success' | 'warning' | 'error';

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

export interface NotificationItem {
  id: string;
  source: string;
  level: ToastLevel;
  title: string;
  body?: string;
  timestamp: number;
  read: boolean;
}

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
      kind: 'permissions';
      manifest: PluginManifest;
      initialGranted: PluginPermission[];
      resolve: (granted: PluginPermission[] | null) => void;
    };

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

// ============================================================================
// Plugin System Types
// ============================================================================

export type PluginPermission =
  | 'vault:read'
  | 'vault:write'
  | 'ui:view'
  | 'ui:notify'
  | 'theme:css'
  | 'theme:global'
  | 'settings:storage'
  | 'net:fetch';

export interface PluginThemeTokenDef {
  variable: string;
  label: string;
  type: 'color' | 'text';
  defaultValue: string;
}

export interface PluginSettingFieldDef {
  key: string;
  label: string;
  description?: string;
  type: 'text' | 'number' | 'boolean' | 'select';
  defaultValue: string | number | boolean;
  options?: Array<{ label: string; value: string }>;
}

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  main: string;
  styles?: string;
  permissions: {
    required: PluginPermission[];
    optional?: PluginPermission[];
    reasons?: Partial<Record<PluginPermission, string>>;
  };
  themeTokens?: PluginThemeTokenDef[];
}

export interface PluginThemeConfig {
  variables: Record<string, string>;
  customCss: string;
}

export interface InstalledPluginRecord {
  manifest: PluginManifest;
  enabled: boolean;
  grantedPermissions: PluginPermission[];
  status: 'idle' | 'active' | 'error';
  errorMessage?: string;
  hasStyles: boolean;
  data: Record<string, unknown>;
  themeConfig: PluginThemeConfig;
}

export interface PluginViewDescriptor {
  html: string;
  css?: string;
  script?: string;
}

export interface PluginFileViewRegistration {
  pluginId: string;
  pluginName: string;
  extensions: string[];
  label: string;
  viewId: string;
  view: PluginViewDescriptor;
}

export interface PluginRibbonAction {
  id: string;
  pluginId: string;
  label: string;
  iconText?: string;
  /** Optional Lucide icon name (kebab-case, e.g. `'book-open'`). Falls back to `iconText`. */
  icon?: string;
  onClick: () => void;
}

/** Handle given to a plugin view so it can control its own virtual tab. */
export interface PluginViewApi {
  close: () => void;
  setTitle: (title: string) => void;
}

/** Workspace view (virtual tab not backed by a file) registered by a plugin. */
export interface PluginViewRegistration {
  pluginId: string;
  pluginName: string;
  viewId: string;
  title: string;
  icon?: string;
  view: PluginViewDescriptor;
}

export type PluginBarAlignment = 'left' | 'center' | 'right';

export interface PluginActionBarItem {
  id: string;
  pluginId: string;
  label: string;
  title?: string;
  align: PluginBarAlignment;
  priority?: number;
  active?: boolean;
  disabled?: boolean;
  iconText?: string;
  extensions?: string[];
  onClick: () => void | Promise<void>;
}

export interface PluginStatusBarItem {
  id: string;
  pluginId: string;
  label: string;
  title?: string;
  align?: PluginBarAlignment;
  priority?: number;
  active?: boolean;
  iconText?: string;
  onClick?: () => void | Promise<void>;
}

export interface PluginSettingsTabRegistration {
  pluginId: string;
  title: string;
  description?: string;
  fields?: PluginSettingFieldDef[];
  view?: PluginViewDescriptor;
}

export interface CommandItem {
  id: string;
  title: string;
  category: string;
  shortcut?: string;
  source: 'core' | string;
  run: () => void | Promise<void>;
}

export interface VaultConfigFile {
  version: number;
  appearance: AppearanceConfig;
  systemPrefs: SystemPrefs;
  plugins: Record<
    string,
    {
      enabled: boolean;
      grantedPermissions: PluginPermission[];
    }
  >;
}

export type VaultShellEventMap = {
  'vault:opened': { vault: VaultSession };
  'vault:closed': Record<string, never>;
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
};
