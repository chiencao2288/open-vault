import type { BuiltinPluginDefinition } from '../core';
import { browserBuiltinPlugin } from './browser';
import { explorerBuiltinPlugin } from './explorer';
import { fileInfoBuiltinPlugin } from './file-info';
import { imageBuiltinPlugin } from './image';
import { markdownBuiltinPlugin } from './markdown';
import { outlineBuiltinPlugin } from './outline';
import { pdfBuiltinPlugin } from './pdf';
import { plaintextBuiltinPlugin } from './plaintext';
import { workspaceStatusBuiltinPlugin } from './workspace-status';

export {
  browserBuiltinPlugin,
  explorerBuiltinPlugin,
  fileInfoBuiltinPlugin,
  imageBuiltinPlugin,
  markdownBuiltinPlugin,
  outlineBuiltinPlugin,
  pdfBuiltinPlugin,
  plaintextBuiltinPlugin,
  workspaceStatusBuiltinPlugin,
};

/**
 * Minimal store contract required by {@link registerAllBuiltinPlugins}.
 */
export interface BuiltinPluginRegistrar {
  /** Registers a single Built-in plugin definition with the Micro-Kernel store. */
  registerBuiltinPlugin: (def: BuiltinPluginDefinition) => void;
}

/**
 * Ordered catalog of all 9 first-party Open Vault Built-in Plugins.
 *
 * Registration order reflects logical workspace & dock grouping:
 * 1. Left Dock navigation (`builtin.explorer`)
 * 2. Primary File Viewers (`builtin.markdown`, `builtin.plaintext`, `builtin.pdf`, `builtin.image`)
 * 3. Integrated Virtual Tabs (`builtin.browser`)
 * 4. Right Dock inspectors (`builtin.outline`, `builtin.file-info`)
 * 5. Bottom Status Bar telemetry (`builtin.workspace-status`)
 */
export const ALL_BUILTIN_PLUGINS: readonly BuiltinPluginDefinition[] = Object.freeze([
  explorerBuiltinPlugin,
  markdownBuiltinPlugin,
  plaintextBuiltinPlugin,
  pdfBuiltinPlugin,
  imageBuiltinPlugin,
  browserBuiltinPlugin,
  outlineBuiltinPlugin,
  fileInfoBuiltinPlugin,
  workspaceStatusBuiltinPlugin,
]);

/**
 * Registers all 9 Built-in Open Vault plugins into the given plugins store.
 *
 * Call this synchronously during application bootstrap (after initializing `useVaultStore()`
 * so the Micro-Kernel host bridge is bound, and before `ShellLayout` mounts or restores
 * the last opened Vault). Because registration is idempotent by plugin ID, calling it
 * across Vite HMR reloads will not create duplicate entries.
 *
 * @param  pluginsStore
 *         Pinia plugins store (e.g. `usePluginsStore()`) exposing `registerBuiltinPlugin`.
 * @returns The ordered list of registered {@link BuiltinPluginDefinition} entries.
 */
export function registerAllBuiltinPlugins(
  pluginsStore: BuiltinPluginRegistrar
): readonly BuiltinPluginDefinition[] {
  for (const plugin of ALL_BUILTIN_PLUGINS) {
    pluginsStore.registerBuiltinPlugin(plugin);
  }
  return ALL_BUILTIN_PLUGINS;
}
