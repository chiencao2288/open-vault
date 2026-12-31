import type { InstalledCssSnippet, InstalledVaultTheme, ThemeBaseMode } from '../../types';
import { getBaseTokens } from './tokens';

const BASE_MODE_STORAGE_KEY = 'vaultshell.appearance.baseMode.v2';
const APPEARANCE_CACHE_KEY = 'vaultshell.appearance.cache.v1';
const ACTIVE_THEME_STYLE_ID = 'vs-active-vault-theme-style';
const SNIPPETS_STYLE_PREFIX = 'vs-snippet-style-';

export interface PluginWallpaperState {
  url: string;
  blurPx: number;
  dimOpacity: number;
}

interface CachedAppearanceSnapshot {
  baseMode: ThemeBaseMode;
  tokens: Record<string, string>;
  themeCss: string;
  snippets: Array<{ id: string; cssText: string }>;
  pluginTokens?: Record<string, string>;
  wallpaper?: PluginWallpaperState | null;
}

/**
 * Loads the cached appearance snapshot (tokens, active theme CSS, enabled snippets)
 * so new windows can render the exact active theme on their very first frame.
 */
export function loadLocalAppearanceCache(): CachedAppearanceSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(APPEARANCE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedAppearanceSnapshot>;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      baseMode: parsed.baseMode === 'light' ? 'light' : 'dark',
      tokens: parsed.tokens && typeof parsed.tokens === 'object' ? parsed.tokens : {},
      themeCss: typeof parsed.themeCss === 'string' ? parsed.themeCss : '',
      snippets: Array.isArray(parsed.snippets) ? parsed.snippets : [],
    };
  } catch {
    return null;
  }
}

function saveLocalAppearanceCache(snapshot: CachedAppearanceSnapshot): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(APPEARANCE_CACHE_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Applies the cached appearance snapshot synchronously (used during initial startup
 * of secondary windows like Settings before Vault IPC completes).
 */
export function applyCachedAppearanceToDom(): void {
  if (typeof document === 'undefined') return;
  const cached = loadLocalAppearanceCache();
  if (!cached) return;

  const root = document.documentElement;
  for (const [key, value] of Object.entries(cached.tokens)) {
    root.style.setProperty(key, value);
  }
  root.classList.toggle('dark', cached.baseMode === 'dark');

  let themeStyleEl = document.getElementById(ACTIVE_THEME_STYLE_ID) as HTMLStyleElement | null;
  if (cached.themeCss.trim()) {
    if (!themeStyleEl) {
      themeStyleEl = document.createElement('style');
      themeStyleEl.id = ACTIVE_THEME_STYLE_ID;
      document.head.appendChild(themeStyleEl);
    }
    themeStyleEl.textContent = cached.themeCss;
  } else if (themeStyleEl) {
    themeStyleEl.remove();
  }

  for (const snippet of cached.snippets) {
    if (!snippet.cssText.trim()) continue;
    const elId = `${SNIPPETS_STYLE_PREFIX}${snippet.id}`;
    let el = document.getElementById(elId) as HTMLStyleElement | null;
    if (!el) {
      el = document.createElement('style');
      el.id = elId;
      document.head.appendChild(el);
    }
    el.textContent = snippet.cssText;
  }
}

/**
 * Loads the persisted base color mode (`'dark'` or `'light'`) from `localStorage`.
 *
 * @returns Persisted {@link ThemeBaseMode}, defaulting to `'dark'`.
 */
export function loadLocalBaseMode(): ThemeBaseMode {
  if (typeof window === 'undefined') return 'dark';
  try {
    return localStorage.getItem(BASE_MODE_STORAGE_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

/**
 * Persists the user's preferred base color mode to `localStorage`.
 *
 * @param mode - Target {@link ThemeBaseMode}.
 */
export function saveLocalBaseMode(mode: ThemeBaseMode): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(BASE_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Applies core `--vs-*` semantic tokens, active Vault theme CSS, and enabled user
 * CSS snippets onto `document.documentElement` and `<head>`.
 *
 * @param baseMode - Effective `'dark'` or `'light'` mode.
 * @param activeTheme - Currently active custom Vault theme, or `null` for built-in default.
 * @param snippets - All scanned Vault CSS snippets.
 */
export function applyAppearanceToDom(
  baseMode: ThemeBaseMode,
  activeTheme: InstalledVaultTheme | null,
  snippets: InstalledCssSnippet[],
  pluginOverrides?: Record<string, string>,
  wallpaper?: PluginWallpaperState | null
): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const tokens = { ...getBaseTokens(baseMode), ...(pluginOverrides || {}) };

  // Remove stale overridden CSS variables before applying the active set
  const allowedOverrideKeys = new Set(Object.keys(tokens));
  for (let i = root.style.length - 1; i >= 0; i--) {
    const prop = root.style.item(i);
    if (prop.startsWith('--vs-') && !allowedOverrideKeys.has(prop)) {
      root.style.removeProperty(prop);
    }
  }
  for (const [key, value] of Object.entries(tokens)) {
    root.style.setProperty(key, value);
  }
  root.classList.toggle('dark', baseMode === 'dark');
  root.classList.toggle('vs-has-wallpaper', Boolean(wallpaper?.url));
  if (wallpaper?.url) {
    root.style.setProperty('--vs-wallpaper-blur', `${wallpaper.blurPx}px`);
    root.style.setProperty('--vs-wallpaper-dim', String(wallpaper.dimOpacity));
  } else {
    root.style.removeProperty('--vs-wallpaper-blur');
    root.style.removeProperty('--vs-wallpaper-dim');
  }

  let themeStyleEl = document.getElementById(ACTIVE_THEME_STYLE_ID) as HTMLStyleElement | null;
  if (activeTheme && activeTheme.cssText.trim()) {
    if (!themeStyleEl) {
      themeStyleEl = document.createElement('style');
      themeStyleEl.id = ACTIVE_THEME_STYLE_ID;
      document.head.appendChild(themeStyleEl);
    }
    themeStyleEl.textContent = activeTheme.cssText;
  } else if (themeStyleEl) {
    themeStyleEl.remove();
  }

  // Reconcile enabled user CSS snippets
  const existingSnippetEls = Array.from(
    document.head.querySelectorAll<HTMLStyleElement>(`style[id^="${SNIPPETS_STYLE_PREFIX}"]`)
  );
  const activeIds = new Set<string>();

  for (const snippet of snippets) {
    if (!snippet.enabled || !snippet.cssText.trim()) continue;
    const elId = `${SNIPPETS_STYLE_PREFIX}${snippet.id}`;
    activeIds.add(elId);
    let el = document.getElementById(elId) as HTMLStyleElement | null;
    if (!el) {
      el = document.createElement('style');
      el.id = elId;
      document.head.appendChild(el);
    }
    el.textContent = snippet.cssText;
  }

  for (const el of existingSnippetEls) {
    if (!activeIds.has(el.id)) el.remove();
  }

  saveLocalAppearanceCache({
    baseMode,
    tokens: { ...tokens },
    themeCss: activeTheme?.cssText ?? '',
    snippets: snippets
      .filter((s) => s.enabled && s.cssText.trim())
      .map((s) => ({ id: s.id, cssText: s.cssText })),
    pluginTokens: pluginOverrides ? { ...pluginOverrides } : undefined,
    wallpaper: wallpaper ? { ...wallpaper } : null,
  });
}
