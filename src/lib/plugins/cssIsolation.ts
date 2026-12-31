import type { PluginThemeConfig } from '../../types';

/**
 * Matches declarations attempting to overwrite VaultShell core design tokens (`--vs-*`).
 */
const CORE_TOKEN_DECLARATION_RE = /--vs-[a-z0-9-]+\s*:[^;}]*(?:;|$)/gi;

/**
 * Matches dangerous CSS at-rules (`@import`, `@charset`, `@namespace`) that could pull
 * external stylesheets or alter document-level parsing.
 */
const FORBIDDEN_AT_RULE_RE = /@(?:import|charset|namespace)\b[^;]*(?:;|$)/gi;

/**
 * Matches unsafe CSS function values (`expression(...)`, `url(javascript:...)`).
 */
const UNSAFE_CSS_VALUE_RE = /expression\s*\([^)]*\)|url\s*\(\s*['"]?\s*javascript:[^)]*\)/gi;

/**
 * Sanitizes a plugin ID into a safe CSS attribute selector literal.
 *
 * @param pluginId - Raw plugin identifier from manifest.
 * @returns Attribute-safe slug string.
 */
export function normalizePluginScopeId(pluginId: string): string {
  return pluginId.trim().replace(/[^a-zA-Z0-9_-]/g, '-');
}

/**
 * Strips protected core token declarations (`--vs-*`), external `@import` rules,
 * and dangerous CSS expressions from arbitrary plugin CSS.
 *
 * @param rawCss - Unsanitized plugin stylesheet text.
 * @returns Sanitized CSS text with forbidden rules/declarations removed.
 */
export function stripDangerousPluginCss(rawCss: string): string {
  return rawCss
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(FORBIDDEN_AT_RULE_RE, '')
    .replace(UNSAFE_CSS_VALUE_RE, 'none')
    .replace(CORE_TOKEN_DECLARATION_RE, '');
}

/**
 * Prefixes a single CSS selector list so every rule is strictly bound inside
 * `[data-vs-plugin-root="<pluginId>"]`, preventing rules targeting `html`, `body`,
 * `:root`, or global elements from leaking to VaultShell's host UI.
 *
 * @param selectorList - Comma-separated CSS selector list.
 * @param scopeSelector - Target plugin scope attribute selector.
 * @returns Scoped comma-separated selector list.
 */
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

/**
 * Recursively transforms CSS blocks (including nested `@media`, `@supports`, `@container`)
 * while preserving `@keyframes` and `@font-face` blocks cleanly.
 *
 * @param css - Sanitized CSS text.
 * @param scopeSelector - Scope selector prefix.
 * @returns Fully scoped CSS string.
 */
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
 * Sanitizes and scopes plugin CSS so it can only style elements inside the plugin's
 * isolated container (`[data-vs-plugin-root="<pluginId>"]`) and never mutate
 * VaultShell's global layout or `--vs-*` design tokens.
 *
 * @param pluginId - Target plugin identifier.
 * @param rawCss - Raw CSS string from plugin `styles.css` or custom overrides.
 * @returns Isolated, safe CSS string ready for Shadow DOM injection.
 */
export function isolatePluginCss(pluginId: string, rawCss: string): string {
  if (!rawCss || !rawCss.trim()) return '';
  const safeId = normalizePluginScopeId(pluginId);
  const scopeSelector = `[data-vs-plugin-root="${safeId}"]`;
  const cleaned = stripDangerousPluginCss(rawCss);
  return scopeCssBlocks(cleaned, scopeSelector).trim();
}

/**
 * Builds the complete isolated stylesheet for a plugin by combining:
 * 1. Base Shadow DOM host reset (`:host { display: block; ... }`),
 * 2. Plugin-scoped CSS variables (blocking `--vs-*`),
 * 3. Plugin's bundled `styles.css` (sanitized & scoped),
 * 4. User-defined per-plugin custom CSS overrides (sanitized & scoped).
 *
 * @param pluginId - Target plugin identifier.
 * @param baseStylesCss - Raw CSS from plugin's `styles.css` file.
 * @param themeConfig - Per-plugin theme token values and custom CSS overrides.
 * @returns Complete Shadow DOM stylesheet text.
 */
export function buildIsolatedPluginStylesheet(
  pluginId: string,
  baseStylesCss: string,
  themeConfig: PluginThemeConfig
): string {
  const safeId = normalizePluginScopeId(pluginId);
  const scopeSelector = `[data-vs-plugin-root="${safeId}"]`;
  const parts: string[] = [
    `:host { display: block; color: var(--vs-text-primary); font-family: var(--vs-font-ui); font-size: var(--vs-font-size-ui); box-sizing: border-box; }`,
    `${scopeSelector}, ${scopeSelector} * { box-sizing: border-box; }`,
  ];

  const varLines: string[] = [];
  for (const [key, value] of Object.entries(themeConfig.variables || {})) {
    const trimmedKey = key.trim();
    const trimmedVal = String(value ?? '').trim();
    if (!trimmedKey.startsWith('--') || !trimmedVal) continue;
    if (/^--vs-/i.test(trimmedKey)) continue;
    if (/[{};]/.test(trimmedVal)) continue;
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
