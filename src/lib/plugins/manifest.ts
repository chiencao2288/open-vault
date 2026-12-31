import type { PluginManifest, PluginPermission, PluginThemeTokenDef } from '../../types';
import { isValidPluginPermission } from './permissions';

/**
 * Parses and validates a plugin's `manifest.json` string into a normalized {@link PluginManifest}.
 *
 * @param rawJson - Raw JSON text from `manifest.json`.
 * @returns Validated {@link PluginManifest}.
 * @throws {Error} When required fields are missing or malformed.
 */
export function parsePluginManifest(rawJson: string): PluginManifest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('manifest.json contains invalid JSON.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('manifest.json must be a JSON object.');
  }

  const obj = parsed as Record<string, unknown>;
  const id = String(obj.id || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, '-');
  const name = String(obj.name || '').trim();
  const version = String(obj.version || '1.0.0').trim();
  const author = String(obj.author || 'Unknown').trim();
  const description = String(obj.description || '').trim();
  const main = String(obj.main || 'main.js').trim();
  const styles = typeof obj.styles === 'string' && obj.styles.trim() ? obj.styles.trim() : undefined;

  if (!id) throw new Error('manifest.json is missing a valid "id".');
  if (!name) throw new Error('manifest.json is missing a valid "name".');
  if (main.includes('..') || main.startsWith('/')) {
    throw new Error('manifest.json "main" path must be relative to the plugin folder.');
  }

  const rawPerms = (obj.permissions ?? {}) as Record<string, unknown>;
  const required: PluginPermission[] = Array.isArray(rawPerms.required)
    ? rawPerms.required.filter(isValidPluginPermission)
    : [];
  const optional: PluginPermission[] = Array.isArray(rawPerms.optional)
    ? rawPerms.optional.filter(isValidPluginPermission)
    : [];

  const reasons: Partial<Record<PluginPermission, string>> = {};
  if (rawPerms.reasons && typeof rawPerms.reasons === 'object') {
    for (const [k, v] of Object.entries(rawPerms.reasons as Record<string, unknown>)) {
      if (isValidPluginPermission(k) && typeof v === 'string') {
        reasons[k] = v;
      }
    }
  }

  const themeTokens: PluginThemeTokenDef[] = Array.isArray(obj.themeTokens)
    ? obj.themeTokens
        .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object'))
        .map(
          (t): PluginThemeTokenDef => ({
            variable: String(t.variable || ''),
            label: String(t.label || ''),
            type: t.type === 'color' ? 'color' : 'text',
            defaultValue: String(t.defaultValue || ''),
          })
        )
        .filter(
          (t) => t.variable.startsWith('--') && !/^--vs-/i.test(t.variable) && t.label.length > 0
        )
    : [];

  return {
    id,
    name,
    version,
    author,
    description,
    main,
    styles,
    permissions: {
      required,
      optional: optional.length > 0 ? optional : undefined,
      reasons: Object.keys(reasons).length > 0 ? reasons : undefined,
    },
    themeTokens: themeTokens.length > 0 ? themeTokens : undefined,
  };
}
