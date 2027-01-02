/**
 * Public entrypoint for the Open Vault Micro-Kernel (`src/core/`).
 *
 * Stage 3 (`src/builtins/*`, `src/App.vue`, `src/main.ts`) imports kernel registries,
 * stores, types, platform bridges, and the pure `ShellLayout` frame from this barrel.
 */

export * from './types';

// Kernel Singletons
export { eventBus, pluginBus, TypedEventBus } from './kernel/eventBus';
export { slotRegistry, SlotRegistry } from './kernel/slotRegistry';
export { providerBroker, ProviderBroker } from './kernel/providerBroker';
export {
  commandRegistry,
  CommandRegistry,
  formatKeyboardEventShortcut,
  parseShortcutString,
  resolveCommandText,
} from './kernel/commandRegistry';
export { keystoreClient, KeystoreClient } from './kernel/secretsClient';
export { pluginKernel, PluginKernel } from './kernel/pluginKernel';

// Platform & Embedded Browser Bridge
export {
  detectPlatformCapabilities,
  getTauriInternals,
  isTauriRuntime,
  usePlatformCapabilities,
} from './platform/capabilities';
export {
  closeAllEmbeddedBrowsers,
  closeEmbeddedBrowser,
  closeWindow,
  configureEmbeddedBrowser,
  deleteBrowserFilterList,
  fetchBrowserFilterList,
  hideAllEmbeddedBrowsers,
  isWindowMaximized,
  minimizeWindow,
  navigateEmbeddedBrowser,
  navigateEmbeddedBrowserHistory,
  openExternalUrl,
  reloadEmbeddedBrowser,
  setEmbeddedBrowserBounds,
  setEmbeddedBrowserVisible,
  setWindowMode,
  startDraggingWindow,
  toggleMaximizeWindow,
  type BrowserEngineConfig,
  type EmbeddedBrowserBounds,
  type FilterListFetchResult,
} from './platform/windowControls';
export { useClickOutside } from './platform/useClickOutside';
export { useDesktopGuard } from './platform/useDesktopGuard';
export { useGlobalShortcuts } from './platform/useGlobalShortcuts';
export { useResizablePanel } from './platform/useResizablePanel';

// Core Pinia Stores
export { useI18nStore } from './stores/i18n.store';
export { useOverlayStore } from './stores/overlay.store';
export { usePluginsStore } from './stores/plugins.store';
export { CORE_NOTIFICATIONS_PANEL_ID, useShellStore } from './stores/shell.store';
export { useTabsStore } from './stores/tabs.store';
export { useThemeStore } from './stores/theme.store';
export { useVaultStore } from './stores/vault.store';

// Vault Utilities
export { VAULT_SHELL_DIR } from './vault/constants';
export { detectFileKind, getExtension, getMimeType, isLikelyBinaryText } from './vault/fileKind';
export {
  getBasename,
  getParentPath,
  isReservedVaultShellPath,
  joinRelPath,
  sanitizeRelPath,
  validateEntryName,
} from './vault/paths';

// Shell Entrypoint & Shared UI Primitives
export { default as ShellLayout } from './shell/ShellLayout.vue';
export { default as DropdownSelect } from './shell/ui/DropdownSelect.vue';
export { default as ToggleSwitch } from './shell/ui/ToggleSwitch.vue';
