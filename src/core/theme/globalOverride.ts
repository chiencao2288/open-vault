import type { ThemeTokens } from '../types';

/**
 * Semantic `--vs-*` tokens that a plugin holding `theme:global` permission is allowed
 * to override via `ctx.theme.setTokens(...)`.
 */
export const ALLOWED_GLOBAL_THEME_TOKENS: ReadonlySet<string> = new Set([
  '--vs-bg-app',
  '--vs-bg-sidebar',
  '--vs-bg-ribbon',
  '--vs-bg-surface',
  '--vs-bg-elevated',
  '--vs-bg-hover',
  '--vs-bg-active',
  '--vs-bg-input',
  '--vs-border',
  '--vs-border-strong',
  '--vs-text-primary',
  '--vs-text-secondary',
  '--vs-text-muted',
  '--vs-accent',
  '--vs-accent-hover',
  '--vs-accent-fg',
  '--vs-accent-subtle',
  '--vs-font-display',
  '--vs-font-ui',
  '--vs-font-note',
  '--vs-font-mono',
  '--vs-font-size-ui',
  '--vs-font-size-note',
  '--vs-note-max-width',
  '--vs-radius-sm',
  '--vs-radius-md',
  '--vs-glass-blur',
  '--vs-glass-opacity',
]);

const UNSAFE_CSS_VALUE_RE = /[{};@]|expression\s*\(|javascript:/i;

/**
 * Filters a plugin-supplied token map down to safe whitelisted `--vs-*` custom properties.
 *
 * @param  input
 *         Arbitrary key-value map supplied by a plugin.
 * @returns Sanitized map containing only whitelisted token names and safe values.
 */
export function sanitizeGlobalThemeTokens(
  input: Record<string, unknown>
): Partial<Record<keyof ThemeTokens | '--vs-glass-blur' | '--vs-glass-opacity', string>> {
  const out: Record<string, string> = {};
  for (const [rawKey, rawVal] of Object.entries(input || {})) {
    const key = rawKey.trim();
    if (!ALLOWED_GLOBAL_THEME_TOKENS.has(key)) continue;
    const val = String(rawVal ?? '').trim();
    if (!val || val.length > 256) continue;
    if (UNSAFE_CSS_VALUE_RE.test(val)) continue;
    out[key] = val;
  }
  return out;
}

/**
 * Checks whether a wallpaper URL uses an allowed scheme (`https:`, `http:`, `data:image/`, `blob:`).
 *
 * @param  url
 *         Candidate wallpaper URL string.
 * @returns `true` if the URL scheme is safe for CSS background usage.
 */
export function isSafeWallpaperUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (/^data:image\/(?:png|jpe?g|webp|gif|avif|bmp);base64,/i.test(trimmed)) return true;
  if (/^(?:blob:|https?:\/\/)/i.test(trimmed)) return true;
  return false;
}

/**
 * Clamps glass/wallpaper visual options to safe rendering bounds.
 *
 * @param  opts
 *         Optional blur radius and scrim dim opacity.
 * @returns Normalized `{ blurPx, dimOpacity }` bounds.
 */
export function normalizeWallpaperOptions(opts?: {
  blurPx?: number;
  dimOpacity?: number;
}): { blurPx: number; dimOpacity: number } {
  const blurRaw = Number(opts?.blurPx ?? 0);
  const dimRaw = Number(opts?.dimOpacity ?? 0.35);
  return {
    blurPx: Number.isFinite(blurRaw) ? Math.max(0, Math.min(64, Math.round(blurRaw))) : 0,
    dimOpacity: Number.isFinite(dimRaw) ? Math.max(0, Math.min(0.95, dimRaw)) : 0.35,
  };
}
