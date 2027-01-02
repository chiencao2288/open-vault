import type { OpenTab } from '../types';

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico', '.avif']);
const TEXT_EXTS = new Set([
  '.txt',
  '.json',
  '.css',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.vue',
  '.html',
  '.xml',
  '.yaml',
  '.yml',
  '.toml',
  '.ini',
  '.csv',
  '.log',
  '.sh',
  '.rs',
  '.py',
  '.env',
]);

/**
 * Extracts the lowercased file extension (including leading `.`) from a filename.
 *
 * @param  filename
 *         File name or relative path.
 * @returns Lowercase extension (e.g. `'.md'`), or `''` when no extension exists.
 */
export function getExtension(filename: string): string {
  const base = filename.split('/').pop() || filename;
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return '';
  return base.slice(dot).toLowerCase();
}

const MIME_TYPES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

/**
 * Returns the MIME type for a filename based on its extension.
 *
 * @param  filename
 *         File name or relative path.
 * @returns MIME type string, defaulting to `'application/octet-stream'`.
 */
export function getMimeType(filename: string): string {
  return MIME_TYPES[getExtension(filename)] ?? 'application/octet-stream';
}

/**
 * Heuristically determines whether a decoded string looks like binary data rather than UTF-8 text.
 *
 * @param  text
 *         Decoded file text sample.
 * @returns `true` if NUL bytes, replacement characters, or excessive control characters appear.
 */
export function isLikelyBinaryText(text: string): boolean {
  const sampleLen = Math.min(text.length, 8192);
  if (sampleLen === 0) return false;
  let suspicious = 0;
  for (let i = 0; i < sampleLen; i += 1) {
    const code = text.charCodeAt(i);
    if (code === 0 || code === 0xfffd) return true;
    if (code < 0x09 || (code > 0x0d && code < 0x20)) {
      suspicious += 1;
    }
  }
  return suspicious / sampleLen > 0.1;
}

/**
 * Maps a filename to a coarse buffer category used by {@link OpenTab}.
 *
 * @param  filename
 *         File name or relative path.
 * @returns Detected coarse kind (`'markdown'`, `'text'`, `'image'`, `'svg'`, `'pdf'`, or `'binary'`).
 */
export function detectFileKind(filename: string): OpenTab['kind'] {
  const ext = getExtension(filename);
  if (ext === '.md' || ext === '.markdown' || ext === '.mdx') return 'markdown';
  if (ext === '.svg') return 'svg';
  if (ext === '.pdf') return 'pdf';
  if (IMAGE_EXTS.has(ext)) return 'image';
  if (TEXT_EXTS.has(ext) || !ext) return 'text';
  return 'binary';
}
