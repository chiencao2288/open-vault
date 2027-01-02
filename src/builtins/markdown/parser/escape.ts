/**
 * Escapes HTML special characters so untrusted Markdown text cannot inject raw markup.
 *
 * @param  raw
 *         Plain text input to escape.
 * @returns HTML-escaped string safe for interpolation into markup or attributes.
 */
export function escapeHtml(raw: string): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Checks whether a URL targets an external HTTP or HTTPS resource.
 *
 * @param  rawUrl
 *         Raw URL string.
 * @returns `true` if the URL starts with `http://` or `https://`.
 */
export function isExternalHttpUrl(rawUrl: string): boolean {
  return /^https?:\/\//i.test(String(rawUrl ?? '').trim());
}

/**
 * Validates a hyperlink URL, permitting HTTP(S), `mailto:`, fragment anchors (`#...`),
 * and safe Vault-relative paths while rejecting unsafe protocols (`javascript:`, `vbscript:`,
 * `data:`, `file:`), protocol-relative URLs (`//...`), and ASCII control-character obfuscation
 * (such as `java\tscript:`).
 *
 * @param  rawUrl
 *         Raw URL parsed from Markdown link syntax.
 * @returns Sanitized safe URL string, or `'#'` if the URL uses a blocked scheme or control chars.
 */
export function sanitizeLinkUrl(rawUrl: string): string {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed || /[\x00-\x1f\x7f]/.test(trimmed)) {
    return '#';
  }
  if (trimmed.startsWith('//')) {
    return '#';
  }
  if (/^(https?:\/\/|mailto:|#)/i.test(trimmed)) {
    return trimmed;
  }
  // Reject any other explicit URI scheme (javascript:, vbscript:, data:, file:, etc.)
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    return '#';
  }
  return trimmed;
}

/**
 * Validates an image URL, permitting HTTP(S), `blob:`, safe raster `data:image/*` URIs
 * (excluding active `image/svg+xml` data URIs), and relative Vault paths without
 * parent-directory escape segments (`..`).
 *
 * @param  rawUrl
 *         Raw image source string from Markdown syntax.
 * @returns Sanitized URL string, or `''` if the URL is empty or unsafe.
 */
export function sanitizeImageUrl(rawUrl: string): string {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed || /[\x00-\x1f\x7f]/.test(trimmed)) return '';
  if (trimmed.startsWith('//')) return '';
  if (/^(https?:\/\/|blob:|data:image\/(png|jpeg|jpg|gif|webp|avif);)/i.test(trimmed)) {
    return trimmed;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    return '';
  }
  if (trimmed.includes('..')) {
    return '';
  }
  return trimmed;
}
