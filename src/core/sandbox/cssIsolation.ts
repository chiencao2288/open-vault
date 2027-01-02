import type { PluginThemeConfig } from '../types';

/** Strict CSS custom property name pattern (`--my-token`). */
const VALID_CSS_VAR_NAME_RE = /^--[a-zA-Z0-9_-]+$/;

/** Matches CSS hex-escape sequences (`\76`, `\00002d `, etc.) that could bypass filters. */
const CSS_HEX_ESCAPE_RE = /\\[0-9a-fA-F]{1,6}[ \t\r\n\f]?/g;

/** Matches declarations attempting to overwrite Open Vault core design tokens (`--vs-*`). */
const CORE_TOKEN_DECLARATION_RE = /--vs-[a-z0-9-]+\s*:[^;}]*(?:;|$)/gi;

/** Matches dangerous CSS at-rules (`@import`, `@charset`, `@namespace`). */
const FORBIDDEN_AT_RULE_RE = /@(?:import|charset|namespace)\b[^;]*(?:;|$)/gi;

/** Matches unsafe CSS function values (`expression(...)`, `url(javascript:...)`, `behavior:`). */
const UNSAFE_CSS_VALUE_RE =
  /expression\s*\([^)]*\)|url\s*\(\s*['"]?\s*javascript:[^)]*\)|-moz-binding\s*:[^;}]*(?:;|$)|behavior\s*:[^;}]*(?:;|$)/gi;

/**
 * Sanitizes a plugin ID into a safe CSS attribute selector literal.
 *
 * @param  pluginId
 *         Raw plugin identifier from manifest.
 * @returns Attribute-safe slug string.
 */
export function normalizePluginScopeId(pluginId: string): string {
  return pluginId.trim().replace(/[^a-zA-Z0-9_-]/g, '-');
}

/**
 * Decodes CSS backslash hex escapes before running security filters so attackers
 * cannot bypass `--vs-*`, `@import`, or `javascript:` checks using `\76 s-` tricks.
 *
 * @param  rawCss
 *         Unsanitized CSS input.
 * @returns CSS with hex-escapes decoded or stripped.
 */
function stripCssEscapes(rawCss: string): string {
  return rawCss.replace(CSS_HEX_ESCAPE_RE, (match) => {
    const hex = match.slice(1).trim();
    const code = Number.parseInt(hex, 16);
    if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return '';
    return String.fromCodePoint(code);
  });
}

/**
 * Strips protected core token declarations (`--vs-*`), CSS hex-escape obfuscation,
 * external `@import` rules, and dangerous CSS expressions from plugin CSS.
 *
 * @param  rawCss
 *         Unsanitized plugin stylesheet text.
 * @returns Sanitized CSS text with forbidden rules and declarations removed.
 */
export function stripDangerousPluginCss(rawCss: string): string {
  const decoded = stripCssEscapes(rawCss);
  return decoded
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(FORBIDDEN_AT_RULE_RE, '')
    .replace(UNSAFE_CSS_VALUE_RE, 'none')
    .replace(CORE_TOKEN_DECLARATION_RE, '');
}

function scopeSelectorList(selectorList: string, scopeSelector: string): string {
  return selectorList
    .split(',')
    .map((rawSel) => rawSel.trim())
    .filter(Boolean)
    .map((sel) => {
      if (/^(from|to|\d+%)$/i.test(sel)) return sel;
      if (/^(?:html|body|:root|:host)$/i.test(sel)) {
        return scopeSelector;
      }
      if (/^(?:html|body|:root|:host)(?=[\s>+~.:[#])/i.test(sel)) {
        return sel.replace(/^(?:html|body|:root|:host)/i, scopeSelector);
      }
      if (sel.includes(scopeSelector)) {
        return sel;
      }
      return `${scopeSelector} ${sel}`;
    })
    .join(', ');
}

function scopeCssBlocks(css: string, scopeSelector: string): string {
  let out = '';
  let i = 0;
  const len = css.length;

  while (i < len) {
    while (i < len && /\s/.test(css[i])) {
      out += css[i++];
    }
    if (i >= len) break;

    const openBrace = css.indexOf('{', i);
    if (openBrace === -1) break;

    const prelude = css.slice(i, openBrace).trim();
    let depth = 1;
    let j = openBrace + 1;
    while (j < len && depth > 0) {
      if (css[j] === '{') depth++;
      else if (css[j] === '}') depth--;
      j++;
    }
    const inner = css.slice(openBrace + 1, j - 1);
    i = j;

    if (!prelude) continue;

    if (prelude.startsWith('@')) {
      if (/^@(?:keyframes|-webkit-keyframes|font-face)\b/i.test(prelude)) {
        out += `${prelude} {${inner}}\n`;
      } else if (/^@(?:media|supports|container|layer)\b/i.test(prelude)) {
        out += `${prelude} {\n${scopeCssBlocks(inner, scopeSelector)}}\n`;
      }
      continue;
    }

    const declarations = inner.trim();
    if (!declarations) continue;

    const scopedSel = scopeSelectorList(prelude, scopeSelector);
    if (scopedSel) {
      out += `${scopedSel} { ${declarations} }\n`;
    }
  }

  return out;
}

/**
 * Sanitizes and scopes plugin CSS so it targets only elements inside
 * `[data-vs-plugin-root="<pluginId>"]` and never mutates `--vs-*` core tokens.
 *
 * @param  pluginId
 *         Target plugin identifier.
 * @param  rawCss
 *         Raw CSS string from plugin `styles.css` or custom overrides.
 * @returns Isolated, safe CSS string ready for sandboxed view injection.
 */
export function isolatePluginCss(pluginId: string, rawCss: string): string {
  if (!rawCss || !rawCss.trim()) return '';
  const safeId = normalizePluginScopeId(pluginId);
  const scopeSelector = `[data-vs-plugin-root="${safeId}"]`;
  const cleaned = stripDangerousPluginCss(rawCss);
  return scopeCssBlocks(cleaned, scopeSelector).trim();
}

/**
 * Builds the complete isolated stylesheet for a plugin by combining base box resets,
 * strictly validated custom CSS variables (`/^--[a-zA-Z0-9_-]+$/`, blocking `--vs-*`),
 * scoped bundled `styles.css`, and scoped user custom CSS overrides.
 *
 * @param  pluginId
 *         Target plugin identifier.
 * @param  baseStylesCss
 *         Raw CSS from plugin's `styles.css` file.
 * @param  themeConfig
 *         Per-plugin theme variable values and custom CSS overrides.
 * @returns Complete isolated stylesheet text.
 */
export function buildIsolatedPluginStylesheet(
  pluginId: string,
  baseStylesCss: string,
  themeConfig: PluginThemeConfig
): string {
  const safeId = normalizePluginScopeId(pluginId);
  const scopeSelector = `[data-vs-plugin-root="${safeId}"]`;
  const parts: string[] = [
    `${scopeSelector}, ${scopeSelector} * { box-sizing: border-box; }`,
  ];

  const varLines: string[] = [];
  for (const [key, value] of Object.entries(themeConfig.variables || {})) {
    const trimmedKey = key.trim();
    const trimmedVal = stripCssEscapes(String(value ?? '')).trim();
    if (!VALID_CSS_VAR_NAME_RE.test(trimmedKey)) continue;
    if (/^--vs-/i.test(trimmedKey)) continue;
    if (!trimmedVal || /[{};@]|expression\s*\(|javascript:/i.test(trimmedVal)) continue;
    varLines.push(`  ${trimmedKey}: ${trimmedVal};`);
  }

  if (varLines.length > 0) {
    parts.push(`${scopeSelector} {\n${varLines.join('\n')}\n}`);
  }

  const scopedBase = isolatePluginCss(pluginId, baseStylesCss);
  if (scopedBase) parts.push(scopedBase);

  const scopedCustom = isolatePluginCss(pluginId, themeConfig.customCss || '');
  if (scopedCustom) parts.push(scopedCustom);

  return parts.join('\n\n');
}
