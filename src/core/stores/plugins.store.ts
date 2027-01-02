import { acceptHMRUpdate, defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { pluginKernel, type KernelHostBridge } from '../kernel/pluginKernel';
import { providerBroker } from '../kernel/providerBroker';
import {
  readBuiltinPluginData,
  readExternalPluginData,
  readExternalPluginThemeConfig,
  VAULT_PLUGINS_DIR,
  writeBuiltinPluginData,
  writeExternalPluginData,
  writeExternalPluginThemeConfig,
} from '../kernel/storageService';
import {
  extractClaimedExtensionsFromCode,
  findExtensionConflict,
} from '../sandbox/extensionConflicts';
import { parsePluginManifest } from '../sandbox/manifest';
import type {
  BuiltinPluginDefinition,
  BuiltinPluginState,
  InstalledPluginRecord,
  PluginManifest,
  PluginPermission,
  PluginSettingsTabRegistration,
  PluginThemeConfig,
  ProviderBindingMap,
  VaultConfigFile,
} from '../types';
import type { VaultFileSystemAdapter } from '../vault/types';
import { useShellStore } from './shell.store';

/**
 * Staged External plugin package ready for user confirmation (`Hủy / Áp dụng`)
 * before a single byte is written into `.vaultshell/plugins/`.
 */
export interface StagedPluginPackage {
  manifest: PluginManifest;
  mainJs: string;
  stylesCss: string;
  /** Optional multi-file payload (populated when staging from a `.zip` archive). */
  extraFiles?: Map<string, Uint8Array>;
  claimedExtensions: string[];
}

/**
 * Pinia store coordinating both **Built-in Plugins** and **External Sandboxed Plugins**
 * through the {@link pluginKernel}, {@link providerBroker}, and Vault persistence.
 */
export const usePluginsStore = defineStore('core-plugins', () => {
  const builtinPlugins = ref<BuiltinPluginState[]>([]);
  const externalPlugins = ref<InstalledPluginRecord[]>([]);
  const registryVersion = ref<number>(0);

  const cachedStylesCss = new Map<string, string>();
  const cachedClaimedExtensions = new Map<string, string[]>();
  const pluginOps = new Map<string, Promise<unknown>>();

  /**
   * Serializes rapid enable/disable/install/uninstall/reload operations per plugin ID
   * so interleaved async calls never leave store flags out of sync with the kernel.
   */
  async function runPluginOp<T>(pluginId: string, fn: () => Promise<T>): Promise<T> {
    const prev = pluginOps.get(pluginId) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(fn);
    pluginOps.set(pluginId, next);
    try {
      return await next;
    } finally {
      if (pluginOps.get(pluginId) === next) {
        pluginOps.delete(pluginId);
      }
    }
  }

  /**
   * Registers a Built-in plugin definition (called during bootstrap before mounting Vaults).
   *
   * @param  def
   *         Static {@link BuiltinPluginDefinition}.
   */
  function registerBuiltinPlugin(def: BuiltinPluginDefinition): void {
    pluginKernel.registerBuiltinDefinition(def);
    if (!builtinPlugins.value.some((b) => b.definition.id === def.id)) {
      builtinPlugins.value.push({
        definition: def,
        enabled: def.defaultEnabled,
        status: 'idle',
        data: {},
      });
    }
  }

  /**
   * Binds host store callbacks into {@link pluginKernel}.
   *
   * @param  bridge
   *         Host bridge callbacks (excluding `getPluginData` and `onRegistryChanged`).
   */
  function bindHostBridge(
    bridge: Omit<KernelHostBridge, 'onRegistryChanged' | 'getPluginData' | 'openPluginSettings'> & {
      openPluginSettings?: (pluginId: string) => void;
    }
  ): void {
    const shell = useShellStore();
    pluginKernel.bindHostBridge({
      openPluginSettings: (pluginId) => {
        shell.openSettings(`plugin:${pluginId}`);
      },
      ...bridge,
      getPluginData: (pluginId) => {
        const ext = externalPlugins.value.find((p) => p.manifest.id === pluginId);
        if (ext) return { ...ext.data };
        const built = builtinPlugins.value.find((b) => b.definition.id === pluginId);
        return built ? { ...built.data } : {};
      },
      onRegistryChanged: () => {
        registryVersion.value++;
      },
    });
  }

  const activeExternalPlugins = computed(() => externalPlugins.value.filter((p) => p.enabled));
  const activeBuiltinPlugins = computed(() => builtinPlugins.value.filter((b) => b.enabled));

  /**
   * Active plugins (Built-in or External) that expose configurable Settings or
   * declare Provider consumer requests — shown in the Settings sidebar under **Plugin**.
   */
  const configurableActivePlugins = computed<
    Array<{ id: string; name: string; isBuiltin: boolean }>
  >(() => {
    void registryVersion.value;
    const out: Array<{ id: string; name: string; isBuiltin: boolean }> = [];
    for (const b of activeBuiltinPlugins.value) {
      const hasSettings = Boolean(
        b.definition.settingsComponent ||
          (b.definition.settingsFields && b.definition.settingsFields.length > 0) ||
          (b.definition.providers?.request && b.definition.providers.request.length > 0)
      );
      if (hasSettings) {
        out.push({ id: b.definition.id, name: b.definition.nameKey, isBuiltin: true });
      }
    }
    for (const p of activeExternalPlugins.value) {
      out.push({ id: p.manifest.id, name: p.manifest.name, isBuiltin: false });
    }
    return out;
  });

  /** Returns an External plugin's registered Settings tab descriptor, if any. */
  function getExternalSettingsTab(pluginId: string): PluginSettingsTabRegistration | undefined {
    void registryVersion.value;
    return pluginKernel.getExternalSettingsTab(pluginId);
  }

  async function readExternalStyles(
    adapter: VaultFileSystemAdapter,
    pluginId: string,
    stylesFileName?: string
  ): Promise<string> {
    const file = stylesFileName || 'styles.css';
    const stylesPath = `${VAULT_PLUGINS_DIR}/${pluginId}/${file}`;
    if (!(await adapter.exists(stylesPath))) return '';
    try {
      return await adapter.readTextFile(stylesPath);
    } catch {
      return '';
    }
  }

  async function collectInstalledExtensionOwners(
    adapter: VaultFileSystemAdapter,
    excludePluginId?: string
  ): Promise<Array<{ pluginId: string; pluginName: string; extensions: string[] }>> {
    const owners: Array<{ pluginId: string; pluginName: string; extensions: string[] }> = [];
    for (const p of externalPlugins.value) {
      if (excludePluginId && p.manifest.id === excludePluginId) continue;
      let exts = cachedClaimedExtensions.get(p.manifest.id);
      if (!exts) {
        try {
          const code = await adapter.readTextFile(
            `${VAULT_PLUGINS_DIR}/${p.manifest.id}/${p.manifest.main}`
          );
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
        `Extension "${conflict.extension}" is already owned by external plugin "${conflict.pluginName}".`
      );
    }
    return claimed;
  }

  // ==========================================================================
  // Vault Load & Lifecycle
  // ==========================================================================

  /**
   * Loads Built-in plugin enablement, External plugin directories, and Provider bindings
   * from the active Vault and starts all enabled plugins cleanly.
   *
   * @param  adapter
   *         Active Vault filesystem adapter.
   * @param  config
   *         Parsed {@link VaultConfigFile} from `.vaultshell/config.json`.
   */
  async function loadFromVault(
    adapter: VaultFileSystemAdapter,
    config: VaultConfigFile
  ): Promise<void> {
    await pluginKernel.deactivateAll();
    cachedStylesCss.clear();
    cachedClaimedExtensions.clear();

    // Hydrate provider bindings from both per-plugin config and legacy flat map
    const hydratedBindings: ProviderBindingMap = { ...(config.providerBindings || {}) };
    if (config.builtins) {
      for (const [id, entry] of Object.entries(config.builtins)) {
        if (entry.providerBindings) {
          hydratedBindings[id] = { ...entry.providerBindings };
        }
      }
    }
    for (const [id, entry] of Object.entries(config.plugins || {})) {
      if (entry.providerBindings) {
        hydratedBindings[id] = { ...entry.providerBindings };
      }
    }
    providerBroker.hydrateBindings(hydratedBindings);

    // 1. Hydrate Built-in plugin persisted data in parallel, then activate in deterministic order
    const builtinDataList = await Promise.all(
      builtinPlugins.value.map((state) => readBuiltinPluginData(adapter, state.definition.id))
    );
    for (let i = 0; i < builtinPlugins.value.length; i++) {
      const state = builtinPlugins.value[i];
      const saved = config.builtins?.[state.definition.id];
      state.enabled =
        saved !== undefined ? Boolean(saved.enabled) : state.definition.defaultEnabled;
      state.status = 'idle';
      state.errorMessage = undefined;
      state.data = builtinDataList[i];
    }

    for (const state of builtinPlugins.value) {
      if (state.enabled) {
        try {
          await startBuiltin(state.definition.id);
        } catch (err) {
          console.warn(`[PluginsStore] Failed starting built-in "${state.definition.id}":`, err);
        }
      }
    }

    // 2. Scan & hydrate External plugins from `.openvault/plugins/` in parallel
    const entries = await adapter.listDirectoryEntries(VAULT_PLUGINS_DIR);
    const dirEntries = entries.filter((entry) => entry.kind === 'directory');
    const hydratedRecords = await Promise.all(
      dirEntries.map(async (entry): Promise<InstalledPluginRecord | null> => {
        const manifestPath = `${VAULT_PLUGINS_DIR}/${entry.name}/manifest.json`;
        if (!(await adapter.exists(manifestPath))) return null;
        try {
          const manifestRaw = await adapter.readTextFile(manifestPath);
          const manifest = parsePluginManifest(manifestRaw);
          const saved = config.plugins?.[manifest.id];
          const [data, themeConfig, stylesCss] = await Promise.all([
            readExternalPluginData(adapter, manifest.id),
            readExternalPluginThemeConfig(adapter, manifest.id),
            readExternalStyles(adapter, manifest.id, manifest.styles),
          ]);
          if (stylesCss.trim().length > 0) {
            cachedStylesCss.set(manifest.id, stylesCss);
          }

          return {
            manifest,
            enabled: Boolean(saved?.enabled),
            grantedPermissions: Array.isArray(saved?.grantedPermissions)
              ? [...saved.grantedPermissions]
              : [],
            status: 'idle',
            hasStyles: stylesCss.trim().length > 0,
            data,
            themeConfig,
          };
        } catch (err) {
          console.warn(`[PluginsStore] Skipping invalid plugin "${entry.name}":`, err);
          return null;
        }
      })
    );

    const records = hydratedRecords.filter((rec): rec is InstalledPluginRecord => rec !== null);

    externalPlugins.value = records.sort((a, b) =>
      a.manifest.name.localeCompare(b.manifest.name, 'vi')
    );

    // Start External plugins in two parallel waves: provider exporters first so consumers bind cleanly
    const enabledExternals = externalPlugins.value.filter((rec) => rec.enabled);
    const providerExporters = enabledExternals.filter(
      (rec) => Boolean(rec.manifest.providers?.export?.length)
    );
    const regularExternals = enabledExternals.filter(
      (rec) => !rec.manifest.providers?.export?.length
    );

    if (providerExporters.length > 0) {
      await Promise.allSettled(
        providerExporters.map((rec) =>
          startExternalPlugin(adapter, rec.manifest.id).catch((err) => {
            console.warn(`[PluginsStore] Failed starting external "${rec.manifest.id}":`, err);
          })
        )
      );
    }

    if (regularExternals.length > 0) {
      await Promise.allSettled(
        regularExternals.map((rec) =>
          startExternalPlugin(adapter, rec.manifest.id).catch((err) => {
            console.warn(`[PluginsStore] Failed starting external "${rec.manifest.id}":`, err);
          })
        )
      );
    }
  }

  async function startBuiltinUnlocked(pluginId: string): Promise<void> {
    const state = builtinPlugins.value.find((b) => b.definition.id === pluginId);
    if (!state) return;
    try {
      await pluginKernel.activateBuiltin(pluginId);
      state.enabled = true;
      state.status = 'active';
      state.errorMessage = undefined;
    } catch (err) {
      state.enabled = false;
      state.status = 'error';
      state.errorMessage = err instanceof Error ? err.message : String(err);
      throw err;
    }
  }

  /** Activates a Built-in plugin by ID (serialized per plugin ID). */
  function startBuiltin(pluginId: string): Promise<void> {
    return runPluginOp(pluginId, () => startBuiltinUnlocked(pluginId));
  }

  /** Deactivates a Built-in plugin by ID (serialized per plugin ID). */
  function stopBuiltin(pluginId: string): Promise<void> {
    return runPluginOp(pluginId, async () => {
      await pluginKernel.deactivateBuiltin(pluginId);
      const state = builtinPlugins.value.find((b) => b.definition.id === pluginId);
      if (state) {
        state.enabled = false;
        state.status = 'idle';
        state.errorMessage = undefined;
      }
    });
  }

  async function startExternalPluginUnlocked(
    adapter: VaultFileSystemAdapter,
    pluginId: string
  ): Promise<void> {
    const rec = externalPlugins.value.find((p) => p.manifest.id === pluginId);
    if (!rec) return;

    try {
      const mainPath = `${VAULT_PLUGINS_DIR}/${pluginId}/${rec.manifest.main}`;
      const mainJs = await adapter.readTextFile(mainPath);
      const baseStyles = await readExternalStyles(adapter, pluginId, rec.manifest.styles);
      cachedStylesCss.set(pluginId, baseStyles);
      rec.hasStyles = baseStyles.trim().length > 0;

      await pluginKernel.activateExternalPlugin(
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
      rec.enabled = false;
      rec.status = 'error';
      rec.errorMessage = err instanceof Error ? err.message : String(err);
      throw err;
    }
  }

  /** Starts (or restarts) an installed External plugin inside the sandbox (serialized per plugin ID). */
  function startExternalPlugin(
    adapter: VaultFileSystemAdapter,
    pluginId: string
  ): Promise<void> {
    return runPluginOp(pluginId, () => startExternalPluginUnlocked(adapter, pluginId));
  }

  async function stopExternalPluginUnlocked(pluginId: string): Promise<void> {
    await pluginKernel.deactivateExternalPlugin(pluginId);
    const rec = externalPlugins.value.find((p) => p.manifest.id === pluginId);
    if (rec) {
      rec.enabled = false;
      rec.status = 'idle';
      rec.errorMessage = undefined;
    }
  }

  /** Deactivates a running External plugin and marks it idle (serialized per plugin ID). */
  function stopExternalPlugin(pluginId: string): Promise<void> {
    return runPluginOp(pluginId, () => stopExternalPluginUnlocked(pluginId));
  }

  // ==========================================================================
  // Staged 1-Step Install Flow (Zero Junk Files on Cancel)
  // ==========================================================================

  /**
   * Unpacks and validates a `.zip` plugin package IN MEMORY without writing to disk,
   * ready for the 1-step `Hủy / Áp dụng` confirmation dialog.
   */
  async function stagePluginFromZip(
    adapter: VaultFileSystemAdapter,
    zipData: ArrayBuffer | Uint8Array
  ): Promise<StagedPluginPackage> {
    const { extractPluginZip } = await import('../sandbox/zipExtractor');
    const extracted = await extractPluginZip(zipData);
    const claimedExtensions = await assertNoInstallExtensionConflict(
      adapter,
      extracted.manifest.id,
      extracted.mainJs
    );
    return {
      manifest: extracted.manifest,
      mainJs: extracted.mainJs,
      stylesCss: extracted.stylesCss,
      extraFiles: extracted.files,
      claimedExtensions,
    };
  }

  /**
   * Downloads and validates a GitHub/GitLab plugin IN MEMORY without writing to disk.
   */
  async function stagePluginFromGit(
    adapter: VaultFileSystemAdapter,
    repoUrl: string,
    ref?: string
  ): Promise<StagedPluginPackage> {
    const { fetchPluginFromGitRepo } = await import('../sandbox/gitInstaller');
    const bundle = await fetchPluginFromGitRepo(repoUrl, ref);
    const manifest = parsePluginManifest(bundle.manifestJson);
    const claimedExtensions = await assertNoInstallExtensionConflict(
      adapter,
      manifest.id,
      bundle.mainJs
    );
    return {
      manifest,
      mainJs: bundle.mainJs,
      stylesCss: bundle.stylesCss ?? '',
      claimedExtensions,
    };
  }

  /**
   * Validates an in-memory plugin bundle (from Store Catalog or Dev CLI) without writing to disk.
   */
  async function stagePluginBundle(
    adapter: VaultFileSystemAdapter,
    bundle: { manifestJson: string; mainJs: string; stylesCss?: string }
  ): Promise<StagedPluginPackage> {
    const manifest = parsePluginManifest(bundle.manifestJson);
    const claimedExtensions = await assertNoInstallExtensionConflict(
      adapter,
      manifest.id,
      bundle.mainJs
    );
    return {
      manifest,
      mainJs: bundle.mainJs,
      stylesCss: bundle.stylesCss ?? '',
      claimedExtensions,
    };
  }

  /**
   * Commits a user-approved {@link StagedPluginPackage} to `.vaultshell/plugins/<id>/`,
   * records its granted permissions & Provider bindings, and optionally starts it immediately.
   *
   * @param  adapter
   *         Active Vault filesystem adapter.
   * @param  staged
   *         Validated staged package.
   * @param  opts
   *         Approved permissions, provider bindings, and immediate activation flag.
   * @returns Newly installed {@link InstalledPluginRecord}.
   */
  function commitStagedPlugin(
    adapter: VaultFileSystemAdapter,
    staged: StagedPluginPackage,
    opts: {
      grantedPermissions: PluginPermission[];
      providerBindings?: Record<string, string | null>;
      autoStart?: boolean;
    }
  ): Promise<InstalledPluginRecord> {
    const { manifest } = staged;
    return runPluginOp(manifest.id, async () => {
      const dir = `${VAULT_PLUGINS_DIR}/${manifest.id}`;
      await adapter.createDirectory(dir);

      if (staged.extraFiles) {
        for (const [relPath, bytes] of staged.extraFiles.entries()) {
          if (relPath === 'manifest.json') continue;
          await adapter.writeBinaryFile(`${dir}/${relPath}`, bytes);
        }
      } else {
        await adapter.writeTextFile(`${dir}/${manifest.main}`, staged.mainJs);
        if (staged.stylesCss.trim()) {
          await adapter.writeTextFile(`${dir}/${manifest.styles || 'styles.css'}`, staged.stylesCss);
        }
      }

      await adapter.writeTextFile(`${dir}/manifest.json`, JSON.stringify(manifest, null, 2));

      cachedStylesCss.set(manifest.id, staged.stylesCss);
      cachedClaimedExtensions.set(manifest.id, staged.claimedExtensions);

      const existingIdx = externalPlugins.value.findIndex((p) => p.manifest.id === manifest.id);
      const prev = existingIdx >= 0 ? externalPlugins.value[existingIdx] : null;
      if (prev) {
        await pluginKernel.deactivateExternalPlugin(manifest.id);
      }

      const record: InstalledPluginRecord = {
        manifest,
        enabled: false,
        grantedPermissions: [...opts.grantedPermissions],
        status: 'idle',
        hasStyles: staged.stylesCss.trim().length > 0,
        data: prev ? prev.data : {},
        themeConfig: prev ? prev.themeConfig : { variables: {}, customCss: '' },
      };

      if (existingIdx >= 0) {
        externalPlugins.value.splice(existingIdx, 1, record);
      } else {
        externalPlugins.value.push(record);
        externalPlugins.value.sort((a, b) => a.manifest.name.localeCompare(b.manifest.name, 'vi'));
      }

      if (opts.providerBindings) {
        providerBroker.setPluginBindings(manifest.id, opts.providerBindings);
      }

      if (opts.autoStart !== false) {
        await startExternalPluginUnlocked(adapter, manifest.id);
      }

      return externalPlugins.value.find((p) => p.manifest.id === manifest.id) ?? record;
    });
  }

  /** Persists updated plugin data (supports both Built-in and External plugins). */
  async function savePluginData(
    adapter: VaultFileSystemAdapter,
    pluginId: string,
    nextData: Record<string, unknown>
  ): Promise<void> {
    const ext = externalPlugins.value.find((p) => p.manifest.id === pluginId);
    if (ext) {
      await writeExternalPluginData(adapter, pluginId, nextData);
      ext.data = { ...nextData };
      return;
    }
    const built = builtinPlugins.value.find((b) => b.definition.id === pluginId);
    if (built) {
      await writeBuiltinPluginData(adapter, pluginId, nextData);
      built.data = { ...nextData };
    }
  }

  /** Persists per-plugin theme config and updates isolated styles live. */
  async function saveExternalThemeConfig(
    adapter: VaultFileSystemAdapter,
    pluginId: string,
    nextThemeConfig: PluginThemeConfig
  ): Promise<void> {
    await writeExternalPluginThemeConfig(adapter, pluginId, nextThemeConfig);
    const rec = externalPlugins.value.find((p) => p.manifest.id === pluginId);
    if (rec) {
      rec.themeConfig = {
        variables: { ...nextThemeConfig.variables },
        customCss: nextThemeConfig.customCss,
      };
      if (rec.enabled && rec.grantedPermissions.includes('theme:css')) {
        pluginKernel.updateExternalPluginStyles(
          pluginId,
          cachedStylesCss.get(pluginId) ?? '',
          rec.themeConfig
        );
      }
    }
  }

  /** Updates the granted permission list on an External plugin record. */
  function setGrantedPermissions(pluginId: string, granted: PluginPermission[]): void {
    const rec = externalPlugins.value.find((p) => p.manifest.id === pluginId);
    if (rec) {
      rec.grantedPermissions = [...granted];
    }
  }

  /** Deactivates and deletes an External plugin folder from the Vault (serialized per plugin ID). */
  function uninstallExternalPlugin(
    adapter: VaultFileSystemAdapter,
    pluginId: string
  ): Promise<void> {
    return runPluginOp(pluginId, async () => {
      await stopExternalPluginUnlocked(pluginId);
      await adapter.deleteEntry(`${VAULT_PLUGINS_DIR}/${pluginId}`);
      cachedStylesCss.delete(pluginId);
      cachedClaimedExtensions.delete(pluginId);
      providerBroker.deletePluginBindings(pluginId);
      externalPlugins.value = externalPlugins.value.filter((p) => p.manifest.id !== pluginId);
    });
  }

  /** Hot-reloads a single External plugin from disk (Developer CLI support, serialized per plugin ID). */
  function reloadExternalPluginFromDisk(
    adapter: VaultFileSystemAdapter,
    pluginId: string
  ): Promise<InstalledPluginRecord> {
    return runPluginOp(pluginId, async () => {
      const dir = `${VAULT_PLUGINS_DIR}/${pluginId}`;
      const manifestPath = `${dir}/manifest.json`;
      if (!(await adapter.exists(manifestPath))) {
        throw new Error(`Plugin '${pluginId}' not found at ${manifestPath}`);
      }

      const manifest = parsePluginManifest(await adapter.readTextFile(manifestPath));
      const [data, themeConfig, stylesCss] = await Promise.all([
        readExternalPluginData(adapter, manifest.id),
        readExternalPluginThemeConfig(adapter, manifest.id),
        readExternalStyles(adapter, manifest.id, manifest.styles),
      ]);

      await pluginKernel.deactivateExternalPlugin(manifest.id);
      cachedStylesCss.set(manifest.id, stylesCss);

      const existingIdx = externalPlugins.value.findIndex((p) => p.manifest.id === manifest.id);
      const prev = existingIdx >= 0 ? externalPlugins.value[existingIdx] : null;
      const record: InstalledPluginRecord = {
        manifest,
        enabled: prev ? prev.enabled : false,
        grantedPermissions: prev ? [...prev.grantedPermissions] : [],
        status: 'idle',
        hasStyles: stylesCss.trim().length > 0,
        data,
        themeConfig,
      };

      if (existingIdx >= 0) {
        externalPlugins.value.splice(existingIdx, 1, record);
      } else {
        externalPlugins.value.push(record);
        externalPlugins.value.sort((a, b) => a.manifest.name.localeCompare(b.manifest.name, 'vi'));
      }

      if (record.enabled) {
        try {
          await startExternalPluginUnlocked(adapter, manifest.id);
        } catch {
          // Error captured on record
        }
      }

      return externalPlugins.value.find((p) => p.manifest.id === manifest.id) ?? record;
    });
  }

  /** Exports Built-in enablement + provider bindings for `.vaultshell/config.json`. */
  function exportBuiltinsConfigSnapshot(): NonNullable<VaultConfigFile['builtins']> {
    const out: NonNullable<VaultConfigFile['builtins']> = {};
    for (const b of builtinPlugins.value) {
      const bindings = providerBroker.getPluginBindings(b.definition.id);
      out[b.definition.id] = {
        enabled: b.enabled,
        ...(Object.keys(bindings).length > 0 ? { providerBindings: bindings } : {}),
      };
    }
    return out;
  }

  /** Exports External plugin enablement, granted permissions, and provider bindings. */
  function exportExternalConfigSnapshot(): VaultConfigFile['plugins'] {
    const out: VaultConfigFile['plugins'] = {};
    for (const p of externalPlugins.value) {
      const bindings = providerBroker.getPluginBindings(p.manifest.id);
      out[p.manifest.id] = {
        enabled: p.enabled,
        grantedPermissions: [...p.grantedPermissions],
        ...(Object.keys(bindings).length > 0 ? { providerBindings: bindings } : {}),
      };
    }
    return out;
  }

  /** Tears down all active Built-in and External plugins when closing a Vault. */
  async function teardownAll(): Promise<void> {
    await pluginKernel.deactivateAll();
    providerBroker.clearAll();
    cachedStylesCss.clear();
    cachedClaimedExtensions.clear();
    externalPlugins.value = [];
    for (const b of builtinPlugins.value) {
      b.status = 'idle';
      b.errorMessage = undefined;
    }
  }

  return {
    builtinPlugins,
    externalPlugins,
    activeBuiltinPlugins,
    activeExternalPlugins,
    configurableActivePlugins,
    registryVersion,
    registerBuiltinPlugin,
    bindHostBridge,
    getExternalSettingsTab,
    loadFromVault,
    startBuiltin,
    stopBuiltin,
    startExternalPlugin,
    stopExternalPlugin,
    stagePluginFromZip,
    stagePluginFromGit,
    stagePluginBundle,
    commitStagedPlugin,
    savePluginData,
    saveExternalThemeConfig,
    setGrantedPermissions,
    uninstallExternalPlugin,
    reloadExternalPluginFromDisk,
    exportBuiltinsConfigSnapshot,
    exportExternalConfigSnapshot,
    teardownAll,
  };
});

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(usePluginsStore, import.meta.hot));
}
