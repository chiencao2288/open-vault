import type { ThemeBaseMode, VaultThemeMode, VaultThemeSwatches } from '../types';
import { getDefaultSwatches } from './tokens';

/**
 * Metadata fields extracted from CSS header comments (`@name`, `@author`, `@version`, `@mode`).
 */
export interface ParsedThemeCssHeader {
  name?: string;
  author?: string;
  version?: string;
  description?: string;
  mode?: VaultThemeMode;
}

/**
 * Converts a human-readable theme name (including Vietnamese diacritics) into a URL-safe slug ID.
 *
 * @param  input
 *         Display name or filename.
 * @returns Lowercase hyphenated slug.
 */
export function slugifyThemeId(input: string): string {
  const normalized = input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return normalized || `theme-${Date.now()}`;
}

/**
 * Reads optional `@tag value` or `@tag: value` metadata annotations from one or more
 * leading CSS comment blocks (supporting both multi-line JSDoc blocks and consecutive
 * single-line `/* @name: My Theme *\/` headers).
 *
 * @param  cssText
 *         Raw CSS file content.
 * @returns Extracted {@link ParsedThemeCssHeader} fields.
 */
export function parseThemeCssHeader(cssText: string): ParsedThemeCssHeader {
  const headerChunks: string[] = [];
  let cursor = 0;
  const len = cssText.length;

  while (cursor < len) {
    while (cursor < len && /\s/.test(cssText[cursor])) cursor++;
    if (cssText[cursor] === '/' && cssText[cursor + 1] === '*') {
      const end = cssText.indexOf('*/', cursor + 2);
      if (end === -1) break;
      headerChunks.push(cssText.slice(cursor + 2, end));
      cursor = end + 2;
      continue;
    }
    break;
  }

  if (headerChunks.length === 0) return {};
  const combined = headerChunks.join('\n');

  const readTag = (tag: string): string | undefined => {
    const m = new RegExp(`@${tag}\\s*:?\\s+([^\\n\\r*]+)`, 'i').exec(combined);
    return m ? m[1].trim() : undefined;
  };

  const rawMode = readTag('mode')?.toLowerCase();
  const mode: VaultThemeMode | undefined =
    rawMode === 'dark' || rawMode === 'light' || rawMode === 'auto' ? rawMode : undefined;

  return {
    name: readTag('name'),
    author: readTag('author'),
    version: readTag('version'),
    description: readTag('description'),
    mode,
  };
}

/**
 * Extracts key `--vs-*` colors from a custom theme's CSS text to render its preview card swatches.
 *
 * @param  cssText
 *         Raw CSS source of the custom theme.
 * @param  fallbackMode
 *         Concrete base mode used when a token is not overridden.
 * @returns Resolved {@link VaultThemeSwatches}.
 */
export function extractThemePreviewSwatches(
  cssText: string,
  fallbackMode: ThemeBaseMode
): VaultThemeSwatches {
  const fallback = getDefaultSwatches(fallbackMode);
  const pickVar = (varName: string): string | undefined => {
    const re = new RegExp(`${varName}\\s*:\\s*([^;\\n}]+)`, 'i');
    const m = re.exec(cssText);
    return m ? m[1].trim().replace(/!important/i, '').trim() : undefined;
  };
  return {
    bgApp: pickVar('--vs-bg-app') || fallback.bgApp,
    bgSidebar: pickVar('--vs-bg-sidebar') || fallback.bgSidebar,
    accent: pickVar('--vs-accent') || fallback.accent,
    textPrimary: pickVar('--vs-text-primary') || fallback.textPrimary,
    border: pickVar('--vs-border') || fallback.border,
  };
}

/**
 * Resolves the concrete `'dark'` or `'light'` mode for an active theme.
 *
 * @param  resolvedBase
 *         User's resolved concrete base mode (`'dark'` or `'light'`).
 * @param  themeMode
 *         Optional theme-declared mode (`'dark'`, `'light'`, or `'auto'`).
 * @returns Effective {@link ThemeBaseMode}.
 */
export function resolveEffectiveBaseMode(
  resolvedBase: ThemeBaseMode,
  themeMode?: VaultThemeMode
): ThemeBaseMode {
  if (themeMode === 'dark' || themeMode === 'light') return themeMode;
  return resolvedBase;
}
