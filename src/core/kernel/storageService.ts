import type {
  AppLanguage,
  AppearanceConfig,
  PluginThemeConfig,
  SystemPrefs,
  VaultConfigFile,
} from '../types';
import {
  DEFAULT_SYSTEM_PREFS,
  getDefaultVaultConfig,
  VAULT_SHELL_DIR,
} from '../vault/constants';
import type { VaultFileSystemAdapter } from '../vault/types';

/** Vault-relative path to system & workspace preferences (`.openvault/app.json`). */
export const VAULT_APP_CONFIG_PATH = `${VAULT_SHELL_DIR}/app.json`;

/** Vault-relative path to theme & snippet configuration (`.openvault/appearance.json`). */
export const VAULT_APPEARANCE_CONFIG_PATH = `${VAULT_SHELL_DIR}/appearance.json`;

/** Vault-relative path to custom keyboard shortcut overrides (`.openvault/shortcuts.json`). */
export const VAULT_SHORTCUTS_CONFIG_PATH = `${VAULT_SHELL_DIR}/shortcuts.json`;

/** Vault-relative path to Built-in & External plugin registry state (`.openvault/plugins.json`). */
export const VAULT_PLUGINS_CONFIG_PATH = `${VAULT_SHELL_DIR}/plugins.json`;

/** Legacy monolithic config path automatically migrated into modular files on read. */
export const VAULT_LEGACY_CONFIG_PATH = `${VAULT_SHELL_DIR}/config.json`;

/** Vault-relative root directory containing installed External plugins. */
export const VAULT_PLUGINS_DIR = `${VAULT_SHELL_DIR}/plugins`;

/** Vault-relative directory storing Built-in plugin persistent data files. */
export const VAULT_BUILTINS_DATA_DIR = `${VAULT_SHELL_DIR}/builtins`;

/** Serialized schema persisted in `.openvault/plugins.json`. */
export interface VaultPluginsConfigFile {
  builtins: VaultConfigFile['builtins'];
  plugins: VaultConfigFile['plugins'];
  providerBindings?: VaultConfigFile['providerBindings'];
}

async function readJsonFileOrNull<T>(
  adapter: VaultFileSystemAdapter,
  path: string
): Promise<T | null> {
  if (!(await adapter.exists(path))) return null;
  try {
    const raw = await adapter.readTextFile(path);
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as T) : null;
  } catch {
    return null;
  }
}

function normalizeAppearance(
  raw: Partial<AppearanceConfig> | null | undefined,
  fallback: AppearanceConfig
): AppearanceConfig {
  const rawBaseMode = raw?.baseMode;
  const baseMode =
    rawBaseMode === 'light' || rawBaseMode === 'dark' || rawBaseMode === 'auto'
      ? rawBaseMode
      : fallback.baseMode;
  return {
    ...fallback,
    ...(raw || {}),
    baseMode,
    enabledSnippets: Array.isArray(raw?.enabledSnippets)
      ? raw.enabledSnippets.filter((s): s is string => typeof s === 'string')
      : [...fallback.enabledSnippets],
  };
}

function normalizeSystemPrefs(
  raw: Partial<SystemPrefs> | null | undefined,
  fallbackLang: AppLanguage
): SystemPrefs {
  const rawLang = raw?.language;
  const language: AppLanguage = rawLang === 'en' || rawLang === 'vi' ? rawLang : fallbackLang;
  return {
    ...DEFAULT_SYSTEM_PREFS,
    ...(raw || {}),
    language,
  };
}

/**
 * Reads and normalizes the modular `.openvault/` configuration files:
 * - `.openvault/app.json` (system preferences)
 * - `.openvault/appearance.json` (color mode, theme, enabled CSS snippets)
 * - `.openvault/shortcuts.json` (custom keyboard shortcut overrides)
 * - `.openvault/plugins.json` (Built-in & External plugin enablement, permissions, provider bindings)
 *
 * Automatically migrates legacy monolithic `.openvault/config.json` into the 4 modular files
 * and deletes the legacy file once split cleanly.
 *
 * @param  adapter
 *         Active Vault filesystem adapter.
 * @param  fallbackLang
 *         Active UI language fallback when unspecified in config.
 * @returns Normalized combined {@link VaultConfigFile}.
 */
export async function readVaultConfigFile(
  adapter: VaultFileSystemAdapter,
  fallbackLang: AppLanguage
): Promise<VaultConfigFile> {
  const fallback = getDefaultVaultConfig();
  fallback.systemPrefs.language = fallbackLang;

  const [hasApp, hasAppearance, hasPlugins, hasShortcuts, hasLegacy] = await Promise.all([
    adapter.exists(VAULT_APP_CONFIG_PATH),
    adapter.exists(VAULT_APPEARANCE_CONFIG_PATH),
    adapter.exists(VAULT_PLUGINS_CONFIG_PATH),
    adapter.exists(VAULT_SHORTCUTS_CONFIG_PATH),
    adapter.exists(VAULT_LEGACY_CONFIG_PATH),
  ]);

  // One-time seamless migration from legacy monolithic config.json -> modular files
  if (!hasApp && !hasAppearance && !hasPlugins && hasLegacy) {
    const legacy = await readJsonFileOrNull<Partial<VaultConfigFile>>(
      adapter,
      VAULT_LEGACY_CONFIG_PATH
    );
    const migrated: VaultConfigFile = {
      version: 3,
      appearance: normalizeAppearance(legacy?.appearance, fallback.appearance),
      systemPrefs: normalizeSystemPrefs(legacy?.systemPrefs, fallbackLang),
      builtins:
        legacy?.builtins && typeof legacy.builtins === 'object' ? legacy.builtins : {},
      plugins: legacy?.plugins && typeof legacy.plugins === 'object' ? legacy.plugins : {},
      shortcutOverrides:
        legacy?.shortcutOverrides && typeof legacy.shortcutOverrides === 'object'
          ? legacy.shortcutOverrides
          : {},
      providerBindings:
        legacy?.providerBindings && typeof legacy.providerBindings === 'object'
          ? legacy.providerBindings
          : undefined,
    };
    await writeVaultConfigFile(adapter, migrated);
    await adapter.deleteEntry(VAULT_LEGACY_CONFIG_PATH).catch(() => {});
    return migrated;
  }

  // Fresh Vault bootstrap: initialize all 4 modular config files cleanly
  if (!hasApp && !hasAppearance && !hasPlugins && !hasShortcuts) {
    const fresh: VaultConfigFile = {
      ...fallback,
      shortcutOverrides: {},
    };
    await writeVaultConfigFile(adapter, fresh);
    return fresh;
  }

  const [rawApp, rawAppearance, rawPlugins, rawShortcuts] = await Promise.all([
    hasApp ? readJsonFileOrNull<Partial<SystemPrefs>>(adapter, VAULT_APP_CONFIG_PATH) : null,
    hasAppearance
      ? readJsonFileOrNull<Partial<AppearanceConfig>>(adapter, VAULT_APPEARANCE_CONFIG_PATH)
      : null,
    hasPlugins
      ? readJsonFileOrNull<Partial<VaultPluginsConfigFile>>(adapter, VAULT_PLUGINS_CONFIG_PATH)
      : null,
    hasShortcuts
      ? readJsonFileOrNull<Record<string, string | null>>(adapter, VAULT_SHORTCUTS_CONFIG_PATH)
      : null,
  ]);

  const systemPrefs = normalizeSystemPrefs(rawApp, fallbackLang);
  const appearance = normalizeAppearance(rawAppearance, fallback.appearance);
  const builtins =
    rawPlugins?.builtins && typeof rawPlugins.builtins === 'object' ? rawPlugins.builtins : {};
  const plugins =
    rawPlugins?.plugins && typeof rawPlugins.plugins === 'object' ? rawPlugins.plugins : {};
  const providerBindings =
    rawPlugins?.providerBindings && typeof rawPlugins.providerBindings === 'object'
      ? rawPlugins.providerBindings
      : undefined;
  const shortcutOverrides =
    rawShortcuts && typeof rawShortcuts === 'object' ? rawShortcuts : {};

  // Ensure any individually missing modular file is materialized cleanly on disk
  const writes: Promise<void>[] = [];
  if (!hasApp) writes.push(writeAppConfigFile(adapter, systemPrefs));
  if (!hasAppearance) writes.push(writeAppearanceConfigFile(adapter, appearance));
  if (!hasPlugins) {
    writes.push(writePluginsConfigFile(adapter, { builtins, plugins, providerBindings }));
  }
  if (!hasShortcuts) writes.push(writeShortcutsConfigFile(adapter, shortcutOverrides));
  if (writes.length > 0) {
    await Promise.all(writes);
  }

  return {
    version: 3,
    appearance,
    systemPrefs,
    builtins,
    plugins,
    shortcutOverrides,
    providerBindings,
  };
}

/**
 * Persists system preferences to `.openvault/app.json`.
 *
 * @param  adapter
 *         Active Vault filesystem adapter.
 * @param  systemPrefs
 *         System preferences object to persist.
 */
export async function writeAppConfigFile(
  adapter: VaultFileSystemAdapter,
  systemPrefs: SystemPrefs
): Promise<void> {
  await adapter.writeTextFile(VAULT_APP_CONFIG_PATH, JSON.stringify(systemPrefs, null, 2));
}

/**
 * Persists theme & snippet appearance settings to `.openvault/appearance.json`.
 *
 * @param  adapter
 *         Active Vault filesystem adapter.
 * @param  appearance
 *         Appearance configuration object to persist.
 */
export async function writeAppearanceConfigFile(
  adapter: VaultFileSystemAdapter,
  appearance: AppearanceConfig
): Promise<void> {
  await adapter.writeTextFile(VAULT_APPEARANCE_CONFIG_PATH, JSON.stringify(appearance, null, 2));
}

/**
 * Persists custom keyboard shortcut overrides to `.openvault/shortcuts.json`.
 *
 * @param  adapter
 *         Active Vault filesystem adapter.
 * @param  shortcutOverrides
 *         Map of command IDs to custom shortcut strings (or `null` when cleared).
 */
export async function writeShortcutsConfigFile(
  adapter: VaultFileSystemAdapter,
  shortcutOverrides: Record<string, string | null>
): Promise<void> {
  await adapter.writeTextFile(
    VAULT_SHORTCUTS_CONFIG_PATH,
    JSON.stringify(shortcutOverrides, null, 2)
  );
}

/**
 * Persists Built-in and External plugin registry state to `.openvault/plugins.json`.
 *
 * @param  adapter
 *         Active Vault filesystem adapter.
 * @param  pluginsConfig
 *         Built-in & External plugin enablement, permissions, and provider bindings.
 */
export async function writePluginsConfigFile(
  adapter: VaultFileSystemAdapter,
  pluginsConfig: VaultPluginsConfigFile
): Promise<void> {
  await adapter.writeTextFile(VAULT_PLUGINS_CONFIG_PATH, JSON.stringify(pluginsConfig, null, 2));
}

/**
 * Writes all four modular configuration files inside `.openvault/` (`app.json`,
 * `appearance.json`, `plugins.json`, `shortcuts.json`).
 *
 * @param  adapter
 *         Active Vault filesystem adapter.
 * @param  config
 *         Full configuration snapshot to persist.
 */
export async function writeVaultConfigFile(
  adapter: VaultFileSystemAdapter,
  config: VaultConfigFile
): Promise<void> {
  await Promise.all([
    writeAppConfigFile(adapter, config.systemPrefs),
    writeAppearanceConfigFile(adapter, config.appearance),
    writePluginsConfigFile(adapter, {
      builtins: config.builtins,
      plugins: config.plugins,
      ...(config.providerBindings ? { providerBindings: config.providerBindings } : {}),
    }),
    writeShortcutsConfigFile(adapter, config.shortcutOverrides ?? {}),
  ]);
}

/**
 * Reads an External plugin's private JSON data file (`.openvault/plugins/<id>/data.json`).
 *
 * @param  adapter
 *         Active Vault filesystem adapter.
 * @param  pluginId
 *         External plugin identifier.
 * @returns Parsed data dictionary (empty object if missing or invalid).
 */
export async function readExternalPluginData(
  adapter: VaultFileSystemAdapter,
  pluginId: string
): Promise<Record<string, unknown>> {
  const path = `${VAULT_PLUGINS_DIR}/${pluginId}/data.json`;
  if (!(await adapter.exists(path))) return {};
  try {
    const parsed = JSON.parse(await adapter.readTextFile(path));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * Persists an External plugin's private JSON data file.
 *
 * @param  adapter
 *         Active Vault filesystem adapter.
 * @param  pluginId
 *         External plugin identifier.
 * @param  data
 *         Serializable key-value dictionary to save.
 */
export async function writeExternalPluginData(
  adapter: VaultFileSystemAdapter,
  pluginId: string,
  data: Record<string, unknown>
): Promise<void> {
  await adapter.writeTextFile(
    `${VAULT_PLUGINS_DIR}/${pluginId}/data.json`,
    JSON.stringify(data, null, 2)
  );
}

/**
 * Reads a Built-in plugin's private JSON data file (`.openvault/builtins/<id>.json`).
 *
 * @param  adapter
 *         Active Vault filesystem adapter.
 * @param  pluginId
 *         Built-in plugin identifier.
 * @returns Parsed data dictionary.
 */
export async function readBuiltinPluginData(
  adapter: VaultFileSystemAdapter,
  pluginId: string
): Promise<Record<string, unknown>> {
  const path = `${VAULT_BUILTINS_DATA_DIR}/${pluginId}.json`;
  if (!(await adapter.exists(path))) return {};
  try {
    const parsed = JSON.parse(await adapter.readTextFile(path));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * Persists a Built-in plugin's private JSON data file.
 *
 * @param  adapter
 *         Active Vault filesystem adapter.
 * @param  pluginId
 *         Built-in plugin identifier.
 * @param  data
 *         Serializable key-value dictionary to save.
 */
export async function writeBuiltinPluginData(
  adapter: VaultFileSystemAdapter,
  pluginId: string,
  data: Record<string, unknown>
): Promise<void> {
  await adapter.createDirectory(VAULT_BUILTINS_DATA_DIR);
  await adapter.writeTextFile(
    `${VAULT_BUILTINS_DATA_DIR}/${pluginId}.json`,
    JSON.stringify(data, null, 2)
  );
}

/**
 * Reads an External plugin's scoped style overrides (`.openvault/plugins/<id>/theme.json`).
 *
 * @param  adapter
 *         Active Vault filesystem adapter.
 * @param  pluginId
 *         External plugin identifier.
 * @returns Normalized {@link PluginThemeConfig}.
 */
export async function readExternalPluginThemeConfig(
  adapter: VaultFileSystemAdapter,
  pluginId: string
): Promise<PluginThemeConfig> {
  const path = `${VAULT_PLUGINS_DIR}/${pluginId}/theme.json`;
  if (!(await adapter.exists(path))) {
    return { variables: {}, customCss: '' };
  }
  try {
    const parsed = JSON.parse(await adapter.readTextFile(path)) as Partial<PluginThemeConfig>;
    return {
      variables:
        parsed.variables && typeof parsed.variables === 'object' ? { ...parsed.variables } : {},
      customCss: typeof parsed.customCss === 'string' ? parsed.customCss : '',
    };
  } catch {
    return { variables: {}, customCss: '' };
  }
}

/**
 * Persists an External plugin's scoped style overrides (`theme.json`).
 *
 * @param  adapter
 *         Active Vault filesystem adapter.
 * @param  pluginId
 *         External plugin identifier.
 * @param  config
 *         Updated {@link PluginThemeConfig}.
 */
export async function writeExternalPluginThemeConfig(
  adapter: VaultFileSystemAdapter,
  pluginId: string,
  config: PluginThemeConfig
): Promise<void> {
  await adapter.writeTextFile(
    `${VAULT_PLUGINS_DIR}/${pluginId}/theme.json`,
    JSON.stringify(config, null, 2)
  );
}
