/**
 * Defense-in-depth SVG sanitizer for live Blob-URL image previews.
 *
 * Strips active script execution vectors (`<script>`, `<foreignObject>`, `<iframe>`,
 * `<object>`, `<embed>`, `<applet>`, `<meta>`, inline `on*` event handler attributes,
 * SMIL `<set>`/`<animate>` targeting `href` or event attributes, and `javascript:` /
 * `vbscript:` / `data:text/html` URLs) while preserving vector geometry and styling
 * for visual preview rendering.
 *
 * @param  rawSvg
 *         Raw SVG XML source text.
 * @returns Sanitized SVG markup safe for preview Blob rendering.
 */
export function sanitizeSvgForPreview(rawSvg: string): string {
  let out = String(rawSvg ?? '');

  // Strip dangerous active element subtrees (paired tags)
  out = out.replace(
    /<\s*(script|foreignObject|iframe|object|embed|applet|meta)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi,
    ''
  );
  // Strip self-closing or unclosed dangerous elements
  out = out.replace(
    /<\s*(script|foreignObject|iframe|object|embed|applet|meta)\b[^>]*\/?>/gi,
    ''
  );

  // Strip SMIL <set> / <animate> attempting to mutate href / xlink:href or event handlers
  out = out.replace(
    /<\s*(?:set|animate)\b[^>]*attributeName\s*=\s*(?:"[^"]*(?:href|on[a-z]+)[^"]*"|'[^']*(?:href|on[a-z]+)[^']*'|[^\s>]*href[^\s>]*)[^>]*\/?>/gi,
    ''
  );

  // Strip inline event handler attributes (onload=, onclick=, onerror=, etc.)
  out = out.replace(
    /\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi,
    ''
  );

  // Neutralize javascript:, vbscript:, and data:text/html in href / xlink:href / src / action / formaction
  out = out.replace(
    /(\s+(?:xlink:)?(?:href|src|action|formaction)\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
    (full, prefix: string, dq?: string, sq?: string, bare?: string) => {
      const val = (dq ?? sq ?? bare ?? '').replace(/[\x00-\x1f\x7f\s]+/g, '').toLowerCase();
      if (
        val.startsWith('javascript:') ||
        val.startsWith('vbscript:') ||
        val.startsWith('data:text/html') ||
        val.startsWith('data:application/xhtml')
      ) {
        return `${prefix}""`;
      }
      return full;
    }
  );

  return out;
}
