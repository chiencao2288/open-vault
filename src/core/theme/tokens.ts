import type {
  AppearanceConfig,
  ThemeBaseMode,
  ThemeTokens,
  VaultThemeSwatches,
} from '../types';

/** Built-in default theme identifier. */
export const DEFAULT_THEME_ID = 'default';

/** Default Vault appearance preferences. */
export const DEFAULT_APPEARANCE_CONFIG: AppearanceConfig = {
  baseMode: 'dark',
  activeThemeId: DEFAULT_THEME_ID,
  enabledSnippets: [],
};

const FONT_UI_STACK =
  "'Inter', 'Noto Sans', system-ui, -apple-system, BlinkMacSystemFont, sans-serif";
const FONT_MONO_STACK =
  "'JetBrains Mono', 'Noto Sans Mono', 'DejaVu Sans Mono', ui-monospace, SFMono-Regular, Menlo, monospace";

/** Default Modern Dark semantic CSS custom properties. */
export const OPEN_VAULT_DARK_TOKENS: ThemeTokens = {
  '--vs-bg-app': '#1f1f1f',
  '--vs-bg-sidebar': '#181818',
  '--vs-bg-ribbon': '#181818',
  '--vs-bg-surface': '#252526',
  '--vs-bg-elevated': '#2a2a2c',
  '--vs-bg-hover': '#2a2d2e',
  '--vs-bg-active': '#37373d',
  '--vs-bg-input': '#141414',
  '--vs-border': '#2b2b2b',
  '--vs-border-strong': '#3c3c3c',
  '--vs-text-primary': '#d4d4d4',
  '--vs-text-secondary': '#a1a1aa',
  '--vs-text-muted': '#82828a',
  '--vs-accent': '#0078d4',
  '--vs-accent-hover': '#1a86d8',
  '--vs-accent-fg': '#ffffff',
  '--vs-accent-subtle': 'rgba(0, 120, 212, 0.14)',
  '--vs-font-display': FONT_UI_STACK,
  '--vs-font-ui': FONT_UI_STACK,
  '--vs-font-note': FONT_UI_STACK,
  '--vs-font-mono': FONT_MONO_STACK,
  '--vs-font-size-ui': '13px',
  '--vs-font-size-note': '15px',
  '--vs-note-max-width': '740px',
  '--vs-radius-sm': '4px',
  '--vs-radius-md': '6px',
};

/** Default Modern Light semantic CSS custom properties (WCAG AA compliant). */
export const OPEN_VAULT_LIGHT_TOKENS: ThemeTokens = {
  '--vs-bg-app': '#ffffff',
  '--vs-bg-sidebar': '#f6f7f9',
  '--vs-bg-ribbon': '#f1f3f5',
  '--vs-bg-surface': '#f3f4f6',
  '--vs-bg-elevated': '#ffffff',
  '--vs-bg-hover': '#e6e8ec',
  '--vs-bg-active': '#dfe6f4',
  '--vs-bg-input': '#ffffff',
  '--vs-border': '#e2e5ea',
  '--vs-border-strong': '#c5cbd4',
  '--vs-text-primary': '#1a1c1f',
  '--vs-text-secondary': '#474c54',
  '--vs-text-muted': '#59606b',
  '--vs-accent': '#005fb8',
  '--vs-accent-hover': '#004e98',
  '--vs-accent-fg': '#ffffff',
  '--vs-accent-subtle': 'rgba(0, 95, 184, 0.11)',
  '--vs-font-display': FONT_UI_STACK,
  '--vs-font-ui': FONT_UI_STACK,
  '--vs-font-note': FONT_UI_STACK,
  '--vs-font-mono': FONT_MONO_STACK,
  '--vs-font-size-ui': '13px',
  '--vs-font-size-note': '15px',
  '--vs-note-max-width': '740px',
  '--vs-radius-sm': '4px',
  '--vs-radius-md': '6px',
};

/**
 * Returns the full core {@link ThemeTokens} map for the given concrete color mode.
 *
 * @param  mode
 *         Concrete color mode (`'dark'` or `'light'`).
 * @returns Semantic token dictionary.
 */
export function getBaseTokens(mode: ThemeBaseMode): ThemeTokens {
  return mode === 'light' ? OPEN_VAULT_LIGHT_TOKENS : OPEN_VAULT_DARK_TOKENS;
}

/**
 * Builds mini-preview swatches for the built-in default theme.
 *
 * @param  mode
 *         Concrete color mode (`'dark'` or `'light'`).
 * @returns Preview color swatches.
 */
export function getDefaultSwatches(mode: ThemeBaseMode): VaultThemeSwatches {
  const t = getBaseTokens(mode);
  return {
    bgApp: t['--vs-bg-app'],
    bgSidebar: t['--vs-bg-sidebar'],
    accent: t['--vs-accent'],
    textPrimary: t['--vs-text-primary'],
    border: t['--vs-border'],
  };
}
