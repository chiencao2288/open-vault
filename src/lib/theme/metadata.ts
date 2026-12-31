import type { ThemeBaseMode, VaultThemeMode, VaultThemeSwatches } from '../../types';
import { getDefaultSwatches } from './tokens';

/** Metadata fields extracted from CSS header comments (`@name`, `@author`, `@version`, `@mode`). */
export interface ParsedThemeCssHeader {
  name?: string;
  author?: string;
  version?: string;
  description?: string;
  mode?: VaultThemeMode;
}

/**
 * Converts a human-readable theme name (including Vietnamese diacritics) into a safe slug ID.
 *
 * @param input - Display name or filename.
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
 * Reads optional `@tag value` metadata annotations from the top comment block of a theme CSS file.
 *
 * @param cssText - Raw CSS file content.
 * @returns Extracted {@link ParsedThemeCssHeader} fields.
 */
export function parseThemeCssHeader(cssText: string): ParsedThemeCssHeader {
  const commentMatch = /^\s*\/\*([\s\S]*?)\*\//.exec(cssText);
  if (!commentMatch) return {};
  const body = commentMatch[1];
  const readTag = (tag: string): string | undefined => {
    const m = new RegExp(`@${tag}\\s+([^\\n\\r*]+)`, 'i').exec(body);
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
 * @param cssText - Raw CSS source of the custom theme.
 * @param fallbackMode - Base color mode used when a token is not overridden.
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
 * Resolves the effective dark/light base mode for a selected custom theme.
 *
 * @param currentBase - User's currently selected base mode.
 * @param themeMode - Theme's declared mode (`'dark'`, `'light'`, or `'auto'`).
 * @returns Effective {@link ThemeBaseMode}.
 */
export function resolveEffectiveBaseMode(
  currentBase: ThemeBaseMode,
  themeMode: VaultThemeMode
): ThemeBaseMode {
  if (themeMode === 'dark' || themeMode === 'light') return themeMode;
  return currentBase;
}
