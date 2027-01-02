import type {
  ManifestProvidersConfig,
  PluginManifest,
  PluginPermission,
  PluginThemeTokenDef,
  ProviderExportDeclaration,
  ProviderRequestDeclaration,
} from '../types';
import { isValidPluginPermission } from './permissions';

const CSS_VAR_NAME_RE = /^--[a-zA-Z0-9_-]+$/;
const SAFE_PROVIDER_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const SAFE_PLUGIN_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

function validateRelativePluginPath(fieldName: string, rawPath: string): string {
  const raw = String(rawPath ?? '');
  if (/[\x00-\x1f\x7f]/.test(raw)) {
    throw new Error(`manifest.json "${fieldName}" path contains illegal control characters.`);
  }
  const normalized = raw.replace(/\\/g, '/').trim();
  if (!normalized || normalized.startsWith('/')) {
    throw new Error(`manifest.json "${fieldName}" path must be relative to the plugin folder.`);
  }
  const segments = normalized.split('/').filter(Boolean);
  if (
    segments.length === 0 ||
    segments.some(
      (s) =>
        s === '..' ||
        s === '.' ||
        s.includes(':') ||
        s.endsWith('.') ||
        s.endsWith(' ')
    )
  ) {
    throw new Error(`manifest.json "${fieldName}" path contains illegal path traversal segments.`);
  }
  return segments.join('/');
}

function parseProvidersConfig(raw: unknown): ManifestProvidersConfig | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;

  const exportsList: ProviderExportDeclaration[] = Array.isArray(obj.export)
    ? obj.export
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item): ProviderExportDeclaration => ({
          id: String(item.id || '').trim(),
          label: String(item.label || item.id || '').trim(),
          description: typeof item.description === 'string' ? item.description.trim() : undefined,
          methods: Array.isArray(item.methods)
            ? item.methods.map((m) => String(m || '').trim()).filter(Boolean)
            : undefined,
        }))
        .filter((item) => SAFE_PROVIDER_ID_RE.test(item.id) && item.label.length > 0)
    : [];

  const requestList: ProviderRequestDeclaration[] = Array.isArray(obj.request)
    ? obj.request
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item): ProviderRequestDeclaration => ({
          slot: String(item.slot || '').trim(),
          providerId: String(item.providerId || '').trim(),
          label: String(item.label || item.slot || '').trim(),
          description: typeof item.description === 'string' ? item.description.trim() : undefined,
          required: Boolean(item.required),
        }))
        .filter(
          (item) =>
            SAFE_PROVIDER_ID_RE.test(item.slot) &&
            SAFE_PROVIDER_ID_RE.test(item.providerId) &&
            item.label.length > 0
        )
    : [];

  if (exportsList.length === 0 && requestList.length === 0) return undefined;
  return {
    export: exportsList.length > 0 ? exportsList : undefined,
    request: requestList.length > 0 ? requestList : undefined,
  };
}

/**
 * Parses and validates an External plugin's `manifest.json` text into a normalized
 * {@link PluginManifest}, rejecting path traversal in `main` and `styles`.
 *
 * @param  rawJson
 *         Raw UTF-8 JSON content of `manifest.json`.
 * @returns Validated {@link PluginManifest}.
 * @throws {Error}
 *         If JSON syntax is invalid, required fields are missing, or file paths traverse outside the plugin folder.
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
  const rawId = String(obj.id || '').trim().toLowerCase();
  if (!rawId) throw new Error('manifest.json is missing a valid "id".');
  if (rawId.startsWith('builtin.')) {
    throw new Error('External plugin IDs cannot use the reserved "builtin." prefix.');
  }
  if (
    rawId.includes('..') ||
    rawId.includes('/') ||
    rawId.includes('\\') ||
    /[\x00-\x1f\x7f]/.test(rawId) ||
    !SAFE_PLUGIN_ID_RE.test(rawId)
  ) {
    throw new Error(
      'manifest.json "id" must be 1-64 lowercase alphanumeric, hyphen, or underscore characters starting with a letter or digit.'
    );
  }
  const id = rawId;
  const name = String(obj.name || '').trim();
  const version = String(obj.version || '1.0.0').trim();
  const author = String(obj.author || 'Unknown').trim();
  const description = String(obj.description || '').trim();
  const main = validateRelativePluginPath('main', String(obj.main || 'main.js'));
  const styles =
    typeof obj.styles === 'string' && obj.styles.trim()
      ? validateRelativePluginPath('styles', obj.styles)
      : undefined;

  if (!id) throw new Error('manifest.json is missing a valid "id".');
  if (!name) throw new Error('manifest.json is missing a valid "name".');

  const rawPerms = (obj.permissions ?? {}) as Record<string, unknown>;
  const required: PluginPermission[] = Array.isArray(rawPerms.required)
    ? Array.from(new Set(rawPerms.required.filter(isValidPluginPermission)))
    : [];
  const optional: PluginPermission[] = Array.isArray(rawPerms.optional)
    ? Array.from(
        new Set(
          rawPerms.optional
            .filter(isValidPluginPermission)
            .filter((p) => !required.includes(p))
        )
      )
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
            variable: String(t.variable || '').trim(),
            label: String(t.label || '').trim(),
            type: t.type === 'color' ? 'color' : 'text',
            defaultValue: String(t.defaultValue || '').trim(),
          })
        )
        .filter(
          (t) =>
            CSS_VAR_NAME_RE.test(t.variable) &&
            !/^--vs-/i.test(t.variable) &&
            t.label.length > 0
        )
    : [];

  const providers = parseProvidersConfig(obj.providers);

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
    providers,
  };
}
