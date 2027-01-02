import { acceptHMRUpdate, defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { eventBus } from '../kernel/eventBus';
import {
  applyAppearanceToDom,
  loadLocalBaseMode,
  resolveSystemColorMode,
  saveLocalBaseMode,
  type PluginWallpaperState,
} from '../theme/domApplier';
import {
  normalizeWallpaperOptions,
  sanitizeGlobalThemeTokens,
} from '../theme/globalOverride';
import { resolveEffectiveBaseMode } from '../theme/metadata';
import { DEFAULT_APPEARANCE_CONFIG, DEFAULT_THEME_ID } from '../theme/tokens';
import { scanVaultSnippets, scanVaultThemes } from '../theme/vaultThemeScanner';
import type {
  AppearanceConfig,
  AppearanceModePreference,
  InstalledCssSnippet,
  InstalledVaultTheme,
  ThemeBaseMode,
} from '../types';
import type { VaultFileSystemAdapter } from '../vault/types';

/**
 * Pinia store managing application appearance:
 * - Color mode preference (`'dark' | 'light' | 'auto'` following OS `prefers-color-scheme`)
 * - Vault-scoped custom themes (`.vaultshell/themes/`)
 * - Vault-scoped user CSS snippets (`.vaultshell/snippets/`)
 * - `theme:global` plugin token & wallpaper overrides
 */
export const useThemeStore = defineStore('core-theme', () => {
  const appearance = ref<AppearanceConfig>({
    ...DEFAULT_APPEARANCE_CONFIG,
    baseMode: loadLocalBaseMode(),
  });
  const systemModeTick = ref(0);
  const installedThemes = ref<InstalledVaultTheme[]>([]);
  const installedSnippets = ref<InstalledCssSnippet[]>([]);
  const pluginTokenOverrides = ref<Record<string, Record<string, string>>>({});
  const pluginWallpapers = ref<Record<string, PluginWallpaperState>>({});

  // Listen for OS theme flips when preference is set to 'auto'
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const onChange = () => {
      systemModeTick.value++;
      if (appearance.value.baseMode === 'auto') {
        syncDom();
      }
    };
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
    }
  }

  const mergedPluginTokens = computed<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const tokens of Object.values(pluginTokenOverrides.value)) {
      Object.assign(out, tokens);
    }
    return out;
  });

  const activeWallpaper = computed<PluginWallpaperState | null>(() => {
    const list = Object.values(pluginWallpapers.value);
    return list.length > 0 ? list[list.length - 1] : null;
  });

  const activeTheme = computed<InstalledVaultTheme | null>(() => {
    if (appearance.value.activeThemeId === DEFAULT_THEME_ID) return null;
    return installedThemes.value.find((t) => t.id === appearance.value.activeThemeId) ?? null;
  });

  const resolvedUserBaseMode = computed<ThemeBaseMode>(() => {
    void systemModeTick.value;
    return resolveSystemColorMode(appearance.value.baseMode);
  });

  const effectiveBaseMode = computed<ThemeBaseMode>(() =>
    resolveEffectiveBaseMode(resolvedUserBaseMode.value, activeTheme.value?.mode)
  );

  /** Synchronizes base tokens, active Vault theme, plugin overrides, wallpaper, and snippets to DOM. */
  function syncDom(): void {
    applyAppearanceToDom(
      appearance.value.baseMode,
      effectiveBaseMode.value,
      activeTheme.value,
      installedSnippets.value,
      mergedPluginTokens.value,
      activeWallpaper.value
    );
  }

  /**
   * Applies whitelisted global `--vs-*` token overrides owned by a `theme:global` plugin.
   *
   * @param  pluginId
   *         Owning plugin identifier.
   * @param  rawTokens
   *         Token override map.
   */
  function setPluginThemeTokens(pluginId: string, rawTokens: Record<string, unknown>): void {
    const sanitized = sanitizeGlobalThemeTokens(rawTokens);
    pluginTokenOverrides.value = {
      ...pluginTokenOverrides.value,
      [pluginId]: { ...(pluginTokenOverrides.value[pluginId] ?? {}), ...sanitized },
    };
    syncDom();
    eventBus.emit('theme:changed', {
      baseMode: effectiveBaseMode.value,
      activeThemeId: appearance.value.activeThemeId,
    });
  }

  /**
   * Applies or clears a wallpaper backdrop owned by a `theme:global` plugin.
   *
   * @param  pluginId
   *         Owning plugin identifier.
   * @param  url
   *         Safe wallpaper URL, or `null` to remove.
   * @param  opts
   *         Optional blur and scrim dim opacity.
   */
  function setPluginWallpaper(
    pluginId: string,
    url: string | null,
    opts?: { blurPx?: number; dimOpacity?: number }
  ): void {
    const next = { ...pluginWallpapers.value };
    if (!url) {
      delete next[pluginId];
    } else {
      const normalized = normalizeWallpaperOptions(opts);
      next[pluginId] = { url, ...normalized };
    }
    pluginWallpapers.value = next;
    syncDom();
  }

  /**
   * Clears all global theme tokens and wallpaper overrides owned by `pluginId`.
   *
   * @param  pluginId
   *         Plugin identifier being stopped or uninstalled.
   */
  function clearPluginThemeOverrides(pluginId: string): void {
    let changed = false;
    if (pluginId in pluginTokenOverrides.value) {
      const next = { ...pluginTokenOverrides.value };
      delete next[pluginId];
      pluginTokenOverrides.value = next;
      changed = true;
    }
    if (pluginId in pluginWallpapers.value) {
      const next = { ...pluginWallpapers.value };
      delete next[pluginId];
      pluginWallpapers.value = next;
      changed = true;
    }
    if (changed) {
      syncDom();
      eventBus.emit('theme:changed', {
        baseMode: effectiveBaseMode.value,
        activeThemeId: appearance.value.activeThemeId,
      });
    }
  }

  // Apply base tokens immediately on first load
  syncDom();

  /**
   * Scans the active Vault's themes and snippets and synchronizes DOM stylesheets.
   *
   * @param  adapter
   *         Active Vault filesystem adapter.
   * @param  nextAppearance
   *         Optional persisted appearance config from `.vaultshell/config.json`.
   */
  async function loadFromVault(
    adapter: VaultFileSystemAdapter,
    nextAppearance?: AppearanceConfig
  ): Promise<void> {
    if (nextAppearance) {
      const mode: AppearanceModePreference =
        nextAppearance.baseMode === 'light' ||
        nextAppearance.baseMode === 'dark' ||
        nextAppearance.baseMode === 'auto'
          ? nextAppearance.baseMode
          : 'dark';
      appearance.value = {
        baseMode: mode,
        activeThemeId: nextAppearance.activeThemeId || DEFAULT_THEME_ID,
        enabledSnippets: Array.isArray(nextAppearance.enabledSnippets)
          ? [...nextAppearance.enabledSnippets]
          : [],
      };
      saveLocalBaseMode(mode);
    }

    const [themes, snippets] = await Promise.all([
      scanVaultThemes(adapter, resolvedUserBaseMode.value),
      scanVaultSnippets(adapter, appearance.value.enabledSnippets),
    ]);

    installedThemes.value = themes;
    installedSnippets.value = snippets;

    if (
      appearance.value.activeThemeId !== DEFAULT_THEME_ID &&
      !themes.some((t) => t.id === appearance.value.activeThemeId)
    ) {
      appearance.value.activeThemeId = DEFAULT_THEME_ID;
    }

    syncDom();
  }

  /** Resets Vault-scoped themes and snippets when closing a Vault. */
  function resetVaultAppearance(): void {
    installedThemes.value = [];
    installedSnippets.value = [];
    pluginTokenOverrides.value = {};
    pluginWallpapers.value = {};
    appearance.value = {
      baseMode: loadLocalBaseMode(),
      activeThemeId: DEFAULT_THEME_ID,
      enabledSnippets: [],
    };
    syncDom();
  }

  /**
   * Switches between `'dark'`, `'light'`, and `'auto'` color mode preferences.
   *
   * @param  mode
   *         Target {@link AppearanceModePreference}.
   */
  function setBaseMode(mode: AppearanceModePreference): void {
    appearance.value = { ...appearance.value, baseMode: mode };
    saveLocalBaseMode(mode);
    syncDom();
    eventBus.emit('theme:changed', {
      baseMode: effectiveBaseMode.value,
      activeThemeId: appearance.value.activeThemeId,
    });
  }

  /**
   * Activates a Vault theme by ID (or `'default'` for built-in styling).
   *
   * @param  themeId
   *         Target theme identifier.
   */
  function setActiveTheme(themeId: string): void {
    appearance.value = { ...appearance.value, activeThemeId: themeId };
    syncDom();
    eventBus.emit('theme:changed', {
      baseMode: effectiveBaseMode.value,
      activeThemeId: themeId,
    });
  }

  /**
   * Toggles a Vault CSS snippet on or off.
   *
   * @param  snippetId
   *         Snippet identifier.
   * @param  enabled
   *         Desired enabled state.
   */
  function setSnippetEnabled(snippetId: string, enabled: boolean): void {
    const nextEnabled = new Set(appearance.value.enabledSnippets);
    if (enabled) nextEnabled.add(snippetId);
    else nextEnabled.delete(snippetId);

    appearance.value = {
      ...appearance.value,
      enabledSnippets: Array.from(nextEnabled),
    };
    installedSnippets.value = installedSnippets.value.map((s) =>
      s.id === snippetId ? { ...s, enabled } : s
    );
    syncDom();
  }

  /** Creates a starter Vault theme, rescans themes, and activates it. */
  async function createStarterTheme(
    adapter: VaultFileSystemAdapter,
    displayName: string
  ): Promise<{ id: string; cssPath: string }> {
    const { createStarterThemeInVault } = await import('../theme/vaultThemeMutations');
    const res = await createStarterThemeInVault(
      adapter,
      displayName,
      resolvedUserBaseMode.value
    );
    await loadFromVault(adapter);
    setActiveTheme(res.id);
    return res;
  }

  /** Imports local theme files into the Vault, rescans, and activates the new theme. */
  async function importThemeFiles(
    adapter: VaultFileSystemAdapter,
    files: { cssText: string; cssFileName: string; manifestJson?: string }
  ): Promise<string> {
    const { importThemeFilesToVault } = await import('../theme/vaultThemeMutations');
    const id = await importThemeFilesToVault(adapter, files);
    await loadFromVault(adapter);
    setActiveTheme(id);
    return id;
  }

  /** Deletes an installed Vault theme and falls back to default if it was active. */
  async function removeTheme(
    adapter: VaultFileSystemAdapter,
    theme: InstalledVaultTheme
  ): Promise<void> {
    const { deleteThemeFromVault } = await import('../theme/vaultThemeMutations');
    await deleteThemeFromVault(adapter, theme);
    if (appearance.value.activeThemeId === theme.id) {
      appearance.value = { ...appearance.value, activeThemeId: DEFAULT_THEME_ID };
    }
    await loadFromVault(adapter);
  }

  /** Creates a starter CSS snippet inside the Vault and enables it immediately. */
  async function createStarterSnippet(
    adapter: VaultFileSystemAdapter,
    displayName: string
  ): Promise<{ id: string; path: string }> {
    const { createStarterSnippetInVault } = await import('../theme/vaultThemeMutations');
    const res = await createStarterSnippetInVault(adapter, displayName);
    const nextEnabled = Array.from(new Set([...appearance.value.enabledSnippets, res.id]));
    appearance.value = { ...appearance.value, enabledSnippets: nextEnabled };
    await loadFromVault(adapter);
    return res;
  }

  return {
    appearance,
    installedThemes,
    installedSnippets,
    activeTheme,
    resolvedUserBaseMode,
    effectiveBaseMode,
    activeWallpaper,
    mergedPluginTokens,
    syncDom,
    setPluginThemeTokens,
    setPluginWallpaper,
    clearPluginThemeOverrides,
    loadFromVault,
    resetVaultAppearance,
    setBaseMode,
    setActiveTheme,
    setSnippetEnabled,
    createStarterTheme,
    importThemeFiles,
    removeTheme,
    createStarterSnippet,
  };
});

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useThemeStore, import.meta.hot));
}
