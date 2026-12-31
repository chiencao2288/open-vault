import { acceptHMRUpdate, defineStore } from 'pinia';
import { computed, ref } from 'vue';
import type {
  CommandItem,
  InstalledPluginRecord,
  PluginActionBarItem,
  PluginFileViewRegistration,
  PluginPermission,
  PluginRibbonAction,
  PluginSettingsTabRegistration,
  PluginStatusBarItem,
  PluginThemeConfig,
  PluginViewRegistration,
  VaultConfigFile,
} from '../types';
import {
  extractClaimedExtensionsFromCode,
  findExtensionConflict,
} from '../lib/plugins/extensionConflicts';
import { fetchPluginFromGitRepo } from '../lib/plugins/gitFetcher';
import { parsePluginManifest } from '../lib/plugins/manifest';
import { PluginRuntime, type PluginHostBridge } from '../lib/plugins/runtime';
import { extractPluginZip } from '../lib/plugins/zipExtractor';
import { VAULT_SHELL_DIR } from '../lib/vault/constants';
import type { VaultFileSystemAdapter } from '../lib/vault/types';

const PLUGINS_ROOT = `${VAULT_SHELL_DIR}/plugins`;

/**
 * Pinia store managing installed Vault plugins, sandboxed {@link PluginRuntime}
 * execution, per-plugin data/theme storage, and reactive plugin UI registries.
 */
export const usePluginsStore = defineStore('plugins', () => {
  const plugins = ref<InstalledPluginRecord[]>([]);
  const registryVersion = ref<number>(0);

  let runtime: PluginRuntime | null = null;
  const cachedStylesCss = new Map<string, string>();
  const cachedClaimedExtensions = new Map<string, string[]>();

  async function collectInstalledExtensionOwners(
    adapter: VaultFileSystemAdapter,
    excludePluginId?: string
  ): Promise<Array<{ pluginId: string; pluginName: string; extensions: string[] }>> {
    const owners: Array<{ pluginId: string; pluginName: string; extensions: string[] }> = [];
    for (const p of plugins.value) {
      if (excludePluginId && p.manifest.id === excludePluginId) continue;
      let exts = cachedClaimedExtensions.get(p.manifest.id);
      if (!exts) {
        try {
          const code = await adapter.readTextFile(`${PLUGINS_ROOT}/${p.manifest.id}/${p.manifest.main}`);
          exts = extractClaimedExtensionsFromCode(code);
        } catch {
          exts = [];
        }
        cachedClaimedExtensions.set(p.manifest.id, exts);
      }
      if (exts.length > 0) {
        owners.push({
          pluginId: p.manifest.id,
          pluginName: p.manifest.name,
          extensions: exts,
        });
      }
    }
    return owners;
  }

  async function assertNoInstallExtensionConflict(
    adapter: VaultFileSystemAdapter,
    pluginId: string,
    mainJs: string
  ): Promise<string[]> {
    const claimed = extractClaimedExtensionsFromCode(mainJs);
    if (claimed.length === 0) return [];
    const owners = await collectInstalledExtensionOwners(adapter, pluginId);
    const conflict = findExtensionConflict(claimed, owners, pluginId);
    if (conflict) {
      throw new Error(
        `Không thể cài đặt vì đuôi tệp "${conflict.extension}" đã thuộc về plugin "${conflict.pluginName}". Chỉ một plugin được đăng ký mỗi định dạng tệp.`
      );
    }
    return claimed;
  }

  /**
   * Initializes the sandboxed {@link PluginRuntime} with callbacks from host stores.
   *
   * @param bridge - Host store bridge callbacks.
   */
  function bindHostBridge(bridge: Omit<PluginHostBridge, 'onRegistryChanged' | 'getPluginData'>): void {
    if (runtime) return;
    runtime = new PluginRuntime({
      ...bridge,
      getPluginData: (pluginId) => {
        const rec = plugins.value.find((p) => p.manifest.id === pluginId);
        return rec ? { ...rec.data } : {};
      },
      onRegistryChanged: () => {
        registryVersion.value++;
      },
    });
  }

  const activePlugins = computed(() => plugins.value.filter((p) => p.enabled));

  const pluginCommands = computed<CommandItem[]>(() => {
    void registryVersion.value;
    return runtime ? runtime.getPluginCommands() : [];
  });

  const pluginRibbonActions = computed<PluginRibbonAction[]>(() => {
    void registryVersion.value;
    return runtime ? runtime.getRibbonActions() : [];
  });

  const pluginStatusBarItems = computed<PluginStatusBarItem[]>(() => {
    void registryVersion.value;
    return runtime ? runtime.getStatusBarItems() : [];
  });

  const pluginActionBarItems = computed<PluginActionBarItem[]>(() => {
    void registryVersion.value;
    return runtime ? runtime.getActionBarItems() : [];
  });

  /**
   * Returns plugin-registered editor action bar items matching `fileName`.
   *
   * @param fileName - Active file name (used for optional extension filtering).
   * @returns Ordered array of {@link PluginActionBarItem} entries.
   */
  function getActionBarItemsForFilename(fileName?: string): PluginActionBarItem[] {
    void registryVersion.value;
    return runtime ? runtime.getActionBarItems(fileName) : [];
  }

  /**
   * Returns plugin-provided file viewers registered for `fileName`.
   *
   * @param fileName - File name to match against registered extensions.
   * @returns Matching {@link PluginFileViewRegistration} entries.
   */
  function getFileViewsForFilename(fileName: string): PluginFileViewRegistration[] {
    void registryVersion.value;
    return runtime ? runtime.getFileViewsForFilename(fileName) : [];
  }

  /**
   * Looks up a plugin-registered workspace view (virtual tab renderer).
   *
   * @param pluginId - Owning plugin identifier.
   * @param viewId - Plugin-local view identifier.
   * @returns Matching {@link PluginViewRegistration} or `undefined`.
   */
  function getPluginView(pluginId: string, viewId: string): PluginViewRegistration | undefined {
    void registryVersion.value;
    return runtime ? runtime.getPluginView(pluginId, viewId) : undefined;
  }

  /**
   * Returns a plugin's custom settings tab registration, if present.
   *
   * @param pluginId - Target plugin identifier.
   * @returns Registered {@link PluginSettingsTabRegistration} or `undefined`.
   */
  function getSettingsTab(pluginId: string): PluginSettingsTabRegistration | undefined {
    void registryVersion.value;
    return runtime ? runtime.getSettingsTab(pluginId) : undefined;
  }

  async function readPluginThemeConfig(
    adapter: VaultFileSystemAdapter,
    pluginId: string
  ): Promise<PluginThemeConfig> {
    const themePath = `${PLUGINS_ROOT}/${pluginId}/theme.json`;
    if (!(await adapter.exists(themePath))) {
      return { variables: {}, customCss: '' };
    }
    try {
      const parsed = JSON.parse(await adapter.readTextFile(themePath)) as Partial<PluginThemeConfig>;
      return {
        variables:
          parsed.variables && typeof parsed.variables === 'object' ? { ...parsed.variables } : {},
        customCss: typeof parsed.customCss === 'string' ? parsed.customCss : '',
      };
    } catch {
      return { variables: {}, customCss: '' };
    }
  }

  async function readPluginData(
    adapter: VaultFileSystemAdapter,
    pluginId: string
  ): Promise<Record<string, unknown>> {
    const dataPath = `${PLUGINS_ROOT}/${pluginId}/data.json`;
    if (!(await adapter.exists(dataPath))) return {};
    try {
      const parsed = JSON.parse(await adapter.readTextFile(dataPath));
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }

  async function readPluginStyles(
    adapter: VaultFileSystemAdapter,
    pluginId: string,
    stylesFileName?: string
  ): Promise<string> {
    const file = stylesFileName || 'styles.css';
    const stylesPath = `${PLUGINS_ROOT}/${pluginId}/${file}`;
    if (!(await adapter.exists(stylesPath))) return '';
    try {
      return await adapter.readTextFile(stylesPath);
    } catch {
      return '';
    }
  }

  /**
   * Scans `.vaultshell/plugins/` in the active Vault, hydrates records from `config.json`,
   * and activates enabled plugins whose required permissions are satisfied.
   *
   * @param adapter - Active Vault filesystem adapter.
   * @param configPlugins - Plugin enablement and permission map from Vault config.
   */
  async function loadFromVault(
    adapter: VaultFileSystemAdapter,
    configPlugins: VaultConfigFile['plugins']
  ): Promise<void> {
    if (runtime) {
      await runtime.deactivateAll();
    }
    cachedStylesCss.clear();
    cachedClaimedExtensions.clear();

    const entries = await adapter.listDirectoryEntries(PLUGINS_ROOT);
    const records: InstalledPluginRecord[] = [];

    for (const entry of entries) {
      if (entry.kind !== 'directory') continue;
      const manifestPath = `${PLUGINS_ROOT}/${entry.name}/manifest.json`;
      if (!(await adapter.exists(manifestPath))) continue;
      try {
        const manifestRaw = await adapter.readTextFile(manifestPath);
        const manifest = parsePluginManifest(manifestRaw);
        const saved = configPlugins[manifest.id];
        const [data, themeConfig, stylesCss] = await Promise.all([
          readPluginData(adapter, manifest.id),
          readPluginThemeConfig(adapter, manifest.id),
          readPluginStyles(adapter, manifest.id, manifest.styles),
        ]);

        cachedStylesCss.set(manifest.id, stylesCss);

        records.push({
          manifest,
          enabled: Boolean(saved?.enabled),
          grantedPermissions: Array.isArray(saved?.grantedPermissions)
            ? [...saved.grantedPermissions]
            : [],
          status: 'idle',
          hasStyles: stylesCss.trim().length > 0,
          data,
          themeConfig,
        });
      } catch (err) {
        console.warn(`[PluginsStore] Skipping invalid plugin "${entry.name}":`, err);
      }
    }

    plugins.value = records.sort((a, b) => a.manifest.name.localeCompare(b.manifest.name, 'vi'));

    for (const rec of plugins.value) {
      if (rec.enabled) {
        try {
          await startPlugin(adapter, rec.manifest.id);
        } catch (err) {
          console.warn(`[PluginsStore] Failed starting "${rec.manifest.id}":`, err);
        }
      }
    }
  }

  /**
   * Starts (or restarts) a single installed plugin inside {@link PluginRuntime}.
   *
   * @param adapter - Active Vault filesystem adapter.
   * @param pluginId - Target plugin identifier.
   */
  async function startPlugin(adapter: VaultFileSystemAdapter, pluginId: string): Promise<void> {
    const rec = plugins.value.find((p) => p.manifest.id === pluginId);
    if (!rec || !runtime) return;

    try {
      const mainPath = `${PLUGINS_ROOT}/${pluginId}/${rec.manifest.main}`;
      const mainJs = await adapter.readTextFile(mainPath);
      const baseStyles = await readPluginStyles(adapter, pluginId, rec.manifest.styles);
      cachedStylesCss.set(pluginId, baseStyles);
      rec.hasStyles = baseStyles.trim().length > 0;

      await runtime.activatePlugin(
        rec.manifest,
        rec.grantedPermissions,
        mainJs,
        baseStyles,
        rec.themeConfig
      );
      rec.enabled = true;
      rec.status = 'active';
      rec.errorMessage = undefined;
    } catch (err) {
      rec.status = 'error';
      rec.errorMessage = err instanceof Error ? err.message : String(err);
      throw err;
    }
  }

  /**
   * Deactivates a running plugin and marks it idle.
   *
   * @param pluginId - Target plugin identifier.
   */
  async function stopPlugin(pluginId: string): Promise<void> {
    if (runtime) {
      await runtime.deactivatePlugin(pluginId);
    }
    const rec = plugins.value.find((p) => p.manifest.id === pluginId);
    if (rec) {
      rec.enabled = false;
      rec.status = 'idle';
      rec.errorMessage = undefined;
    }
  }

  /**
   * Installs a plugin bundle (`manifest.json`, `main.js`, optional `styles.css`)
   * into `.vaultshell/plugins/<id>/` in the active Vault.
   *
   * @param adapter - Active Vault filesystem adapter.
   * @param bundle - Plugin source bundle files.
   * @returns Newly installed {@link InstalledPluginRecord}.
   */
  async function installPluginBundle(
    adapter: VaultFileSystemAdapter,
    bundle: { manifestJson: string; mainJs: string; stylesCss?: string }
  ): Promise<InstalledPluginRecord> {
    const manifest = parsePluginManifest(bundle.manifestJson);
    const claimedExtensions = await assertNoInstallExtensionConflict(
      adapter,
      manifest.id,
      bundle.mainJs
    );
    const dir = `${PLUGINS_ROOT}/${manifest.id}`;
    await adapter.createDirectory(dir);
    await adapter.writeTextFile(`${dir}/manifest.json`, JSON.stringify(manifest, null, 2));
    await adapter.writeTextFile(`${dir}/${manifest.main}`, bundle.mainJs);

    const stylesText = bundle.stylesCss ?? '';
    if (stylesText.trim()) {
      await adapter.writeTextFile(`${dir}/${manifest.styles || 'styles.css'}`, stylesText);
    }

    cachedStylesCss.set(manifest.id, stylesText);
    cachedClaimedExtensions.set(manifest.id, claimedExtensions);

    const existingIdx = plugins.value.findIndex((p) => p.manifest.id === manifest.id);
    const record: InstalledPluginRecord = {
      manifest,
      enabled: false,
      grantedPermissions: [],
      status: 'idle',
      hasStyles: stylesText.trim().length > 0,
      data: existingIdx >= 0 ? plugins.value[existingIdx].data : {},
      themeConfig:
        existingIdx >= 0
          ? plugins.value[existingIdx].themeConfig
          : { variables: {}, customCss: '' },
    };

    if (existingIdx >= 0) {
      if (runtime) await runtime.deactivatePlugin(manifest.id);
      plugins.value.splice(existingIdx, 1, record);
    } else {
      plugins.value.push(record);
      plugins.value.sort((a, b) => a.manifest.name.localeCompare(b.manifest.name, 'vi'));
    }

    return record;
  }

  /**
   * Extracts a `.zip` plugin package directly into `.vaultshell/plugins/<id>/` in the active Vault.
   *
   * @param adapter - Active Vault filesystem adapter.
   * @param zipData - Raw `.zip` archive bytes.
   * @returns Newly installed {@link InstalledPluginRecord}.
   */
  async function installPluginFromZip(
    adapter: VaultFileSystemAdapter,
    zipData: ArrayBuffer | Uint8Array
  ): Promise<InstalledPluginRecord> {
    const { manifest, files, stylesCss } = await extractPluginZip(zipData);
    const mainRel = manifest.main.replace(/^\/+/, '');
    const mainBytes = files.get(mainRel);
    const mainText = mainBytes ? new TextDecoder('utf-8').decode(mainBytes) : '';
    const claimedExtensions = await assertNoInstallExtensionConflict(
      adapter,
      manifest.id,
      mainText
    );
    const dir = `${PLUGINS_ROOT}/${manifest.id}`;
    await adapter.createDirectory(dir);

    for (const [relPath, bytes] of files.entries()) {
      if (relPath === 'manifest.json') continue;
      await adapter.writeBinaryFile(`${dir}/${relPath}`, bytes);
    }
    await adapter.writeTextFile(`${dir}/manifest.json`, JSON.stringify(manifest, null, 2));

    cachedStylesCss.set(manifest.id, stylesCss);
    cachedClaimedExtensions.set(manifest.id, claimedExtensions);

    const existingIdx = plugins.value.findIndex((p) => p.manifest.id === manifest.id);
    const record: InstalledPluginRecord = {
      manifest,
      enabled: false,
      grantedPermissions: [],
      status: 'idle',
      hasStyles: stylesCss.trim().length > 0,
      data: existingIdx >= 0 ? plugins.value[existingIdx].data : {},
      themeConfig:
        existingIdx >= 0
          ? plugins.value[existingIdx].themeConfig
          : { variables: {}, customCss: '' },
    };

    if (existingIdx >= 0) {
      if (runtime) await runtime.deactivatePlugin(manifest.id);
      plugins.value.splice(existingIdx, 1, record);
    } else {
      plugins.value.push(record);
      plugins.value.sort((a, b) => a.manifest.name.localeCompare(b.manifest.name, 'vi'));
    }

    return record;
  }

  /**
   * Downloads and installs a plugin directly from a GitHub or GitLab repository.
   *
   * @param adapter - Active Vault filesystem adapter.
   * @param repoUrl - Git repository URL or `owner/repo` shorthand.
   * @param ref - Optional branch/tag ref.
   * @returns Newly installed {@link InstalledPluginRecord}.
   */
  async function installFromGit(
    adapter: VaultFileSystemAdapter,
    repoUrl: string,
    ref?: string
  ): Promise<InstalledPluginRecord> {
    const bundle = await fetchPluginFromGitRepo(repoUrl, ref);
    return installPluginBundle(adapter, bundle);
  }

  /**
   * Persists updated plugin `data.json` into the Vault and updates reactive state.
   *
   * @param adapter - Active Vault filesystem adapter.
   * @param pluginId - Target plugin identifier.
   * @param nextData - Replacement key-value data object.
   */
  async function savePluginData(
    adapter: VaultFileSystemAdapter,
    pluginId: string,
    nextData: Record<string, unknown>
  ): Promise<void> {
    await adapter.writeTextFile(
      `${PLUGINS_ROOT}/${pluginId}/data.json`,
      JSON.stringify(nextData, null, 2)
    );
    const rec = plugins.value.find((p) => p.manifest.id === pluginId);
    if (rec) {
      rec.data = { ...nextData };
    }
  }

  /**
   * Persists per-plugin theme token overrides and custom CSS, updating Shadow DOM hosts live.
   *
   * @param adapter - Active Vault filesystem adapter.
   * @param pluginId - Target plugin identifier.
   * @param nextThemeConfig - Updated {@link PluginThemeConfig}.
   */
  async function savePluginThemeConfig(
    adapter: VaultFileSystemAdapter,
    pluginId: string,
    nextThemeConfig: PluginThemeConfig
  ): Promise<void> {
    await adapter.writeTextFile(
      `${PLUGINS_ROOT}/${pluginId}/theme.json`,
      JSON.stringify(nextThemeConfig, null, 2)
    );
    const rec = plugins.value.find((p) => p.manifest.id === pluginId);
    if (rec) {
      rec.themeConfig = {
        variables: { ...nextThemeConfig.variables },
        customCss: nextThemeConfig.customCss,
      };
      if (rec.enabled && runtime && rec.grantedPermissions.includes('theme:css')) {
        runtime.updatePluginStyles(pluginId, cachedStylesCss.get(pluginId) ?? '', rec.themeConfig);
      }
    }
  }

  /**
   * Updates the granted permission list on a plugin record.
   *
   * @param pluginId - Target plugin identifier.
   * @param granted - Approved permission list.
   */
  function setGrantedPermissions(pluginId: string, granted: PluginPermission[]): void {
    const rec = plugins.value.find((p) => p.manifest.id === pluginId);
    if (rec) {
      rec.grantedPermissions = [...granted];
    }
  }

  /**
   * Deactivates and deletes a plugin folder from the Vault.
   *
   * @param adapter - Active Vault filesystem adapter.
   * @param pluginId - Target plugin identifier.
   */
  async function uninstallPlugin(adapter: VaultFileSystemAdapter, pluginId: string): Promise<void> {
    await stopPlugin(pluginId);
    await adapter.deleteEntry(`${PLUGINS_ROOT}/${pluginId}`);
    cachedStylesCss.delete(pluginId);
    cachedClaimedExtensions.delete(pluginId);
    plugins.value = plugins.value.filter((p) => p.manifest.id !== pluginId);
  }

  /**
   * Serializes current plugin enablement and granted permissions for `.vaultshell/config.json`.
   *
   * @returns Plugin config record map.
   */
  function exportConfigSnapshot(): VaultConfigFile['plugins'] {
    const out: VaultConfigFile['plugins'] = {};
    for (const p of plugins.value) {
      out[p.manifest.id] = {
        enabled: p.enabled,
        grantedPermissions: [...p.grantedPermissions],
      };
    }
    return out;
  }

  /** Deactivates all active plugins and clears in-memory plugin records. */
  async function teardownAll(): Promise<void> {
    if (runtime) {
      await runtime.deactivateAll();
    }
    cachedStylesCss.clear();
    cachedClaimedExtensions.clear();
    plugins.value = [];
  }

  return {
    plugins,
    activePlugins,
    pluginCommands,
    pluginRibbonActions,
    pluginActionBarItems,
    pluginStatusBarItems,
    registryVersion,
    bindHostBridge,
    getActionBarItemsForFilename,
    getFileViewsForFilename,
    getPluginView,
    getSettingsTab,
    loadFromVault,
    startPlugin,
    stopPlugin,
    installPluginBundle,
    installPluginFromZip,
    installFromGit,
    savePluginData,
    savePluginThemeConfig,
    setGrantedPermissions,
    uninstallPlugin,
    exportConfigSnapshot,
    teardownAll,
  };
});

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(usePluginsStore, import.meta.hot));
}
