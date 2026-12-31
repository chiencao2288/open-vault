import type { AppearanceConfig, ThemeBaseMode, ThemeTokens, VaultThemeSwatches } from '../../types';

/** Built-in default theme identifier. */
export const DEFAULT_THEME_ID = 'default';

/** Default Vault appearance preferences. */
export const DEFAULT_APPEARANCE_CONFIG: AppearanceConfig = {
  baseMode: 'dark',
  activeThemeId: DEFAULT_THEME_ID,
  enabledSnippets: [],
};

/** VS Code Modern Dark semantic CSS custom properties. */
export const VSCODE_DARK_TOKENS: ThemeTokens = {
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
  '--vs-text-secondary': '#9d9d9d',
  '--vs-text-muted': '#6e6e6e',
  '--vs-accent': '#0078d4',
  '--vs-accent-hover': '#1a86d8',
  '--vs-accent-fg': '#ffffff',
  '--vs-accent-subtle': 'rgba(0, 120, 212, 0.14)',
  '--vs-font-display': "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif",
  '--vs-font-ui': "'DM Sans', -apple-system, BlinkMacSystemFont, sans-serif",
  '--vs-font-note': "'DM Sans', -apple-system, BlinkMacSystemFont, sans-serif",
  '--vs-font-mono': "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
  '--vs-font-size-ui': '13px',
  '--vs-font-size-note': '15px',
  '--vs-note-max-width': '740px',
  '--vs-radius-sm': '4px',
  '--vs-radius-md': '6px',
};

/** VS Code Modern Light semantic CSS custom properties. */
export const VSCODE_LIGHT_TOKENS: ThemeTokens = {
  '--vs-bg-app': '#ffffff',
  '--vs-bg-sidebar': '#f8f8f8',
  '--vs-bg-ribbon': '#f3f3f3',
  '--vs-bg-surface': '#f3f3f3',
  '--vs-bg-elevated': '#ffffff',
  '--vs-bg-hover': '#e8e8e8',
  '--vs-bg-active': '#e4e6f1',
  '--vs-bg-input': '#ffffff',
  '--vs-border': '#e5e5e5',
  '--vs-border-strong': '#cccccc',
  '--vs-text-primary': '#1e1e1e',
  '--vs-text-secondary': '#616161',
  '--vs-text-muted': '#8a8a8a',
  '--vs-accent': '#005fb8',
  '--vs-accent-hover': '#004e98',
  '--vs-accent-fg': '#ffffff',
  '--vs-accent-subtle': 'rgba(0, 95, 184, 0.11)',
  '--vs-font-display': "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif",
  '--vs-font-ui': "'DM Sans', -apple-system, BlinkMacSystemFont, sans-serif",
  '--vs-font-note': "'DM Sans', -apple-system, BlinkMacSystemFont, sans-serif",
  '--vs-font-mono': "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
  '--vs-font-size-ui': '13px',
  '--vs-font-size-note': '15px',
  '--vs-note-max-width': '740px',
  '--vs-radius-sm': '4px',
  '--vs-radius-md': '6px',
};

/**
 * Returns the full core {@link ThemeTokens} map for the given color scheme.
 *
 * @param mode - Base color mode (`'dark'` or `'light'`).
 * @returns Token dictionary.
 */
export function getBaseTokens(mode: ThemeBaseMode): ThemeTokens {
  return mode === 'light' ? VSCODE_LIGHT_TOKENS : VSCODE_DARK_TOKENS;
}

/**
 * Builds mini-preview swatches for the built-in default theme.
 *
 * @param mode - Base color mode (`'dark'` or `'light'`).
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
