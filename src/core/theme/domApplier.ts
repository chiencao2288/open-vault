import type {
  AppearanceModePreference,
  InstalledCssSnippet,
  InstalledVaultTheme,
  ThemeBaseMode,
} from '../types';
import { ALLOWED_GLOBAL_THEME_TOKENS } from './globalOverride';
import { getBaseTokens } from './tokens';

const BASE_MODE_STORAGE_KEY = 'openvault.appearance.baseMode.v3';
const LEGACY_BASE_MODE_KEY = 'vaultshell.appearance.baseMode.v2';
const APPEARANCE_CACHE_KEY = 'openvault.appearance.cache.v2';

const BASE_TOKENS_STYLE_ID = 'vs-base-tokens';
const ACTIVE_THEME_STYLE_ID = 'vs-active-vault-theme-style';
const PLUGIN_TOKENS_STYLE_ID = 'vs-plugin-tokens';
const SNIPPETS_STYLE_PREFIX = 'vs-snippet-style-';

/**
 * Wallpaper overlay state contributed by a `theme:global` plugin.
 */
export interface PluginWallpaperState {
  url: string;
  blurPx: number;
  dimOpacity: number;
}

interface CachedAppearanceSnapshot {
  modePreference: AppearanceModePreference;
  baseMode: ThemeBaseMode;
  baseTokensCss: string;
  themeCss: string;
  pluginTokensCss: string;
  snippets: Array<{ id: string; cssText: string }>;
  wallpaper?: PluginWallpaperState | null;
}

function serializeTokenBlock(tokens: Record<string, string>): string {
  const lines = Object.entries(tokens)
    .filter(([k, v]) => k.startsWith('--vs-') && typeof v === 'string' && v.trim().length > 0)
    .map(([k, v]) => `  ${k}: ${v};`);
  if (lines.length === 0) return '';
  return `:root {\n${lines.join('\n')}\n}`;
}

function upsertHeadStyle(id: string, cssText: string): void {
  if (typeof document === 'undefined') return;
  let el = document.getElementById(id) as HTMLStyleElement | null;
  if (cssText.trim()) {
    if (!el) {
      el = document.createElement('style');
      el.id = id;
      document.head.appendChild(el);
    }
    el.textContent = cssText;
  } else if (el) {
    el.remove();
  }
}

/**
 * Resolves an {@link AppearanceModePreference} (`'dark' | 'light' | 'auto'`) to a concrete
 * `'dark'` or `'light'` mode using `prefers-color-scheme` when set to `'auto'`.
 *
 * @param  pref
 *         User color mode preference.
 * @returns Concrete {@link ThemeBaseMode}.
 */
export function resolveSystemColorMode(pref: AppearanceModePreference): ThemeBaseMode {
  if (pref === 'light') return 'light';
  if (pref === 'dark') return 'dark';
  if (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: light)').matches
  ) {
    return 'light';
  }
  return 'dark';
}

/**
 * Loads the persisted base color mode preference (`'dark' | 'light' | 'auto'`) from `localStorage`.
 *
 * @returns Persisted {@link AppearanceModePreference}, defaulting to `'dark'`.
 */
export function loadLocalBaseMode(): AppearanceModePreference {
  if (typeof window === 'undefined') return 'dark';
  try {
    const raw =
      localStorage.getItem(BASE_MODE_STORAGE_KEY) ||
      localStorage.getItem(LEGACY_BASE_MODE_KEY);
    if (raw === 'light' || raw === 'dark' || raw === 'auto') return raw;
    return 'dark';
  } catch {
    return 'dark';
  }
}

/**
 * Persists the user's preferred color mode (`'dark' | 'light' | 'auto'`) to `localStorage`.
 *
 * @param  mode
 *         Target {@link AppearanceModePreference}.
 */
export function saveLocalBaseMode(mode: AppearanceModePreference): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(BASE_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Reads all computed `--vs-*` design tokens currently effective on `document.documentElement`
 * (reflecting active Vault Themes, plugin overrides, and CSS Snippets) so sandboxed plugin
 * iframes inherit the exact visual theme.
 *
 * @param  fallbackMode
 *         Fallback base mode used if `getComputedStyle` is unavailable (SSR/tests).
 * @returns Dictionary of effective `--vs-*` custom properties.
 */
export function readComputedThemeTokens(
  fallbackMode: ThemeBaseMode = 'dark'
): Record<string, string> {
  const base = { ...getBaseTokens(fallbackMode) } as Record<string, string>;
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return base;
  }
  try {
    const computed = window.getComputedStyle(document.documentElement);
    for (const token of ALLOWED_GLOBAL_THEME_TOKENS) {
      const val = computed.getPropertyValue(token).trim();
      if (val) {
        base[token] = val;
      }
    }
  } catch {
    // Fall back to static base tokens
  }
  return base;
}

/**
 * Applies the active theme cascade into `<head>` in deterministic stylesheet order:
 * 1. `<style id="vs-base-tokens">` — base Dark/Light semantic tokens (never inline on `:root`!)
 * 2. `<style id="vs-active-vault-theme-style">` — user's custom Vault theme CSS
 * 3. `<style id="vs-plugin-tokens">` — `theme:global` plugin token overrides
 * 4. `<style id="vs-snippet-style-*">` — enabled user CSS snippets (highest priority)
 *
 * Because base tokens live in a `<style>` element rather than inline `element.style`,
 * custom themes and CSS snippets override `:root { --vs-* }` naturally without `!important`.
 *
 * @param  modePreference
 *         User preference (`'dark' | 'light' | 'auto'`).
 * @param  effectiveMode
 *         Concrete resolved `'dark'` or `'light'` mode.
 * @param  activeTheme
 *         Active custom Vault theme, or `null` for built-in default.
 * @param  snippets
 *         All scanned Vault CSS snippets.
 * @param  pluginOverrides
 *         Optional merged `theme:global` plugin token overrides.
 * @param  wallpaper
 *         Optional wallpaper overlay state.
 */
export function applyAppearanceToDom(
  modePreference: AppearanceModePreference,
  effectiveMode: ThemeBaseMode,
  activeTheme: InstalledVaultTheme | null,
  snippets: InstalledCssSnippet[],
  pluginOverrides?: Record<string, string>,
  wallpaper?: PluginWallpaperState | null
): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;

  // Clean up any legacy inline `--vs-*` tokens left over from older versions
  for (let i = root.style.length - 1; i >= 0; i--) {
    const prop = root.style.item(i);
    if (
      prop.startsWith('--vs-') &&
      prop !== '--vs-wallpaper-blur' &&
      prop !== '--vs-wallpaper-dim'
    ) {
      root.style.removeProperty(prop);
    }
  }

  root.classList.toggle('dark', effectiveMode === 'dark');
  root.classList.toggle('vs-has-wallpaper', Boolean(wallpaper?.url));
  if (wallpaper?.url) {
    root.style.setProperty('--vs-wallpaper-blur', `${wallpaper.blurPx}px`);
    root.style.setProperty('--vs-wallpaper-dim', String(wallpaper.dimOpacity));
  } else {
    root.style.removeProperty('--vs-wallpaper-blur');
    root.style.removeProperty('--vs-wallpaper-dim');
  }

  const baseTokensCss = serializeTokenBlock(
    getBaseTokens(effectiveMode) as unknown as Record<string, string>
  );
  const themeCss = activeTheme?.cssText ?? '';
  const pluginTokensCss = serializeTokenBlock(pluginOverrides || {});

  // Maintain strict cascade order by removing and re-appending in order only if missing/out of order
  upsertHeadStyle(BASE_TOKENS_STYLE_ID, baseTokensCss);
  upsertHeadStyle(ACTIVE_THEME_STYLE_ID, themeCss);
  upsertHeadStyle(PLUGIN_TOKENS_STYLE_ID, pluginTokensCss);

  // Ensure cascade order: base -> theme -> plugin -> snippets
  const head = document.head;
  const baseEl = document.getElementById(BASE_TOKENS_STYLE_ID);
  const themeEl = document.getElementById(ACTIVE_THEME_STYLE_ID);
  const pluginEl = document.getElementById(PLUGIN_TOKENS_STYLE_ID);
  if (baseEl && themeEl && baseEl.compareDocumentPosition(themeEl) & Node.DOCUMENT_POSITION_PRECEDING) {
    head.appendChild(themeEl);
  }
  if (pluginEl) {
    head.appendChild(pluginEl);
  }

  // Reconcile enabled user CSS snippets (always last in cascade)
  const existingSnippetEls = Array.from(
    head.querySelectorAll<HTMLStyleElement>(`style[id^="${SNIPPETS_STYLE_PREFIX}"]`)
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
    }
    el.textContent = snippet.cssText;
    head.appendChild(el);
  }

  for (const el of existingSnippetEls) {
    if (!activeIds.has(el.id)) el.remove();
  }

  const snapshot: CachedAppearanceSnapshot = {
    modePreference,
    baseMode: effectiveMode,
    baseTokensCss,
    themeCss,
    pluginTokensCss,
    snippets: snippets
      .filter((s) => s.enabled && s.cssText.trim())
      .map((s) => ({ id: s.id, cssText: s.cssText })),
    wallpaper: wallpaper ? { ...wallpaper } : null,
  };

  try {
    localStorage.setItem(APPEARANCE_CACHE_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota errors
  }
}
