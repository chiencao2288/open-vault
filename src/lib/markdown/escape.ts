/**
 * Escapes HTML special characters so untrusted Markdown text cannot inject raw markup.
 *
 * @param raw - Plain text input.
 * @returns HTML-escaped string safe for interpolation.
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
 * Validates a hyperlink URL and rejects unsafe protocols such as `javascript:`.
 *
 * @param rawUrl - Raw URL parsed from Markdown syntax.
 * @returns Sanitized safe URL string or `'#'` if blocked.
 */
export function sanitizeLinkUrl(rawUrl: string): string {
  const trimmed = String(rawUrl ?? '').trim();
  if (/^(https?:|mailto:|#|\/)/i.test(trimmed)) {
    return trimmed;
  }
  return '#';
}

/**
 * Validates an image URL, permitting HTTP(S), data:image/*, blob:, and safe relative Vault paths.
 *
 * @param rawUrl - Raw image source string from Markdown.
 * @returns Sanitized URL or empty string if unsafe.
 */
export function sanitizeImageUrl(rawUrl: string): string {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed) return '';
  if (/^(https?:|blob:|data:image\/(png|jpeg|jpg|gif|webp|avif|svg\+xml);)/i.test(trimmed)) {
    return trimmed;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    return '';
  }
  if (trimmed.includes('..') || trimmed.includes('\0')) {
    return '';
  }
  return trimmed;
}
